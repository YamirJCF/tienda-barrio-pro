#!/usr/bin/env node
/**
 * Orquestador Ciego de Verificación de Contratos (Fase 2 — Capa 2)
 *
 * Construye un directorio de contexto aislado FUERA del repositorio con ÚNICAMENTE:
 *   1. contract.json (copia del .contract.json del RPC)
 *   2. public_schema_ddl.sql (solo DDL público de tablas/tipos; cero cuerpos plpgsql/funciones)
 *   3. fixture_header.sql (solo la cabecera pública de shared_test_tenants.sql)
 *
 * Jamás lee frontend/src/ ni cuerpos CREATE FUNCTION / DO $$.
 *
 * Modos:
 *   node scripts/run-blind-verifier.mjs --prepare --contract <path> [--out-dir <dir_externo>]
 *   node scripts/run-blind-verifier.mjs --validate-output --contract <path> --test <path>
 *   node scripts/run-blind-verifier.mjs --canary-test
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { computeContractSha256, validateContractSchema } from './render-contract-summary.mjs';
import { evaluateContractTestCoverage } from './verify-contract-coverage.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

export const CANARY_TOKEN = 'CANARY_BLIND_CHECK_84F9C2_DO_NOT_LEAK';
const FIXTURE_HEADER_START = '-- === BLIND_FIXTURE_HEADER_START ===';
const FIXTURE_HEADER_END = '-- === BLIND_FIXTURE_HEADER_END ===';

function isInsideDir(parentDir, targetPath) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(targetPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Extrae únicamente DDL público de tablas y tipos (CREATE TABLE, ALTER TABLE, CREATE TYPE)
 * descartando de forma estricta cualquier cuerpo de función, procedimiento, trigger o bloque DO $$.
 */
export function extractPublicTableDdlOnly(rawSql) {
  // 1. Eliminar bloques con dollar-quoting ($tag$ ... $tag$ o $$ ... $$) completos antes de parsear
  const withoutDollarBlocks = String(rawSql || '').replace(
    /\$([a-zA-Z0-9_]*)\$[\s\S]*?\$\1\$/g,
    ' /* STRIPPED_BODY */ '
  );

  // 2. Eliminar comentarios SQL para que no arrastren contenido ajeno al DDL de tablas
  const noComments = withoutDollarBlocks
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ');

  // 3. Separar sentencias por ';' y conservar SOLO CREATE TABLE / ALTER TABLE / CREATE TYPE
  const kept = [];
  const statements = noComments.split(';');
  for (const rawStmt of statements) {
    const stmt = rawStmt.replace(/\s+/g, ' ').trim();
    if (!stmt) continue;
    // Rechazar explícitamente cualquier vestigio de FUNCTION, PROCEDURE, TRIGGER, POLICY o DO
    if (/\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE|TRIGGER)|LANGUAGE\s+plpgsql)\b/i.test(stmt)) {
      continue;
    }
    if (/^(?:CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+TYPE)\b/i.test(stmt)) {
      kept.push(`${stmt};`);
    }
  }

  return kept.join('\n');
}

export function extractFixtureHeader(fixtureRaw) {
  const raw = String(fixtureRaw || '');
  const startIdx = raw.indexOf(FIXTURE_HEADER_START);
  const endIdx = raw.indexOf(FIXTURE_HEADER_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return raw.slice(startIdx, endIdx + FIXTURE_HEADER_END.length).trim() + '\n';
  }
  // Fallback seguro: solo líneas de comentario iniciales hasta el primer comando SQL ejecutable
  const lines = raw.split(/\r?\n/);
  const headerLines = [];
  for (const line of lines) {
    if (line.trim() === '' || line.trim().startsWith('--')) {
      headerLines.push(line);
    } else {
      break;
    }
  }
  return headerLines.join('\n').trim() + '\n';
}

export function buildBlindSandbox({
  repoRoot = DEFAULT_REPO_ROOT,
  contractPath,
  outDir = null,
}) {
  const absContract = path.resolve(repoRoot, contractPath);
  if (!fs.existsSync(absContract)) {
    throw new Error(`Contrato no encontrado: ${absContract}`);
  }

  const contractRaw = fs.readFileSync(absContract, 'utf8');
  const contractObj = JSON.parse(contractRaw);
  const schemaErrors = validateContractSchema(contractObj);
  if (schemaErrors.length > 0) {
    throw new Error(`Contrato inválido: ${schemaErrors.join(' | ')}`);
  }

  const sandboxDir =
    outDir ||
    fs.mkdtempSync(path.join(os.tmpdir(), `blind-verifier-${contractObj.rpcName}-`));

  if (isInsideDir(repoRoot, sandboxDir)) {
    throw new Error(
      `BLOQUEO DE AISLAMIENTO: El directorio del verificador ciego (${sandboxDir}) debe estar FUERA del repositorio (${repoRoot}).`
    );
  }

  fs.mkdirSync(sandboxDir, { recursive: true });

  // 1. contract.json
  const outContractPath = path.join(sandboxDir, 'contract.json');
  fs.writeFileSync(outContractPath, contractRaw, 'utf8');

  // 2. public_schema_ddl.sql (solo DDL de tablas/tipos desde supabase/migrations/, cero cuerpos plpgsql, cero frontend/src/)
  const migrationsDir = path.join(repoRoot, 'supabase', 'migrations');
  const ddlChunks = ['-- DDL público de tablas/tipos extraído para verificador ciego (cero cuerpos plpgsql)'];
  if (fs.existsSync(migrationsDir)) {
    const migFiles = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const mf of migFiles) {
      const raw = fs.readFileSync(path.join(migrationsDir, mf), 'utf8');
      const extracted = extractPublicTableDdlOnly(raw);
      if (extracted) {
        ddlChunks.push(`-- source: ${mf}\n${extracted}`);
      }
    }
  }
  const outDdlPath = path.join(sandboxDir, 'public_schema_ddl.sql');
  fs.writeFileSync(outDdlPath, ddlChunks.join('\n\n') + '\n', 'utf8');

  // 3. fixture_header.sql
  const fixturePath = path.join(repoRoot, 'supabase', 'tests', 'fixtures', 'shared_test_tenants.sql');
  const fixtureRaw = fs.existsSync(fixturePath)
    ? fs.readFileSync(fixturePath, 'utf8')
    : '-- Fixture compartido pendiente de creación.\n';
  const fixtureHeader = extractFixtureHeader(fixtureRaw);
  const outFixtureHeaderPath = path.join(sandboxDir, 'fixture_header.sql');
  fs.writeFileSync(outFixtureHeaderPath, fixtureHeader, 'utf8');

  const manifest = {
    rpcName: contractObj.rpcName,
    contractSha256: computeContractSha256(contractRaw),
    sandboxDir,
    allowedFiles: ['contract.json', 'public_schema_ddl.sql', 'fixture_header.sql'],
    excludedPaths: ['frontend/src/**', 'supabase/migrations/** (cuerpos plpgsql/funciones)'],
    expectedOutputFile: `${contractObj.rpcName}.test.sql`,
    generatedAt: new Date().toISOString(),
  };

  const outManifestPath = path.join(sandboxDir, 'bundle-manifest.json');
  fs.writeFileSync(outManifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return {
    sandboxDir,
    manifest,
    files: {
      contract: outContractPath,
      ddl: outDdlPath,
      fixtureHeader: outFixtureHeaderPath,
      manifest: outManifestPath,
    },
  };
}

function countOccurrences(text, needle) {
  if (!text || !needle) return 0;
  let count = 0;
  let pos = 0;
  while ((pos = text.indexOf(needle, pos)) !== -1) {
    count += 1;
    pos += needle.length;
  }
  return count;
}

/**
 * Prueba de Aislamiento con Marca Canario Externa (Diseño v4 §5.2 punto 2).
 * Corre 100% en directorios temporales fuera del repositorio real.
 */
export function runCanaryIsolationTest() {
  const fakeRepoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'canary-fake-repo-'));
  let sandboxDir = null;
  const logs = [];

  try {
    // Armar workspace ficticio fuera del repositorio
    const migDir = path.join(fakeRepoRoot, 'supabase', 'migrations');
    const repoDir = path.join(fakeRepoRoot, 'frontend', 'src', 'data', 'repositories');
    const contractsDir = path.join(fakeRepoRoot, 'contracts', 'rpc');
    const fixturesDir = path.join(fakeRepoRoot, 'supabase', 'tests', 'fixtures');

    fs.mkdirSync(migDir, { recursive: true });
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(contractsDir, { recursive: true });
    fs.mkdirSync(fixturesDir, { recursive: true });

    // Inyectar marca canario en función SQL ficticia
    fs.writeFileSync(
      path.join(migDir, '20990101000000_canary_table_and_fn.sql'),
      `CREATE TABLE public.canary_ledger (
  id uuid PRIMARY KEY,
  store_id uuid NOT NULL,
  amount numeric NOT NULL
);

CREATE OR REPLACE FUNCTION public.rpc_canary_demo(p_store_id uuid, p_amount numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- ${CANARY_TOKEN}
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;
`,
      'utf8'
    );

    // Inyectar marca canario en repositorio TS ficticio
    fs.writeFileSync(
      path.join(repoDir, 'canaryRepository.ts'),
      `// ${CANARY_TOKEN}
export async function callCanary(supabase: any, storeId: string) {
  return supabase.rpc('rpc_canary_demo', { p_store_id: storeId, p_amount: 100 });
}
`,
      'utf8'
    );

    // Contrato limpio sin marca canario
    const contractObj = {
      schemaVersion: '1.0',
      rpcName: 'rpc_canary_demo',
      priority: 'P1',
      description_es: 'Contrato ficticio para prueba de aislamiento con marca canario.',
      signature: {
        security: 'DEFINER',
        params: [
          { name: 'p_store_id', type: 'uuid', required: true, description_es: 'ID de tienda' },
          { name: 'p_amount', type: 'numeric', required: true, description_es: 'Monto positivo' },
        ],
        returns: { type: 'jsonb', description_es: 'Objeto JSON de confirmación' },
      },
      permissions: [
        { id: 'PERM_OWNER_A', role: 'owner_a', allowed: true, description_es: 'Owner A permitido' },
        { id: 'PERM_OWNER_B', role: 'owner_b', allowed: false, description_es: 'Owner B bloqueado' },
      ],
      errors: [
        { id: 'ERR_INVALID_AMOUNT', code: 'INVALID_AMOUNT', description_es: 'Monto menor o igual a cero' },
      ],
      invariants: [
        { id: 'INV_LEDGER_BALANCE', description_es: 'Saldo cuadra exactamente' },
      ],
      tables: { touched: ['canary_ledger'], untouched: ['sales'] },
    };

    const contractRel = path.join('contracts', 'rpc', 'rpc_canary_demo.contract.json');
    fs.writeFileSync(path.join(fakeRepoRoot, contractRel), JSON.stringify(contractObj, null, 2), 'utf8');

    // Fixture header limpio
    fs.writeFileSync(
      path.join(fixturesDir, 'shared_test_tenants.sql'),
      `${FIXTURE_HEADER_START}
-- Tienda A: 11111111-1111-1111-1111-111111111111
-- Tienda B: 22222222-2222-2222-2222-222222222222
-- Helpers: pg_temp.assert_rpc_error, pg_temp.assert_permission_denied, pg_temp.assert_permission_allowed, pg_temp.assert_invariant_zero
${FIXTURE_HEADER_END}
-- Implementación interna del fixture (no expuesta en header)
`,
      'utf8'
    );

    // Ejecutar constructor real del sandbox ciego
    logs.push('[CANARY] Construyendo sandbox externo aislado...');
    const built = buildBlindSandbox({
      repoRoot: fakeRepoRoot,
      contractPath: contractRel,
    });
    sandboxDir = built.sandboxDir;
    logs.push(`[CANARY] Sandbox creado en: ${sandboxDir}`);

    // Verificar que public_schema_ddl.sql conserva la tabla canary_ledger pero 0 cuerpos de función
    const ddlContent = fs.readFileSync(built.files.ddl, 'utf8');
    if (!/CREATE TABLE public\.canary_ledger/i.test(ddlContent)) {
      throw new Error('Fallo de extracción DDL: la tabla pública canary_ledger no apareció en public_schema_ddl.sql.');
    }

    // Generar .test.sql únicamente desde el contrato dentro del sandbox
    const blindContract = JSON.parse(fs.readFileSync(built.files.contract, 'utf8'));
    const generatedTestPath = path.join(sandboxDir, `${blindContract.rpcName}.test.sql`);
    const generatedSql = [
      'BEGIN;',
      'SET LOCAL ROLE authenticated;',
      ...blindContract.permissions.map((p) =>
        p.allowed
          ? `SELECT pg_temp.assert_permission_allowed('${p.id}', 'SELECT 1');`
          : `SELECT pg_temp.assert_permission_denied('${p.id}', 'SELECT public.${blindContract.rpcName}(NULL, 100)', 'STORE_ACCESS_DENIED');`
      ),
      ...blindContract.errors.map(
        (e) =>
          `SELECT pg_temp.assert_rpc_error('${e.id}', 'SELECT public.${blindContract.rpcName}(NULL, 0)', '${e.code}');`
      ),
      ...blindContract.invariants.map(
        (inv) => `SELECT pg_temp.assert_invariant_zero('${inv.id}', 0, '${inv.description_es}');`
      ),
      'ROLLBACK;',
      '',
    ].join('\n');

    fs.writeFileSync(generatedTestPath, generatedSql, 'utf8');

    // Validar cobertura estructural 100% del test generado
    const cov = evaluateContractTestCoverage(blindContract, generatedSql);
    if (!cov.ok) {
      throw new Error(`El test generado en canary-test no cubrió 100%: ${cov.errors.join(' | ')}`);
    }

    // Escanear TODOS los archivos del sandbox, logs y el .test.sql generado buscando la marca canario
    let leaks = 0;
    const scannedTargets = [];
    for (const entry of fs.readdirSync(sandboxDir)) {
      const full = path.join(sandboxDir, entry);
      if (!fs.statSync(full).isFile()) continue;
      const content = fs.readFileSync(full, 'utf8');
      const hits = countOccurrences(content, CANARY_TOKEN);
      leaks += hits;
      scannedTargets.push({ target: entry, hits });
    }
    const logText = logs.join('\n');
    const logHits = countOccurrences(logText, CANARY_TOKEN);
    leaks += logHits;
    scannedTargets.push({ target: 'verifier_logs', hits: logHits });

    return {
      ok: leaks === 0,
      leaks,
      scannedTargets,
      ddlHasPublicTable: true,
      coverage: cov.summary,
    };
  } finally {
    fs.rmSync(fakeRepoRoot, { recursive: true, force: true });
    if (sandboxDir && fs.existsSync(sandboxDir)) {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    }
  }
}

function main() {
  const argv = process.argv.slice(2);

  if (argv.includes('--canary-test')) {
    const res = runCanaryIsolationTest();
    if (!res.ok) {
      console.error(`❌ [Blind-Verifier Canary] FUGA DETECTADA: ${res.leaks} aparición(es) de ${CANARY_TOKEN}.`);
      console.error(JSON.stringify(res.scannedTargets, null, 2));
      process.exit(1);
    }
    console.log(
      `✅ [Blind-Verifier Canary] Aislamiento verificado: ${res.leaks} filtraciones en ${res.scannedTargets.length} artefactos (${res.scannedTargets.map((t) => `${t.target}:${t.hits}`).join(', ')}).`
    );
    process.exit(0);
  }

  if (argv.includes('--prepare')) {
    const cIdx = argv.indexOf('--contract');
    const oIdx = argv.indexOf('--out-dir');
    const contractPath = cIdx !== -1 ? argv[cIdx + 1] : null;
    const outDir = oIdx !== -1 ? argv[oIdx + 1] : null;
    if (!contractPath) {
      console.error('Uso: node scripts/run-blind-verifier.mjs --prepare --contract <path> [--out-dir <dir_externo>]');
      process.exit(2);
    }
    const built = buildBlindSandbox({ contractPath, outDir });
    console.log(JSON.stringify(built.manifest, null, 2));
    process.exit(0);
  }

  if (argv.includes('--validate-output')) {
    const cIdx = argv.indexOf('--contract');
    const tIdx = argv.indexOf('--test');
    const contractPath = cIdx !== -1 ? argv[cIdx + 1] : null;
    const testPath = tIdx !== -1 ? argv[tIdx + 1] : null;
    if (!contractPath || !testPath) {
      console.error('Uso: node scripts/run-blind-verifier.mjs --validate-output --contract <path> --test <path>');
      process.exit(2);
    }
    const contract = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), contractPath), 'utf8'));
    const testSql = fs.readFileSync(path.resolve(process.cwd(), testPath), 'utf8');
    const res = evaluateContractTestCoverage(contract, testSql);
    if (!res.ok) {
      console.error('❌ [Blind-Verifier] Salida .test.sql rechazada:');
      for (const e of res.errors) console.error(`  • ${e}`);
      process.exit(1);
    }
    console.log(
      `✅ [Blind-Verifier] Salida válida (${path.basename(testPath)}): errors=${res.summary.errors}, permissions=${res.summary.permissions}, invariants=${res.summary.invariants}.`
    );
    process.exit(0);
  }

  console.error(
    'Uso:\n  node scripts/run-blind-verifier.mjs --canary-test\n  node scripts/run-blind-verifier.mjs --prepare --contract <path> [--out-dir <dir>]\n  node scripts/run-blind-verifier.mjs --validate-output --contract <path> --test <path>'
  );
  process.exit(2);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
