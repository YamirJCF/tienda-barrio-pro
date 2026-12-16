#!/usr/bin/env node
/**
 * Verificador Determinista de la Aduana Inmutable (Parte 2 — Motor git diff + Reglas 1, 2-TS, 3 y 6)
 *
 * Evalúa ÚNICAMENTE líneas/archivos tocados en el git diff (cero bloqueos por deuda histórica):
 *   - Regla 1: Cero evasiones de tipos (: any, as any, <any>), directivas @ts-* / eslint-disable
 *              en líneas añadidas + ESLint (--no-inline-config --report-unused-disable-directives) en líneas añadidas.
 *   - Regla 2 (TS/Vue): Cero catch {} vacíos ni catch solo-log / retorno neutro silencioso en bloques tocados.
 *   - Regla 3: Frontera de datos por sitio — cero imports/llamadas nuevas a supabase.(from|rpc|auth|channel)
 *              fuera de data/repositories/ (incluso en archivos heredados) y cero .from().write / .rpc(dinámico) nuevos.
 *   - Regla 6: Anti-testwashing en *.spec.ts / *.test.ts — prohíbe .skip/.only/.todo/xit/xdescribe,
 *              aserciones tautológicas y reducción neta de expect() cuando se modifica código productivo.
 *
 * Modos:
 *   node scripts/verify-aduana.mjs --local [--base HEAD] [--repo <dir>]
 *   node scripts/verify-aduana.mjs --pre-commit [--repo <dir>]
 *   node scripts/verify-aduana.mjs --ci [--base origin/master] [--repo <dir>]
 *   node scripts/verify-aduana.mjs --simulate <any-added|log-only-catch|store-supabase-write|testwashing|all>
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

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

    // Incluir archivos nuevos untracked dentro de frontend/src/ y landing/src/
    const untrackedRaw = runGit(
      repoRoot,
      ['ls-files', '--others', '--exclude-standard', '--', 'frontend/src', 'landing/src'],
      true
    );
    for (const rawLine of (untrackedRaw || '').split(/\r?\n/)) {
      const rel = normalizePath(rawLine);
      if (!rel || !isTrackedCodeFile(rel) || entries.has(rel)) continue;
      const abs = path.join(repoRoot, rel);
      if (!fs.existsSync(abs)) continue;
      const lineCount = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length;
      const addedLines = new Set();
      for (let i = 1; i <= lineCount; i += 1) addedLines.add(i);
      entries.set(rel, { file: rel, status: 'A', addedLines, removedCount: 0 });
    }
  }

  return Array.from(entries.values()).filter((e) => isTrackedCodeFile(e.file));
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

export function evaluateAduana({ repoRoot = DEFAULT_ROOT_DIR, mode = 'local', baseRef = null } = {}) {
  const effectiveBase = baseRef || (mode === 'ci' ? 'origin/master' : 'HEAD');
  const entries = collectDiffEntries(repoRoot, mode, effectiveBase);

  if (entries.length === 0) {
    return { ok: true, filesChecked: 0, violations: [] };
  }

  const hasProductChanges = entries.some((e) => !isTestFile(e.file));
  const violations = [];

  for (const entry of entries) {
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
  if (mode !== 'pre-commit') {
    violations.push(...runEslintOnAddedLines(repoRoot, entries));
  }

  return {
    ok: violations.length === 0,
    filesChecked: entries.length,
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

    default:
      return null;
  }
}

function handleSimulate(simCase) {
  if (simCase === 'all') {
    const cases = ['any-added', 'log-only-catch', 'store-supabase-write', 'testwashing'];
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
      `Caso --simulate desconocido: '${simCase}'. Casos válidos: any-added | log-only-catch | store-supabase-write | testwashing | all`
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

  const mode = argv.includes('--pre-commit')
    ? 'pre-commit'
    : argv.includes('--ci')
      ? 'ci'
      : 'local';

  const t0 = Date.now();
  const res = evaluateAduana({ repoRoot, mode, baseRef });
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
