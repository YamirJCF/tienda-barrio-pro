#!/usr/bin/env node
/**
 * extract-findings.mjs — Fase 4 (Brecha #4 y #9): consultas estructuradas del mapa.
 *
 * Genera docs/architecture/findings.json como consulta directa (sin números a mano)
 * sobre nodes.json + edges.json + cycles-by-component.json, cruzado con
 * contracts/baseline-walls.json (solo lectura).
 *
 * Secciones:
 *  1. layer_violations:
 *     - direct_supabase_access (F-005): aristas de import hacia
 *       data/supabaseClient.ts o lib/supabase.ts, cruzadas con el baseline
 *       (registrados vs no registrados vs legados) y la clasificación F-012.
 *     - ui_bypass_repositories (F-004): transiciones capas UI/utils -> repository.
 *     - reverse_edges_data_to_ui (F-003): base import (static+type-only),
 *       base dynamic (F-022) y runtime store-use (Fase 3), por separado.
 *  2. store_dependencies: aristas store->store (import + runtime store-use)
 *     y los 29 ciclos elementales de cycles-by-component.json.
 *  3. orphan_nodes: buckets exhaustivos y mutuamente excluyentes sobre los 306
 *     nodos (entry points / test / migraciones / huérfanos producción /
 *     no alcanzables producción / alcanzables), más alcanzabilidad de vistas.
 *  4. god_nodes: Top 15 por total_degree en el subgrafo frontend.
 *
 * Reconciliación (gate Fase 4): el script ASSERTA los conteos citados en
 * findings.md (F-003=7, F-004=27, F-005=23, F-012=15+4+4+1, F-027=29 ciclos,
 * F-017=25/25 vistas). Si un cálculo no reconcilia, sale con código 1 y
 * detalle — nunca escribe un findings.json con números incoherentes.
 *
 * Base de grados/alcance ("subgrafo frontend"): aristas de edges.json donde
 * ambos extremos son ids de nodes.json (imports internos static/type-only/
 * dynamic + store-use + sync-queue). Quedan fuera las aristas cuyo destino no
 * es un archivo (rpc, tabla, red, ruta, almacenamiento) y las backend.
 *
 * Determinista: GENERATED_AT = timestamp del commit HEAD; sin Date.now().
 * Salida: docs/architecture/findings.json
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(ROOT, 'docs', 'architecture');

const GENERATED_AT = (() => {
  try {
    return execSync('git show -s --format=%cI HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    throw new Error('No se pudo obtener el timestamp del commit base (git show). Idempotencia comprometida.');
  }
})();

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.resolve(ROOT, rel), 'utf8'));
}

// ─── Entradas ───
const nodesDoc = readJson('docs/architecture/nodes.json');
const edgesDoc = readJson('docs/architecture/edges.json');
const cyclesDoc = readJson('docs/architecture/cycles-by-component.json');
const baseline = readJson('contracts/baseline-walls.json');

const nodes = nodesDoc.nodes;
const edges = edgesDoc.edges;
const nodeById = new Map(nodes.map((n) => [n.id, n]));

const failures = [];
let assertionCount = 0;
function expect(name, actual, expected) {
  assertionCount++;
  if (actual !== expected) failures.push(`${name}: calculado=${actual} esperado=${expected}`);
}

// ─── Subgrafo frontend (base de grados, huérfanos y alcance) ───
const subEdges = edges.filter((e) => nodeById.has(e.from) && nodeById.has(e.to));
const importEdges = subEdges.filter((e) => !e.is_runtime && !e.is_backend);
const runtimeEdges = subEdges.filter((e) => e.is_runtime);

const inDeg = new Map();
const outDeg = new Map();
for (const n of nodes) { inDeg.set(n.id, 0); outDeg.set(n.id, 0); }
for (const e of subEdges) {
  outDeg.set(e.from, outDeg.get(e.from) + 1);
  inDeg.set(e.to, inDeg.get(e.to) + 1);
}

const layerOf = (id) => (nodeById.get(id) ? nodeById.get(id).layer : null);
const edgeRef = (e) => ({ from: e.from, to: e.to, kind: e.kind, evidence: e.evidence });

// ─── 1a. Acceso directo a Supabase (F-005) cruzado con baseline-walls ───
const SUPA_CLIENT = 'frontend/src/data/supabaseClient.ts';
const SUPA_PROXY = 'frontend/src/lib/supabase.ts';
const supaEdges = edges.filter(
  (e) => !e.is_backend && (e.to === SUPA_CLIENT || e.to === SUPA_PROXY)
);

const SCOPE_SC_LAYERS = new Set(['store', 'composable']);
const SCOPE_VC_LAYERS = new Set(['view', 'domain_component', 'shared_component']);
const EXPECTED_OR_NONPROD_LAYERS = new Set([
  'repository', 'serializer', 'data_source', 'data_client', 'sync_queue',
  'service', 'library', 'test', 'root_component', 'router',
]);

// archivo -> { layer, via: 'client'|'proxy', edges }
const accessByFile = new Map();
for (const e of supaEdges) {
  const L = layerOf(e.from);
  const cur = accessByFile.get(e.from) || { file: e.from, layer: L, vias: new Set(), edges: [] };
  cur.vias.add(e.to === SUPA_CLIENT ? 'client' : 'proxy');
  cur.edges.push(edgeRef(e));
  accessByFile.set(e.from, cur);
}

const scopeSC = [...accessByFile.values()].filter((x) => SCOPE_SC_LAYERS.has(x.layer));
const scopeVC = [...accessByFile.values()].filter((x) => SCOPE_VC_LAYERS.has(x.layer));
const outOfWall = [...accessByFile.values()].filter((x) => x.layer === 'router' || x.layer === 'utility');
const expectedOrNonProd = [...accessByFile.values()].filter((x) => EXPECTED_OR_NONPROD_LAYERS.has(x.layer));

const baselineSC = new Set(baseline.walls.directSupabaseStoresComposablesFiles);
const baselineVC = new Set(baseline.walls.directSupabaseViewsComponentsFiles);

const registeredSC = scopeSC.filter((x) => baselineSC.has(x.file)).map((x) => x.file).sort();
const unregisteredSC = scopeSC.filter((x) => !baselineSC.has(x.file)).map((x) => x.file).sort();
const legacySC = [...baselineSC].filter((f) => !accessByFile.has(f)).sort();
const registeredVC = scopeVC.filter((x) => baselineVC.has(x.file)).map((x) => x.file).sort();
const unregisteredVC = scopeVC.filter((x) => !baselineVC.has(x.file)).map((x) => x.file).sort();
const legacyVC = [...baselineVC].filter((f) => !accessByFile.has(f)).sort();

const f005Points = scopeSC.length + scopeVC.length + outOfWall.length;
const coveredByBaseline = registeredSC.length + registeredVC.length;

const directSupabase = {
  finding_ref: 'F-005 (23 puntos de importación) + F-012 (clasificación del detector AST)',
  method: 'aristas de import (no backend) hacia frontend/src/data/supabaseClient.ts o frontend/src/lib/supabase.ts en edges.json',
  total_edges_to_client: supaEdges.length,
  production_points_f005: f005Points,
  stores_composables: {
    registered: registeredSC,
    unregistered: unregisteredSC,
    legacy: legacySC,
    files: scopeSC
      .map((x) => ({ file: x.file, layer: x.layer, via: [...x.vias].sort(), edges: x.edges.sort((a, b) => a.evidence.localeCompare(b.evidence)) }))
      .sort((a, b) => a.file.localeCompare(b.file)),
  },
  views_components: {
    registered: registeredVC,
    unregistered: unregisteredVC,
    legacy: legacyVC,
    files: scopeVC
      .map((x) => ({ file: x.file, layer: x.layer, via: [...x.vias].sort(), edges: x.edges.sort((a, b) => a.evidence.localeCompare(b.evidence)) }))
      .sort((a, b) => a.file.localeCompare(b.file)),
  },
  out_of_wall_scope_f012: outOfWall
    .map((x) => ({ file: x.file, layer: x.layer, via: [...x.vias].sort(), edges: x.edges }))
    .sort((a, b) => a.file.localeCompare(b.file)),
  expected_or_nonprod: expectedOrNonProd
    .map((x) => ({ file: x.file, layer: x.layer, reason: 'capa de datos/plomería de sync/proxy/tests — acceso esperable o no productivo (F-005)' }))
    .sort((a, b) => a.file.localeCompare(b.file)),
  reconciliation_f012: {
    covered_by_baseline: coveredByBaseline,
    ast_blind_spots: unregisteredSC.length,
    outside_watched_dirs: outOfWall.length,
    legacy_entries: legacyVC.length + legacySC.length,
    equation: `${coveredByBaseline}+${unregisteredSC.length}+${outOfWall.length}=${f005Points} (legados aparte, no son consumidores)`,
  },
};

// ─── 1b. Bypass UI/utils -> repository (F-004) ───
const UI_LAYERS = new Set(['view', 'domain_component', 'shared_component', 'composable']);
const REPO_LAYER = 'repository';
const bypassEdges = importEdges.filter(
  (e) => (UI_LAYERS.has(layerOf(e.from)) || layerOf(e.from) === 'utility') && layerOf(e.to) === REPO_LAYER
);
const bypassByLayer = {};
for (const e of bypassEdges) {
  const L = layerOf(e.from);
  bypassByLayer[L] = (bypassByLayer[L] || 0) + 1;
}
const uiBypass = bypassEdges.filter((e) => UI_LAYERS.has(layerOf(e.from)));
const utilBypass = bypassEdges.filter((e) => layerOf(e.from) === 'utility');

const layerViolationsBypass = {
  finding_ref: 'F-004 (27 aristas: 25 UI + 2 utilidades)',
  method: 'aristas de import (subgrafo frontend) con capa de origen view/domain_component/shared_component/composable/utility y capa de destino repository',
  total: bypassEdges.length,
  ui_total: uiBypass.length,
  utility_total: utilBypass.length,
  by_from_layer: bypassByLayer,
  edges: bypassEdges.map(edgeRef).sort((a, b) => a.evidence.localeCompare(b.evidence)),
};

// ─── 1c. Aristas inversas datos -> UI (F-003) ───
const DATA_LAYERS = new Set(['repository', 'serializer', 'data_source', 'data_client', 'sync_queue', 'data_interface']);
const UI_TARGET_LAYERS = new Set(['view', 'domain_component', 'shared_component', 'composable', 'store', 'router', 'root_component']);
const reverseAll = subEdges.filter(
  (e) => DATA_LAYERS.has(layerOf(e.from)) && UI_TARGET_LAYERS.has(layerOf(e.to))
);
const reverseImport = reverseAll.filter((e) => !e.is_runtime && !e.is_backend && e.kind !== 'dynamic');
const reverseDynamic = reverseAll.filter((e) => !e.is_runtime && !e.is_backend && e.kind === 'dynamic');
const reverseRuntime = reverseAll.filter((e) => e.is_runtime);

const reverseEdges = {
  finding_ref: 'F-003 (7 aristas, base import) + F-022 (3 dynamic de refresh) + runtime store-use (Fase 3)',
  method: 'aristas del subgrafo frontend con capa de origen en {repository, serializer, data_source, data_client, sync_queue, data_interface} y destino en capas UI {view, domain_component, shared_component, composable, store, router, root_component}. utility queda fuera (capa transversal, no UI).',
  import_basis: {
    total: reverseImport.length,
    edges: reverseImport.map(edgeRef).sort((a, b) => a.evidence.localeCompare(b.evidence)),
  },
  dynamic_basis_f022: {
    total: reverseDynamic.length,
    edges: reverseDynamic.map(edgeRef).sort((a, b) => a.evidence.localeCompare(b.evidence)),
    note: 'refresh de stores post-sync vía await import (syncQueue.ts:193-195); excluidas de la base de ciclos (cycles_basis)',
  },
  runtime_store_use: {
    total: reverseRuntime.length,
    edges: reverseRuntime.map(edgeRef).sort((a, b) => a.evidence.localeCompare(b.evidence)),
  },
};

// ─── 2. Dependencias store -> store + ciclos ───
const STORE_LAYER = 'store';
const s2sImport = importEdges.filter((e) => layerOf(e.from) === STORE_LAYER && layerOf(e.to) === STORE_LAYER);
const s2sRuntime = runtimeEdges.filter((e) => layerOf(e.from) === STORE_LAYER && layerOf(e.to) === STORE_LAYER);

const cycles = cyclesDoc.components.flatMap((c) => c.cycles.map((cy, i) => ({ component: c.id, index: i, nodes: cy })));
const cycleLenDist = {};
for (const cy of cycles) {
  const len = new Set(cy.nodes).size;
  cycleLenDist[len] = (cycleLenDist[len] || 0) + 1;
}
const longestCycle = Math.max(...cycles.map((cy) => new Set(cy.nodes).size));

const storeDependencies = {
  store_to_store_import_edges: {
    total: s2sImport.length,
    by_kind: s2sImport.reduce((acc, e) => ({ ...acc, [e.kind]: (acc[e.kind] || 0) + 1 }), {}),
    edges: s2sImport.map(edgeRef).sort((a, b) => a.evidence.localeCompare(b.evidence)),
  },
  store_to_store_runtime_edges: {
    total: s2sRuntime.length,
    edges: s2sRuntime.map(edgeRef).sort((a, b) => a.evidence.localeCompare(b.evidence)),
  },
  elementary_cycles: {
    total: cycles.length,
    source: 'cycles-by-component.json (Tarjan + DFS; base static+type-only internas)',
    scc_nontrivial: cyclesDoc.summary.components_with_cycles,
    longest_cycle_nodes: longestCycle,
    length_distribution: cycleLenDist,
    ablation: cyclesDoc.ablation,
    cycles: cycles.sort((a, b) => a.component - b.component || a.index - b.index),
  },
};

// ─── 3. Huérfanos globales ───
const ENTRY_LAYERS = new Set(['entry_point', 'initialization', 'global_styles', 'worker']);
const ENTRIES = ['frontend/src/main.ts', 'frontend/src/App.vue', 'frontend/src/router/index.ts'];

const adj = new Map();
for (const e of subEdges) {
  if (!adj.has(e.from)) adj.set(e.from, []);
  adj.get(e.from).push(e.to);
}
const reached = new Set(ENTRIES);
const queue = [...ENTRIES];
while (queue.length) {
  const cur = queue.shift();
  for (const nx of adj.get(cur) || []) {
    if (!reached.has(nx)) { reached.add(nx); queue.push(nx); }
  }
}

const buckets = { entry_point_layer: [], test: [], supabase_migration: [], production_orphan: [], production_unreachable: [], production_reachable: [] };
for (const n of nodes) {
  const id = n.id;
  const i = inDeg.get(id);
  const o = outDeg.get(id);
  if (ENTRY_LAYERS.has(n.layer)) buckets.entry_point_layer.push({ id, layer: n.layer, in_degree: i, out_degree: o });
  else if (n.layer === 'test') buckets.test.push({ id, in_degree: i, out_degree: o, fully_orphaned: i === 0 && o === 0 });
  else if (n.layer === 'supabase_migration') buckets.supabase_migration.push({ id, fully_orphaned: i === 0 && o === 0 });
  else if (i === 0 && o === 0) buckets.production_orphan.push({ id, layer: n.layer });
  else if (i === 0 && !reached.has(id)) buckets.production_unreachable.push({ id, layer: n.layer, out_degree: o });
  else buckets.production_reachable.push(id);
}

const views = nodes.filter((n) => n.layer === 'view');
const viewsReachable = views.filter((v) => reached.has(v.id));

const orphanNodes = {
  method: 'subgrafo frontend (ver basis). Bucketing exhaustivo y mutuamente excluyente sobre los 306 nodos de nodes.json. Alcanzabilidad: BFS sobre subgrafo desde {main.ts, App.vue, router/index.ts} (cualquier kind).',
  entries: ENTRIES,
  totals: {
    nodes_total: nodes.length,
    entry_point_layer: buckets.entry_point_layer.length,
    test: buckets.test.length,
    test_fully_orphaned: buckets.test.filter((t) => t.fully_orphaned).length,
    supabase_migration: buckets.supabase_migration.length,
    supabase_migration_fully_orphaned: buckets.supabase_migration.filter((m) => m.fully_orphaned).length,
    production_orphan: buckets.production_orphan.length,
    production_unreachable: buckets.production_unreachable.length,
    production_reachable: buckets.production_reachable.length,
    views_total: views.length,
    views_reachable: viewsReachable.length,
  },
  entry_points: buckets.entry_point_layer.sort((a, b) => a.id.localeCompare(b.id)),
  test_fully_orphaned: buckets.test.filter((t) => t.fully_orphaned).map((t) => t.id).sort(),
  production_orphans: buckets.production_orphan
    .map((x) => ({
      ...x,
      note: x.id.endsWith('.d.ts')
        ? 'declaración de tipos ambient — nunca importada por diseño (Vite la incluye automáticamente); no es código muerto'
        : 'nadie lo importa y no importa nada (candidato a código muerto)',
    }))
    .sort((a, b) => a.id.localeCompare(b.id)),
  production_unreachable: buckets.production_unreachable
    .map((x) => ({
      ...x,
      note: 'in_degree=0 y no alcanzable desde {main.ts, App.vue, router/index.ts}; verificación independiente por grep requerida antes de clasificar como código muerto',
    }))
    .sort((a, b) => a.id.localeCompare(b.id)),
  reconciliation: 'entry+test+migration+prod_orphan+prod_unreachable+prod_reachable = nodes_total (assertado)',
};

// ─── 4. Nodos dios (Top 15) ───
const godNodes = nodes
  .filter((n) => n.layer !== 'test' && n.layer !== 'supabase_migration')
  .map((n) => ({
    id: n.id, layer: n.layer, domain: n.domain, loc: n.loc,
    in_degree: inDeg.get(n.id), out_degree: outDeg.get(n.id),
    total_degree: inDeg.get(n.id) + outDeg.get(n.id),
  }))
  .sort((a, b) => b.total_degree - a.total_degree || a.id.localeCompare(b.id))
  .slice(0, 15);

// ─── Reconciliación con findings.md (gate Fase 4) ───
expect('F-003 reverse import_basis', reverseImport.length, 7);
expect('F-004 bypass total', bypassEdges.length, 27);
expect('F-004 bypass UI', uiBypass.length, 25);
expect('F-004 bypass utility', utilBypass.length, 2);
expect('F-004 by_from_layer.view', bypassByLayer.view || 0, 12);
expect('F-004 by_from_layer.domain_component', bypassByLayer.domain_component || 0, 9);
expect('F-004 by_from_layer.composable', bypassByLayer.composable || 0, 4);
expect('F-004 by_from_layer.utility', bypassByLayer.utility || 0, 2);
expect('F-005 production_points', f005Points, 23);
expect('F-012 covered_by_baseline', coveredByBaseline, 15);
expect('F-012 ast_blind_spots', unregisteredSC.length, 4);
expect('F-012 outside_watched_dirs', outOfWall.length, 4);
expect('F-012 legacy (views/components)', legacyVC.length, 1);
expect('F-012 legacy (stores/composables)', legacySC.length, 0);
expect('baseline registered stores/composables', registeredSC.length, 11);
expect('baseline registered views/components', registeredVC.length, 4);
expect('F-027 ciclos elementales', cycles.length, 29);
expect('F-027 SCC no triviales', cyclesDoc.summary.components_with_cycles, 2);
expect('F-027 ciclo más largo', longestCycle, 8);
expect('F-027 distribución 2 nodos', cycleLenDist[2] || 0, 10);
expect('F-027 distribución 3 nodos', cycleLenDist[3] || 0, 4);
expect('F-027 distribución 4 nodos', cycleLenDist[4] || 0, 3);
expect('F-027 distribución 5 nodos', cycleLenDist[5] || 0, 2);
expect('F-027 distribución 6 nodos', cycleLenDist[6] || 0, 5);
expect('F-027 distribución 7 nodos', cycleLenDist[7] || 0, 3);
expect('F-027 distribución 8 nodos', cycleLenDist[8] || 0, 2);
expect('F-017 vistas alcanzables', viewsReachable.length, 25);
expect('F-017 vistas totales', views.length, 25);
const bucketSum = buckets.entry_point_layer.length + buckets.test.length + buckets.supabase_migration.length +
  buckets.production_orphan.length + buckets.production_unreachable.length + buckets.production_reachable.length;
expect('bucketing exhaustivo (suma=total)', bucketSum, nodes.length);

if (failures.length > 0) {
  console.error('findings.json NO reconcilia con findings.md/baseline-walls.json:');
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}

// ─── Salida ───
const findings = {
  generated_at: GENERATED_AT,
  sources: {
    'nodes.json': nodesDoc.generated_at,
    'edges.json': edgesDoc.generated_at,
    'cycles-by-component.json': cyclesDoc.generated_at,
    'contracts/baseline-walls.json': 'solo lectura (schemaVersion ' + baseline.schemaVersion + ')',
  },
  basis: {
    subgraph_frontend_edges: subEdges.length,
    subgraph_definition: 'aristas de edges.json donde ambos extremos son ids de nodes.json: imports internos (static/type-only/dynamic) + store-use + sync-queue. Excluye destinos no-archivo (rpc, tabla, red, ruta, almacenamiento) y aristas backend (rpc-to-table/rpc-to-rpc).',
    import_edges_in_subgraph: importEdges.length,
    runtime_edges_in_subgraph: runtimeEdges.length,
  },
  layer_violations: {
    direct_supabase_access: directSupabase,
    ui_bypass_repositories: layerViolationsBypass,
    reverse_edges_data_to_ui: reverseEdges,
  },
  store_dependencies: storeDependencies,
  orphan_nodes: orphanNodes,
  god_nodes: {
    method: 'total_degree = in_degree + out_degree en el subgrafo frontend; excluye capas test y supabase_migration (no participan en el runtime); las librerías externas no son nodos del grafo',
    top_15: godNodes,
  },
  reconciliation_status: 'OK — todas las aserciones contra findings.md (F-003/F-004/F-005/F-012/F-017/F-027) y contracts/baseline-walls.json pasaron',
};

fs.writeFileSync(path.join(OUT, 'findings.json'), JSON.stringify(findings, null, 2) + '\n');
console.log('findings.json escrito (' + JSON.stringify(findings).length + ' bytes)');
console.log('subgrafo frontend:', subEdges.length, 'aristas | huérfanos producción:', buckets.production_orphan.length,
  '| no alcanzables producción:', buckets.production_unreachable.length,
  '| ciclos:', cycles.length, '| top15 god nodes:', godNodes.length);
console.log('violaciones: direct-supabase', f005Points, 'puntos | bypass', bypassEdges.length,
  '| reverse import', reverseImport.length, '+ dynamic', reverseDynamic.length, '+ runtime', reverseRuntime.length);
console.log('store->store: import', s2sImport.length, '+ runtime', s2sRuntime.length);
console.log(`RECONCILIACIÓN: OK (${assertionCount} aserciones contra findings.md/baseline-walls.json)`);