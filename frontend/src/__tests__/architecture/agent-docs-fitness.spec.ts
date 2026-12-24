/**
 * Guardián Mínimo de Docs de Agentes (Fase B del plan de saneamiento v2)
 * =====================================================================
 * Verificación determinista de la memoria de gobernanza de agentes:
 *   - Rutas citadas en backticks/enlaces Markdown vs `git ls-files` (PHANTOM_PATH)
 *   - Anclas de reglas (`Regla N` / `Regla N.M`) vs encabezados de `.agent/AGENTS.md` (BROKEN_RULE_ANCHOR)
 *   - Paridad de hooks de `.githooks/pre-commit` + `.agent/LOCKFILE.md` + `[LOCKFILE-APPROVED]`
 *     citados en `.agent/AGENTS.md` (MISSING_HOOK_PARITY)
 *   - Modo local (AGENT_DOCS_LOCAL=1): `GEMINI.md` — solo se verifica su **existencia**
 *     (`GuardianInternalError` si falta); la auditoría de su contenido está diferida al
 *     backlog — y `AGENTS.md` raíz (PHANTOM_PATH, IGNORED_CLAIM_COMMITTED,
 *     STALE_PACKAGE_VERSION con ámbito Frontend vs. Landing)
 *   - Documentos `documentation/` (cualquier `.md` fuera de archive) del diff (staged o contra base estricta)
 *   - En `pre-commit` (`AGENT_DOCS_STAGED=1`), tanto el corpus fijo como `.agent/AGENTS.md`,
 *     skills, `.agent/LOCKFILE.md`, `.githooks/pre-commit` y `documentation/` se leen del
 *     índice `git add` vía `git show :<path>`, nunca del working tree.
 *
 * ⚠️ ADVERTENCIA CONOCIDA (D-06 — Regla 7, alcance diferido):
 *   - Qué se decidió: No modificar `handleSimulate` en `scripts/verify-ux-governance.mjs`
 *     (líneas 904–918), que solo inyecta `fitnessContent` (`ux-fitness.spec.ts`) y no
 *     `agentDocsFitnessContent`. Por ello, ejecutar `--simulate --files .../agent-docs-fitness.spec.ts
 *     --msg "[LOCKFILE-APPROVED]" --fitness-weakened true` devuelve falso positivo de paso.
 *     La protección real anti-debilitamiento SÍ está activa en `--pre-commit` (líneas 558–560)
 *     y `--ci` (líneas 750–752).
 *   - Por qué (trade-off): Evitar abrir la protección de rama `master` (Regla 0 / Ruleset
 *     `master-1`) por un ajuste exclusivo del modo simulacro que no afecta la seguridad real.
 *   - Condición futura de revisión: Incluir `agentDocsFitnessContent` en `handleSimulate` la
 *     próxima vez que se autorice una modificación a `scripts/verify-ux-governance.mjs`.
 *
 * Principios (Regla B.1.1 del plan):
 *   - `GuardianInternalError` se lanza ante fallo de git, JSON inválido, archivo ilegible,
 *     extractor en cero o base de comparación irresoluble (Ajuste 2). NUNCA se captura
 *     para devolver 0 violaciones (cero verde silencioso).
 *   - Diff vacío con base SÍ resuelta es un resultado legítimo (0 archivos), no un error.
 *
 * Alcance del extractor de rutas (documentado, B.1.2):
 *   - Fuentes: enlaces Markdown `[texto](ruta)` y spans en backticks.
 *   - Se ignoran bloques de código cercados (``` ... ```), preserving líneas.
 *   - Exclusiones: placeholders (`<`, `>`, `*`, `[`, `]`, `…`, `...`, `..`, `xxx`),
 *     URLs `http(s)://`, anclas `#`, `mailto:`, artefactos efímeros
 *     `implementation_plan.md` / `walkthrough.md`, y refs con espacios (líneas de comando).
 *   - Rutas absolutas de disco (`C:\...`, `/Users/...`) → PHANTOM_PATH (exigen ruta relativa).
 *   - Nombres nulos (sin `/`): solo se marcan si su basename está en algún directorio
 *     archivado (ruta con segmento `archive`) y no está activo (p. ej. `task.md` tras su
 *     archivado → usar `documentation/archive/task.md`).
 *   - Rutas completas: solo se verifican si empiezan por una raíz top-level con archivos
 *     versionados (`landing/` y `deploy/` no tienen archivos en git → fuera de alcance).
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..', '..', '..');

const EPHEMERAL_ARTIFACTS = new Set(['implementation_plan.md', 'walkthrough.md']);
const PLACEHOLDER_CHARS = ['<', '>', '*', '[', ']', '\u2026'];
const COMMIT_CLAIM_KEYWORDS = ['cometido', 'commitado', 'commiteado', 'versionado'];
const NEGATION_PATTERN = /\b(no|nunca|jamás|jamais|not)\b/i;
const VERSION_PATTERN =
  /\b(Vue|Vite|Tailwind(?:\s+CSS)?|Pinia|Vitest|Playwright|TypeScript)\s+(\d+)/gi;
const PACKAGE_FOR_NAME: Record<string, string> = {
  vue: 'vue',
  vite: 'vite',
  tailwind: 'tailwindcss',
  tailwindcss: 'tailwindcss',
  pinia: 'pinia',
  vitest: 'vitest',
  playwright: '@playwright/test',
  typescript: 'typescript',
};

export class GuardianInternalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GuardianInternalError';
  }
}

export interface DocViolation {
  code: string;
  file: string;
  line: number;
  found: string;
  fix: string;
}

export function formatViolation(v: DocViolation): string {
  return `[${v.code}] ${v.file}:${v.line} — Encontrado: "${v.found}". Corrección: ${v.fix}`;
}

// ----------------------------------------------------------------------------
// Git helpers (todo fallo de git es error interno, nunca verde silencioso)
// ----------------------------------------------------------------------------

function runGit(args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr || (err as Error).message;
    throw new GuardianInternalError(`git ${args.join(' ')} falló: ${stderr.trim()}`);
  }
}

function readRepoFile(relPath: string): string {
  const abs = path.join(REPO_ROOT, relPath);
  if (!fs.existsSync(abs)) {
    throw new GuardianInternalError(`Archivo objetivo ilegible o ausente: ${relPath}`);
  }
  return fs.readFileSync(abs, 'utf8');
}

export function readCorpusFile(relPath: string, staged: boolean): string {
  if (staged) {
    return runGit(['show', `:${relPath}`]);
  }
  return readRepoFile(relPath);
}

// `landing/` es un paquete local NO versionado (no existe en clones limpios/worktrees):
// sin package.json no hay versiones que contrastar para ese paquete.
function readOptionalRepoFile(relPath: string): string {
  const abs = path.join(REPO_ROOT, relPath);
  if (!fs.existsSync(abs)) {
    return JSON.stringify({ dependencies: {}, devDependencies: {} });
  }
  return fs.readFileSync(abs, 'utf8');
}

// ----------------------------------------------------------------------------
// Extractores (cada uno exige >= 1 elemento; 0 elementos = GuardianInternalError)
// ----------------------------------------------------------------------------

export interface RepoPaths {
  files: string[];
  active: string[];
  exact: Set<string>;
  dirs: Set<string>;
  activeBasenames: Set<string>;
  archivedBasenames: Set<string>;
  trackedRoots: Set<string>;
}

export function extractTrackedRepoPaths(gitLsFilesOutput: string): RepoPaths {
  const files = gitLsFilesOutput
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (files.length === 0) {
    throw new GuardianInternalError('extractTrackedRepoPaths: `git ls-files` devolvió 0 archivos.');
  }
  const active = files.filter((f) => !f.includes('/archive/'));
  const exact = new Set(files);
  const dirs = new Set<string>();
  // Una raíz top-level solo cuenta si tiene archivos reales debajo: entradas gitlink
  // (p. ej. el gitlink huérfano `landing`, mode 160000 sin .gitmodules) no aportan rutas.
  const trackedRoots = new Set<string>();
  for (const f of files) {
    const slash = f.indexOf('/');
    if (slash > 0) trackedRoots.add(f.slice(0, slash));
  }
  for (const f of files) {
    const parts = f.split('/');
    let acc = '';
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i];
      dirs.add(acc);
    }
  }
  const activeBasenames = new Set(active.map((f) => path.posix.basename(f)));
  const archivedBasenames = new Set(
    files.filter((f) => f.includes('/archive/')).map((f) => path.posix.basename(f))
  );
  return { files, active, exact, dirs, activeBasenames, archivedBasenames, trackedRoots };
}

export interface DocPathRef {
  ref: string;
  line: number;
  kind: 'link' | 'code';
}

function stripFencedBlocks(content: string): string {
  return content.replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, ' '));
}

function isPlaceholderRef(ref: string): boolean {
  if (PLACEHOLDER_CHARS.some((c) => ref.includes(c))) return true;
  if (ref.includes('...') || ref.includes('..')) return true;
  if (/xxx/i.test(ref)) return true;
  if (/^https?:\/\//.test(ref) || ref.startsWith('#') || ref.startsWith('mailto:')) return true;
  return false;
}

export function extractDocPathReferences(
  filePath: string,
  content: string,
  options: { allowEmpty?: boolean } = {}
): DocPathRef[] {
  const noFences = stripFencedBlocks(content);
  const lines = noFences.split(/\r?\n/);
  const refs: DocPathRef[] = [];
  lines.forEach((line, idx) => {
    const raws: Array<{ value: string; kind: 'link' | 'code' }> = [];
    for (const m of line.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      raws.push({ value: m[1], kind: 'link' });
    }
    for (const m of line.matchAll(/`([^`\n]+)`/g)) {
      raws.push({ value: m[1], kind: 'code' });
    }
    for (const { value, kind } of raws) {
      const r = value.trim();
      if (!r || isPlaceholderRef(r)) continue;
      if (EPHEMERAL_ARTIFACTS.has(r)) continue;
      if (/\s/.test(r)) continue; // líneas de comando con argumentos no son citas de ruta
      refs.push({ ref: r, line: idx + 1, kind });
    }
  });
  if (!options.allowEmpty && refs.length === 0) {
    throw new GuardianInternalError(
      `extractDocPathReferences: 0 rutas extraídas de ${filePath} (esperadas >= 1).`
    );
  }
  return refs;
}

export function extractDefinedRuleAnchors(agentsMdContent: string): Set<string> {
  const defined = new Set<string>();
  for (const m of agentsMdContent.matchAll(/^##\s+(\d+)\./gm)) defined.add(m[1]);
  for (const m of agentsMdContent.matchAll(/^###\s+(\d+)\.(\d+)/gm)) defined.add(`${m[1]}.${m[2]}`);
  if (defined.size === 0) {
    throw new GuardianInternalError(
      'extractDefinedRuleAnchors: 0 anclas definidas en .agent/AGENTS.md (esperadas >= 1).'
    );
  }
  return defined;
}

export interface RuleRef {
  anchor: string;
  file: string;
  line: number;
}

export function extractReferencedRuleAnchors(docsMap: Map<string, string>): RuleRef[] {
  const refs: RuleRef[] = [];
  for (const [file, content] of docsMap) {
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const m of line.matchAll(/Regla\s+(\d+)(?:\.(\d+))?/g)) {
        const after = line.slice(m.index + m[0].length, m.index + m[0].length + 1);
        if (after === ':') continue; // plantilla didáctica [Regla N: Ej...]
        refs.push({ anchor: m[2] ? `${m[1]}.${m[2]}` : m[1], file, line: idx + 1 });
      }
    });
  }
  if (refs.length === 0) {
    throw new GuardianInternalError(
      'extractReferencedRuleAnchors: 0 referencias "Regla N" en skills/LOCKFILE (esperadas >= 1).'
    );
  }
  return refs;
}

export function extractPreCommitHooks(preCommitContent: string): string[] {
  const hooks = Array.from(
    new Set(Array.from(preCommitContent.matchAll(/scripts\/verify-[^/\s]+\.mjs/g), (m) => m[0]))
  );
  if (hooks.length === 0) {
    throw new GuardianInternalError(
      'extractPreCommitHooks: 0 hooks scripts/verify-*.mjs en .githooks/pre-commit (esperados >= 1).'
    );
  }
  return hooks;
}

// ----------------------------------------------------------------------------
// Validadores
// ----------------------------------------------------------------------------

export function checkPathReferences(
  filePath: string,
  refs: DocPathRef[],
  repo: RepoPaths
): DocViolation[] {
  const violations: DocViolation[] = [];
  for (const { ref, line, kind } of refs) {
    if (/^[A-Za-z]:\\/.test(ref) || ref.startsWith('/Users/')) {
      violations.push({
        code: 'PHANTOM_PATH',
        file: filePath,
        line,
        found: ref,
        fix: 'usar ruta relativa del repositorio (nada de rutas absolutas de disco local)',
      });
      continue;
    }
    let norm = ref.replace(/\\/g, '/');
    if (norm.startsWith('./') || norm.startsWith('../')) {
      norm = path.posix.normalize(path.posix.join(path.posix.dirname(filePath), norm));
    }
    norm = norm.replace(/[?#].*$/, '').replace(/\/+$/, '');
    if (!norm) continue;
    if (!norm.includes('/')) {
      if (kind === 'link') {
        const dir = path.posix.dirname(filePath);
        const resolved = dir === '.' ? norm : path.posix.normalize(path.posix.join(dir, norm));
        if (!repo.exact.has(resolved) && !repo.dirs.has(resolved)) {
          violations.push({
            code: 'PHANTOM_PATH',
            file: filePath,
            line,
            found: ref,
            fix: `el enlace relativo "${resolved}" no existe en git ls-files; corregir o eliminar el enlace`,
          });
        }
        continue;
      }
      if (repo.archivedBasenames.has(norm) && !repo.activeBasenames.has(norm)) {
        violations.push({
          code: 'PHANTOM_PATH',
          file: filePath,
          line,
          found: ref,
          fix: `usar la ruta archivada (p. ej. documentation/archive/${norm}) o un documento activo`,
        });
      }
      continue;
    }
    const root = norm.split('/')[0];
    if (!repo.trackedRoots.has(root)) continue; // fuera de alcance (p. ej. landing/, deploy/)
    if (!repo.exact.has(norm) && !repo.dirs.has(norm)) {
      violations.push({
        code: 'PHANTOM_PATH',
        file: filePath,
        line,
        found: ref,
        fix: `la ruta no existe en git ls-files activo; actualizar a una ruta existente o archivar la cita`,
      });
    }
  }
  return violations;
}

export function checkBrokenRuleAnchors(refs: RuleRef[], defined: Set<string>): DocViolation[] {
  return refs
    .filter((r) => !defined.has(r.anchor))
    .map((r) => ({
      code: 'BROKEN_RULE_ANCHOR',
      file: r.file,
      line: r.line,
      found: `Regla ${r.anchor}`,
      fix: 'crear el ancla correspondiente en .agent/AGENTS.md o corregir la referencia',
    }));
}

const REQUIRED_LOCKFILE_TOKENS = ['.agent/LOCKFILE.md', '[LOCKFILE-APPROVED]'];

function findSection14Line(agentsMdContent: string): number {
  const lines = agentsMdContent.split(/\r?\n/);
  const idx = lines.findIndex((line) => /^##\s+14\./.test(line));
  return idx === -1 ? 1 : idx + 1;
}

export function checkMissingHookParity(hooks: string[], agentsMdContent: string): DocViolation[] {
  const file = '.agent/AGENTS.md';
  const sectionLine = findSection14Line(agentsMdContent);
  const required = [...hooks, ...REQUIRED_LOCKFILE_TOKENS];
  return required
    .filter((token) => !agentsMdContent.includes(token))
    .map((token) => ({
      code: 'MISSING_HOOK_PARITY',
      file,
      line: sectionLine,
      found: token,
      fix: 'documentar el hook y la referencia a .agent/LOCKFILE.md / [LOCKFILE-APPROVED] en la sección 14 de .agent/AGENTS.md',
    }));
}

export function checkIgnoredClaimCommitted(
  content: string,
  filePath: string,
  repo: RepoPaths
): DocViolation[] {
  const violations: DocViolation[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    for (const keyword of COMMIT_CLAIM_KEYWORDS) {
      const kwIdx = line.toLowerCase().indexOf(keyword);
      if (kwIdx === -1) continue;
      const prefix = line.slice(0, kwIdx);
      if (NEGATION_PATTERN.test(prefix)) continue; // afirmación negada, no es claim
      const raws: string[] = [];
      for (const m of prefix.matchAll(/`([^`\n]+)`/g)) raws.push(m[1].trim());
      for (const ref of raws) {
        if (!ref || isPlaceholderRef(ref) || /\s/.test(ref)) continue;
        const norm = ref.replace(/\\/g, '/').replace(/^\.\//, '');
        const tracked = repo.exact.has(norm) || repo.dirs.has(norm);
        if (!tracked) {
          violations.push({
            code: 'IGNORED_CLAIM_COMMITTED',
            file: filePath,
            line: idx + 1,
            found: ref,
            fix: 'no afirmar que un archivo ignorado/ausente de git ls-files está versionado',
          });
        }
      }
    }
  });
  return violations;
}

function majorOf(depSpec: string | undefined): string | null {
  if (!depSpec) return null;
  const m = depSpec.match(/(\d+)/);
  return m ? m[1] : null;
}

export function checkStalePackageVersion(
  content: string,
  filePath: string,
  frontendPkgRaw: string,
  landingPkgRaw: string
): DocViolation[] {
  let frontend: Record<string, Record<string, string>>;
  let landing: Record<string, Record<string, string>>;
  try {
    frontend = JSON.parse(frontendPkgRaw);
    landing = JSON.parse(landingPkgRaw);
  } catch (err) {
    throw new GuardianInternalError(`package.json inválido: ${(err as Error).message}`);
  }
  const deps = {
    frontend: { ...frontend.dependencies, ...frontend.devDependencies },
    landing: { ...landing.dependencies, ...landing.devDependencies },
  };
  const violations: DocViolation[] = [];
  const lines = content.split(/\r?\n/);
  let currentScope: 'frontend' | 'landing' = 'frontend';
  lines.forEach((line, idx) => {
    if (/^#{2,4}\s+/.test(line)) {
      if (/\blanding\b/i.test(line)) currentScope = 'landing';
      else if (/\bfrontend\b/i.test(line)) currentScope = 'frontend';
      else currentScope = 'frontend';
    }
    let lineScope: 'frontend' | 'landing' = currentScope;
    if (/\blanding\b\s*[:—-]/i.test(line)) lineScope = 'landing';
    else if (/\bfrontend\b\s*[:—-]/i.test(line)) lineScope = 'frontend';

    for (const m of line.matchAll(VERSION_PATTERN)) {
      const name = m[1].toLowerCase().replace(/\s+css$/, '');
      const citedMajor = m[2];
      const pkgKey = PACKAGE_FOR_NAME[name];
      if (!pkgKey) continue;
      const scopeDeps = deps[lineScope];
      const actual = majorOf(scopeDeps[pkgKey]);
      if (actual !== null && actual !== citedMajor) {
        violations.push({
          code: 'STALE_PACKAGE_VERSION',
          file: filePath,
          line: idx + 1,
          found: `${m[1]} ${citedMajor}`,
          fix: `remitir a ${pkgKey} en ${lineScope}/package.json (versión real: ${scopeDeps[pkgKey]})`,
        });
      }
    }
  });
  return violations;
}

// ----------------------------------------------------------------------------
// Resolución de base estricta (Ajuste 2) y documentos del diff
// ----------------------------------------------------------------------------

export function resolveDiffBase(): string {
  const baseRef = process.env.BASE_REF || 'origin/master';
  runGit(['rev-parse', '--verify', baseRef]);
  runGit(['merge-base', baseRef, 'HEAD']);
  return baseRef;
}

export function filterDiffDocPaths(rawGitDiffOutput: string): string[] {
  return rawGitDiffOutput
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((f) => Boolean(f) && f.endsWith('.md') && !f.includes('/archive/'));
}

export function getDiffDocs(staged: boolean): Array<{ file: string; content: string }> {
  const docs: Array<{ file: string; content: string }> = [];
  if (staged) {
    const names = filterDiffDocPaths(
      runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '--', 'documentation/'])
    );
    for (const file of names) {
      docs.push({ file, content: runGit(['show', `:${file}`]) });
    }
    return docs;
  }
  const base = resolveDiffBase();
  const names = filterDiffDocPaths(
    runGit(['diff', '--name-only', '--diff-filter=ACMR', `${base}...HEAD`, '--', 'documentation/'])
  );
  for (const file of names) {
    docs.push({ file, content: readRepoFile(file) });
  }
  return docs;
}

export function getFixedCorpus(repo: RepoPaths): string[] {
  const corpus = repo.files.filter(
    (f) =>
      /^[^/]+\.md$/.test(f) ||
      f === '.agent/AGENTS.md' ||
      f === '.agent/LOCKFILE.md' ||
      /^\.agent\/skills\/[^/]+\/SKILL\.md$/.test(f)
  );
  if (corpus.length === 0) {
    throw new GuardianInternalError('getFixedCorpus: 0 archivos en el corpus fijo (esperados >= 1).');
  }
  return corpus;
}

// ----------------------------------------------------------------------------
// Resolución de modo local (B.1.4)
// ----------------------------------------------------------------------------

export function resolveGeminiPath(): string {
  const candidate =
    process.env.AGENT_DOCS_GEMINI_PATH || path.join(os.homedir(), '.gemini', 'GEMINI.md');
  if (!fs.existsSync(candidate)) {
    throw new GuardianInternalError(`GEMINI.md no encontrado en ${candidate}.`);
  }
  return candidate;
}

export function resolveRootAgentsPath(): string {
  const override = process.env.AGENT_DOCS_ROOT_AGENTS_PATH;
  if (override) {
    if (!fs.existsSync(override)) {
      throw new GuardianInternalError(
        `AGENT_DOCS_ROOT_AGENTS_PATH apunta a una ruta inexistente: ${override}.`
      );
    }
    return override;
  }
  const inWorktree = path.join(REPO_ROOT, 'AGENTS.md');
  if (fs.existsSync(inWorktree)) return inWorktree;
  const commonDir = runGit(['rev-parse', '--git-common-dir']).trim();
  const mainCheckoutRoot = path.dirname(path.resolve(REPO_ROOT, commonDir));
  if (mainCheckoutRoot !== REPO_ROOT) {
    const inMain = path.join(mainCheckoutRoot, 'AGENTS.md');
    if (fs.existsSync(inMain)) return inMain;
  }
  throw new GuardianInternalError(
    `AGENTS.md raíz no encontrado ni en ${REPO_ROOT} ni en ${mainCheckoutRoot}.`
  );
}

// ----------------------------------------------------------------------------
// Pruebas unitarias de extractores (fixture sintético, resultado exacto)
// ----------------------------------------------------------------------------

describe('agent-docs-fitness: extractores (fixtures sintéticos)', () => {
  it('extractTrackedRepoPaths separa activos, archivados, dirs y raíces', () => {
    const repo = extractTrackedRepoPaths(
      ['frontend/src/a.ts', 'documentation/archive/old.md', 'README.md', 'scripts/v.mjs'].join('\n')
    );
    expect(repo.exact.has('frontend/src/a.ts')).toBe(true);
    expect(repo.active).toEqual(['frontend/src/a.ts', 'README.md', 'scripts/v.mjs']);
    expect(repo.archivedBasenames.has('old.md')).toBe(true);
    expect(repo.activeBasenames.has('old.md')).toBe(false);
    expect(repo.dirs.has('frontend/src')).toBe(true);
    expect(repo.trackedRoots.has('frontend')).toBe(true);
    expect(repo.trackedRoots.has('landing')).toBe(false);
  });

  it('extractDocPathReferences extrae enlaces y backticks, excluye placeholders y efímeros', () => {
    const refs = extractDocPathReferences(
      'docs/f.md',
      [
        'Ve [README](README.md) y `frontend/src/a.ts`.',
        'Plantilla `<algo>`, `a*.b`, `x...y`, `C1..C8` y http://x.y `implementation_plan.md`.',
        'Con comando `node scripts/x.mjs --flag` y `walkthrough.md`.',
      ].join('\n')
    );
    expect(refs).toEqual([
      { ref: 'README.md', line: 1, kind: 'link' },
      { ref: 'frontend/src/a.ts', line: 1, kind: 'code' },
    ]);
  });

  it('extractDefinedRuleAnchors lee ## N. y ### N.M', () => {
    const defined = extractDefinedRuleAnchors('## 9. X\n\n### 9.1 Y\n\n## 10. Z\n');
    expect([...defined].sort()).toEqual(['10', '9', '9.1']);
  });

  it('extractReferencedRuleAnchors excluye plantillas didácticas [Regla N: ...]', () => {
    const refs = extractReferencedRuleAnchors(
      new Map([
        ['.agent/skills/a/SKILL.md', '- [Regla 1: Ej. "no"]\n- Aplica la Regla 9.3 aquí.\n'],
        ['.agent/LOCKFILE.md', 'Regla 12 manda.\n'],
      ])
    );
    expect(refs).toEqual([
      { anchor: '9.3', file: '.agent/skills/a/SKILL.md', line: 2 },
      { anchor: '12', file: '.agent/LOCKFILE.md', line: 1 },
    ]);
  });

  it('extractPreCommitHooks extrae scripts/verify-*.mjs únicos', () => {
    const hooks = extractPreCommitHooks(
      'node scripts/verify-a.mjs\nnode scripts/verify-b.mjs\nnode scripts/verify-a.mjs\n'
    );
    expect(hooks).toEqual(['scripts/verify-a.mjs', 'scripts/verify-b.mjs']);
  });
});

// ----------------------------------------------------------------------------
// Autoprueba: las 7 trampas exactas del plan
// ----------------------------------------------------------------------------

describe('agent-docs-fitness: trampas (7)', () => {
  const emptyRepo: RepoPaths = {
    files: ['frontend/src/views/SuppliersView.vue', 'README.md'],
    active: ['frontend/src/views/SuppliersView.vue', 'README.md'],
    exact: new Set(['frontend/src/views/SuppliersView.vue', 'README.md']),
    dirs: new Set(['frontend', 'frontend/src', 'frontend/src/views']),
    activeBasenames: new Set(['SuppliersView.vue', 'README.md']),
    archivedBasenames: new Set(['task.md']),
    trackedRoots: new Set(['frontend']),
  };

  it('Trampa 1 — ruta fantasma en backticks produce PHANTOM_PATH con archivo, línea y corrección', () => {
    const refs = extractDocPathReferences(
      '.agent/skills/pac-uxd/SKILL.md',
      'Ejemplo: `/pac-uxd` `frontend/src/views/PayablesView.vue` 019'
    );
    const violations = checkPathReferences('.agent/skills/pac-uxd/SKILL.md', refs, emptyRepo);
    expect(violations).toHaveLength(1);
    expect(violations[0].code).toBe('PHANTOM_PATH');
    expect(violations[0].line).toBe(1);
    expect(formatViolation(violations[0])).toContain('PayablesView.vue');
  });

  it('Trampa 1b — enlace Markdown relativo sin / hacia archivo inexistente produce PHANTOM_PATH', () => {
    const refs = extractDocPathReferences('README.md', '- [Guía rota](NO_EXISTE.md)\n');
    const violations = checkPathReferences('README.md', refs, emptyRepo);
    expect(violations).toHaveLength(1);
    expect(violations[0].code).toBe('PHANTOM_PATH');
    expect(violations[0].line).toBe(1);
    expect(violations[0].found).toBe('NO_EXISTE.md');
  });

  it('Trampa 2 — Regla 99 produce BROKEN_RULE_ANCHOR', () => {
    const refs = extractReferencedRuleAnchors(
      new Map([['.agent/skills/x/SKILL.md', '(Regla 99 de AGENTS.md)']])
    );
    const defined = extractDefinedRuleAnchors('## 1. A\n### 1.1 B\n');
    const violations = checkBrokenRuleAnchors(refs, defined);
    expect(violations).toHaveLength(1);
    expect(violations[0].code).toBe('BROKEN_RULE_ANCHOR');
    expect(violations[0].found).toBe('Regla 99');
  });

  it('Trampa 3 — hook omitido y ausencia de LOCKFILE/[LOCKFILE-APPROVED] producen MISSING_HOOK_PARITY con línea >= 1', () => {
    const hooks = extractPreCommitHooks('node scripts/verify-nuevo-hook.mjs\n');
    const violations = checkMissingHookParity(hooks, '# Reglas\n\n## 14. Arnés\n(sin citar)\n');
    expect(violations.map((v) => v.found)).toEqual([
      'scripts/verify-nuevo-hook.mjs',
      '.agent/LOCKFILE.md',
      '[LOCKFILE-APPROVED]',
    ]);
    expect(violations.every((v) => v.code === 'MISSING_HOOK_PARITY')).toBe(true);
    expect(violations.every((v) => v.line === 3)).toBe(true);
  });

  it('Trampa 4 — archivo ignorado dicho "cometido" produce IGNORED_CLAIM_COMMITTED', () => {
    const violations = checkIgnoredClaimCommitted(
      '- `.env.local` (cometido en repo)\n',
      'AGENTS.md',
      emptyRepo
    );
    expect(violations).toHaveLength(1);
    expect(violations[0].code).toBe('IGNORED_CLAIM_COMMITTED');
  });

  it('Trampa 4b — la misma afirmación con negación previa NO es violación', () => {
    const violations = checkIgnoredClaimCommitted(
      '- `.env.local` no está versionado\n',
      'AGENTS.md',
      emptyRepo
    );
    expect(violations).toEqual([]);
  });

  it('Trampa 5 — versión falsa de Vite produce STALE_PACKAGE_VERSION', () => {
    const frontendPkg = JSON.stringify({ dependencies: { vue: '^3.5.25' }, devDependencies: { vite: '^6.2.0' } });
    const landingPkg = JSON.stringify({ dependencies: {}, devDependencies: {} });
    const violations = checkStalePackageVersion(
      'Frontend: Vue 3.5+, Vite 7+',
      'AGENTS.md',
      frontendPkg,
      landingPkg
    );
    expect(violations).toHaveLength(1);
    expect(violations[0].code).toBe('STALE_PACKAGE_VERSION');
    expect(violations[0].found).toBe('Vite 7');
  });

  it('Trampa 5b — distingue ámbito Frontend vs Landing sin falso positivo en Landing Vite 7', () => {
    const frontendPkg = JSON.stringify({ devDependencies: { vite: '^6.2.0' } });
    const landingPkg = JSON.stringify({ devDependencies: { vite: '^7.3.1' } });
    const content = ['### Landing', '- Vite 7', '### Frontend', '- Vite 6'].join('\n');
    expect(checkStalePackageVersion(content, 'AGENTS.md', frontendPkg, landingPkg)).toEqual([]);
  });

  it('readCorpusFile lee del índice git show :<path> cuando staged=true y lanza GuardianInternalError si no existe', () => {
    expect(readCorpusFile('README.md', true)).toContain('Tienda Barrio Pro');
    expect(() => readCorpusFile('NO_EXISTE_EN_INDICE.md', true)).toThrow(GuardianInternalError);
  });

  it('Trampa 6 — extractor en cero lanza GuardianInternalError (nunca verde silencioso)', () => {
    expect(() => extractDocPathReferences('docs/f.md', 'sin rutas ni backticks aquí')).toThrow(
      GuardianInternalError
    );
    expect(() => extractTrackedRepoPaths('')).toThrow(GuardianInternalError);
    expect(() => extractPreCommitHooks('set -e\n')).toThrow(GuardianInternalError);
  });

  it('filterDiffDocPaths incluye solo *.md activos en documentation/ y excluye json y archive (staged y CI)', () => {
    const raw = [
      'documentation/03_ui_ux_design/ux-manifest.json',
      'documentation/03_ui_ux_design/UX_ADR_LOG.md',
      'documentation/archive/old.md',
      'documentation/02_architecture/diagrama.png',
      'documentation/02_architecture/plan.md',
      '',
    ].join('\n');
    expect(filterDiffDocPaths(raw)).toEqual([
      'documentation/03_ui_ux_design/UX_ADR_LOG.md',
      'documentation/02_architecture/plan.md',
    ]);
  });

  it('extractDocPathReferences permite 0 rutas solo con allowEmpty: true (diff de documentation/)', () => {
    expect(
      extractDocPathReferences(
        'documentation/02_architecture/nota_conceptual.md',
        '# Nota conceptual\n\nTexto sin rutas ni backticks.',
        { allowEmpty: true }
      )
    ).toEqual([]);
    expect(() =>
      extractDocPathReferences(
        'documentation/02_architecture/nota_conceptual.md',
        '# Nota conceptual\n\nTexto sin rutas ni backticks.'
      )
    ).toThrow(GuardianInternalError);
  });

  it('Trampa 7 — base irresoluble en CI lanza GuardianInternalError; diff vacío con base resuelta NO es error', () => {
    const savedBase = process.env.BASE_REF;
    const savedCi = process.env.CI;
    try {
      process.env.CI = 'true';
      process.env.BASE_REF = 'refs/heads/no-existe-trampa-7';
      expect(() => resolveDiffBase()).toThrow(GuardianInternalError);
      // Base sí resuelta (HEAD existe): la resolución es legítima aunque el diff posterior pueda vacío.
      process.env.BASE_REF = 'HEAD';
      expect(() => resolveDiffBase()).not.toThrow();
    } finally {
      if (savedBase === undefined) delete process.env.BASE_REF;
      else process.env.BASE_REF = savedBase;
      if (savedCi === undefined) delete process.env.CI;
      else process.env.CI = savedCi;
    }
  });
});

// ----------------------------------------------------------------------------
// Auditoría del repositorio real (corpus fijo + docs del diff)
// ----------------------------------------------------------------------------

describe('agent-docs-fitness: auditoría del repositorio', () => {
  it('corpus fijo + documentation/ del diff: cero violaciones', () => {
    const staged = process.env.AGENT_DOCS_STAGED === '1';
    const repo = extractTrackedRepoPaths(runGit(['ls-files']));
    const violations: DocViolation[] = [];

    for (const file of getFixedCorpus(repo)) {
      const content = readCorpusFile(file, staged);
      const refs = extractDocPathReferences(file, content);
      violations.push(...checkPathReferences(file, refs, repo));
    }

    for (const { file, content } of getDiffDocs(staged)) {
      const refs = extractDocPathReferences(file, content, { allowEmpty: true });
      violations.push(...checkPathReferences(file, refs, repo));
    }

    const agentsMdContent = readCorpusFile('.agent/AGENTS.md', staged);
    const defined = extractDefinedRuleAnchors(agentsMdContent);
    const refDocs = new Map<string, string>();
    for (const file of repo.files) {
      if (/^\.agent\/skills\/[^/]+\/SKILL\.md$/.test(file) || file === '.agent/LOCKFILE.md') {
        refDocs.set(file, readCorpusFile(file, staged));
      }
    }
    const ruleRefs = extractReferencedRuleAnchors(refDocs);
    violations.push(...checkBrokenRuleAnchors(ruleRefs, defined));

    const hooks = extractPreCommitHooks(readCorpusFile('.githooks/pre-commit', staged));
    violations.push(...checkMissingHookParity(hooks, agentsMdContent));

    expect(violations.map(formatViolation)).toEqual([]);
  });
});

// ----------------------------------------------------------------------------
// Modo local (solo cuando AGENT_DOCS_LOCAL=1: pre-commit local; CI lo desactiva)
// ----------------------------------------------------------------------------

if (process.env.AGENT_DOCS_LOCAL === '1') {
  describe('agent-docs-fitness: modo local (AGENT_DOCS_LOCAL=1)', () => {
    it('resuelve GEMINI.md global', () => {
      expect(fs.existsSync(resolveGeminiPath())).toBe(true);
    });

    it('resuelve AGENTS.md raíz (worktree o checkout principal vía --git-common-dir)', () => {
      const resolved = resolveRootAgentsPath();
      expect(fs.existsSync(resolved)).toBe(true);
    });

    it('PHANTOM_PATH, IGNORED_CLAIM_COMMITTED y STALE_PACKAGE_VERSION sobre AGENTS.md raíz', () => {
      const repo = extractTrackedRepoPaths(runGit(['ls-files']));
      const agentsPath = resolveRootAgentsPath();
      const content = fs.readFileSync(agentsPath, 'utf8');
      const refs = extractDocPathReferences('AGENTS.md', content);
      const violations = [
        ...checkPathReferences('AGENTS.md', refs, repo),
        ...checkIgnoredClaimCommitted(content, 'AGENTS.md', repo),
        ...checkStalePackageVersion(
          content,
          'AGENTS.md',
          readRepoFile('frontend/package.json'),
          readOptionalRepoFile('landing/package.json')
        ),
      ];
      expect(violations.map(formatViolation)).toEqual([]);
    });
  });
}