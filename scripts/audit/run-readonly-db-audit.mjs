#!/usr/bin/env node
/**
 * Script Local Reproducible de Auditoría de Solo Lectura (Base Efímera)
 *
 * Extrae el inventario de privilegios de tablas/vistas/secuencias/funciones del esquema public
 * y el estado de pg_default_acl desde una base Postgres efímera local.
 *
 * Por defecto escribe el reporte FUERA del repositorio público (en el directorio temporal del SO)
 * para evitar exponer hallazgos de Pista B en el repositorio público.
 *
 * Uso:
 *   EPHEMERAL_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres node scripts/audit/run-readonly-db-audit.mjs [--out <ruta>]
 *   node scripts/audit/run-readonly-db-audit.mjs --docker-container <nombre> [--out <ruta>]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function assertLocalDbUrl(dbUrl) {
  if (!dbUrl) return;
  const lower = dbUrl.toLowerCase();
  if (!lower.includes('127.0.0.1') && !lower.includes('localhost')) {
    throw new Error('BLOQUEO DE SEGURIDAD: Este script solo acepta una base efímera local (127.0.0.1/localhost).');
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

const argv = process.argv.slice(2);
const dockerIdx = argv.indexOf('--docker-container');
const dockerContainer = dockerIdx !== -1 ? argv[dockerIdx + 1] : null;
const outIdx = argv.indexOf('--out');
const outPath =
  outIdx !== -1 && argv[outIdx + 1]
    ? path.resolve(argv[outIdx + 1])
    : path.join(os.tmpdir(), `tbp-readonly-db-audit-${Date.now()}.json`);

const dbUrl = process.env.EPHEMERAL_DB_URL || '';

const query = `
SELECT json_build_object(
  'generated_at', NOW(),
  'server_version', current_setting('server_version'),
  'pg_default_acl_public_count', (
    SELECT count(*)
    FROM pg_default_acl d
    JOIN pg_namespace n ON n.oid = d.defaclnamespace
    WHERE n.nspname = 'public'
  ),
  'relations_privileges', (
    SELECT COALESCE(json_agg(row_to_json(r)), '[]'::json)
    FROM (
      SELECT
        c.relname AS object_name,
        c.relkind::text AS relkind,
        c.relrowsecurity AS rls_enabled,
        COALESCE(
          (SELECT json_agg(json_build_object('grantee', COALESCE(rolname, 'PUBLIC'), 'privilege', privilege_type) ORDER BY COALESCE(rolname, 'PUBLIC'), privilege_type)
           FROM aclexplode(c.relacl) a
           LEFT JOIN pg_roles ro ON ro.oid = a.grantee),
          '[]'::json
        ) AS grants
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
      ORDER BY c.relkind, c.relname
    ) r
  ),
  'functions_execute_matrix', (
    SELECT COALESCE(json_agg(row_to_json(f)), '[]'::json)
    FROM (
      SELECT
        p.oid::regprocedure::text AS signature,
        p.proname,
        p.prosecdef AS security_definer,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
        has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
      ORDER BY p.proname, signature
    ) f
  )
)::text;
`;

const raw = runPsql(query, { dbUrl, dockerContainer });
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(JSON.parse(raw), null, 2), 'utf8');
console.log(`✅ [Audit Readonly] Reporte generado fuera del repo en: ${outPath}`);
