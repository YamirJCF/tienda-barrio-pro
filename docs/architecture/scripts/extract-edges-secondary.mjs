#!/usr/bin/env node
/**
 * extract-edges-secondary.mjs — Segunda extracción independiente de aristas con AST real.
 *
 * Herramienta distinta a extract-edges.mjs (regex):
 *   - @vue/compiler-sfc (parse) para bloques <script> y <script setup> en .vue
 *   - ts-morph (AST TypeScript) para ImportDeclaration, ExportDeclaration y CallExpression(import())
 *
 * Compara las aristas internas (source -> resolved, kind) contra docs/architecture/edges.json
 * y genera docs/architecture/edges-secondary-check.json.
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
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
const OUT = path.resolve(ROOT, 'docs', 'architecture', 'edges-secondary-check.json');

const require = createRequire(import.meta.url);
const { Project, SyntaxKind } = require(path.join(ROOT, 'frontend', 'node_modules', 'ts-morph'));
const { parse: parseSfc } = require(path.join(ROOT, 'frontend', 'node_modules', '@vue/compiler-sfc'));

const norm = (p) => p.replace(/\\/g, '/');
const toRel = (abs) => {
  const na = norm(abs);
  const nr = norm(ROOT) + '/';
  return na.startsWith(nr) ? na.slice(nr.length) : na;
};

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.git') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx|js|vue)$/i.test(e.name)) out.push(full);
  }
  return out.sort();
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function resolveInternal(spec, fromFile) {
  const clean = spec.split('?')[0];
  let base;
  if (clean.startsWith('@/')) {
    base = path.join(FRONTEND_SRC, clean.slice(2));
  } else if (clean.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), clean);
  } else {
    return null;
  }
  const exts = ['', '.ts', '.tsx', '.js', '.vue', '/index.ts', '/index.tsx', '/index.js'];
  for (const ext of exts) {
    const cand = base + ext;
    if (isFile(cand)) return toRel(cand);
  }
  return null;
}

const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
const files = walk(FRONTEND_SRC);
const extracted = [];

for (const abs of files) {
  const rel = toRel(abs);
  const raw = fs.readFileSync(abs, 'utf8');
  const blocks = [];

  if (abs.endsWith('.vue')) {
    const { descriptor } = parseSfc(raw, { filename: abs });
    if (descriptor.script?.content) {
      blocks.push({ code: descriptor.script.content, offsetLine: (descriptor.script.loc.start.line || 1) - 1, lang: descriptor.script.lang || 'js' });
    }
    if (descriptor.scriptSetup?.content) {
      blocks.push({ code: descriptor.scriptSetup.content, offsetLine: (descriptor.scriptSetup.loc.start.line || 1) - 1, lang: descriptor.scriptSetup.lang || 'js' });
    }
  } else {
    blocks.push({ code: raw, offsetLine: 0, lang: abs.endsWith('.js') ? 'js' : 'ts' });
  }

  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];
    const sf = project.createSourceFile(`${rel}#${bi}.${b.lang === 'js' ? 'js' : 'ts'}`, b.code, { overwrite: true });

    for (const imp of sf.getImportDeclarations()) {
      const spec = imp.getModuleSpecifierValue();
      const kind = imp.isTypeOnly() ? 'type-only' : 'static';
      const line = imp.getStartLineNumber() + b.offsetLine;
      const isInt = spec.startsWith('.') || spec.startsWith('@/');
      const resolved = isInt ? resolveInternal(spec, abs) : null;
      extracted.push({ source: rel, specifier: spec, kind, is_internal: isInt, resolved, evidence: `${rel}:${line}` });
    }

    for (const exp of sf.getExportDeclarations()) {
      const spec = exp.getModuleSpecifierValue();
      if (!spec) continue;
      const kind = exp.isTypeOnly() ? 'type-only' : 'static';
      const line = exp.getStartLineNumber() + b.offsetLine;
      const isInt = spec.startsWith('.') || spec.startsWith('@/');
      const resolved = isInt ? resolveInternal(spec, abs) : null;
      extracted.push({ source: rel, specifier: spec, kind, is_internal: isInt, resolved, evidence: `${rel}:${line}` });
    }

    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (call.getExpression().getKind() !== SyntaxKind.ImportKeyword) continue;
      const arg = call.getArguments()[0];
      if (!arg || !arg.isKind(SyntaxKind.StringLiteral)) continue;
      const spec = arg.getLiteralValue();
      const line = call.getStartLineNumber() + b.offsetLine;
      const isInt = spec.startsWith('.') || spec.startsWith('@/');
      const resolved = isInt ? resolveInternal(spec, abs) : null;
      extracted.push({ source: rel, specifier: spec, kind: 'dynamic', is_internal: isInt, resolved, evidence: `${rel}:${line}` });
    }
  }
}

const edgesJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'architecture', 'edges.json'), 'utf8'));
const primaryInternal = new Set(
  edgesJson.edges
    .filter((e) => e.is_internal && e.resolved)
    .map((e) => `${e.source}|${e.resolved}|${e.kind === 'type_only' ? 'type-only' : e.kind}`)
);
const secondaryInternal = new Set(
  extracted
    .filter((e) => e.is_internal && e.resolved)
    .map((e) => `${e.source}|${e.resolved}|${e.kind}`)
);

const onlyInPrimary = [...primaryInternal].filter((k) => !secondaryInternal.has(k)).sort();
const onlyInSecondary = [...secondaryInternal].filter((k) => !primaryInternal.has(k)).sort();
const unresolvedInternal = extracted.filter((e) => e.is_internal && !e.resolved);

const report = {
  generated_at: GENERATED_AT,
  tool: '@vue/compiler-sfc + ts-morph',
  files_scanned: files.length,
  summary: {
    total_extracted: extracted.length,
    internal_resolved_unique: secondaryInternal.size,
    primary_internal_unique: primaryInternal.size,
    only_in_primary: onlyInPrimary.length,
    only_in_secondary: onlyInSecondary.length,
    unresolved_internal: unresolvedInternal.length,
    exact_match_internal: onlyInPrimary.length === 0 && onlyInSecondary.length === 0,
  },
  only_in_primary: onlyInPrimary,
  only_in_secondary: onlyInSecondary,
  unresolved_internal: unresolvedInternal,
};

fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
console.log(
  `edges-secondary-check.json escrito (${report.tool}): ${files.length} archivos, ${extracted.length} aristas, únicas internas=${secondaryInternal.size} vs primaria=${primaryInternal.size}, solo_primaria=${onlyInPrimary.length}, solo_secundaria=${onlyInSecondary.length}`
);
