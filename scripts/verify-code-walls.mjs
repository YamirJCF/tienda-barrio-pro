#!/usr/bin/env node
/**
 * Verificador Determinista de Muros de Código (Fase 1 — Capa 1, 0% IA)
 *
 * Muro 1: Anti-Fallos Silenciosos (catch {} vacíos en TS/Vue; EXCEPTION WHEN OTHERS sin RAISE
 *         e IF EXISTS (... information_schema.tables ...) en migraciones nuevas).
 * Muro 2: Frontera de Capas (supabase.from|rpc|auth fuera de data/repositories) y .rpc() literales.
 * Muro 3: Higiene de Migraciones Nuevas (CREATE TABLE sin GRANT explícito; CREATE POLICY sin helpers centralizados).
 * Monotonicidad: contracts/baseline-walls.json nunca puede subir respecto a origin/master (o HEAD en pre-commit).
 *
 * Modos:
 *   node scripts/verify-code-walls.mjs --pre-commit
 *   node scripts/verify-code-walls.mjs --ci [--base origin/master]
 *   node scripts/verify-code-walls.mjs --check-all
 *   node scripts/verify-code-walls.mjs --simulate <case>
 *     Casos: empty-catch | sql-swallow | view-supabase | dynamic-rpc | sql-no-grant | sql-raw-policy | baseline-increase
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

const BASELINE_REL_PATH = 'contracts/baseline-walls.json';
const BASELINE_ABS_PATH = path.join(ROOT_DIR, BASELINE_REL_PATH);

const CENTRALIZED_RLS_HELPERS = [
  'assert_store_access',
  'assert_store_admin',
  'assert_employee_permission',
  'is_store_admin',
  'get_current_store_id',
  'can_read_cash_movement',
  'get_employee_id_from_session',
  'is_authorized_employee',
];

function normalizePath(p) {
  return p.replace(/\\/g, '/').trim();
}

function runGit(args, allowFailure = false) {
  try {
    return execFileSync('git', args, {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (allowFailure) return null;
    throw new Error(`git ${args.join(' ')} falló: ${err.stderr || err.message}`);
  }
}

function walkFiles(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

function isTestFile(rel) {
  return (
    rel.startsWith('frontend/src/__tests__/') ||
    rel.endsWith('.spec.ts') ||
    rel.endsWith('.test.ts') ||
    rel.endsWith('.spec.js') ||
    rel.endsWith('.test.js')
  );
}

function extractScriptBlocks(filePath, raw) {
  if (!filePath.endsWith('.vue')) return [raw];
  const blocks = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(raw))) {
    blocks.push(m[1]);
  }
  return blocks;
}

export function scanTsVueFile(relPath, rawContent) {
  const emptyCatches = [];
  const dynamicRpcs = [];
  const directSupabaseCalls = [];

  for (const code of extractScriptBlocks(relPath, rawContent)) {
    const sf = ts.createSourceFile(relPath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    function visit(node) {
      // Muro 1: catch {} vacío
      if (ts.isCatchClause(node) && node.block.statements.length === 0) {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        emptyCatches.push({ file: relPath, line: pos.line + 1 });
      }
      // Muro 2: supabase.(from|rpc|auth) y .rpc() con argumento no literal
      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'supabase' &&
        ['from', 'rpc', 'auth'].includes(node.name.text)
      ) {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        directSupabaseCalls.push({ file: relPath, line: pos.line + 1, prop: node.name.text });
      }
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'rpc'
      ) {
        let arg = node.arguments[0];
        while (arg && (ts.isAsExpression(arg) || ts.isParenthesizedExpression(arg))) {
          arg = arg.expression;
        }
        const isLiteral =
          arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg));
        if (!isLiteral) {
          const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          dynamicRpcs.push({ file: relPath, line: pos.line + 1 });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }

  return { emptyCatches, dynamicRpcs, directSupabaseCalls };
}

export function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ');
}

export function scanNewMigrationSql(relPath, rawSql) {
  const errors = [];
  const clean = stripSqlComments(rawSql);

  // Muro 1 SQL: EXCEPTION WHEN OTHERS sin RAISE en el mismo bloque
  const exceptionRegex = /EXCEPTION\s+WHEN\s+OTHERS\s+THEN([\s\S]*?)(?:\bEND\b\s*;|\bWHEN\b\s+)/gi;
  let exMatch;
  while ((exMatch = exceptionRegex.exec(clean))) {
    const handlerBody = exMatch[1] || '';
    if (!/\bRAISE\b/i.test(handlerBody)) {
      errors.push(
        `[MURO 1 - SQL] ${relPath}: Bloque EXCEPTION WHEN OTHERS sin RAISE explícito (prohibido silenciar errores en RPCs).`
      );
    }
  }

  // Muro 1 SQL: IF EXISTS (SELECT ... information_schema.tables ...) evasivo
  if (/IF\s+(?:NOT\s+)?EXISTS\s*\([\s\S]{0,240}information_schema\.tables/i.test(clean)) {
    errors.push(
      `[MURO 1 - SQL] ${relPath}: Guardia evasiva con information_schema.tables detectada (Regla 3).`
    );
  }

  // Muro 3 SQL: CREATE TABLE sin GRANT explícito
  const createTableRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
  let tblMatch;
  while ((tblMatch = createTableRegex.exec(clean))) {
    const tableName = tblMatch[1];
    const grantRegex = new RegExp(
      `GRANT\\s+[\\s\\S]{1,80}ON\\s+(?:TABLE\\s+)?(?:public\\.)?${tableName}\\b`,
      'i'
    );
    if (!grantRegex.test(clean)) {
      errors.push(
        `[MURO 3 - SQL] ${relPath}: CREATE TABLE ${tableName} sin GRANT explícito en la misma migración (Regla 8).`
      );
    }
  }

  // Muro 3 SQL: CREATE POLICY sin helper centralizado de seguridad (Regla 4)
  const policyRegex = /CREATE\s+POLICY\s+[^;]+;/gi;
  let polMatch;
  while ((polMatch = policyRegex.exec(clean))) {
    const stmt = polMatch[0];
    const usesHelper = CENTRALIZED_RLS_HELPERS.some((h) => new RegExp(`\\b${h}\\s*\\(`, 'i').test(stmt));
    const isServiceRoleOnly = /\bTO\s+service_role\b/i.test(stmt);
    if (!usesHelper && !isServiceRoleOnly) {
      errors.push(
        `[MURO 3 - SQL] ${relPath}: CREATE POLICY detectada sin función centralizada de acceso (${CENTRALIZED_RLS_HELPERS.slice(0, 4).join(', ')}...) (Regla 4).`
      );
    }
  }

  return errors;
}

export function checkBaselineMonotonicity(baseBaselineRaw, newBaselineRaw) {
  const errors = [];
  let newB;
  try {
    newB = JSON.parse(newBaselineRaw);
  } catch (err) {
    return [`${BASELINE_REL_PATH} no contiene JSON válido: ${err.message}`];
  }
  if (!baseBaselineRaw) return errors;

  let baseB;
  try {
    baseB = JSON.parse(baseBaselineRaw);
  } catch {
    return [`La versión base de ${BASELINE_REL_PATH} no es JSON válido.`];
  }

  // 1. emptyCatchByFile
  const baseEmpty = baseB.walls?.emptyCatchByFile || {};
  const newEmpty = newB.walls?.emptyCatchByFile || {};
  for (const [file, count] of Object.entries(newEmpty)) {
    const prev = baseEmpty[file] ?? 0;
    if (count > prev) {
      errors.push(
        `[MONOTONICIDAD] Prohibido incrementar walls.emptyCatchByFile["${file}"] (${prev} → ${count}).`
      );
    }
  }

  // 2. Listas de archivos heredados
  for (const key of ['directSupabaseViewsComponentsFiles', 'directSupabaseStoresComposablesFiles']) {
    const baseSet = new Set(baseB.walls?.[key] || []);
    const added = (newB.walls?.[key] || []).filter((f) => !baseSet.has(f));
    if (added.length > 0) {
      errors.push(
        `[MONOTONICIDAD] Prohibido agregar archivos a walls.${key}: ${added.join(', ')}.`
      );
    }
  }

  // 3. dynamicRpcSites
  const baseDyn = new Set((baseB.walls?.dynamicRpcSites || []).map((s) => s.file));
  const addedDyn = (newB.walls?.dynamicRpcSites || []).filter((s) => !baseDyn.has(s.file));
  if (addedDyn.length > 0) {
    errors.push(
      `[MONOTONICIDAD] Prohibido agregar sitios a walls.dynamicRpcSites: ${addedDyn.map((s) => s.file).join(', ')}.`
    );
  }

  // 4. Pista B techos opacos
  for (const key of ['totalRegisteredFindings', 'maxAnonExecutableFunctions', 'maxCrossTenantFindings']) {
    const prev = baseB.pistaB?.[key];
    const curr = newB.pistaB?.[key];
    if (typeof prev === 'number' && typeof curr === 'number' && curr > prev) {
      errors.push(`[MONOTONICIDAD] Prohibido subir pistaB.${key} (${prev} → ${curr}).`);
    }
  }

  return errors;
}

export function evaluateFrontendWalls(baseline, filesToScan = null) {
  const errors = [];
  const allowedEmpty = baseline.walls?.emptyCatchByFile || {};
  const allowedViewsComp = new Set(baseline.walls?.directSupabaseViewsComponentsFiles || []);
  const allowedStoresComp = new Set(baseline.walls?.directSupabaseStoresComposablesFiles || []);
  const allowedDynamic = new Set((baseline.walls?.dynamicRpcSites || []).map((s) => s.file));

  const targetFiles =
    filesToScan ||
    walkFiles(path.join(ROOT_DIR, 'frontend', 'src'), ['.ts', '.js', '.vue'])
      .map((abs) => normalizePath(path.relative(ROOT_DIR, abs)))
      .filter((rel) => !isTestFile(rel));

  for (const rel of targetFiles) {
    if (isTestFile(rel)) continue;
    const abs = path.join(ROOT_DIR, rel);
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs, 'utf8');
    const { emptyCatches, dynamicRpcs, directSupabaseCalls } = scanTsVueFile(rel, raw);

    // Muro 1: empty catch
    const maxEmpty = allowedEmpty[rel] ?? 0;
    if (emptyCatches.length > maxEmpty) {
      errors.push(
        `[MURO 1] ${rel}: ${emptyCatches.length} bloque(s) catch {} vacío(s) detectado(s) (permitido en línea base: ${maxEmpty}). Líneas: ${emptyCatches.map((e) => e.line).join(', ')}.`
      );
    }

    // Muro 2: llamadas directas supabase.(from|rpc|auth) en views/components y stores/composables
    if (directSupabaseCalls.length > 0) {
      if (
        (rel.startsWith('frontend/src/views/') || rel.startsWith('frontend/src/components/')) &&
        !allowedViewsComp.has(rel)
      ) {
        errors.push(
          `[MURO 2] ${rel}: Uso directo de supabase.(from|rpc|auth) prohibido en views/components (líneas: ${directSupabaseCalls.map((c) => c.line).join(', ')}).`
        );
      }
      if (
        (rel.startsWith('frontend/src/stores/') || rel.startsWith('frontend/src/composables/')) &&
        !allowedStoresComp.has(rel)
      ) {
        errors.push(
          `[MURO 2] ${rel}: Nuevo uso directo de supabase.(from|rpc|auth) prohibido en stores/composables (líneas: ${directSupabaseCalls.map((c) => c.line).join(', ')}).`
        );
      }
    }

    // Muro 2: .rpc() dinámico
    if (dynamicRpcs.length > 0 && !allowedDynamic.has(rel)) {
      errors.push(
        `[MURO 2] ${rel}: Llamada .rpc() con nombre dinámico prohibida (líneas: ${dynamicRpcs.map((d) => d.line).join(', ')}). Usa un literal de texto.`
      );
    }
  }

  return errors;
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_ABS_PATH)) {
    throw new Error(`No existe ${BASELINE_REL_PATH}.`);
  }
  return JSON.parse(fs.readFileSync(BASELINE_ABS_PATH, 'utf8'));
}

function handlePreCommit() {
  const raw = runGit(['diff', '--cached', '--name-status', '--no-renames']);
  const entries = (raw || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\t+/);
      return { status: parts[0]?.[0] || 'M', file: normalizePath(parts[parts.length - 1] || '') };
    });

  if (entries.length === 0) process.exit(0);

  const baseline = loadBaseline();
  const errors = [];

  // Verificar monotonicidad si baseline-walls.json está staged
  if (entries.some((e) => e.file === BASELINE_REL_PATH)) {
    const baseRaw = runGit(['show', `HEAD:${BASELINE_REL_PATH}`], true);
    const stagedRaw = runGit(['show', `:${BASELINE_REL_PATH}`], true);
    errors.push(...checkBaselineMonotonicity(baseRaw, stagedRaw));
  }

  // Escanear archivos TS/Vue staged
  const tsVueFiles = entries
    .filter(
      (e) =>
        e.status !== 'D' &&
        e.file.startsWith('frontend/src/') &&
        /\.(ts|js|vue)$/i.test(e.file) &&
        !isTestFile(e.file)
    )
    .map((e) => e.file);
  if (tsVueFiles.length > 0) {
    errors.push(...evaluateFrontendWalls(baseline, tsVueFiles));
  }

  // Escanear migraciones SQL nuevas (status A)
  const newMigrations = entries.filter(
    (e) => e.status === 'A' && /^supabase\/migrations\/.*\.sql$/i.test(e.file)
  );
  for (const m of newMigrations) {
    const sql = runGit(['show', `:${m.file}`], true) || '';
    errors.push(...scanNewMigrationSql(m.file, sql));
  }

  if (errors.length > 0) {
    console.error('========================================================================');
    console.error('❌ BLOQUEO DE MUROS DETERMINISTAS (pre-commit)');
    console.error('========================================================================');
    for (const err of errors) console.error(`  • ${err}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log('✅ [Code-Walls pre-commit] Muros 1–3 y monotonicidad aprobados.');
  process.exit(0);
}

function handleCi(baseRef) {
  const baseline = loadBaseline();
  const errors = [];

  // 1. Monotonicidad de baseline-walls.json contra baseRef (origin/master)
  const resolvedBase = runGit(['rev-parse', '--verify', baseRef], true)?.trim();
  if (resolvedBase) {
    const baseRaw = runGit(['show', `${resolvedBase}:${BASELINE_REL_PATH}`], true);
    const headRaw = fs.readFileSync(BASELINE_ABS_PATH, 'utf8');
    errors.push(...checkBaselineMonotonicity(baseRaw, headRaw));

    // 2. Escanear migraciones SQL nuevas en el rango baseRef..HEAD
    const diffRaw = runGit(['diff', '--name-status', '--no-renames', `${resolvedBase}...HEAD`], true) || '';
    const addedMigrations = diffRaw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(/\t+/);
        return { status: parts[0]?.[0] || 'M', file: normalizePath(parts[parts.length - 1] || '') };
      })
      .filter((e) => e.status === 'A' && /^supabase\/migrations\/.*\.sql$/i.test(e.file));

    for (const m of addedMigrations) {
      const abs = path.join(ROOT_DIR, m.file);
      if (fs.existsSync(abs)) {
        errors.push(...scanNewMigrationSql(m.file, fs.readFileSync(abs, 'utf8')));
      }
    }
  }

  // 3. Escaneo completo de frontend/src/ contra la línea base
  errors.push(...evaluateFrontendWalls(baseline));

  if (errors.length > 0) {
    console.error('========================================================================');
    console.error('❌ BLOQUEO DE MUROS DETERMINISTAS (CI)');
    console.error('========================================================================');
    for (const err of errors) console.error(`  • ${err}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log(
    `✅ [Code-Walls CI] Muros 1–3 y monotonicidad aprobados (base=${baseRef}, Pista B=${baseline.pistaB.totalRegisteredFindings} hallazgos opacos).`
  );
  process.exit(0);
}

function handleCheckAll() {
  const baseline = loadBaseline();
  const errors = evaluateFrontendWalls(baseline);
  if (errors.length > 0) {
    for (const err of errors) console.error(`❌ ${err}`);
    process.exit(1);
  }
  console.log('✅ [Code-Walls] Escaneo completo aprobado (0 violaciones sobre línea base).');
  process.exit(0);
}

function handleSimulate(simCase) {
  const baseline = loadBaseline();
  let errors = [];

  switch (simCase) {
    case 'empty-catch': {
      const res = scanTsVueFile('frontend/src/views/SimView.vue', '<script setup lang="ts">\ntry { foo(); } catch {}\n</script>');
      if (res.emptyCatches.length > 0) errors.push('[SIMULATE] Muro 1 atrapó catch {} vacío.');
      break;
    }
    case 'sql-swallow': {
      errors = scanNewMigrationSql(
        'supabase/migrations/20990101000000_sim.sql',
        `CREATE OR REPLACE FUNCTION public.sim_fn() RETURNS jsonb AS $$
         BEGIN RETURN '{}'::jsonb; EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('success', false); END;
         $$ LANGUAGE plpgsql;`
      );
      break;
    }
    case 'view-supabase': {
      const res = scanTsVueFile('frontend/src/views/SimPosView.vue', '<script setup lang="ts">\nsupabase.from("sales").select("*");\n</script>');
      if (res.directSupabaseCalls.length > 0) errors.push('[SIMULATE] Muro 2 atrapó supabase.from en views/.');
      break;
    }
    case 'dynamic-rpc': {
      const res = scanTsVueFile('frontend/src/data/repositories/simRepo.ts', 'export function x(fn: string) { return supabase.rpc(fn); }');
      if (res.dynamicRpcs.length > 0) errors.push('[SIMULATE] Muro 2 atrapó .rpc(variable) dinámico.');
      break;
    }
    case 'sql-no-grant': {
      errors = scanNewMigrationSql(
        'supabase/migrations/20990101000001_sim.sql',
        'CREATE TABLE public.sim_ledger (id uuid primary key);'
      );
      break;
    }
    case 'sql-raw-policy': {
      errors = scanNewMigrationSql(
        'supabase/migrations/20990101000002_sim.sql',
        'CREATE POLICY "bad_pol" ON public.sim_ledger FOR SELECT USING (true);'
      );
      break;
    }
    case 'baseline-increase': {
      const baseRaw = JSON.stringify(baseline);
      const mutated = structuredClone(baseline);
      mutated.walls.emptyCatchByFile['frontend/src/views/NuevoView.vue'] = 1;
      errors = checkBaselineMonotonicity(baseRaw, JSON.stringify(mutated));
      break;
    }
    default:
      console.error(`Caso --simulate desconocido: ${simCase}`);
      process.exit(2);
  }

  if (errors.length > 0) {
    for (const e of errors) console.error(`❌ ${e}`);
    process.exit(1);
  }
  console.log(`⚠️ [SIMULATE] El caso '${simCase}' NO produjo bloqueo.`);
  process.exit(0);
}

const argv = process.argv.slice(2);
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMain) {
  if (argv.includes('--pre-commit')) {
    handlePreCommit();
  } else if (argv.includes('--ci')) {
    const baseIdx = argv.indexOf('--base');
    const baseRef = baseIdx !== -1 && argv[baseIdx + 1] ? argv[baseIdx + 1] : 'origin/master';
    handleCi(baseRef);
  } else if (argv.includes('--check-all')) {
    handleCheckAll();
  } else if (argv.includes('--simulate')) {
    const idx = argv.indexOf('--simulate');
    handleSimulate(argv[idx + 1] || '');
  } else {
    handleCheckAll();
  }
}
