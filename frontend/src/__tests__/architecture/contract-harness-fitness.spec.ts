import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const RENDER_SUMMARY = path.join(REPO_ROOT, 'scripts', 'render-contract-summary.mjs');
const VERIFY_CONTRACT_GOV = path.join(REPO_ROOT, 'scripts', 'verify-contract-governance.mjs');
const VERIFY_CONTRACT_COV = path.join(REPO_ROOT, 'scripts', 'verify-contract-coverage.mjs');
const RUN_BLIND_VERIFIER = path.join(REPO_ROOT, 'scripts', 'run-blind-verifier.mjs');
const VERIFY_DEPLOY_GATE = path.join(REPO_ROOT, 'scripts', 'verify-deploy-ci-gate.mjs');

function runScript(scriptPath: string, args: string[]): { status: number; output: string } {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output: stdout };
  } catch (err: any) {
    return {
      status: typeof err?.status === 'number' ? err.status : 1,
      output: `${err?.stdout || ''}\n${err?.stderr || ''}`,
    };
  }
}

describe('Contract Harness Architectural Fitness Functions (Fase 2 — Capa 2)', () => {
  it('render-contract-summary.mjs: imprime description_es + SHA-256 en contrato válido y rechaza contrato incompleto', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-summary-test-'));
    try {
      const validPath = path.join(tmpDir, 'valid.contract.json');
      const invalidPath = path.join(tmpDir, 'invalid.contract.json');

      fs.writeFileSync(
        validPath,
        JSON.stringify(
          {
            schemaVersion: '1.0',
            rpcName: 'rpc_demo_summary',
            priority: 'P1',
            description_es: 'Registra una operación de prueba.',
            signature: {
              security: 'DEFINER',
              params: [{ name: 'p_store_id', type: 'uuid', required: true, description_es: 'ID tienda' }],
              returns: { type: 'jsonb', description_es: 'Payload de confirmación' },
            },
            permissions: [{ id: 'PERM_OK', role: 'owner', allowed: true, description_es: 'Dueño autorizado' }],
            errors: [{ id: 'ERR_NEG', code: 'NEGATIVE_AMOUNT', description_es: 'Monto negativo rechazado' }],
            invariants: [{ id: 'INV_SUM', description_es: 'Saldo final exacto' }],
            tables: { touched: ['cash_movements'], untouched: ['sales'] },
          },
          null,
          2
        ),
        'utf8'
      );

      fs.writeFileSync(
        invalidPath,
        JSON.stringify(
          {
            schemaVersion: '1.0',
            rpcName: 'rpc_demo_invalid',
            priority: 'P1',
            description_es: '',
            permissions: [],
            errors: [],
            invariants: [],
          },
          null,
          2
        ),
        'utf8'
      );

      const okRes = runScript(RENDER_SUMMARY, [validPath]);
      expect(okRes.status, okRes.output).toBe(0);
      expect(okRes.output).toContain('SHA-256');
      expect(okRes.output).toContain('Monto negativo rechazado');
      expect(okRes.output).toContain('Dueño autorizado');

      const badRes = runScript(RENDER_SUMMARY, [invalidPath]);
      expect(badRes.status).not.toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('verify-contract-governance.mjs: integridad actual del repositorio y casos positivos (C1/C2/C3/infra) pasan', () => {
    expect(runScript(VERIFY_CONTRACT_GOV, ['--check-all']).status).toBe(0);
    for (const okCase of ['valid-c1', 'valid-c2', 'valid-c3', 'valid-infra']) {
      const res = runScript(VERIFY_CONTRACT_GOV, ['--simulate', okCase]);
      expect(res.status, `${okCase}: ${res.output}`).toBe(0);
    }
  });

  it('verify-contract-governance.mjs: bloquea todas las violaciones del candado de 3 commits y SHA-256', () => {
    const badCases = [
      'mix-contract-and-impl',
      'mix-test-and-impl',
      'mix-contract-and-test',
      'impl-touches-fixture',
      'test-without-contract',
      'hash-mismatch',
      'unapproved-contract',
      'missing-lockfile-marker',
    ];
    for (const badCase of badCases) {
      const res = runScript(VERIFY_CONTRACT_GOV, ['--simulate', badCase]);
      expect(res.status, `${badCase} debió fallar`).not.toBe(0);
    }
  });

  it('verify-contract-coverage.mjs: pasa con 100% cobertura y bloquea cualquier omisión o comentario engañoso', () => {
    expect(runScript(VERIFY_CONTRACT_COV, ['--check-all']).status).toBe(0);
    expect(runScript(VERIFY_CONTRACT_COV, ['--simulate', 'valid-100']).status).toBe(0);

    const badCases = [
      'missing-error',
      'missing-permission-denied',
      'missing-permission-allowed',
      'missing-invariant',
      'commented-assertion',
      'missing-set-local-role',
      'missing-rollback',
    ];
    for (const badCase of badCases) {
      const res = runScript(VERIFY_CONTRACT_COV, ['--simulate', badCase]);
      expect(res.status, `${badCase} debió fallar`).not.toBe(0);
    }
  });

  it('run-blind-verifier.mjs: prueba de aislamiento con marca canario externa reporta 0 filtraciones', () => {
    const res = runScript(RUN_BLIND_VERIFIER, ['--canary-test']);
    expect(res.status, res.output).toBe(0);
    expect(res.output).toContain('0 filtraciones');
  });

  it('verify-deploy-ci-gate.mjs: Plan B aprueba solo completed/success y bloquea failure/pending/missing', () => {
    expect(runScript(VERIFY_DEPLOY_GATE, ['--simulate', 'success']).status).toBe(0);
    for (const badCase of ['failure', 'pending', 'missing']) {
      const res = runScript(VERIFY_DEPLOY_GATE, ['--simulate', badCase]);
      expect(res.status, `${badCase} debió fallar`).not.toBe(0);
    }
  });
});
