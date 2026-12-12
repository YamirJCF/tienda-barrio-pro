#!/usr/bin/env node
/**
 * extract-persistence.mjs — Matriz de persistencia frontend → backend
 *
 * Escanea frontend/src/ en busca de referencias a tablas (`.from('x')`)
 * y RPCs (`.rpc('x')`), resuelve constantes TABLE_NAME, y cruza los
 * resultados contra:
 *   - frontend/src/types/database.types.ts (tipos generados)
 *   - supabase/migrations/ (CREATE TABLE, excluyendo _archived_unapplied)
 *   - contracts/rpc/*.contract.json (contratos RPC)
 *
 * Salida: docs/architecture/persistence-matrix.json
 *
 * Reglas AGENTS.md: toda referencia lleva evidence "archivo:línea".
 * Las discrepancias se reportan explícitamente, nunca se silencian.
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
const MIGRATIONS = path.resolve(ROOT, 'supabase', 'migrations');
const CONTRACTS = path.resolve(ROOT, 'contracts', 'rpc');
const DB_TYPES = path.resolve(SRC, 'types', 'database.types.ts');

// ─── Utilidades de filesystem ───

function walk(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, exts, out);
    } else if (exts.includes(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

// ─── Regex de referencias ───

// .from('tabla') literal; también captura `.from(TABLE_NAME)` (identificador)
const RE_FROM_LITERAL = /\.from\(\s*['"]([a-z_][a-z0-9_]*)['"]\s*\)/;
const RE_FROM_IDENT = /\.from\(\s*([A-Z_][A-Z0-9_]*)\s*\)/;
const RE_RPC = /\.rpc\(\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]/;
const RE_TABLE_CONST = /(?:const|let|var)\s+TABLE_NAME\s*=\s*['"]([a-z_][a-z0-9_]*)['"]/;
// Llamada dinámica: .rpc(variable) / .rpc(variable as any)
const RE_RPC_DYNAMIC = /\.rpc\(\s*([a-zA-Z_$][\w$]*)(?:\s+as\s+\w+)?\s*[,)]/;
// Asignación de literal a variable: rpcName = 'abrir_caja';
const RE_ASSIGN_STR = /\b([a-zA-Z_$][\w$]*)\s*=\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]\s*;?\s*$/;
// Instanciación del adaptador genérico
const RE_ADAPTER = /createSupabaseRepository\s*</;

// ─── 1. Escaneo de frontend/src ───

const sourceFiles = walk(SRC, ['.ts', '.vue']).filter(
  (f) => !f.endsWith('.d.ts')
);

const references = [];
const tableConstants = new Map(); // file -> [constName -> tableName]

for (const file of sourceFiles) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const isTest = /__tests__|\.(spec|test)\./.test(rel(file));
  const relFile = rel(file);

  // Pasada 1: constantes TABLE_NAME y variables usadas en .rpc() dinámico
  const dynamicRpcVars = new Map(); // varName -> [líneas de llamada]
  let tableConst = null; // valor de TABLE_NAME si existe
  let adapterLine = null; // línea de createSupabaseRepository

  lines.forEach((line, idx) => {
    const mConst = line.match(RE_TABLE_CONST);
    if (mConst) tableConst = mConst[1];
    const mDyn = line.match(RE_RPC_DYNAMIC);
    if (mDyn && !line.match(RE_RPC)) {
      const vars = dynamicRpcVars.get(mDyn[1]) || [];
      vars.push(idx + 1);
      dynamicRpcVars.set(mDyn[1], vars);
    }
    if (RE_ADAPTER.test(line) && adapterLine === null) adapterLine = idx + 1;
  });
  if (tableConst) tableConstants.set(relFile, tableConst);

  // Pasada 2: registro de referencias con evidencia
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    const evidence = `${relFile}:${lineNo}`;
    const push = (kind, target, extra = {}) => {
      references.push({
        file: relFile,
        line: lineNo,
        kind,
        target,
        is_test: isTest,
        evidence,
        ...extra,
      });
    };

    if (tableConst && lineNo === lines.findIndex((l) => RE_TABLE_CONST.test(l)) + 1) {
      push('table_const', tableConst, { note: 'constante TABLE_NAME' });
    }

    const mFromLit = line.match(RE_FROM_LITERAL);
    if (mFromLit) {
      push('table_ref', mFromLit[1]);
    }

    const mFromIdent = line.match(RE_FROM_IDENT);
    if (mFromIdent && !mFromLit) {
      const ident = mFromIdent[1];
      if (ident === 'TABLE_NAME' && tableConst) {
        push('table_ref', tableConst, { resolved_from: `TABLE_NAME (${ident})` });
      } else {
        push('table_ref_unresolved', ident, {
          note: 'identificador no resuelto estáticamente (posible parámetro dinámico)',
        });
      }
    }

    const mRpc = line.match(RE_RPC);
    if (mRpc) {
      push('rpc_ref', mRpc[1]);
    }

    // Llamada dinámica .rpc(var): registrar solo si la var se asigna literalmente en el archivo
    const mDyn = line.match(RE_RPC_DYNAMIC);
    if (mDyn && !mRpc && dynamicRpcVars.has(mDyn[1])) {
      // La resolución literal se registra en la línea de asignación (pasada abajo)
      push('rpc_call_dynamic', mDyn[1], {
        note: `llamada dinámica; candidatos de resolución: asignaciones de ${mDyn[1]}`,
      });
    }

    // Asignación literal a variable usada dinámicamente → referencia resuelta
    const mAssign = line.match(RE_ASSIGN_STR);
    if (mAssign && dynamicRpcVars.has(mAssign[1])) {
      const callLines = dynamicRpcVars.get(mAssign[1]).join(',');
      push('rpc_ref_dynamic', mAssign[2], {
        resolved_from: `variable '${mAssign[1]}'`,
        note: `invocada vía .rpc(${mAssign[1]}) en línea(s) ${callLines}`,
      });
    }

    // Vínculo con adaptador genérico (tabla mediada por parámetro)
    if (adapterLine && lineNo === adapterLine && tableConst) {
      push('adapter_binding', tableConst, {
        note: `tabla pasada a createSupabaseRepository() → supabaseAdapter.ts (.from(tableName) líneas 102,149,222,316,374)`,
      });
    }
  });
}

const prodRefs = references.filter((r) => !r.is_test);
const testRefs = references.filter((r) => r.is_test);

// ─── 2. Inventario backend: database.types.ts ───

const dbTypesSrc = fs.readFileSync(DB_TYPES, 'utf8');
const dbTables = [];
const dbFunctions = [];
{
  const tablesStart = dbTypesSrc.indexOf('    Tables: {');
  const functionsStart = dbTypesSrc.indexOf('    Functions: {');
  const enumsStart = dbTypesSrc.indexOf('    Enums: {');

  const tablesSection = dbTypesSrc.slice(tablesStart, functionsStart);
  const functionsSection = dbTypesSrc.slice(functionsStart, enumsStart);

  // Entradas de primer nivel: 6 espacios de indentación + nombre + ": {"
  for (const m of tablesSection.matchAll(/^      ([a-z_][a-z0-9_]*): \{$/gm)) {
    dbTables.push(m[1]);
  }
  for (const m of functionsSection.matchAll(/^      ([a-zA-Z_][a-zA-Z0-9_]*): \{$|^      ([a-zA-Z_][a-zA-Z0-9_]*): \{ Args/gm)) {
    dbFunctions.push(m[1] || m[2]);
  }
}

// ─── 3. Inventario backend: migraciones ───

const migrationFiles = [];
function collectMigrations(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectMigrations(full);
    } else if (entry.name.endsWith('.sql')) {
      migrationFiles.push(full);
    }
  }
}
collectMigrations(MIGRATIONS);

const RE_CREATE_TABLE = /CREATE TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:(?:"?\w+"?)\s*\.\s*)?"?([A-Za-z_]\w*)"?\s*\(/i;

const migrationTables = []; // { table, file, archived }
for (const file of migrationFiles) {
  const archived = rel(file).includes('_archived_unapplied');
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    const m = line.match(RE_CREATE_TABLE);
    if (m) {
      migrationTables.push({
        table: m[1],
        file: rel(file),
        line: idx + 1,
        archived,
      });
    }
  });
}

const appliedTables = [...new Set(migrationTables.filter((t) => !t.archived).map((t) => t.table))].sort();
const archivedTables = [...new Set(migrationTables.filter((t) => t.archived).map((t) => t.table))].sort();

// ─── 4. Inventario backend: contratos RPC ───

const contractRpcs = fs
  .readdirSync(CONTRACTS)
  .filter((f) => f.endsWith('.contract.json'))
  .map((f) => f.replace(/\.contract\.json$/, ''))
  .sort();

// ─── 5. Cruces y discrepancias ───

const discrepancies = [];
let dId = 0;
const addDiscrepancy = (type, detail, evidence = []) => {
  discrepancies.push({ id: `PD-${String(++dId).padStart(3, '0')}`, type, detail, evidence });
};

const prodTableRefs = [
  ...new Set(
    prodRefs
      .filter((r) => ['table_ref', 'table_const', 'adapter_binding'].includes(r.kind))
      .map((r) => r.target)
  ),
];
const prodRpcRefs = [
  ...new Set(prodRefs.filter((r) => ['rpc_ref', 'rpc_ref_dynamic'].includes(r.kind)).map((r) => r.target)),
];

// (a) Tablas en migraciones aplicadas pero ausentes en database.types.ts
for (const t of appliedTables) {
  if (!dbTables.includes(t)) {
    const mig = migrationTables.find((m) => m.table === t && !m.archived);
    addDiscrepancy(
      'table_missing_from_generated_types',
      `Tabla '${t}' existe en migraciones pero no en database.types.ts (tipos desactualizados)`,
      mig ? [`${mig.file}:${mig.line}`] : []
    );
  }
}

// (b) Tablas en database.types.ts pero ausentes en migraciones
for (const t of dbTables) {
  if (!appliedTables.includes(t)) {
    addDiscrepancy(
      'table_missing_from_migrations',
      `Tabla '${t}' existe en database.types.ts pero no en migraciones aplicadas`,
      []
    );
  }
}

// (c) Tablas referidas en código de producción pero ausentes en database.types.ts
for (const t of prodTableRefs) {
  if (!dbTables.includes(t)) {
    const ev = prodRefs
      .filter((r) => ['table_ref', 'table_const', 'adapter_binding'].includes(r.kind) && r.target === t)
      .map((r) => r.evidence);
    addDiscrepancy(
      'code_references_table_not_in_types',
      `Código de producción referencia la tabla '${t}' que no está en database.types.ts`,
      ev
    );
  }
}

// (d) RPCs invocados en producción pero ausentes en database.types.ts Functions
for (const rpc of prodRpcRefs) {
  if (!dbFunctions.includes(rpc)) {
    const ev = prodRefs
      .filter((r) => ['rpc_ref', 'rpc_ref_dynamic'].includes(r.kind) && r.target === rpc)
      .map((r) => r.evidence);
    addDiscrepancy(
      'code_calls_rpc_not_in_types',
      `Código de producción invoca el RPC '${rpc}' que no está en database.types.ts Functions`,
      ev
    );
  }
}

// (e) RPCs en database.types.ts sin contrato
for (const rpc of dbFunctions) {
  if (!contractRpcs.includes(rpc)) {
    addDiscrepancy('rpc_in_types_without_contract', `RPC '${rpc}' está en database.types.ts pero no tiene contrato en contracts/rpc/`, []);
  }
}

// (f) Contratos sin entrada en database.types.ts
for (const rpc of contractRpcs) {
  if (!dbFunctions.includes(rpc)) {
    addDiscrepancy('contract_not_in_types', `Contrato '${rpc}.contract.json' no tiene entrada en database.types.ts Functions`, []);
  }
}

// (g) RPCs invocados en producción sin contrato
for (const rpc of prodRpcRefs) {
  if (!contractRpcs.includes(rpc)) {
    const ev = prodRefs
      .filter((r) => ['rpc_ref', 'rpc_ref_dynamic'].includes(r.kind) && r.target === rpc)
      .map((r) => r.evidence);
    addDiscrepancy('production_rpc_without_contract', `RPC '${rpc}' invocado en producción sin contrato en contracts/rpc/`, ev);
  }
}

// (h) Contratos nunca referidos en código de producción (informativo)
const contractsUnused = contractRpcs.filter((rpc) => !prodRpcRefs.includes(rpc));
for (const rpc of contractsUnused) {
  addDiscrepancy('contract_not_referenced_in_code', `Contrato '${rpc}' no es referenciado por código de producción (puede ser backend-only o código muerto)`, []);
}

// (i) Tablas de migración nunca referidas en código de producción (informativo)
const tablesUnused = appliedTables.filter((t) => !prodTableRefs.includes(t));
for (const t of tablesUnused) {
  addDiscrepancy('table_not_referenced_in_code', `Tabla '${t}' no es referenciada directamente por código de producción (puede ser accedida solo vía RPC)`, []);
}

// ─── 6. Agregación por módulo ───

const byModule = {};
for (const r of references) {
  if (r.is_test) continue;
  const mod = (byModule[r.file] ||= { tables: [], rpcs: [] });
  if (['table_ref', 'table_const', 'adapter_binding'].includes(r.kind) && !mod.tables.includes(r.target)) {
    mod.tables.push(r.target);
  }
  if (r.kind === 'table_ref_unresolved' && !mod.tables.includes(`UNRESOLVED:${r.target}`)) {
    mod.tables.push(`UNRESOLVED:${r.target}`);
  }
  if (['rpc_ref', 'rpc_ref_dynamic'].includes(r.kind) && !mod.rpcs.includes(r.target)) {
    mod.rpcs.push(r.target);
  }
}

// ─── 7. Escritura ───

const output = {
  generated_at: GENERATED_AT,
  method: {
    scanner: 'docs/architecture/scripts/extract-persistence.mjs',
    patterns: {
      table_literal: RE_FROM_LITERAL.source,
      table_identifier: RE_FROM_IDENT.source,
      rpc_call: RE_RPC.source,
      rpc_call_dynamic: RE_RPC_DYNAMIC.source,
      rpc_assignment: RE_ASSIGN_STR.source,
      table_constant: RE_TABLE_CONST.source,
      adapter_instantiation: RE_ADAPTER.source,
    },
    scope: 'frontend/src/**/*.ts|vue (excluye *.d.ts); tests marcados is_test=true',
    limitations: [
      'Llamadas construidas dinámicamente (plantillas, variables) no se capturan como target literal; se marcan rpc_call_dynamic / table_ref_unresolved.',
      'Despacho .rpc(variable) resuelto solo cuando la variable se asigna un literal en el mismo archivo (rpc_ref_dynamic).',
      'createSupabaseRepository(tableName): se registra adapter_binding cuando el argumento es la constante TABLE_NAME del propio archivo; otros parámetros dinámicos no se resuelven.',
    ],
  },
  summary: {
    files_scanned: sourceFiles.length,
    total_references: references.length,
    production_references: prodRefs.length,
    test_references: testRefs.length,
    distinct_tables_referenced: prodTableRefs.length,
    distinct_rpcs_invoked: prodRpcRefs.length,
    tables_in_migrations_applied: appliedTables.length,
    tables_archived_unapplied: archivedTables.length,
    tables_in_database_types: dbTables.length,
    rpcs_in_database_types: dbFunctions.length,
    rpc_contracts: contractRpcs.length,
    discrepancies: discrepancies.length,
  },
  references,
  by_module: byModule,
  backend_inventory: {
    tables_in_migrations_applied: appliedTables,
    tables_archived_unapplied: archivedTables,
    migration_table_evidence: migrationTables,
    tables_in_database_types: dbTables.sort(),
    rpcs_in_database_types: dbFunctions.sort(),
    rpc_contracts: contractRpcs,
  },
  discrepancies,
};

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'persistence-matrix.json'), JSON.stringify(output, null, 2) + '\n');

console.log(`persistence-matrix.json escrito:`);
console.log(`  archivos escaneados: ${sourceFiles.length}`);
console.log(`  referencias producción: ${prodRefs.length} (tests: ${testRefs.length})`);
console.log(`  tablas ref. producción: ${prodTableRefs.length} / tipos: ${dbTables.length} / migraciones: ${appliedTables.length}`);
console.log(`  RPCs invocados: ${prodRpcRefs.length} / tipos: ${dbFunctions.length} / contratos: ${contractRpcs.length}`);
console.log(`  discrepancias: ${discrepancies.length}`);