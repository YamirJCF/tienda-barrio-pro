#!/usr/bin/env node
/**
 * gen-persistence-md.mjs — Fase 5 (Brecha #5): genera docs/architecture/persistence-matrix.md.
 *
 * Fuentes (solo lectura):
 *  - docs/architecture/write-path-matrix.json (schema v2): caminos de escritura por entidad,
 *    declaración offline de caja, ventas offline y productores de syncQueue.
 *  - docs/architecture/persistence-matrix.json: referencias estáticas (.from / TABLE_NAME /
 *    adapter / rpc) por archivo, para la columna Repositorio/acceso.
 *  - docs/architecture/nodes.json: sanity-check de que todo archivo citado existe.
 *
 * Salida: tabla Markdown por entidad + secciones verificadas:
 *  (a) ventas offline  (b) caja offline  (c) productores de syncQueue vs tipos huérfanos
 *  (d) rutas solo-local (notifications).
 *
 * Reconciliación (gate): aserciones sobre write-path-matrix.json; si alguna falla,
 * exit 1 sin escribir el artefacto (nunca un .md con números incoherentes).
 *
 * Determinista: GENERATED_AT = timestamp del commit HEAD; sin Date.now().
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

const writePath = readJson('docs/architecture/write-path-matrix.json');
const persist = readJson('docs/architecture/persistence-matrix.json');
const nodes = readJson('docs/architecture/nodes.json');

// ─── Helpers ───
const TABLE_KINDS = new Set(['table_ref', 'table_const', 'adapter_binding']);
const nodePaths = new Set(nodes.nodes.map((n) => n.path));
const short = (p) => p.replace(/^frontend\/src\//, '');
const esc = (s) => String(s).replace(/\|/g, '\\|');
const countOps = (list, op) => (list || []).filter((x) => x.operation === op).length;

// Archivos de producción con referencias estáticas a la entidad (persistence-matrix.json)
// Las entidades compuestas ("a / b / c") unionan las referencias de cada tabla parte.
const filesByTable = new Map();
for (const r of persist.references) {
  if (!TABLE_KINDS.has(r.kind) || r.is_test) continue;
  if (!nodePaths.has(r.file)) {
    throw new Error(`referencia a archivo inexistente en nodes.json: ${r.file} (tabla ${r.target})`);
  }
  if (!filesByTable.has(r.target)) filesByTable.set(r.target, new Set());
  filesByTable.get(r.target).add(r.file);
}
const filesForEntity = (entityName) => {
  const parts = entityName.split(' / ').map((s) => s.trim());
  const out = new Set();
  for (const p of parts) for (const f of filesByTable.get(p) || []) out.add(f);
  return [...out].sort();
};

// Celdas deterministas por entidad
function directCell(ent) {
  const parts = [];
  const fw = countOps(ent.from_directo, 'write');
  const fr = countOps(ent.from_directo, 'read');
  const aw = countOps(ent.crud_adapter, 'write');
  const ar = countOps(ent.crud_adapter, 'read');
  if (fw || fr) parts.push(`.from: W${fw}/R${fr}`);
  if (aw || ar) parts.push(`adapter: W${aw}/R${ar}`);
  return parts.length ? parts.join(' · ') : '—';
}

function repoCell(ent) {
  const files = filesForEntity(ent.entity);
  if (!files.length) return '— (sin acceso directo desde frontend)';
  return files.map((f) => short(f)).join('<br>');
}

function rpcCell(ent) {
  const rpcs = [...new Set((ent.rpc_directa || []).filter((r) => r.operation === 'write' && r.rpc).map((r) => r.rpc))].sort();
  if (!rpcs.length) return '—';
  return `${rpcs.join(', ')} (${rpcs.length})`;
}

function idbCell(ent) {
  const mech = [ent.lectura_offline?.mecanismo, ent.cache_write_through?.mecanismo, ent.escritura_solo_local?.mecanismo]
    .filter(Boolean)
    .join(' ');
  if (/IndexedDB/i.test(mech)) return 'sí';
  if (/no se usa/i.test(ent.lectura_offline?.nota || '')) return 'no (store existe, sin uso)';
  return '—';
}

function lsCell(ent) {
  const mech = [ent.lectura_offline?.mecanismo, ent.cache_write_through?.mecanismo, ent.escritura_solo_local?.mecanismo]
    .filter(Boolean)
    .join(' ');
  if (ent.escritura_solo_local?.disponible) return /localStorage/i.test(mech) ? 'sí (solo-local alcanzable)' : 'solo-local alcanzable';
  return /localStorage/i.test(mech) ? 'sí' : '—';
}

function syncCell(ent) {
  if (!ent.offline_sync) return '—';
  const producer = short(String(ent.offline_sync.producer || '').split(' (')[0]);
  return `${ent.offline_sync.operation} ← ${producer}`;
}

function offlineCell(ent) {
  const L = ent.lectura_offline?.disponible ? `L:${ent.lectura_offline.alcance || 'sí'}` : 'L:no';
  const E = ent.offline_sync
    ? `E:syncQueue(${ent.offline_sync.operation})`
    : ent.escritura_solo_local?.disponible
      ? 'E:solo-local'
      : 'E:no';
  return `${L} · ${E}`;
}

function evidenceCell(ent) {
  const isFe = (ev) => String(ev || '').startsWith('frontend/');
  const w = (list) => (list || []).find((r) => r.operation === 'write' && isFe(r.evidence));
  const first =
    w(ent.rpc_directa) ??
    w(ent.crud_adapter) ??
    w(ent.from_directo) ??
    (ent.rpc_directa || [])[0] ??
    (ent.from_directo || [])[0] ??
    null;
  if (first?.evidence) return short(String(first.evidence).split(' (')[0]);
  if (ent.offline_sync?.producer) return short(String(ent.offline_sync.producer).split(' (')[0]);
  return '—';
}

// ─── Entidades ordenadas ───
const entities = [...writePath.entities].sort((a, b) => a.entity.localeCompare(b.entity));

// ─── Aserciones de reconciliación ───
const failures = [];
let assertionCount = 0;
function expect(name, actual, expected) {
  assertionCount++;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures.push(`${name}: calculado=${JSON.stringify(actual)} esperado=${JSON.stringify(expected)}`);
}

expect('entidades en la tabla', entities.length, writePath.entities.length);
expect('schema write-path-matrix', writePath.schema_version, 2);
expect('ventas offline verificadas', writePath.offline_sales?.venta_offline?.verificado, true);
expect('declaración caja: 3 confirmaciones independientes', writePath.offline_declaration?.confirmations?.length, 3);
expect(
  'declaración caja: cada confirmación con evidencia',
  writePath.offline_declaration.confirmations.every((c) => typeof c.evidence === 'string' && c.evidence.length > 0),
  true,
);
expect('syncQueue: 1 productor en producción', writePath.sync_queue?.producers_in_production?.length, 1);
expect('syncQueue: productor = CREATE_SALE', writePath.sync_queue?.producers_in_production?.[0]?.operation, 'CREATE_SALE');
expect('syncQueue: 2 tipos huérfanos', writePath.sync_queue?.producers_absent?.length, 2);
expect(
  'syncQueue: huérfanos = CREATE_CLIENT y CREATE_MOVEMENT',
  writePath.sync_queue.producers_absent.map((s) => s.split(':')[0]).sort(),
  ['CREATE_CLIENT', 'CREATE_MOVEMENT'],
);
const soloLocal = entities.filter((e) => e.escritura_solo_local?.disponible === true).map((e) => e.entity);
expect('rutas solo-local alcanzables', soloLocal, ['notifications']);
expect(
  'ruta solo-local citada en offline_sales coincide',
  writePath.offline_sales?.ruta_alcanzable_solo_local?.respuesta?.includes('notifications'),
  true,
);
expect('única entidad con offline_sync', entities.filter((e) => e.offline_sync).map((e) => e.entity), ['sales']);
expect(
  'toda entidad sin caminos de escritura tiene evidencia "—"',
  entities
    .filter((e) => !(e.rpc_directa || []).length && !(e.crud_adapter || []).length && !(e.from_directo || []).length && !e.offline_sync)
    .every((e) => evidenceCell(e) === '—'),
  true,
);

if (failures.length) {
  console.error(`RECONCILIACIÓN FALLIDA (${failures.length}/${assertionCount}):`);
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}

// ─── Render Markdown ───
const lines = [];
lines.push('# Matriz de persistencia — Tienda Barrio Pro');
lines.push('');
lines.push(`> GENERADO por \`docs/architecture/scripts/gen-persistence-md.mjs\` — no editar a mano.`);
lines.push(`> Generated: ${GENERATED_AT} · Fuentes: \`write-path-matrix.json\` (schema v2) + \`persistence-matrix.json\` + \`nodes.json\`.`);
lines.push('> Regeneración: `node docs/architecture/scripts/gen-persistence-md.mjs` (aserciones de reconciliación integradas: si un dato no cuadra, el script no escribe).');
lines.push('');
lines.push('## 1. Tabla por entidad');
lines.push('');
lines.push('Leyenda de columnas:');
lines.push('- **Supabase directo (write/read)**: `.from()` directo y adapter CRUD curados en `write-path-matrix.json` (W=write, R=read).');
lines.push('- **Repositorio**: archivos de producción con referencias estáticas a la entidad (`persistence-matrix.json`: `.from` / `TABLE_NAME` / adapter); incluye acceso directo desde stores cuando existe (F-005).');
lines.push('- **RPC atómico**: RPCs de escritura invocadas desde frontend (`rpc_directa`, operación write).');
lines.push('- **IndexedDB / localStorage**: derivados de los mecanismos `lectura_offline` / `cache_write_through` / `escritura_solo_local` de la matriz.');
lines.push('- **syncQueue**: operación encolada y productor real en producción.');
lines.push('- **Offline (L/E)**: L = lectura offline (`alcance`), E = escritura offline (`syncQueue(OP)` | `solo-local` | `no`).');
lines.push('');
lines.push('| Entidad | Supabase directo (write/read) | Repositorio | RPC atómico | IndexedDB | syncQueue | localStorage | Offline (L/E) | Evidencia |');
lines.push('|---|---|---|---|---|---|---|---|---|');
for (const ent of entities) {
  lines.push(
    `| ${esc(ent.entity)} | ${esc(directCell(ent))} | ${esc(repoCell(ent))} | ${esc(rpcCell(ent))} | ${esc(idbCell(ent))} | ${esc(syncCell(ent))} | ${esc(lsCell(ent))} | ${esc(offlineCell(ent))} | ${esc(evidenceCell(ent))} |`,
  );
}
lines.push('');
lines.push(`Total: ${entities.length} entidades (misma lista que \`write-path-matrix.json\`).`);
lines.push('');
lines.push('## 2. Rutas verificadas');
lines.push('');

// (a) Ventas offline
const os = writePath.offline_sales;
lines.push('### 2.a Ventas offline');
lines.push('');
lines.push(`**Pregunta:** ${os.pregunta}`);
lines.push('');
lines.push(`**Respuesta verificada:** ${os.respuesta}`);
lines.push('');
lines.push(`- **Mecanismo:** ${os.venta_offline.mecanismo}`);
lines.push(`- **Límites:** ${os.venta_offline.limites}`);
lines.push('- **Evidencia:**');
for (const ev of os.venta_offline.evidencia) lines.push(`  - \`${ev}\``);
lines.push('');
lines.push(`- **Catálogo offline:** ${os.catalogo_offline.fuente}. Frescura: ${os.catalogo_offline.frescura}`);
for (const ev of os.catalogo_offline.evidencia) lines.push(`  - \`${ev}\``);
lines.push(`- **Clientes offline:** ${os.clientes_offline.fuente}. Límite: ${os.clientes_offline.limites}`);
for (const ev of os.clientes_offline.evidencia) lines.push(`  - \`${ev}\``);
lines.push('- **Bloqueados offline:**');
for (const b of os.bloqueados_offline) lines.push(`  - ${b}`);
lines.push('');
lines.push(`**Cierre forzado de turno:** ${os.cierre_forzado_turno.respuesta} Mecanismo: ${os.cierre_forzado_turno.mecanismo}`);
for (const ev of os.cierre_forzado_turno.evidencia) lines.push(`  - \`${ev}\``);
lines.push('');
lines.push(`**Límite de 50 ítems:** ${os.limite_50_items.respuesta} Mecanismo: ${os.limite_50_items.mecanismo}`);
for (const ev of os.limite_50_items.evidencia) lines.push(`  - \`${ev}\``);
lines.push('');

// (b) Caja offline
const od = writePath.offline_declaration;
lines.push('### 2.b Caja offline (cash_sessions / cash_movements)');
lines.push('');
lines.push(`**Declaración (${od.subject}):** ${od.statement}`);
lines.push('');
od.confirmations.forEach((c, i) => {
  lines.push(`${i + 1}. **${c.point}** — evidencia: \`${c.evidence}\``);
});
lines.push('');

// (c) syncQueue
const sq = writePath.sync_queue;
lines.push('### 2.c Productores reales de syncQueue vs tipos huérfanos');
lines.push('');
lines.push(`- **Unión aceptada (TransactionType):** \`${sq.accepted_operations_union.value.join(', ')}\` — evidencia: \`${sq.accepted_operations_union.evidence}\``);
lines.push(`- **Mapeo de validadores:** ${Object.entries(sq.validators_mapping.value).map(([k, v]) => `\`${k}\`→${v}`).join(', ')} — evidencia: \`${sq.validators_mapping.evidence}\``);
if (sq.validators_mapping.discrepancy) lines.push(`  - Discrepancia documentada: ${sq.validators_mapping.discrepancy}`);
lines.push('- **Productores en producción:**');
for (const p of sq.producers_in_production) lines.push(`  - \`${p.operation}\` — ${p.evidence}`);
lines.push('- **Tipos huérfanos (sin productor en producción):**');
for (const p of sq.producers_absent) lines.push(`  - ${p}`);
if (sq.flush_behavior && typeof sq.flush_behavior === 'object') {
  lines.push('- **Flush por operación:**');
  for (const [op, desc] of Object.entries(sq.flush_behavior)) lines.push(`  - \`${op}\`: ${desc}`);
} else if (sq.flush_behavior) {
  lines.push(`- **Flush:** ${sq.flush_behavior}`);
}
if (sq.infrastructure && typeof sq.infrastructure === 'object') {
  const inf = sq.infrastructure;
  const parts = [];
  if (inf.indexeddb_stores) parts.push(`IndexedDB \`tienda-sync-db\` con stores [${inf.indexeddb_stores.join(', ')}] (${inf.evidence || 'sin evidencia'})`);
  if (inf.max_queue_size != null) parts.push(`MAX_QUEUE_SIZE=${inf.max_queue_size} (${inf.max_queue_size_evidence || 'sin evidencia'})`);
  if (inf.backoff_ms) parts.push(`backoff [${inf.backoff_ms.join(', ')}] ms (${inf.backoff_evidence || 'sin evidencia'})`);
  if (inf.db_version != null) parts.push(`db_version=${inf.db_version} (${inf.db_version_evidence || 'sin evidencia'})`);
  lines.push(`- **Infraestructura syncQueue:** ${parts.join('; ')}.`);
} else if (sq.infrastructure) {
  lines.push(`- **Infraestructura:** ${sq.infrastructure}`);
}
lines.push('');

// (d) Solo-local
lines.push('### 2.d Rutas solo-local alcanzables (notifications)');
lines.push('');
lines.push(`**Respuesta verificada:** ${os.ruta_alcanzable_solo_local.respuesta}`);
lines.push('');
for (const ent of entities.filter((e) => e.escritura_solo_local?.disponible === true)) {
  const sl = ent.escritura_solo_local;
  lines.push(`- **${ent.entity}** — alcanzable por usuario: \`${sl.alcanzable_usuario}\``);
  lines.push(`  - Mecanismo: ${sl.mecanismo}`);
  if (sl.nota) lines.push(`  - Nota: ${sl.nota}`);
  for (const ev of sl.evidencia || []) lines.push(`  - \`${ev}\``);
}
lines.push('');
lines.push('- **Evidencia cruzada (offline_sales.ruta_alcanzable_solo_local):**');
for (const ev of os.ruta_alcanzable_solo_local.evidencia) lines.push(`  - \`${ev}\``);
lines.push('');

// 3. Reconciliación
lines.push('## 3. Reconciliación');
lines.push('');
lines.push(`Aserciones ejecutadas contra las fuentes: **${assertionCount}, todas OK** (gate del script: cualquier fallo impide escribir este archivo).`);
lines.push('');
lines.push('Conteos citados y verificados:');
lines.push(`- Entidades: ${entities.length} (write-path-matrix.json).`);
lines.push(`- Productores syncQueue en producción: ${sq.producers_in_production.length} (CREATE_SALE). Huérfanos: ${sq.producers_absent.length} (CREATE_CLIENT, CREATE_MOVEMENT).`);
lines.push(`- Rutas solo-local alcanzables: ${soloLocal.length} (${soloLocal.join(', ')}).`);
lines.push(`- Confirmaciones independientes de la declaración de caja offline: ${od.confirmations.length}.`);
lines.push('');

const md = lines.join('\n');
fs.writeFileSync(path.join(OUT, 'persistence-matrix.md'), md);
console.log(`persistence-matrix.md escrito (${Buffer.byteLength(md)} bytes, ${entities.length} entidades)`);
console.log(`RECONCILIACIÓN: OK (${assertionCount} aserciones contra write-path-matrix.json/persistence-matrix.json)`);