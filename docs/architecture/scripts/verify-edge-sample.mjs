#!/usr/bin/env node
/**
 * verify-edge-sample.mjs — Verificación de muestra de 30 aristas
 *
 * Selecciona una muestra determinista (20 aristas internas + 10 externas)
 * de docs/architecture/edges.json y verifica cada una contra el código real:
 *   1. La línea de evidencia existe y contiene el import esperado.
 *   2. Para aristas internas: el target resuelto existe en nodes.json.
 *   3. Para aristas externas: el módulo aparece literalmente en la línea.
 *
 * Salida: docs/architecture/edge-verification.json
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

const edgesDoc = JSON.parse(fs.readFileSync(path.join(OUT, 'edges.json'), 'utf8'));
const nodesDoc = JSON.parse(fs.readFileSync(path.join(OUT, 'nodes.json'), 'utf8'));
const nodeIds = new Set(nodesDoc.nodes.map((n) => n.id));

const internal = edgesDoc.edges.filter((e) => e.is_internal);
const external = edgesDoc.edges.filter((e) => e.is_external);

// Muestra determinista: stride uniforme dentro de cada grupo
function sample(arr, n) {
  const stride = arr.length / n;
  const picked = [];
  const seen = new Set();
  for (let i = 0; i < n; i++) {
    let idx = Math.floor(i * stride);
    while (seen.has(idx) && idx < arr.length - 1) idx++;
    seen.add(idx);
    picked.push(arr[idx]);
  }
  return picked;
}

const sampleEdges = [...sample(internal, 20), ...sample(external, 10)];

const fileLineCache = new Map();
function getLine(file, lineNo) {
  const key = `${file}:${lineNo}`;
  if (fileLineCache.has(key)) return fileLineCache.get(key);
  const abs = path.resolve(ROOT, file);
  let value = null;
  if (fs.existsSync(abs)) {
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    value = lines[lineNo - 1] ?? null;
  }
  fileLineCache.set(key, value);
  return value;
}

// Bloque de declaración para imports multi-línea: desde la línea de evidencia
// hasta la primera línea que contiene `from '<spec>'` (inclusive), tope 30
// líneas para no sobre-relajar. Si no aparece `from '`, el bloque se limita a
// la propia línea de evidencia (los imports de efectos `import 'x'` traen el
// specificador en su propia línea y nunca llegan al fallback).
function statementBlock(file, startLine) {
  const lines = [];
  for (let i = startLine; i < startLine + 30; i++) {
    const l = getLine(file, i);
    if (l === null || l === undefined) break;
    lines.push(l);
    if (/\bfrom\s*['"]/.test(l)) break;
  }
  if (lines.length === 0) return '';
  return lines.join('\n');
}

const results = [];
let pass = 0;
let fail = 0;

for (const edge of sampleEdges) {
  const checks = [];
  let ok = true;

  // Check 1: línea de evidencia existe
  const line = getLine(edge.source, edge.source_line);
  checks.push({
    name: 'evidence_line_exists',
    pass: line !== null && line !== undefined,
    detail: line !== null && line !== undefined ? undefined : `no se pudo leer ${edge.source}:${edge.source_line}`,
  });
  if (line === null || line === undefined) ok = false;

  if (line) {
    // Check 2: la línea contiene el módulo objetivo
    // (fallback multi-línea: el specificador puede estar en la línea `from '..."`
    // de una declaración que inicia en la línea de evidencia)
    const target = edge.resolved || edge.target_module;
    const block = statementBlock(edge.source, edge.source_line);
    const targetInLine =
      line.includes(edge.target_module) ||
      (edge.resolved && line.includes(edge.resolved.replace(/^\.\.\//, '').replace(/^\.\//, ''))) ||
      block.includes(edge.target_module) ||
      (edge.resolved && block.includes(edge.resolved.replace(/^\.\.\//, '').replace(/^\.\//, '')));
    checks.push({
      name: 'target_in_evidence_line',
      pass: targetInLine,
      detail: targetInLine ? undefined : `línea no contiene '${target}'`,
      line_content: line.trim(),
    });
    if (!targetInLine) ok = false;

    // Check 3: aristas internas → target existe en nodes.json
    if (edge.is_internal && edge.resolved) {
      const resolvedNorm = edge.resolved.replace(/^\.\//, '');
      const inNodes = nodeIds.has(edge.resolved) || nodeIds.has(resolvedNorm);
      checks.push({
        name: 'internal_target_in_nodes',
        pass: inNodes,
        detail: inNodes ? undefined : `target '${edge.resolved}' no está en nodes.json`,
      });
      if (!inNodes) ok = false;
    }

    // Check 4: la línea contiene el import esperado
    if (edge.kind === 'dynamic') {
      // Aristas dinámicas: la línea debe contener `import(` y el specificador
      const dynOk = line.includes('import(') && line.includes(edge.target_module);
      checks.push({
        name: 'dynamic_import_in_line',
        pass: dynOk,
        detail: dynOk ? undefined : `la línea no contiene import( '${edge.target_module}' )`,
      });
      if (!dynOk) ok = false;
    } else if (edge.imported && edge.imported.length > 0) {
      // Normalización: el extractor puede concatener la palabra clave 'type'
      // (import type { Product } → 'typeProduct'); se prueba también sin prefijo.
      const candidates = [];
      for (const s of edge.imported) {
        const clean = s.replace(/[{}\s]/g, '').split(',')[0];
        if (!clean) continue;
        candidates.push(clean);
        if (clean.startsWith('type') && clean.length > 4) candidates.push(clean.slice(4));
      }
      // (mismo fallback multi-línea que check 2: los símbolos pueden estar en
      // líneas intermedias de una declaración multi-línea)
      const symbolOk =
        candidates.length === 0 ||
        candidates.some((sym) => line.includes(sym) || block.includes(sym));
      checks.push({
        name: 'imported_symbol_in_line',
        pass: symbolOk,
        detail: symbolOk ? undefined : `ningún símbolo importado (${candidates.join('|')}) aparece en la línea`,
      });
      if (!symbolOk) ok = false;
    }
  }

  if (ok) pass++;
  else fail++;

  results.push({
    source: edge.source,
    evidence: edge.evidence,
    target_module: edge.target_module,
    resolved: edge.resolved,
    is_internal: edge.is_internal,
    is_external: edge.is_external,
    pass: ok,
    checks,
  });
}

const output = {
  generated_at: GENERATED_AT,
  method: {
    script: 'docs/architecture/scripts/verify-edge-sample.mjs',
    sampling: 'determinista: stride uniforme; 20 aristas internas + 10 externas',
    checks: 'evidence_line_exists · target_in_evidence_line · internal_target_in_nodes · imported_symbol_in_line (static/type-only) · dynamic_import_in_line (kind=dynamic)',
    total_edges: edgesDoc.total_edges,
    sample_size: sampleEdges.length,
  },
  summary: { verified: results.length, pass, fail },
  results,
};

fs.writeFileSync(path.join(OUT, 'edge-verification.json'), JSON.stringify(output, null, 2) + '\n');
console.log(`edge-verification.json: ${pass}/${results.length} aristas verificadas OK, ${fail} fallos`);
if (fail > 0) {
  for (const r of results.filter((x) => !x.pass)) {
    console.log(`  FAIL ${r.evidence} → ${r.target_module}`);
    for (const c of r.checks.filter((c) => !c.pass)) console.log(`    - ${c.name}: ${c.detail}`);
  }
  process.exitCode = 1;
}