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

  // Helpers de parseo del formato generado por gen-diagrams.mjs (Fase 5)
  const asciiV = (s) => String(s)
    .replace(/·/g, ' - ')
    .replace(/→/g, '->')
    .replace(/↔/g, '<->')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/["`<>{}|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const idOfV = (p) => 'n_' + p.replace(/[^a-zA-Z0-9]/g, '_');
  const isTypeOnlyV = (k) => k === 'type-only' || k === 'type_only';
  const layerOfV = new Map(nodes.nodes.map((n) => [n.path, n.layer]));
  const backend = readJson('docs/architecture/backend-inventory.json');

  function parseMmd(file) {
    const txt = fs.readFileSync(path.join(OUT, 'diagrams', file), 'utf8');
    const nodeLabels = new Map(); // id -> { label, sub }
    const arrows = []; // { from, to, dashed, label, sub }
    let sub = null;
    let inLeyenda = false;
    for (const raw of txt.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      let m = line.match(/^subgraph\s+([A-Za-z0-9_]+)/);
      if (m) { sub = m[1]; inLeyenda = /leyenda/i.test(m[1]); continue; }
      if (line === 'end') { sub = null; inLeyenda = false; continue; }
      if (inLeyenda) continue;
      m = line.match(/^([A-Za-z0-9_]+)\s*(-->|-\.->)\s*\|"([^"]*)"\|\s*([A-Za-z0-9_]+)$/);
      if (m) { arrows.push({ from: m[1], to: m[4], dashed: m[2] === '-.->', label: m[3], sub }); continue; }
      m = line.match(/^([A-Za-z0-9_]+)\s*(-->|-\.->)\s*([A-Za-z0-9_]+)$/);
      if (m) { arrows.push({ from: m[1], to: m[3], dashed: m[2] === '-.->', label: null, sub }); continue; }
      m = line.match(/^([A-Za-z0-9_]+)\s*[\[(]\(?"([^"]*)"/);
      if (m) { nodeLabels.set(m[1], { label: m[2], sub }); continue; }
    }
    return { nodeLabels, arrows };
  }
  // ── Fase 5: trazabilidad de diagramas (.mmd) contra fuentes JSON ──
  const cyclesV = readJson('docs/architecture/cycles-by-component.json');
  const sanV = (s) => String(s).replace(/[^a-zA-Z0-9]/g, '_');
  const arrowKeyV = (a) => `${a.from}${a.dashed ? '-.->' : '-->'}${a.to}|${a.label ?? ''}`;
  const EXPECTED_MMD = [
    'layers.mmd', 'violations.mmd', 'view-reachability.mmd', 'persistence.mmd',
    'persistence-rpcs.mmd', 'write-paths.mmd', 'cycles.mmd',
    'L0-context.mmd', 'L1-layers.mmd',
    'L2-auth.mmd', 'L2-pos.mmd', 'L2-caja.mmd', 'L2-inventario.mmd', 'L2-clientes.mmd',
    'L2-proveedores.mmd', 'L2-reportes.mmd', 'L2-empleados.mmd', 'L2-offline.mmd',
    'L2-auditoria.mmd', 'L2-legal.mmd', 'L2-notificaciones.mmd',
    'L3-dinero.mmd', 'L3-stock.mmd', 'L3-permisos.mmd',
  ];
  check('diagrams: conjunto exacto de 24 .mmd', () => {
    const actual = fs.readdirSync(diagDir).filter((f) => f.endsWith('.mmd'));
    const missing = EXPECTED_MMD.filter((f) => !actual.includes(f));
    const extra = actual.filter((f) => !EXPECTED_MMD.includes(f));
    return missing.length === 0 && extra.length === 0
      ? { pass: true, detail: `${EXPECTED_MMD.length} .mmd exactos (7 transversales + L0 + L1 + 12 L2 + 3 L3)` }
      : { pass: false, detail: `faltan=[${missing.join(',')}] extras=[${extra.join(',')}]` };
  });
  check('diagrams.md: indice GENERADO por gen-diagrams.mjs', () => {
    const txt = fs.readFileSync(path.join(OUT, 'diagrams.md'), 'utf8');
    return txt.includes('GENERADO por') && txt.includes('gen-diagrams.mjs')
      ? { pass: true, detail: 'marcador GENERADO presente' }
      : { pass: false, detail: 'falta marcador GENERADO' };
  });
  check('persistence-matrix.md: GENERADO + 17 entidades + rutas 2.a-2.d', () => {
    const txt = fs.readFileSync(path.join(OUT, 'persistence-matrix.md'), 'utf8');
    const rows = txt.split('\n').filter((l) => /^\| [a-z]/.test(l));
    const okGen = txt.includes('GENERADO por') && txt.includes('gen-persistence-md.mjs');
    const okSecs = ['### 2.a ', '### 2.b ', '### 2.c ', '### 2.d '].every((s) => txt.includes(s));
    return okGen && rows.length === 17 && okSecs
      ? { pass: true, detail: `${rows.length} entidades, secciones 2.a-2.d` }
      : { pass: false, detail: `gen=${okGen} filas=${rows.length} secs=${okSecs}` };
  });
  // L0-context.mmd
  {
    const inv = backend.summary;
    const rlsOn = backend.tables.filter((t) => t.rls_enabled).length;
    const idbNames = [...new Set(edges.edges.filter((e) => e.kind === 'indexeddb').map((e) => e.db_name).filter(Boolean))].sort();
    const lsCount = edges.edges.filter((e) => e.kind === 'local-storage').length;
    const rpcCount = edges.edges.filter((e) => e.kind === 'supabase-rpc').length;
    const fromCount = edges.edges.filter((e) => e.kind === 'supabase-from').length;
    const { nodeLabels, arrows } = parseMmd('L0-context.mmd');
    check('L0: 8 nodos del contexto', () => {
      const exp = ['op', 'spa', 'auth', 'db', 'rpc', 'rt', 'idb', 'ls'];
      const missing = exp.filter((id) => !nodeLabels.has(id));
      const extra = [...nodeLabels.keys()].filter((id) => !exp.includes(id));
      return missing.length === 0 && extra.length === 0
        ? { pass: true, detail: '8 nodos exactos' }
        : { pass: false, detail: `faltan=[${missing}] extras=[${extra}]` };
    });
    check('L0: conteos embebidos reconcilian con backend-inventory + edges', () => {
      const db = nodeLabels.get('db')?.label || '';
      const rpc = nodeLabels.get('rpc')?.label || '';
      const idb = nodeLabels.get('idb')?.label || '';
      const ls = nodeLabels.get('ls')?.label || '';
      const ok = db.includes(`${inv.tables} tablas, RLS ON en ${rlsOn}/${inv.tables}`)
        && rpc.includes(`${inv.functions_public} funciones publicas, ${inv.frontend_rpcs_invoked} invocadas`)
        && idb.includes(`${idbNames.length} stores: ${idbNames.join(' + ')}`)
        && ls.includes(`${lsCount} aristas de acceso runtime`);
      return ok
        ? { pass: true, detail: `${inv.tables} tablas (RLS ${rlsOn}), ${inv.functions_public} funcs, ${idbNames.join('+')}, ${lsCount} ls` }
        : { pass: false, detail: `db="${db}" | rpc="${rpc}" | idb="${idb}" | ls="${ls}"` };
    });
    check('L0: 8 aristas con conteos exactos', () => {
      const exp = new Set([
        'op-->spa|', 'spa-->auth|',
        `spa-->rpc|${rpcCount} aristas supabase-rpc`,
        `spa-->db|${fromCount} aristas supabase-from (.from directo)`,
        `rpc-->db|${inv.rpc_to_table_edges} aristas rpc-a-tabla`,
        'spa-.->rt|suscripciones',
        'spa-.->idb|cache offline + sync queue',
        'spa-.->ls|sesion/config/fallback',
      ]);
      const got = new Set(arrows.map(arrowKeyV));
      const missing = [...exp].filter((k) => !got.has(k));
      const extra = [...got].filter((k) => !exp.has(k));
      return missing.length === 0 && extra.length === 0 && arrows.length === 8
        ? { pass: true, detail: `8 aristas (rpc=${rpcCount}, from=${fromCount}, rpc-tabla=${inv.rpc_to_table_edges})` }
        : { pass: false, detail: `faltan=[${missing.join(' ; ')}] extras=[${extra.join(' ; ')}] n=${arrows.length}` };
    });
  }
  // L1-layers.mmd
  {
    const L1_GROUPS_V = {
      UI: ['view', 'domain_component', 'shared_component', 'root_component', 'router'],
      ESTADO: ['store', 'composable'],
      DATOS: ['repository', 'serializer', 'data_source', 'data_client', 'sync_queue', 'data_interface'],
      SERVICIOS: ['service', 'worker'],
      INFRA: ['utility', 'library', 'type_definition', 'global_styles', 'initialization', 'entry_point'],
      TEST: ['test'],
      MIGRACIONES: ['supabase_migration'],
    };
    const groupOfLayerV = new Map();
    for (const [g, ls] of Object.entries(L1_GROUPS_V)) for (const l of ls) groupOfLayerV.set(l, g);
    const agg = new Map();
    let total = 0;
    for (const e of edges.edges) {
      if (!e.is_internal || !e.resolved) continue;
      const gA = groupOfLayerV.get(layerOfV.get(e.source));
      const gB = groupOfLayerV.get(layerOfV.get(e.resolved));
      if (!gA || !gB) continue;
      const k = `${gA}>${gB}`;
      agg.set(k, (agg.get(k) || 0) + 1);
      total++;
    }
    const { nodeLabels, arrows } = parseMmd('L1-layers.mmd');
    check('L1: 7 grupos de capas como nodos (limite 15)', () => {
      const exp = Object.keys(L1_GROUPS_V);
      const missing = exp.filter((g) => !nodeLabels.has(g));
      const extra = [...nodeLabels.keys()].filter((g) => !exp.includes(g));
      return missing.length === 0 && extra.length === 0 && nodeLabels.size <= 15
        ? { pass: true, detail: `${nodeLabels.size} nodos` }
        : { pass: false, detail: `faltan=[${missing}] extras=[${extra}]` };
    });
    check('L1: conteo por par == recalculado y suma == edges.summary.internal', () => {
      const got = new Map(arrows.map((a) => [`${a.from}>${a.to}`, Number(a.label)]));
      const mism = [...agg.entries()].filter(([k, c]) => got.get(k) !== c);
      const gotSum = [...got.values()].reduce((x, y) => x + (Number.isFinite(y) ? y : 0), 0);
      const setOk = got.size === agg.size && [...agg.keys()].every((k) => got.has(k));
      return total === edges.summary.internal && mism.length === 0 && setOk && gotSum === edges.summary.internal
        ? { pass: true, detail: `${agg.size} pares, suma=${total} = internal` }
        : { pass: false, detail: `total=${total}/${edges.summary.internal} mism=${mism.length} setOk=${setOk} gotSum=${gotSum}` };
    });
    check('L1: todas las flechas solidas con etiqueta entera', () => {
      const bad = arrows.filter((a) => a.dashed || !/^\d+$/.test(a.label || ''));
      return bad.length === 0
        ? { pass: true, detail: `${arrows.length} flechas solidas con conteo entero` }
        : { pass: false, detail: `${bad.length} anomalas: ${bad.slice(0, 3).map(arrowKeyV).join(' ; ')}` };
    });
  }
  // L2-<dominio>.mmd ×12
  {
    const L2_DOMAINS_V = ['auth', 'pos', 'caja', 'inventario', 'clientes', 'proveedores', 'reportes', 'empleados', 'offline', 'auditoria', 'legal', 'notificaciones'];
    const fails = [];
    let totalNodes = 0;
    let totalArrows = 0;
    for (const dom of L2_DOMAINS_V) {
      const files = nodes.nodes.filter((n) => n.domain === dom && n.layer !== 'test').map((n) => n.path).sort();
      if (files.length > 25) { fails.push(`${dom}: ${files.length} nodos > 25 (M8)`); continue; }
      const domSet = new Set(files);
      const { nodeLabels, arrows } = parseMmd(`L2-${dom}.mmd`);
      totalNodes += files.length;
      totalArrows += arrows.length;
      const expNodes = new Set(files.map(idOfV));
      const missingN = [...expNodes].filter((id) => !nodeLabels.has(id));
      const extraN = [...nodeLabels.keys()].filter((id) => !expNodes.has(id));
      if (missingN.length || extraN.length) fails.push(`${dom}: nodos faltan=${missingN.length} extras=${extraN.length}`);
      const intra = edges.edges.filter((e) => e.is_internal && e.resolved && domSet.has(e.source) && domSet.has(e.resolved));
      const expA = new Set(intra.map((e) => `${idOfV(e.source)}${e.kind === 'static' ? '-->' : '-.->'}${idOfV(e.resolved)}|${asciiV(e.kind)} ${asciiV(e.evidence.split('/').pop())}`));
      const gotA = new Set(arrows.map(arrowKeyV));
      if (gotA.size !== expA.size || arrows.length !== intra.length || ![...expA].every((k) => gotA.has(k))) {
        fails.push(`${dom}: aristas exp=${expA.size}/${intra.length} got=${gotA.size}/${arrows.length}`);
      }
    }
    check('L2: 12 dominios con nodos y aristas intra-dominio exactos (M8)', () => fails.length === 0
      ? { pass: true, detail: `12 dominios, ${totalNodes} nodos, ${totalArrows} aristas` }
      : { pass: false, detail: fails.join(' | ') });
  }
  // L3-<flujo>.mmd ×3
  {
    const L3_FLOWS_V = {
      dinero: ['sales', 'cash_sessions', 'cash_movements'],
      stock: ['products', 'inventory_batches', 'inventory_movements'],
      permisos: ['employees', 'admin_profiles', 'daily_passes'],
    };
    const tableInfoV = new Map(backend.tables.map((t) => [t.name, t]));
    const fails = [];
    let totFeRpc = 0;
    let totRpcTabla = 0;
    for (const [flow, entNames] of Object.entries(L3_FLOWS_V)) {
      const rpcSet = new Set();
      for (const entName of entNames) {
        const ent = writePath.entities.find((e) => e.entity === entName);
        if (!ent) { fails.push(`${flow}: entidad ${entName} ausente en write-path-matrix`); continue; }
        for (const r of ent.rpc_directa || []) if (r.operation === 'write' && r.rpc) rpcSet.add(r.rpc);
      }
      const rpcs = [...rpcSet].sort();
      const feEdges = edges.edges.filter((e) => e.kind === 'supabase-rpc' && rpcSet.has(e.to) && !e.is_test);
      const rpcTableEdges = backend.rpc_to_table.filter((r) => rpcSet.has(r.rpc));
      const tables = [...new Set(rpcTableEdges.map((r) => r.table))].sort();
      const { nodeLabels, arrows } = parseMmd(`L3-${flow}.mmd`);
      totFeRpc += feEdges.length;
      for (const rpc of rpcs) if (!nodeLabels.has(`r_${sanV(rpc)}`)) fails.push(`${flow}: RPC ${rpc} sin nodo`);
      for (const t of tables) {
        const info = tableInfoV.get(t);
        if (!info) { fails.push(`${flow}: tabla ${t} ausente en backend-inventory`); continue; }
        const lbl = nodeLabels.get(`t_${sanV(t)}`)?.label || '';
        const expLbl = `${asciiV(t)} - ${info.rls_enabled ? 'RLS ON' : 'RLS OFF'}, ${info.policy_count} politicas`;
        if (lbl !== expLbl) fails.push(`${flow}: etiqueta ${t}="${lbl}" esperada="${expLbl}"`);
      }
      const expFe = new Set(feEdges.map((e) => `${idOfV(e.source)}-.->r_${sanV(e.to)}|${asciiV(e.evidence.split('/').pop())}`));
      const gotFe = arrows.filter((a) => a.to.startsWith('r_'));
      const gotFeKeys = new Set(gotFe.map(arrowKeyV));
      if (gotFe.some((a) => !a.dashed)) fails.push(`${flow}: arista FE-RPC no punteada`);
      if (gotFeKeys.size !== expFe.size || gotFe.length !== feEdges.length || ![...expFe].every((k) => gotFeKeys.has(k))) {
        fails.push(`${flow}: FE-RPC exp=${expFe.size}/${feEdges.length} got=${gotFeKeys.size}/${gotFe.length}`);
      }
      const byPair = new Map();
      for (const r of rpcTableEdges) {
        const k = `${r.rpc}|${r.table}`;
        if (!byPair.has(k)) byPair.set(k, new Set());
        byPair.get(k).add(r.operation);
      }
      const expRt = new Set([...byPair.entries()].sort().map(([k, ops]) => {
        const [rpc, t] = k.split('|');
        return `r_${sanV(rpc)}${ops.has('write') ? '-->' : '-.->'}t_${sanV(t)}|${[...ops].sort().join('+')}`;
      }));
      const gotRt = arrows.filter((a) => a.from.startsWith('r_'));
      const gotRtKeys = new Set(gotRt.map(arrowKeyV));
      if (gotRtKeys.size !== expRt.size || gotRt.length !== byPair.size || ![...expRt].every((k) => gotRtKeys.has(k))) {
        fails.push(`${flow}: RPC-tabla exp=${expRt.size}/${byPair.size} got=${gotRtKeys.size}/${gotRt.length}`);
      }
      totRpcTabla += byPair.size;
    }
    check('L3: 3 flujos FE->RPC->tabla con estado RLS exacto', () => fails.length === 0
      ? { pass: true, detail: `dinero/stock/permisos, ${totFeRpc} FE-RPC, ${totRpcTabla} RPC-tabla` }
      : { pass: false, detail: fails.join(' | ') });
  }
  // Transversales: violationOf (espejo de gen-diagrams.mjs) + layers + violations
  {
    const BYPASS_SRC = new Set(['view', 'domain_component', 'shared_component', 'root_component', 'composable', 'utility']);
    const DATA_UP = new Set(['repository', 'sync_queue']);
    const UPPER = new Set(['store', 'composable']);
    const F005_ALLOWED_SRC = new Set(['repository', 'sync_queue', 'service', 'test', 'supabase_migration', 'data_client']);
    const violationOfV = (e) => {
      if (!e.is_internal || !e.resolved) return null;
      const sl = layerOfV.get(e.source);
      const tl = layerOfV.get(e.resolved);
      if (!sl || !tl) return null;
      if (sl === 'test' || tl === 'test' || sl === 'supabase_migration' || tl === 'supabase_migration') return null;
      if (e.kind === 'dynamic') return null;
      if (DATA_UP.has(sl) && UPPER.has(tl)) return 'reverse';
      if (BYPASS_SRC.has(sl) && tl === 'repository') return 'bypass';
      if ((tl === 'data_client' || tl === 'library') && !F005_ALLOWED_SRC.has(sl)) {
        if (sl === 'library' && tl === 'data_client') return 'client_bridge';
        return 'client';
      }
      return null;
    };
    // layers.mmd
    {
      const agg = new Map();
      for (const e of edges.edges) {
        if (e.kind === 'dynamic' || !e.is_internal || !e.resolved) continue;
        const sl = layerOfV.get(e.source);
        const tl = layerOfV.get(e.resolved);
        if (!sl || !tl || sl === 'test' || tl === 'test') continue;
        const kindNorm = isTypeOnlyV(e.kind) ? 'type-only' : 'static';
        const k = `${sl}>${tl}|${kindNorm}`;
        if (!agg.has(k)) agg.set(k, { count: 0, viol: new Set() });
        const a = agg.get(k);
        a.count++;
        const v = violationOfV(e);
        if (v) a.viol.add(v);
      }
      const expA = new Set([...agg.entries()].sort().map(([k, a]) => {
        const [pair, kind] = k.split('|');
        const [sl, tl] = pair.split('>');
        const tags = [];
        if (a.viol.has('reverse')) tags.push('F-003 REVERSE');
        if (a.viol.has('bypass')) tags.push('F-004 BYPASS');
        if (a.viol.has('client')) tags.push('F-005 CLIENTE');
        if (a.viol.has('client_bridge')) tags.push('F-005 PUENTE');
        if (kind === 'type-only') tags.push('type-only');
        const label = tags.length ? `${a.count} ${tags.join(' + ')}` : `${a.count}`;
        return `${sl}${kind === 'type-only' ? '-.->' : '-->'}${tl}|${label}`;
      }));
      const { arrows } = parseMmd('layers.mmd');
      const gotA = new Set(arrows.map(arrowKeyV));
      check('layers.mmd: pares por capa con conteo y tags de violacion exactos', () => {
        const missing = [...expA].filter((k) => !gotA.has(k));
        const extra = [...gotA].filter((k) => !expA.has(k));
        return missing.length === 0 && extra.length === 0 && arrows.length === agg.size
          ? { pass: true, detail: `${agg.size} flechas por par de capas y tipo` }
          : { pass: false, detail: `faltan=${missing.length} extras=${extra.length} n=${arrows.length}/${agg.size}` };
      });
    }
    // violations.mmd
    {
      const viol = edges.edges.filter((e) => violationOfV(e));
      const expA = new Set(viol.map((e) => {
        const v = violationOfV(e);
        const tag = v === 'reverse' ? 'F003 reverse' : v === 'bypass' ? 'F004 bypass' : 'F005 cliente';
        const t = isTypeOnlyV(e.kind);
        return `${idOfV(e.source)}${t ? '-.->' : '-->'}${idOfV(e.resolved)}|${tag} - ${t ? 'type-only' : 'static'} - ${asciiV(e.evidence.split('/').pop())}`;
      }));
      const used = new Set();
      for (const e of viol) { used.add(e.source); used.add(e.resolved); }
      const expNodes = new Set([...used].map(idOfV));
      const { nodeLabels, arrows } = parseMmd('violations.mmd');
      const gotA = new Set(arrows.map(arrowKeyV));
      const missingN = [...expNodes].filter((id) => !nodeLabels.has(id));
      const extraN = [...nodeLabels.keys()].filter((id) => !expNodes.has(id));
      check('violations.mmd: aristas F-003/F-004/F-005 exactas', () => {
        const missing = [...expA].filter((k) => !gotA.has(k));
        const extra = [...gotA].filter((k) => !expA.has(k));
        return missing.length === 0 && extra.length === 0 && arrows.length === viol.length
          && missingN.length === 0 && extraN.length === 0
          ? { pass: true, detail: `${viol.length} aristas de violacion, ${expNodes.size} nodos` }
          : { pass: false, detail: `faltanA=${missing.length} extrasA=${extra.length} n=${arrows.length}/${viol.length} nodos faltan=${missingN.length} extras=${extraN.length}` };
      });
    }
  }
  // view-reachability.mmd + persistence.mmd + persistence-rpcs.mmd
  {
    // view-reachability.mmd
    {
      const views = nodes.nodes.filter((n) => n.layer === 'view').map((n) => n.path).sort();
      const viewSet = new Set(views);
      const incoming = edges.edges.filter(
        (e) => e.is_internal && e.resolved && viewSet.has(e.resolved) && !e.source.includes('__tests__') && !e.source.includes('.test.')
      );
      const nodeIdV = (p) => (viewSet.has(p) ? 'v_' : 'r_') + sanV(p);
      const expA = new Set(incoming.map((e) => {
        const ev = asciiV(e.evidence.split('/').pop());
        const dashed = e.kind === 'dynamic' || isTypeOnlyV(e.kind);
        const kindLbl = e.kind === 'dynamic' ? 'dynamic' : isTypeOnlyV(e.kind) ? 'type-only' : 'static';
        return `${nodeIdV(e.source)}${dashed ? '-.->' : '-->'}${nodeIdV(e.resolved)}|${kindLbl} - ${ev}`;
      }));
      const srcs = [...new Set(incoming.map((e) => e.source))].filter((s) => !viewSet.has(s));
      const expNodes = new Set([...srcs.map(nodeIdV), ...views.map(nodeIdV)]);
      const { nodeLabels, arrows } = parseMmd('view-reachability.mmd');
      const gotA = new Set(arrows.map(arrowKeyV));
      const missingN = [...expNodes].filter((id) => !nodeLabels.has(id));
      const extraN = [...nodeLabels.keys()].filter((id) => !expNodes.has(id));
      check('view-reachability.mmd: aristas entrantes a vistas exactas (F-017)', () => {
        const missing = [...expA].filter((k) => !gotA.has(k));
        const extra = [...gotA].filter((k) => !expA.has(k));
        return missing.length === 0 && extra.length === 0 && arrows.length === incoming.length
          && missingN.length === 0 && extraN.length === 0
          ? { pass: true, detail: `${views.length} vistas, ${incoming.length} aristas entrantes` }
          : { pass: false, detail: `faltanA=${missing.length} extrasA=${extra.length} n=${arrows.length}/${incoming.length} nodos faltan=${missingN.length} extras=${extraN.length}` };
      });
    }
    // persistence.mmd
    {
      const tableKinds = new Set(['table_ref', 'table_const', 'adapter_binding']);
      const trefs = persist.references.filter((r) => tableKinds.has(r.kind) && !r.is_test);
      const edgeAgg = new Map();
      for (const r of trefs) {
        const k = `${r.file}|${r.target}`;
        edgeAgg.set(k, (edgeAgg.get(k) || 0) + 1);
      }
      const expA = new Set([...edgeAgg.entries()].sort().map(([k, cnt]) => {
        const [f, t] = k.split('|');
        return `f_${sanV(f)}-->t_${sanV(t)}|x${cnt}`;
      }));
      const expNodes = new Set([
        ...[...new Set(trefs.map((r) => r.file))].map((f) => `f_${sanV(f)}`),
        ...[...new Set(trefs.map((r) => r.target))].map((t) => `t_${sanV(t)}`),
      ]);
      const { nodeLabels, arrows } = parseMmd('persistence.mmd');
      const gotA = new Set(arrows.map(arrowKeyV));
      const missingN = [...expNodes].filter((id) => !nodeLabels.has(id));
      const extraN = [...nodeLabels.keys()].filter((id) => !expNodes.has(id));
      check('persistence.mmd: aristas frontend-tabla deduplicadas con conteo', () => {
        const missing = [...expA].filter((k) => !gotA.has(k));
        const extra = [...gotA].filter((k) => !expA.has(k));
        return missing.length === 0 && extra.length === 0 && arrows.length === edgeAgg.size
          && missingN.length === 0 && extraN.length === 0
          ? { pass: true, detail: `${edgeAgg.size} aristas dedup de ${trefs.length} refs` }
          : { pass: false, detail: `faltanA=${missing.length} extrasA=${extra.length} n=${arrows.length}/${edgeAgg.size} nodos faltan=${missingN.length} extras=${extraN.length}` };
      });
    }
    // persistence-rpcs.mmd
    {
      const rpcKinds = new Set(['rpc_ref', 'rpc_ref_dynamic', 'rpc_call_dynamic']);
      const rrefs = persist.references.filter((r) => rpcKinds.has(r.kind) && !r.is_test);
      const edgeAgg = new Map();
      for (const r of rrefs) {
        const k = `${r.file}|${r.target}`;
        edgeAgg.set(k, (edgeAgg.get(k) || 0) + 1);
      }
      const expA = new Set([...edgeAgg.entries()].sort().map(([k, cnt]) => {
        const [f, r] = k.split('|');
        return `f_${sanV(f)}-->r_${sanV(r)}|x${cnt}`;
      }));
      const expNodes = new Set([
        ...[...new Set(rrefs.map((r) => r.file))].map((f) => `f_${sanV(f)}`),
        ...[...new Set(rrefs.map((r) => r.target))].map((r) => `r_${sanV(r)}`),
      ]);
      const { nodeLabels, arrows } = parseMmd('persistence-rpcs.mmd');
      const gotA = new Set(arrows.map(arrowKeyV));
      const missingN = [...expNodes].filter((id) => !nodeLabels.has(id));
      const extraN = [...nodeLabels.keys()].filter((id) => !expNodes.has(id));
      check('persistence-rpcs.mmd: invocaciones RPC deduplicadas con conteo', () => {
        const missing = [...expA].filter((k) => !gotA.has(k));
        const extra = [...gotA].filter((k) => !expA.has(k));
        return missing.length === 0 && extra.length === 0 && arrows.length === edgeAgg.size
          && missingN.length === 0 && extraN.length === 0
          ? { pass: true, detail: `${edgeAgg.size} aristas dedup de ${rrefs.length} refs` }
          : { pass: false, detail: `faltanA=${missing.length} extrasA=${extra.length} n=${arrows.length}/${edgeAgg.size} nodos faltan=${missingN.length} extras=${extraN.length}` };
      });
    }
  }
  // write-paths.mmd + cycles.mmd
  {
    // write-paths.mmd
    {
      const expA = new Set();
      const expNodes = new Set(['RPC', 'ADP', 'FRM', 'OFF', 'LOC']);
      let nArrows = 0;
      for (const ent of writePath.entities) {
        const eid = 'e_' + sanV(ent.entity);
        expNodes.add(eid);
        const rw = (ent.rpc_directa || []).filter((r) => r.operation === 'write').length;
        const aw = (ent.crud_adapter || []).filter((r) => r.operation === 'write').length;
        const fw = (ent.from_directo || []).filter((r) => r.operation === 'write').length;
        if (rw) { expA.add(`RPC-->${eid}|x${rw}`); nArrows++; }
        if (aw) { expA.add(`ADP-->${eid}|x${aw}`); nArrows++; }
        if (fw) { expA.add(`FRM-->${eid}|x${fw}`); nArrows++; }
        if (ent.offline_sync) { expA.add(`OFF-->${eid}|CREATE_SALE`); nArrows++; }
        if (ent.escritura_solo_local?.disponible) { expA.add(`LOC-->${eid}|alcanzable`); nArrows++; }
      }
      const { nodeLabels, arrows } = parseMmd('write-paths.mmd');
      const gotA = new Set(arrows.map(arrowKeyV));
      const missingN = [...expNodes].filter((id) => !nodeLabels.has(id));
      const extraN = [...nodeLabels.keys()].filter((id) => !expNodes.has(id));
      check('write-paths.mmd: caminos de escritura por entidad exactos', () => {
        const missing = [...expA].filter((k) => !gotA.has(k));
        const extra = [...gotA].filter((k) => !expA.has(k));
        return missing.length === 0 && extra.length === 0 && arrows.length === nArrows
          && missingN.length === 0 && extraN.length === 0
          ? { pass: true, detail: `${writePath.entities.length} entidades, ${nArrows} aristas` }
          : { pass: false, detail: `faltanA=${missing.length} extrasA=${extra.length} n=${arrows.length}/${nArrows} nodos faltan=${missingN.length} extras=${extraN.length}` };
      });
    }
    // cycles.mmd
    {
      const expA = new Set();
      const expNodes = new Set();
      for (const comp of cyclesV.components) {
        const compSet = new Set(comp.node_list);
        for (const n of comp.node_list) expNodes.add(idOfV(n));
        const seen = new Set();
        for (const e of edges.edges) {
          if (e.kind === 'dynamic' || !e.is_internal || !e.resolved) continue;
          if (!compSet.has(e.source) || !compSet.has(e.resolved)) continue;
          const t = isTypeOnlyV(e.kind);
          const key = `${e.source}|${e.resolved}|${t ? 't' : 's'}`;
          if (seen.has(key)) continue;
          seen.add(key);
          expA.add(`${idOfV(e.source)}${t ? '-.->' : '-->'}${idOfV(e.resolved)}|`);
        }
      }
      const { nodeLabels, arrows } = parseMmd('cycles.mmd');
      const gotA = new Set(arrows.map(arrowKeyV));
      const missingN = [...expNodes].filter((id) => !nodeLabels.has(id));
      const extraN = [...nodeLabels.keys()].filter((id) => !expNodes.has(id));
      check('cycles.mmd: aristas de los SCCs no triviales exactas', () => {
        const missing = [...expA].filter((k) => !gotA.has(k));
        const extra = [...gotA].filter((k) => !expA.has(k));
        return missing.length === 0 && extra.length === 0 && arrows.length === expA.size
          && missingN.length === 0 && extraN.length === 0
          ? { pass: true, detail: `${cyclesV.components.length} SCCs, ${expNodes.size} nodos, ${expA.size} aristas` }
          : { pass: false, detail: `faltanA=${missing.length} extrasA=${extra.length} n=${arrows.length}/${expA.size} nodos faltan=${missingN.length} extras=${extraN.length}` };
      });
    }
  }
}

// ── Informe ──
const pass = results.filter((r) => r.pass);
const fail = results.filter((r) => !r.pass);
console.log('=== verify-architecture-map ===');
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`);
console.log(`\nTotal: ${results.length} comprobaciones, ${pass.length} OK, ${fail.length} FAIL`);
process.exit(fail.length === 0 ? 0 : 1);