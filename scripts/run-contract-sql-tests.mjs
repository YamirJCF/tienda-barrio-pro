#!/usr/bin/env node
/**
 * Ejecutor de Tests SQL de Contratos en Postgres Efímero Local (Fase 2 — Capa 2)
 *
 * Carga el fixture compartido (supabase/tests/fixtures/shared_test_tenants.sql)
 * y ejecuta cada supabase/tests/contracts/*.test.sql contra Postgres local efímero
 * (jamás producción) con ON_ERROR_STOP=1.
 *
 * Uso:
 *   EPHEMERAL_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres node scripts/run-contract-sql-tests.mjs --ci
 *   node scripts/run-contract-sql-tests.mjs --docker-container <nombre>
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const FIXTURE_PATH = path.join(ROOT_DIR, 'supabase', 'tests', 'fixtures', 'shared_test_tenants.sql');
const TESTS_DIR = path.join(ROOT_DIR, 'supabase', 'tests', 'contracts');

function assertLocalDbUrl(dbUrl) {
  if (!dbUrl) return;
  const lower = dbUrl.toLowerCase();
  if (!lower.includes('127.0.0.1') && !lower.includes('localhost')) {
    throw new Error('BLOQUEO DE SEGURIDAD: EPHEMERAL_DB_URL debe apuntar exclusivamente a localhost/127.0.0.1.');
  }
}

function runSql(combinedSql, { dbUrl, dockerContainer }) {
  if (dockerContainer) {
    return execFileSync(
      'docker',
      ['exec', '-i', dockerContainer, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
      { input: combinedSql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
    );
  }
  if (!dbUrl) {
    throw new Error('Debes proporcionar EPHEMERAL_DB_URL o --docker-container <nombre>.');
  }
  assertLocalDbUrl(dbUrl);
  return execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1'], {
    input: combinedSql,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function main() {
  const argv = process.argv.slice(2);
  const dockerIdx = argv.indexOf('--docker-container');
  const dockerContainer = dockerIdx !== -1 ? argv[dockerIdx + 1] : null;
  const dbUrl = process.env.EPHEMERAL_DB_URL || '';

  if (!fs.existsSync(TESTS_DIR)) {
    console.log('✅ [Contract-SQL-Tests] Sin tests en supabase/tests/contracts/ todavía (0 ejecutados).');
    process.exit(0);
  }

  const testFiles = fs
    .readdirSync(TESTS_DIR)
    .filter((f) => f.endsWith('.test.sql'))
    .sort();

  if (testFiles.length === 0) {
    console.log('✅ [Contract-SQL-Tests] Sin tests en supabase/tests/contracts/ todavía (0 ejecutados).');
    process.exit(0);
  }

  if (!fs.existsSync(FIXTURE_PATH)) {
    console.error(`❌ [Contract-SQL-Tests] Falta el fixture compartido: ${FIXTURE_PATH}`);
    process.exit(1);
  }

  const fixtureSql = fs.readFileSync(FIXTURE_PATH, 'utf8');

  for (const tf of testFiles) {
    const testSql = fs.readFileSync(path.join(TESTS_DIR, tf), 'utf8');
    // El test SQL ya abre BEGIN; ... ROLLBACK;. Inyectamos el fixture justo después de BEGIN;
    // para que helpers pg_temp.* y datos de prueba vivan dentro de la misma transacción efímera.
    const beginRe = /\bBEGIN\s*;/i;
    if (!beginRe.test(testSql)) {
      console.error(`❌ [Contract-SQL-Tests] ${tf} no contiene BEGIN; explícito.`);
      process.exit(1);
    }
    const combined = testSql.replace(beginRe, () => `BEGIN;\n${fixtureSql}\n`);
    try {
      runSql(combined, { dbUrl, dockerContainer });
      console.log(`✅ [Contract-SQL-Tests] PASS: ${tf}`);
    } catch (err) {
      console.error(`❌ [Contract-SQL-Tests] FAIL: ${tf}`);
      if (err.stderr) console.error(err.stderr);
      process.exit(1);
    }
  }

  console.log(`✅ [Contract-SQL-Tests] ${testFiles.length} test(s) de contrato ejecutados en verde.`);
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
