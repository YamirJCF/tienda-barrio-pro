#!/usr/bin/env node
/**
 * cycles-by-component.mjs — Detección de ciclos por componente fuertemente conectado (SCC).
 *
 * Lee docs/architecture/edges.json y particiona el grafo interno (basis eager:
 * static + type-only; dynamic excluidas) en Componentes Fuertemente Conectados (SCC,
 * algoritmo de Tarjan). Todo ciclo elemental dirigido vive íntegramente dentro de un
 * único SCC no trivial.
 *
 * Además reporta:
 *  - Detalle completo del SCC de 18 nodos.
 *  - Ablación de ciclos: cuántos ciclos desaparecen al quitar las 11 aristas salientes
 *    de stores/auth.ts dentro del SCC, las 7 aristas inversas de F-003, y ambas.
 *
 * Salida: docs/architecture/cycles-by-component.json
 *
 * Límites documentados (anti-explosión):
 *   - max_path_length = 12 nodos por ciclo (ciclos más largos NO se enumeran)
 *   - max_cycles_per_component = 200 (si se alcanza, truncated=true en el SCC)
 *   - Cada ciclo dirigido elemental se enumera una sola vez: inicio = menor nodo del ciclo.
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');

// Timestamp determinista (Muro M6): commit base, nunca Date.now().
const GENERATED_AT = (() => {
  try {
    return execSync('git show -s --format=%cI HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    throw new Error('No se pudo obtener el timestamp del commit base (git show). Idempotencia comprometida.');
  }
})();
const OUT = path.resolve(ROOT, 'docs', 'architecture', 'cycles-by-component.json');

const MAX_PATH_LENGTH = 12;
const MAX_CYCLES_PER_COMPONENT = 200;

const edges = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'architecture', 'edges.json'), 'utf8'));
const nodesJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'architecture', 'nodes.json'), 'utf8'));
const layerOf = new Map(nodesJson.nodes.map((n) => [n.path, n.layer]));

// Basis: aristas internas estáticas/type-only (mismo criterio que cycles_basis en edges.json).
const basisEdges = edges.edges.filter(
  (e) => e.is_internal && e.resolved && (e.kind === 'static' || e.kind === 'type-only' || e.kind === 'type_only')
);

const nodes = new Set();
const adj = new Map();
for (const e of basisEdges) {
  nodes.add(e.source);
  nodes.add(e.resolved);
  if (!adj.has(e.source)) adj.set(e.source, []);
  adj.get(e.source).push(e.resolved);
}
for (const [k, list] of adj) adj.set(k, [...new Set(list)].sort());

// ── Algoritmo de Tarjan para Componentes Fuertemente Conectados (SCC) ──
let tarjanIndex = 0;
const indices = new Map();
const lowlink = new Map();
const onTarjanStack = new Set();
const tarjanStack = [];
const sccs = [];

function strongconnect(v) {
  indices.set(v, tarjanIndex);
  lowlink.set(v, tarjanIndex);
  tarjanIndex++;
  tarjanStack.push(v);
  onTarjanStack.add(v);

  for (const w of adj.get(v) || []) {
    if (!indices.has(w)) {
      strongconnect(w);
      lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
    } else if (onTarjanStack.has(w)) {
      lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
    }
  }

  if (lowlink.get(v) === indices.get(v)) {
    const comp = [];
    while (true) {
      const w = tarjanStack.pop();
      onTarjanStack.delete(w);
      comp.push(w);
      if (w === v) break;
    }
    sccs.push(comp.sort());
  }
}

for (const n of [...nodes].sort()) {
  if (!indices.has(n)) strongconnect(n);
}

// Ordenar SCCs: primero los de mayor tamaño, luego lexicográficamente
sccs.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));

// Enumeración de ciclos elementales dirigidos dentro de un SCC
function enumerateCycles(compNodes) {
  const compSet = new Set(compNodes);
  const index = new Map(compNodes.map((n, i) => [n, i]));
  const cycles = [];
  let truncated = false;
  const stack = [];
  const onStack = new Set();

  function dfs(u) {
    if (truncated) return;
    stack.push(u);
    onStack.add(u);
    const start = stack[0];
    const startIdx = index.get(start);
    for (const v of adj.get(u) || []) {
      if (!compSet.has(v)) continue;
      if (truncated) return;
      if (v === start) {
        cycles.push([...stack]);
        if (cycles.length >= MAX_CYCLES_PER_COMPONENT) {
          truncated = true;
          return;
        }
      } else if (index.get(v) < startIdx) {
        continue;
      } else if (!onStack.has(v) && stack.length < MAX_PATH_LENGTH) {
        dfs(v);
      }
    }
    stack.pop();
    onStack.delete(u);
  }

  for (const s of compNodes) {
    if (truncated) break;
    stack.length = 0;
    onStack.clear();
    dfs(s);
  }
  return { cycles, truncated };
}

const outComponents = [];
let cyclesEnumerated = 0;
let componentsWithCycles = 0;
let truncatedComponents = 0;
let longestCycle = 0;

const nonTrivialSccs = sccs.filter((c) => c.length > 1 || (adj.get(c[0]) || []).includes(c[0]));

nonTrivialSccs.forEach((comp, i) => {
  const compSet = new Set(comp);
  const edgeCount = basisEdges.filter((e) => compSet.has(e.source) && compSet.has(e.resolved)).length;
  const { cycles, truncated } = enumerateCycles(comp);
  if (cycles.length > 0) componentsWithCycles++;
  if (truncated) truncatedComponents++;
  cyclesEnumerated += cycles.length;
  for (const c of cycles) longestCycle = Math.max(longestCycle, c.length);
  outComponents.push({
    id: i + 1,
    kind: 'strongly_connected_component',
    nodes: comp.length,
    node_list: comp,
    edges: edgeCount,
    has_cycles: cycles.length > 0,
    truncated,
    cycles,
  });
});

// ── Análisis de ablación: 11 aristas salientes de auth.ts en SCC-18 y 7 inversas F-003 ──
const allCycles = outComponents.flatMap((c) => c.cycles);
const scc18 = outComponents.find((c) => c.nodes === 18);
const scc18Set = new Set(scc18 ? scc18.node_list : []);

const authPath = 'frontend/src/stores/auth.ts';
const authOutgoingAll = basisEdges.filter((e) => e.source === authPath);
const authOutgoingInScc18 = authOutgoingAll.filter((e) => scc18Set.has(e.resolved));
const authScc18Targets = new Set(authOutgoingInScc18.map((e) => e.resolved));

const DATA_UP = new Set(['repository', 'sync_queue']);
const UPPER = new Set(['store', 'composable']);
const f003Edges = basisEdges.filter(
  (e) => DATA_UP.has(layerOf.get(e.source)) && UPPER.has(layerOf.get(e.resolved))
);
const f003Pairs = new Set(f003Edges.map((e) => `${e.source}->${e.resolved}`));

function cycleUsesEdge(cycle, pred) {
  for (let i = 0; i < cycle.length; i++) {
    const u = cycle[i];
    const v = cycle[(i + 1) % cycle.length];
    if (pred(u, v)) return true;
  }
  return false;
}

const dropAuth11 = allCycles.filter((c) => cycleUsesEdge(c, (u, v) => u === authPath && authScc18Targets.has(v)));
const dropF003 = allCycles.filter((c) => cycleUsesEdge(c, (u, v) => f003Pairs.has(`${u}->${v}`)));
const dropBoth = allCycles.filter((c) =>
  cycleUsesEdge(c, (u, v) => (u === authPath && authScc18Targets.has(v)) || f003Pairs.has(`${u}->${v}`))
);
const remainingAfterAuth11 = allCycles.filter((c) => !dropAuth11.includes(c));
const remainingAfterF003 = allCycles.filter((c) => !dropF003.includes(c));
const remainingAfterBoth = allCycles.filter((c) => !dropBoth.includes(c));

const result = {
  generated_at: GENERATED_AT,
  basis: 'aristas internas kind=static|type-only (dynamic excluidas; mismo criterio que edges.json summary.cycles_basis)',
  method: 'Componentes Fuertemente Conectados (Tarjan SCC) sobre aristas dirigidas + enumeración DFS de ciclos elementales dirigidos dentro de cada SCC no trivial',
  limits: {
    max_path_length: MAX_PATH_LENGTH,
    max_cycles_per_component: MAX_CYCLES_PER_COMPONENT,
    note: 'ciclos con más de max_path_length nodos no se enumeran; si un SCC alcanza el tope de ciclos, truncated=true',
  },
  summary: {
    nodes_json_total: nodesJson.total_nodes,
    nodes_with_basis_edges: nodes.size,
    nodes_isolated_no_basis_edges: nodesJson.total_nodes - nodes.size,
    edges_basis_total: basisEdges.length,
    scc_total: sccs.length,
    scc_trivial_1_node: sccs.length - nonTrivialSccs.length,
    components_total: outComponents.length,
    components_with_cycles: componentsWithCycles,
    cycles_enumerated: cyclesEnumerated,
    truncated_components: truncatedComponents,
    longest_cycle_nodes: longestCycle,
    edges_json_cycles_detected: edges.summary.cycles_detected,
  },
  ablation: {
    scc_18_nodes: scc18 ? scc18.nodes : 0,
    scc_18_cycles: scc18 ? scc18.cycles.length : 0,
    auth_outgoing_basis_total: authOutgoingAll.length,
    auth_outgoing_in_scc18_count: authOutgoingInScc18.length,
    auth_outgoing_in_scc18_targets: [...authScc18Targets].sort(),
    f003_reverse_edges_count: f003Edges.length,
    remove_auth_11_edges: {
      cycles_eliminated: dropAuth11.length,
      cycles_remaining: remainingAfterAuth11.length,
      remaining_cycles: remainingAfterAuth11,
    },
    remove_f003_7_edges: {
      cycles_eliminated: dropF003.length,
      cycles_remaining: remainingAfterF003.length,
      remaining_cycles: remainingAfterF003,
    },
    remove_both_auth11_and_f003: {
      cycles_eliminated: dropBoth.length,
      cycles_remaining: remainingAfterBoth.length,
      remaining_cycles: remainingAfterBoth,
    },
  },
  components: outComponents,
};

fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n');
console.log(
  `cycles-by-component.json escrito: ${sccs.length} SCCs (${outComponents.length} no triviales), ${cyclesEnumerated} ciclos elementales (truncados: ${truncatedComponents})`
);
for (const c of outComponents) {
  console.log(`  SCC #${c.id}: ${c.nodes} nodos, ${c.edges} aristas, ${c.cycles.length} ciclos`);
}
console.log(
  `Ablación: sin 11 salientes de auth.ts → desaparecen ${dropAuth11.length}/${allCycles.length} (quedan ${remainingAfterAuth11.length}); sin 7 inversas F-003 → desaparecen ${dropF003.length}/${allCycles.length} (quedan ${remainingAfterF003.length})`
);
