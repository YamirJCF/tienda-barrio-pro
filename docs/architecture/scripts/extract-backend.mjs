#!/usr/bin/env node
/**
 * extract-backend.mjs — Fase 1 (Brecha #1): inventario real del backend desde Postgres efímero.
 *
 * Fuentes exclusivas (Muro M3/M4/M5):
 *   - pg_class/pg_namespace (tablas + RLS), pg_policies (políticas), pg_proc (RPCs + prosrc),
 *     information_schema.role_table_grants / routine_privileges (GRANTs).
 *   - JAMÁS se infiere el estado final desde supabase/migrations/*.sql.
 *
 * Aristas RPC → tabla y RPC → RPC extraídas de pg_proc.prosrc:
 *   - Comentarios y literales de cadena se vacían preservando números de línea.
 *   - Cada identificador de tabla se valida contra information_schema/pg_class real (M5).
 *   - Nombres de CTE excluidos. EXECUTE con tabla no-literal → unresolved (dynamic_sql_in_plpgsql).
 *   - Evidencia: pg_proc:public.<fn>:L<linea>.
 *
 * Cruce (3 listas): RPCs llamados por frontend (persistence-matrix.json), 72 contratos
 * (contracts/rpc/*.contract.json) y RPCs existentes en pg_proc.
 *
 * Uso:
 *   node docs/architecture/scripts/extract-backend.mjs [--docker-container supabase_db_prueba] [--skip-parity]
 *
 * Salida:
 *   docs/architecture/backend-inventory.json
 *   (además parchea nodes.json con backend_nodes / backend_totals, sin tocar `nodes`/`total_nodes`)
 */

import fs from 'fs';
import path from 'path';
import { execFileSync, execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(ROOT, 'docs', 'architecture');

const args = process.argv.slice(2);
const dockerIdx = args.indexOf('--docker-container');
const CONTAINER = dockerIdx !== -1 ? args[dockerIdx + 1] : 'supabase_db_prueba';
const SKIP_PARITY = args.includes('--skip-parity');

// ─── Acceso a Postgres efímero (solo docker exec local; nunca cloud) ───

function runPsql(sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-t', '-A'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }
  ).trim();
}

function psqlJson(sql) {
  const raw = runPsql(sql);
  return JSON.parse(raw || 'null');
}

function gitTimestamp() {
  try {
    return execSync('git show -s --format=%cI HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'desconocido';
  }
}

// ─── 1. Catálogo real ───

const pgVersion = runPsql('SELECT version();');

const tablesRaw = psqlJson(`
  SELECT COALESCE(json_agg(json_build_object(
    'name', c.relname,
    'relkind', c.relkind,
    'rls_enabled', c.relrowsecurity,
    'force_rls', c.relforcerowsecurity,
    'owner', pg_get_userbyid(c.relowner)
  ) ORDER BY c.relname), '[]'::json)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p');`);

const viewsRaw = psqlJson(`
  SELECT COALESCE(json_agg(json_build_object('name', c.relname, 'relkind', c.relkind) ORDER BY c.relname), '[]'::json)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('v','m');`);

const policiesRaw = psqlJson(`
  SELECT COALESCE(json_agg(json_build_object(
    'tablename', p.tablename,
    'policyname', p.policyname,
    'permissive', p.permissive,
    'roles', p.roles,
    'cmd', p.cmd,
    'qual', p.qual,
    'with_check', p.with_check
  ) ORDER BY p.tablename, p.policyname), '[]'::json)
  FROM pg_policies p WHERE p.schemaname = 'public';`);

const functionsRaw = psqlJson(`
  SELECT COALESCE(json_agg(json_build_object(
    'name', p.proname,
    'identity_arguments', pg_get_function_identity_arguments(p.oid),
    'security_definer', p.prosecdef,
    'language', l.lanname,
    'returns', pg_get_function_result(p.oid),
    'prosrc', p.prosrc
  ) ORDER BY p.proname), '[]'::json)
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_language l ON l.oid = p.prolang
  WHERE n.nspname = 'public';`);

const tableGrantsRaw = psqlJson(`
  SELECT COALESCE(json_agg(json_build_object(
    'grantee', g.grantee, 'table_name', g.table_name, 'privilege_type', g.privilege_type
  ) ORDER BY g.table_name, g.grantee, g.privilege_type), '[]'::json)
  FROM information_schema.role_table_grants g
  WHERE g.table_schema = 'public'
    AND g.grantee IN ('anon','authenticated','service_role','public');`);

const routineGrantsRaw = psqlJson(`
  SELECT COALESCE(json_agg(json_build_object(
    'grantee', g.grantee, 'routine_name', g.routine_name, 'privilege_type', g.privilege_type
  ) ORDER BY g.routine_name, g.grantee, g.privilege_type), '[]'::json)
  FROM information_schema.routine_privileges g
  WHERE g.routine_schema = 'public'
    AND g.grantee IN ('anon','authenticated','service_role','public');`);

const tableNameSet = new Set(tablesRaw.map((t) => t.name));
const functionNameSet = new Set(functionsRaw.map((f) => f.name));

// ─── 2. Extracción de aristas desde prosrc ───

/**
 * Vacía comentarios y contenido de literales de cadena preservando saltos de línea
 * (los números de línea deben coincidir con prosrc para la evidencia :L<n>).
 */
function stripSql(src) {
  const out = [];
  let i = 0;
  let inBlock = false;
  let inLine = false;
  let inStr = false;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLine) {
      if (ch === '\n') { inLine = false; out.push('\n'); } else { out.push(' '); }
      i++;
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') { inBlock = false; out.push('  '); i += 2; continue; }
      out.push(ch === '\n' ? '\n' : ' ');
      i++;
      continue;
    }
    if (inStr) {
      if (ch === "'") {
        if (next === "'") { out.push('  '); i += 2; continue; } // '' escape
        inStr = false;
        out.push("'");
        i++;
        continue;
      }
      out.push(ch === '\n' ? '\n' : ' ');
      i++;
      continue;
    }
    if (ch === '-' && next === '-') { inLine = true; out.push('  '); i += 2; continue; }
    if (ch === '/' && next === '*') { inBlock = true; out.push('  '); i += 2; continue; }
    if (ch === "'") { inStr = true; out.push("'"); i++; continue; }
    out.push(ch);
    i++;
  }
  return out.join('');
}

const lineOf = (src, idx) => src.slice(0, idx).split('\n').length;

/** Nombres de CTE de una función: WITH [RECURSIVE] x AS (...), y AS (...) */
function cteNames(stripped) {
  const names = new Set();
  const re = /(?:\bWITH\s+(?:RECURSIVE\s+)?|,\s*)([a-z_][a-z0-9_]*)\s+AS\s*\(/gi;
  let m;
  while ((m = re.exec(stripped)) !== null) names.add(m[1].toLowerCase());
  return names;
}

function extractEdges(fn) {
  const src = fn.prosrc || '';
  const stripped = stripSql(src);
  const ctes = cteNames(stripped);
  const edges = [];
  const unresolved = [];

  const addEdge = (table, operation, idx) => {
    if (!tableNameSet.has(table)) return false; // M5: validar contra catálogo real
    if (ctes.has(table.toLowerCase())) return false; // CTE no es tabla
    edges.push({
      rpc: fn.name,
      table,
      operation,
      evidence: `pg_proc:public.${fn.name}:L${lineOf(src, idx)}`,
    });
    return true;
  };

  // SELECT/FROM/JOIN → read ; INSERT INTO/UPDATE/DELETE FROM/TRUNCATE/MERGE → write
  const patterns = [
    { re: /\bFROM\s+(?:ONLY\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi, op: 'read' },
    { re: /\bJOIN\s+(?:ONLY\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi, op: 'read' },
    { re: /\bINSERT\s+INTO\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi, op: 'write' },
    { re: /\bUPDATE\s+(?:ONLY\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi, op: 'write' },
    { re: /\bDELETE\s+FROM\s+(?:ONLY\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi, op: 'write' },
    { re: /\bTRUNCATE\s+(?:ONLY\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi, op: 'write' },
    { re: /\bMERGE\s+INTO\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi, op: 'write' },
  ];
  for (const { re, op } of patterns) {
    let m;
    while ((m = re.exec(stripped)) !== null) addEdge(m[1], op, m.index);
  }

  // PERFORM/SELECT public.<fn>( y FROM/JOIN public.<fn>( (set-returning) → rpc-to-rpc
  const rpcRpcs = [];
  const rpcRe = /\b(?:PERFORM|SELECT)\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(|\b(?:FROM|JOIN)\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi;
  let rm;
  while ((rm = rpcRe.exec(stripped)) !== null) {
    const callee = rm[1] || rm[2];
    if (callee === fn.name) continue;
    if (!functionNameSet.has(callee)) continue; // solo funciones reales de public
    rpcRpcs.push({
      caller: fn.name,
      callee,
      evidence: `pg_proc:public.${fn.name}:L${lineOf(src, rm.index)}`,
    });
  }

  // EXECUTE: literal constante → resolver tablas; dinámico → unresolved.
  // OJO: en `stripped` el contenido de literales está vacío; el texto real se lee
  // de `src` en la misma posición (stripped preserva offsets y números de línea).
  const execRe = /\bEXECUTE\s+(?:INTO\b[^;]+?)?\s*/gi;
  let em;
  while ((em = execRe.exec(stripped)) !== null) {
    let pos = em.index + em[0].length;
    while (pos < src.length && /\s/.test(src[pos])) pos++;
    if (src[pos] === "'") {
      // Literal constante: leer hasta la comilla de cierre respetando ''
      let j = pos + 1;
      let literal = '';
      while (j < src.length) {
        if (src[j] === "'") {
          if (src[j + 1] === "'") { literal += "'"; j += 2; continue; }
          break;
        }
        literal += src[j];
        j++;
      }
      const inner = stripSql(literal);
      const innerRe = /\b(?:FROM|JOIN|INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE|MERGE\s+INTO)\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi;
      let im;
      let found = false;
      while ((im = innerRe.exec(inner)) !== null) {
        if (tableNameSet.has(im[1])) found = true;
        addEdge(im[1], /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|MERGE)/i.test(im[0]) ? 'write' : 'read', em.index);
      }
      if (!found) {
        unresolved.push({
          rpc: fn.name,
          reason: 'dynamic_sql_in_plpgsql',
          evidence: `pg_proc:public.${fn.name}:L${lineOf(src, em.index)}`,
          detail: 'EXECUTE con literal sin tablas del catálogo public',
        });
      }
    } else {
      // format(...), variable, identificador de statement preparado → dinámico
      let token = '';
      while (pos < src.length && /[^\s;)]/.test(src[pos]) && token.length < 40) { token += src[pos]; pos++; }
      unresolved.push({
        rpc: fn.name,
        reason: 'dynamic_sql_in_plpgsql',
        evidence: `pg_proc:public.${fn.name}:L${lineOf(src, em.index)}`,
        detail: `EXECUTE con expresión no literal (${token})`,
      });
    }
  }

  return { edges, rpcRpcs, unresolved };
}

const allEdges = [];
const allRpcRpcs = [];
const allUnresolved = [];
for (const fn of functionsRaw) {
  const { edges, rpcRpcs, unresolved } = extractEdges(fn);
  allEdges.push(...edges);
  allRpcRpcs.push(...rpcRpcs);
  allUnresolved.push(...unresolved);
}

// Deduplicar: primera ocurrencia (menor línea) gana; contar ocurrencias.
const edgeKey = (e) => `${e.rpc}|${e.table}|${e.operation}`;
const edgeMap = new Map();
for (const e of allEdges) {
  const k = edgeKey(e);
  if (!edgeMap.has(k)) edgeMap.set(k, { ...e, occurrences: 1 });
  else edgeMap.get(k).occurrences++;
}
const rpcToTable = [...edgeMap.values()].sort((a, b) =>
  a.rpc.localeCompare(b.rpc) || a.table.localeCompare(b.table) || a.operation.localeCompare(b.operation)
);

const rpcRpcKey = (e) => `${e.caller}|${e.callee}`;
const rpcRpcMap = new Map();
for (const e of allRpcRpcs) {
  const k = rpcRpcKey(e);
  if (!rpcRpcMap.has(k)) rpcRpcMap.set(k, { ...e, occurrences: 1 });
  else rpcRpcMap.get(k).occurrences++;
}
const rpcToRpc = [...rpcRpcMap.values()].sort((a, b) =>
  a.caller.localeCompare(b.caller) || a.callee.localeCompare(b.callee)
);

// ─── 3. Cruce de las 3 listas ───

const persistence = JSON.parse(fs.readFileSync(path.join(OUT, 'persistence-matrix.json'), 'utf8'));
const frontendRpcs = [
  ...new Set(
    persistence.references
      .filter((r) => (r.kind === 'rpc_ref' || r.kind === 'rpc_ref_dynamic') && !r.is_test)
      .map((r) => r.target)
  ),
].sort();

const contractsDir = path.join(ROOT, 'contracts', 'rpc');
const contracts = fs
  .readdirSync(contractsDir)
  .filter((f) => f.endsWith('.contract.json'))
  .map((f) => {
    const c = JSON.parse(fs.readFileSync(path.join(contractsDir, f), 'utf8'));
    return { file: `contracts/rpc/${f}`, rpcName: c.rpcName };
  })
  .sort((a, b) => a.rpcName.localeCompare(b.rpcName));
const contractRpcNames = new Set(contracts.map((c) => c.rpcName));

const dbRpcNames = new Set(functionsRaw.map((f) => f.name));

// Alcanzabilidad backend-only: BFS desde RPCs del frontend por rpc-to-rpc.
const adjacency = new Map();
for (const e of rpcToRpc) {
  if (!adjacency.has(e.caller)) adjacency.set(e.caller, []);
  adjacency.get(e.caller).push(e.callee);
}
const reachable = new Set(frontendRpcs);
const queue = [...frontendRpcs];
while (queue.length > 0) {
  const cur = queue.shift();
  for (const next of adjacency.get(cur) || []) {
    if (!reachable.has(next)) { reachable.add(next); queue.push(next); }
  }
}

const calledWithoutContract = frontendRpcs.filter((r) => !contractRpcNames.has(r));
const contractNames = contracts.map((c) => c.rpcName);
const contractWithoutFrontendCaller = contractNames.filter((r) => !frontendRpcs.includes(r));
const backendOnly = contractWithoutFrontendCaller.filter((r) => reachable.has(r));
const orphanContracts = contractWithoutFrontendCaller.filter((r) => !reachable.has(r));
// Para cada huérfano: ¿alguien lo llama internamente (aunque no sea alcanzable desde frontend)?
// Distingue "realmente huérfano" de "llamado solo por triggers/funciones internas".
const orphanDetails = orphanContracts.map((name) => ({
  rpcName: name,
  internal_callers: rpcToRpc.filter((e) => e.callee === name).map((e) => ({ caller: e.caller, evidence: e.evidence })),
}));
const dbRpcsNotInContracts = [...dbRpcNames].filter((r) => !contractRpcNames.has(r)).sort();
const contractsNotInDb = contractNames.filter((r) => !dbRpcNames.has(r));
const frontendRpcsNotInDb = frontendRpcs.filter((r) => !dbRpcNames.has(r));

const tablesWithoutRls = tablesRaw.filter((t) => !t.rls_enabled).map((t) => t.name);
const tablesRlsWithoutPolicies = tablesRaw
  .filter((t) => t.rls_enabled && !policiesRaw.some((p) => p.tablename === t.name))
  .map((t) => t.name);

// ─── 4. Paridad oficial (registro, sin reimplementar) ───

let dbParity = { skipped: true, reason: '--skip-parity' };
if (!SKIP_PARITY) {
  try {
    const out = execSync(
      `node scripts/verify-db-parity.mjs --docker-container ${CONTAINER}`,
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    ).trim();
    dbParity = {
      command: `node scripts/verify-db-parity.mjs --docker-container ${CONTAINER}`,
      exit_code: 0,
      summary_line: out.split(/\r?\n/).pop(),
    };
  } catch (err) {
    dbParity = {
      command: `node scripts/verify-db-parity.mjs --docker-container ${CONTAINER}`,
      exit_code: err.status ?? 1,
      summary_line: String(err.stdout || err.message).trim().split(/\r?\n/).pop(),
    };
  }
}

// ─── 5. Escritura ───

const generatedAt = gitTimestamp();

const inventory = {
  generated_at: generatedAt,
  source: {
    method: 'docker exec psql sobre Postgres efímero local (pg_class, pg_policies, pg_proc, information_schema)',
    container: CONTAINER,
    database: 'postgres',
    schema: 'public',
    postgres_version: pgVersion,
    note: 'Estado final NUNCA inferido desde supabase/migrations/*.sql (Muro M3). Esquema auth excluido (sin triggers explícitos documentados).',
  },
  summary: {
    tables: tablesRaw.length,
    views: viewsRaw.length,
    policies: policiesRaw.length,
    functions_public: functionsRaw.length,
    security_definer_functions: functionsRaw.filter((f) => f.security_definer).length,
    rpc_to_table_edges: rpcToTable.length,
    rpc_to_rpc_edges: rpcToRpc.length,
    unresolved_entries: allUnresolved.length,
    table_grants: tableGrantsRaw.length,
    routine_grants: routineGrantsRaw.length,
    tables_without_rls: tablesWithoutRls.length,
    tables_rls_enabled_without_policies: tablesRlsWithoutPolicies.length,
    frontend_rpcs_invoked: frontendRpcs.length,
    contracts: contracts.length,
    db_rpcs: dbRpcNames.size,
    called_without_contract: calledWithoutContract.length,
    contract_without_frontend_caller: contractWithoutFrontendCaller.length,
    contract_backend_only: backendOnly.length,
    contract_orphan: orphanContracts.length,
  },
  tables: tablesRaw.map((t) => ({
    ...t,
    policies: policiesRaw
      .filter((p) => p.tablename === t.name)
      .map((p) => ({ name: p.policyname, permissive: p.permissive, roles: p.roles, cmd: p.cmd })),
    policy_count: policiesRaw.filter((p) => p.tablename === t.name).length,
  })),
  views: viewsRaw,
  functions: functionsRaw.map((f) => ({
    name: f.name,
    identity_arguments: f.identity_arguments,
    security_definer: f.security_definer,
    language: f.language,
    returns: f.returns,
    prosrc: f.prosrc,
  })),
  rpc_to_table: rpcToTable,
  rpc_to_rpc: rpcToRpc,
  unresolved: allUnresolved.sort((a, b) => a.rpc.localeCompare(b.rpc) || a.evidence.localeCompare(b.evidence)),
  grants: { table_grants: tableGrantsRaw, routine_grants: routineGrantsRaw },
  cross_reference: {
    frontend_rpcs_invoked: frontendRpcs,
    contracts: contractRpcNames,
    db_rpcs: [...dbRpcNames].sort(),
    called_without_contract: calledWithoutContract,
    contract_without_frontend_caller: {
      backend_only: backendOnly,
      orphan: orphanContracts,
      orphan_details: orphanDetails,
    },
    db_rpcs_not_in_contracts: dbRpcsNotInContracts,
    contracts_not_in_db: contractsNotInDb,
    frontend_rpcs_not_in_db: frontendRpcsNotInDb,
    tables_without_rls: tablesWithoutRls,
    tables_rls_enabled_without_policies: tablesRlsWithoutPolicies,
  },
  db_parity: dbParity,
};

fs.writeFileSync(
  path.join(OUT, 'backend-inventory.json'),
  JSON.stringify(inventory, null, 2) + '\n'
);

// Parchea nodes.json con nodos backend (sin tocar `nodes`/`total_nodes` de archivos).
const nodesPath = path.join(OUT, 'nodes.json');
const nodesDoc = JSON.parse(fs.readFileSync(nodesPath, 'utf8'));
nodesDoc.backend_nodes = [
  ...tablesRaw.map((t) => ({ id: `db_table:${t.name}`, kind: 'db_table', path: `public.${t.name}`, rls_enabled: t.rls_enabled, policy_count: 0 })),
  ...functionsRaw.map((f) => ({ id: `db_rpc:${f.name}`, kind: 'db_rpc', path: `public.${f.name}`, security_definer: f.security_definer })),
  ...policiesRaw.map((p) => ({ id: `db_rls_policy:${p.tablename}.${p.policyname}`, kind: 'db_rls_policy', path: `public.${p.tablename}`, table: p.tablename })),
];
nodesDoc.backend_totals = {
  db_table: tablesRaw.length,
  db_rpc: functionsRaw.length,
  db_rls_policy: policiesRaw.length,
  backend_nodes_total: nodesDoc.backend_nodes.length,
  note: 'backend_nodes vive separado de `nodes` (conteo de archivos frontend/src + supabase/migrations) según Fase 1 paso 4 del plan.',
};
fs.writeFileSync(nodesPath, JSON.stringify(nodesDoc, null, 2));

console.log(`backend-inventory.json: ${tablesRaw.length} tablas, ${functionsRaw.length} funcs, ${policiesRaw.length} políticas`);
console.log(`  rpc_to_table=${rpcToTable.length} rpc_to_rpc=${rpcToRpc.length} unresolved=${allUnresolved.length}`);
console.log(`  sin contrato (llamados por frontend): ${calledWithoutContract.length} | huérfanos contrato: ${orphanContracts.length} | backend-only: ${backendOnly.length}`);
console.log(`  tablas sin RLS: ${tablesWithoutRls.length} | RLS sin políticas: ${tablesRlsWithoutPolicies.length}`);
console.log(`  paridad DB: exit=${dbParity.exit_code ?? 'skipped'}`);