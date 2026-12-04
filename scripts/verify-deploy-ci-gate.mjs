#!/usr/bin/env node
/**
 * Plan B de Despliegue — Verificación de CI Gate en GitHub antes de Producción (Fase 2 §5.1)
 *
 * Consulta vía `gh api repos/<owner>/<repo>/commits/<SHA>/check-runs` que el check
 * `architecture-guard` esté `completed` con `conclusion === "success"` sobre el SHA exacto
 * antes de ejecutar `supabase db push --remote` o push de producción.
 *
 * Uso:
 *   node scripts/verify-deploy-ci-gate.mjs [--sha <SHA>] [--repo YamirJCF/tienda-barrio-pro] [--check architecture-guard]
 *   node scripts/verify-deploy-ci-gate.mjs --simulate <success|failure|pending|missing>
 */

import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const DEFAULT_REPO = 'YamirJCF/tienda-barrio-pro';
const DEFAULT_CHECK = 'architecture-guard';

export function evaluateCheckRunsPayload(payload, requiredCheckName = DEFAULT_CHECK) {
  const runs = Array.isArray(payload?.check_runs) ? payload.check_runs : [];
  const matching = runs.filter((r) => r && r.name === requiredCheckName);

  if (matching.length === 0) {
    return {
      ok: false,
      reason: `No se encontró ningún check-run '${requiredCheckName}' para el SHA indicado.`,
    };
  }

  // Tomar la ejecución más reciente (mayor id o última en orden)
  const latest = [...matching].sort((a, b) => Number(b.id || 0) - Number(a.id || 0))[0];

  if (latest.status !== 'completed') {
    return {
      ok: false,
      reason: `El check '${requiredCheckName}' aún no termina (status=${latest.status}).`,
    };
  }

  if (latest.conclusion !== 'success') {
    return {
      ok: false,
      reason: `El check '${requiredCheckName}' falló (conclusion=${latest.conclusion}).`,
    };
  }

  return {
    ok: true,
    reason: `Check '${requiredCheckName}' completado en success (id=${latest.id ?? 'n/a'}).`,
  };
}

function handleSimulate(simCase) {
  const fixtures = {
    success: {
      check_runs: [{ id: 101, name: DEFAULT_CHECK, status: 'completed', conclusion: 'success' }],
    },
    failure: {
      check_runs: [{ id: 102, name: DEFAULT_CHECK, status: 'completed', conclusion: 'failure' }],
    },
    pending: {
      check_runs: [{ id: 103, name: DEFAULT_CHECK, status: 'in_progress', conclusion: null }],
    },
    missing: {
      check_runs: [{ id: 104, name: 'other-check', status: 'completed', conclusion: 'success' }],
    },
  };

  if (!(simCase in fixtures)) {
    console.error(`Caso --simulate desconocido: ${simCase}`);
    process.exit(2);
  }

  const verdict = evaluateCheckRunsPayload(fixtures[simCase], DEFAULT_CHECK);
  if (!verdict.ok) {
    console.error(`❌ [SIMULATE Deploy-CI-Gate] ${verdict.reason}`);
    process.exit(1);
  }
  console.log(`✅ [SIMULATE Deploy-CI-Gate] ${verdict.reason}`);
  process.exit(0);
}

function resolveHeadSha() {
  return execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--simulate')) {
    const idx = argv.indexOf('--simulate');
    handleSimulate(argv[idx + 1] || '');
    return;
  }

  const getArg = (flag, fallback) => {
    const idx = argv.indexOf(flag);
    return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : fallback;
  };

  const repo = getArg('--repo', DEFAULT_REPO);
  const checkName = getArg('--check', DEFAULT_CHECK);
  const sha = getArg('--sha', resolveHeadSha());

  let raw;
  try {
    raw = execFileSync(
      'gh',
      ['api', `repos/${repo}/commits/${sha}/check-runs`],
      { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
  } catch (err) {
    console.error(`❌ [Deploy-CI-Gate] No se pudo consultar GitHub API para ${repo}@${sha}: ${err.stderr || err.message}`);
    process.exit(1);
  }

  const payload = JSON.parse(raw);
  const verdict = evaluateCheckRunsPayload(payload, checkName);
  if (!verdict.ok) {
    console.error(`❌ [Deploy-CI-Gate] BLOQUEO DE DESPLIEGUE (${sha.slice(0, 7)}): ${verdict.reason}`);
    process.exit(1);
  }

  console.log(`✅ [Deploy-CI-Gate] ${sha.slice(0, 7)} verificado: ${verdict.reason}`);
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
