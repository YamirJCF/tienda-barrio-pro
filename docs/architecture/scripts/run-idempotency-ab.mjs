#!/usr/bin/env node
// run-idempotency-ab.mjs — Fase 7 (Criterio #4): prueba de idempotencia real.
//
// Ejecuta el pipeline de generación COMPLETO (Corrida A), captura el SHA-256 de
// todos los artefactos de docs/architecture/, lo ejecuta de nuevo (Corrida B),
// captura de nuevo y compara byte-a-byte. Cualquier diferencia = FALLO (exit 1).
//
// El pipeline excluye los pasos de registro/compromiso (build-manifest y
// verify-architecture-map): el manifiesto es el registro derivado que guarda el
// resultado de esta prueba, no un artefacto de generación. manifest.json e
// idempotency-check.json se excluyen de la instantánea (son el registro y la
// salida de esta propia prueba).
//
// Salida determinista (sin timestamp propio): docs/architecture/idempotency-check.json

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.join(ROOT, 'docs', 'architecture');

// Pipeline de generación (orden canónico = commands_executed sin build-manifest/verify).
const PIPELINE = [
  'node docs/architecture/scripts/extract-nodes.mjs',
  'node docs/architecture/scripts/extract-backend.mjs --docker-container supabase_db_prueba',
  'node docs/architecture/scripts/extract-edges.mjs',
  'node docs/architecture/scripts/extract-runtime-edges.mjs',
  'node docs/architecture/scripts/extract-edges-secondary.mjs',
  'node docs/architecture/scripts/extract-persistence.mjs',
  'node docs/architecture/scripts/measure-coverage.mjs',
  'node docs/architecture/scripts/verify-edge-sample.mjs',
  'node docs/architecture/scripts/gen-diagrams.mjs',
  'node docs/architecture/scripts/build-write-path-matrix.mjs --generate',
  'node docs/architecture/scripts/build-write-path-matrix.mjs --verify',
  'node docs/architecture/scripts/cycles-by-component.mjs',
  'node docs/architecture/scripts/extract-findings.mjs',
  'node docs/architecture/scripts/gen-persistence-md.mjs',
  'node docs/architecture/scripts/select-blind-sample.mjs',
  'node docs/architecture/scripts/compare-blind-verifier.mjs',
];

const EXCLUDE_FROM_SNAPSHOT = new Set(['manifest.json', 'idempotency-check.json']);

function renderDiagrams() {
  const dir = path.join(OUT, 'diagrams');
  const mmds = fs.readdirSync(dir).filter((f) => f.endsWith('.mmd')).sort();
  for (const f of mmds) {
    const mmd = path.join(dir, f);
    const svg = path.join(dir, f.replace(/\.mmd$/, '.svg'));
    execSync(`mmdc -i "${mmd}" -o "${svg}" -b transparent`, { cwd: ROOT, encoding: 'utf8' });
  }
}

function snapshot() {
  const result = {};
  function walk(dir, relBase) {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (!EXCLUDE_FROM_SNAPSHOT.has(entry.name)) {
        const buf = fs.readFileSync(full);
        result[rel] = crypto.createHash('sha256').update(buf).digest('hex');
      }
    }
  }
  walk(OUT, '');
  return result;
}

function runPipeline() {
  for (const cmd of PIPELINE) {
    execSync(cmd, { cwd: ROOT, encoding: 'utf8' });
  }
  renderDiagrams();
}

// ─── Corrida A ───
runPipeline();
const hashA = snapshot();

// ─── Corrida B ───
runPipeline();
const hashB = snapshot();

// ─── Comparación byte-a-byte ───
const allKeys = [...new Set([...Object.keys(hashA), ...Object.keys(hashB)])].sort();
const diffs = [];
for (const k of allKeys) {
  const inA = k in hashA;
  const inB = k in hashB;
  if (inA && !inB) diffs.push({ file: k, type: 'only_in_A' });
  else if (!inA && inB) diffs.push({ file: k, type: 'only_in_B' });
  else if (hashA[k] !== hashB[k]) diffs.push({ file: k, type: 'content_differs' });
}

const result = {
  method: 'pipeline de generación completo ejecutado dos veces (Corrida A y B); SHA-256 de todos los artefactos de docs/architecture/ (excluye manifest.json e idempotency-check.json) comparados byte-a-byte',
  runs: 2,
  checked_files: allKeys.length,
  identical_byte_for_byte: diffs.length === 0,
  diffs,
};

fs.writeFileSync(path.join(OUT, 'idempotency-check.json'), JSON.stringify(result, null, 2) + '\n');
console.log(`idempotency-check.json: checked_files=${result.checked_files} identical=${result.identical_byte_for_byte} diffs=${diffs.length}`);
if (diffs.length > 0) {
  console.log('DIFERENCIAS (FALLO de idempotencia):');
  for (const d of diffs) console.log(`  ${d.type}: ${d.file}`);
}
process.exit(result.identical_byte_for_byte ? 0 : 1);