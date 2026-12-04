#!/usr/bin/env node
/**
 * Renderizador Determinista de Contratos RPC (Fase 2 — Capa 2, 0% IA)
 *
 * Valida la estructura obligatoria de contracts/rpc/<rpc>.contract.json,
 * calcula su huella SHA-256 (normalizando fin de línea LF) e imprime en
 * español plano el significado de negocio (description_es) sin intervención LLM.
 *
 * Uso:
 *   node scripts/render-contract-summary.mjs <ruta_contrato.json>
 *   node scripts/render-contract-summary.mjs --json <ruta_contrato.json>
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

const VALID_PRIORITIES = new Set(['P1', 'P2', 'P3', 'P4']);
const VALID_SECURITY = new Set(['DEFINER', 'INVOKER']);

export function normalizeLineEndings(text) {
  return String(text).replace(/\r\n/g, '\n');
}

export function computeContractSha256(rawText) {
  const normalized = normalizeLineEndings(rawText);
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function validateContractSchema(contract) {
  const errors = [];

  if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
    return ['El contrato debe ser un objeto JSON válido.'];
  }

  if (contract.schemaVersion !== '1.0') {
    errors.push('schemaVersion debe ser "1.0".');
  }
  if (!isNonEmptyString(contract.rpcName) || !/^[a-z][a-z0-9_]*$/.test(contract.rpcName)) {
    errors.push('rpcName es obligatorio y debe estar en formato snake_case.');
  }
  if (!VALID_PRIORITIES.has(contract.priority)) {
    errors.push('priority debe ser uno de: P1, P2, P3, P4.');
  }
  if (!isNonEmptyString(contract.description_es)) {
    errors.push('description_es a nivel raíz es obligatorio y no puede estar vacío.');
  }

  // Firma
  if (!contract.signature || typeof contract.signature !== 'object') {
    errors.push('signature es obligatorio.');
  } else {
    if (!VALID_SECURITY.has(contract.signature.security)) {
      errors.push('signature.security debe ser "DEFINER" o "INVOKER".');
    }
    if (!Array.isArray(contract.signature.params)) {
      errors.push('signature.params debe ser un arreglo.');
    } else {
      contract.signature.params.forEach((p, idx) => {
        if (!p || typeof p !== 'object') {
          errors.push(`signature.params[${idx}] debe ser un objeto.`);
          return;
        }
        if (!isNonEmptyString(p.name)) errors.push(`signature.params[${idx}].name es obligatorio.`);
        if (!isNonEmptyString(p.type)) errors.push(`signature.params[${idx}].type es obligatorio.`);
        if (typeof p.required !== 'boolean') {
          errors.push(`signature.params[${idx}].required debe ser booleano.`);
        }
        if (!isNonEmptyString(p.description_es)) {
          errors.push(`signature.params[${idx}].description_es es obligatorio.`);
        }
      });
    }
    if (!contract.signature.returns || typeof contract.signature.returns !== 'object') {
      errors.push('signature.returns es obligatorio.');
    } else {
      if (!isNonEmptyString(contract.signature.returns.type)) {
        errors.push('signature.returns.type es obligatorio.');
      }
      if (!isNonEmptyString(contract.signature.returns.description_es)) {
        errors.push('signature.returns.description_es es obligatorio.');
      }
    }
  }

  // Permisos
  if (!Array.isArray(contract.permissions) || contract.permissions.length === 0) {
    errors.push('permissions debe ser un arreglo no vacío.');
  } else {
    const permIds = new Set();
    contract.permissions.forEach((perm, idx) => {
      if (!perm || typeof perm !== 'object') {
        errors.push(`permissions[${idx}] debe ser un objeto.`);
        return;
      }
      if (!isNonEmptyString(perm.id)) {
        errors.push(`permissions[${idx}].id es obligatorio.`);
      } else if (permIds.has(perm.id)) {
        errors.push(`permissions[${idx}].id duplicado: "${perm.id}".`);
      } else {
        permIds.add(perm.id);
      }
      if (!isNonEmptyString(perm.role)) {
        errors.push(`permissions[${idx}].role es obligatorio.`);
      }
      if (typeof perm.allowed !== 'boolean') {
        errors.push(`permissions[${idx}].allowed debe ser booleano.`);
      }
      if (!isNonEmptyString(perm.description_es)) {
        errors.push(`permissions[${idx}].description_es es obligatorio.`);
      }
    });
  }

  // Errores
  if (!Array.isArray(contract.errors) || contract.errors.length === 0) {
    errors.push('errors debe ser un arreglo no vacío.');
  } else {
    const errIds = new Set();
    contract.errors.forEach((item, idx) => {
      if (!item || typeof item !== 'object') {
        errors.push(`errors[${idx}] debe ser un objeto.`);
        return;
      }
      if (!isNonEmptyString(item.id)) {
        errors.push(`errors[${idx}].id es obligatorio.`);
      } else if (errIds.has(item.id)) {
        errors.push(`errors[${idx}].id duplicado: "${item.id}".`);
      } else {
        errIds.add(item.id);
      }
      if (!isNonEmptyString(item.code)) {
        errors.push(`errors[${idx}].code es obligatorio.`);
      }
      if (!isNonEmptyString(item.description_es)) {
        errors.push(`errors[${idx}].description_es es obligatorio.`);
      }
    });
  }

  // Invariantes
  if (!Array.isArray(contract.invariants) || contract.invariants.length === 0) {
    errors.push('invariants debe ser un arreglo no vacío.');
  } else {
    const invIds = new Set();
    contract.invariants.forEach((inv, idx) => {
      if (!inv || typeof inv !== 'object') {
        errors.push(`invariants[${idx}] debe ser un objeto.`);
        return;
      }
      if (!isNonEmptyString(inv.id)) {
        errors.push(`invariants[${idx}].id es obligatorio.`);
      } else if (invIds.has(inv.id)) {
        errors.push(`invariants[${idx}].id duplicado: "${inv.id}".`);
      } else {
        invIds.add(inv.id);
      }
      if (!isNonEmptyString(inv.description_es)) {
        errors.push(`invariants[${idx}].description_es es obligatorio.`);
      }
    });
  }

  // Tablas
  if (!contract.tables || typeof contract.tables !== 'object') {
    errors.push('tables es obligatorio ({ touched: string[], untouched: string[] }).');
  } else {
    if (!Array.isArray(contract.tables.touched)) {
      errors.push('tables.touched debe ser un arreglo de nombres de tabla.');
    }
    if (!Array.isArray(contract.tables.untouched)) {
      errors.push('tables.untouched debe ser un arreglo de nombres de tabla.');
    }
  }

  return errors;
}

export function renderContractSummary(contract, sha256) {
  const lines = [];
  lines.push('========================================================================');
  lines.push(`CONTRATO RPC: ${contract.rpcName}  [Prioridad: ${contract.priority}]`);
  lines.push(`SHA-256     : ${sha256}`);
  lines.push(`Propósito   : ${contract.description_es}`);
  lines.push('========================================================================');
  lines.push('');
  lines.push(`1. FIRMA Y SEGURIDAD (${contract.signature.security})`);
  if (contract.signature.params.length === 0) {
    lines.push('   (Sin parámetros)');
  } else {
    for (const p of contract.signature.params) {
      const reqLabel = p.required ? 'obligatorio' : 'opcional';
      lines.push(`   - ${p.name} (${p.type}, ${reqLabel}): ${p.description_es}`);
    }
  }
  lines.push(`   -> Retorna ${contract.signature.returns.type}: ${contract.signature.returns.description_es}`);

  lines.push('');
  lines.push(`2. PERMISOS (${contract.permissions.length})`);
  for (const perm of contract.permissions) {
    const verb = perm.allowed ? 'PERMITIDO' : 'RECHAZADO';
    lines.push(`   - [${perm.id}] (${perm.role} -> ${verb}): ${perm.description_es}`);
  }

  lines.push('');
  lines.push(`3. ERRORES DE NEGOCIO ESPERADOS (${contract.errors.length})`);
  for (const err of contract.errors) {
    lines.push(`   - [${err.id}] (${err.code}): ${err.description_es}`);
  }

  lines.push('');
  lines.push(`4. INVARIANTES CONTABLES / DE ESTADO (${contract.invariants.length})`);
  for (const inv of contract.invariants) {
    lines.push(`   - [${inv.id}]: ${inv.description_es}`);
  }

  lines.push('');
  lines.push('5. ALCANCE DE TABLAS');
  lines.push(`   - Tocadas  : ${contract.tables.touched.join(', ') || '(ninguna)'}`);
  lines.push(`   - Intocadas: ${contract.tables.untouched.join(', ') || '(ninguna)'}`);
  lines.push('========================================================================');
  return lines.join('\n');
}

function main() {
  const argv = process.argv.slice(2);
  const jsonMode = argv.includes('--json');
  const fileArg = argv.find((a) => !a.startsWith('--'));

  if (!fileArg) {
    console.error('Uso: node scripts/render-contract-summary.mjs [--json] <ruta_contrato.json>');
    process.exit(2);
  }

  const absPath = path.resolve(process.cwd(), fileArg);
  if (!fs.existsSync(absPath)) {
    console.error(`❌ Contrato no encontrado: ${absPath}`);
    process.exit(1);
  }

  const rawText = fs.readFileSync(absPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    console.error(`❌ JSON inválido en ${fileArg}: ${err.message}`);
    process.exit(1);
  }

  const validationErrors = validateContractSchema(parsed);
  if (validationErrors.length > 0) {
    console.error('❌ Contrato inválido:');
    for (const e of validationErrors) console.error(`  • ${e}`);
    process.exit(1);
  }

  const sha256 = computeContractSha256(rawText);
  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          rpcName: parsed.rpcName,
          priority: parsed.priority,
          sha256,
          counts: {
            permissions: parsed.permissions.length,
            errors: parsed.errors.length,
            invariants: parsed.invariants.length,
          },
        },
        null,
        2
      )
    );
    process.exit(0);
  }

  console.log(renderContractSummary(parsed, sha256));
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
