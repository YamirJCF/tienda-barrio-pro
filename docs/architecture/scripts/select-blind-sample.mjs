#!/usr/bin/env node
// select-blind-sample.mjs — Fase 6 (Muro M9): selección determinista y ciega
// de 10 archivos de producción de frontend/src/ para la sesión verificadora
// independiente. Semilla fija documentada: 20261212.
//
// Método:
//  1. Candidatos: nodos de nodes.json con path bajo frontend/src/, excluyendo
//     tests (__tests__/.test./.spec.) y las capas test/supabase_migration.
//  2. Prioridad: una selección por capa en ['view','store','repository',
//     'composable','service'] (mezcla .vue/.ts de capas funcionales clave).
//  3. Relleno: round-robin alfabético por las capas restantes, una por capa.
//  4. Dentro de cada capa: lista ordenada por path y luego barajada con el
//     PRNG mulberry32(semilla) — determinista para una semilla fija.
//
// Salida: docs/architecture/blind-sample-input.json (semilla + 10 rutas).
// Idempotente: la misma semilla produce la misma lista.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SEED = 20261212;
const TOTAL = 10;
const PRIORITY = ['view', 'store', 'repository', 'composable', 'service'];

// PRNG determinista (mulberry32)
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rnd) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const nodes = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/architecture/nodes.json'), 'utf8'));
const candidates = nodes.nodes.filter(
  (n) =>
    n.path.startsWith('frontend/src/') &&
    n.layer !== 'test' &&
    n.layer !== 'supabase_migration' &&
    n.layer !== 'unclassified' &&
    !n.path.includes('__tests__') &&
    !n.path.includes('.test.') &&
    !n.path.includes('.spec.')
);

const byLayer = new Map();
for (const n of candidates) {
  if (!byLayer.has(n.layer)) byLayer.set(n.layer, []);
  byLayer.get(n.layer).push(n.path);
}
for (const arr of byLayer.values()) arr.sort((a, b) => a.localeCompare(b));

const rnd = mulberry32(SEED);
const selected = [];
const usedLayers = new Set();

// Paso 1: una selección por capa prioritaria (orden fijo PRIORITY).
for (const layer of PRIORITY) {
  const paths = byLayer.get(layer);
  if (!paths || paths.length === 0) throw new Error(`capa prioritaria sin candidatos: ${layer}`);
  const shuffled = shuffle(paths, rnd);
  selected.push(shuffled[0]);
  usedLayers.add(layer);
}

// Paso 2: relleno round-robin alfabético por capas restantes (una por capa).
const rest = [...byLayer.keys()].filter((l) => !usedLayers.has(l)).sort();
for (const layer of rest) {
  if (selected.length >= TOTAL) break;
  const shuffled = shuffle(byLayer.get(layer), rnd);
  selected.push(shuffled[0]);
}

if (selected.length !== TOTAL) {
  throw new Error(`se obtuvieron ${selected.length} archivos, se requieren ${TOTAL}`);
}
const unique = new Set(selected);
if (unique.size !== TOTAL) throw new Error('duplicados en la selección');

const hasVue = selected.some((p) => p.endsWith('.vue'));
const hasTs = selected.some((p) => p.endsWith('.ts'));
if (!hasVue || !hasTs) throw new Error(`mezcla .vue/.ts requerida (vue=${hasVue}, ts=${hasTs})`);

const out = {
  seed: SEED,
  method: 'mulberry32(seed) por capa; 1 por capa prioritaria (view/store/repository/composable/service) + round-robin alfabético',
  total: TOTAL,
  files: selected,
};
const outPath = path.join(ROOT, 'docs/architecture/blind-sample-input.json');
fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n');
console.log(`blind-sample-input.json escrito: ${TOTAL} archivos (seed=${SEED})`);
for (const p of selected) console.log('  ' + p);