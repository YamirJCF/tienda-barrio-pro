// Genera 7 diagramas .mmd desde edges.json, nodes.json, persistence-matrix.json,
// write-path-matrix.json y cycles-by-component.json con violaciones marcadas.
// Violaciones:
//   reverse (F-003, rojo):   (repository|sync_queue) -> (store|composable), no dinamicas.
//   bypass  (F-004, ambar):  (UI|utility) -> repository, no dinamicas.
//   client  (F-005, azul):   capas no-repositorio (incluidas vistas/router/stores via lib/supabase) -> data_client | library.
// Salida ASCII-only; type-only en arista punteada aparte; leyenda interna en cada diagrama.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const edges = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/edges.json'), 'utf8'));
const nodes = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/nodes.json'), 'utf8'));
const persist = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/persistence-matrix.json'), 'utf8'));
const writePath = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/write-path-matrix.json'), 'utf8'));
const cyclesData = JSON.parse(readFileSync(join(ROOT, 'docs/architecture/cycles-by-component.json'), 'utf8'));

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

console.log('\nOK - 7 .mmd escritos en docs/architecture/diagrams/');
