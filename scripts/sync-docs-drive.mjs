#!/usr/bin/env node
/**
 * Sincronizador incremental y en tiempo real de documentación del proyecto hacia Google Drive.
 *
 * Carpetas sincronizadas:
 *   - documentation/
 *   - docs/
 *   - 04_DEV_ORCHESTRATION/
 *
 * Destino en Google Drive:
 *   - Carpeta raíz: "proyecto tienda"
 *
 * Uso:
 *   node scripts/sync-docs-drive.mjs                  # Sincronización incremental única
 *   node scripts/sync-docs-drive.mjs --watch          # Sincronización inicial + modo observador en tiempo real
 *   node scripts/sync-docs-drive.mjs --file <ruta>    # Sincronizar un solo archivo de documentación
 *   node scripts/sync-docs-drive.mjs --dry-run        # Simular sin modificar Google Drive
 *   node scripts/sync-docs-drive.mjs --concurrency 3  # Ajustar concurrencia de subida (default: 2)
 *
 * Nota: Requiere el CLI `gdrive` autenticado (disponible en el entorno de Antigravity con el plugin Google Drive activo).
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const WORKSPACE_ROOT = process.cwd();
const ROOT_FOLDER_NAME = 'proyecto tienda';
const DOC_DIRS = ['documentation', 'docs', '04_DEV_ORCHESTRATION'];
const MANIFEST_PATH = path.join(WORKSPACE_ROOT, '.drive-sync-manifest.local');

const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
const MAX_RETRIES = 6;
const BASE_RETRY_MS = 2500;
const DEBOUNCE_MS = 1000;

// ---------------------------------------------------------------------------
// Parseo de argumentos CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = {
    watch: false,
    dryRun: false,
    file: null,
    concurrency: 2,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--watch' || arg === '-w') {
      opts.watch = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--file' || arg === '-f') {
      const next = argv[++i];
      if (!next) throw new Error('El flag --file requiere una ruta de archivo.');
      opts.file = next;
    } else if (arg === '--concurrency' || arg === '-c') {
      const next = Number(argv[++i]);
      if (!Number.isInteger(next) || next < 1 || next > 8) {
        throw new Error('El flag --concurrency debe ser un entero entre 1 y 8.');
      }
      opts.concurrency = next;
    } else if (arg === '--help' || arg === '-h') {
      console.log(`Uso: node scripts/sync-docs-drive.mjs [opciones]

Opciones:
  --watch, -w            Ejecuta sincronización inicial y observa cambios en tiempo real
  --file, -f <ruta>      Sincroniza únicamente el archivo indicado
  --concurrency, -c <N>  Número de subidas paralelas (1-8, default: 2)
  --dry-run              Muestra acciones pendientes sin modificar Google Drive
  --help, -h             Muestra esta ayuda`);
      process.exit(0);
    } else {
      throw new Error(`Argumento desconocido: ${arg}`);
    }
  }
  return opts;
}

// ---------------------------------------------------------------------------
// Utilidades de sistema de archivos y hashes
// ---------------------------------------------------------------------------
function normalizeRel(p) {
  return p.split(path.sep).join('/');
}

function isDocPath(relPath) {
  const norm = normalizeRel(relPath).replace(/^\.\//, '');
  return DOC_DIRS.some((dir) => norm === dir || norm.startsWith(`${dir}/`));
}

function sha256File(absPath) {
  const buf = fs.readFileSync(absPath);
  return createHash('sha256').update(buf).digest('hex');
}

function loadManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    return {
      rootFolderName: ROOT_FOLDER_NAME,
      rootFolderId: null,
      folders: {},
      files: {},
    };
  }
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  return {
    rootFolderName: parsed.rootFolderName || ROOT_FOLDER_NAME,
    rootFolderId: parsed.rootFolderId || null,
    folders: parsed.folders || {},
    files: parsed.files || {},
  };
}

function saveManifest(manifest) {
  const tmpPath = `${MANIFEST_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, MANIFEST_PATH);
}

function collectLocalTree() {
  const dirs = [];
  const files = [];

  function walk(absDir, relDir) {
    dirs.push(relDir);
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      const absChild = path.join(absDir, entry.name);
      const relChild = normalizeRel(path.join(relDir, entry.name));

      if (entry.isDirectory()) {
        walk(absChild, relChild);
      } else if (entry.isFile()) {
        files.push({ absPath: absChild, relPath: relChild });
      }
    }
  }

  for (const docDir of DOC_DIRS) {
    const absDocDir = path.join(WORKSPACE_ROOT, docDir);
    if (fs.existsSync(absDocDir) && fs.statSync(absDocDir).isDirectory()) {
      walk(absDocDir, docDir);
    }
  }

  return { dirs, files };
}

// ---------------------------------------------------------------------------
// Wrapper de gdrive CLI con reintentos ante RATE_LIMIT_EXCEEDED / errores transitorios
// ---------------------------------------------------------------------------
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(message) {
  const patterns = [
    /RATE_LIMIT_EXCEEDED/i,
    /rateLimitExceeded/i,
    /userRateLimitExceeded/i,
    /Quota exceeded/i,
    /Error 429/i,
    /Error 500/i,
    /Error 502/i,
    /Error 503/i,
    /Error 504/i,
    /ECONNRESET/i,
    /ETIMEDOUT/i,
    /backendError/i,
  ];
  return patterns.some((re) => re.test(message));
}

function quoteWinArg(arg) {
  if (/[\s"&()^<>|]/.test(arg)) {
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  return arg;
}

async function runGdrive(args) {
  const isWin = process.platform === 'win32';
  const bin = isWin ? (process.env.ComSpec || 'cmd.exe') : 'gdrive';
  const execArgs = isWin
    ? ['/d', '/s', '/c', `"gdrive.cmd ${args.map(quoteWinArg).join(' ')}"`]
    : args;

  let lastErr;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const { stdout, stderr } = await execFileAsync(bin, execArgs, {
        cwd: WORKSPACE_ROOT,
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
        windowsVerbatimArguments: isWin,
      });
      return { stdout: stdout.trim(), stderr: stderr.trim() };
    } catch (err) {
      const combined = `${err.stdout || ''}\n${err.stderr || ''}\n${err.message || ''}`;
      if (err.code === 'ENOENT' || /not recognized as an internal or external command|no se reconoce como un comando/i.test(combined)) {
        throw new Error(
          'No se encontró el ejecutable `gdrive` en el PATH. Ejecuta este script desde el entorno de Antigravity con el plugin Google Drive habilitado y autenticado.'
        );
      }
      lastErr = new Error(`gdrive ${args.join(' ')} falló: ${combined.trim()}`);

      if (isRetryableError(combined) && attempt < MAX_RETRIES) {
        const delayMs = Math.min(45000, BASE_RETRY_MS * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 1000);
        console.warn(`[retry ${attempt}/${MAX_RETRIES - 1}] Cuota/red en Drive; esperando ${(delayMs / 1000).toFixed(1)}s...`);
        await sleep(delayMs);
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr;
}

function extractDriveId(output, context) {
  // Soporta tanto JSON ({ id: "..." }) como texto ("Created folder: X (ID: ...)" / "Uploaded: X (ID: ...)")
  if (output.startsWith('{')) {
    try {
      const parsed = JSON.parse(output);
      if (parsed && parsed.id) return parsed.id;
    } catch {
      // continuar con regex
    }
  }
  const match = output.match(/\(ID:\s*([A-Za-z0-9_-]+)\)/);
  if (match) return match[1];
  throw new Error(`No se pudo extraer el ID de Drive para ${context}. Salida recibida: "${output}"`);
}

// ---------------------------------------------------------------------------
// Operaciones de Google Drive
// ---------------------------------------------------------------------------
async function ensureRootFolder(manifest, dryRun) {
  if (manifest.rootFolderId) {
    return manifest.rootFolderId;
  }

  const { stdout } = await runGdrive([
    'readonly',
    'search',
    '--name-exact',
    ROOT_FOLDER_NAME,
    '--type',
    'folder',
    '--json',
  ]);

  let items = [];
  if (stdout) {
    try {
      const parsed = JSON.parse(stdout);
      items = Array.isArray(parsed) ? parsed : [];
    } catch {
      items = [];
    }
  }

  const existing = items.find((item) => item && item.name === ROOT_FOLDER_NAME && !item.trashed);
  if (existing && existing.id) {
    manifest.rootFolderId = existing.id;
    if (!dryRun) saveManifest(manifest);
    console.log(`[root] Carpeta existente encontrada: "${ROOT_FOLDER_NAME}" (ID: ${existing.id})`);
    return existing.id;
  }

  if (dryRun) {
    console.log(`[dry-run] Crearía carpeta raíz "${ROOT_FOLDER_NAME}" en Drive`);
    return 'DRY_RUN_ROOT_ID';
  }

  const created = await runGdrive(['mutate', 'mkdir', ROOT_FOLDER_NAME]);
  const rootId = extractDriveId(created.stdout, `carpeta raíz "${ROOT_FOLDER_NAME}"`);
  manifest.rootFolderId = rootId;
  saveManifest(manifest);
  console.log(`[root] Carpeta creada: "${ROOT_FOLDER_NAME}" (ID: ${rootId})`);
  return rootId;
}

async function ensureFolder(relDir, manifest, dryRun) {
  const normDir = normalizeRel(relDir);
  if (manifest.folders[normDir]) {
    return manifest.folders[normDir];
  }

  const parts = normDir.split('/');
  let parentId = await ensureRootFolder(manifest, dryRun);
  let currentPath = '';

  for (const part of parts) {
    currentPath = currentPath ? `${currentPath}/${part}` : part;
    if (manifest.folders[currentPath]) {
      parentId = manifest.folders[currentPath];
      continue;
    }

    if (dryRun) {
      console.log(`[dry-run] Crearía carpeta "${currentPath}"`);
      manifest.folders[currentPath] = `DRY_RUN_${currentPath}`;
      parentId = manifest.folders[currentPath];
      continue;
    }

    const res = await runGdrive(['mutate', 'mkdir', part, '--parent', parentId]);
    const folderId = extractDriveId(res.stdout, `carpeta "${currentPath}"`);
    manifest.folders[currentPath] = folderId;
    saveManifest(manifest);
    console.log(`[mkdir] ${currentPath} -> ${folderId}`);
    parentId = folderId;
  }

  return parentId;
}

async function syncSingleFile(absPath, relPath, manifest, dryRun) {
  const normRel = normalizeRel(relPath);
  if (!fs.existsSync(absPath)) {
    return { status: 'missing', relPath: normRel };
  }

  const hash = sha256File(absPath);
  const existing = manifest.files[normRel];

  if (existing && existing.hash === hash) {
    return { status: 'unchanged', relPath: normRel, id: existing.id };
  }

  const relDir = normalizeRel(path.dirname(normRel));
  const parentId = await ensureFolder(relDir, manifest, dryRun);

  if (existing && existing.id) {
    if (dryRun) {
      console.log(`[dry-run] Actualizaría: ${normRel} (ID: ${existing.id})`);
      return { status: 'updated', relPath: normRel, id: existing.id };
    }
    await runGdrive(['mutate', 'update', existing.id, absPath]);
    manifest.files[normRel] = {
      id: existing.id,
      hash,
      updatedAt: new Date().toISOString(),
    };
    saveManifest(manifest);
    console.log(`[update] ${normRel} (ID: ${existing.id})`);
    return { status: 'updated', relPath: normRel, id: existing.id };
  }

  if (dryRun) {
    console.log(`[dry-run] Subiría nuevo: ${normRel}`);
    return { status: 'uploaded', relPath: normRel, id: 'DRY_RUN_FILE_ID' };
  }

  const res = await runGdrive(['mutate', 'upload', absPath, '--parent', parentId]);
  const fileId = extractDriveId(res.stdout, `archivo "${normRel}"`);
  manifest.files[normRel] = {
    id: fileId,
    hash,
    updatedAt: new Date().toISOString(),
  };
  saveManifest(manifest);
  console.log(`[upload] ${normRel} -> ${fileId}`);
  return { status: 'uploaded', relPath: normRel, id: fileId };
}

async function runFullSync(manifest, opts) {
  const start = Date.now();
  await ensureRootFolder(manifest, opts.dryRun);

  const { dirs, files } = collectLocalTree();
  console.log(
    `[scan] ${DOC_DIRS.join(', ')} -> ${dirs.length} carpetas, ${files.length} archivos encontrados.`
  );

  // 1. Crear carpetas faltantes primero (secuencial para mantener jerarquía y orden)
  for (const dir of dirs) {
    await ensureFolder(dir, manifest, opts.dryRun);
  }

  // 2. Sincronizar archivos con pool de concurrencia controlada
  const stats = { uploaded: 0, updated: 0, unchanged: 0, failed: [] };
  let cursor = 0;

  async function worker() {
    while (cursor < files.length) {
      const idx = cursor++;
      const item = files[idx];
      try {
        const result = await syncSingleFile(item.absPath, item.relPath, manifest, opts.dryRun);
        if (result.status === 'uploaded') stats.uploaded++;
        else if (result.status === 'updated') stats.updated++;
        else if (result.status === 'unchanged') stats.unchanged++;
      } catch (err) {
        console.error(`[ERROR] ${item.relPath}: ${err.message}`);
        stats.failed.push({ relPath: item.relPath, error: err.message });
      }
    }
  }

  const workers = Array.from({ length: opts.concurrency }, () => worker());
  await Promise.all(workers);

  const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
  console.log(
    `\n[resumen] (${elapsedSec}s) Subidos: ${stats.uploaded} | Actualizados: ${stats.updated} | Sin cambios: ${stats.unchanged} | Errores: ${stats.failed.length}`
  );
  if (manifest.rootFolderId) {
    console.log(`[drive] Carpeta "${ROOT_FOLDER_NAME}": https://drive.google.com/drive/folders/${manifest.rootFolderId}`);
  }

  return stats;
}

// ---------------------------------------------------------------------------
// Modo observador (--watch): actualiza en Drive cada vez que cambia un documento
// ---------------------------------------------------------------------------
function startWatcher(manifest, opts) {
  const timers = new Map();
  let queue = Promise.resolve();

  function scheduleSync(absPath, relPath) {
    const normRel = normalizeRel(relPath);
    if (timers.has(normRel)) clearTimeout(timers.get(normRel));

    timers.set(
      normRel,
      setTimeout(() => {
        timers.delete(normRel);
        queue = queue
          .then(async () => {
            if (!fs.existsSync(absPath)) {
              console.log(`[watch] Archivo eliminado o movido localmente (no borrado en Drive): ${normRel}`);
              return;
            }
            const stat = fs.statSync(absPath);
            if (!stat.isFile()) return;
            await syncSingleFile(absPath, normRel, manifest, opts.dryRun);
          })
          .catch((err) => {
            console.error(`[watch][ERROR] ${normRel}: ${err.message}`);
          });
      }, DEBOUNCE_MS)
    );
  }

  const watchers = [];
  for (const docDir of DOC_DIRS) {
    const absDocDir = path.join(WORKSPACE_ROOT, docDir);
    if (!fs.existsSync(absDocDir)) continue;

    const watcher = fs.watch(absDocDir, { recursive: true }, (_eventType, filename) => {
      if (!filename) return;
      const base = path.basename(filename);
      if (IGNORED_NAMES.has(base) || base.endsWith('.tmp') || base.endsWith('~')) return;
      const absPath = path.join(absDocDir, filename);
      const relPath = normalizeRel(path.join(docDir, filename));
      scheduleSync(absPath, relPath);
    });

    watcher.on('error', (err) => {
      console.error(`[watch][ERROR] Observador en ${docDir}: ${err.message}`);
    });
    watchers.push(watcher);
  }

  console.log(`\n[watch] Observando cambios en: ${DOC_DIRS.join(', ')}. Presiona Ctrl+C para detener.`);

  process.on('SIGINT', () => {
    for (const w of watchers) w.close();
    console.log('\n[watch] Detenido.');
    process.exit(0);
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = loadManifest();

  // Verificar que gdrive CLI esté disponible antes de iniciar
  await runGdrive(['--version']);

  if (opts.file) {
    const absPath = path.resolve(WORKSPACE_ROOT, opts.file);
    const relPath = normalizeRel(path.relative(WORKSPACE_ROOT, absPath));
    if (!isDocPath(relPath)) {
      throw new Error(
        `El archivo "${relPath}" no pertenece a las carpetas de documentación (${DOC_DIRS.join(', ')}).`
      );
    }
    await ensureRootFolder(manifest, opts.dryRun);
    await syncSingleFile(absPath, relPath, manifest, opts.dryRun);
    return;
  }

  const stats = await runFullSync(manifest, opts);

  if (opts.watch) {
    startWatcher(manifest, opts);
    return;
  }

  if (stats.failed.length > 0) {
    console.error('\nArchivos con error:');
    for (const f of stats.failed) {
      console.error(`  - ${f.relPath}: ${f.error}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[FATAL] ${err.message}`);
  process.exit(1);
});
