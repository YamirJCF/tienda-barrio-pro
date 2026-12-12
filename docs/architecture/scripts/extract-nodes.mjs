#!/usr/bin/env node
/**
 * extract-nodes.mjs — Inventario y clasificación de nodos por capa
 *
 * Escanea frontend/src/ y supabase/migrations/, clasifica cada archivo
 * por capa usando reglas ordenadas (más específico → más general).
 * Extrae descripciones de JSDoc/comentarios cuando están presentes.
 *
 * Salida: docs/architecture/nodes.json, docs/architecture/layer-classification.json
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(ROOT, 'docs', 'architecture');

// Timestamp determinista (Muro M6): commit base, nunca Date.now().
const GENERATED_AT = (() => {
  try {
    return execSync('git show -s --format=%cI HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    throw new Error('No se pudo obtener el timestamp del commit base (git show). Idempotencia comprometida.');
  }
})();

// ─── Dominios funcionales (Fase 2, Brecha #2) ───
// Resolución determinista en 3 niveles, primera coincidencia gana:
//   1. DOMAIN_EXACT: mapa explícito por ruta completa (casos ambiguos resueltos con evidencia).
//   2. DOMAIN_PATH_RULES: reglas ordenadas por prefijo de ruta.
//   3. DOMAIN_BASENAME: mapa explícito por nombre de archivo (sin extensión, minúsculas).
// Si nada coincide → FALLO EXPLÍCITO (prohibido domain: null silencioso).

const DOMAIN_EXACT = {
  'frontend/src/views/DailyWaitingRoom.vue': { domain: 'auth', reason: 'sala de espera de acceso diario (stores auth+devices)' },
  'frontend/src/views/DashboardView.vue': { domain: 'reportes', reason: 'dashboard de métricas (usa store reports y métricas de caja/ventas/inventario)' },
  'frontend/src/views/AdminHubView.vue': { domain: 'infraestructura', reason: 'shell administrativo de plataforma (presence/caja; transversal)' },
  'frontend/src/views/GatekeeperPending.vue': { domain: 'auth', reason: 'gate de aprobación de dispositivo (device fingerprint + store auth)' },
  'frontend/src/components/CriticalAlertModal.vue': { domain: 'infraestructura', reason: 'alerta global montada en App.vue (shell; transversal)' },
  'frontend/src/composables/useCriticalAlerts.ts': { domain: 'infraestructura', reason: 'alertas globales montadas en App.vue (shell; transversal)' },
  'frontend/src/components/GlobalAccessRequestModal.vue': { domain: 'auth', reason: 'solicitud de acceso global (store devices/auth)' },
  'frontend/src/components/UserProfileSidebar.vue': { domain: 'auth', reason: 'perfil de sesión (stores auth/preferences)' },
  'frontend/src/stores/presence.ts': { domain: 'infraestructura', reason: 'telemetría de presencia/heartbeat (transversal)' },
  'frontend/src/workers/heartbeat.worker.ts': { domain: 'infraestructura', reason: 'worker de heartbeat del sistema (transversal)' },
  'frontend/src/__tests__/ola1RbacAndChannels.spec.ts': { domain: 'auth', reason: 'test ola1 centrado en RBAC/auth (usa stores auth/employees/payables)' },
};

const DOMAIN_PATH_RULES = [
  { pattern: /^supabase\/migrations\//, domain: 'backend_migration', reason: 'migración SQL; el dominio funcional no aplica a nivel de archivo' },
  { pattern: /^frontend\/src\/views\/auth\//, domain: 'auth', reason: 'subárbol views/auth' },
  { pattern: /^frontend\/src\/components\/cash\//, domain: 'caja', reason: 'components/cash' },
  { pattern: /^frontend\/src\/components\/inventory\//, domain: 'inventario', reason: 'components/inventory' },
  { pattern: /^frontend\/src\/components\/legal\//, domain: 'legal', reason: 'components/legal' },
  { pattern: /^frontend\/src\/components\/pos\//, domain: 'pos', reason: 'components/pos' },
  { pattern: /^frontend\/src\/components\/suppliers\//, domain: 'proveedores', reason: 'components/suppliers' },
  { pattern: /^frontend\/src\/components\/history\//, domain: 'reportes', reason: 'components/history (historial de ventas/turnos)' },
  { pattern: /^frontend\/src\/components\/sales\//, domain: 'pos', reason: 'components/sales (checkout/reembolso de venta)' },
  { pattern: /^frontend\/src\/components\/reports\//, domain: 'reportes', reason: 'components/reports (widgets del hub de reportes)' },
  { pattern: /^frontend\/src\/components\/security\//, domain: 'auth', reason: 'components/security (cambio de contraseña)' },
  { pattern: /^frontend\/src\/components\/(ui|common)\//, domain: 'infraestructura', reason: 'components/ui|common genéricos' },
];

// Mapa por basename (sin extensión, minúsculas). Compartido entre producción y tests
// (p. ej. clientformmodal cubre ClientFormModal.vue y su spec).
const DOMAIN_BASENAME = {
  // views
  loginview: 'auth', forgotpasswordview: 'auth', checkemailview: 'auth', registerview: 'auth',
  registerstoreview: 'auth', authcallbackview: 'auth', updatepasswordview: 'auth',
  waitingroomview: 'auth', cashcontrolview: 'caja', clientdetailview: 'clientes',
  clientlistview: 'clientes', employeemanagerview: 'empleados', inventoryview: 'inventario',
  inventorycountview: 'inventario', stockentryview: 'inventario', notificationcenterview: 'notificaciones',
  platformlegaladminview: 'legal', privacypolicyview: 'legal', posview: 'pos',
  reportshubview: 'reportes', suppliersview: 'proveedores', systemauditview: 'auditoria',
  // components raíz
  bottomnav: 'infraestructura', clientformmodal: 'clientes', employeeformmodal: 'empleados',
  forcedcloseauditmodal: 'caja', forcesalemodal: 'pos', notificationsecuritywidget: 'notificaciones',
  toastnotification: 'notificaciones', weightcalculatormodal: 'pos', productformmodal: 'inventario',
  productsearchmodal: 'inventario', pinkeypad: 'auth', pinchallengemodal: 'auth', pinunlockmodal: 'auth',
  // overrides de components/<dir> con dominio distinto del directorio
  personalwithdrawalmodal: 'caja', clientledgerwidget: 'clientes', audithistorytab: 'auditoria',
  inventoryhealthwidget: 'inventario',
  offlinebanner: 'offline', syncindicator: 'offline', globalnetworkhandler: 'offline',
  conflictresolver: 'offline', changepasswordmodal: 'auth',
  // stores
  auth: 'auth', batches: 'inventario', cart: 'pos', cashregister: 'caja', clients: 'clientes',
  config: 'infraestructura', devices: 'auth', employees: 'empleados', financial: 'reportes',
  inventory: 'inventario', notificationsstore: 'notificaciones', payables: 'proveedores',
  preferences: 'infraestructura', reports: 'reportes', sales: 'pos', suppliers: 'proveedores',
  // composables
  useasyncaction: 'infraestructura', usecurrencyformat: 'infraestructura',
  usedataintegrity: 'auditoria', usedatasource: 'offline', usedevicefingerprint: 'auth',
  useheartbeat: 'infraestructura', usehistory: 'reportes', useinventoryfilter: 'inventario',
  usenetworkstatus: 'offline', usenotifications: 'notificaciones', usenumpad: 'pos',
  usepos: 'pos', usequantityformat: 'infraestructura', useratelimiter: 'auth',
  userelativetime: 'infraestructura', usesaleprocessor: 'pos', usesessionguard: 'auth',
  // data/repositories
  auditrepository: 'auditoria', authrepository: 'auth', cashrepository: 'caja',
  clientrepository: 'clientes', employeerepository: 'empleados', expenserepository: 'caja',
  legalrepository: 'legal', localstorageadapter: 'offline', productrepository: 'inventario',
  salerepository: 'pos', supabaseadapter: 'infraestructura',
  // data/serializers y data raíz
  cartserializer: 'pos', clientsserializer: 'clientes', decimalserializer: 'infraestructura',
  index: 'infraestructura', inventoryserializer: 'inventario', salesserializer: 'pos',
  indexeddbdatasource: 'offline', supabaseclient: 'infraestructura', syncqueue: 'offline',
  datasource: 'infraestructura', types: 'infraestructura',
  // services
  schemavalidator: 'infraestructura', syncinterceptor: 'offline', systemcachemanager: 'offline',
  // utils
  audit: 'auditoria', authtokeninterceptor: 'auth', crypto: 'infraestructura',
  currency: 'infraestructura', historyshortcutparser: 'reportes', inventoryshortcutparser: 'inventario',
  logger: 'infraestructura', offlineguards: 'offline', storage: 'offline', uuid: 'infraestructura',
  // types / lib / router / tests
  'database.types': 'infraestructura', supabase: 'infraestructura', heartbeat: 'infraestructura',
  'code-walls-fitness': 'infraestructura', 'contract-harness-fitness': 'infraestructura',
  'modal-geometry-fidelity': 'infraestructura', 'ux-fitness': 'infraestructura',
  shellandc7governance: 'infraestructura', persistencefactory: 'infraestructura',
  clientmapper: 'clientes', clientlifecyclerpc: 'clientes', batchshelfselector: 'inventario',
  checkoutmodal: 'pos', payinvoicemodal: 'proveedores', posviewkeypadcollapse: 'pos',
  refundmodal: 'pos', legalconsent: 'legal', ola2cashandexpenses: 'caja',
  ola3reportsauditandownmovements: 'reportes', ola4posclientspayables: 'pos',
  ola5inventoryrefundspnl: 'inventario', productmapper: 'inventario', salemapper: 'pos',
  triad_integrity: 'auditoria',
  // archivos raíz de src y basenames con punto/guion bajo (strip de extensión deja puntos internos)
  app: 'infraestructura', init: 'infraestructura', main: 'infraestructura', 'vite-env': 'infraestructura',
  'heartbeat.worker': 'infraestructura',
};

// ─── Reglas de clasificación (orden: más específico → más general) ───
const LAYER_RULES = [
  // Supabase backend
  { pattern: /^supabase\/migrations\//, layer: 'supabase_migration', label: 'Supabase Migration' },
  { pattern: /^supabase\/functions\//, layer: 'supabase_edge_function', label: 'Supabase Edge Function' },

  // Frontend data layer (más específico primero)
  { pattern: /^frontend\/src\/data\/sources\//, layer: 'data_source', label: 'Data Source' },
  { pattern: /^frontend\/src\/data\/interfaces\//, layer: 'data_interface', label: 'Data Interface' },
  { pattern: /^frontend\/src\/data\/repositories\//, layer: 'repository', label: 'Repository' },
  { pattern: /^frontend\/src\/data\/serializers\//, layer: 'serializer', label: 'Serializer' },
  { pattern: /^frontend\/src\/data\/supabaseClient\.ts$/, layer: 'data_client', label: 'Data Client' },
  { pattern: /^frontend\/src\/data\/syncQueue\.ts$/, layer: 'sync_queue', label: 'Sync Queue' },

  // Frontend application layers
  { pattern: /^frontend\/src\/stores\//, layer: 'store', label: 'Store (Pinia)' },
  { pattern: /^frontend\/src\/composables\//, layer: 'composable', label: 'Composable' },
  { pattern: /^frontend\/src\/services\//, layer: 'service', label: 'Service' },
  { pattern: /^frontend\/src\/views\//, layer: 'view', label: 'View' },

  // Components: dominio primero, luego común
  { pattern: /^frontend\/src\/components\/(?!common|ui)[^/]+/, layer: 'domain_component', label: 'Domain Component' },
  { pattern: /^frontend\/src\/components\/(common|ui)\//, layer: 'shared_component', label: 'Shared Component' },
  { pattern: /^frontend\/src\/components\/[^/]+\.vue$/, layer: 'shared_component', label: 'Shared Component' },

  // Domain-specific directories (paralelos a components)
  { pattern: /^frontend\/src\/(auth|cash|clients|history|inventory|legal|pos|reports|sales|security|suppliers)\/[^/]+\.(vue|ts)$/, layer: 'domain_module', label: 'Domain Module' },

  // Infrastructure
  { pattern: /^frontend\/src\/router\//, layer: 'router', label: 'Router' },
  { pattern: /^frontend\/src\/lib\//, layer: 'library', label: 'Library' },
  { pattern: /^frontend\/src\/workers\//, layer: 'worker', label: 'Web Worker' },

  // Types & utilities
  { pattern: /^frontend\/src\/types\//, layer: 'type_definition', label: 'Type Definition' },
  { pattern: /^frontend\/src\/utils\//, layer: 'utility', label: 'Utility' },
  { pattern: /^frontend\/src\/common\//, layer: 'common', label: 'Common' },

  // Test & mock files
  { pattern: /^frontend\/src\/__tests__\//, layer: 'test', label: 'Test' },
  { pattern: /^frontend\/src\/mocks\//, layer: 'mock', label: 'Mock' },
  { pattern: /\.spec\.(ts|vue)$/, layer: 'test', label: 'Test' },
  { pattern: /\.test\.(ts|vue)$/, layer: 'test', label: 'Test' },
  { pattern: /^frontend\/src\/architecture\//, layer: 'architecture', label: 'Architecture' },

  // Root-level src files
  { pattern: /^frontend\/src\/index\.css$/, layer: 'global_styles', label: 'Global Styles' },
  { pattern: /^frontend\/src\/init\.ts$/, layer: 'initialization', label: 'Initialization' },
  { pattern: /^frontend\/src\/vite-env\.d\.ts$/, layer: 'type_definition', label: 'Type Definition' },

  // Entry points
  { pattern: /^frontend\/src\/main\.(ts|js)$/, layer: 'entry_point', label: 'Entry Point' },
  { pattern: /^frontend\/src\/app\.vue$/i, layer: 'root_component', label: 'Root Component' },
];

// ─── Utilidades ───

function classify(filepath) {
  for (const rule of LAYER_RULES) {
    if (rule.pattern.test(filepath)) {
      return rule.layer;
    }
  }
  return 'unclassified';
}

function getLayerLabel(layer) {
  const rule = LAYER_RULES.find(r => r.layer === layer);
  return rule ? rule.label : 'Unclassified';
}

// ─── Resolución de dominio (determinista, sin fallback silencioso) ───

function resolveDomain(normalizedPath) {
  const exact = DOMAIN_EXACT[normalizedPath];
  if (exact) return exact;
  for (const rule of DOMAIN_PATH_RULES) {
    if (rule.pattern.test(normalizedPath)) return { domain: rule.domain, reason: rule.reason };
  }
  const basename = path.basename(normalizedPath)
    .replace(/\.[^.]+$/, '')           // quita la última extensión
    .replace(/\.(spec|test|d)$/i, '') // quita sufijos de test/declaración (.spec.ts, .test.ts, .d.ts)
    .toLowerCase();
  const mapped = DOMAIN_BASENAME[basename];
  if (mapped) return { domain: mapped, reason: `basename '${basename}'` };
  return null; // el llamador acumula el fallo y se reporta en bloque (sin dominio:null silencioso)
}

/** LOC físico y SLOC (sin vacías ni líneas de comentario puras). Determinista. */
function countLines(content) {
  const lines = content.split(/\r?\n/);
  let sloc = 0;
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('--')) continue;
    sloc++;
  }
  return { loc: lines.length, sloc };
}

/**
 * Extrae la primera línea de JSDoc o comentario significativo de un archivo.
 * Omite si no hay descripción clara.
 */
function extractDescription(content) {
  // JSDoc block al inicio del archivo
  const jsdocMatch = content.match(/\/\*\*\s*\n(?:\s*\*[\s\S]*?\n)?\s*\*\s*(.+?)\s*\*\//);
  if (jsdocMatch) {
    const desc = jsdocMatch[1]
      .replace(/^\s*\*\s?/gm, '')
      .replace(/\n+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
    if (desc && desc.length > 10) return desc;
  }

  // Primer comentario de bloque (/* ... */)
  const blockComment = content.match(/\/\*\s*([\s\S]*?)\s*\*\//);
  if (blockComment) {
    const desc = blockComment[1]
      .replace(/^\s*\*\s?/gm, '')
      .replace(/\n+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
    if (desc && desc.length > 10) return desc;
  }

  return undefined;
}

/**
 * Detecta exports principales del archivo (para nodes con múltiples exports).
 */
function extractExports(content, ext) {
  const exports = [];

  if (ext === '.vue') {
    // Vue SFC: el componente es el export principal
    exports.push({ name: path.basename(content.filename || ''), kind: 'component' });
  } else {
    // default export
    const defaultMatch = content.match(/export\s+default\s+(?:async\s+)?(?:function\s+)?(\w+)/);
    if (defaultMatch) {
      exports.push({ name: defaultMatch[1], kind: 'default' });
    }
    // named exports
    const namedMatches = content.matchAll(/export\s+(?:const|function|class|interface|type|enum)\s+(\w+)/g);
    for (const m of namedMatches) {
      exports.push({ name: m[1], kind: 'named' });
    }
  }

  return exports;
}

// ─── Escaneo ───

function scanDir(dir, prefix = '') {
  const files = [];
  if (!fs.existsSync(dir)) return files;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    const relPath = path.join(prefix, entry.name);

    if (entry.isDirectory()) {
      // Saltar node_modules y directorios ocultos
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      files.push(...scanDir(fullPath, relPath));
    } else if (entry.isFile()) {
      files.push({ fullPath, relPath });
    }
  }
  return files;
}

console.log('Scanning frontend/src/...');
const frontendFiles = scanDir(path.resolve(ROOT, 'frontend', 'src'), 'frontend/src');

console.log('Scanning supabase/migrations/...');
const migrationFiles = scanDir(path.resolve(ROOT, 'supabase', 'migrations'), 'supabase/migrations');

// También escanear supabase/functions si existe
const funcFiles = [];
const funcDir = path.resolve(ROOT, 'supabase', 'functions');
if (fs.existsSync(funcDir)) {
  console.log('Scanning supabase/functions/...');
  funcFiles.push(...scanDir(funcDir, 'supabase/functions'));
}

const allFiles = [...frontendFiles, ...migrationFiles, ...funcFiles];

// ─── Procesamiento ───

const nodes = [];
const layerCounts = {};
const unclassified = [];
const domainFailures = [];

for (const { fullPath, relPath } of allFiles) {
  // Normalizar a forward slashes ANTES de clasificar (Windows usa \)
  const normalizedPath = relPath.replace(/\\/g, '/');
  const layer = classify(normalizedPath);
  const ext = path.extname(normalizedPath);
  const content = fs.readFileSync(fullPath, 'utf-8');

  const description = extractDescription(content);
  const exports = extractExports(content, ext);
  const resolvedDomain = resolveDomain(normalizedPath);
  if (!resolvedDomain) domainFailures.push(normalizedPath);
  const domain = resolvedDomain ? resolvedDomain.domain : null;
  const domainReason = resolvedDomain ? resolvedDomain.reason : null;
  const { loc, sloc } = countLines(content);

  const node = {
    id: normalizedPath,
    layer,
    layer_label: getLayerLabel(layer),
    path: normalizedPath,
    domain,
    domain_reason: domainReason,
    type: ext === '.vue' ? 'vue_sfc' : ext === '.ts' ? 'typescript' : ext === '.sql' ? 'sql' : 'other',
    loc,
    sloc,
    size_bytes: fs.statSync(fullPath).size,
    exports: exports.length > 0 ? exports : undefined,
  };

  if (description) {
    node.description = description;
  }

  nodes.push(node);

  // Conteo por capa
  layerCounts[layer] = (layerCounts[layer] || 0) + 1;

  if (layer === 'unclassified') {
    unclassified.push(normalizedPath);
  }
}

// Fail-fast en bloque: ningún archivo se queda sin dominio (prohibido domain: null silencioso).
if (domainFailures.length > 0) {
  throw new Error(
    `DOMINIO(S) SIN RESOLVER (${domainFailures.length} archivo(s)): ninguna regla determinista coincide.\n` +
    domainFailures.map((f) => '  - ' + f).join('\n') +
    '\nAgregar entradas explícitas a DOMAIN_EXACT/DOMAIN_BASENAME (prohibido domain: null silencioso).'
  );
}

// ─── Salida ───

const nodesOutput = {
  generated_at: GENERATED_AT,
  total_nodes: nodes.length,
  layers: layerCounts,
  unclassified: unclassified.length > 0 ? unclassified : undefined,
  nodes,
};

const classificationOutput = {
  generated_at: GENERATED_AT,
  total_files: nodes.length,
  layer_summary: Object.entries(layerCounts)
    .map(([layer, count]) => ({ layer, label: getLayerLabel(layer), count }))
    .sort((a, b) => b.count - a.count),
  unclassified_files: unclassified,
  rules_count: LAYER_RULES.length,
};

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'nodes.json'), JSON.stringify(nodesOutput, null, 2));
fs.writeFileSync(path.join(OUT, 'layer-classification.json'), JSON.stringify(classificationOutput, null, 2));

console.log(`\n✅ Extracted ${nodes.length} nodes across ${Object.keys(layerCounts).length} layers`);
console.log(`   Layer distribution:`);
for (const [layer, count] of Object.entries(layerCounts).sort((a, b) => b[1] - a[1])) {
  console.log(`   - ${getLayerLabel(layer)}: ${count}`);
}

if (unclassified.length > 0) {
  console.log(`\n⚠️  ${unclassified.length} unclassified files:`);
  for (const f of unclassified) {
    console.log(`    - ${f}`);
  }
} else {
  console.log(`\n✅ All files classified (coverage = 100%)`);
}

console.log(`\nOutput: ${path.join(OUT, 'nodes.json')}`);
console.log(`Output: ${path.join(OUT, 'layer-classification.json')}`);
