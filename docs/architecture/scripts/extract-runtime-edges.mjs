#!/usr/bin/env node
/**
 * extract-runtime-edges.mjs — Fase 3 (Brecha #3): aristas de runtime + evidence_hash
 *
 * Enriquece docs/architecture/edges.json en tres bloques:
 *
 *  1. Aristas de import existentes: campos canónicos `from`/`to` y `evidence_hash`
 *     (SHA-256 corto, 12 hex, de la línea fuente citada en `evidence`, trim()).
 *
 *  2. Aristas de runtime del frontend por AST real (ts-morph + @vue/compiler-sfc;
 *     nunca regex frágil):
 *     - store-use:     llamadas useXStore() resueltas a frontend/src/stores/*.ts
 *                      (mapa desde los exports reales de cada store).
 *     - supabase-rpc:  .rpc('literal'); variable resuelta por dataflow local
 *                      (asignaciones de literales no vacíos en el ámbito de la
 *                      función); sin literales → unresolved.json con motivo.
 *     - supabase-from: .from('literal') con operación por cadena
 *                      (select→read; insert/update/delete/upsert→write; sin
 *                      terminal→'unknown' explícito). Receptor `Array` descartado
 *                      (Array.from); otros receptores no-supabase se reportan.
 *                      Variable no literal → arista `resolution:'non_literal'`
 *                      explícita (nunca un target inventado).
 *     - local-storage: localStorage.getItem/setItem/removeItem/clear/key (+window.*)
 *                      y referencias desnudas al identificador/window.localStorage
 *                      que no sean receptor de un método LS ya capturado
 *                      (p.ej. `storage: localStorage` de pinia-plugin-persistedstate,
 *                      `typeof localStorage`, `Object.keys(localStorage)`).
 *     - indexeddb:     openDB (import de 'idb') e indexedDB.*; nombre de DB por
 *                      dataflow de constantes del archivo; + operaciones sobre
 *                      handles idb rastreados por dataflow local (asignaciones
 *                      desde openDB/funciones del archivo con openDB —p.ej. getDB—/
 *                      .transaction/.objectStore/.createObjectStore, parámetros de
 *                      opciones de openDB y parámetros tipados IDBPDatabase,
 *                      IDBPTransaction, IDBObjectStore).
 *     - sync-queue:    llamadas a las exportaciones reales de data/syncQueue.ts
 *                      (imports con nombre o namespace, resueltos por specifier).
 *     - network-event: addEventListener('online'|'offline').
 *     - route:         definiciones path/name de router/index.ts (incl. children).
 *
 *  3. Aristas de backend importadas de backend-inventory.json (Fase 1):
 *     rpc-to-table y rpc-to-rpc, con evidence_hash sobre la línea de `prosrc`
 *     embebida en el inventario (sin acceso a la DB en este script).
 *
 * adjacency/cycles NO se tocan: la base de ciclos sigue siendo imports
 * internal+resolved de kind static|type-only (Muro de no-contaminación Fase 3.3).
 * Las aristas runtime llevan `is_runtime:true` (frontend) o `is_backend:true`
 * y NUNCA `is_internal`/`is_external`, por lo que cycles-by-component y
 * verify-edge-sample las ignoran automáticamente.
 *
 * Idempotente: orden determinista (imports en orden original; runtime y backend
 * ordenados por claves de evidencia), generated_at = timestamp del commit base.
 * Salida: docs/architecture/edges.json (+ unresolved.json solo si hay entradas
 * genuinamente no resolubles, con dedupe por evidence+kind).
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(ROOT, 'docs', 'architecture');
const FRONTEND_SRC = path.resolve(ROOT, 'frontend', 'src');

// Timestamp determinista (Muro M6): commit base, nunca Date.now().
const GENERATED_AT = (() => {
  try {
    return execSync('git show -s --format=%cI HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    throw new Error('No se pudo obtener el timestamp del commit base (git show). Idempotencia comprometida.');
  }
})();

const require = createRequire(import.meta.url);
const { Project, SyntaxKind } = require(path.join(ROOT, 'frontend', 'node_modules', 'ts-morph'));
const { parse: parseSfc } = require(path.join(ROOT, 'frontend', 'node_modules', '@vue/compiler-sfc'));

const norm = (p) => p.replace(/\\/g, '/');
const toRel = (abs) => {
  const na = norm(abs);
  const nr = norm(ROOT) + '/';
  return na.startsWith(nr) ? na.slice(nr.length) : na;
};
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ─── evidence_hash: SHA-256 corto (12 hex) de la línea fuente trim() ───
const lineCache = new Map();
function fileLines(rel) {
  if (!lineCache.has(rel)) {
    const full = path.resolve(ROOT, rel);
    if (!fs.existsSync(full)) throw new Error(`evidence_hash: archivo inexistente: ${rel}`);
    lineCache.set(rel, fs.readFileSync(full, 'utf8').split(/\r?\n/));
  }
  return lineCache.get(rel);
}
function hashLine(rel, lineNo) {
  const lines = fileLines(rel);
  const line = lines[lineNo - 1];
  if (line === undefined) throw new Error(`evidence_hash: línea ${lineNo} fuera de rango en ${rel}`);
  return crypto.createHash('sha256').update(line.trim()).digest('hex').slice(0, 12);
}
const PG_EV = /^pg_proc:public\.([a-z0-9_]+):L(\d+)$/;

// ─── Entradas ───
const edgesPath = path.join(OUT, 'edges.json');
const edgesDoc = JSON.parse(fs.readFileSync(edgesPath, 'utf8'));
const nodesDoc = JSON.parse(fs.readFileSync(path.join(OUT, 'nodes.json'), 'utf8'));
const inv = JSON.parse(fs.readFileSync(path.join(OUT, 'backend-inventory.json'), 'utf8'));
const layerByPath = new Map(nodesDoc.nodes.map((n) => [n.id, n.layer]));
const isTestFile = (rel) => layerByPath.get(rel) === 'test';

// 1) Enriquecer aristas de import existentes (from/to canónicos + evidence_hash)
//    Las aristas runtime/backend ya en disco (re-ejecución) se conservan intactas.
for (const e of edgesDoc.edges) {
  if (e.is_runtime || e.is_backend) continue;
  e.from = e.source;
  e.to = e.resolved || e.target_module;
  e.evidence_hash = hashLine(e.source, e.source_line);
}
// ─── Mapa de stores: exports use*Store → archivo (relativo al repo) ───
const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
const STORE_RE = /^use[A-Z][A-Za-z0-9_]*Store$/;
const storeMap = new Map();
const storeDir = path.join(FRONTEND_SRC, 'stores');
for (const f of fs.readdirSync(storeDir).sort()) {
  if (!f.endsWith('.ts')) continue;
  const rel = `frontend/src/stores/${f}`;
  const sf = project.createSourceFile(rel, fs.readFileSync(path.join(storeDir, f), 'utf8'));
  const names = [];
  for (const fn of sf.getFunctions()) if (fn.isExported() && STORE_RE.test(fn.getName())) names.push(fn.getName());
  for (const v of sf.getVariableDeclarations()) if (v.isExported() && STORE_RE.test(v.getName())) names.push(v.getName());
  for (const n of names) {
    if (storeMap.has(n)) throw new Error(`Export de store duplicado '${n}' en ${rel} y ${storeMap.get(n)}`);
    storeMap.set(n, rel);
  }
}

// ─── syncQueue: exports reales + bindings de import por archivo ───
const SYNCQ_REL = 'frontend/src/data/syncQueue.ts';
const syncqExports = new Set();
{
  const sf = project.createSourceFile(SYNCQ_REL, fs.readFileSync(path.resolve(ROOT, SYNCQ_REL), 'utf8'));
  for (const fn of sf.getFunctions()) if (fn.isExported()) syncqExports.add(fn.getName());
  for (const v of sf.getVariableDeclarations()) if (v.isExported()) syncqExports.add(v.getName());
}
const syncqLocal = new Map(); // rel → Map(localName → exportName)
const syncqNs = new Map();    // rel → localName del namespace import
const idbBindings = new Map(); // rel → Set(localName importado de 'idb')

function resolveSpecifierToSyncq(spec, rel) {
  const clean = spec.split('?')[0];
  let base;
  if (clean.startsWith('@/')) base = 'frontend/src/' + clean.slice(2);
  else if (clean.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(rel), clean));
  else return false;
  for (const ext of ['', '.ts', '/index.ts']) {
    if (base + ext === SYNCQ_REL) return true;
  }
  return false;
}

// ─── Recolección de archivos (mismo criterio que extract-edges.mjs) ───
function collectSourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.git') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...collectSourceFiles(full));
    else if (/\.(ts|tsx|vue)$/i.test(e.name)) out.push(full);
  }
  return out;
}

// ─── Ayudantes AST ───
const TERM_OP = { select: 'read', insert: 'write', update: 'write', delete: 'write', upsert: 'write' };
const LS_METHODS = new Set(['getItem', 'setItem', 'removeItem', 'clear', 'key']);
const FN_KINDS = new Set([
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.ArrowFunction,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.FunctionExpression,
]);

function literalValue(node) {
  if (!node) return null;
  if (node.isKind(SyntaxKind.StringLiteral) || node.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)) {
    try {
      const v = node.getLiteralValue();
      return typeof v === 'string' ? v : null;
    } catch {
      return node.getText().replace(/^['"`]|['"`]$/g, '');
    }
  }
  return null;
}

/** Operación read|write|unknown según la cadena `.from(..).<terminal>(..)`. */
function chainOperation(call) {
  // AST: CallExpression(from) ← PropertyAccessExpression(.select) ← CallExpression(.select(..))
  const pexpr = call.getParent();
  if (!pexpr || !pexpr.isKind(SyntaxKind.PropertyAccessExpression)) return 'unknown';
  if (pexpr.getExpression() !== call) return 'unknown'; // la llamada está como argumento, no encadenada
  const pc = pexpr.getParent();
  if (!pc || !pc.isKind(SyntaxKind.CallExpression)) return 'unknown'; // .select sin invocar
  return TERM_OP[pexpr.getName()] || 'unknown';
}

function unwrap(init) {
  while (init && (init.isKind(SyntaxKind.NonNullExpression) || init.isKind(SyntaxKind.ParenthesizedExpression) || init.isKind(SyntaxKind.AsExpression) || init.isKind(SyntaxKind.AwaitExpression))) {
    init = init.getExpression();
  }
  return init;
}

/** ¿El identificador se declara localmente como cliente Supabase? */
function declInitIsSupabase(sf, name) {
  for (const vd of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    if (vd.getName() !== name) continue;
    const init = unwrap(vd.getInitializer());
    if (init && init.isKind(SyntaxKind.CallExpression)) {
      const t = init.getExpression().getText();
      if (t === 'getSupabaseClient' || t === 'createClient') return true;
    }
  }
  return false;
}

function isSupabaseReceiver(recvRaw, sf) {
  const recv = unwrap(recvRaw); // p.ej. `(supabase as any)` o `getSupabaseClient()!`
  const t = recv.getText();
  if (t === 'Array') return false; // Array.from no es Supabase
  if (t === 'supabase') return true;
  if (recv.isKind(SyntaxKind.CallExpression)) {
    const inner = recv.getExpression().getText();
    return inner === 'getSupabaseClient' || inner === 'createClient';
  }
  if (recv.isKind(SyntaxKind.Identifier)) return declInitIsSupabase(sf, t);
  return false;
}
// ─── Emisión de aristas runtime ───
const runtimeEdges = [];
const unresolved = [];
const stats = {
  files: 0, vue: 0, ts: 0,
  rpc_literal: 0, rpc_dynamic_resolved: 0,
  from_literal: 0, from_non_literal: 0, from_unknown_op: 0,
  from_skipped_array: 0, from_other_receiver: [],
  store_use: 0, ls: 0, ls_ref: 0, idb: 0, idb_op: 0, sq: 0, net: 0, route: 0,
};
const isTest = (rel) => layerByPath.get(rel) === 'test';

function emitRuntime(rel, line, to, kind, extra) {
  runtimeEdges.push({
    source: rel,
    source_line: line,
    from: rel,
    to,
    kind,
    evidence: `${rel}:${line}`,
    evidence_hash: hashLine(rel, line),
    is_runtime: true,
    is_test: isTest(rel),
    ...(extra || {}),
  });
}

/** Dataflow local: asignaciones de literales no vacíos al identificador en el ámbito. */
function collectStringLiterals(sf, varName, a0Node, offsetLine) {
  let scope = a0Node.getParent();
  while (scope && !FN_KINDS.has(scope.getKind())) scope = scope.getParent();
  if (!scope) scope = sf;
  const lits = new Map(); // valor → primera línea (relativa al repo)
  for (const be of scope.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    if (be.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
    if (be.getLeft().getText() !== varName) continue;
    const v = literalValue(be.getRight());
    if (v && !lits.has(v)) lits.set(v, be.getStartLineNumber() + offsetLine);
  }
  for (const vd of scope.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    if (vd.getName() !== varName) continue;
    const v = literalValue(unwrap(vd.getInitializer()));
    if (v && !lits.has(v)) lits.set(v, vd.getStartLineNumber() + offsetLine);
  }
  return lits;
}

function handleRpc(call, rel, line, sf, offsetLine) {
  const a0raw = call.getArguments()[0];
  if (!a0raw) return; // .rpc() sin argumento: caso inexistente en el repo
  const a0 = unwrap(a0raw); // p.ej. `'fn' as any` o `rpcName as any`
  const lit = literalValue(a0);
  if (lit !== null) {
    emitRuntime(rel, line, lit, 'supabase-rpc');
    stats.rpc_literal++;
    return;
  }
  if (a0.isKind(SyntaxKind.Identifier)) {
    const varName = a0.getText();
    const lits = collectStringLiterals(sf, varName, a0, offsetLine);
    if (lits.size === 0) {
      unresolved.push({
        file: rel, line, kind: 'dynamic_rpc_unresolved', variable: varName,
        reason: '.rpc(variable) sin asignaciones de literales en el ámbito de la función',
        evidence: `${rel}:${line}`,
      });
      return;
    }
    const via = [...lits.entries()].map(([v, l]) => `'${v}'=${rel}:${l}`).join(', ');
    for (const [v] of lits) {
      emitRuntime(rel, line, v, 'supabase-rpc', { resolved_via: `asignaciones de literales: ${via}` });
      stats.rpc_dynamic_resolved++;
    }
    return;
  }
  unresolved.push({
    file: rel, line, kind: 'dynamic_rpc_unresolved',
    reason: '.rpc(expresión no literal ni identifier resoluble)',
    evidence: `${rel}:${line}`,
  });
}

function handleFrom(call, rel, line, recv, recvText, sf) {
  if (recvText === 'Array') { stats.from_skipped_array++; return; }
  if (!isSupabaseReceiver(recv, sf)) {
    stats.from_other_receiver.push(`${rel}:${line} recv=${recvText.slice(0, 40)}`);
    return;
  }
  const op = chainOperation(call);
  if (op === 'unknown') stats.from_unknown_op++;
  const a0 = unwrap(call.getArguments()[0]);
  const lit = literalValue(a0);
  if (lit !== null) {
    emitRuntime(rel, line, lit, 'supabase-from', { operation: op });
    stats.from_literal++;
    return;
  }
  if (a0 && a0.isKind(SyntaxKind.Identifier)) {
    emitRuntime(rel, line, null, 'supabase-from', {
      operation: op,
      resolution: 'non_literal',
      variable_name: a0.getText(),
      note: 'tabla genérica por variable (adapter CRUD); resolución estática imposible por diseño',
    });
    stats.from_non_literal++;
    return;
  }
  unresolved.push({
    file: rel, line, kind: 'from_unresolved',
    reason: '.from(sin literal ni identifier)',
    evidence: `${rel}:${line}`,
  });
}

function extractRoutes(rel, sf) {
  function walk(arrNode) {
    for (const el of arrNode.getElements()) {
      if (!el.isKind(SyntaxKind.ObjectLiteralExpression)) continue;
      let pathVal = null;
      let nameVal = null;
      let pathLine = null;
      for (const prop of el.getProperties()) {
        if (!prop.isKind(SyntaxKind.PropertyAssignment)) continue;
        const pn = prop.getName();
        if (pn === 'path' || pn === 'name') {
          const v = literalValue(prop.getInitializer());
          if (v === null) continue;
          if (pn === 'path') { pathVal = v; pathLine = prop.getStartLineNumber(); }
          else nameVal = v;
        } else if (pn === 'children') {
          const init = prop.getInitializer();
          if (init && init.isKind(SyntaxKind.ArrayLiteralExpression)) walk(init);
        }
      }
      if (pathVal !== null && pathLine !== null) {
        emitRuntime(rel, pathLine, pathVal, 'route', nameVal ? { route_name: nameVal } : undefined);
        stats.route++;
      }
    }
  }
  for (const vd of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    if (vd.getName() !== 'routes') continue;
    const init = vd.getInitializer();
    if (init && init.isKind(SyntaxKind.ArrayLiteralExpression)) walk(init);
  }
}

// ─── Handles idb por bloque: dataflow local determinista (Fase 6, Muro M9) ───
// Fuentes de handles: openDB(...); llamadas a funciones del archivo que contienen
// openDB (p.ej. getDB); .transaction/.objectStore/.createObjectStore sobre handles;
// parámetros de funciones de opción de openDB (upgrade/blocked/blocking/…);
// parámetros tipados IDBPDatabase*/IDBPTransaction*/IDBObjectStore*.
const IDB_OPTION_PROPS = new Set(['upgrade', 'blocked', 'blocking', 'versionchange', 'terminated', 'close']);
const IDB_TYPE_RE = /\b(IDBPDatabase|IDBPTransaction|IDBObjectStore)\b/;
const IDB_HANDLE_METHODS = new Set(['transaction', 'objectStore', 'createObjectStore']);

function collectIdbHandles(sf, rel) {
  const handles = new Set();
  const fnNamesWithOpenDB = new Set();
  const isIdbCallExpr = (expr) =>
    expr.isKind(SyntaxKind.Identifier) && expr.getText() === 'openDB' && idbBindings.get(rel)?.has('openDB');

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!isIdbCallExpr(call.getExpression())) continue;
    // Función contenedora de openDB: su valor de retorno es un handle
    let n = call.getParent();
    while (n && !FN_KINDS.has(n.getKind())) n = n.getParent();
    if (n) {
      if (n.isKind(SyntaxKind.FunctionDeclaration) || n.isKind(SyntaxKind.MethodDeclaration)) {
        const nm = n.getName();
        if (nm) fnNamesWithOpenDB.add(nm);
      } else {
        const vd = n.getParent();
        if (vd && vd.isKind(SyntaxKind.VariableDeclaration)) fnNamesWithOpenDB.add(vd.getName());
      }
    }
    // Parámetros de las funciones de opción pasadas a openDB (upgrade(db)…)
    for (const a of call.getArguments()) {
      if (!a.isKind(SyntaxKind.ObjectLiteralExpression)) continue;
      for (const prop of a.getProperties()) {
        if (prop.isKind(SyntaxKind.MethodDeclaration)) {
          // shorthand: upgrade(db) { … }
          if (!IDB_OPTION_PROPS.has(prop.getName())) continue;
          for (const p of prop.getParameters()) handles.add(p.getName());
          continue;
        }
        if (!prop.isKind(SyntaxKind.PropertyAssignment)) continue;
        if (!IDB_OPTION_PROPS.has(prop.getName())) continue;
        const fn = prop.getInitializer();
        if (!fn) continue;
        if (fn.isKind(SyntaxKind.FunctionExpression) || fn.isKind(SyntaxKind.ArrowFunction)) {
          for (const p of fn.getParameters()) handles.add(p.getName());
        }
      }
    }
  }

  // Parámetros con tipo anotado IDBPDatabase/IDBPTransaction/IDBObjectStore
  for (const p of sf.getDescendantsOfKind(SyntaxKind.Parameter)) {
    const t = p.getTypeNode();
    if (t && IDB_TYPE_RE.test(t.getText())) handles.add(p.getName());
  }

  // Dataflow iterativo de asignaciones (máx. 4 pasadas; convergencia determinista)
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    const consider = (name, init) => {
      if (!name || handles.has(name) || !init) return;
      const r = unwrap(init);
      if (!r || !r.isKind(SyntaxKind.CallExpression)) return;
      const expr = r.getExpression();
      if (expr.isKind(SyntaxKind.Identifier)) {
        if (isIdbCallExpr(expr) || fnNamesWithOpenDB.has(expr.getText())) {
          handles.add(name);
          changed = true;
        }
      } else if (expr.isKind(SyntaxKind.PropertyAccessExpression) && IDB_HANDLE_METHODS.has(expr.getName())) {
        let root = expr.getExpression();
        while (root.isKind(SyntaxKind.PropertyAccessExpression)) root = root.getExpression();
        if (root.isKind(SyntaxKind.Identifier) && handles.has(root.getText())) {
          handles.add(name);
          changed = true;
        }
      }
    };
    for (const vd of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) consider(vd.getName(), vd.getInitializer());
    for (const be of sf.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
      if (be.getOperatorToken().getKind() === SyntaxKind.EqualsToken) consider(be.getLeft().getText(), be.getRight());
    }
    if (!changed) break;
  }
  return handles;
}

// ─── Referencias desnudas a localStorage (Fase 6, Muro M9) ───
// Casos no cubiertos por receptores de métodos LS: `storage: localStorage`
// (pinia-plugin-persistedstate), `typeof localStorage`, `Object.keys(localStorage)`,
// `window.localStorage` como valor. Dedupe estructural contra la regla de métodos.
function analyzeLocalStorageRefs(rel, offsetLine, sf) {
  for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (id.getText() !== 'localStorage') continue;
    const parent = id.getParent();
    if (parent.isKind(SyntaxKind.PropertyAccessExpression)) {
      // receptor de método LS (localStorage.getItem…) → ya capturado, o parte de
      // una cadena mayor (window.localStorage) → la regla PropertyAccess decide
      continue;
    }
    emitRuntime(rel, id.getStartLineNumber() + offsetLine, 'local-storage', 'local-storage', { method: 'reference' });
    stats.ls_ref++;
  }
  for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    if (pa.getName() !== 'localStorage') continue;
    const recv = pa.getExpression();
    if (!recv.isKind(SyntaxKind.Identifier) || recv.getText() !== 'window') continue;
    const parent = pa.getParent();
    if (parent.isKind(SyntaxKind.PropertyAccessExpression) && parent.getExpression() === pa) continue;
    emitRuntime(rel, pa.getStartLineNumber() + offsetLine, 'local-storage', 'local-storage', { method: 'reference' });
    stats.ls_ref++;
  }
}

function analyzeCall(call, rel, offsetLine, sf, idbHandles = new Set()) {
  const expr = call.getExpression();
  // Evidencia: en cadenas PropertyAccess (.from/.rpc/...) se cita la línea del nombre
  // del método, no el inicio de la expresión de llamada: en cadenas multilínea el
  // inicio puede caer en `await supabase` mientras el `.from('tabla')` está debajo.
  const line = (expr.isKind(SyntaxKind.PropertyAccessExpression)
    ? expr.getNameNode().getStartLineNumber()
    : call.getStartLineNumber()) + offsetLine;

  // Identifier: useXStore() / bindings syncQueue / openDB
  if (expr.isKind(SyntaxKind.Identifier)) {
    const name = expr.getText();
    if (storeMap.has(name)) {
      emitRuntime(rel, line, storeMap.get(name), 'store-use');
      stats.store_use++;
      return;
    }
    const loc = syncqLocal.get(rel);
    if (loc && loc.has(name)) {
      emitRuntime(rel, line, SYNCQ_REL, 'sync-queue', { fn: loc.get(name) });
      stats.sq++;
      return;
    }
    if (name === 'openDB' && idbBindings.get(rel)?.has(name)) {
      const a0 = call.getArguments()[0];
      let dbName = literalValue(a0);
      if (dbName === null && a0 && a0.isKind(SyntaxKind.Identifier)) {
        // dataflow de constantes del archivo: const DB_NAME = '...'
        for (const vd of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
          if (vd.getName() === a0.getText()) { dbName = literalValue(unwrap(vd.getInitializer())); if (dbName !== null) break; }
        }
      }
      emitRuntime(rel, line, 'indexeddb', 'indexeddb', dbName ? { db_name: dbName } : undefined);
      stats.idb++;
      return;
    }
    return;
  }

  if (!expr.isKind(SyntaxKind.PropertyAccessExpression)) return;
  const pname = expr.getName();
  const recv = expr.getExpression();
  const recvText = recv.getText();

  if (pname === 'rpc') { handleRpc(call, rel, line, sf, offsetLine); return; }
  if (pname === 'from') { handleFrom(call, rel, line, recv, recvText, sf); return; }

  if (pname === 'addEventListener') {
    const ev = literalValue(call.getArguments()[0]);
    if (ev === 'online' || ev === 'offline') {
      emitRuntime(rel, line, `network:${ev}`, 'network-event');
      stats.net++;
    }
    return;
  }

  if (LS_METHODS.has(pname) && (recvText === 'localStorage' || recvText.endsWith('.localStorage'))) {
    const key = literalValue(call.getArguments()[0]);
    emitRuntime(rel, line, 'local-storage', 'local-storage', {
      method: pname,
      ...(key !== null ? { storage_key: key } : {}),
    });
    stats.ls++;
    return;
  }

  if (recvText === 'indexedDB' || recvText === 'window.indexedDB') {
    emitRuntime(rel, line, 'indexeddb', 'indexeddb', { method: pname });
    stats.idb++;
    return;
  }

  if (idbHandles.size > 0) {
    // Operaciones sobre handles idb rastreados: db.getAll(), tx.objectStore(),
    // store.put(), db.objectStoreNames.contains(), cadenas tx.objectStore(x).put()…
    let root = recv;
    while (root.isKind(SyntaxKind.PropertyAccessExpression) || root.isKind(SyntaxKind.CallExpression)) root = root.getExpression();
    if (root.isKind(SyntaxKind.Identifier) && idbHandles.has(root.getText())) {
      emitRuntime(rel, line, 'indexeddb', 'indexeddb', { method: pname, receiver: recvText });
      stats.idb_op++;
      return;
    }
  }

  const ns = syncqNs.get(rel);
  if (ns && recvText === ns && syncqExports.has(pname)) {
    emitRuntime(rel, line, SYNCQ_REL, 'sync-queue', { fn: pname });
    stats.sq++;
  }
}
// ─── Escaneo principal (AST real) ───
const files = collectSourceFiles(FRONTEND_SRC).sort();
for (const abs of files) {
  const rel = toRel(abs);
  const raw = fs.readFileSync(abs, 'utf8');
  stats.files++;
  if (abs.endsWith('.vue')) stats.vue++; else stats.ts++;

  const blocks = [];
  if (abs.endsWith('.vue')) {
    const { descriptor } = parseSfc(raw, { filename: abs });
    if (descriptor.script?.content) {
      blocks.push({ code: descriptor.script.content, offsetLine: (descriptor.script.loc.start.line || 1) - 1, lang: descriptor.script.lang || 'js' });
    }
    if (descriptor.scriptSetup?.content) {
      blocks.push({ code: descriptor.scriptSetup.content, offsetLine: (descriptor.scriptSetup.loc.start.line || 1) - 1, lang: descriptor.scriptSetup.lang || 'ts' });
    }
  } else {
    blocks.push({ code: raw, offsetLine: 0, lang: 'ts' });
  }

  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];
    const sf = project.createSourceFile(`${rel}#${bi}.${b.lang === 'js' ? 'js' : 'ts'}`, b.code, { overwrite: true });

    // bindings 'idb' y syncQueue de este bloque
    for (const imp of sf.getImportDeclarations()) {
      const spec = imp.getModuleSpecifierValue();
      if (spec === 'idb') {
        let set = idbBindings.get(rel);
        if (!set) { set = new Set(); idbBindings.set(rel, set); }
        for (const nb of imp.getNamedImports()) {
          set.add(nb.getText().split(/\s+as\s+/).pop().trim());
        }
      }
      if (resolveSpecifierToSyncq(spec, rel)) {
        let loc = syncqLocal.get(rel);
        if (!loc) { loc = new Map(); syncqLocal.set(rel, loc); }
        for (const nb of imp.getNamedImports()) {
          const parts = nb.getText().split(/\s+as\s+/);
          loc.set((parts[1] || parts[0]).trim(), parts[0].trim());
        }
        const ns = imp.getNamespaceImport();
        if (ns) syncqNs.set(rel, ns.getText());
      }
    }

    const idbHandles = idbBindings.has(rel) ? collectIdbHandles(sf, rel) : new Set();
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      analyzeCall(call, rel, b.offsetLine, sf, idbHandles);
    }
    analyzeLocalStorageRefs(rel, b.offsetLine, sf);

    if (rel === 'frontend/src/router/index.ts') extractRoutes(rel, sf);
  }
}

// ─── 3) Aristas de backend desde backend-inventory.json ───
const prosrcByName = new Map(inv.functions.map((f) => [f.name, f.prosrc]));
function hashProsrc(fnName, lineNo) {
  const src = prosrcByName.get(fnName);
  if (src === undefined) throw new Error(`backend-inventory: no hay prosrc para public.${fnName}`);
  const line = src.split('\n')[lineNo - 1];
  if (line === undefined) throw new Error(`prosrc: línea ${lineNo} fuera de rango para public.${fnName}`);
  return crypto.createHash('sha256').update(line.trim()).digest('hex').slice(0, 12);
}
const backendEdges = [];
for (const e of inv.rpc_to_table) {
  const m = PG_EV.exec(e.evidence);
  if (!m) throw new Error(`evidence no válida en rpc_to_table: ${e.evidence}`);
  backendEdges.push({
    from: `public.${e.rpc}`,
    to: e.table,
    kind: 'rpc-to-table',
    operation: e.operation,
    evidence: e.evidence,
    evidence_hash: hashProsrc(e.rpc, Number(m[2])),
    occurrences: e.occurrences,
    is_backend: true,
  });
}
for (const e of inv.rpc_to_rpc) {
  const m = PG_EV.exec(e.evidence);
  if (!m) throw new Error(`evidence no válida en rpc_to_rpc: ${e.evidence}`);
  backendEdges.push({
    from: `public.${e.caller}`,
    to: `public.${e.callee}`,
    kind: 'rpc-to-rpc',
    evidence: e.evidence,
    evidence_hash: hashProsrc(e.caller, Number(m[2])),
    occurrences: e.occurrences,
    is_backend: true,
  });
}

// ─── Fusión determinista ───
runtimeEdges.sort((a, b) => cmp(a.source, b.source) || cmp(a.kind, b.kind) || cmp(String(a.to), String(b.to)) || cmp(a.evidence, b.evidence));
const seenRt = new Set();
const runtimeUnique = [];
for (const e of runtimeEdges) {
  const k = `${e.source}|${e.kind}|${String(e.to)}|${e.evidence}`;
  if (seenRt.has(k)) continue;
  seenRt.add(k);
  runtimeUnique.push(e);
}
backendEdges.sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.evidence, b.evidence));

const importEdges = edgesDoc.edges.filter((e) => !e.is_runtime && !e.is_backend);
const allEdges = [...importEdges, ...runtimeUnique, ...backendEdges];
edgesDoc.edges = allEdges;
edgesDoc.total_edges = allEdges.length;
edgesDoc.generated_at = GENERATED_AT;

const KIND_ORDER = ['static', 'type_only', 'dynamic', 'store_use', 'supabase_rpc', 'supabase_from', 'local_storage', 'indexeddb', 'sync_queue', 'network_event', 'route', 'rpc_to_table', 'rpc_to_rpc'];
const kindCount = {};
for (const e of allEdges) {
  const k = e.kind.replace(/-/g, '_');
  kindCount[k] = (kindCount[k] || 0) + 1;
}
const unknownKinds = Object.keys(kindCount).filter((k) => !KIND_ORDER.includes(k));
if (unknownKinds.length) throw new Error(`kinds no canónicos en edges.json: ${unknownKinds.join(', ')}`);
const byKind = {};
for (const k of KIND_ORDER) if (kindCount[k]) byKind[k] = kindCount[k];

edgesDoc.summary.by_kind = byKind;
edgesDoc.summary.runtime = runtimeUnique.length;
edgesDoc.summary.backend = backendEdges.length;
edgesDoc.summary.runtime_detail = {
  files_scanned: stats.files,
  vue: stats.vue,
  ts: stats.ts,
  from_skipped_array_from: stats.from_skipped_array,
  from_other_receiver: stats.from_other_receiver,
};

fs.writeFileSync(edgesPath, JSON.stringify(edgesDoc, null, 2));

// unresolved.json: sólo si hay entradas genuinas (merge con dedupe por evidence+kind)
if (unresolved.length > 0) {
  const up = path.join(OUT, 'unresolved.json');
  const existing = fs.existsSync(up) ? JSON.parse(fs.readFileSync(up, 'utf8')) : [];
  const key = (u) => `${u.evidence}|${u.kind}`;
  const existingKeys = new Set(existing.map(key));
  const merged = existing.concat(unresolved.filter((u) => !existingKeys.has(key(u))));
  fs.writeFileSync(up, JSON.stringify(merged, null, 2) + '\n');
}

// ─── Informe ───
console.log(`extract-runtime-edges: +${runtimeUnique.length} runtime, +${backendEdges.length} backend → total ${allEdges.length}`);
console.log('por kind: ' + JSON.stringify(byKind));
console.log(`referencias localStorage desnudas: ${stats.ls_ref} | operaciones idb sobre handles: ${stats.idb_op}`);
console.log(`Array.from descartados: ${stats.from_skipped_array} | otros receptores .from: ${stats.from_other_receiver.length} | operación 'unknown': ${stats.from_unknown_op}`);
for (const x of stats.from_other_receiver) console.log('  other-receiver: ' + x);
if (unresolved.length > 0) {
  console.log(`⚠️  unresolved: ${unresolved.length} entradas genuinas (ver unresolved.json)`);
} else {
  console.log('unresolved: 0 entradas nuevas');
}
console.log(`Escrito: ${norm(edgesPath)}`);