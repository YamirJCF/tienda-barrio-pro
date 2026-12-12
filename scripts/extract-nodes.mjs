#!/usr/bin/env node
/**
 * extract-nodes.mjs — Inventario y clasificación de nodos por capa
 *
 * Escanea frontend/src/ y supabase/migrations/, clasifica cada archivo
 * por capa usando reglas ordenadas (más específico → más general).
 * Extrae descripciones de JSDoc/comentarios cuando están presentes.
 *
 * Salida: docs/architecture/nodes.json, docs/architecture/layer-classification.json
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(ROOT, 'docs', 'architecture');

// ─── Reglas de clasificación (orden: más específico → más general) ───
const LAYER_RULES = [
  // Supabase backend
  { pattern: /^supabase\/migrations\//, layer: 'supabase_migration', label: 'Supabase Migration' },
  { pattern: /^supabase\/functions\//, layer: 'supabase_edge_function', label: 'Supabase Edge Function' },

  // Frontend data layer (más específico primero)
  { pattern: /^frontend\/src\/data\/sources\//, layer: 'data_source', label: 'Data Source' },
  { pattern: /^frontend\/src\/data\/interfaces\//, layer: 'data_interface', label: 'Data Interface' },
  { pattern: /^frontend\/src\/data\/repositories\//, layer: 'repository', label: 'Repository' },
  { pattern: /^frontend\/src\/data\/serializers\//, layer: 'serializer', label: 'Serializer' },
  { pattern: /^frontend\/src\/data\/supabaseClient\.ts$/, layer: 'data_client', label: 'Data Client' },
  { pattern: /^frontend\/src\/data\/syncQueue\.ts$/, layer: 'sync_queue', label: 'Sync Queue' },

  // Frontend application layers
  { pattern: /^frontend\/src\/stores\//, layer: 'store', label: 'Store (Pinia)' },
  { pattern: /^frontend\/src\/composables\//, layer: 'composable', label: 'Composable' },
  { pattern: /^frontend\/src\/services\//, layer: 'service', label: 'Service' },
  { pattern: /^frontend\/src\/views\//, layer: 'view', label: 'View' },

  // Components: dominio primero, luego común
  { pattern: /^frontend\/src\/components\/(?!common|ui)[^/]+/, layer: 'domain_component', label: 'Domain Component' },
  { pattern: /^frontend\/src\/components\/(common|ui)\//, layer: 'shared_component', label: 'Shared Component' },
  { pattern: /^frontend\/src\/components\/[^/]+\.vue$/, layer: 'shared_component', label: 'Shared Component' },

  // Domain-specific directories (paralelos a components)
  { pattern: /^frontend\/src\/(auth|cash|clients|history|inventory|legal|pos|reports|sales|security|suppliers)\/[^/]+\.(vue|ts)$/, layer: 'domain_module', label: 'Domain Module' },

  // Infrastructure
  { pattern: /^frontend\/src\/router\//, layer: 'router', label: 'Router' },
  { pattern: /^frontend\/src\/lib\//, layer: 'library', label: 'Library' },
  { pattern: /^frontend\/src\/workers\//, layer: 'worker', label: 'Web Worker' },

  // Types & utilities
  { pattern: /^frontend\/src\/types\//, layer: 'type_definition', label: 'Type Definition' },
  { pattern: /^frontend\/src\/utils\//, layer: 'utility', label: 'Utility' },
  { pattern: /^frontend\/src\/common\//, layer: 'common', label: 'Common' },

  // Test & mock files
  { pattern: /^frontend\/src\/__tests__\//, layer: 'test', label: 'Test' },
  { pattern: /^frontend\/src\/mocks\//, layer: 'mock', label: 'Mock' },
  { pattern: /\.spec\.(ts|vue)$/, layer: 'test', label: 'Test' },
  { pattern: /\.test\.(ts|vue)$/, layer: 'test', label: 'Test' },
  { pattern: /^frontend\/src\/architecture\//, layer: 'architecture', label: 'Architecture' },

  // Root-level src files
  { pattern: /^frontend\/src\/index\.css$/, layer: 'global_styles', label: 'Global Styles' },
  { pattern: /^frontend\/src\/init\.ts$/, layer: 'initialization', label: 'Initialization' },
  { pattern: /^frontend\/src\/vite-env\.d\.ts$/, layer: 'type_definition', label: 'Type Definition' },

  // Entry points
  { pattern: /^frontend\/src\/main\.(ts|js)$/, layer: 'entry_point', label: 'Entry Point' },
  { pattern: /^frontend\/src\/app\.vue$/i, layer: 'root_component', label: 'Root Component' },
];

// ─── Utilidades ───

function classify(filepath) {
  for (const rule of LAYER_RULES) {
    if (rule.pattern.test(filepath)) {
      return rule.layer;
    }
  }
  return 'unclassified';
}

function getLayerLabel(layer) {
  const rule = LAYER_RULES.find(r => r.layer === layer);
  return rule ? rule.label : 'Unclassified';
}

/**
 * Extrae la primera línea de JSDoc o comentario significativo de un archivo.
 * Omite si no hay descripción clara.
 */
function extractDescription(content) {
  // JSDoc block al inicio del archivo
  const jsdocMatch = content.match(/\/\*\*\s*\n(?:\s*\*[\s\S]*?\n)?\s*\*\s*(.+?)\s*\*\//);
  if (jsdocMatch) {
    const desc = jsdocMatch[1]
      .replace(/^\s*\*\s?/gm, '')
      .replace(/\n+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
    if (desc && desc.length > 10) return desc;
  }

  // Primer comentario de bloque (/* ... */)
  const blockComment = content.match(/\/\*\s*([\s\S]*?)\s*\*\//);
  if (blockComment) {
    const desc = blockComment[1]
      .replace(/^\s*\*\s?/gm, '')
      .replace(/\n+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
    if (desc && desc.length > 10) return desc;
  }

  return undefined;
}

/**
 * Detecta exports principales del archivo (para nodes con múltiples exports).
 */
function extractExports(content, ext) {
  const exports = [];

  if (ext === '.vue') {
    // Vue SFC: el componente es el export principal
    exports.push({ name: path.basename(content.filename || ''), kind: 'component' });
  } else {
    // default export
    const defaultMatch = content.match(/export\s+default\s+(?:async\s+)?(?:function\s+)?(\w+)/);
    if (defaultMatch) {
      exports.push({ name: defaultMatch[1], kind: 'default' });
    }
    // named exports
    const namedMatches = content.matchAll(/export\s+(?:const|function|class|interface|type|enum)\s+(\w+)/g);
    for (const m of namedMatches) {
      exports.push({ name: m[1], kind: 'named' });
    }
  }

  return exports;
}

// ─── Escaneo ───

function scanDir(dir, prefix = '') {
  const files = [];
  if (!fs.existsSync(dir)) return files;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    const relPath = path.join(prefix, entry.name);

    if (entry.isDirectory()) {
      // Saltar node_modules y directorios ocultos
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      files.push(...scanDir(fullPath, relPath));
    } else if (entry.isFile()) {
      files.push({ fullPath, relPath });
    }
  }
  return files;
}

console.log('Scanning frontend/src/...');
const frontendFiles = scanDir(path.resolve(ROOT, 'frontend', 'src'), 'frontend/src');

console.log('Scanning supabase/migrations/...');
const migrationFiles = scanDir(path.resolve(ROOT, 'supabase', 'migrations'), 'supabase/migrations');

// También escanear supabase/functions si existe
const funcFiles = [];
const funcDir = path.resolve(ROOT, 'supabase', 'functions');
if (fs.existsSync(funcDir)) {
  console.log('Scanning supabase/functions/...');
  funcFiles.push(...scanDir(funcDir, 'supabase/functions'));
}

const allFiles = [...frontendFiles, ...migrationFiles, ...funcFiles];

// ─── Procesamiento ───

const nodes = [];
const layerCounts = {};
const unclassified = [];

for (const { fullPath, relPath } of allFiles) {
  // Normalizar a forward slashes ANTES de clasificar (Windows usa \)
  const normalizedPath = relPath.replace(/\\/g, '/');
  const layer = classify(normalizedPath);
  const ext = path.extname(normalizedPath);
  const content = fs.readFileSync(fullPath, 'utf-8');

  const description = extractDescription(content);
  const exports = extractExports(content, ext);

  const node = {
    id: normalizedPath,
    layer,
    layer_label: getLayerLabel(layer),
    path: normalizedPath,
    type: ext === '.vue' ? 'vue_sfc' : ext === '.ts' ? 'typescript' : ext === '.sql' ? 'sql' : 'other',
    size_bytes: fs.statSync(fullPath).size,
    exports: exports.length > 0 ? exports : undefined,
  };

  if (description) {
    node.description = description;
  }

  nodes.push(node);

  // Conteo por capa
  layerCounts[layer] = (layerCounts[layer] || 0) + 1;

  if (layer === 'unclassified') {
    unclassified.push(normalizedPath);
  }
}

// ─── Salida ───

const nodesOutput = {
  generated_at: new Date().toISOString(),
  total_nodes: nodes.length,
  layers: layerCounts,
  unclassified: unclassified.length > 0 ? unclassified : undefined,
  nodes,
};

const classificationOutput = {
  generated_at: new Date().toISOString(),
  total_files: nodes.length,
  layer_summary: Object.entries(layerCounts)
    .map(([layer, count]) => ({ layer, label: getLayerLabel(layer), count }))
    .sort((a, b) => b.count - a.count),
  unclassified_files: unclassified,
  rules_count: LAYER_RULES.length,
};

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'nodes.json'), JSON.stringify(nodesOutput, null, 2));
fs.writeFileSync(path.join(OUT, 'layer-classification.json'), JSON.stringify(classificationOutput, null, 2));

console.log(`\n✅ Extracted ${nodes.length} nodes across ${Object.keys(layerCounts).length} layers`);
console.log(`   Layer distribution:`);
for (const [layer, count] of Object.entries(layerCounts).sort((a, b) => b[1] - a[1])) {
  console.log(`   - ${getLayerLabel(layer)}: ${count}`);
}

if (unclassified.length > 0) {
  console.log(`\n⚠️  ${unclassified.length} unclassified files:`);
  for (const f of unclassified) {
    console.log(`    - ${f}`);
  }
} else {
  console.log(`\n✅ All files classified (coverage = 100%)`);
}

console.log(`\nOutput: ${path.join(OUT, 'nodes.json')}`);
console.log(`Output: ${path.join(OUT, 'layer-classification.json')}`);
