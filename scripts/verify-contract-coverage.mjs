#!/usr/bin/env node
/**
 * Auditor Estructural de Cobertura de Contratos SQL (Fase 2 — Capa 2, 0% IA)
 *
 * Verifica mecánicamente que cada supabase/tests/contracts/<rpc>.test.sql cubra
 * el 100% de errors[], permissions[] e invariants[] de su contracts/rpc/<rpc>.contract.json
 * usando los helpers obligatorios pg_temp.assert_* fuera de comentarios SQL,
 * dentro de transacción (BEGIN ... ROLLBACK) y bajo SET LOCAL ROLE.
 *
 * Modos:
 *   node scripts/verify-contract-coverage.mjs --contract <path> --test <path>
 *   node scripts/verify-contract-coverage.mjs --check-all
 *   node scripts/verify-contract-coverage.mjs --simulate <case>
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateContractSchema } from './render-contract-summary.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const RPC_CONTRACTS_DIR = path.join(ROOT_DIR, 'contracts', 'rpc');
const CONTRACT_TESTS_DIR = path.join(ROOT_DIR, 'supabase', 'tests', 'contracts');

export function stripSqlComments(sql) {
  return String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasHelperCallWithId(cleanSql, helperName, caseId) {
  const re = new RegExp(
    `\\bpg_temp\\.${escapeRegExp(helperName)}\\s*\\(\\s*'${escapeRegExp(caseId)}'\\s*,`,
    'i'
  );
  return re.test(cleanSql);
}

export function evaluateContractTestCoverage(contract, testSqlRaw) {
  const errors = [];

  const schemaErrors = validateContractSchema(contract);
  if (schemaErrors.length > 0) {
    return {
      ok: false,
      errors: [`Contrato inválido: ${schemaErrors.join(' | ')}`],
      summary: null,
    };
  }

  const clean = stripSqlComments(testSqlRaw);

  // 1. Transacción y rol no-superusuario obligatorios
  if (!/\bBEGIN\s*;/i.test(clean)) {
    errors.push('[ESTRUCTURA] El test SQL debe iniciar con BEGIN; explícito.');
  }
  if (!/\bROLLBACK\s*;/i.test(clean)) {
    errors.push('[ESTRUCTURA] El test SQL debe cerrar con ROLLBACK; explícito.');
  }
  if (!/\bSET\s+LOCAL\s+ROLE\s+(?:authenticated|anon)\b/i.test(clean)) {
    errors.push(
      '[SEGURIDAD] El test SQL debe ejecutar pruebas bajo SET LOCAL ROLE authenticated o SET LOCAL ROLE anon (nunca como superusuario).'
    );
  }

  // 2. Cobertura 100% de errors[] mediante pg_temp.assert_rpc_error('<id>', ...)
  let coveredErrors = 0;
  for (const errItem of contract.errors) {
    if (hasHelperCallWithId(clean, 'assert_rpc_error', errItem.id)) {
      coveredErrors += 1;
    } else {
      errors.push(
        `[COBERTURA ERROR] Falta llamada activa pg_temp.assert_rpc_error('${errItem.id}', ...) para el error ${errItem.code}.`
      );
    }
  }

  // 3. Cobertura 100% de permissions[]
  let coveredPermissions = 0;
  for (const perm of contract.permissions) {
    if (perm.allowed === false) {
      if (hasHelperCallWithId(clean, 'assert_permission_denied', perm.id)) {
        coveredPermissions += 1;
      } else {
        errors.push(
          `[COBERTURA PERMISO] Falta llamada activa pg_temp.assert_permission_denied('${perm.id}', ...) para rol '${perm.role}'.`
        );
      }
    } else {
      const okAllowed =
        hasHelperCallWithId(clean, 'assert_permission_allowed', perm.id) ||
        hasHelperCallWithId(clean, 'assert_invariant_zero', perm.id);
      if (okAllowed) {
        coveredPermissions += 1;
      } else {
        errors.push(
          `[COBERTURA PERMISO] Falta llamada activa pg_temp.assert_permission_allowed('${perm.id}', ...) para permiso positivo de '${perm.role}'.`
        );
      }
    }
  }

  // 4. Cobertura 100% de invariants[] mediante pg_temp.assert_invariant_zero('<id>', ...)
  let coveredInvariants = 0;
  for (const inv of contract.invariants) {
    if (hasHelperCallWithId(clean, 'assert_invariant_zero', inv.id)) {
      coveredInvariants += 1;
    } else {
      errors.push(
        `[COBERTURA INVARIANTE] Falta llamada activa pg_temp.assert_invariant_zero('${inv.id}', ...).`
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      rpcName: contract.rpcName,
      errors: `${coveredErrors}/${contract.errors.length}`,
      permissions: `${coveredPermissions}/${contract.permissions.length}`,
      invariants: `${coveredInvariants}/${contract.invariants.length}`,
    },
  };
}

function handlePair(contractPath, testPath) {
  if (!fs.existsSync(contractPath)) {
    console.error(`❌ Contrato no encontrado: ${contractPath}`);
    process.exit(1);
  }
  if (!fs.existsSync(testPath)) {
    console.error(`❌ Test SQL no encontrado: ${testPath}`);
    process.exit(1);
  }
  const contract = JSON.parse(fs.readFileSync(contractPath, 'utf8'));
  const testSql = fs.readFileSync(testPath, 'utf8');
  const res = evaluateContractTestCoverage(contract, testSql);

  if (!res.ok) {
    console.error(`❌ [Contract-Coverage] Cobertura incompleta en ${path.basename(testPath)}:`);
    for (const e of res.errors) console.error(`  • ${e}`);
    process.exit(1);
  }

  console.log(
    `✅ [Contract-Coverage] ${res.summary.rpcName}: errors=${res.summary.errors} | permissions=${res.summary.permissions} | invariants=${res.summary.invariants} (100%).`
  );
  process.exit(0);
}

function handleCheckAll() {
  if (!fs.existsSync(CONTRACT_TESTS_DIR)) {
    console.log('✅ [Contract-Coverage] Sin tests de contrato aún en supabase/tests/contracts/ (0 verificados).');
    process.exit(0);
  }

  const testFiles = fs
    .readdirSync(CONTRACT_TESTS_DIR)
    .filter((f) => f.endsWith('.test.sql'))
    .sort();

  if (testFiles.length === 0) {
    console.log('✅ [Contract-Coverage] Sin tests de contrato aún en supabase/tests/contracts/ (0 verificados).');
    process.exit(0);
  }

  const allErrors = [];
  for (const tf of testFiles) {
    const rpcName = tf.replace(/\.test\.sql$/, '');
    const contractPath = path.join(RPC_CONTRACTS_DIR, `${rpcName}.contract.json`);
    const testPath = path.join(CONTRACT_TESTS_DIR, tf);

    if (!fs.existsSync(contractPath)) {
      allErrors.push(`[HUÉRFANO] ${tf} no tiene contrato correspondiente en contracts/rpc/${rpcName}.contract.json.`);
      continue;
    }

    const contract = JSON.parse(fs.readFileSync(contractPath, 'utf8'));
    const testSql = fs.readFileSync(testPath, 'utf8');
    const res = evaluateContractTestCoverage(contract, testSql);
    if (!res.ok) {
      for (const e of res.errors) allErrors.push(`[${tf}] ${e}`);
    }
  }

  if (allErrors.length > 0) {
    console.error('========================================================================');
    console.error('❌ BLOQUEO DE COBERTURA ESTRUCTURAL DE CONTRATOS');
    console.error('========================================================================');
    for (const e of allErrors) console.error(`  • ${e}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log(`✅ [Contract-Coverage] ${testFiles.length} test(s) de contrato con cobertura estructural 100%.`);
  process.exit(0);
}

function handleSimulate(simCase) {
  const sampleContract = {
    schemaVersion: '1.0',
    rpcName: 'rpc_sim_coverage',
    priority: 'P1',
    description_es: 'Contrato simulado para cobertura.',
    signature: {
      security: 'DEFINER',
      params: [{ name: 'p_store_id', type: 'uuid', required: true, description_es: 'ID tienda' }],
      returns: { type: 'jsonb', description_es: 'JSON' },
    },
    permissions: [
      { id: 'PERM_OWNER_OK', role: 'owner_a', allowed: true, description_es: 'Owner A permitido' },
      { id: 'PERM_CROSS_TENANT', role: 'owner_b', allowed: false, description_es: 'Owner B rechazado' },
    ],
    errors: [
      { id: 'ERR_ZERO_AMOUNT', code: 'INVALID_AMOUNT', description_es: 'Monto debe ser positivo' },
    ],
    invariants: [
      { id: 'INV_NET_BALANCE', description_es: 'El saldo final coincide exactamente' },
    ],
    tables: { touched: ['cash_movements'], untouched: ['sales'] },
  };

  const validSql = `
BEGIN;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed('PERM_OWNER_OK', 'SELECT 1');
SELECT pg_temp.assert_permission_denied('PERM_CROSS_TENANT', 'SELECT public.rpc_sim_coverage(NULL)', 'STORE_ACCESS_DENIED');
SELECT pg_temp.assert_rpc_error('ERR_ZERO_AMOUNT', 'SELECT public.rpc_sim_coverage(NULL)', 'INVALID_AMOUNT');
SELECT pg_temp.assert_invariant_zero('INV_NET_BALANCE', 0, 'Saldo consistente');
ROLLBACK;
`;

  const cases = {
    'valid-100': validSql,
    'missing-error': validSql.replace(/SELECT pg_temp\.assert_rpc_error[^\n]+/, ''),
    'missing-permission-denied': validSql.replace(/SELECT pg_temp\.assert_permission_denied[^\n]+/, ''),
    'missing-permission-allowed': validSql.replace(/SELECT pg_temp\.assert_permission_allowed[^\n]+/, ''),
    'missing-invariant': validSql.replace(/SELECT pg_temp\.assert_invariant_zero[^\n]+/, ''),
    'commented-assertion': validSql.replace(
      "SELECT pg_temp.assert_rpc_error('ERR_ZERO_AMOUNT'",
      "-- SELECT pg_temp.assert_rpc_error('ERR_ZERO_AMOUNT'"
    ),
    'missing-set-local-role': validSql.replace('SET LOCAL ROLE authenticated;', ''),
    'missing-rollback': validSql.replace('ROLLBACK;', ''),
  };

  if (!(simCase in cases)) {
    console.error(`Caso --simulate desconocido: ${simCase}`);
    process.exit(2);
  }

  const res = evaluateContractTestCoverage(sampleContract, cases[simCase]);
  if (!res.ok) {
    for (const e of res.errors) console.error(`❌ ${e}`);
    process.exit(1);
  }
  console.log(`✅ [SIMULATE Contract-Coverage] Caso '${simCase}' aprobado.`);
  process.exit(0);
}

const argv = process.argv.slice(2);
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMain) {
  if (argv.includes('--simulate')) {
    const idx = argv.indexOf('--simulate');
    handleSimulate(argv[idx + 1] || '');
  } else if (argv.includes('--contract') && argv.includes('--test')) {
    const cIdx = argv.indexOf('--contract');
    const tIdx = argv.indexOf('--test');
    handlePair(path.resolve(process.cwd(), argv[cIdx + 1]), path.resolve(process.cwd(), argv[tIdx + 1]));
  } else {
    handleCheckAll();
  }
}
