import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const VERIFY_CODE_WALLS = path.join(REPO_ROOT, 'scripts', 'verify-code-walls.mjs');
const VERIFY_DB_PARITY = path.join(REPO_ROOT, 'scripts', 'verify-db-parity.mjs');
const VERIFY_CROSS_TENANT = path.join(REPO_ROOT, 'scripts', 'verify-cross-tenant-rpcs.mjs');
const BASELINE_PATH = path.join(REPO_ROOT, 'contracts', 'baseline-walls.json');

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

describe('Code Walls Architectural Fitness Functions (Fase 1 — Capa 1)', () => {
  it('Muros 1–3: el repositorio actual pasa sin violaciones sobre contracts/baseline-walls.json', () => {
    const res = runScript(VERIFY_CODE_WALLS, ['--check-all']);
    expect(res.status, res.output).toBe(0);
  });

  it('Privacidad de repositorio público: baseline-walls.json solo contiene IDs opacos y conteos consistentes', () => {
    const raw = fs.readFileSync(BASELINE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    expect(parsed.pistaB.totalRegisteredFindings).toBeGreaterThanOrEqual(0);
    expect(parsed.pistaB.totalRegisteredFindings).toBeLessThanOrEqual(12);
    expect(parsed.pistaB.findingIds).toHaveLength(parsed.pistaB.totalRegisteredFindings);
    for (const id of parsed.pistaB.findingIds) {
      expect(id).toMatch(/^H\d+$/);
    }
    const allowedPistaBKeys = new Set([
      'totalRegisteredFindings',
      'findingIds',
      'maxAnonExecutableFunctions',
      'maxCrossTenantFindings',
      'publicByDesignFunctions',
    ]);
    for (const key of Object.keys(parsed.pistaB)) {
      expect(allowedPistaBKeys.has(key)).toBe(true);
    }
  });

  it('Simulación (a): Muro 1 bloquea catch {} vacío en TS/Vue', () => {
    const res = runScript(VERIFY_CODE_WALLS, ['--simulate', 'empty-catch']);
    expect(res.status).not.toBe(0);
  });

  it('Simulación (b): Muro 1 bloquea EXCEPTION WHEN OTHERS sin RAISE en migración nueva', () => {
    const res = runScript(VERIFY_CODE_WALLS, ['--simulate', 'sql-swallow']);
    expect(res.status).not.toBe(0);
  });

  it('Simulación (c): Muro 2 bloquea supabase.from en views/', () => {
    const res = runScript(VERIFY_CODE_WALLS, ['--simulate', 'view-supabase']);
    expect(res.status).not.toBe(0);
  });

  it('Simulación (d): Muro 2 bloquea llamadas .rpc(variable) dinámicas nuevas', () => {
    const res = runScript(VERIFY_CODE_WALLS, ['--simulate', 'dynamic-rpc']);
    expect(res.status).not.toBe(0);
  });

  it('Simulación (e1): Muro 3 bloquea CREATE TABLE sin GRANT explícito', () => {
    const res = runScript(VERIFY_CODE_WALLS, ['--simulate', 'sql-no-grant']);
    expect(res.status).not.toBe(0);
  });

  it('Simulación (e2): Muro 3 bloquea CREATE POLICY sin helper centralizado', () => {
    const res = runScript(VERIFY_CODE_WALLS, ['--simulate', 'sql-raw-policy']);
    expect(res.status).not.toBe(0);
  });

  it('Simulación (f): Monotonicidad bloquea cualquier incremento en baseline-walls.json', () => {
    const res = runScript(VERIFY_CODE_WALLS, ['--simulate', 'baseline-increase']);
    expect(res.status).not.toBe(0);
  });

  it('Simulación (g): Muro 4 bloquea .rpc() inexistente frente a pg_proc', () => {
    const res = runScript(VERIFY_DB_PARITY, ['--simulate', 'missing-rpc']);
    expect(res.status).not.toBe(0);
  });

  it('Simulación (h): Muro 4 bloquea RPC SECURITY DEFINER con p_store_id sin guardia de tenant', () => {
    const res = runScript(VERIFY_CROSS_TENANT, ['--simulate', 'unprotected-rpc']);
    expect(res.status).not.toBe(0);
  });
});
