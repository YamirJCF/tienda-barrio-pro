#!/usr/bin/env node
/**
 * Verificador de Gobernanza de Contratos RPC y Candado de 3 Commits (Fase 2 — Capa 2, 0% IA)
 *
 * Reglas:
 *   1. Integridad SHA-256: todo contracts/rpc/<rpc>.contract.json debe tener esquema válido
 *      y coincidir exactamente con su huella registrada en contracts/approved-contracts.json.
 *   2. Candado de 3 Commits por SHA (local y CI):
 *      - Commit 1 (Contrato): contracts/rpc/*.contract.json + contracts/approved-contracts.json
 *        (no puede mezclarse con tests, fixture ni implementación).
 *      - Commit 2 (Test previo): supabase/tests/contracts/<rpc>.test.sql
 *        (exige contrato aprobado previo; no puede mezclarse con contrato ni implementación).
 *      - Commit 3 (Implementación): supabase/migrations/** y/o frontend/src/** (no tests)
 *        (prohibido tocar contratos, approved-contracts.json, fixture o .test.sql).
 *   3. LF-016: cambios en contracts/approved-contracts.json o supabase/tests/fixtures/*.sql
 *      exigen [LOCKFILE-APPROVED] en el mensaje de commit.
 *
 * Modos:
 *   node scripts/verify-contract-governance.mjs --pre-commit
 *   node scripts/verify-contract-governance.mjs --commit-msg <archivo_mensaje>
 *   node scripts/verify-contract-governance.mjs --ci [--base origin/master]
 *   node scripts/verify-contract-governance.mjs --check-all
 *   node scripts/verify-contract-governance.mjs --simulate <case>
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeContractSha256, validateContractSchema } from './render-contract-summary.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const APPROVED_REL_PATH = 'contracts/approved-contracts.json';
const RPC_CONTRACTS_DIR = 'contracts/rpc';
const CONTRACT_TESTS_DIR = 'supabase/tests/contracts';
const FIXTURES_DIR = 'supabase/tests/fixtures';

function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').trim();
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

function parseNameStatus(output) {
  if (!output) return [];
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\t+/);
      const status = parts[0]?.[0] || 'M';
      const file = normalizePath(parts[parts.length - 1] || '');
      return { status, file };
    })
    .filter((entry) => entry.file.length > 0);
}

export function isRpcContractFile(file) {
  return /^contracts\/rpc\/[a-z][a-z0-9_]*\.contract\.json$/.test(file);
}

export function isApprovedRegistryFile(file) {
  return file === APPROVED_REL_PATH;
}

export function isContractTestFile(file) {
  return /^supabase\/tests\/contracts\/[a-z][a-z0-9_]*\.test\.sql$/.test(file);
}

export function isFixtureFile(file) {
  return file.startsWith(`${FIXTURES_DIR}/`) && file.endsWith('.sql');
}

export function isImplementationFile(file) {
  if (file.startsWith('supabase/migrations/')) return true;
  if (file.startsWith('frontend/src/') && !file.startsWith('frontend/src/__tests__/')) return true;
  return false;
}

export function extractRpcNameFromTestPath(file) {
  const m = /^supabase\/tests\/contracts\/([a-z][a-z0-9_]*)\.test\.sql$/.exec(file);
  return m ? m[1] : null;
}

export function verifyApprovedContractsIntegrity({ approvedRaw, contractFilesMap }) {
  const errors = [];

  if (!approvedRaw) {
    return [`No existe ${APPROVED_REL_PATH}.`];
  }

  let registry;
  try {
    registry = JSON.parse(approvedRaw);
  } catch (err) {
    return [`${APPROVED_REL_PATH} no es JSON válido: ${err.message}`];
  }

  if (registry.schemaVersion !== '1.0' || !registry.contracts || typeof registry.contracts !== 'object' || Array.isArray(registry.contracts)) {
    return [`${APPROVED_REL_PATH} debe tener schemaVersion "1.0" y objeto "contracts".`];
  }

  const approvedEntries = registry.contracts;

  // 1. Cada contrato en contracts/rpc/*.contract.json debe ser válido y coincidir con su SHA-256 aprobado
  for (const [relPath, rawText] of Object.entries(contractFilesMap)) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      errors.push(`[CONTRATO] ${relPath} no es JSON válido: ${err.message}`);
      continue;
    }

    const schemaErrors = validateContractSchema(parsed);
    if (schemaErrors.length > 0) {
      errors.push(`[CONTRATO] ${relPath} incumple esquema: ${schemaErrors.join(' | ')}`);
      continue;
    }

    const expectedRelPath = `${RPC_CONTRACTS_DIR}/${parsed.rpcName}.contract.json`;
    if (normalizePath(relPath) !== expectedRelPath) {
      errors.push(
        `[CONTRATO] Nombre de archivo '${relPath}' no coincide con rpcName '${parsed.rpcName}' (esperado: '${expectedRelPath}').`
      );
    }

    const actualSha = computeContractSha256(rawText);
    const approved = approvedEntries[parsed.rpcName];
    if (!approved) {
      errors.push(
        `[CONTRATO SIN APROBAR] ${relPath} (rpcName=${parsed.rpcName}) no está registrado en ${APPROVED_REL_PATH}. SHA-256 calculado: ${actualSha}`
      );
      continue;
    }

    if (normalizePath(approved.path) !== normalizePath(relPath)) {
      errors.push(
        `[CONTRATO] ${APPROVED_REL_PATH} apunta a '${approved.path}' para '${parsed.rpcName}', esperado '${relPath}'.`
      );
    }

    if (approved.sha256 !== actualSha) {
      errors.push(
        `[SHA-256 INVÁLIDO] ${relPath} no coincide con ${APPROVED_REL_PATH} (aprobado=${approved.sha256}, actual=${actualSha}).`
      );
    }
  }

  // 2. Cada entrada registrada en approved-contracts.json debe existir en contracts/rpc/
  for (const [rpcName, meta] of Object.entries(approvedEntries)) {
    const relPath = normalizePath(meta?.path || `${RPC_CONTRACTS_DIR}/${rpcName}.contract.json`);
    if (!(relPath in contractFilesMap)) {
      errors.push(
        `[REGISTRO HUÉRFANO] ${APPROVED_REL_PATH} registra '${rpcName}' (${relPath}), pero el archivo no existe.`
      );
    }
  }

  return errors;
}

export function evaluateContractCommit({
  entries,
  commitMessage = null,
  checkCommitMsg = false,
  approvedContractsInContext = {},
}) {
  const errors = [];

  const rpcContractFiles = entries.filter((e) => isRpcContractFile(e.file));
  const registryFiles = entries.filter((e) => isApprovedRegistryFile(e.file));
  const testFiles = entries.filter((e) => isContractTestFile(e.file));
  const fixtureFiles = entries.filter((e) => isFixtureFile(e.file));
  const implFiles = entries.filter((e) => isImplementationFile(e.file));

  const touchesAnyContract = rpcContractFiles.length > 0 || registryFiles.length > 0;

  // Regla C3: Commit de Implementación jamás puede tocar contratos, registro, tests de contrato ni fixture
  if (implFiles.length > 0) {
    const forbidden = [...rpcContractFiles, ...registryFiles, ...testFiles, ...fixtureFiles];
    if (forbidden.length > 0) {
      errors.push(
        [
          'CANDADO C3 (Implementación Aislada): Un commit de implementación no puede modificar contratos, approved-contracts.json, fixture ni tests SQL de contrato.',
          `  • Implementación: ${implFiles.map((e) => e.file).join(', ')}`,
          `  • Prohibido en C3: ${forbidden.map((e) => e.file).join(', ')}`,
        ].join('\n')
      );
    }
  }

  // Regla C1: Commit de Contrato RPC no puede mezclarse con tests de contrato, fixture ni implementación
  if (rpcContractFiles.length > 0) {
    const forbidden = [...testFiles, ...fixtureFiles, ...implFiles];
    if (forbidden.length > 0) {
      errors.push(
        [
          'CANDADO C1 (Commit de Contrato Puro): Un commit que crea/altera contracts/rpc/*.contract.json no puede mezclarse con tests de contrato, fixture ni implementación.',
          `  • Contratos: ${rpcContractFiles.map((e) => e.file).join(', ')}`,
          `  • Prohibido en C1: ${forbidden.map((e) => e.file).join(', ')}`,
        ].join('\n')
      );
    }
  }

  // Regla C2: Commit de Test previo no puede mezclarse con contratos ni implementación, y exige contrato aprobado previo
  if (testFiles.length > 0) {
    const forbidden = [...rpcContractFiles, ...registryFiles, ...implFiles];
    if (forbidden.length > 0) {
      errors.push(
        [
          'CANDADO C2 (Commit de Test Previo): Un commit de supabase/tests/contracts/*.test.sql no puede mezclarse con contratos ni implementación.',
          `  • Tests: ${testFiles.map((e) => e.file).join(', ')}`,
          `  • Prohibido en C2: ${forbidden.map((e) => e.file).join(', ')}`,
        ].join('\n')
      );
    }

    for (const tf of testFiles) {
      if (tf.status === 'D') continue;
      const rpcName = extractRpcNameFromTestPath(tf.file);
      if (!rpcName || !approvedContractsInContext[rpcName]) {
        errors.push(
          `CANDADO C2: El test '${tf.file}' exige que '${rpcName}' ya tenga un contrato aprobado en ${APPROVED_REL_PATH} desde un Commit 1 previo.`
        );
      }
    }
  }

  // Regla LF-016 en mensajes de commit para registro de contratos aprobados o fixture
  if (checkCommitMsg && (registryFiles.length > 0 || fixtureFiles.length > 0)) {
    if (!commitMessage || !commitMessage.includes('[LOCKFILE-APPROVED]')) {
      errors.push(
        `LF-016: Modificar ${[...registryFiles, ...fixtureFiles].map((e) => e.file).join(', ')} requiere [LOCKFILE-APPROVED] en el mensaje de commit.`
      );
    }
  }

  return {
    errors,
    touchesAnyContract,
    zones: {
      rpcContractFiles,
      registryFiles,
      testFiles,
      fixtureFiles,
      implFiles,
    },
  };
}

function readWorktreeContractFiles() {
  const dirAbs = path.join(ROOT_DIR, RPC_CONTRACTS_DIR);
  const map = {};
  if (!fs.existsSync(dirAbs)) return map;
  for (const name of fs.readdirSync(dirAbs)) {
    if (!name.endsWith('.contract.json')) continue;
    const rel = `${RPC_CONTRACTS_DIR}/${name}`;
    map[rel] = fs.readFileSync(path.join(dirAbs, name), 'utf8');
  }
  return map;
}

function readRefContractFiles(ref) {
  const listRaw = runGit(['ls-tree', '-r', '--name-only', ref, RPC_CONTRACTS_DIR], true) || '';
  const map = {};
  for (const line of listRaw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    if (!isRpcContractFile(line)) continue;
    const content = runGit(['show', `${ref}:${line}`], true);
    if (content !== null) map[line] = content;
  }
  return map;
}

function parseApprovedMapSafe(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed?.contracts && typeof parsed.contracts === 'object' ? parsed.contracts : {};
  } catch {
    return {};
  }
}

function handleCheckAll() {
  const approvedAbs = path.join(ROOT_DIR, APPROVED_REL_PATH);
  const approvedRaw = fs.existsSync(approvedAbs) ? fs.readFileSync(approvedAbs, 'utf8') : null;
  const contractFilesMap = readWorktreeContractFiles();
  const errors = verifyApprovedContractsIntegrity({ approvedRaw, contractFilesMap });

  if (errors.length > 0) {
    console.error('❌ [Contract-Gov] Falló la integridad de contratos aprobados:');
    for (const e of errors) console.error(`  • ${e}`);
    process.exit(1);
  }

  console.log(
    `✅ [Contract-Gov] ${Object.keys(contractFilesMap).length} contrato(s) RPC verificado(s) con SHA-256 íntegro.`
  );
  process.exit(0);
}

function handlePreCommit() {
  const raw = runGit(['diff', '--cached', '--name-status', '--no-renames']);
  const entries = parseNameStatus(raw);
  if (entries.length === 0) process.exit(0);

  const headApprovedRaw = runGit(['show', `HEAD:${APPROVED_REL_PATH}`], true);
  const stagedApprovedRaw = entries.some((e) => e.file === APPROVED_REL_PATH)
    ? runGit(['show', `:${APPROVED_REL_PATH}`], true)
    : headApprovedRaw ??
      (fs.existsSync(path.join(ROOT_DIR, APPROVED_REL_PATH))
        ? fs.readFileSync(path.join(ROOT_DIR, APPROVED_REL_PATH), 'utf8')
        : null);

  const commitRes = evaluateContractCommit({
    entries,
    checkCommitMsg: false,
    approvedContractsInContext: parseApprovedMapSafe(headApprovedRaw),
  });

  const errors = [...commitRes.errors];

  // Si toca contratos o approved-contracts.json, validar integridad SHA-256 sobre el estado staged
  if (commitRes.touchesAnyContract) {
    const contractFilesMap = readWorktreeContractFiles();
    for (const e of entries) {
      if (!isRpcContractFile(e.file)) continue;
      if (e.status === 'D') {
        delete contractFilesMap[e.file];
      } else {
        const stagedContent = runGit(['show', `:${e.file}`], true);
        if (stagedContent !== null) contractFilesMap[e.file] = stagedContent;
      }
    }
    errors.push(
      ...verifyApprovedContractsIntegrity({
        approvedRaw: stagedApprovedRaw,
        contractFilesMap,
      })
    );
  }

  if (errors.length > 0) {
    console.error('========================================================================');
    console.error('❌ BLOQUEO DE GOBERNANZA DE CONTRATOS (pre-commit)');
    console.error('========================================================================');
    for (const err of errors) console.error(`\n${err}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log('✅ [Contract-Gov pre-commit] Candado de 3 commits e integridad SHA-256 aprobados.');
  process.exit(0);
}

function handleCommitMsg(msgFilePath) {
  if (!msgFilePath || !fs.existsSync(msgFilePath)) {
    console.error('❌ [Contract-Gov commit-msg] Archivo de mensaje inválido.');
    process.exit(1);
  }
  const commitMessage = fs.readFileSync(msgFilePath, 'utf8');
  const raw = runGit(['diff', '--cached', '--name-status', '--no-renames']);
  const entries = parseNameStatus(raw);
  if (entries.length === 0) process.exit(0);

  const headApprovedRaw = runGit(['show', `HEAD:${APPROVED_REL_PATH}`], true);
  const res = evaluateContractCommit({
    entries,
    commitMessage,
    checkCommitMsg: true,
    approvedContractsInContext: parseApprovedMapSafe(headApprovedRaw),
  });

  if (res.errors.length > 0) {
    console.error('========================================================================');
    console.error('❌ BLOQUEO DE GOBERNANZA DE CONTRATOS (commit-msg)');
    console.error('========================================================================');
    for (const err of res.errors) console.error(`\n${err}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log('✅ [Contract-Gov commit-msg] Marcadores de aprobación verificados.');
  process.exit(0);
}

function handleCi(baseRef) {
  const resolvedBase = runGit(['rev-parse', '--verify', baseRef], true)?.trim();
  if (!resolvedBase) {
    console.error(`❌ [Contract-Gov CI] Referencia base '${baseRef}' no encontrada.`);
    process.exit(1);
  }

  const allErrors = [];

  // 1. Verificar commit por commit en el rango base..HEAD
  const commitsRaw = runGit(['rev-list', '--no-merges', '--reverse', `${resolvedBase}..HEAD`]);
  const commits = commitsRaw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const sha of commits) {
    const parentCheck = runGit(['rev-parse', '--verify', `${sha}^`], true);
    const parentRef = parentCheck ? `${sha}^` : EMPTY_TREE_SHA;
    const diffNameRaw = runGit(['diff', '--name-status', '--no-renames', parentRef, sha]);
    const entries = parseNameStatus(diffNameRaw);
    const commitMessage = runGit(['log', '-1', '--format=%B', sha]);

    const parentApprovedRaw = parentCheck ? runGit(['show', `${parentRef}:${APPROVED_REL_PATH}`], true) : null;
    const commitRes = evaluateContractCommit({
      entries,
      commitMessage,
      checkCommitMsg: true,
      approvedContractsInContext: parseApprovedMapSafe(parentApprovedRaw),
    });

    for (const err of commitRes.errors) {
      allErrors.push(`[Commit ${sha.slice(0, 7)}] ${err}`);
    }

    if (commitRes.touchesAnyContract) {
      const shaApprovedRaw = runGit(['show', `${sha}:${APPROVED_REL_PATH}`], true);
      const shaContractsMap = readRefContractFiles(sha);
      for (const err of verifyApprovedContractsIntegrity({
        approvedRaw: shaApprovedRaw,
        contractFilesMap: shaContractsMap,
      })) {
        allErrors.push(`[Commit ${sha.slice(0, 7)}] ${err}`);
      }
    }
  }

  // 2. Verificar integridad agregada en HEAD
  const headApprovedRaw = runGit(['show', `HEAD:${APPROVED_REL_PATH}`], true);
  const headContractsMap = readRefContractFiles('HEAD');
  for (const err of verifyApprovedContractsIntegrity({
    approvedRaw: headApprovedRaw,
    contractFilesMap: headContractsMap,
  })) {
    allErrors.push(`[HEAD] ${err}`);
  }

  if (allErrors.length > 0) {
    console.error('========================================================================');
    console.error('❌ BLOQUEO DE GOBERNANZA DE CONTRATOS (CI)');
    console.error('========================================================================');
    for (const err of allErrors) console.error(`\n${err}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log(
    `✅ [Contract-Gov CI] ${commits.length} commit(s) y ${Object.keys(headContractsMap).length} contrato(s) verificados contra ${baseRef}.`
  );
  process.exit(0);
}

function buildSampleContractRaw(rpcName = 'rpc_demo_piloto') {
  return JSON.stringify(
    {
      schemaVersion: '1.0',
      rpcName,
      priority: 'P1',
      description_es: 'Contrato de ejemplo para pruebas deterministas.',
      signature: {
        security: 'DEFINER',
        params: [{ name: 'p_store_id', type: 'uuid', required: true, description_es: 'ID de tienda' }],
        returns: { type: 'jsonb', description_es: 'Resultado de la operación' },
      },
      permissions: [{ id: 'PERM_ADMIN', role: 'admin', allowed: true, description_es: 'Admin permitido' }],
      errors: [{ id: 'ERR_AMOUNT', code: 'INVALID_AMOUNT', description_es: 'Monto inválido' }],
      invariants: [{ id: 'INV_BALANCE', description_es: 'Saldo consistente' }],
      tables: { touched: ['cash_movements'], untouched: ['sales'] },
    },
    null,
    2
  );
}

function handleSimulate(simCase) {
  const sampleRaw = buildSampleContractRaw('rpc_demo_piloto');
  const sampleSha = computeContractSha256(sampleRaw);
  const sampleApprovedObj = {
    schemaVersion: '1.0',
    contracts: {
      rpc_demo_piloto: {
        path: 'contracts/rpc/rpc_demo_piloto.contract.json',
        sha256: sampleSha,
        approvedAt: '2026-12-04',
        approvedBy: 'Usuario',
      },
    },
  };

  let errors = [];

  switch (simCase) {
    case 'valid-c1': {
      const res = evaluateContractCommit({
        entries: [
          { status: 'A', file: 'contracts/rpc/rpc_demo_piloto.contract.json' },
          { status: 'M', file: APPROVED_REL_PATH },
        ],
        commitMessage: 'chore(contracts): aprobar rpc_demo_piloto [LOCKFILE-APPROVED]',
        checkCommitMsg: true,
        approvedContractsInContext: {},
      });
      errors = [
        ...res.errors,
        ...verifyApprovedContractsIntegrity({
          approvedRaw: JSON.stringify(sampleApprovedObj),
          contractFilesMap: { 'contracts/rpc/rpc_demo_piloto.contract.json': sampleRaw },
        }),
      ];
      break;
    }
    case 'valid-c2': {
      const res = evaluateContractCommit({
        entries: [{ status: 'A', file: 'supabase/tests/contracts/rpc_demo_piloto.test.sql' }],
        commitMessage: 'test(contracts): agregar caja negra rpc_demo_piloto',
        checkCommitMsg: true,
        approvedContractsInContext: sampleApprovedObj.contracts,
      });
      errors = res.errors;
      break;
    }
    case 'valid-c3': {
      const res = evaluateContractCommit({
        entries: [
          { status: 'A', file: 'supabase/migrations/20261204000000_demo.sql' },
          { status: 'M', file: 'frontend/src/data/repositories/cashRepository.ts' },
        ],
        commitMessage: 'feat(db): implementar rpc_demo_piloto',
        checkCommitMsg: true,
        approvedContractsInContext: sampleApprovedObj.contracts,
      });
      errors = res.errors;
      break;
    }
    case 'valid-infra': {
      const res = evaluateContractCommit({
        entries: [
          { status: 'A', file: APPROVED_REL_PATH },
          { status: 'A', file: 'supabase/tests/fixtures/shared_test_tenants.sql' },
          { status: 'A', file: 'scripts/verify-contract-governance.mjs' },
        ],
        commitMessage: 'chore(ci): infraestructura Fase 2 [LOCKFILE-APPROVED]',
        checkCommitMsg: true,
        approvedContractsInContext: {},
      });
      errors = res.errors;
      break;
    }
    case 'mix-contract-and-impl': {
      errors = evaluateContractCommit({
        entries: [
          { status: 'A', file: 'contracts/rpc/rpc_demo_piloto.contract.json' },
          { status: 'A', file: 'supabase/migrations/20261204000000_demo.sql' },
        ],
        commitMessage: 'feat: mezcla prohibida [LOCKFILE-APPROVED]',
        checkCommitMsg: true,
        approvedContractsInContext: {},
      }).errors;
      break;
    }
    case 'mix-test-and-impl': {
      errors = evaluateContractCommit({
        entries: [
          { status: 'A', file: 'supabase/tests/contracts/rpc_demo_piloto.test.sql' },
          { status: 'A', file: 'supabase/migrations/20261204000000_demo.sql' },
        ],
        commitMessage: 'feat: mezcla test e impl',
        checkCommitMsg: true,
        approvedContractsInContext: sampleApprovedObj.contracts,
      }).errors;
      break;
    }
    case 'mix-contract-and-test': {
      errors = evaluateContractCommit({
        entries: [
          { status: 'A', file: 'contracts/rpc/rpc_demo_piloto.contract.json' },
          { status: 'A', file: 'supabase/tests/contracts/rpc_demo_piloto.test.sql' },
        ],
        commitMessage: 'chore: mezcla c1 y c2 [LOCKFILE-APPROVED]',
        checkCommitMsg: true,
        approvedContractsInContext: {},
      }).errors;
      break;
    }
    case 'impl-touches-fixture': {
      errors = evaluateContractCommit({
        entries: [
          { status: 'M', file: 'supabase/tests/fixtures/shared_test_tenants.sql' },
          { status: 'A', file: 'supabase/migrations/20261204000000_demo.sql' },
        ],
        commitMessage: 'fix: impl tocando fixture [LOCKFILE-APPROVED]',
        checkCommitMsg: true,
        approvedContractsInContext: sampleApprovedObj.contracts,
      }).errors;
      break;
    }
    case 'test-without-contract': {
      errors = evaluateContractCommit({
        entries: [{ status: 'A', file: 'supabase/tests/contracts/rpc_demo_piloto.test.sql' }],
        commitMessage: 'test: sin contrato previo',
        checkCommitMsg: true,
        approvedContractsInContext: {},
      }).errors;
      break;
    }
    case 'hash-mismatch': {
      const badApproved = structuredClone(sampleApprovedObj);
      badApproved.contracts.rpc_demo_piloto.sha256 = '0'.repeat(64);
      errors = verifyApprovedContractsIntegrity({
        approvedRaw: JSON.stringify(badApproved),
        contractFilesMap: { 'contracts/rpc/rpc_demo_piloto.contract.json': sampleRaw },
      });
      break;
    }
    case 'unapproved-contract': {
      errors = verifyApprovedContractsIntegrity({
        approvedRaw: JSON.stringify({ schemaVersion: '1.0', contracts: {} }),
        contractFilesMap: { 'contracts/rpc/rpc_demo_piloto.contract.json': sampleRaw },
      });
      break;
    }
    case 'missing-lockfile-marker': {
      errors = evaluateContractCommit({
        entries: [{ status: 'M', file: APPROVED_REL_PATH }],
        commitMessage: 'chore: olvidar marcador lockfile',
        checkCommitMsg: true,
        approvedContractsInContext: {},
      }).errors;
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
  console.log(`✅ [SIMULATE Contract-Gov] Caso '${simCase}' aprobado.`);
  process.exit(0);
}

const argv = process.argv.slice(2);
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMain) {
  if (argv.includes('--pre-commit')) {
    handlePreCommit();
  } else if (argv.includes('--commit-msg')) {
    const idx = argv.indexOf('--commit-msg');
    handleCommitMsg(argv[idx + 1] || '');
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
