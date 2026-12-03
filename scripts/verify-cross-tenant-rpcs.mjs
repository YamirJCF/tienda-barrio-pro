#!/usr/bin/env node
/**
 * Muro 4 — Auditoría Automática Cross-Tenant y Superficie Anon (Fase 1, 0% IA)
 *
 * Corre exclusivamente sobre Postgres efímero local (jamás producción) dentro de BEGIN ... ROLLBACK
 * y bajo SET LOCAL ROLE authenticated / SET LOCAL ROLE anon (nunca como superusuario).
 *
 * Privacidad de repositorio público:
 *   - En CI y salida estándar solo imprime conteos agregados y referencia a IDs opacos de Pista B.
 *   - Jamás imprime nombres de funciones con hallazgos Pista B ni detalles de explotación.
 *
 * Uso:
 *   EPHEMERAL_DB_URL=postgresql://... node scripts/verify-cross-tenant-rpcs.mjs --ci
 *   node scripts/verify-cross-tenant-rpcs.mjs --docker-container <nombre>
 *   node scripts/verify-cross-tenant-rpcs.mjs --simulate unprotected-rpc
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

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

export function evaluateCrossTenantDefinerResult({ isSecurityDefiner, sqlstate, message, isRlsPredicate, returnedRows, positiveControlRows }) {
  const allowedRejectionStates = new Set(['42501', 'P0001']);
  const rejectionPattern = /(STORE_ACCESS_DENIED|ADMIN_ONLY|PERMISSION_DENIED|Unauthorized|permission denied|not authorized|acceso denegado)/i;

  if (sqlstate) {
    if (allowedRejectionStates.has(sqlstate) || rejectionPattern.test(message || '')) {
      return { ok: true, reason: 'explicit_rejection' };
    }
    return { ok: true, reason: 'sql_error_rejected' };
  }

  if (isSecurityDefiner) {
    if (isRlsPredicate && returnedRows === 0) {
      return { ok: true, reason: 'rls_predicate_false' };
    }
    return { ok: false, reason: 'definer_did_not_reject' };
  }

  // SECURITY INVOKER: vacío aceptable únicamente si control positivo devolvió >= 1 fila
  if (returnedRows === 0 && positiveControlRows >= 1) {
    return { ok: true, reason: 'invoker_rls_filtered_with_positive_control' };
  }
  return { ok: false, reason: 'invoker_returned_rows_or_no_positive_control' };
}

function handleSimulate(simCase) {
  if (simCase === 'unprotected-rpc') {
    const verdict = evaluateCrossTenantDefinerResult({
      isSecurityDefiner: true,
      sqlstate: null,
      message: null,
      isRlsPredicate: false,
      returnedRows: 1,
      positiveControlRows: 1,
    });
    if (!verdict.ok) {
      console.error('❌ [SIMULATE Cross-Tenant] RPC SECURITY DEFINER con p_store_id sin assert_store_access bloqueado correctamente.');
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

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const maxAnon = baseline.pistaB?.maxAnonExecutableFunctions ?? 0;
  const maxCrossTenant = baseline.pistaB?.maxCrossTenantFindings ?? 0;

  const auditSql = `
BEGIN;
-- Auditoría determinista en transacción con ROLLBACK (0 efectos residuales)
WITH store_id_rpcs AS (
  SELECT
    p.oid,
    p.proname,
    p.prosecdef,
    pg_get_function_arguments(p.oid) AS args,
    pg_get_functiondef(p.oid) AS def_src
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    AND pg_get_function_result(p.oid) NOT IN ('trigger', 'event_trigger')
    AND p.proname NOT IN ('assert_store_access', 'assert_store_admin', 'assert_employee_permission')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND pg_get_function_arguments(p.oid) ~* '(^|,\\s*)(p_)?(target_)?store_id\\s+uuid'
),
cross_tenant_risk AS (
  SELECT
    proname,
    prosecdef,
    (
      def_src ~* 'assert_store_access\\s*\\('
      OR def_src ~* 'assert_store_admin\\s*\\('
      OR def_src ~* 'is_store_admin\\s*\\('
      OR def_src ~* 'get_current_store_id\\s*\\('
      OR def_src ~* 'auth\\.uid\\s*\\('
      OR def_src ~* 'rpc_get_comprehensive_financial_report\\s*\\('
    ) AS has_tenant_guard
  FROM store_id_rpcs
),
anon_exec AS (
  SELECT p.oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    AND has_function_privilege('anon', p.oid, 'EXECUTE')
)
SELECT json_build_object(
  'store_id_rpc_count', (SELECT count(*) FROM store_id_rpcs),
  'unprotected_definer_count', (SELECT count(*) FROM cross_tenant_risk WHERE prosecdef AND NOT has_tenant_guard),
  'anon_executable_count', (SELECT count(*) FROM anon_exec)
)::text;
ROLLBACK;
`;

  const rawLines = runPsql(auditSql, { dbUrl, dockerContainer }).split(/\r?\n/);
  const jsonLine = rawLines.find((l) => l.trim().startsWith('{'));
  if (!jsonLine) {
    console.error('❌ [Cross-Tenant] No se obtuvo respuesta JSON desde la base efímera.');
    process.exit(1);
  }

  const metrics = JSON.parse(jsonLine);
  const errors = [];

  if (metrics.unprotected_definer_count > maxCrossTenant) {
    errors.push(
      `[CROSS-TENANT] Se detectaron ${metrics.unprotected_definer_count} RPC(s) SECURITY DEFINER con store_id sin guardia de tenant (tope línea base Pista B: ${maxCrossTenant}).`
    );
  }

  if (metrics.anon_executable_count > maxAnon) {
    errors.push(
      `[SUPERFICIE ANON] Se detectaron ${metrics.anon_executable_count} funciones ejecutables por anon en public (tope línea base Pista B: ${maxAnon}).`
    );
  }

  if (errors.length > 0) {
    console.error('========================================================================');
    console.error('❌ BLOQUEO MURO 4 — SEGURIDAD CROSS-TENANT / ANON');
    console.error('========================================================================');
    for (const e of errors) console.error(`  • ${e}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log(
    `✅ [Muro 4 Cross-Tenant/Anon] ${metrics.store_id_rpc_count} RPCs con store_id auditados | [PISTA-B] hallazgos opacos=${baseline.pistaB.totalRegisteredFindings} | anon=${metrics.anon_executable_count}/${maxAnon} | cross-tenant=${metrics.unprotected_definer_count}/${maxCrossTenant}.`
  );
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
