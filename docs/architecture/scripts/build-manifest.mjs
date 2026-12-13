#!/usr/bin/env node
/**
 * build-manifest.mjs — Manifiesto con checksums SHA-256
 *
 * Calcula checksums de todos los artefactos de docs/architecture/ y de los
 * scripts de extracción/verificación, y consolida métricas de los artefactos.
 *
 * Salida: docs/architecture/manifest.json
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..', '..');

// Timestamp determinista (Muro M6): commit base, nunca Date.now().
const GENERATED_AT = (() => {
  try {
    return execSync('git show -s --format=%cI HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    throw new Error('No se pudo obtener el timestamp del commit base (git show). Idempotencia comprometida.');
  }
})();
const OUT = path.resolve(ROOT, 'docs', 'architecture');

function sha256(relPath) {
  const buf = fs.readFileSync(path.resolve(ROOT, relPath));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function fileStats(relPath) {
  const st = fs.statSync(path.resolve(ROOT, relPath));
  return { bytes: st.size };
}

const isFile = (p) => {
  try { return fs.statSync(path.resolve(ROOT, p)).isFile(); } catch { return false; }
};

const artifactPaths = [
  ...fs
    .readdirSync(OUT)
    .map((f) => `docs/architecture/${f}`)
    .filter((p) => isFile(p) && !p.endsWith('manifest.json')),
  ...(fs.existsSync(path.join(OUT, 'diagrams'))
    ? fs
        .readdirSync(path.join(OUT, 'diagrams'))
        .map((f) => `docs/architecture/diagrams/${f}`)
        .filter(isFile)
    : []),
].sort();

const scriptPaths = [
  'docs/architecture/scripts/extract-nodes.mjs',
  'docs/architecture/scripts/extract-backend.mjs',
  'docs/architecture/scripts/extract-edges.mjs',
  'docs/architecture/scripts/extract-runtime-edges.mjs',
  'docs/architecture/scripts/extract-edges-secondary.mjs',
  'docs/architecture/scripts/extract-persistence.mjs',
  'docs/architecture/scripts/measure-coverage.mjs',
  'docs/architecture/scripts/verify-edge-sample.mjs',
  'docs/architecture/scripts/gen-diagrams.mjs',
  'docs/architecture/scripts/gen-persistence-md.mjs',
  'docs/architecture/scripts/build-write-path-matrix.mjs',
  'docs/architecture/scripts/cycles-by-component.mjs',
  'docs/architecture/scripts/extract-findings.mjs',
  'docs/architecture/scripts/select-blind-sample.mjs',
  'docs/architecture/scripts/compare-blind-verifier.mjs',
  'docs/architecture/scripts/run-idempotency-ab.mjs',
  'docs/architecture/scripts/verify-architecture-map.mjs',
  'docs/architecture/scripts/build-manifest.mjs',
].filter((p) => fs.existsSync(path.resolve(ROOT, p)));

// Archivos de referencia citados en findings.md (checksum para trazabilidad)
const referencedPaths = [
  'contracts/baseline-walls.json',
  'frontend/src/types/database.types.ts',
].filter((p) => fs.existsSync(path.resolve(ROOT, p)));

const artifacts = {};
for (const p of [...artifactPaths, ...scriptPaths]) {
  artifacts[p] = { role: 'artifact', sha256: sha256(p), ...fileStats(p) };
}
const referenced = {};
for (const p of referencedPaths) {
  referenced[p] = { sha256: sha256(p), ...fileStats(p) };
}

// Métricas consolidadas
const nodes = JSON.parse(fs.readFileSync(path.join(OUT, 'nodes.json'), 'utf8'));
const edges = JSON.parse(fs.readFileSync(path.join(OUT, 'edges.json'), 'utf8'));
const persistence = JSON.parse(fs.readFileSync(path.join(OUT, 'persistence-matrix.json'), 'utf8'));
const edgeVerify = JSON.parse(fs.readFileSync(path.join(OUT, 'edge-verification.json'), 'utf8'));
const unresolved = JSON.parse(fs.readFileSync(path.join(OUT, 'unresolved.json'), 'utf8'));
const coverage = JSON.parse(fs.readFileSync(path.join(OUT, 'coverage-check.json'), 'utf8'));
const writePath = JSON.parse(fs.readFileSync(path.join(OUT, 'write-path-matrix.json'), 'utf8'));
const cyclesByComponent = fs.existsSync(path.join(OUT, 'cycles-by-component.json'))
  ? JSON.parse(fs.readFileSync(path.join(OUT, 'cycles-by-component.json'), 'utf8'))
  : null;
const secondaryEdges = fs.existsSync(path.join(OUT, 'edges-secondary-check.json'))
  ? JSON.parse(fs.readFileSync(path.join(OUT, 'edges-secondary-check.json'), 'utf8'))
  : null;
const findingsDoc = fs.existsSync(path.join(OUT, 'findings.json'))
  ? JSON.parse(fs.readFileSync(path.join(OUT, 'findings.json'), 'utf8'))
  : null;

const diagramsDir = path.join(OUT, 'diagrams');
const diagramFiles = fs.existsSync(diagramsDir) ? fs.readdirSync(diagramsDir) : [];
const diagramStats = {
  mmd: diagramFiles.filter((f) => f.endsWith('.mmd')).length,
  svg: diagramFiles.filter((f) => f.endsWith('.svg')).length,
  byLevel: {
    transversal: diagramFiles.filter((f) => f.endsWith('.mmd') && !/^(L0|L1|L2|L3)-/.test(f)).length,
    L0: diagramFiles.filter((f) => /^L0-.*\.mmd$/.test(f)).length,
    L1: diagramFiles.filter((f) => /^L1-.*\.mmd$/.test(f)).length,
    L2: diagramFiles.filter((f) => /^L2-.*\.mmd$/.test(f)).length,
    L3: diagramFiles.filter((f) => /^L3-.*\.mmd$/.test(f)).length,
  },
};

// Versiones exactas de herramientas (Fase 7, Criterio #4/#7): deterministas.
function pkgVersion(relPkgJson) {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(ROOT, relPkgJson), 'utf8')).version;
  } catch {
    return null;
  }
}
function execVersion(cmd) {
  try {
    return execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}
const toolVersions = {
  node: process.version,
  ts_morph: pkgVersion('frontend/node_modules/ts-morph/package.json'),
  vue_compiler_sfc: pkgVersion('frontend/node_modules/@vue/compiler-sfc/package.json'),
  mmdc: execVersion('mmdc --version'),
  postgres: execVersion('docker exec supabase_db_prueba psql -U postgres -tAc "SHOW server_version;"'),
};

let baseCommit = 'desconocido';
let branch = 'desconocido';
let originMasterSha = 'desconocido';
try {
  baseCommit = execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
} catch {}
try {
  branch = execSync('git branch --show-current', { cwd: ROOT, encoding: 'utf8' }).trim();
} catch {}
try {
  originMasterSha = execSync('git rev-parse origin/master', { cwd: ROOT, encoding: 'utf8' }).trim();
} catch {}

// idempotency_check (Fase 7, Criterio #4): resultado de la prueba A/B byte-a-byte
// escrita por run-idempotency-ab.mjs. Determinista (sin timestamp propio).
const idbCheckPath = path.join(OUT, 'idempotency-check.json');
const idempotencyCheck = fs.existsSync(idbCheckPath)
  ? JSON.parse(fs.readFileSync(idbCheckPath, 'utf8'))
  : null;

const manifest = {
  generated_at: GENERATED_AT,
  base_commit: baseCommit,
  origin_master_sha: originMasterSha,
  branch,
  tools: toolVersions,
  source_counts: {
    nodes_total: nodes.total_nodes,
    layers: Object.keys(nodes.layers).length,
    edges_total: edges.total_edges,
    edges_internal: edges.summary.internal,
    edges_external: edges.summary.external,
    edges_unclassified_module: edges.summary.unclassified_module,
    edges_runtime: edges.summary.runtime ?? null,
    edges_backend: edges.summary.backend ?? null,
    edges_by_kind: edges.summary.by_kind,
    cycles_elementary_total: cyclesByComponent?.summary?.cycles_enumerated ?? null,
    cycles_scc_non_trivial: cyclesByComponent?.summary?.components_total ?? null,
    cycles_longest_nodes: cyclesByComponent?.summary?.longest_cycle_nodes ?? null,
    unresolved_entries: unresolved.length,
    persistence_production_refs: persistence.summary.production_references,
    persistence_discrepancies: persistence.summary.discrepancies,
    edge_sample_size: edgeVerify.summary.verified,
    edge_sample_pass: edgeVerify.summary.pass,
    edge_sample_fail: edgeVerify.summary.fail,
    coverage_sample_size: coverage.summary.sample_size,
    coverage_missing: coverage.summary.total_missing,
    coverage_ratio: coverage.summary.coverage_ratio,
    write_path_entities: writePath.entities.length,
    write_path_schema_version: writePath.schema_version ?? null,
    write_path_refs_total: writePath.entities.reduce(
      (acc, e) => acc + (e.rpc_directa?.length || 0) + (e.crud_adapter?.length || 0) + (e.from_directo?.length || 0),
      0
    ),
    write_path_refs_write: writePath.entities.reduce(
      (acc, e) => acc + [...(e.rpc_directa || []), ...(e.crud_adapter || []), ...(e.from_directo || [])].filter((r) => r.operation === 'write').length,
      0
    ),
    write_path_refs_read: writePath.entities.reduce(
      (acc, e) => acc + [...(e.rpc_directa || []), ...(e.crud_adapter || []), ...(e.from_directo || [])].filter((r) => r.operation === 'read').length,
      0
    ),
    write_path_corrections: writePath.corrections_v2?.length ?? 0,
    secondary_extraction_tool: secondaryEdges?.tool ?? null,
    secondary_extraction_edges: secondaryEdges?.summary?.total_extracted ?? null,
    secondary_extraction_internal_unique: secondaryEdges?.summary?.internal_resolved_unique ?? null,
    secondary_only_in_secondary: secondaryEdges?.summary?.only_in_secondary ?? null,
    findings_bypass_total: findingsDoc?.layer_violations?.ui_bypass_repositories?.total ?? null,
    findings_reverse_import_total: findingsDoc?.layer_violations?.reverse_edges_data_to_ui?.import_basis?.total ?? null,
    findings_f005_points: findingsDoc?.layer_violations?.direct_supabase_access?.production_points_f005 ?? null,
    findings_production_orphans: findingsDoc?.orphan_nodes?.totals?.production_orphan ?? null,
    findings_production_unreachable: findingsDoc?.orphan_nodes?.totals?.production_unreachable ?? null,
    findings_reconciliation: findingsDoc?.reconciliation_status ? 'OK' : null,
    diagrams_mmd_total: diagramStats.mmd,
    diagrams_svg_total: diagramStats.svg,
    diagrams_by_level: diagramStats.byLevel,
  },
  artifacts,
  referenced_files: referenced,
  idempotency_check: idempotencyCheck,
  commands_executed: [
    'node docs/architecture/scripts/extract-nodes.mjs',
    'node docs/architecture/scripts/extract-backend.mjs --docker-container supabase_db_prueba',
    'node docs/architecture/scripts/extract-edges.mjs',
    'node docs/architecture/scripts/extract-runtime-edges.mjs',
    'node docs/architecture/scripts/extract-edges-secondary.mjs',
    'node docs/architecture/scripts/extract-persistence.mjs',
    'node docs/architecture/scripts/measure-coverage.mjs',
    'node docs/architecture/scripts/verify-edge-sample.mjs',
    'node docs/architecture/scripts/gen-diagrams.mjs',
    'mmdc -i docs/architecture/diagrams/<nombre>.mmd -o <nombre>.svg -b transparent',
    'node docs/architecture/scripts/build-write-path-matrix.mjs --generate',
    'node docs/architecture/scripts/build-write-path-matrix.mjs --verify',
    'node docs/architecture/scripts/cycles-by-component.mjs',
    'node docs/architecture/scripts/extract-findings.mjs',
    'node docs/architecture/scripts/gen-persistence-md.mjs',
    'node docs/architecture/scripts/select-blind-sample.mjs',
    'node docs/architecture/scripts/compare-blind-verifier.mjs',
    'node docs/architecture/scripts/run-idempotency-ab.mjs',
    'node docs/architecture/scripts/build-manifest.mjs',
    'node docs/architecture/scripts/verify-architecture-map.mjs',
  ],
};

const manifestPath = path.join(OUT, 'manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

// Ejecutar dos corridas de verify-architecture-map y build-write-path-matrix --verify
// y registrar sus resultados + verificación de determinismo en manifest.json
function runTwice(cmd) {
  const r1 = execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim();
  const r2 = execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim();
  const summaryLine = r1.split(/\r?\n/).find((l) => l.startsWith('Total:')) || r1.split(/\r?\n/).pop();
  return {
    command: cmd,
    exit_code: 0,
    runs: 2,
    identical: r1 === r2,
    summary: summaryLine,
  };
}

manifest.verification_runs = {
  verify_architecture_map: runTwice('node docs/architecture/scripts/verify-architecture-map.mjs'),
  write_path_matrix_verify: runTwice('node docs/architecture/scripts/build-write-path-matrix.mjs --verify'),
};

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifest.json escrito: ${Object.keys(artifacts).length} artefactos con checksum SHA-256`);
for (const [p, a] of Object.entries(artifacts)) {
  console.log(`  ${a.sha256.slice(0, 16)}…  ${p} (${a.bytes} bytes)`);
}