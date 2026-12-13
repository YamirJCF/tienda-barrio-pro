#!/usr/bin/env node
// compare-blind-verifier.mjs — Fase 6 (Criterio #6): comparación mecánica de la
// salida de la sesión ciega (blind-verifier-output.json) contra edges.json.
//
// Regla estricta del plan: toda arista real encontrada por el verificador ciego
// que falte en edges.json es un FALLO (missing_in_edges > 0 → exit 1).
//
// Matching por (archivo fuente, línea, categoría):
//   - matched_exact: existe arista de la categoría en la misma línea.
//   - matched_near:  existe arista de la categoría a ±TOLERANCE líneas
//                    (llamadas/imports multilínea); se lista para revisión.
//   - missing:       sin coincidencia → FALLO.
// Recall informativo (no gate): aristas de las categorías ciegas de edges.json
// que la sesión ciega no reportó, por archivo.
//
// Salida: docs/architecture/blind-verification-report.json

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.join(ROOT, 'docs', 'architecture');

const TOLERANCE = 3; // líneas de tolerancia para statements multilínea/encadenados

const CATEGORY_KINDS = {
  import_static: ['static'],
  import_type_only: ['type_only', 'type-only'],
  import_dynamic: ['dynamic'],
  store_use: ['store_use', 'store-use'],
  supabase_rpc: ['supabase_rpc', 'supabase-rpc'],
  supabase_from: ['supabase_from', 'supabase-from'],
  local_storage: ['local_storage', 'local-storage'],
  indexeddb: ['indexeddb'],
  sync_queue: ['sync_queue', 'sync-queue'],
};
const ALL_KINDS = [...new Set(Object.values(CATEGORY_KINDS).flat())];
const kindToCategory = (k) => Object.keys(CATEGORY_KINDS).find((c) => CATEGORY_KINDS[c].includes(k)) || null;

const input = JSON.parse(fs.readFileSync(path.join(OUT, 'blind-sample-input.json'), 'utf8'));
const blind = JSON.parse(fs.readFileSync(path.join(OUT, 'blind-verifier-output.json'), 'utf8'));
const edges = JSON.parse(fs.readFileSync(path.join(OUT, 'edges.json'), 'utf8'));

const evidenceLine = (ev) => {
  const m = /:(\d+)$/.exec(ev || '');
  return m ? Number(m[1]) : null;
};

// Cobertura exacta de los 10 archivos de la muestra
const inputFiles = input.files;
const blindFiles = (blind.files || []).map((f) => f.path);
const filesMissing = inputFiles.filter((f) => !blindFiles.includes(f));
const filesExtra = blindFiles.filter((f) => !inputFiles.includes(f));

// Índice de aristas por archivo fuente
const byFile = new Map();
for (const e of edges.edges) {
  if (!byFile.has(e.source)) byFile.set(e.source, []);
  byFile.get(e.source).push(e);
}

let totalFindings = 0;
let matchedExact = 0;
let matchedNear = 0;
const missing = [];
const nearDetails = [];

for (const bf of blind.files || []) {
  const fileEdges = byFile.get(bf.path) || [];
  for (const f of bf.findings || []) {
    totalFindings++;
    const kinds = CATEGORY_KINDS[f.category];
    if (!kinds) {
      missing.push({ file: bf.path, line: f.line, category: f.category, reference: f.reference, reason: 'categoría desconocida' });
      continue;
    }
    const candidates = fileEdges.filter((e) => kinds.includes(e.kind));
    const exact = candidates.find((e) => evidenceLine(e.evidence) === f.line);
    if (exact) { matchedExact++; continue; }
    const near = candidates.find((e) => {
      const ln = evidenceLine(e.evidence);
      return ln !== null && Math.abs(ln - f.line) <= TOLERANCE;
    });
    if (near) {
      matchedNear++;
      nearDetails.push({ file: bf.path, line: f.line, category: f.category, reference: f.reference, matched_evidence: near.evidence, matched_kind: near.kind });
      continue;
    }
    missing.push({
      file: bf.path,
      line: f.line,
      category: f.category,
      reference: f.reference,
      reason: `sin arista ${f.category} en líneas ${Math.max(1, f.line - TOLERANCE)}..${f.line + TOLERANCE}`,
    });
  }
}

// Recall informativo: aristas "ciegas" de edges.json no reportadas por la sesión
const recall = {};
let recallTotalEdges = 0;
let recallTotalMissed = 0;
for (const file of inputFiles) {
  const bf = (blind.files || []).find((x) => x.path === file);
  const blindLines = new Map(); // categoría -> [líneas]
  for (const f of bf?.findings || []) {
    if (!blindLines.has(f.category)) blindLines.set(f.category, []);
    blindLines.get(f.category).push(f.line);
  }
  const fileEdges = (byFile.get(file) || []).filter((e) => ALL_KINDS.includes(e.kind));
  const missed = [];
  for (const e of fileEdges) {
    const cat = kindToCategory(e.kind);
    const ln = evidenceLine(e.evidence);
    const lines = blindLines.get(cat) || [];
    if (!lines.some((bl) => Math.abs(bl - ln) <= TOLERANCE)) {
      missed.push({ kind: e.kind, evidence: e.evidence });
    }
  }
  recall[file] = { edges_ciegas_en_edges_json: fileEdges.length, no_reportadas_por_ciego: missed.length, detalle: missed };
  recallTotalEdges += fileEdges.length;
  recallTotalMissed += missed.length;
}

const report = {
  seed: input.seed,
  sample_source: 'docs/architecture/blind-sample-input.json',
  blind_output_source: 'docs/architecture/blind-verifier-output.json',
  edges_source: 'docs/architecture/edges.json',
  tolerance_lines: TOLERANCE,
  files_expected: inputFiles.length,
  files_covered_by_blind: blindFiles.length,
  files_missing_from_blind: filesMissing,
  files_extra_in_blind: filesExtra,
  blind_findings_total: totalFindings,
  matched_exact: matchedExact,
  matched_near: matchedNear,
  missing_in_edges: missing.length,
  missing_details: missing,
  near_details: nearDetails,
  recall_informativo: {
    aristas_ciegas_total: recallTotalEdges,
    no_reportadas_por_ciego: recallTotalMissed,
    recall_pct: recallTotalEdges === 0 ? 100 : Number((((recallTotalEdges - recallTotalMissed) / recallTotalEdges) * 100).toFixed(2)),
    por_archivo: recall,
  },
  gate: missing.length === 0 && filesMissing.length === 0 && filesExtra.length === 0
    ? 'OK — missing_in_edges === 0'
    : `FALLO — missing=${missing.length} filesMissing=${filesMissing.length} filesExtra=${filesExtra.length}`,
};

const outPath = path.join(OUT, 'blind-verification-report.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
console.log(`blind-verification-report.json escrito`);
console.log(`  hallazgos ciegos: ${totalFindings} (exactos=${matchedExact}, cercanos=${matchedNear})`);
console.log(`  missing_in_edges: ${missing.length}`);
console.log(`  recall informativo: ${recallTotalEdges - recallTotalMissed}/${recallTotalEdges} (${report.recall_informativo.recall_pct}%)`);
console.log(`  gate: ${report.gate}`);
if (missing.length) {
  console.log('DETALLE DE FALTANTES:');
  for (const m of missing) console.log(`  ${m.file}:${m.line} [${m.category}] ${m.reference} — ${m.reason}`);
}
process.exit(report.gate.startsWith('OK') ? 0 : 1);