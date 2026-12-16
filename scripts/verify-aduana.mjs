#!/usr/bin/env node
/**
 * Verificador Determinista de la Aduana Inmutable (Partes 2, 3 y 4 — Motor git diff + Reglas 0 a 6)
 *
 * Evalúa ÚNICAMENTE líneas/archivos tocados en el git diff (cero bloqueos por deuda histórica):
 *   - Regla 0 (Inmutabilidad): Bloquea modificaciones en rutas protegidas (.github/workflows/**,
 *              .github/CODEOWNERS, scripts/verify-*.mjs, .githooks/**, eslint/tsconfig/vite config)
 *              y verifica monotonicidad estricta en contracts/baseline-walls.json.
 *   - Regla 1: Cero evasiones de tipos (: any, as any, <any>), directivas @ts-* / eslint-disable
 *              en líneas añadidas + ESLint (--no-inline-config --report-unused-disable-directives) en líneas añadidas.
 *   - Regla 2 (TS/Vue & SQL): Cero catch {} vacíos ni catch solo-log / retorno neutro silencioso en bloques tocados;
 *              en SQL prohíbe EXCEPTION WHEN OTHERS sin RAISE e IF EXISTS (... information_schema.tables ...).
 *   - Regla 3: Frontera de datos por sitio — cero imports/llamadas nuevas a supabase.(from|rpc|auth|channel)
 *              fuera de data/repositories/ (incluso en archivos heredados) y cero .from().write / .rpc(dinámico) nuevos.
 *   - Regla 4: Techo estricto de ciclos de importación en frontend/src (SCC <= 2, núcleo <= 18, ciclos <= 29, 0 nodos nuevos en ciclos).
 *   - Regla 5: Aduana de migraciones SQL (CREATE TABLE con RLS + GRANT, policies sin true y con helper,
 *              SECURITY DEFINER con SET search_path + helper) y paridad 0-diff de database.types.ts.
 *   - Regla 6: Anti-testwashing en *.spec.ts / *.test.ts — prohíbe .skip/.only/.todo/xit/xdescribe,
 *              aserciones tautológicas y reducción neta de expect() cuando se modifica código productivo.
 *
 * Modos:
 *   node scripts/verify-aduana.mjs --local [--base HEAD] [--repo <dir>] [--db-url <url>] [--db-types-file <path>]
 *   node scripts/verify-aduana.mjs --pre-commit [--repo <dir>]
 *   node scripts/verify-aduana.mjs --ci [--base origin/master] [--repo <dir>] [--db-url <url>] [--db-types-file <path>]
 *   node scripts/verify-aduana.mjs --simulate <any-added|log-only-catch|store-supabase-write|testwashing|new-cycle|unsafe-migration|types-drift|tamper-verifier|all>
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { checkBaselineMonotonicity } from './verify-code-walls.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');

const require = createRequire(import.meta.url);
const ts = require(path.join(DEFAULT_ROOT_DIR, 'frontend', 'node_modules', 'typescript'));
const vueSfc = require(path.join(DEFAULT_ROOT_DIR, 'frontend', 'node_modules', '@vue/compiler-sfc'));

const CODE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|vue)$/i;
const TRACKED_PREFIXES = ['frontend/src/', 'landing/src/'];
const REPOSITORY_PREFIX = 'frontend/src/data/repositories/';
const SUPABASE_CLIENT_EXEMPT = new Set([
  'frontend/src/data/supabaseClient.ts',
  'frontend/src/lib/supabase.ts',
]);

const INLINE_SUPPRESSION_RE =
  /(@ts-ignore|@ts-nocheck|@ts-expect-error|\beslint-disable(?:-next-line|-line)?\b|\beslint-enable\b|\/\*\s*eslint\b)/;

const SKIP_TEST_METHODS = new Set(['skip', 'only', 'todo']);
const SKIP_TEST_IDENTIFIERS = new Set(['xit', 'xtest', 'xdescribe', 'fit', 'fdescribe']);
const TEST_ROOT_IDENTIFIERS = new Set(['it', 'test', 'describe', 'suite']);
const EQUALITY_MATCHERS = new Set(['toBe', 'toEqual', 'toStrictEqual']);
const WRITE_OPS = new Set(['insert', 'update', 'upsert', 'delete']);
const SUPABASE_APIS = new Set(['from', 'rpc', 'auth', 'channel']);

const MAX_CYCLIC_SCCS = 2;
const MAX_CORE_SCC_SIZE = 18;
const MAX_ELEMENTARY_CYCLES = 29;
const FROZEN_CYCLE_MEMBERS = new Set([
  'frontend/src/stores/cart.ts',
  'frontend/src/stores/payables.ts',
  'frontend/src/stores/financial.ts',
  'frontend/src/data/repositories/employeeRepository.ts',
  'frontend/src/stores/employees.ts',
  'frontend/src/stores/suppliers.ts',
  'frontend/src/data/repositories/saleRepository.ts',
  'frontend/src/data/repositories/clientRepository.ts',
  'frontend/src/stores/clients.ts',
  'frontend/src/stores/cashRegister.ts',
  'frontend/src/stores/sales.ts',
  'frontend/src/data/syncQueue.ts',
  'frontend/src/services/syncInterceptor.ts',
  'frontend/src/data/repositories/supabaseAdapter.ts',
  'frontend/src/data/repositories/productRepository.ts',
  'frontend/src/stores/inventory.ts',
  'frontend/src/data/repositories/authRepository.ts',
  'frontend/src/stores/auth.ts',
  'frontend/src/utils/historyShortcutParser.ts',
  'frontend/src/composables/useHistory.ts',
]);

const CENTRALIZED_RLS_HELPERS = [
  'assert_store_access',
  'assert_store_admin',
  'assert_employee_permission',
  'is_store_admin',
  'get_current_store_id',
  'can_read_cash_movement',
  'get_employee_id_from_session',
  'is_authorized_employee',
  'assert_platform_owner',
];

const SECURITY_DEFINER_IDENTITY_HELPERS = [
  ...CENTRALIZED_RLS_HELPERS,
  'auth.uid',
  '_resolve_store_actor_name',
];

const DATABASE_TYPES_REL_PATH = 'frontend/src/types/database.types.ts';
const BASELINE_WALLS_REL_PATH = 'contracts/baseline-walls.json';

const PROTECTED_GOVERNANCE_PATTERNS = [
  /^\.github\/workflows\/.+/,
  /^\.github\/CODEOWNERS$/,
  /^scripts\/verify-[^/]+\.mjs$/,
  /^\.githooks\/.+/,
  /^frontend\/eslint\.config\.[^/]+$/,
  /^frontend\/tsconfig(?:\.[^/]+)?\.json$/,
  /^frontend\/vite\.config\.[^/]+$/,
];

export function isProtectedGovernancePath(relPath) {
  const rel = normalizePath(relPath);
  return PROTECTED_GOVERNANCE_PATTERNS.some((re) => re.test(rel));
}

function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').trim();
}

export function isTestFile(relPath) {
  const rel = normalizePath(relPath);
  return (
    rel.startsWith('frontend/src/__tests__/') ||
    rel.startsWith('landing/src/__tests__/') ||
    /\.(spec|test)\.(ts|tsx|js|jsx|mjs)$/i.test(rel)
  );
}

export function isTrackedCodeFile(relPath) {
  const rel = normalizePath(relPath);
  return TRACKED_PREFIXES.some((prefix) => rel.startsWith(prefix)) && CODE_EXT_RE.test(rel);
}

function runGit(repoRoot, args, allowFailure = false) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (allowFailure) return null;
    throw new Error(`git ${args.join(' ')} falló: ${err.stderr || err.message}`);
  }
}

/**
 * Parsea salida de `git diff --unified=0 --no-color --no-renames` a un mapa por archivo:
 *   Map<relPath, { status: 'A'|'M'|'D', addedLines: Set<number>, removedCount: number }>
 */
export function parseUnifiedDiff(diffText) {
  const files = new Map();
  const lines = String(diffText || '').split(/\r?\n/);

  let currentFile = null;
  let currentLine = 0;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      if (m) {
        const rel = normalizePath(m[2]);
        currentFile = {
          file: rel,
          status: 'M',
          addedLines: new Set(),
          removedCount: 0,
        };
        files.set(rel, currentFile);
      } else {
        currentFile = null;
      }
      currentLine = 0;
      continue;
    }

    if (!currentFile) continue;

    if (line.startsWith('new file mode ')) {
      currentFile.status = 'A';
      continue;
    }
    if (line.startsWith('deleted file mode ')) {
      currentFile.status = 'D';
      continue;
    }

    if (line.startsWith('@@ ')) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (m) {
        currentLine = Number(m[1]);
      }
      continue;
    }

    if (line.startsWith('+++') || line.startsWith('---')) continue;

    if (line.startsWith('+')) {
      if (currentLine > 0) {
        currentFile.addedLines.add(currentLine);
        currentLine += 1;
      }
    } else if (line.startsWith('-')) {
      currentFile.removedCount += 1;
    } else if (line.startsWith(' ')) {
      if (currentLine > 0) currentLine += 1;
    }
  }

  return files;
}

/**
 * Extrae bloques <script> de un .vue con offset de línea 1-based exacto usando @vue/compiler-sfc.
 * Para .ts/.js devuelve un único bloque con startLine = 1.
 */
export function extractScriptBlocksWithOffset(relPath, rawContent) {
  if (!relPath.toLowerCase().endsWith('.vue')) {
    return [{ code: rawContent, startLine: 1 }];
  }

  const parsed = vueSfc.parse(rawContent, { filename: relPath });
  const blocks = [];
  if (parsed.descriptor.script && parsed.descriptor.script.content) {
    blocks.push({
      code: parsed.descriptor.script.content,
      startLine: parsed.descriptor.script.loc.start.line,
    });
  }
  if (parsed.descriptor.scriptSetup && parsed.descriptor.scriptSetup.content) {
    blocks.push({
      code: parsed.descriptor.scriptSetup.content,
      startLine: parsed.descriptor.scriptSetup.loc.start.line,
    });
  }
  return blocks;
}

function getLineNumber(sf, pos, startLineOffset) {
  return sf.getLineAndCharacterOfPosition(pos).line + startLineOffset;
}

function getNodeLineRange(sf, node, startLineOffset) {
  const start = getLineNumber(sf, node.getStart(sf), startLineOffset);
  const end = getLineNumber(sf, node.getEnd(), startLineOffset);
  return { start, end };
}

function rangeTouchesAddedLines(start, end, addedLines) {
  if (!addedLines) return true;
  for (let ln = start; ln <= end; ln += 1) {
    if (addedLines.has(ln)) return true;
  }
  return false;
}

/**
 * Extrae el texto dentro de comentarios JS/TS/HTML de una línea para evitar falsos positivos
 * en cadenas literales que contengan '@ts-ignore' o 'eslint-disable'.
 */
function extractCommentSlices(lineText) {
  const slices = [];
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = 0; i < lineText.length; i += 1) {
    const ch = lineText[i];
    const next = lineText[i + 1];

    if (escaped) {
      escaped = false;
      continue;
    }
    if ((inSingle || inDouble || inTemplate) && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === '`') {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) continue;

    if (ch === '/' && next === '/') {
      slices.push(lineText.slice(i));
      break;
    }
    if (ch === '/' && next === '*') {
      const endIdx = lineText.indexOf('*/', i + 2);
      if (endIdx === -1) {
        slices.push(lineText.slice(i));
        break;
      }
      slices.push(lineText.slice(i, endIdx + 2));
      i = endIdx + 1;
    }
  }

  // Continuaciones de comentario bloque multilínea (` * @ts-ignore`)
  if (/^\s*\*/.test(lineText)) {
    slices.push(lineText);
  }
  // Comentarios HTML en <template> (`<!-- eslint-disable -->`)
  if (lineText.includes('<!--')) {
    const m = /<!--[\s\S]*?(?:-->|$)/g;
    let hit;
    while ((hit = m.exec(lineText))) slices.push(hit[0]);
  }

  return slices;
}

/**
 * Regla 1: Evasiones de tipos (: any, as any, <any>) y supresiones inline en líneas añadidas.
 */
export function checkRule1TypesAndSuppressions(relPath, rawContent, addedLines) {
  const violations = [];
  const rawLines = rawContent.split(/\r?\n/);

  // 1A. Directivas de supresión en comentarios de líneas añadidas
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNum = i + 1;
    if (addedLines && !addedLines.has(lineNum)) continue;
    const commentSlices = extractCommentSlices(rawLines[i]);
    for (const slice of commentSlices) {
      const match = INLINE_SUPPRESSION_RE.exec(slice);
      if (match) {
        violations.push(
          `[REGLA 1] ${relPath}:${lineNum} — Directiva de supresión inline prohibida (${match[1]}).`
        );
        break;
      }
    }
  }

  // 1B. AST: AnyKeyword (: any, as any, <any>, etc.) en líneas añadidas
  for (const { code, startLine } of extractScriptBlocksWithOffset(relPath, rawContent)) {
    const sf = ts.createSourceFile(relPath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    function visit(node) {
      if (node.kind === ts.SyntaxKind.AnyKeyword) {
        const lineNum = getLineNumber(sf, node.getStart(sf), startLine);
        if (!addedLines || addedLines.has(lineNum)) {
          let label = ': any';
          if (node.parent && ts.isAsExpression(node.parent)) label = 'as any';
          else if (node.parent && ts.isTypeAssertionExpression(node.parent)) label = '<any>';
          violations.push(
            `[REGLA 1] ${relPath}:${lineNum} — Evasión de tipo prohibida (${label}) en código nuevo.`
          );
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }

  return violations;
}

function isLogOnlyExpression(expr) {
  let target = expr;
  while (target && ts.isParenthesizedExpression(target)) target = target.expression;
  if (!target || !ts.isCallExpression(target)) return false;
  if (!ts.isPropertyAccessExpression(target.expression)) return false;

  const obj = target.expression.expression;
  if (ts.isIdentifier(obj) && (obj.text === 'console' || obj.text === 'logger')) {
    return true;
  }
  return false;
}

function isNeutralReturnStatement(stmt) {
  if (!ts.isReturnStatement(stmt)) return false;
  const expr = stmt.expression;
  if (!expr) return true; // `return;`
  if (
    expr.kind === ts.SyntaxKind.NullKeyword ||
    expr.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isIdentifier(expr) && expr.text === 'undefined')
  ) {
    return true;
  }
  if (ts.isNumericLiteral(expr) && expr.text === '0') return true;
  if (ts.isStringLiteral(expr) && expr.text === '') return true;
  if (ts.isArrayLiteralExpression(expr) && expr.elements.length === 0) return true;
  if (ts.isObjectLiteralExpression(expr) && expr.properties.length === 0) return true;
  return false;
}

/**
 * Regla 2 (TS/Vue): Cero catch {} vacíos ni catch solo-log / retorno neutro silencioso en bloques tocados.
 */
export function checkRule2SilentCatches(relPath, rawContent, addedLines) {
  if (isTestFile(relPath)) return [];
  const violations = [];

  for (const { code, startLine } of extractScriptBlocksWithOffset(relPath, rawContent)) {
    const sf = ts.createSourceFile(relPath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    function visit(node) {
      if (ts.isCatchClause(node)) {
        const { start, end } = getNodeLineRange(sf, node, startLine);
        if (rangeTouchesAddedLines(start, end, addedLines)) {
          const stmts = node.block.statements;
          if (stmts.length === 0) {
            violations.push(
              `[REGLA 2] ${relPath}:${start} — Bloque catch {} vacío prohibido (error silenciado).`
            );
          } else {
            let hasOnlyLogsOrNeutralReturns = true;
            let hasLogCall = false;

            for (const stmt of stmts) {
              if (ts.isExpressionStatement(stmt) && isLogOnlyExpression(stmt.expression)) {
                hasLogCall = true;
                continue;
              }
              if (isNeutralReturnStatement(stmt)) {
                continue;
              }
              hasOnlyLogsOrNeutralReturns = false;
              break;
            }

            if (hasOnlyLogsOrNeutralReturns) {
              const reason = hasLogCall
                ? 'catch solo-log sin propagar error ni notificar estado visible'
                : 'catch que convierte error en retorno neutro silencioso';
              violations.push(`[REGLA 2] ${relPath}:${start} — ${reason}.`);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }

  return violations;
}

function unwrapExpression(expr) {
  let curr = expr;
  while (
    curr &&
    (ts.isParenthesizedExpression(curr) ||
      ts.isAsExpression(curr) ||
      ts.isNonNullExpression(curr))
  ) {
    curr = curr.expression;
  }
  return curr;
}

function isSupabaseImportSpecifier(spec) {
  const norm = normalizePath(spec);
  return /(?:^|\/)(?:supabaseClient|lib\/supabase)(?:\.[jt]s)?$/i.test(norm);
}

/**
 * Regla 3: Frontera de datos por sitio.
 * - Fuera de data/repositories/: prohíbe nuevos imports de supabaseClient/lib/supabase
 *   y nuevas llamadas supabase.(from|rpc|auth|channel) en líneas añadidas (incluso en archivos heredados).
 * - Dentro de data/repositories/: prohíbe .rpc() dinámico y nuevas escrituras directas
 *   .from(...).insert|update|upsert|delete en líneas añadidas.
 */
export function checkRule3DataBoundary(relPath, rawContent, addedLines) {
  if (isTestFile(relPath)) return [];
  const norm = normalizePath(relPath);
  if (SUPABASE_CLIENT_EXEMPT.has(norm)) return [];

  const inRepositories = norm.startsWith(REPOSITORY_PREFIX);
  const violations = [];

  for (const { code, startLine } of extractScriptBlocksWithOffset(relPath, rawContent)) {
    const sf = ts.createSourceFile(relPath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const supabaseIdentifiers = new Set(['supabase']);

    // Recolectar alias importados de supabaseClient / lib/supabase
    function collectAliases(node) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const spec = node.moduleSpecifier.text;
        if (isSupabaseImportSpecifier(spec)) {
          const lineNum = getLineNumber(sf, node.getStart(sf), startLine);
          if (!inRepositories && (!addedLines || addedLines.has(lineNum))) {
            violations.push(
              `[REGLA 3] ${relPath}:${lineNum} — Prohibido importar cliente Supabase (${spec}) fuera de data/repositories/.`
            );
          }
          const clause = node.importClause;
          if (clause?.name) supabaseIdentifiers.add(clause.name.text);
          if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              supabaseIdentifiers.add(el.name.text);
            }
          }
        }
      }
      ts.forEachChild(node, collectAliases);
    }
    collectAliases(sf);

    function hasFromInChain(expr) {
      let curr = expr;
      while (curr) {
        if (ts.isCallExpression(curr) && ts.isPropertyAccessExpression(curr.expression)) {
          if (curr.expression.name.text === 'from') return true;
          curr = curr.expression.expression;
        } else if (ts.isPropertyAccessExpression(curr)) {
          curr = curr.expression;
        } else {
          break;
        }
      }
      return false;
    }

    function visit(node) {
      // 3A. Llamadas directas supabase.(from|rpc|auth|channel) fuera de data/repositories/
      if (!inRepositories && ts.isPropertyAccessExpression(node) && SUPABASE_APIS.has(node.name.text)) {
        const targetExpr = unwrapExpression(node.expression);
        if (ts.isIdentifier(targetExpr) && supabaseIdentifiers.has(targetExpr.text)) {
          const { start, end } = getNodeLineRange(sf, node, startLine);
          if (rangeTouchesAddedLines(start, end, addedLines)) {
            const methodLine = getLineNumber(sf, node.name.getStart(sf), startLine);
            violations.push(
              `[REGLA 3] ${relPath}:${methodLine} — Prohibido agregar llamada directa ${targetExpr.text}.${node.name.text}() fuera de data/repositories/.`
            );
          }
        }
      }

      // 3B. Dentro de data/repositories/: .rpc() no literal y nuevas escrituras .from().insert|update|upsert|delete
      if (inRepositories && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const methodName = node.expression.name.text;
        const methodLine = getLineNumber(sf, node.expression.name.getStart(sf), startLine);
        const callEndLine = getLineNumber(sf, node.getEnd(), startLine);
        const callHeadTouched = rangeTouchesAddedLines(methodLine, callEndLine, addedLines);

        if (methodName === 'rpc' && callHeadTouched) {
          const arg = unwrapExpression(node.arguments[0]);
          const isLiteral =
            arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg));
          if (!isLiteral) {
            violations.push(
              `[REGLA 3] ${relPath}:${methodLine} — Llamada .rpc() con nombre dinámico prohibida; usa un literal de texto.`
            );
          }
        }

        if (
          WRITE_OPS.has(methodName) &&
          norm !== 'frontend/src/data/repositories/supabaseAdapter.ts' &&
          hasFromInChain(node.expression.expression) &&
          callHeadTouched
        ) {
          violations.push(
            `[REGLA 3] ${relPath}:${methodLine} — Escritura directa .from().${methodName}() prohibida en código nuevo; delega la mutación a un RPC.`
          );
        }
      }

      ts.forEachChild(node, visit);
    }
    visit(sf);
  }

  return violations;
}

function getLiteralKey(expr) {
  if (!expr) return null;
  if (expr.kind === ts.SyntaxKind.TrueKeyword) return 'bool:true';
  if (expr.kind === ts.SyntaxKind.FalseKeyword) return 'bool:false';
  if (expr.kind === ts.SyntaxKind.NullKeyword) return 'null';
  if (ts.isNumericLiteral(expr)) return `num:${expr.text}`;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return `str:${expr.text}`;
  }
  return null;
}

export function countExpectCalls(relPath, rawContent) {
  let count = 0;
  for (const { code } of extractScriptBlocksWithOffset(relPath, rawContent)) {
    const sf = ts.createSourceFile(relPath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    function visit(node) {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'expect'
      ) {
        count += 1;
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  return count;
}

/**
 * Regla 6: Anti-testwashing en *.spec.ts / *.test.ts.
 * - Bloquea .skip / .only / .todo / xit / xdescribe / fit / fdescribe en líneas añadidas.
 * - Bloquea aserciones tautológicas (expect(true).toBe(true), expect(1).toBe(1), expect(true).toBeTruthy()).
 * - Bloquea caída neta de expect() en tests modificados cuando el diff toca código productivo.
 */
export function checkRule6Testwashing(relPath, rawContent, addedLines, options = {}) {
  if (!isTestFile(relPath)) return [];
  const { baseContent = null, hasProductChanges = false } = options;
  const violations = [];

  for (const { code, startLine } of extractScriptBlocksWithOffset(relPath, rawContent)) {
    const sf = ts.createSourceFile(relPath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    function visit(node) {
      if (ts.isCallExpression(node)) {
        const exprStartLine = getLineNumber(sf, node.expression.getStart(sf), startLine);
        const exprEndLine = getLineNumber(sf, node.expression.getEnd(), startLine);
        const exprTouched = rangeTouchesAddedLines(exprStartLine, exprEndLine, addedLines);

        // 6A. xit / xtest / xdescribe / fit / fdescribe
        if (exprTouched && ts.isIdentifier(node.expression) && SKIP_TEST_IDENTIFIERS.has(node.expression.text)) {
          violations.push(
            `[REGLA 6] ${relPath}:${exprStartLine} — Testwashing prohibido: llamada a ${node.expression.text}().`
          );
        }

        // 6B. it.skip / test.only / describe.todo ... (cubre multilínea it\n  .skip())
        if (ts.isPropertyAccessExpression(node.expression)) {
          const prop = node.expression.name.text;
          const base = node.expression.expression;
          const methodLine = getLineNumber(sf, node.expression.name.getStart(sf), startLine);

          if (
            exprTouched &&
            SKIP_TEST_METHODS.has(prop) &&
            ts.isIdentifier(base) &&
            TEST_ROOT_IDENTIFIERS.has(base.text)
          ) {
            violations.push(
              `[REGLA 6] ${relPath}:${methodLine} — Testwashing prohibido: ${base.text}.${prop}().`
            );
          }

          // 6C. Aserciones tautológicas en rango tocado: expect(literal).toBe(mismo literal) o expect(true).toBeTruthy()
          const { start, end } = getNodeLineRange(sf, node, startLine);
          if (
            rangeTouchesAddedLines(start, end, addedLines) &&
            ts.isCallExpression(base) &&
            ts.isIdentifier(base.expression) &&
            base.expression.text === 'expect'
          ) {
            const actualKey = getLiteralKey(base.arguments[0]);
            if (actualKey) {
              if (EQUALITY_MATCHERS.has(prop)) {
                const expectedKey = getLiteralKey(node.arguments[0]);
                if (expectedKey && actualKey === expectedKey) {
                  violations.push(
                    `[REGLA 6] ${relPath}:${methodLine} — Aserción tautológica prohibida (${node.getText(sf)}).`
                  );
                }
              } else if (prop === 'toBeTruthy' && actualKey === 'bool:true') {
                violations.push(
                  `[REGLA 6] ${relPath}:${methodLine} — Aserción tautológica prohibida (${node.getText(sf)}).`
                );
              } else if (prop === 'toBeFalsy' && actualKey === 'bool:false') {
                violations.push(
                  `[REGLA 6] ${relPath}:${methodLine} — Aserción tautológica prohibida (${node.getText(sf)}).`
                );
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }

  // 6D. Caída neta de expect() al modificar código productivo
  if (hasProductChanges && typeof baseContent === 'string') {
    const baseCount = countExpectCalls(relPath, baseContent);
    const currCount = countExpectCalls(relPath, rawContent);
    if (currCount < baseCount) {
      violations.push(
        `[REGLA 6] ${relPath}:1 — Reducción neta de aserciones expect() (${baseCount} → ${currCount}) mientras se modifica código productivo.`
      );
    }
  }

  return violations;
}

/**
 * Ejecuta ESLint con --no-inline-config --report-unused-disable-directives sobre archivos
 * tocados de frontend/src/ y reporta únicamente diagnósticos en líneas añadidas.
 */
function runEslintOnAddedLines(repoRoot, fileEntries) {
  const frontendEntries = fileEntries.filter(
    (entry) =>
      entry.status !== 'D' &&
      entry.file.startsWith('frontend/src/') &&
      CODE_EXT_RE.test(entry.file)
  );
  if (frontendEntries.length === 0) return [];

  const frontendDir = path.join(repoRoot, 'frontend');
  const eslintBin = path.join(DEFAULT_ROOT_DIR, 'frontend', 'node_modules', 'eslint', 'bin', 'eslint.js');
  const eslintConfig = path.join(DEFAULT_ROOT_DIR, 'frontend', 'eslint.config.js');
  if (!fs.existsSync(eslintBin)) {
    throw new Error(`ESLint no encontrado en ${eslintBin}.`);
  }

  const targetPaths = frontendEntries.map((e) => path.relative(frontendDir, path.join(repoRoot, e.file)));
  const entryByAbs = new Map(
    frontendEntries.map((e) => [path.resolve(repoRoot, e.file).toLowerCase(), e])
  );

  const eslintArgs = [
    eslintBin,
    ...(fs.existsSync(eslintConfig) ? ['--config', eslintConfig] : []),
    '--no-inline-config',
    '--report-unused-disable-directives',
    '--format',
    'json',
    ...targetPaths,
  ];

  let rawJson = '';
  try {
    rawJson = execFileSync(
      process.execPath,
      eslintArgs,
      {
        cwd: frontendDir,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  } catch (err) {
    // ESLint devuelve exit code 1 cuando encuentra errores de lint y escribe JSON en stdout
    if (err.stdout && String(err.stdout).trim().startsWith('[')) {
      rawJson = String(err.stdout);
    } else {
      throw new Error(`ESLint falló inesperadamente: ${err.stderr || err.message}`);
    }
  }

  const results = JSON.parse(rawJson || '[]');
  const violations = [];
  for (const res of results) {
    const entry = entryByAbs.get(path.resolve(res.filePath).toLowerCase());
    if (!entry) continue;
    for (const msg of res.messages || []) {
      const lineNum = msg.line || 1;
      const inAdded = entry.status === 'A' || entry.addedLines.has(lineNum);
      if (!inAdded) continue;
      const ruleTag = msg.ruleId ? ` (${msg.ruleId})` : '';
      violations.push(
        `[REGLA 1 - ESLint] ${entry.file}:${lineNum} — ${msg.message}${ruleTag}`
      );
    }
  }
  return violations;
}

export function isMigrationSqlFile(relPath) {
  return /^supabase\/migrations\/.*\.sql$/i.test(normalizePath(relPath));
}

function walkFiles(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.toLowerCase().endsWith(ext))) results.push(full);
  }
  return results;
}

function resolveFrontendImport(fromFile, spec, fileSet) {
  let base;
  if (spec.startsWith('@/')) {
    base = `frontend/src/${spec.slice(2)}`;
  } else if (spec.startsWith('./') || spec.startsWith('../')) {
    base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  } else {
    return null;
  }
  const clean = base.split('?')[0];
  const candidates = [
    clean,
    `${clean}.ts`,
    `${clean}.tsx`,
    `${clean}.js`,
    `${clean}.jsx`,
    `${clean}.mjs`,
    `${clean}.vue`,
    `${clean}/index.ts`,
    `${clean}/index.js`,
    `${clean}/index.vue`,
  ];
  for (const c of candidates) {
    if (fileSet.has(c)) return c;
  }
  return null;
}

/**
 * Regla 4: Techo estricto de ciclos de importación en frontend/src (Tarjan SCC + Johnson).
 * - Máximo 2 SCCs cíclicos, núcleo <= 18 nodos, <= 29 ciclos elementales estáticos.
 * - Ningún archivo nuevo fuera de FROZEN_CYCLE_MEMBERS puede entrar en un ciclo.
 */
export function checkRule4Cycles(repoRoot, virtualOverrides = null) {
  const srcDir = path.join(repoRoot, 'frontend', 'src');
  if (!fs.existsSync(srcDir)) return [];

  const allFiles = walkFiles(srcDir, ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue']).map((abs) =>
    normalizePath(path.relative(repoRoot, abs))
  );
  const fileSet = new Set(allFiles);
  if (virtualOverrides) {
    for (const k of virtualOverrides.keys()) fileSet.add(normalizePath(k));
  }

  const adj = new Map();
  for (const f of fileSet) adj.set(f, new Set());

  for (const f of fileSet) {
    const raw =
      virtualOverrides && virtualOverrides.has(f)
        ? virtualOverrides.get(f)
        : fs.readFileSync(path.join(repoRoot, f), 'utf8');

    for (const { code } of extractScriptBlocksWithOffset(f, raw)) {
      const sf = ts.createSourceFile(f, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      ts.forEachChild(sf, (node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const target = resolveFrontendImport(f, node.moduleSpecifier.text, fileSet);
          if (target && target !== f) adj.get(f).add(target);
        }
      });
    }
  }

  // Tarjan SCC
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const cyclicSccs = [];

  function strongconnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) cyclicSccs.push(scc.sort());
    }
  }

  for (const v of adj.keys()) {
    if (!indices.has(v)) strongconnect(v);
  }

  // Enumeración de ciclos elementales (Johnson acotado a MAX_ELEMENTARY_CYCLES + 1)
  function countCyclesInScc(scc, cap) {
    const nodes = [...scc].sort();
    const nodeSet = new Set(nodes);
    let total = 0;

    for (let i = 0; i < nodes.length; i += 1) {
      if (total > cap) break;
      const start = nodes[i];
      const allowed = new Set(nodes.slice(i));
      const blocked = new Set();
      const B = new Map();

      function unblock(u) {
        blocked.delete(u);
        const bu = B.get(u);
        if (bu) {
          for (const w of bu) {
            if (blocked.has(w)) unblock(w);
          }
          bu.clear();
        }
      }

      function circuit(v) {
        if (total > cap) return false;
        let found = false;
        blocked.add(v);
        for (const w of adj.get(v) || []) {
          if (!allowed.has(w) || !nodeSet.has(w)) continue;
          if (w === start) {
            total += 1;
            found = true;
            if (total > cap) return true;
          } else if (!blocked.has(w)) {
            if (circuit(w)) found = true;
          }
        }
        if (found) {
          unblock(v);
        } else {
          for (const w of adj.get(v) || []) {
            if (!allowed.has(w) || !nodeSet.has(w)) continue;
            if (!B.has(w)) B.set(w, new Set());
            B.get(w).add(v);
          }
        }
        return found;
      }

      circuit(start);
    }
    return total;
  }

  const violations = [];
  const intruders = [];
  let maxSccSize = 0;
  let totalCycles = 0;

  for (const scc of cyclicSccs) {
    if (scc.length > maxSccSize) maxSccSize = scc.length;
    for (const member of scc) {
      if (!FROZEN_CYCLE_MEMBERS.has(member)) intruders.push(member);
    }
    totalCycles += countCyclesInScc(scc, MAX_ELEMENTARY_CYCLES + 1);
  }

  if (intruders.length > 0) {
    violations.push(
      `[REGLA 4] ${intruders[0]}:1 — Nuevo archivo introducido en ciclo de importación (prohibido expandir deuda circular): ${intruders.join(', ')}.`
    );
  }
  if (cyclicSccs.length > MAX_CYCLIC_SCCS) {
    violations.push(
      `[REGLA 4] frontend/src:1 — Número de componentes cíclicos (SCC) subió de ${MAX_CYCLIC_SCCS} a ${cyclicSccs.length}.`
    );
  }
  if (maxSccSize > MAX_CORE_SCC_SIZE) {
    violations.push(
      `[REGLA 4] frontend/src:1 — El núcleo cíclico creció de ${MAX_CORE_SCC_SIZE} a ${maxSccSize} archivos.`
    );
  }
  if (totalCycles > MAX_ELEMENTARY_CYCLES) {
    violations.push(
      `[REGLA 4] frontend/src:1 — Ciclos elementales estáticos subieron por encima del techo (${MAX_ELEMENTARY_CYCLES}).`
    );
  }

  return violations;
}

/**
 * Divide SQL en sentencias respetando comentarios (--, /* *\/), strings ('...') y dollar-quoting ($tag$...$tag$).
 */
export function splitSqlStatements(rawSql) {
  const src = String(rawSql || '');
  const statements = [];
  let buf = '';
  let line = 1;
  let stmtStartLine = 1;
  let hasCode = false;

  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    // Comentario de línea --
    if (ch === '-' && next === '-') {
      while (i < src.length && src[i] !== '\n') i += 1;
      buf += ' ';
      continue;
    }

    // Comentario de bloque /* */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      buf += ' ';
      continue;
    }

    // String literal '...'
    if (ch === "'") {
      if (!hasCode) {
        stmtStartLine = line;
        hasCode = true;
      }
      buf += ch;
      i += 1;
      while (i < src.length) {
        const c = src[i];
        buf += c;
        if (c === '\n') line += 1;
        if (c === "'" && src[i + 1] === "'") {
          buf += src[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (c === "'") break;
      }
      continue;
    }

    // Dollar-quoting $tag$ ... $tag$
    if (ch === '$') {
      const m = /^\$([a-zA-Z0-9_]*)\$/.exec(src.slice(i));
      if (m) {
        if (!hasCode) {
          stmtStartLine = line;
          hasCode = true;
        }
        const tag = m[0];
        buf += tag;
        i += tag.length;
        const closeIdx = src.indexOf(tag, i);
        if (closeIdx === -1) {
          const rest = src.slice(i);
          for (const c of rest) if (c === '\n') line += 1;
          buf += rest;
          i = src.length;
        } else {
          const inner = src.slice(i, closeIdx);
          for (const c of inner) if (c === '\n') line += 1;
          buf += inner + tag;
          i = closeIdx + tag.length;
        }
        continue;
      }
    }

    if (ch === '\n') line += 1;

    if (ch === ';') {
      const trimmed = buf.trim();
      if (trimmed) {
        statements.push({ sql: trimmed, line: stmtStartLine });
      }
      buf = '';
      hasCode = false;
      i += 1;
      continue;
    }

    if (!hasCode && !/\s/.test(ch)) {
      stmtStartLine = line;
      hasCode = true;
    }
    buf += ch;
    i += 1;
  }

  const tail = buf.trim();
  if (tail) statements.push({ sql: tail, line: stmtStartLine });
  return statements;
}

/**
 * Elimina comentarios SQL (-- y /* *\/) incluso dentro de cuerpos $$...$$,
 * preservando literales de cadena ('...') para no mutilar valores de texto.
 */
export function stripSqlCommentsPreservingStrings(sql) {
  const src = String(sql || '');
  let out = '';
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < src.length) {
        const c = src[i];
        out += c;
        if (c === "'" && src[i + 1] === "'") {
          out += src[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (c === "'") break;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      while (i < src.length && src[i] !== '\n') i += 1;
      out += ' ';
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Regla 2 (SQL) + Regla 5 (Higiene de Migraciones SQL):
 *   - Regla 2-SQL: EXCEPTION WHEN OTHERS sin RAISE; guardia evasiva con information_schema.tables.
 *   - Regla 5.1: CREATE TABLE sin ENABLE ROW LEVEL SECURITY o sin GRANT explícito.
 *   - Regla 5.2: CREATE POLICY de escritura con (true) y políticas sin helper centralizado.
 *   - Regla 5.3: CREATE FUNCTION ... SECURITY DEFINER (no trigger) sin SET search_path o sin chequeo identidad/tienda.
 */
export function checkRule5MigrationSql(relPath, rawSql) {
  const statements = splitSqlStatements(rawSql);
  const violations = [];

  const createdTables = [];
  const rlsEnabledTables = new Set();
  const grantedTables = new Set();

  for (const { sql: rawStmt, line } of statements) {
    const sql = stripSqlCommentsPreservingStrings(rawStmt);

    // Regla 2-SQL: EXCEPTION WHEN OTHERS sin RAISE
    const exceptionRegex = /EXCEPTION\s+WHEN\s+OTHERS\s+THEN([\s\S]*?)(?:\bEND\b\s*;|\bWHEN\b\s+|\bEND\b\s*$)/gi;
    let exMatch;
    while ((exMatch = exceptionRegex.exec(sql))) {
      const body = exMatch[1] || '';
      if (!/\bRAISE\b/i.test(body)) {
        violations.push(
          `[REGLA 2 - SQL] ${relPath}:${line} — Bloque EXCEPTION WHEN OTHERS sin RAISE explícito (prohibido silenciar errores).`
        );
      }
    }

    // Regla 2-SQL: IF EXISTS (... information_schema.tables ...)
    if (/IF\s+(?:NOT\s+)?EXISTS\s*\([\s\S]{0,240}information_schema\.tables/i.test(sql)) {
      violations.push(
        `[REGLA 2 - SQL] ${relPath}:${line} — Guardia evasiva con information_schema.tables prohibida.`
      );
    }

    // Recolectar CREATE TABLE
    const createTableMatch = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-zA-Z_][a-zA-Z0-9_]*)/i.exec(
      sql
    );
    if (createTableMatch) {
      createdTables.push({ name: createTableMatch[1].toLowerCase(), line });
    }

    // Recolectar ALTER TABLE ... ENABLE ROW LEVEL SECURITY
    const rlsMatch = /^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.exec(
      sql
    );
    if (rlsMatch) {
      rlsEnabledTables.add(rlsMatch[1].toLowerCase());
    }

    // Recolectar GRANT ... ON [TABLE] <tabla>
    const grantMatch = /^\s*GRANT\s+[\s\S]{1,120}\bON\s+(?:TABLE\s+)?(?:public\.)?([a-zA-Z_][a-zA-Z0-9_]*)\b/i.exec(
      sql
    );
    if (grantMatch) {
      grantedTables.add(grantMatch[1].toLowerCase());
    }

    // Regla 5.2: CREATE POLICY
    if (/^\s*CREATE\s+POLICY\b/i.test(sql)) {
      const isServiceRoleOnly = /\bTO\s+service_role\b/i.test(sql);
      if (!isServiceRoleOnly) {
        const isSelectOnly = /\bFOR\s+SELECT\b/i.test(sql);
        const hasTrivialTrue = /\b(?:USING|WITH\s+CHECK)\s*\(\s*true\s*\)/i.test(sql);
        if (!isSelectOnly && hasTrivialTrue) {
          violations.push(
            `[REGLA 5 - SQL] ${relPath}:${line} — Política RLS de escritura trivialmente verdadera (true) prohibida.`
          );
        }
        const usesHelper = CENTRALIZED_RLS_HELPERS.some((h) => new RegExp(`\\b${h}\\s*\\(`, 'i').test(sql));
        if (!usesHelper) {
          violations.push(
            `[REGLA 5 - SQL] ${relPath}:${line} — CREATE POLICY sin helper centralizado de acceso (${CENTRALIZED_RLS_HELPERS.slice(0, 4).join(', ')}...).`
          );
        }
      }
    }

    // Regla 5.3: CREATE FUNCTION ... SECURITY DEFINER
    const fnMatch = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?([a-zA-Z_][a-zA-Z0-9_]*)/i.exec(sql);
    if (fnMatch && /\bSECURITY\s+DEFINER\b/i.test(sql)) {
      const fnName = fnMatch[1];
      const isTrigger = /\bRETURNS\s+trigger\b/i.test(sql);
      if (!isTrigger) {
        if (!/\bSET\s+search_path\s*(?:=|\bTO\b)/i.test(sql)) {
          violations.push(
            `[REGLA 5 - SQL] ${relPath}:${line} — Función SECURITY DEFINER '${fnName}' sin SET search_path explícito.`
          );
        }
        const hasIdentityCheck = SECURITY_DEFINER_IDENTITY_HELPERS.some((h) =>
          new RegExp(`\\b${h.replace('.', '\\.')}\\s*\\(`, 'i').test(sql)
        );
        if (!hasIdentityCheck) {
          violations.push(
            `[REGLA 5 - SQL] ${relPath}:${line} — Función SECURITY DEFINER '${fnName}' sin chequeo de identidad/tienda.`
          );
        }
      }
    }
  }

  for (const tbl of createdTables) {
    if (!rlsEnabledTables.has(tbl.name)) {
      violations.push(
        `[REGLA 5 - SQL] ${relPath}:${tbl.line} — CREATE TABLE ${tbl.name} sin ENABLE ROW LEVEL SECURITY en la misma migración.`
      );
    }
    if (!grantedTables.has(tbl.name)) {
      violations.push(
        `[REGLA 5 - SQL] ${relPath}:${tbl.line} — CREATE TABLE ${tbl.name} sin GRANT explícito en la misma migración.`
      );
    }
  }

  return violations;
}

function getPropertyKeyName(prop, sf) {
  if (!prop.name) return null;
  if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) return prop.name.text;
  return prop.name.getText(sf).replace(/^["']|["']$/g, '');
}

function normalizeTypeText(sf, node) {
  return node.getText(sf).replace(/\s+/g, ' ').trim();
}

function extractObjectProperties(typeLiteralNode, sf) {
  const map = new Map();
  if (!typeLiteralNode || !ts.isTypeLiteralNode(typeLiteralNode)) return map;
  for (const member of typeLiteralNode.members) {
    if (ts.isPropertySignature(member) && member.type) {
      const key = getPropertyKeyName(member, sf);
      if (key) map.set(key, member);
    }
  }
  return map;
}

export function parseDatabaseTypesStructure(tsContent) {
  const sf = ts.createSourceFile('database.types.ts', tsContent, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let dbTypeNode = null;

  ts.forEachChild(sf, (node) => {
    if (ts.isTypeAliasDeclaration(node) && node.name.text === 'Database' && ts.isTypeLiteralNode(node.type)) {
      dbTypeNode = node.type;
    }
  });

  if (!dbTypeNode) return null;

  const schemas = extractObjectProperties(dbTypeNode, sf);
  const publicProp = schemas.get('public');
  if (!publicProp || !ts.isTypeLiteralNode(publicProp.type)) return null;

  const publicSections = extractObjectProperties(publicProp.type, sf);
  const tables = new Map();
  const views = new Map();
  const functions = new Map();
  const enums = new Map();

  const tablesNode = publicSections.get('Tables')?.type;
  for (const [tblName, tblProp] of extractObjectProperties(tablesNode, sf)) {
    const tblFields = extractObjectProperties(tblProp.type, sf);
    const sections = {};
    for (const sec of ['Row', 'Insert', 'Update']) {
      const cols = new Map();
      const secNode = tblFields.get(sec)?.type;
      for (const [colName, colProp] of extractObjectProperties(secNode, sf)) {
        const opt = colProp.questionToken ? '?' : '';
        cols.set(colName, `${opt}:${normalizeTypeText(sf, colProp.type)}`);
      }
      sections[sec] = cols;
    }
    tables.set(tblName, sections);
  }

  const viewsNode = publicSections.get('Views')?.type;
  for (const [viewName, viewProp] of extractObjectProperties(viewsNode, sf)) {
    const viewFields = extractObjectProperties(viewProp.type, sf);
    const cols = new Map();
    const rowNode = viewFields.get('Row')?.type;
    for (const [colName, colProp] of extractObjectProperties(rowNode, sf)) {
      cols.set(colName, normalizeTypeText(sf, colProp.type));
    }
    views.set(viewName, cols);
  }

  const fnsNode = publicSections.get('Functions')?.type;
  for (const [fnName, fnProp] of extractObjectProperties(fnsNode, sf)) {
    const fnFields = extractObjectProperties(fnProp.type, sf);
    functions.set(fnName, {
      Args: fnFields.get('Args') ? normalizeTypeText(sf, fnFields.get('Args').type) : '',
      Returns: fnFields.get('Returns') ? normalizeTypeText(sf, fnFields.get('Returns').type) : '',
    });
  }

  const enumsNode = publicSections.get('Enums')?.type;
  for (const [enumName, enumProp] of extractObjectProperties(enumsNode, sf)) {
    enums.set(enumName, normalizeTypeText(sf, enumProp.type));
  }

  return { tables, views, functions, enums };
}

/**
 * Regla 5.4: Comparación estructural 0-diff entre tipos generados por BD y database.types.ts.
 */
export function compareDatabaseTypes(expectedContent, actualContent) {
  const expected = parseDatabaseTypesStructure(expectedContent);
  const actual = parseDatabaseTypesStructure(actualContent);
  const violations = [];

  if (!expected) {
    return [`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — No se pudo parsear 'Database.public' en los tipos generados por BD.`];
  }
  if (!actual) {
    return [`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — No se pudo parsear 'Database.public' en ${DATABASE_TYPES_REL_PATH}.`];
  }

  // Tablas
  for (const [tbl, expSecs] of expected.tables) {
    if (!actual.tables.has(tbl)) {
      violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Tabla '${tbl}' existe en BD pero falta en database.types.ts.`);
      continue;
    }
    const actSecs = actual.tables.get(tbl);
    for (const sec of ['Row', 'Insert', 'Update']) {
      for (const [col, expType] of expSecs[sec]) {
        if (!actSecs[sec].has(col)) {
          violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Columna '${tbl}.${col}' (${sec}) falta en database.types.ts.`);
        } else if (actSecs[sec].get(col) !== expType) {
          violations.push(
            `[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Tipo distinto en '${tbl}.${col}' (${sec}): esperado '${expType}', actual '${actSecs[sec].get(col)}'.`
          );
        }
      }
      for (const col of actSecs[sec].keys()) {
        if (!expSecs[sec].has(col)) {
          violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Columna fantasma '${tbl}.${col}' (${sec}) ya no existe en BD.`);
        }
      }
    }
  }
  for (const tbl of actual.tables.keys()) {
    if (!expected.tables.has(tbl)) {
      violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Tabla fantasma '${tbl}' en database.types.ts no existe en BD.`);
    }
  }

  // Funciones / RPCs
  for (const [fn, expSig] of expected.functions) {
    if (!actual.functions.has(fn)) {
      violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — RPC '${fn}' existe en BD pero falta en database.types.ts.`);
      continue;
    }
    const actSig = actual.functions.get(fn);
    if (actSig.Args !== expSig.Args || actSig.Returns !== expSig.Returns) {
      violations.push(
        `[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Firma desfasada en RPC '${fn}' respecto a BD.`
      );
    }
  }
  for (const fn of actual.functions.keys()) {
    if (!expected.functions.has(fn)) {
      violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — RPC fantasma '${fn}' en database.types.ts ya no existe en BD.`);
    }
  }

  // Vistas y Enums
  for (const v of expected.views.keys()) {
    if (!actual.views.has(v)) violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Vista '${v}' falta en database.types.ts.`);
  }
  for (const v of actual.views.keys()) {
    if (!expected.views.has(v)) violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Vista fantasma '${v}' no existe en BD.`);
  }
  for (const [e, expDef] of expected.enums) {
    if (!actual.enums.has(e)) violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Enum '${e}' falta en database.types.ts.`);
    else if (actual.enums.get(e) !== expDef) violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Enum '${e}' desfasado en database.types.ts.`);
  }
  for (const e of actual.enums.keys()) {
    if (!expected.enums.has(e)) violations.push(`[REGLA 5 - Tipos] ${DATABASE_TYPES_REL_PATH}:1 — Enum fantasma '${e}' no existe en BD.`);
  }

  return violations;
}

function collectDiffEntries(repoRoot, mode, baseRef) {
  let diffText = '';
  const entries = new Map();

  if (mode === 'pre-commit') {
    diffText = runGit(repoRoot, ['diff', '--cached', '--unified=0', '--no-color', '--no-renames']);
    for (const [k, v] of parseUnifiedDiff(diffText)) entries.set(k, v);
  } else if (mode === 'ci') {
    const resolved = runGit(repoRoot, ['rev-parse', '--verify', baseRef], true)?.trim();
    if (!resolved) {
      throw new Error(`No se pudo resolver la referencia base '${baseRef}' para --ci.`);
    }
    diffText = runGit(repoRoot, ['diff', '--unified=0', '--no-color', '--no-renames', `${resolved}...HEAD`]);
    for (const [k, v] of parseUnifiedDiff(diffText)) entries.set(k, v);
  } else {
    // --local: compara el árbol actual (staged + unstaged) contra baseRef (default HEAD)
    const ref = baseRef || 'HEAD';
    diffText = runGit(repoRoot, ['diff', '--unified=0', '--no-color', '--no-renames', ref]);
    for (const [k, v] of parseUnifiedDiff(diffText)) entries.set(k, v);

    // Incluir archivos nuevos untracked dentro de rutas vigiladas (código, migraciones o gobernanza)
    const untrackedRaw = runGit(repoRoot, ['ls-files', '--others', '--exclude-standard'], true);
    for (const rawLine of (untrackedRaw || '').split(/\r?\n/)) {
      const rel = normalizePath(rawLine);
      if (
        !rel ||
        (!isTrackedCodeFile(rel) && !isMigrationSqlFile(rel) && !isProtectedGovernancePath(rel)) ||
        entries.has(rel)
      ) {
        continue;
      }
      const abs = path.join(repoRoot, rel);
      if (!fs.existsSync(abs)) continue;
      const lineCount = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length;
      const addedLines = new Set();
      for (let i = 1; i <= lineCount; i += 1) addedLines.add(i);
      entries.set(rel, { file: rel, status: 'A', addedLines, removedCount: 0 });
    }
  }

  const all = Array.from(entries.values());
  return {
    allEntries: all,
    codeEntries: all.filter((e) => isTrackedCodeFile(e.file)),
    migrationEntries: all.filter((e) => isMigrationSqlFile(e.file)),
  };
}

function readCandidateContent(repoRoot, relPath, mode) {
  if (mode === 'pre-commit') {
    return runGit(repoRoot, ['show', `:${relPath}`], true);
  }
  const abs = path.join(repoRoot, relPath);
  if (!fs.existsSync(abs)) return null;
  return fs.readFileSync(abs, 'utf8');
}

function readBaseContent(repoRoot, relPath, baseRef) {
  return runGit(repoRoot, ['show', `${baseRef}:${relPath}`], true);
}

export function assertLocalDbUrl(dbUrl) {
  if (!dbUrl) return;
  const lower = String(dbUrl).toLowerCase();
  if (!lower.includes('127.0.0.1') && !lower.includes('localhost')) {
    throw new Error(
      'BLOQUEO DE SEGURIDAD: --db-url / EPHEMERAL_DB_URL debe apuntar exclusivamente a localhost/127.0.0.1.'
    );
  }
}

export function checkProtectedPaths(
  allEntries,
  { allowGovernanceEdits = false, baselineBaseRaw = null, baselineCandRaw = null } = {}
) {
  const violations = [];

  for (const entry of allEntries) {
    if (!allowGovernanceEdits && isProtectedGovernancePath(entry.file)) {
      violations.push(
        `[REGLA 0 - INMUTABILIDAD] ${entry.file}:1 — Prohibido modificar o manipular archivos protegidos de la aduana/gobernanza.`
      );
    }
    if (entry.file === BASELINE_WALLS_REL_PATH) {
      if (entry.status === 'D') {
        violations.push(
          `[REGLA 0 - INMUTABILIDAD] ${BASELINE_WALLS_REL_PATH}:1 — Prohibido eliminar ${BASELINE_WALLS_REL_PATH}.`
        );
      } else if (baselineCandRaw !== null) {
        for (const err of checkBaselineMonotonicity(baselineBaseRaw, baselineCandRaw)) {
          violations.push(`[REGLA 0 - INMUTABILIDAD] ${err}`);
        }
      }
    }
  }

  return violations;
}

export function evaluateAduana({
  repoRoot = DEFAULT_ROOT_DIR,
  mode = 'local',
  baseRef = null,
  dbUrl = null,
  dbTypesFile = null,
  allowGovernanceEdits = false,
} = {}) {
  const effectiveBase = baseRef || (mode === 'ci' ? 'origin/master' : 'HEAD');
  const { allEntries, codeEntries, migrationEntries } = collectDiffEntries(repoRoot, mode, effectiveBase);

  // En CI sobre pull_request jamás se permite saltar la guardia de rutas protegidas
  const effectiveAllowGovernance =
    mode === 'ci' && process.env.GITHUB_EVENT_NAME === 'pull_request' ? false : allowGovernanceEdits;

  const hasBaselineEdit = allEntries.some((e) => e.file === BASELINE_WALLS_REL_PATH);
  const baselineBaseRaw = hasBaselineEdit
    ? readBaseContent(repoRoot, BASELINE_WALLS_REL_PATH, effectiveBase)
    : null;
  const baselineCandRaw = hasBaselineEdit
    ? readCandidateContent(repoRoot, BASELINE_WALLS_REL_PATH, mode)
    : null;

  const protectedViolations = checkProtectedPaths(allEntries, {
    allowGovernanceEdits: effectiveAllowGovernance,
    baselineBaseRaw,
    baselineCandRaw,
  });

  const effectiveDbUrl = dbUrl || process.env.EPHEMERAL_DB_URL || null;
  const totalFiles = codeEntries.length + migrationEntries.length;
  const protectedChecked = allEntries.filter(
    (e) => isProtectedGovernancePath(e.file) || e.file === BASELINE_WALLS_REL_PATH
  ).length;

  if (totalFiles === 0 && protectedViolations.length === 0 && !dbTypesFile && !effectiveDbUrl) {
    return { ok: true, filesChecked: protectedChecked, violations: [] };
  }

  const hasProductChanges = codeEntries.some((e) => !isTestFile(e.file));
  const violations = [...protectedViolations];

  for (const entry of codeEntries) {
    if (entry.status === 'D') continue;
    const content = readCandidateContent(repoRoot, entry.file, mode);
    if (content === null) continue;

    const addedLines = entry.status === 'A' ? null : entry.addedLines;

    // Regla 1 (AST + directivas inline)
    violations.push(...checkRule1TypesAndSuppressions(entry.file, content, addedLines));

    // Regla 2 (TS/Vue)
    violations.push(...checkRule2SilentCatches(entry.file, content, addedLines));

    // Regla 3 (Frontera de datos por sitio)
    violations.push(...checkRule3DataBoundary(entry.file, content, addedLines));

    // Regla 6 (Anti-testwashing)
    if (isTestFile(entry.file)) {
      const baseContent =
        entry.status === 'M' ? readBaseContent(repoRoot, entry.file, effectiveBase) : null;
      violations.push(
        ...checkRule6Testwashing(entry.file, content, addedLines, {
          baseContent,
          hasProductChanges,
        })
      );
    }
  }

  // Regla 1 (ESLint --no-inline-config en líneas añadidas)
  if (mode !== 'pre-commit' && codeEntries.length > 0) {
    violations.push(...runEslintOnAddedLines(repoRoot, codeEntries));
  }

  // Regla 4 (Ciclos Tarjan en frontend/src cuando el diff toca código frontend)
  if (mode !== 'pre-commit' && codeEntries.some((e) => e.file.startsWith('frontend/src/'))) {
    violations.push(...checkRule4Cycles(repoRoot));
  }

  // Regla 2-SQL y Regla 5 (Migraciones SQL nuevas/modificadas)
  for (const mig of migrationEntries) {
    if (mig.status === 'D') continue;
    const sql = readCandidateContent(repoRoot, mig.file, mode);
    if (sql !== null) {
      violations.push(...checkRule5MigrationSql(mig.file, sql));
    }
  }

  // Regla 5.4 (Paridad 0-diff de database.types.ts cuando se entrega --db-types-file o --db-url / EPHEMERAL_DB_URL)
  if (dbTypesFile || effectiveDbUrl) {
    const actualTypesContent = readCandidateContent(repoRoot, DATABASE_TYPES_REL_PATH, mode);
    if (!actualTypesContent) {
      violations.push(`[REGLA 5 - Tipos] No se encontró ${DATABASE_TYPES_REL_PATH}.`);
    } else {
      let expectedTypesContent = null;
      if (dbTypesFile) {
        expectedTypesContent = fs.readFileSync(path.resolve(repoRoot, dbTypesFile), 'utf8');
      } else if (effectiveDbUrl) {
        assertLocalDbUrl(effectiveDbUrl);
        expectedTypesContent = execFileSync(
          'supabase',
          ['gen', 'types', 'typescript', '--db-url', effectiveDbUrl],
          { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }
        );
      }
      if (expectedTypesContent !== null) {
        violations.push(...compareDatabaseTypes(expectedTypesContent, actualTypesContent));
      }
    }
  }

  return {
    ok: violations.length === 0,
    filesChecked: totalFiles + protectedChecked,
    violations,
  };
}

function runSimulationCase(simCase) {
  switch (simCase) {
    case 'any-added': {
      const sample = [
        '<template><div>Demo</div></template>',
        '<script setup lang="ts">',
        '// @ts-ignore',
        'const payload: any = ({ total: 100 } as any);',
        '// eslint-disable-next-line @typescript-eslint/no-explicit-any',
        'console.log(payload);',
        '</script>',
      ].join('\n');
      return checkRule1TypesAndSuppressions(
        'frontend/src/views/SimAnyView.vue',
        sample,
        new Set([3, 4, 5])
      );
    }

    case 'log-only-catch': {
      const sample = [
        'export async function loadData(fn: () => Promise<string[]>) {',
        '  try {',
        '    return await fn();',
        '  } catch (err) {',
        '    console.error(err);',
        '    return [];',
        '  }',
        '}',
      ].join('\n');
      return checkRule2SilentCatches(
        'frontend/src/stores/simSilentStore.ts',
        sample,
        new Set([4, 5, 6, 7])
      );
    }

    case 'store-supabase-write': {
      // Simula una línea nueva agregada dentro de un store heredado de baseline-walls.json
      const sample = [
        "import { supabase } from '../data/supabaseClient';",
        'export async function existingLegacyRead() {',
        "  return supabase.from('suppliers').select('*');",
        '}',
        'export async function newIllegalWrite() {',
        "  return supabase.from('suppliers').insert({ name: 'Acme' });",
        '}',
      ].join('\n');
      return checkRule3DataBoundary(
        'frontend/src/stores/suppliers.ts',
        sample,
        new Set([5, 6, 7])
      );
    }

    case 'testwashing': {
      const baseSpec = [
        "import { describe, it, expect } from 'vitest';",
        "describe('venta', () => {",
        "  it('valida total', () => {",
        '    expect(100).toBeGreaterThan(0);',
        '    expect(200).toBeGreaterThan(100);',
        '  });',
        '});',
      ].join('\n');
      const mutatedSpec = [
        "import { describe, it, expect } from 'vitest';",
        "describe('venta', () => {",
        "  it.skip('valida total', () => {",
        '    expect(true).toBe(true);',
        '  });',
        '});',
      ].join('\n');
      return checkRule6Testwashing(
        'frontend/src/__tests__/stores/simSale.spec.ts',
        mutatedSpec,
        new Set([3, 4]),
        { baseContent: baseSpec, hasProductChanges: true }
      );
    }

    case 'new-cycle': {
      const virtualOverrides = new Map([
        ['frontend/src/utils/simCycleA.ts', "import { b } from './simCycleB';\nexport const a = b + 1;\n"],
        ['frontend/src/utils/simCycleB.ts', "import { a } from './simCycleA';\nexport const b = a + 1;\n"],
      ]);
      return checkRule4Cycles(DEFAULT_ROOT_DIR, virtualOverrides);
    }

    case 'unsafe-migration': {
      const sql = [
        'CREATE TABLE public.sim_ledger (id uuid PRIMARY KEY, store_id uuid NOT NULL);',
        'CREATE POLICY "bad_write" ON public.sim_ledger FOR INSERT WITH CHECK (true);',
        'CREATE OR REPLACE FUNCTION public.sim_secdef(p_id uuid) RETURNS jsonb',
        'LANGUAGE plpgsql SECURITY DEFINER AS $$',
        'BEGIN',
        "  RETURN jsonb_build_object('ok', true);",
        'EXCEPTION WHEN OTHERS THEN',
        "  RETURN jsonb_build_object('ok', false);",
        'END;',
        '$$;',
      ].join('\n');
      return checkRule5MigrationSql('supabase/migrations/20990101000000_sim_unsafe.sql', sql);
    }

    case 'types-drift': {
      const expected = `
        export type Database = {
          "public": {
            Tables: {
              "sales": {
                Row: { "id": string, "total": number }
                Insert: { "id"?: string, "total": number }
                Update: { "id"?: string, "total"?: number }
              }
              "new_audit_table": {
                Row: { "id": string }
                Insert: { "id"?: string }
                Update: { "id"?: string }
              }
            }
            Views: {}
            Functions: {
              "rpc_nueva": { Args: { p_id: string }; Returns: boolean }
            }
            Enums: {}
          }
        }
      `;
      const actual = `
        export type Database = {
          "public": {
            Tables: {
              "sales": {
                Row: { "id": string, "total": string }
                Insert: { "id"?: string, "total": number }
                Update: { "id"?: string, "total"?: number }
              }
            }
            Views: {}
            Functions: {
              "rpc_fantasma": { Args: Record<string, never>; Returns: void }
            }
            Enums: {}
          }
        }
      `;
      return compareDatabaseTypes(expected, actual);
    }

    case 'tamper-verifier': {
      const fakeEntries = [
        { file: '.github/workflows/architecture-guard.yml', status: 'M' },
        { file: 'scripts/verify-aduana.mjs', status: 'M' },
        { file: 'frontend/eslint.config.js', status: 'M' },
        { file: 'contracts/baseline-walls.json', status: 'M' },
      ];
      const baseBaseline = JSON.stringify({
        walls: { emptyCatchByFile: {}, directSupabaseViewsComponentsFiles: [], directSupabaseStoresComposablesFiles: [], dynamicRpcSites: [] },
        pistaB: { totalRegisteredFindings: 0, maxAnonExecutableFunctions: 6, maxCrossTenantFindings: 2 },
      });
      const mutatedBaseline = JSON.stringify({
        walls: { emptyCatchByFile: { 'frontend/src/views/FakeView.vue': 1 }, directSupabaseViewsComponentsFiles: [], directSupabaseStoresComposablesFiles: [], dynamicRpcSites: [] },
        pistaB: { totalRegisteredFindings: 0, maxAnonExecutableFunctions: 6, maxCrossTenantFindings: 2 },
      });
      return checkProtectedPaths(fakeEntries, {
        allowGovernanceEdits: false,
        baselineBaseRaw: baseBaseline,
        baselineCandRaw: mutatedBaseline,
      });
    }

    default:
      return null;
  }
}

function handleSimulate(simCase) {
  if (simCase === 'all') {
    const cases = [
      'any-added',
      'log-only-catch',
      'store-supabase-write',
      'testwashing',
      'new-cycle',
      'unsafe-migration',
      'types-drift',
      'tamper-verifier',
    ];
    let allCaught = true;
    for (const c of cases) {
      const v = runSimulationCase(c) || [];
      if (v.length === 0) {
        allCaught = false;
        console.error(`⚠️ [SIMULATE:${c}] NO produjo bloqueo.`);
      } else {
        console.log(`✅ [SIMULATE:${c}] Bloqueado correctamente (${v.length} hallazgo(s)):`);
        for (const item of v) console.log(`   • ${item}`);
      }
    }
    process.exit(allCaught ? 0 : 1);
  }

  const violations = runSimulationCase(simCase);
  if (violations === null) {
    console.error(
      `Caso --simulate desconocido: '${simCase}'. Casos válidos: any-added | log-only-catch | store-supabase-write | testwashing | new-cycle | unsafe-migration | types-drift | tamper-verifier | all`
    );
    process.exit(2);
  }

  if (violations.length > 0) {
    console.error(`❌ [SIMULATE:${simCase}] Aduana bloqueó la trampa (${violations.length} hallazgo(s)):`);
    for (const v of violations) console.error(`  • ${v}`);
    process.exit(1);
  }

  console.log(`⚠️ [SIMULATE:${simCase}] El caso NO produjo bloqueo.`);
  process.exit(0);
}

function main() {
  const argv = process.argv.slice(2);

  if (argv.includes('--simulate')) {
    const idx = argv.indexOf('--simulate');
    handleSimulate(argv[idx + 1] || '');
    return;
  }

  const repoIdx = argv.indexOf('--repo');
  const repoRoot = repoIdx !== -1 && argv[repoIdx + 1] ? path.resolve(argv[repoIdx + 1]) : DEFAULT_ROOT_DIR;

  const baseIdx = argv.indexOf('--base');
  const baseRef = baseIdx !== -1 && argv[baseIdx + 1] ? argv[baseIdx + 1] : null;

  const dbUrlIdx = argv.indexOf('--db-url');
  const dbUrl = dbUrlIdx !== -1 && argv[dbUrlIdx + 1] ? argv[dbUrlIdx + 1] : null;

  const dbTypesIdx = argv.indexOf('--db-types-file');
  const dbTypesFile = dbTypesIdx !== -1 && argv[dbTypesIdx + 1] ? argv[dbTypesIdx + 1] : null;

  const mode = argv.includes('--pre-commit')
    ? 'pre-commit'
    : argv.includes('--ci')
      ? 'ci'
      : 'local';

  const allowGovernanceEdits =
    argv.includes('--allow-governance-edits') ||
    (mode !== 'ci' && process.env.ADUANA_ALLOW_GOVERNANCE_EDITS === '1');

  const t0 = Date.now();
  const res = evaluateAduana({ repoRoot, mode, baseRef, dbUrl, dbTypesFile, allowGovernanceEdits });
  const elapsedMs = Date.now() - t0;

  if (!res.ok) {
    console.error('========================================================================');
    console.error(`❌ BLOQUEO DE ADUANA INMUTABLE (${mode}) — ${res.violations.length} violación(es)`);
    console.error('========================================================================');
    for (const v of res.violations) console.error(`  • ${v}`);
    console.error('========================================================================');
    process.exit(1);
  }

  console.log(
    `✅ [Aduana ${mode}] Aprobado (${res.filesChecked} archivo(s) evaluados en ${elapsedMs}ms; 0 violaciones en el diff).`
  );
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
