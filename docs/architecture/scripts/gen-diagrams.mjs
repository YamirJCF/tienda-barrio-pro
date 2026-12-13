// Genera diagramas .mmd desde edges.json, nodes.json, backend-inventory.json,
// persistence-matrix.json, write-path-matrix.json y cycles-by-component.json.
// Transversales (1-7): layers, violations, view-reachability, persistence,
// persistence-rpcs, write-paths, cycles — con violaciones marcadas.
// Fase 5 (8-12): L0-context, L1-layers, L2-<dominio> ×12, L3-<flujo> ×3 e
// índice generado diagrams.md.
// Violaciones:
//   reverse (F-003, rojo):   (repository|sync_queue) -> (store|composable), no dinamicas.
//   bypass  (F-004, ambar):  (UI|utility) -> repository, no dinamicas.
//   client  (F-005, azul):   capas no-repositorio (incluidas vistas/router/stores via lib/supabase) -> data_client | library.
// Salida ASCII-only; type-only en arista punteada aparte; leyenda interna en cada diagrama.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// Timestamp determinista (Muro M6): commit base, nunca Date.now().
const GENERATED_AT = (() => {
  try {
    return execSync('git show -s --format=%cI HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    throw new Error('No se pudo obtener el timestamp del commit base (git show). Idempotencia comprometida.');
  }
})();

const edges = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/edges.json'), 'utf8'));
const nodes = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/nodes.json'), 'utf8'));
const persist = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/persistence-matrix.json'), 'utf8'));
const writePath = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/write-path-matrix.json'), 'utf8'));
const cyclesData = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/cycles-by-component.json'), 'utf8'));
const backend = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/backend-inventory.json'), 'utf8'));

const layerOf = new Map(nodes.nodes.map((n) => [n.path, n.layer]));
const OUT = join(ROOT, 'docs/architecture/diagrams');
mkdirSync(OUT, { recursive: true });

const RED = '#dc2626';
const AMBER = '#d97706';
const BLUE = '#2563eb';
const GREEN = '#16a34a';
const GRAY = '#64748b';

function ascii(s) {
  return String(s)
    .replace(/·/g, ' - ')
    .replace(/→/g, '->')
    .replace(/↔/g, '<->')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/["`<>{}|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const short = (p) => p.replace(/^frontend\/src\//, '');
const idOf = (p) => 'n_' + p.replace(/[^a-zA-Z0-9]/g, '_');
const isTypeOnly = (k) => k === 'type-only' || k === 'type_only';

const BYPASS_SRC = new Set(['view', 'domain_component', 'shared_component', 'root_component', 'composable', 'utility']);
const DATA_UP = new Set(['repository', 'sync_queue']);
const UPPER = new Set(['store', 'composable']);
const F005_ALLOWED_SRC = new Set(['repository', 'sync_queue', 'service', 'test', 'supabase_migration', 'data_client']);

function violationOf(e) {
  if (!e.is_internal || !e.resolved) return null;
  const sl = layerOf.get(e.source);
  const tl = layerOf.get(e.resolved);
  if (!sl || !tl) return null;
  if (sl === 'test' || tl === 'test' || sl === 'supabase_migration' || tl === 'supabase_migration') return null;
  if (e.kind === 'dynamic') return null;
  if (DATA_UP.has(sl) && UPPER.has(tl)) return 'reverse'; // F-003
  if (BYPASS_SRC.has(sl) && tl === 'repository') return 'bypass'; // F-004
  if ((tl === 'data_client' || tl === 'library') && !F005_ALLOWED_SRC.has(sl)) {
    if (sl === 'library' && tl === 'data_client') return 'client_bridge'; // lib/supabase -> data/supabaseClient
    return 'client'; // F-005
  }
  return null;
}

// ══════════════ 1) layers.mmd — agregado por capa (static y type-only aparte + F-005 + leyenda) ══════════════
{
  const agg = new Map(); // "sl>tl|kind" -> {count, viol:Set}
  for (const e of edges.edges) {
    if (e.kind === 'dynamic') continue;
    if (!e.is_internal || !e.resolved) continue;
    const sl = layerOf.get(e.source);
    const tl = layerOf.get(e.resolved);
    if (!sl || !tl || sl === 'test' || tl === 'test') continue;
    const kindNorm = isTypeOnly(e.kind) ? 'type-only' : 'static';
    const k = `${sl}>${tl}|${kindNorm}`;
    if (!agg.has(k)) agg.set(k, { count: 0, viol: new Set() });
    const a = agg.get(k);
    a.count++;
    const v = violationOf(e);
    if (v) a.viol.add(v);
  }

  const layers = [...new Set([...agg.keys()].flatMap((k) => k.split('|')[0].split('>')))].sort();
  let m = '---\ntitle: "Grafo de dependencias por capa (static vs type-only, con F-003, F-004 y F-005)"\n---\nflowchart TD\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += '    L1["F-003 reverse (rojo)"]\n    L2["F-004 bypass stores (ambar)"]\n    L3["F-005 acceso cliente Supabase / lib/supabase (azul)"]\n    L4["Solido = static | Punteado = type-only"]\n';
  m += '  end\n';
  for (const l of layers) m += `  ${l.replace(/[^a-z0-9_]/gi, '_')}["${ascii(l)}"]\n`;

  const styles = [];
  let idx = 0;
  for (const [k, a] of [...agg.entries()].sort()) {
    const [pair, kind] = k.split('|');
    const [sl, tl] = pair.split('>');
    const sid = sl.replace(/[^a-z0-9_]/gi, '_');
    const tid = tl.replace(/[^a-z0-9_]/gi, '_');
    const tags = [];
    if (a.viol.has('reverse')) tags.push('F-003 REVERSE');
    if (a.viol.has('bypass')) tags.push('F-004 BYPASS');
    if (a.viol.has('client')) tags.push('F-005 CLIENTE');
    if (a.viol.has('client_bridge')) tags.push('F-005 PUENTE');
    if (kind === 'type-only') tags.push('type-only');
    const label = tags.length ? `${a.count} ${tags.join(' + ')}` : `${a.count}`;
    const arrow = kind === 'type-only' ? '-.->' : '-->';
    m += `  ${sid} ${arrow}|"${label}"| ${tid}\n`;
    if (a.viol.has('reverse')) styles.push(`linkStyle ${idx} stroke:${RED},stroke-width:2.5px;`);
    else if (a.viol.has('bypass')) styles.push(`linkStyle ${idx} stroke:${AMBER},stroke-width:2px;`);
    else if (a.viol.has('client') || a.viol.has('client_bridge')) styles.push(`linkStyle ${idx} stroke:${BLUE},stroke-width:2px;`);
    idx++;
  }
  m += '  style L1 stroke:#dc2626,stroke-width:2px\n  style L2 stroke:#d97706,stroke-width:2px\n  style L3 stroke:#2563eb,stroke-width:2px\n';
  m += styles.map((s) => '  ' + s).join('\n') + '\n';
  writeFileSync(join(OUT, 'layers.mmd'), m);
  console.log('layers.mmd: capas=' + layers.length + ' aristas=' + idx + ' pintadas=' + styles.length);
}

// ══════════════ 2) violations.mmd — F-003 + F-004 + F-005 (incluida lib/supabase) + type-only aparte ══════════════
{
  const viol = edges.edges.filter((e) => violationOf(e));
  const rev = viol.filter((e) => violationOf(e) === 'reverse');
  const byp = viol.filter((e) => violationOf(e) === 'bypass');
  const cli = viol.filter((e) => violationOf(e) === 'client' || violationOf(e) === 'client_bridge');

  let m = '---\ntitle: "Violaciones de layering (F-003 reverse, F-004 bypass, F-005 cliente Supabase)"\n---\nflowchart LR\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += '    V1["Rojo = F-003 reverse (datos/sync -> UI)"]\n';
  m += '    V2["Ambar = F-004 bypass (UI/utils -> repository)"]\n';
  m += '    V3["Azul = F-005 cliente Supabase (incluye lib/supabase)"]\n';
  m += '    V4["Solido = static | Punteado = type-only"]\n';
  m += '  end\n';

  const used = new Set();
  for (const e of viol) {
    used.add(e.source);
    used.add(e.resolved);
  }
  for (const p of [...used].sort()) m += `  ${idOf(p)}["${ascii(short(p))}"]\n`;

  const styles = [];
  let idx = 0;
  const emit = (list, tag, color) => {
    for (const e of list) {
      const t = isTypeOnly(e.kind);
      const arrow = t ? '-.->' : '-->';
      const kindLbl = t ? 'type-only' : 'static';
      m += `  ${idOf(e.source)} ${arrow}|"${tag} - ${kindLbl} - ${ascii(e.evidence.split('/').pop())}"| ${idOf(e.resolved)}\n`;
      styles.push(`linkStyle ${idx} stroke:${color},stroke-width:2px;`);
      idx++;
    }
  };
  emit(rev, 'F003 reverse', RED);
  emit(byp, 'F004 bypass', AMBER);
  emit(cli, 'F005 cliente', BLUE);

  m += '  style V1 stroke:#dc2626,stroke-width:2px\n  style V2 stroke:#d97706,stroke-width:2px\n  style V3 stroke:#2563eb,stroke-width:2px\n';
  m += styles.map((s) => '  ' + s).join('\n') + '\n';
  writeFileSync(join(OUT, 'violations.mmd'), m);
  console.log('violations.mmd: reverse=' + rev.length + ' bypass=' + byp.length + ' client=' + cli.length + ' total=' + viol.length);
}

// ══════════════ 3) view-reachability.mmd — un solo nodo LoginView + leyenda + F-017 (24/25 prod) ══════════════
{
  const views = nodes.nodes.filter((n) => n.layer === 'view').map((n) => n.path).sort();
  const viewSet = new Set(views);
  const incoming = edges.edges.filter(
    (e) => e.is_internal && e.resolved && viewSet.has(e.resolved) && !e.source.includes('__tests__') && !e.source.includes('.test.')
  );
  let m = '---\ntitle: "Alcanzabilidad de vistas (F-017): 25 vistas totales, 24 de 25 en produccion (1 DEV-only)"\n---\nflowchart LR\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += '    VR1["Solido = static | Punteado = dynamic (lazy)"]\n';
  m += '    VR2["SystemAuditView condicionada a import.meta.env.DEV (index.ts:181)"]\n';
  m += '  end\n';

  const nodeId = (p) => (viewSet.has(p) ? 'v_' : 'r_') + p.replace(/[^a-zA-Z0-9]/g, '_');
  const srcs = [...new Set(incoming.map((e) => e.source))].filter((s) => !viewSet.has(s)).sort();
  for (const s of srcs) m += `  ${nodeId(s)}["${ascii(short(s))} - ${ascii(layerOf.get(s))}"]\n`;
  for (const v of views) {
    const devTag = v.endsWith('SystemAuditView.vue') ? ' [DEV-only]' : '';
    m += `  ${nodeId(v)}["${ascii(short(v))}${devTag}"]\n`;
  }
  const styles = [];
  let idx = 0;
  for (const e of incoming) {
    const sid = nodeId(e.source);
    const vid = nodeId(e.resolved);
    const ev = ascii(e.evidence.split('/').pop());
    if (e.kind === 'dynamic') m += `  ${sid} -.->|"dynamic - ${ev}"| ${vid}\n`;
    else if (isTypeOnly(e.kind)) m += `  ${sid} -.->|"type-only - ${ev}"| ${vid}\n`;
    else m += `  ${sid} -->|"static - ${ev}"| ${vid}\n`;
    if (e.resolved.endsWith('SystemAuditView.vue')) styles.push(`linkStyle ${idx} stroke:${AMBER},stroke-width:2px;`);
    idx++;
  }
  m += styles.map((s) => '  ' + s).join('\n') + '\n';
  writeFileSync(join(OUT, 'view-reachability.mmd'), m);
  console.log('view-reachability.mmd: vistas=' + views.length + ' aristas=' + incoming.length);
}

// ══════════════ 4) persistence.mmd — tablas deduplicadas con conteo + leyenda ══════════════
{
  const tableKinds = new Set(['table_ref', 'table_const', 'adapter_binding']);
  const trefs = persist.references.filter((r) => tableKinds.has(r.kind) && !r.is_test);
  const missing = new Set(
    persist.discrepancies
      .filter((d) => d.type === 'table_missing_from_generated_types')
      .map((d) => (d.detail.match(/'([^']+)'/) || [])[1])
      .filter(Boolean)
  );
  const edgeAgg = new Map(); // "file|table" -> count
  for (const r of trefs) {
    const k = `${r.file}|${r.target}`;
    edgeAgg.set(k, (edgeAgg.get(k) || 0) + 1);
  }
  const mods = [...new Set(trefs.map((r) => r.file))].sort();
  const tables = [...new Set(trefs.map((r) => r.target))].sort();

  let m = '---\ntitle: "Persistencia frontend -> tablas Supabase (aristas deduplicadas con conteo)"\n---\nflowchart LR\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += '    P1["Rojo = tabla ausente en database.types.ts (F-006)"]\n';
  m += '    P2["Etiqueta = numero de referencias (.from / const / adapter)"]\n';
  m += '  end\n';
  m += '  subgraph FE["Frontend"]\n';
  for (const f of mods) m += `    f_${f.replace(/[^a-zA-Z0-9]/g, '_')}["${ascii(short(f))} - ${ascii(layerOf.get(f) || 'other')}"]\n`;
  m += '  end\n  subgraph BE["Tablas Supabase"]\n';
  for (const t of tables) {
    const cls = missing.has(t) ? ':::missing' : '';
    m += `    t_${t.replace(/[^a-zA-Z0-9]/g, '_')}[("${ascii(t)}")]${cls}\n`;
  }
  m += '  end\n';
  for (const [k, cnt] of [...edgeAgg.entries()].sort()) {
    const [f, t] = k.split('|');
    m += `  f_${f.replace(/[^a-zA-Z0-9]/g, '_')} -->|"x${cnt}"| t_${t.replace(/[^a-zA-Z0-9]/g, '_')}\n`;
  }
  m += '  classDef missing fill:#fee2e2,stroke:#dc2626,stroke-width:2px;\n';
  m += '  style P1 fill:#fee2e2,stroke:#dc2626,stroke-width:2px\n';
  writeFileSync(join(OUT, 'persistence.mmd'), m);
  console.log('persistence.mmd: tablas=' + tables.length + ' modulos=' + mods.length + ' aristas-dedup=' + edgeAgg.size + ' (de ' + trefs.length + ')');
}

// ══════════════ 5) persistence-rpcs.mmd — RPCs en diagrama aparte, deduplicadas con conteo ══════════════
{
  const rpcKinds = new Set(['rpc_ref', 'rpc_ref_dynamic', 'rpc_call_dynamic']);
  const rrefs = persist.references.filter((r) => rpcKinds.has(r.kind) && !r.is_test);
  const missingRpcs = new Set(
    persist.discrepancies
      .filter((d) => d.type === 'rpc_missing_from_generated_types')
      .map((d) => (d.detail.match(/'([^']+)'/) || [])[1])
      .filter(Boolean)
  );
  const edgeAgg = new Map();
  for (const r of rrefs) {
    const k = `${r.file}|${r.target}`;
    edgeAgg.set(k, (edgeAgg.get(k) || 0) + 1);
  }
  const mods = [...new Set(rrefs.map((r) => r.file))].sort();
  const rpcs = [...new Set(rrefs.map((r) => r.target))].sort();

  let m = '---\ntitle: "Invocaciones RPC desde produccion (deduplicadas con conteo, F-007 y F-011)"\n---\nflowchart LR\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += '    R1["Rojo = RPC ausente en database.types.ts (F-007)"]\n';
  m += '    R2["Ambar = dispatch dinamico (F-011)"]\n';
  m += '  end\n';
  m += '  subgraph FE["Frontend"]\n';
  for (const f of mods) m += `    f_${f.replace(/[^a-zA-Z0-9]/g, '_')}["${ascii(short(f))}"]\n`;
  m += '  end\n  subgraph RPCS["Funciones RPC"]\n';
  for (const r of rpcs) {
    const isDyn = r.includes('dinámico') || r.includes('dinamico') || r.includes('rpcName');
    const cls = isDyn ? ':::dyn' : missingRpcs.has(r) ? ':::missing' : '';
    m += `    r_${r.replace(/[^a-zA-Z0-9]/g, '_')}["${ascii(r)}"]${cls}\n`;
  }
  m += '  end\n';
  for (const [k, cnt] of [...edgeAgg.entries()].sort()) {
    const [f, r] = k.split('|');
    m += `  f_${f.replace(/[^a-zA-Z0-9]/g, '_')} -->|"x${cnt}"| r_${r.replace(/[^a-zA-Z0-9]/g, '_')}\n`;
  }
  m += '  classDef missing fill:#fee2e2,stroke:#dc2626,stroke-width:2px;\n';
  m += '  classDef dyn fill:#fef3c7,stroke:#d97706,stroke-width:2px;\n';
  m += '  style R1 fill:#fee2e2,stroke:#dc2626,stroke-width:2px\n  style R2 fill:#fef3c7,stroke:#d97706,stroke-width:2px\n';
  writeFileSync(join(OUT, 'persistence-rpcs.mmd'), m);
  console.log('persistence-rpcs.mmd: rpcs=' + rpcs.length + ' modulos=' + mods.length + ' aristas-dedup=' + edgeAgg.size);
}

// ══════════════ 6) write-paths.mmd — caminos de escritura por entidad (write-path-matrix.json) ══════════════
{
  let m = '---\ntitle: "Caminos de escritura por entidad (write-path-matrix v2)"\n---\nflowchart LR\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += '    W1["Verde = offline_sync (syncQueue CREATE_SALE)"]\n';
  m += '    W2["Azul = rpc_directa / crud_adapter / from_directo (write)"]\n';
  m += '    W3["Rojo = escritura_solo_local alcanzable (notifications)"]\n';
  m += '  end\n';
  m += '  RPC["rpc_directa (write)"]\n  ADP["crud_adapter (write)"]\n  FRM["from_directo (write)"]\n  OFF["syncQueue (offline_sync)"]\n  LOC["localStorage solo-local"]\n';
  const styles = [];
  let idx = 0;
  for (const ent of writePath.entities) {
    const eid = 'e_' + ent.entity.replace(/[^a-zA-Z0-9]/g, '_');
    m += `  ${eid}[("${ascii(ent.entity)}")]\n`;
    const rw = (ent.rpc_directa || []).filter((r) => r.operation === 'write').length;
    const aw = (ent.crud_adapter || []).filter((r) => r.operation === 'write').length;
    const fw = (ent.from_directo || []).filter((r) => r.operation === 'write').length;
    if (rw) { m += `  RPC -->|"x${rw}"| ${eid}\n`; styles.push(`linkStyle ${idx} stroke:${BLUE},stroke-width:2px;`); idx++; }
    if (aw) { m += `  ADP -->|"x${aw}"| ${eid}\n`; styles.push(`linkStyle ${idx} stroke:${BLUE},stroke-width:1.5px;`); idx++; }
    if (fw) { m += `  FRM -->|"x${fw}"| ${eid}\n`; styles.push(`linkStyle ${idx} stroke:${AMBER},stroke-width:2px;`); idx++; }
    if (ent.offline_sync) { m += `  OFF -->|"CREATE_SALE"| ${eid}\n`; styles.push(`linkStyle ${idx} stroke:${GREEN},stroke-width:2.5px;`); idx++; }
    if (ent.escritura_solo_local?.disponible) { m += `  LOC -->|"alcanzable"| ${eid}\n`; styles.push(`linkStyle ${idx} stroke:${RED},stroke-width:2.5px;`); idx++; }
  }
  m += '  style W1 stroke:#16a34a,stroke-width:2px\n  style W2 stroke:#2563eb,stroke-width:2px\n  style W3 stroke:#dc2626,stroke-width:2px\n';
  m += styles.map((s) => '  ' + s).join('\n') + '\n';
  writeFileSync(join(OUT, 'write-paths.mmd'), m);
  console.log('write-paths.mmd: entidades=' + writePath.entities.length + ' aristas=' + idx);
}

// ══════════════ 7) cycles.mmd — SCCs no triviales (18 nodos / 28 ciclos + 2 nodos / 1 ciclo) ══════════════
{
  let m = '---\ntitle: "Ciclos por Componente Fuertemente Conectado (2 SCCs no triviales, 29 ciclos)"\n---\nflowchart LR\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += '    C1["Rojo = arista inversa F-003 (sin 7 inversas: -18 ciclos)"]\n';
  m += '    C2["Azul = saliente auth.ts en SCC-18 (sin 11: -28 ciclos)"]\n';
  m += '    C3["Punteado = type-only | Solido = static"]\n';
  m += '  end\n';

  const styles = [];
  let idx = 0;
  for (const comp of cyclesData.components) {
    const compSet = new Set(comp.node_list);
    m += `  subgraph SCC_${comp.id}["SCC #${comp.id}: ${comp.nodes} nodos, ${comp.cycles.length} ciclos"]\n`;
    for (const n of comp.node_list) {
      const tag = n.endsWith('stores/auth.ts') ? ' [HUB]' : '';
      m += `    ${idOf(n)}["${ascii(short(n))}${tag}"]\n`;
    }
    m += '  end\n';
    const seen = new Set();
    for (const e of edges.edges) {
      if (e.kind === 'dynamic' || !e.is_internal || !e.resolved) continue;
      if (!compSet.has(e.source) || !compSet.has(e.resolved)) continue;
      const t = isTypeOnly(e.kind);
      const key = `${e.source}|${e.resolved}|${t ? 't' : 's'}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const arrow = t ? '-.->' : '-->';
      const v = violationOf(e);
      m += `  ${idOf(e.source)} ${arrow} ${idOf(e.resolved)}\n`;
      if (v === 'reverse') styles.push(`linkStyle ${idx} stroke:${RED},stroke-width:2.5px;`);
      else if (e.source === 'frontend/src/stores/auth.ts') styles.push(`linkStyle ${idx} stroke:${BLUE},stroke-width:2px;`);
      idx++;
    }
  }
  m += '  style C1 stroke:#dc2626,stroke-width:2px\n  style C2 stroke:#2563eb,stroke-width:2px\n';
  m += styles.map((s) => '  ' + s).join('\n') + '\n';
  writeFileSync(join(OUT, 'cycles.mmd'), m);
  console.log('cycles.mmd: sccs=' + cyclesData.components.length + ' aristas=' + idx);
}

// ══════════════ 8) L0-context.mmd — contexto del sistema (≤ 8 nodos) ══════════════
const l0Stats = {};
{
  const inv = backend.summary;
  const rlsOn = backend.tables.filter((t) => t.rls_enabled).length;
  const idbEdges = edges.edges.filter((e) => e.kind === 'indexeddb');
  const lsEdges = edges.edges.filter((e) => e.kind === 'local-storage');
  const rpcEdges = edges.edges.filter((e) => e.kind === 'supabase-rpc');
  const fromEdges = edges.edges.filter((e) => e.kind === 'supabase-from');
  const idbNames = [...new Set(idbEdges.map((e) => e.db_name).filter(Boolean))].sort();
  let m = '---\ntitle: "L0 - Contexto del sistema (generado desde backend-inventory.json + edges.json)"\n---\nflowchart LR\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += '    LG1["Solido = interaccion directa | Punteado = runtime (suscripciones / almacen local)"]\n';
  m += '    LG2["Conteos verificables contra backend-inventory.json y edges.json"]\n';
  m += '  end\n';
  m += '  op["Operador (Owner / Empleado)"]\n';
  m += '  spa["PWA/SPA Vue 3 - tienda-de-barrio (Android-first)"]\n';
  m += '  auth["Supabase Auth (GoTrue) - sesion + PIN"]\n';
  m += `  db[("Supabase Postgres - ${inv.tables} tablas, RLS ON en ${rlsOn}/${inv.tables}")]\n`;
  m += `  rpc["Supabase RPC - ${inv.functions_public} funciones publicas, ${inv.frontend_rpcs_invoked} invocadas desde frontend"]\n`;
  m += '  rt["Supabase Realtime - postgres_changes (inventory/devices/presence)"]\n';
  m += `  idb[("IndexedDB - ${idbNames.length} stores: ${idbNames.join(' + ')}")]\n`;
  m += `  ls[("localStorage - ${lsEdges.length} aristas de acceso runtime")]\n`;
  m += '  op --> spa\n';
  m += '  spa --> auth\n';
  m += `  spa -->|"${rpcEdges.length} aristas supabase-rpc"| rpc\n`;
  m += `  spa -->|"${fromEdges.length} aristas supabase-from (.from directo)"| db\n`;
  m += `  rpc -->|"${inv.rpc_to_table_edges} aristas rpc-a-tabla"| db\n`;
  m += '  spa -.->|"suscripciones"| rt\n';
  m += '  spa -.->|"cache offline + sync queue"| idb\n';
  m += '  spa -.->|"sesion/config/fallback"| ls\n';
  writeFileSync(join(OUT, 'L0-context.mmd'), m);
  Object.assign(l0Stats, { nodos: 8, aristas: 8, rpcs_invocadas: inv.frontend_rpcs_invoked, tablas: inv.tables, rls_on: rlsOn, rpc_tabla: inv.rpc_to_table_edges });
  console.log('L0-context.mmd: nodos=8 aristas=8');
}

// ══════════════ 9) L1-layers.mmd — capas agregadas (≤ 15 nodos, conteos exactos) ══════════════
// Base: aristas internas resueltas de edges.json (static + type-only + dynamic).
// Una flecha agregada por par de grupos con el conteo exacto; la suma total debe
// coincidir con edges.summary.internal (aserción).
const L1_GROUPS = {
  UI: ['view', 'domain_component', 'shared_component', 'root_component', 'router'],
  ESTADO: ['store', 'composable'],
  DATOS: ['repository', 'serializer', 'data_source', 'data_client', 'sync_queue', 'data_interface'],
  SERVICIOS: ['service', 'worker'],
  INFRA: ['utility', 'library', 'type_definition', 'global_styles', 'initialization', 'entry_point'],
  TEST: ['test'],
  MIGRACIONES: ['supabase_migration'],
};
const l1Stats = {};
{
  const groupOfLayer = new Map();
  for (const [g, layers] of Object.entries(L1_GROUPS)) {
    for (const l of layers) {
      if (groupOfLayer.has(l)) throw new Error(`capa duplicada en grupos L1: ${l}`);
      groupOfLayer.set(l, g);
    }
  }
  const uncovered = Object.keys(nodes.layers).filter((l) => !groupOfLayer.has(l));
  if (uncovered.length) throw new Error(`capas sin grupo L1: ${uncovered.join(', ')}`);
  const agg = new Map();
  let total = 0;
  for (const e of edges.edges) {
    if (!e.is_internal || !e.resolved) continue;
    const gA = groupOfLayer.get(layerOf.get(e.source));
    const gB = groupOfLayer.get(layerOf.get(e.resolved));
    if (!gA || !gB) continue;
    const k = `${gA}>${gB}`;
    agg.set(k, (agg.get(k) || 0) + 1);
    total++;
  }
  if (total !== edges.summary.internal) {
    throw new Error(`L1: suma de conteos ${total} != edges.summary.internal ${edges.summary.internal}`);
  }
  const groupLabels = {
    UI: 'UI (vistas, componentes, router)',
    ESTADO: 'Estado (stores, composables)',
    DATOS: 'Datos (repos, serializers, sync, cliente)',
    SERVICIOS: 'Servicios (services, workers)',
    INFRA: 'Infra (utils, libs, types, init)',
    TEST: 'Tests',
    MIGRACIONES: 'Migraciones Supabase',
  };
  let m = '---\ntitle: "L1 - Capas agregadas del frontend (una flecha por par de capas, conteo exacto desde edges.json)"\n---\nflowchart LR\n';
  m += '  subgraph Leyenda["Leyenda"]\n';
  m += `    LB1["Base: aristas internas resueltas de edges.json (static + type-only + dynamic), total ${total}"]\n`;
  m += '    LB2["Etiqueta = conteo exacto de aristas entre grupos de capas"]\n';
  m += '  end\n';
  for (const [g, label] of Object.entries(groupLabels)) m += `  ${g}["${ascii(label)}"]\n`;
  for (const [k, cnt] of [...agg.entries()].sort()) {
    const [gA, gB] = k.split('>');
    m += `  ${gA} -->|"${cnt}"| ${gB}\n`;
  }
  writeFileSync(join(OUT, 'L1-layers.mmd'), m);
  Object.assign(l1Stats, { grupos: Object.keys(L1_GROUPS).length, pares: agg.size, total });
  console.log(`L1-layers.mmd: grupos=${Object.keys(L1_GROUPS).length} pares=${agg.size} total-aristas=${total}`);
}

// ══════════════ 10) L2-<dominio>.mmd — un diagrama por dominio funcional (≤ 25 nodos) ══════════════
// Regla Muro M8: excluir tests; si un dominio supera 25 nodos, el script falla
// (ningún dominio funcional actual lo supera; la partición en partes sería el
// siguiente paso determinista y requiere decisión de trazabilidad de aristas).
const L2_DOMAINS = ['auth', 'pos', 'caja', 'inventario', 'clientes', 'proveedores', 'reportes', 'empleados', 'offline', 'auditoria', 'legal', 'notificaciones'];
const l2Stats = {};
{
  for (const dom of L2_DOMAINS) {
    const files = nodes.nodes.filter((n) => n.domain === dom && n.layer !== 'test').map((n) => n.path).sort();
    if (files.length > 25) {
      throw new Error(`dominio ${dom}: ${files.length} nodos > 25 — aplicar regla Muro M8 (partes deterministas) antes de regenerar`);
    }
    const domSet = new Set(files);
    let m = '---\ntitle: "L2 - Dominio ' + ascii(dom) + ` (${files.length} archivos, aristas intra-dominio de import)"\n---\nflowchart LR\n`;
    m += '  subgraph Leyenda["Leyenda"]\n';
    m += '    L2A["Solido = import estatico | Punteado = type-only/dynamic"]\n';
    m += '    L2B["Rojo = violacion de capa (F-003/F-004/F-005)"]\n';
    m += '    L2C["Solo aristas entre archivos del dominio (tests excluidos, Muro M8)"]\n';
    m += '  end\n';
    for (const p of files) m += `  ${idOf(p)}["${ascii(short(p))} - ${ascii(layerOf.get(p))}"]\n`;
    const intra = edges.edges.filter((e) => e.is_internal && e.resolved && domSet.has(e.source) && domSet.has(e.resolved));
    const styles = [];
    let idx = 0;
    for (const e of intra) {
      const arrow = e.kind === 'static' ? '-->' : '-.->';
      m += `  ${idOf(e.source)} ${arrow}|"${ascii(e.kind)} ${ascii(e.evidence.split('/').pop())}"| ${idOf(e.resolved)}\n`;
      if (violationOf(e)) styles.push(`linkStyle ${idx} stroke:${RED},stroke-width:2.5px;`);
      idx++;
    }
    if (styles.length) m += styles.map((s) => '  ' + s).join('\n') + '\n';
    writeFileSync(join(OUT, `L2-${dom}.mmd`), m);
    l2Stats[dom] = { nodos: files.length, aristas: idx };
    console.log(`L2-${dom}.mmd: nodos=${files.length} aristas-intra=${idx}`);
  }
}

// ══════════════ 11) L3-<flujo>.mmd — frontend -> RPC -> tabla -> estado RLS ══════════════
// Selección determinista de RPCs: union de rpc_directa (operation=write, rpc no
// nulo) de las entidades del flujo en write-path-matrix.json. Aristas FE->RPC
// desde edges.json (kind=supabase-rpc); RPC->tabla desde backend-inventory.json
// (rpc_to_table); estado RLS desde backend-inventory.json (tables).
const L3_FLOWS = {
  dinero: ['sales', 'cash_sessions', 'cash_movements'],
  stock: ['products', 'inventory_batches', 'inventory_movements'],
  permisos: ['employees', 'admin_profiles', 'daily_passes'],
};
const l3Stats = {};
{
  const tableInfo = new Map(backend.tables.map((t) => [t.name, t]));
  for (const [flow, entNames] of Object.entries(L3_FLOWS)) {
    const rpcSet = new Set();
    for (const entName of entNames) {
      const ent = writePath.entities.find((e) => e.entity === entName);
      if (!ent) throw new Error(`L3 ${flow}: entidad ${entName} ausente en write-path-matrix.json`);
      for (const r of ent.rpc_directa || []) if (r.operation === 'write' && r.rpc) rpcSet.add(r.rpc);
    }
    const rpcs = [...rpcSet].sort();
    const feEdges = edges.edges.filter((e) => e.kind === 'supabase-rpc' && rpcSet.has(e.to) && !e.is_test);
    const feFiles = [...new Set(feEdges.map((e) => e.source))].sort();
    const rpcTableEdges = backend.rpc_to_table.filter((r) => rpcSet.has(r.rpc));
    const tables = [...new Set(rpcTableEdges.map((r) => r.table))].sort();
    for (const rpc of rpcs) {
      if (!feEdges.some((e) => e.to === rpc)) throw new Error(`L3 ${flow}: RPC ${rpc} sin arista supabase-rpc en edges.json`);
    }
    for (const t of tables) {
      if (!tableInfo.has(t)) throw new Error(`L3 ${flow}: tabla ${t} ausente en backend-inventory.json`);
    }
    let m = '---\ntitle: "L3 - Flujo ' + ascii(flow) + ' (frontend -> RPC -> tabla -> RLS; entidades: ' + entNames.join(', ') + ')"\n---\nflowchart LR\n';
    m += '  subgraph Leyenda["Leyenda"]\n';
    m += '    L3A["Punteado FE-RPC = llamada runtime supabase.rpc()"]\n';
    m += '    L3B["Solido RPC-tabla = escritura | Punteado = solo lectura"]\n';
    m += '    L3C["Etiqueta de tabla = estado RLS (ON/OFF + n politicas, backend-inventory.json)"]\n';
    m += '  end\n';
    m += '  subgraph FE["Frontend"]\n';
    for (const f of feFiles) m += `    ${idOf(f)}["${ascii(short(f))} - ${ascii(layerOf.get(f) || 'other')}"]\n`;
    m += '  end\n  subgraph RPCS["RPC"]\n';
    for (const r of rpcs) m += `    r_${r.replace(/[^a-zA-Z0-9]/g, '_')}["${ascii(r)}"]\n`;
    m += '  end\n  subgraph TABLAS["Tablas + RLS"]\n';
    for (const t of tables) {
      const info = tableInfo.get(t);
      const rls = info.rls_enabled ? 'RLS ON' : 'RLS OFF';
      m += `    t_${t.replace(/[^a-zA-Z0-9]/g, '_')}[("${ascii(t)} - ${rls}, ${info.policy_count} politicas")]\n`;
    }
    m += '  end\n';
    for (const e of feEdges) {
      m += `  ${idOf(e.source)} -.->|"${ascii(e.evidence.split('/').pop())}"| r_${e.to.replace(/[^a-zA-Z0-9]/g, '_')}\n`;
    }
    const byPair = new Map();
    for (const r of rpcTableEdges) {
      const k = `${r.rpc}|${r.table}`;
      if (!byPair.has(k)) byPair.set(k, new Set());
      byPair.get(k).add(r.operation);
    }
    for (const [k, ops] of [...byPair.entries()].sort()) {
      const [rpc, table] = k.split('|');
      const opList = [...ops].sort();
      const arrow = ops.has('write') ? '-->' : '-.->';
      m += `  r_${rpc.replace(/[^a-zA-Z0-9]/g, '_')} ${arrow}|"${opList.join('+')}"| t_${table.replace(/[^a-zA-Z0-9]/g, '_')}\n`;
    }
    writeFileSync(join(OUT, `L3-${flow}.mmd`), m);
    l3Stats[flow] = { rpcs: rpcs.length, fe: feFiles.length, tablas: tables.length, aristas_fe_rpc: feEdges.length, rpc_tabla: byPair.size };
    console.log(`L3-${flow}.mmd: rpcs=${rpcs.length} fe=${feFiles.length} tablas=${tables.length} aristas-fe-rpc=${feEdges.length} rpc-tabla=${byPair.size}`);
  }
}

// ══════════════ 12) diagrams.md — índice generado (sin diagramas a mano) ══════════════
{
  // Recounts independientes para el índice (misma base que los bloques 1-7).
  const tableKinds = new Set(['table_ref', 'table_const', 'adapter_binding']);
  const rpcKinds = new Set(['rpc_ref', 'rpc_ref_dynamic', 'rpc_call_dynamic']);
  const trefs = persist.references.filter((r) => tableKinds.has(r.kind) && !r.is_test);
  const rrefs = persist.references.filter((r) => rpcKinds.has(r.kind) && !r.is_test);
  const dedupTables = new Set(trefs.map((r) => `${r.file}|${r.target}`));
  const dedupRpcs = new Set(rrefs.map((r) => `${r.file}|${r.target}`));
  const views = nodes.nodes.filter((n) => n.layer === 'view');
  const viewSet = new Set(views.map((n) => n.path));
  const incomingViews = edges.edges.filter(
    (e) => e.is_internal && e.resolved && viewSet.has(e.resolved) && !e.source.includes('__tests__') && !e.source.includes('.test.'),
  );
  const violCount = edges.edges.filter((e) => violationOf(e)).length;
  const layerPairs = new Set();
  for (const e of edges.edges) {
    if (e.kind === 'dynamic' || !e.is_internal || !e.resolved) continue;
    const sl = layerOf.get(e.source);
    const tl = layerOf.get(e.resolved);
    if (!sl || !tl || sl === 'test' || tl === 'test') continue;
    layerPairs.add(`${sl}>${tl}>${isTypeOnly(e.kind) ? 'type-only' : 'static'}`);
  }

  const lines = [];
  lines.push('# Índice de diagramas — Tienda Barrio Pro');
  lines.push('');
  lines.push('> GENERADO por `docs/architecture/scripts/gen-diagrams.mjs` — no editar a mano.');
  lines.push(`> Generated: ${GENERATED_AT} · Fuentes: \`edges.json\`, \`nodes.json\`, \`backend-inventory.json\`, \`persistence-matrix.json\`, \`write-path-matrix.json\`, \`cycles-by-component.json\`.`);
  lines.push('> Regeneración: `node docs/architecture/scripts/gen-diagrams.mjs` y luego `mmdc -i docs/architecture/diagrams/<nombre>.mmd -o docs/architecture/diagrams/<nombre>.svg -b transparent` por cada `.mmd`.');
  lines.push('');
  lines.push('## Leyenda obligatoria (todos los diagramas)');
  lines.push('');
  lines.push('- Sólido (`-->`) = import estático / escritura / interacción directa confirmada.');
  lines.push('- Punteado (`-.->`) = llamada runtime / RPC / type-only / dynamic / suscripción (según la leyenda interna de cada diagrama).');
  lines.push('- Rojo (`stroke:#dc2626`) = violación de capas (F-003 reverse / F-004 bypass / F-005 cliente Supabase).');
  lines.push('- Etiquetas siempre entrecomilladas (Muro M8: los paréntesis sin comillas rompen `mmdc`).');
  lines.push('');
  lines.push('## Transversales (7 pares .mmd/.svg)');
  lines.push('');
  lines.push('| Diagrama | Fuente de datos | Contenido verificado |');
  lines.push('|---|---|---|');
  lines.push(`| \`diagrams/layers\` | edges.json + nodes.json | ${layerPairs.size} flechas agregadas por par de capas y tipo (static/type-only), F-003/F-004/F-005 marcadas |`);
  lines.push(`| \`diagrams/violations\` | edges.json + nodes.json | ${violCount} aristas de violación (F-003 rojo, F-004 ámbar, F-005 azul) |`);
  lines.push(`| \`diagrams/view-reachability\` | edges.json | ${views.length} vistas, ${incomingViews.length} aristas entrantes desde no-tests (F-017) |`);
  lines.push(`| \`diagrams/persistence\` | persistence-matrix.json | ${new Set(trefs.map((r) => r.target)).size} tablas, ${dedupTables.size} aristas deduplicadas con conteo (F-006) |`);
  lines.push(`| \`diagrams/persistence-rpcs\` | persistence-matrix.json | ${new Set(rrefs.map((r) => r.target)).size} RPCs, ${dedupRpcs.size} aristas deduplicadas (F-007/F-011) |`);
  lines.push(`| \`diagrams/write-paths\` | write-path-matrix.json | ${writePath.entities.length} entidades × caminos de escritura + CREATE_SALE + solo-local |`);
  lines.push(`| \`diagrams/cycles\` | cycles-by-component.json | ${cyclesData.components.length} SCCs no triviales, ${cyclesData.summary.cycles_enumerated} ciclos elementales |`);
  lines.push('');
  lines.push('## Niveles L0–L3 (generados en Fase 5)');
  lines.push('');
  lines.push('### L0 — Contexto del sistema (`diagrams/L0-context.mmd`)');
  lines.push('');
  lines.push(`8 nodos (límite ≤ 8): Operador, PWA/SPA, Supabase Auth, Supabase Postgres, Supabase RPC, Supabase Realtime, IndexedDB, localStorage.`);
  lines.push(`Conteos embebidos: ${l0Stats.tablas} tablas (RLS ON ${l0Stats.rls_on}/${l0Stats.tablas}), ${backend.summary.functions_public} funciones RPC (${l0Stats.rpcs_invocadas} invocadas desde frontend), ${l0Stats.rpc_tabla} aristas rpc-a-tabla, ${backend.summary.rpc_to_rpc_edges} aristas rpc-a-rpc (no representadas en L0 por legibilidad).`);
  lines.push('');
  lines.push('### L1 — Capas agregadas (`diagrams/L1-layers.mmd`)');
  lines.push('');
  lines.push(`${l1Stats.grupos} grupos de capas (límite ≤ 15 nodos), ${l1Stats.pares} flechas agregadas — una por par de grupos con conteo exacto desde edges.json.`);
  lines.push(`Invariantes: suma de conteos = ${l1Stats.total} = \`edges.summary.internal\`; toda capa de nodes.json pertenece a exactamente un grupo (aserción del script).`);
  lines.push('');
  lines.push('### L2 — Dominios funcionales (12 diagramas)');
  lines.push('');
  lines.push('| Dominio | Archivo | Archivos (nodos, ≤ 25) | Aristas intra-dominio |');
  lines.push('|---|---|---|---|');
  for (const dom of L2_DOMAINS) {
    lines.push(`| ${dom} | \`diagrams/L2-${dom}.mmd\` | ${l2Stats[dom].nodos} | ${l2Stats[dom].aristas} |`);
  }
  lines.push('');
  lines.push('Base de aristas L2: imports internos (static/type-only/dynamic) con ambos extremos dentro del dominio; tests excluidos (Muro M8); violaciones de capa pintadas en rojo.');
  lines.push('');
  lines.push('Excluidos de L2 (documentado, no omisión):');
  const infraCount = nodes.nodes.filter((n) => n.domain === 'infraestructura').length;
  const migCount = nodes.nodes.filter((n) => n.domain === 'backend_migration').length;
  lines.push(`- \`infraestructura\` (${infraCount} nodos): código compartido transversal (lib/, utils/, types/, cliente Supabase) — no es dominio funcional; su estructura se representa en L1 y \`diagrams/layers\`.`);
  lines.push(`- \`backend_migration\` (${migCount} nodos): migraciones SQL — no son código de runtime; su efecto se verifica vía \`backend-inventory.json\` y el bucket de huérfanos de \`findings.json\`.`);
  lines.push('');
  lines.push('### L3 — Flujos críticos (3 diagramas)');
  lines.push('');
  lines.push('| Flujo | Entidades (write-path-matrix) | RPCs write | Archivos frontend | Tablas | Aristas FE→RPC | Aristas RPC→tabla |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const [flow, entNames] of Object.entries(L3_FLOWS)) {
    const s = l3Stats[flow];
    lines.push(`| ${flow} | ${entNames.join(', ')} | ${s.rpcs} | ${s.fe} | ${s.tablas} | ${s.aristas_fe_rpc} | ${s.rpc_tabla} |`);
  }
  lines.push('');
  lines.push('Selección determinista de RPCs: unión de `rpc_directa` (operación write, rpc no nulo) de las entidades del flujo. Aristas FE→RPC desde `edges.json` (`supabase-rpc`); RPC→tabla desde `backend-inventory.json` (`rpc_to_table`); estado RLS por tabla desde `backend-inventory.json` (`tables[].rls_enabled` / `policy_count`).');
  lines.push('');
  lines.push('## Trazabilidad');
  lines.push('');
  lines.push('Cada arista de estos diagramas es trazable contra las fuentes JSON citadas (chequeos automáticos en `verify-architecture-map.mjs`, sección de diagramas: existencia de cada arista individual y coincidencia de conteos agregados).');
  lines.push('');
  const md = lines.join('\n');
  writeFileSync(join(ROOT, 'docs/architecture/diagrams.md'), md);
  console.log(`diagrams.md escrito (${Buffer.byteLength(md)} bytes)`);
}

console.log('\nOK - 24 .mmd escritos en docs/architecture/diagrams/ (7 transversales + L0 + L1 + 12 L2 + 3 L3)');
