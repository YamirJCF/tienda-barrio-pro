#!/usr/bin/env node
/**
 * verify-architecture-map.mjs — Verificación idempotente y de solo lectura del mapa de arquitectura.
 *
 * Comprueba:
 *  1. Checksums SHA-256 de cada artefacto/referencia listados en manifest.json.
 *  2. Invariantes de los artefactos (conteos, reconciliación, ausencia de pendientes).
 *  3. Esquema v2 de write-path-matrix.json (operation por referencia, columnas offline).
 *  4. Invariantes de cycles-by-component.json (componentes, ciclos, reconciliación con edges.json).
 *  5. Coherencia findings.md (N=27 hallazgos F-001..F-027) y diagramas (.mmd <-> .svg).
 *
 * No escribe ningún archivo. Determinista: ejecutarlo dos veces produce la misma salida.
 * Exit code: 0 si todo pasa, 1 si hay cualquier fallo.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(ROOT, 'docs', 'architecture');

const results = [];
function check(name, fn) {
  let r;
  try { r = fn(); } catch (e) { r = { pass: false, detail: `EXCEPCION: ${e.message}` }; }
  results.push({ name, ...r });
}
const sha256 = (rel) => crypto.createHash('sha256').update(fs.readFileSync(path.resolve(ROOT, rel))).digest('hex');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.resolve(ROOT, rel), 'utf8'));

// ── 1. Checksums contra manifest.json ──
const manifestPath = path.join(OUT, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  check('manifest.json existe', () => ({ pass: false, detail: 'no encontrado' }));
} else {
  const manifest = readJson('docs/architecture/manifest.json');
  const groups = { artifacts: manifest.artifacts || {}, referenced_files: manifest.referenced || manifest.referenced_files || {} };
  for (const [gname, group] of Object.entries(groups)) {
    for (const [p, meta] of Object.entries(group)) {
      check(`checksum ${gname}: ${p}`, () => {
        if (!fs.existsSync(path.resolve(ROOT, p))) return { pass: false, detail: 'archivo ausente' };
        const actual = sha256(p);
        return actual === meta.sha256
          ? { pass: true, detail: actual.slice(0, 16) }
          : { pass: false, detail: `manifiesto=${meta.sha256.slice(0,16)} real=${actual.slice(0,16)}` };
      });
    }
  }

  // ── 2. Invariantes de artefactos ──
  const nodes = readJson('docs/architecture/nodes.json');
  const edges = readJson('docs/architecture/edges.json');
  const unresolved = readJson('docs/architecture/unresolved.json');
  const coverage = readJson('docs/architecture/coverage-check.json');
  const edgeVerify = readJson('docs/architecture/edge-verification.json');
  const persist = readJson('docs/architecture/persistence-matrix.json');
  const writePath = readJson('docs/architecture/write-path-matrix.json');

  check('nodes.json: total_nodes coincide', () => nodes.total_nodes === nodes.nodes.length
    ? { pass: true, detail: `${nodes.total_nodes} nodos` } : { pass: false, detail: `${nodes.total_nodes} != ${nodes.nodes.length}` });
  check('nodes.json: 0 sin clasificar', () => {
    const un = nodes.nodes.filter((n) => !n.layer || n.layer === 'unclassified');
    return un.length === 0 ? { pass: true, detail: '0 unclassified' } : { pass: false, detail: `${un.length} unclassified` };
  });
  check('edges.json: total_edges coincide con array', () => edges.total_edges === edges.edges.length
    ? { pass: true, detail: `${edges.total_edges} aristas` } : { pass: false, detail: `${edges.total_edges} != ${edges.edges.length}` });
  check('edges.json: by_kind suma total', () => {
    const s = edges.summary.by_kind;
    const sum = Object.values(s).reduce((a, b) => a + b, 0);
    return sum === edges.total_edges ? { pass: true, detail: `${Object.keys(s).length} kinds suman ${sum}` } : { pass: false, detail: `suma=${sum} != ${edges.total_edges}` };
  });
  check('edges.json: internal+external+unclassified+runtime+backend = total', () => {
    const s = edges.summary; const sum = s.internal + s.external + s.unclassified_module + s.runtime + s.backend;
    return sum === edges.total_edges ? { pass: true, detail: `${s.internal}+${s.external}+${s.unclassified_module}+${s.runtime}+${s.backend}=${sum}` } : { pass: false, detail: `suma=${sum} != ${edges.total_edges}` };
  });
  check('edges.json: toda arista tiene from/kind/evidence/evidence_hash y to presente', () => {
    const bad = edges.edges.filter((e) => typeof e.from !== 'string' || !e.from || typeof e.kind !== 'string' || !e.kind || typeof e.evidence !== 'string' || !e.evidence || !('to' in e) || typeof e.evidence_hash !== 'string');
    return bad.length === 0 ? { pass: true, detail: `${edges.edges.length} aristas` } : { pass: false, detail: `${bad.length} incompletas` };
  });
  check('edges.json: evidence_hash formato 12 hex', () => {
    const bad = edges.edges.filter((e) => !/^[0-9a-f]{12}$/.test(e.evidence_hash || ''));
    return bad.length === 0 ? { pass: true, detail: `${edges.edges.length} hashes` } : { pass: false, detail: `${bad.length} mal formados` };
  });
  check('edges.json: to=null solo con resolution explícita', () => {
    const bad = edges.edges.filter((e) => e.to === null && !e.resolution);
    return bad.length === 0 ? { pass: true, detail: `${edges.edges.filter((e) => e.to === null).length} to=null con resolution` } : { pass: false, detail: `${bad.length} to=null sin resolution` };
  });
  check('edges.json: runtime/backend nunca is_internal/is_external', () => {
    const bad = edges.edges.filter((e) => (e.is_runtime || e.is_backend) && ('is_internal' in e || 'is_external' in e));
    const rtbe = edges.edges.filter((e) => e.is_runtime || e.is_backend).length;
    return bad.length === 0 ? { pass: true, detail: `${rtbe} runtime/backend sin flags de import` } : { pass: false, detail: `${bad.length} contaminadas` };
  });
  check('unresolved.json vacío', () => unresolved.length === 0 ? { pass: true, detail: '[]' } : { pass: false, detail: `${unresolved.length} pendientes` });
  check('coverage-check.json: cobertura 1.0 y 0 ausentes', () => coverage.summary.coverage_ratio === 1 && coverage.summary.total_missing === 0
    ? { pass: true, detail: `muestra=${coverage.summary.sample_size} ratio=${coverage.summary.coverage_ratio}` } : { pass: false, detail: `ratio=${coverage.summary.coverage_ratio} missing=${coverage.summary.total_missing}` });
  check('edge-verification.json: 0 fallos', () => edgeVerify.summary.fail === 0
    ? { pass: true, detail: `verificadas=${edgeVerify.summary.verified} pass=${edgeVerify.summary.pass}` } : { pass: false, detail: `fail=${edgeVerify.summary.fail}` });
  check('persistence-matrix.json: discrepancias coinciden', () => persist.summary.discrepancies === persist.discrepancies.length
    ? { pass: true, detail: `${persist.discrepancies.length} discrepancias` } : { pass: false, detail: `${persist.summary.discrepancies} != ${persist.discrepancies.length}` });
  check('write-path-matrix.json: entidades y declaración offline presentes', () => Array.isArray(writePath.entities) && writePath.entities.length > 0 && !!writePath.offline_declaration
    ? { pass: true, detail: `${writePath.entities.length} entidades` } : { pass: false, detail: 'faltan entidades u offline_declaration' });

  // ── 3. write-path-matrix.json v2: esquema y operation por referencia ──
  check('write-path-matrix.json: schema_version=2', () => writePath.schema_version === 2
    ? { pass: true } : { pass: false, detail: `schema_version=${writePath.schema_version}` });
  check('write-path-matrix.json: columnas offline en todas las entidades', () => {
    const bad = writePath.entities.filter((e) =>
      !(e.lectura_offline && typeof e.lectura_offline.disponible === 'boolean') ||
      !(e.cache_write_through && typeof e.cache_write_through.disponible === 'boolean') ||
      !(e.escritura_solo_local && typeof e.escritura_solo_local.disponible === 'boolean' && typeof e.escritura_solo_local.alcanzable_usuario === 'boolean'));
    return bad.length === 0 ? { pass: true, detail: `${writePath.entities.length} entidades` }
      : { pass: false, detail: `incumplidas: ${bad.map((e) => e.entity).join(', ')}` };
  });
  check('write-path-matrix.json: operation read|write en cada referencia', () => {
    let total = 0; const bad = [];
    for (const e of writePath.entities) {
      for (const kind of ['rpc_directa', 'crud_adapter', 'from_directo']) {
        for (const r of e[kind] || []) {
          total++;
          if (!['read', 'write'].includes(r.operation)) bad.push(`${e.entity}.${kind}:${r.evidence}`);
        }
      }
    }
    return bad.length === 0 ? { pass: true, detail: `${total} referencias` } : { pass: false, detail: bad.join(', ') };
  });
  check('write-path-matrix.json: 16 correcciones v1→v2', () => writePath.corrections_v2?.length === 16
    ? { pass: true } : { pass: false, detail: `${writePath.corrections_v2?.length ?? 0}` });

  // ── 4. cycles-by-component.json ──
  const cyclesPath = path.join(OUT, 'cycles-by-component.json');
  check('cycles-by-component.json existe', () => fs.existsSync(cyclesPath)
    ? { pass: true } : { pass: false, detail: 'ausente' });
  if (fs.existsSync(cyclesPath)) {
    const cycles = readJson('docs/architecture/cycles-by-component.json');
    check('cycles-by-component.json: summary coherente con components', () => {
      const sumCycles = cycles.components.reduce((a, c) => a + c.cycles.length, 0);
      const ok = cycles.summary.cycles_enumerated === sumCycles && cycles.summary.components_total === cycles.components.length;
      return ok ? { pass: true, detail: `${cycles.summary.cycles_enumerated} ciclos / ${cycles.summary.components_total} componentes` }
        : { pass: false, detail: `summary=${cycles.summary.cycles_enumerated}/${cycles.summary.components_total} vs real=${sumCycles}/${cycles.components.length}` };
    });
    check('cycles-by-component.json: detector(10) ⊆ enumeración', () => {
      const mine = new Set(cycles.components.flatMap((c) => c.cycles).map((cy) => [...new Set(cy)].sort().join('|')));
      const detector = (edges.cycles || []).map((dc) => [...new Set(dc)].sort().join('|'));
      const missing = detector.filter((k) => !mine.has(k));
      return missing.length === 0 ? { pass: true, detail: `${detector.length}/${detector.length} contenidos` }
        : { pass: false, detail: `ausentes: ${missing.length}` };
    });
    check('cycles-by-component.json: nodos aislados reconcilian con nodes.json', () => cycles.summary.nodes_isolated_no_basis_edges === nodes.total_nodes - cycles.summary.nodes_with_basis_edges
      ? { pass: true, detail: `${cycles.summary.nodes_isolated_no_basis_edges} aislados de ${nodes.total_nodes}` }
      : { pass: false, detail: `${cycles.summary.nodes_isolated_no_basis_edges} != ${nodes.total_nodes - cycles.summary.nodes_with_basis_edges}` });
  }

  // ── 5. findings.md: N=28 hallazgos F-001..F-028 ──
  check('findings.md: 28 hallazgos F-001..F-028', () => {
    const txt = fs.readFileSync(path.join(OUT, 'findings.md'), 'utf8');
    const ids = [...txt.matchAll(/^### (F-\d{3})/gm)].map((m) => m[1]);
    const expected = Array.from({ length: 28 }, (_, i) => `F-${String(i + 1).padStart(3, '0')}`);
    const missing = expected.filter((e) => !ids.includes(e));
    const extra = ids.filter((i) => !expected.includes(i));
    return missing.length === 0 && extra.length === 0
      ? { pass: true, detail: `${ids.length} hallazgos` }
      : { pass: false, detail: `faltan=${missing.join(',') || '-'} extra=${extra.join(',') || '-'} total=${ids.length}` };
  });

  // ── 6. Segunda extracción independiente + cifra única de ciclos en manifest ──
  const secPath = path.join(OUT, 'edges-secondary-check.json');
  check('edges-secondary-check.json existe y 0 internas sin resolver', () => {
    if (!fs.existsSync(secPath)) return { pass: false, detail: 'ausente' };
    const sec = readJson('docs/architecture/edges-secondary-check.json');
    return sec.summary?.unresolved_internal === 0
      ? { pass: true, detail: `${sec.tool}: ${sec.summary.total_extracted} aristas` }
      : { pass: false, detail: `unresolved=${sec.summary?.unresolved_internal}` };
  });
  check('manifest.json: cifra única de ciclos', () => {
    const sc = manifest.source_counts || {};
    const hasSingle = typeof sc.cycles_elementary_total === 'number' && !('cycles_detected' in sc) && !('cycles_enumerated' in sc);
    return hasSingle
      ? { pass: true, detail: `cycles_elementary_total=${sc.cycles_elementary_total}` }
      : { pass: false, detail: 'se requiere cifra única cycles_elementary_total sin duplicados' };
  });
  check('edges-secondary-check.json: only_in_secondary = 0 (convergencia primaria↔secundaria)', () => {
    if (!fs.existsSync(secPath)) return { pass: false, detail: 'ausente' };
    const sec = readJson('docs/architecture/edges-secondary-check.json');
    return sec.summary?.only_in_secondary === 0
      ? { pass: true, detail: `primaria=${sec.summary.primary_internal_unique} secundaria=${sec.summary.internal_resolved_unique}` }
      : { pass: false, detail: `only_in_secondary=${sec.summary?.only_in_secondary}` };
  });

  // ── 7. findings.json (Fase 4): reconciliación con edges.json, cycles y baseline ──
  const findingsPath = path.join(OUT, 'findings.json');
  check('findings.json existe', () => fs.existsSync(findingsPath) ? { pass: true } : { pass: false, detail: 'ausente' });
  if (fs.existsSync(findingsPath)) {
    const f = readJson('docs/architecture/findings.json');
    const baselineWalls = readJson('contracts/baseline-walls.json').walls;
    check('findings.json: reconciliation_status OK', () =>
      typeof f.reconciliation_status === 'string' && f.reconciliation_status.startsWith('OK')
        ? { pass: true }
        : { pass: false, detail: String(f.reconciliation_status).slice(0, 80) });
    check('findings.json: bypass UI->repository = 27 (25 UI + 2 utility) [F-004]', () => {
      const b = f.layer_violations.ui_bypass_repositories;
      return b.total === 27 && b.ui_total === 25 && b.utility_total === 2
        ? { pass: true, detail: `by_layer=${JSON.stringify(b.by_from_layer)}` }
        : { pass: false, detail: `total=${b.total} ui=${b.ui_total} util=${b.utility_total}` };
    });
    check('findings.json: reverse datos->UI import_basis = 7 [F-003]', () => {
      const r = f.layer_violations.reverse_edges_data_to_ui;
      return r.import_basis.total === 7
        ? { pass: true, detail: `import=7 dynamic=${r.dynamic_basis_f022.total} runtime=${r.runtime_store_use.total}` }
        : { pass: false, detail: `import_basis=${r.import_basis.total}` };
    });
    check('findings.json: puntos F-005 = 23 y ecuación F-012 = 15+4+4', () => {
      const d = f.layer_violations.direct_supabase_access;
      const rec = d.reconciliation_f012;
      const ok = d.production_points_f005 === 23 && rec.covered_by_baseline === 15 && rec.ast_blind_spots === 4 && rec.outside_watched_dirs === 4;
      return ok ? { pass: true, detail: rec.equation } : { pass: false, detail: `puntos=${d.production_points_f005} rec=${JSON.stringify(rec)}` };
    });
    check('findings.json: baseline reconcilia (11 SC registrados, 4 VC registrados, 1 legado)', () => {
      const d = f.layer_violations.direct_supabase_access;
      const ok = d.stores_composables.registered.length === baselineWalls.directSupabaseStoresComposablesFiles.length &&
        d.stores_composables.registered.length === 11 &&
        d.views_components.registered.length === 4 &&
        d.views_components.legacy.length === 1 &&
        d.views_components.legacy[0] === 'frontend/src/components/security/ChangePasswordModal.vue' &&
        d.stores_composables.unregistered.length === 4;
      return ok ? { pass: true, detail: 'SC=11 reg, VC=4 reg + 1 legado, 4 no registrados' } : { pass: false, detail: 'discrepancia con baseline-walls.json' };
    });
    check('findings.json: ciclos reconcilian con cycles-by-component.json', () => {
      const cyc = readJson('docs/architecture/cycles-by-component.json');
      const c = f.store_dependencies.elementary_cycles;
      return c.total === cyc.summary.cycles_enumerated && c.total === 29
        ? { pass: true, detail: `${c.total} ciclos, longest=${c.longest_cycle_nodes}` }
        : { pass: false, detail: `findings=${c.total} cycles-by-component=${cyc.summary.cycles_enumerated}` };
    });
    check('findings.json: god_nodes Top 15 completo', () => {
      const g = f.god_nodes.top_15;
      const ok = g.length === 15 && g.every((x) => typeof x.total_degree === 'number' && typeof x.in_degree === 'number' && typeof x.out_degree === 'number' && x.layer && x.domain && typeof x.loc === 'number');
      return ok ? { pass: true, detail: `top1=${g[0].id} (${g[0].total_degree})` } : { pass: false, detail: `${g.length} entradas o campos incompletos` };
    });
    check('findings.json: buckets de huérfanos suman nodes.json', () => {
      const t = f.orphan_nodes.totals;
      const sum = t.entry_point_layer + t.test + t.supabase_migration + t.production_orphan + t.production_unreachable + t.production_reachable;
      return sum === t.nodes_total && t.views_reachable === t.views_total
        ? { pass: true, detail: `${sum}=${t.nodes_total} nodos; vistas ${t.views_reachable}/${t.views_total}` }
        : { pass: false, detail: `suma=${sum} != ${t.nodes_total}` };
    });
    check('findings.json: toda arista listada existe en edges.json', () => {
      const key = (e) => `${e.from}|${e.to}|${e.kind}|${e.evidence}`;
      const edgeKeys = new Set(edges.edges.map(key));
      const listed = [
        ...f.layer_violations.ui_bypass_repositories.edges,
        ...f.layer_violations.reverse_edges_data_to_ui.import_basis.edges,
        ...f.layer_violations.reverse_edges_data_to_ui.dynamic_basis_f022.edges,
        ...f.layer_violations.reverse_edges_data_to_ui.runtime_store_use.edges,
        ...f.store_dependencies.store_to_store_import_edges.edges,
        ...f.store_dependencies.store_to_store_runtime_edges.edges,
        ...f.layer_violations.direct_supabase_access.stores_composables.files.flatMap((x) => x.edges),
        ...f.layer_violations.direct_supabase_access.views_components.files.flatMap((x) => x.edges),
        ...f.layer_violations.direct_supabase_access.out_of_wall_scope_f012.flatMap((x) => x.edges),
      ];
      const missing = listed.filter((e) => !edgeKeys.has(key(e)));
      return missing.length === 0
        ? { pass: true, detail: `${listed.length} aristas citadas trazables` }
        : { pass: false, detail: `${missing.length} aristas no existen en edges.json: ${missing.slice(0, 3).map((m) => m.evidence).join(', ')}` };
    });
  }

  // ── 4. Diagramas: cada .mmd tiene .svg hermano ──
  const diagDir = path.join(OUT, 'diagrams');
  check('diagrams: cada .mmd tiene .svg', () => {
    if (!fs.existsSync(diagDir)) return { pass: false, detail: 'directorio diagrams/ ausente' };
    const mmd = fs.readdirSync(diagDir).filter((f) => f.endsWith('.mmd'));
    if (mmd.length === 0) return { pass: false, detail: 'ningun .mmd' };
    const missingSvg = mmd.filter((f) => !fs.existsSync(path.join(diagDir, f.replace(/\.mmd$/, '.svg'))));
    return missingSvg.length === 0
      ? { pass: true, detail: `${mmd.length} .mmd + ${mmd.length} .svg` }
      : { pass: false, detail: `sin svg: ${missingSvg.join(',')}` };
  });
}

// ── Informe ──
const pass = results.filter((r) => r.pass);
const fail = results.filter((r) => !r.pass);
console.log('=== verify-architecture-map ===');
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`);
console.log(`\nTotal: ${results.length} comprobaciones, ${pass.length} OK, ${fail.length} FAIL`);
process.exit(fail.length === 0 ? 0 : 1);