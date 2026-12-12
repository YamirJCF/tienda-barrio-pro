#!/usr/bin/env node
/**
 * measure-coverage.mjs — Medición de cobertura del extractor de aristas
 *
 * Selecciona una muestra ALEATORIA DETERMINISTA (semilla fija) de 10
 * archivos fuente, extrae sus imports con un parser independiente
 * (distinto del line-by-line de extract-edges.mjs: escaneo global de
 * `from '...'` e `import('...')` sobre el contenido, con extracción
 * previa de bloques <script> en .vue), y compara contra edges.json.
 *
 * Salida: docs/architecture/coverage-check.json
 * Idempotente: misma semilla → misma muestra → mismo resultado.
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
const OUT = path.resolve(ROOT, 'docs', 'architecture');
const SRC = path.resolve(ROOT, 'frontend', 'src');

const SEED = 20261211; // semilla fija para reproducibilidad
const SAMPLE_SIZE = 10;

// ─── PRNG determinista (mulberry32) ───
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

// ─── Recolección de archivos fuente (mismo criterio que extract-edges.mjs) ───
function collectSourceFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      files.push(...collectSourceFiles(full));
    } else if (['.ts', '.tsx', '.vue'].includes(path.extname(entry.name))) {
      files.push(full);
    }
  }
  return files;
}

// ─── Parser independiente de imports ───
// Estrategia distinta a extract-edges.mjs:
//   1. En .vue, aislar el contenido de los bloques <script>.
//   2. Escaneo GLOBAL (no por línea) de:
//      - estáticos/type-only:  import [type] ... from 'spec'  |  import 'spec'
//      - dinámicos:            import('spec')
function extractImportsIndependent(file) {
  let content = fs.readFileSync(file, 'utf8');

  if (path.extname(file) === '.vue') {
    const blocks = [];
    const re = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g;
    let m;
    while ((m = re.exec(content)) !== null) blocks.push(m[1]);
    content = blocks.join('\n');
  }

  const found = [];

  // Estáticos y type-only: cualquier `import ... from 'spec'` o `import 'spec'`
  const staticRe = /\bimport\s+(?:type\s+)?(?:[^'";]*?\bfrom\s+)?['"]([^'"]+)['"]/g;
  let sm;
  while ((sm = staticRe.exec(content)) !== null) {
    // Excluir falsos positivos de `import(...)` capturados por el regex anterior:
    // si el match viene seguido de '(', se omite (lo cubre el dinámico).
    const afterQuote = content.slice(sm.index + sm[0].length, sm.index + sm[0].length + 1);
    if (afterQuote === '(') continue;
    const isTypeOnly = /\bimport\s+type\b/.test(sm[0]);
    found.push({ specifier: sm[1], kind: isTypeOnly ? 'type-only' : 'static' });
  }

  // Dinámicos: import('spec')
  const dynRe = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  let dm;
  while ((dm = dynRe.exec(content)) !== null) {
    found.push({ specifier: dm[1], kind: 'dynamic' });
  }

  // Dedupe por specificador (la comparación con edges.json es por par fuente+target)
  const seen = new Set();
  return found.filter((f) => {
    if (seen.has(f.specifier)) return false;
    seen.add(f.specifier);
    return true;
  });
}

// ─── Muestra aleatoria determinista ───
const allFiles = collectSourceFiles(SRC).map(rel).sort();
const rand = mulberry32(SEED);
const sampleIdx = new Set();
while (sampleIdx.size < Math.min(SAMPLE_SIZE, allFiles.length)) {
  sampleIdx.add(Math.floor(rand() * allFiles.length));
}
const sample = [...sampleIdx].sort((a, b) => a - b).map((i) => allFiles[i]);

// ─── edges.json como referencia ───
const edgesDoc = JSON.parse(fs.readFileSync(path.join(OUT, 'edges.json'), 'utf8'));
const edgeSet = new Set(edgesDoc.edges.map((e) => `${e.source}||${e.target_module}`));

// ─── Comparación ───
const results = [];
let totalImports = 0;
let totalMissing = 0;

for (const file of sample) {
  const imports = extractImportsIndependent(path.resolve(ROOT, file));
  const missing = imports.filter((imp) => !edgeSet.has(`${file}||${imp.specifier}`));
  totalImports += imports.length;
  totalMissing += missing.length;
  results.push({
    file,
    imports_extracted: imports.length,
    kinds: imports.reduce((acc, i) => ((acc[i.kind] = (acc[i.kind] || 0) + 1), acc), {}),
    missing_in_edges_json: missing.map((m) => ({ specifier: m.specifier, kind: m.kind })),
    match: missing.length === 0,
  });
}

const coverage = totalImports === 0 ? 1 : (totalImports - totalMissing) / totalImports;

const output = {
  generated_at: GENERATED_AT,
  method: {
    script: 'docs/architecture/scripts/measure-coverage.mjs',
    seed: SEED,
    sampling: `aleatoria determinista (mulberry32) de ${SAMPLE_SIZE} archivos sobre ${allFiles.length}`,
    parser: 'independiente: escaneo global de `from ...` e `import(...)`, con aislamiento de bloques <script> en .vue',
    comparison: 'par (source, target_module) contra edges.json',
  },
  summary: {
    sample_size: sample.length,
    total_imports_extracted: totalImports,
    total_missing: totalMissing,
    coverage_ratio: Number(coverage.toFixed(4)),
  },
  results,
};

fs.writeFileSync(path.join(OUT, 'coverage-check.json'), JSON.stringify(output, null, 2) + '\n');

console.log(`coverage-check.json: ${totalImports - totalMissing}/${totalImports} imports presentes en edges.json (${(coverage * 100).toFixed(1)}%)`);
for (const r of results) {
  const status = r.match ? 'OK' : `FALTAN ${r.missing_in_edges_json.length}`;
  console.log(`  ${status.padEnd(12)} ${r.file} (${r.imports_extracted} imports)`);
  for (const m of r.missing_in_edges_json) {
    console.log(`      → faltante: ${m.specifier} [${m.kind}]`);
  }
}