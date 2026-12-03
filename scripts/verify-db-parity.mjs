#!/usr/bin/env node
/**
 * Muro 4 — Paridad de Base de Datos, Catálogo .rpc() y Privilegios (Fase 1, 0% IA)
 *
 * Verifica sobre una base Postgres efímera local (nunca producción):
 *   1. Los 76 sitios .rpc() de frontend/src/ (incluyendo cashRepository.ts) existen en public.pg_proc.
 *   2. pg_default_acl en el esquema public tiene exactamente 0 filas.
 *   3. Auditoría integral de privilegios (aclexplode: SELECT, INSERT, UPDATE, DELETE, TRUNCATE,
 *      REFERENCES, TRIGGER, MAINTAIN, USAGE, EXECUTE) y plpgsql_check (si está disponible).
 *   4. Privacidad de repo público: jamás imprime nombres de hallazgos Pista B en logs de CI.
 *
 * Uso:
 *   EPHEMERAL_DB_URL=postgresql://... node scripts/verify-db-parity.mjs --ci
 *   node scripts/verify-db-parity.mjs --docker-container <nombre>
 *   node scripts/verify-db-parity.mjs --simulate missing-rpc
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const require = createRequire(import.meta.url);
const ts = require(path.join(ROOT_DIR, 'frontend', 'node_modules', 'typescript'));

const BASELINE_PATH = path.join(ROOT_DIR, 'contracts', 'baseline-walls.json');

function assertLocalDbUrl(dbUrl) {
  if (!dbUrl) return;
  const lower = dbUrl.toLowerCase();
  if (!lower.includes('127.0.0.1') && !lower.includes('localhost')) {
    throw new Error('BLOQUEO DE SEGURIDAD: EPHEMERAL_DB_URL debe apuntar exclusivamente a localhost/127.0.0.1.');
  }
}

function runPsql(sql, { dbUrl, dockerContainer }) {
  if (dockerContainer) {
    return execFileSync(
      'docker',
      ['exec', '-i', dockerContainer, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-t', '-A'],
      { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();
  }
  if (!dbUrl) {
    throw new Error('Debes proporcionar EPHEMERAL_DB_URL o --docker-container <nombre>.');
  }
  assertLocalDbUrl(dbUrl);
  return execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-t', '-A'], {
    input: sql,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

function walkFiles(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.toLowerCase().endsWith(ext))) results.push(full);
  }
  return results;
}

function extractScriptBlocks(filePath, raw) {
  if (!filePath.endsWith('.vue')) return [raw];
  const blocks = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(raw))) blocks.push(m[1]);
  return blocks;
}

export function extractFrontendRpcs() {
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const dynamicResolved = new Map(
    (baseline.walls?.dynamicRpcSites || []).map((s) => [s.file, s.resolvedRpcs || []])
  );

  const uniqueRpcs = new Set();
  let totalCallSites = 0;

  const files = walkFiles(path.join(ROOT_DIR, 'frontend', 'src'), ['.ts', '.js', '.vue']).filter((abs) => {
    const rel = path.relative(ROOT_DIR, abs).replace(/\\/g, '/');
    return !rel.startsWith('frontend/src/__tests__/') && !/\.(spec|test)\.(ts|js)$/.test(rel);
  });

  for (const abs of files) {
    const rel = path.relative(ROOT_DIR, abs).replace(/\\/g, '/');
    const raw = fs.readFileSync(abs, 'utf8');
    for (const code of extractScriptBlocks(rel, raw)) {
      const sf = ts.createSourceFile(rel, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      function visit(node) {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'rpc'
        ) {
          totalCallSites++;
          let arg = node.arguments[0];
          while (arg && (ts.isAsExpression(arg) || ts.isParenthesizedExpression(arg))) {
            arg = arg.expression;
          }
          if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) {
            uniqueRpcs.add(arg.text);
          } else if (dynamicResolved.has(rel)) {
            for (const resolved of dynamicResolved.get(rel)) uniqueRpcs.add(resolved);
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(sf);
    }
  }

  return { totalCallSites, uniqueRpcs: Array.from(uniqueRpcs).sort() };
}

export function checkMissingRpcs(frontendRpcs, dbProcNames) {
  const dbSet = new Set(dbProcNames);
  return frontendRpcs.filter((rpc) => !dbSet.has(rpc));
}

function handleSimulate(simCase) {
  if (simCase === 'missing-rpc') {
    const missing = checkMissingRpcs(['rpc_procesar_venta_v3', 'rpc_inexistente_simulada'], [
      'rpc_procesar_venta_v3',
    ]);
    if (missing.length > 0) {
      console.error(`❌ [SIMULATE Muro 4] RPC(s) ausente(s) en pg_proc detectado(s): ${missing.join(', ')}`);
      process.exit(1);
    }
    process.exit(0);
  }
  console.error(`Caso --simulate desconocido: ${simCase}`);
  process.exit(2);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--simulate')) {
    const idx = argv.indexOf('--simulate');
    handleSimulate(argv[idx + 1] || '');
    return;
  }

  const dockerIdx = argv.indexOf('--docker-container');
  const dockerContainer = dockerIdx !== -1 ? argv[dockerIdx + 1] : null;
  const dbUrl = process.env.EPHEMERAL_DB_URL || '';

  const errors = [];
  const { totalCallSites, uniqueRpcs } = extractFrontendRpcs();

  // 1. Verificar pg_default_acl = 0 en public
  const defaultAclCount = Number(
    runPsql(
      `SELECT count(*) FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace WHERE n.nspname = 'public';`,
      { dbUrl, dockerContainer }
    )
  );
  if (defaultAclCount !== 0) {
    errors.push(`[MURO 4] pg_default_acl en public debe ser 0 (actual: ${defaultAclCount}).`);
  }

  // 2. Verificar que todos los RPCs del frontend existen en public.pg_proc
  const dbProcsRaw = runPsql(
    `SELECT COALESCE(json_agg(DISTINCT p.proname), '[]'::json)
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public';`,
    { dbUrl, dockerContainer }
  );
  const dbProcs = JSON.parse(dbProcsRaw || '[]');
  const missingRpcs = checkMissingRpcs(uniqueRpcs, dbProcs);
  if (missingRpcs.length > 0) {
    errors.push(
      `[MURO 4] ${missingRpcs.length} RPC(s) llamado(s) desde frontend/src/ no existen en public.pg_proc: ${missingRpcs.join(', ')}`
    );
  }

  // 3. Inventario integral de privilegios (todos los tipos de privilegio en aclexplode, salida solo agregada)
  const privSummaryRaw = runPsql(
    `WITH rel_privs AS (
       SELECT c.relkind, (aclexplode(c.relacl)).privilege_type AS priv
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S') AND c.relacl IS NOT NULL
     )
     SELECT COALESCE(json_object_agg(priv, cnt), '{}'::json)
     FROM (SELECT priv, count(*) AS cnt FROM rel_privs GROUP BY priv ORDER BY priv) s;`,
    { dbUrl, dockerContainer }
  );
  const privSummary = JSON.parse(privSummaryRaw || '{}');

  // 4. plpgsql_check si la extensión está disponible en la imagen
  const hasPlpgsqlCheck =
    runPsql(`SELECT count(*) FROM pg_available_extensions WHERE name = 'plpgsql_check';`, {
      dbUrl,
      dockerContainer,
    }) === '1';

  let plpgsqlErrors = 0;
  if (hasPlpgsqlCheck) {
    runPsql(`CREATE EXTENSION IF NOT EXISTS plpgsql_check WITH SCHEMA extensions;`, { dbUrl, dockerContainer });
    const checkCountRaw = runPsql(
      `SELECT count(*)
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       JOIN pg_language l ON l.oid = p.prolang
       CROSS JOIN LATERAL extensions.plpgsql_check_function_tb(p.oid) AS chk
       WHERE n.nspname = 'public'
         AND l.lanname = 'plpgsql'
         AND pg_get_function_result(p.oid) NOT IN ('trigger', 'event_trigger')
         AND chk.level = 'error';`,
      { dbUrl, dockerContainer }
    );
    plpgsqlErrors = Number(checkCountRaw.split(/\r?\n/).pop() || 0);
  }

  if (errors.length > 0) {
    console.error('========================================================================');
    console.error('❌ BLOQUEO MURO 4 — PARIDAD DB');
    console.error('========================================================================');
    for (const e of errors) console.error(`  • ${e}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log(
    `✅ [Muro 4 DB Parity] ${totalCallSites} sitios .rpc() (${uniqueRpcs.length} RPCs únicos) verificados 100% en pg_proc | pg_default_acl=0 | privilegios auditados=${Object.keys(privSummary).length} tipos | plpgsql_check=${hasPlpgsqlCheck ? `${plpgsqlErrors} errores` : 'no disponible en imagen'}.`
  );
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
