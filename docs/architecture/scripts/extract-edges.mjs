#!/usr/bin/env node
/**
 * extract-edges.mjs — Extracción de aristas de dependencia vía regex/AST ligero
 *
 * Extrae todos los import statements de archivos .ts y .vue usando regex
 * sobre el contenido textual. Cada arista incluye evidencia "archivo:línea"
 * para trazabilidad completa.
 *
 * Las referencias no resolubles van a unresolved.json.
 *
 * Cada arista lleva `kind`: 'static' | 'type-only' | 'dynamic' (import()).
 * Parsing por regiones: captura imports multi-línea y bloques <script> en .vue.
 * Captura también re-exports (`export * from`, `export { ... } from`,
 * `export type { ... } from`) como aristas eager: son dependencias de
 * compilación reales (barrel `data/serializers/index.ts`), corroboradas por
 * la segunda extracción ts-morph (`only_in_secondary` de edges-secondary-check).
 * La detección de ciclos usa solo aristas eager (static + type-only).
 *
 * Salida: docs/architecture/edges.json, docs/architecture/unresolved.json
 */

import fs from 'fs';
import path from 'path';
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
const FRONTEND_SRC = path.resolve(ROOT, 'frontend', 'src');
const OUT = path.resolve(ROOT, 'docs', 'architecture');

// ─── Normalización de rutas (Windows → forward slashes) ───
function normalize(p) {
  return p.replace(/\\/g, '/');
}

// ─── Convertir path absoluto a relativo al root del repo ───
function toRelative(absolutePath) {
  const normAbs = normalize(absolutePath);
  const normRoot = normalize(ROOT);
  // Quitar el prefijo del root + separador
  if (normAbs.startsWith(normRoot + '/')) {
    return normAbs.slice(normRoot.length + 1);
  }
  if (normAbs === normRoot) {
    return '.';
  }
  // Si ya es relativo, devolverlo tal cual
  return normAbs;
}

// ─── Alias resolution ───
const ALIASES = {
  '@/': normalize(FRONTEND_SRC) + '/',
};

function resolveAlias(importPath) {
  for (const [alias, realPath] of Object.entries(ALIASES)) {
    if (importPath.startsWith(alias)) {
      return realPath + importPath.slice(alias.length);
    }
  }
  return null;
}

// ─── Identificar si un import es interno del proyecto ───
function isInternal(importPath) {
  return importPath.startsWith('.') || importPath.startsWith('@/');
}

// ─── Identificar si un import es de una librería externa ───
function isExternalLibrary(importPath) {
  const knownExternal = [
    'vue', 'vue-router', 'pinia', 'lucide-vue-next', 'decimal.js',
    'idb', 'file-saver', 'xlsx', 'date-fns', 'dayjs',
    '@supabase', 'supabase',
    '@vueuse', 'vue-tsc',
    // testing
    'vitest', '@vue/test-utils', 'jsdom',
    'pinia-plugin-persistedstate',
    'vue-toastification', 'vue-virtual-scroller',
    'postcss', 'autoprefixer', 'tailwindcss',
    '@tailwindcss',
    'eslint', 'prettier',
    '@typescript-eslint', 'typescript-eslint',
    '@vitejs', 'vite', 'vite-plugin-pwa',
    '@playwright',
  ];
  return knownExternal.some(lib =>
    importPath === lib ||
    importPath.startsWith(lib + '/') ||
    importPath.startsWith(lib + '@')
  );
}

// ─── Extraer imports de cualquier archivo (.ts/.tsx/.vue) ───
// Parsing por regiones (sobre el contenido completo), capaz de capturar
// imports multi-línea (`from '...'` en línea distinta al `import {`).
// En .vue se limita a los bloques <script>.
// kind: 'static' | 'type-only' | 'dynamic'
function extractImportsFromFile(file) {
  const edges = [];
  const unresolved = [];

  const content = fs.readFileSync(file, 'utf-8');
  const ext = path.extname(file);

  // Regiones de escaneo: archivo completo (.ts) o bloques <script> (.vue)
  const regions = [];
  if (ext === '.vue') {
    const scriptBlockRegex = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g;
    let blockMatch;
    while ((blockMatch = scriptBlockRegex.exec(content)) !== null) {
      // Línea (1-based) de la etiqueta <script>; el contenido empieza tras '>'
      const startLine =
        (content.slice(0, blockMatch.index).match(/\n/g) || []).length + 1;
      regions.push({ text: blockMatch[1], startLine });
    }
  } else {
    regions.push({ text: content, startLine: 1 });
  }

  // Número de línea del archivo completo para un índice de carácter en la región
  const lineOf = (region, charIndex) =>
    region.startLine + (region.text.slice(0, charIndex).match(/\n/g) || []).length;

  // Estáticos/type-only: import [type] <cláusula> from 'spec' | import 'spec'
  // g1='type', g2=cláusula con 'from', g3=specificador
  const staticRe = /\bimport\s+(type\s+)?([^'";]*?\bfrom\s+)?['"]([^'"]+)['"]/g;
  // Re-exports: export [* | { ... }] [as alias] from 'spec' (también `export type`)
  // g1='type', g2=cláusula (* o { ... }), g3=specificador.
  // Nota: `export * as ns from` queda cubierto por el grupo opcional `as`.
  const reexportRe = /\bexport\s+(type\s+)?(\*|\{[^}]*\})(?:\s+as\s+[\w$]+)?\s+from\s+['"]([^'"]+)['"]/g;
  // Dinámicos: import('spec')
  const dynamicRe = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const region of regions) {
    const text = region.text;

    staticRe.lastIndex = 0;
    let sm;
    while ((sm = staticRe.exec(text)) !== null) {
      const lineNumber = lineOf(region, sm.index);
      const isTypeOnly = Boolean(sm[1]);
      const clause = sm[2] ? sm[2].replace(/\bfrom\s+$/, '').trim() : null;
      const imported = clause ? [clause] : ['side-effect'];

      edges.push({
        source: normalize(file),
        source_line: lineNumber,
        target_module: sm[3],
        imported,
        resolved: null,
        is_internal: isInternal(sm[3]),
        is_external: isExternalLibrary(sm[3]),
        kind: isTypeOnly ? 'type-only' : 'static',
        evidence: `${normalize(file)}:${lineNumber}`,
      });
    }

    reexportRe.lastIndex = 0;
    let rm;
    while ((rm = reexportRe.exec(text)) !== null) {
      const lineNumber = lineOf(region, rm.index);
      edges.push({
        source: normalize(file),
        source_line: lineNumber,
        target_module: rm[3],
        imported: [rm[2].trim()],
        resolved: null,
        is_internal: isInternal(rm[3]),
        is_external: isExternalLibrary(rm[3]),
        kind: rm[1] ? 'type-only' : 'static',
        evidence: `${normalize(file)}:${lineNumber}`,
      });
    }

    dynamicRe.lastIndex = 0;
    let dm;
    while ((dm = dynamicRe.exec(text)) !== null) {
      const lineNumber = lineOf(region, dm.index);
      const dup = edges.some(
        (e) => e.source_line === lineNumber && e.target_module === dm[1]
      );
      if (dup) continue;
      edges.push({
        source: normalize(file),
        source_line: lineNumber,
        target_module: dm[1],
        imported: ['dynamic-import'],
        resolved: null,
        is_internal: isInternal(dm[1]),
        is_external: isExternalLibrary(dm[1]),
        kind: 'dynamic',
        evidence: `${normalize(file)}:${lineNumber}`,
      });
    }
  }

  return { edges, unresolved };
}

// ─── Resolver módulo a ruta de archivo real ───
function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function resolveModuleToFile(moduleSpecifier, sourceFile) {
  if (!isInternal(moduleSpecifier)) {
    return moduleSpecifier; // externo, no resolvemos
  }

  // Sufijos de query de Vite (?worker, ?raw, ?url) no forman parte de la ruta
  const cleanSpecifier = moduleSpecifier.split('?')[0];

  // Resolver alias @/
  let resolved = resolveAlias(cleanSpecifier);
  if (resolved) {
    const extensions = ['', '.ts', '.vue', '.tsx', '/index.ts', '/index.vue'];
    for (const ext of extensions) {
      const candidate = resolved + ext;
      if (isFile(candidate)) {
        return normalize(candidate);
      }
    }
    return null; // no se encontró
  }

  // Resolver relativo
  const sourceDir = path.dirname(sourceFile);
  let candidate = normalize(path.resolve(sourceDir, cleanSpecifier));

  const extensions = ['', '.ts', '.vue', '.tsx', '/index.ts', '/index.vue'];
  for (const ext of extensions) {
    const full = candidate + ext;
    if (isFile(full)) {
      return full;
    }
  }

  return null;
}

// ─── Recopilar todos los archivos fuente ───
function collectSourceFiles() {
  const files = [];

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist') {
          continue;
        }
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name);
        if (ext === '.ts' || ext === '.tsx' || ext === '.vue') {
          files.push(normalize(fullPath));
        }
      }
    }
  }

  walk(FRONTEND_SRC);
  return files;
}

// ─── Detección de ciclos (DFS) ───
function detectCycles(adjacency) {
  const cycles = [];
  const visited = new Set();
  const inStack = new Set();

  function dfs(node, pathStack) {
    if (inStack.has(node)) {
      const cycleStart = pathStack.indexOf(node);
      if (cycleStart >= 0) {
        const cycle = pathStack.slice(cycleStart).concat(node);
        cycles.push(cycle);
      }
      return;
    }

    if (visited.has(node)) return;

    visited.add(node);
    inStack.add(node);
    pathStack.push(node);

    const neighbors = adjacency[node] || [];
    for (const neighbor of neighbors) {
      dfs(neighbor.target, [...pathStack]);
    }

    inStack.delete(node);
  }

  for (const node of Object.keys(adjacency)) {
    if (!visited.has(node)) {
      dfs(node, []);
    }
  }

  return cycles;
}

// ─── Principal ───
async function main() {
  console.log('=== extract-edges.mjs ===');
  console.log(`Frontend src: ${normalize(FRONTEND_SRC)}`);
  console.log(`Output: ${normalize(OUT)}`);

  // Asegurar directorio de salida
  if (!fs.existsSync(OUT)) {
    fs.mkdirSync(OUT, { recursive: true });
  }

  // 1. Recopilar archivos
  const sourceFiles = collectSourceFiles();
  console.log(`Archivos fuente encontrados: ${sourceFiles.length}`);

  // 2. Extraer imports
  const allEdges = [];
  const allUnresolved = [];
  let vueCount = 0;
  let tsCount = 0;

  for (const file of sourceFiles) {
    if (file.endsWith('.vue')) {
      const result = extractImportsFromFile(file);
      allEdges.push(...result.edges);
      allUnresolved.push(...result.unresolved);
      vueCount++;
    } else {
      const result = extractImportsFromFile(file);
      allEdges.push(...result.edges);
      allUnresolved.push(...result.unresolved);
      tsCount++;
    }
  }

  console.log(`Archivos procesados: ${tsCount} TS, ${vueCount} Vue`);
  console.log(`Total de aristas crudas: ${allEdges.length}`);

  // 3. Resolver módulos internos a archivos reales
  let resolvedCount = 0;
  let unresolvedModuleCount = 0;

  for (const edge of allEdges) {
    if (edge.is_internal) {
      const resolved = resolveModuleToFile(edge.target_module, edge.source);
      if (resolved) {
        edge.resolved = resolved;
        resolvedCount++;
      } else {
        unresolvedModuleCount++;
        allUnresolved.push({
          file: edge.source,
          line: edge.source_line,
          module: edge.target_module,
          reason: 'unresolved_internal_module',
          evidence: edge.evidence,
        });
      }
    }
  }

  console.log(`Aristas internas resueltas: ${resolvedCount}`);
  console.log(`Aristas internas sin resolver: ${unresolvedModuleCount}`);

  // 4. Clasificar aristas por tipo
  const internalEdges = allEdges.filter(e => e.is_internal);
  const externalEdges = allEdges.filter(e => e.is_external);
  const unclassifiedEdges = allEdges.filter(e => !e.is_internal && !e.is_external);

  console.log(`Aristas internas: ${internalEdges.length}`);
  console.log(`Aristas externas (librerías): ${externalEdges.length}`);
  console.log(`Aristas sin clasificar: ${unclassifiedEdges.length}`);

  // 5. Construir grafo de adyacencia (solo internas resueltas)
  //    eagerAdjacency excluye aristas dinámicas: base de la detección de ciclos.
  const adjacency = {};
  const eagerAdjacency = {};
  for (const edge of internalEdges) {
    if (!edge.resolved) continue;
    const neighbor = {
      target: edge.resolved,
      target_module: edge.target_module,
      line: edge.source_line,
      kind: edge.kind,
      evidence: edge.evidence,
    };
    if (!adjacency[edge.source]) {
      adjacency[edge.source] = [];
    }
    adjacency[edge.source].push(neighbor);
    if (edge.kind !== 'dynamic') {
      if (!eagerAdjacency[edge.source]) {
        eagerAdjacency[edge.source] = [];
      }
      eagerAdjacency[edge.source].push(neighbor);
    }
  }

  // 6. Detectar ciclos (sobre aristas eager: static + type-only)
  const cycles = detectCycles(eagerAdjacency);
  console.log(`Ciclos detectados: ${cycles.length} (base: static + type-only)`);

  // 7. Normalizar paths a relativos antes de escribir
  for (const edge of allEdges) {
    edge.source = toRelative(edge.source);
    if (edge.resolved) {
      edge.resolved = toRelative(edge.resolved);
    }
    edge.evidence = toRelative(edge.evidence);
  }
  // Normalizar adjacency keys y targets
  const relAdjacency = {};
  for (const [key, neighbors] of Object.entries(adjacency)) {
    const relKey = toRelative(key);
    relAdjacency[relKey] = neighbors.map(n => ({
      ...n,
      target: toRelative(n.target),
      evidence: toRelative(n.evidence),
    }));
  }
  // Normalizar cycles
  const relCycles = cycles.map(c => c.map(toRelative));
  // Normalizar unresolved
  for (const u of allUnresolved) {
    u.file = toRelative(u.file);
    u.evidence = toRelative(u.evidence);
  }

  // 8. Escribir edges.json
  const edgesOutput = {
    generated_at: GENERATED_AT,
    total_edges: allEdges.length,
    summary: {
      internal: internalEdges.length,
      external: externalEdges.length,
      unclassified_module: unclassifiedEdges.length,
      resolved_files: resolvedCount,
      unresolved_files: unresolvedModuleCount,
      cycles_detected: cycles.length,
      cycles_basis: 'static + type-only (aristas dynamic excluidas de la detección)',
      by_kind: {
        static: allEdges.filter((e) => e.kind === 'static').length,
        type_only: allEdges.filter((e) => e.kind === 'type-only').length,
        dynamic: allEdges.filter((e) => e.kind === 'dynamic').length,
      },
    },
    sources_processed: {
      total: sourceFiles.length,
      typescript: tsCount,
      vue: vueCount,
    },
    edges: allEdges,
    adjacency: relAdjacency,
    cycles: relCycles,
  };

  fs.writeFileSync(
    path.join(OUT, 'edges.json'),
    JSON.stringify(edgesOutput, null, 2)
  );
  console.log(`\nEscrito: edges.json (${allEdges.length} aristas)`);

  // 8. Escribir unresolved.json (siempre, para evitar archivos obsoletos)
  fs.writeFileSync(
    path.join(OUT, 'unresolved.json'),
    JSON.stringify(allUnresolved, null, 2) + '\n'
  );
  if (allUnresolved.length > 0) {
    console.log(`Escrito: unresolved.json (${allUnresolved.length} entradas)`);
  } else {
    console.log('Escrito: unresolved.json (0 entradas)');
  }

  // 9. Estadísticas por capa (usando nodes.json si existe)
  const nodesPath = path.join(OUT, 'nodes.json');
  if (fs.existsSync(nodesPath)) {
    const nodesData = JSON.parse(fs.readFileSync(nodesPath, 'utf-8'));
    const layerMap = {};
    for (const node of nodesData.nodes) {
      layerMap[node.id] = node.layer;
    }

    let crossLayerEdges = 0;
    let sameLayerEdges = 0;

    for (const edge of internalEdges) {
      if (!edge.resolved) continue;
      const sourceLayer = layerMap[edge.source];
      const targetLayer = layerMap[edge.resolved];
      if (sourceLayer && targetLayer) {
        edge.source_layer = sourceLayer;
        edge.target_layer = targetLayer;
        if (sourceLayer === targetLayer) {
          sameLayerEdges++;
        } else {
          crossLayerEdges++;
        }
      }
    }

    console.log(`\nAristas intra-capa: ${sameLayerEdges}`);
    console.log(`Aristas inter-capa: ${crossLayerEdges}`);

    // Guardar edges.json actualizado con capas
    edgesOutput.edges = allEdges;
    fs.writeFileSync(
      path.join(OUT, 'edges.json'),
      JSON.stringify(edgesOutput, null, 2)
    );
  }

  console.log('\n=== extract-edges.mjs: COMPLETADO ===');
}

main().catch(err => {
  console.error('FATAL en extract-edges.mjs:', err);
  process.exit(1);
});
