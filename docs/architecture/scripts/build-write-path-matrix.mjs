#!/usr/bin/env node
/**
 * build-write-path-matrix.mjs — Generación y verificación de write-path-matrix.json (v2)
 *
 * Modos:
 *   node docs/architecture/scripts/build-write-path-matrix.mjs --generate  → escribe docs/architecture/write-path-matrix.json
 *   node docs/architecture/scripts/build-write-path-matrix.mjs --verify    → valida el JSON en disco (solo lectura, exit 0/1)
 *
 * v2 (rama architecture-map, base ec2a781):
 *   - Cada referencia lleva `operation` ("read" | "write"), verificada leyendo la línea citada.
 *   - Columnas nuevas por entidad: `lectura_offline`, `cache_write_through` y `escritura_solo_local`.
 *   - Corrección de 16 referencias que la v1 listaba como escrituras y son lecturas (.select).
 *   - Asignación de `request_employee_access` (authRepository.ts:457) a daily_passes (+notifications).
 *
 * Verificación mecánica (--verify):
 *   1. Esquema: toda entidad tiene lectura_offline/cache_write_through/escritura_solo_local con `disponible` booleano;
 *      toda referencia tiene operation ∈ {read, write}.
 *   2. Evidencia: cada `archivo:línea` parseable → archivo existe y las líneas están dentro del rango.
 *   3. Referencias con `rpc`: el archivo citado contiene el nombre del RPC.
 *   4. Referencias `from_directo`: el archivo contiene `.from('tabla')` de la entidad (o sus alias).
 *   5. Referencias `crud_adapter`: el archivo contiene createSupabaseRepository o TABLE_NAME.
 * No escribe ningún archivo en --verify. Determinista.
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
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
const OUT = path.resolve(ROOT, 'docs', 'architecture', 'write-path-matrix.json');

// ---------------------------------------------------------------------------
// Modelo de datos verificado (v2). Toda evidencia fue leída línea a línea.
// ---------------------------------------------------------------------------

const ENTITIES = [
  {
    entity: 'sales',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_procesar_venta_v3', evidence: 'frontend/src/data/repositories/saleRepository.ts:343' },
      { operation: 'write', rpc: 'rpc_force_sale', evidence: 'frontend/src/data/repositories/saleRepository.ts:513', note: 'online-only (saleRepository.ts:478-484)' },
      { operation: 'write', rpc: 'rpc_anular_venta', evidence: 'frontend/src/data/repositories/saleRepository.ts:545' },
      { operation: 'write', rpc: 'rpc_procesar_reembolso_item', evidence: 'frontend/src/data/repositories/saleRepository.ts:716' }
    ],
    crud_adapter: [
      { operation: 'write', evidence: 'frontend/src/data/repositories/saleRepository.ts:24,261-265', note: "TABLE_NAME='sales' (:24); createSupabaseRepository (:261-265) → .insert supabaseAdapter.ts:221-225" }
    ],
    from_directo: [
      { operation: 'read', evidence: 'frontend/src/data/repositories/saleRepository.ts:583', note: 'getSalesBreakdown .select (corregido: era clasificación de escritura en v1)' },
      { operation: 'read', evidence: 'frontend/src/data/repositories/saleRepository.ts:646', note: 'getLastTicketNumber .select (corregido: era clasificación de escritura en v1)' }
    ],
    offline_sync: {
      operation: 'CREATE_SALE',
      producer: 'frontend/src/data/repositories/saleRepository.ts:454 (addToSyncQueue(\'CREATE_SALE\', ...))',
      flush: 'frontend/src/data/syncQueue.ts:574 → rpc_procesar_venta_v3 (syncQueue.ts:621)',
      evidence: 'única entidad con camino de escritura offline real con reproducción'
    },
    lectura_offline: {
      disponible: true,
      alcance: 'parcial',
      mecanismo: 'fallback localStorage del adaptador vía baseRepository.getAll',
      evidencia: [
        'frontend/src/data/repositories/saleRepository.ts:634-637',
        'frontend/src/data/repositories/supabaseAdapter.ts:90-98',
        'frontend/src/data/repositories/supabaseAdapter.ts:108-116'
      ],
      nota: "El store IndexedDB 'sales' existe (IndexedDBDataSource.ts:35,51-54) pero NO se usa: createIndexedDBDataSource solo se instancia para 'products' (productRepository.ts:25)"
    },
    cache_write_through: {
      disponible: false,
      mecanismo: 'saleRepository.createSale usa rpc_procesar_venta_v3 online (:343) y syncQueue offline (:454); supabaseAdapter.create/update/delete existe pero no es invocado por createSale',
      evidencia: [
        'frontend/src/data/repositories/saleRepository.ts:343',
        'frontend/src/data/repositories/saleRepository.ts:454',
        'frontend/src/data/repositories/supabaseAdapter.ts:212-215'
      ]
    },
    escritura_solo_local: {
      disponible: false,
      alcanzable_usuario: false,
      mecanismo: 'toda venta offline en producción pasa por syncQueue (reproducción al reconectar vía rpc_procesar_venta_v3); la rama local-only de supabaseAdapter (:264-265) solo aplica sin Supabase configurado',
      evidencia: [
        'frontend/src/data/repositories/saleRepository.ts:454',
        'frontend/src/data/repositories/supabaseAdapter.ts:227-243',
        'frontend/src/data/repositories/supabaseAdapter.ts:264-265'
      ]
    },
    offline_capable: true
  },
  {
    entity: 'products',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_soft_delete_product', evidence: 'frontend/src/data/repositories/productRepository.ts:480' },
      { operation: 'write', rpc: 'rpc_actualizar_producto_catalogo', evidence: 'frontend/src/data/repositories/productRepository.ts:1101' }
    ],
    crud_adapter: [
      { operation: 'write', evidence: 'frontend/src/data/repositories/productRepository.ts:28,315-319', note: "TABLE_NAME='products' (:28); createSupabaseRepository (:315-319)" }
    ],
    from_directo: [],
    offline_sync: null,
    lectura_offline: {
      disponible: true,
      alcance: 'total',
      mecanismo: "caché IndexedDB 'products' de tienda-cache-db (productCache)",
      evidencia: [
        'frontend/src/data/repositories/productRepository.ts:25',
        'frontend/src/data/repositories/productRepository.ts:354-360',
        'frontend/src/data/repositories/productRepository.ts:410-415',
        'frontend/src/data/repositories/productRepository.ts:506',
        'frontend/src/data/repositories/productRepository.ts:518'
      ],
      nota: 'getAll offline → getByIndex(by_store)/getAll (:354-360); getPaginatedPOS offline → caché IDB (:410-415); getById (:506); getByPlu (:518). La caché se hidrata en lecturas online vía saveBulk (:342)'
    },
    cache_write_through: {
      disponible: true,
      mecanismo: 'caché IndexedDB productCache (saveBulk tras lectura online), RAM systemCacheManager (SWR) y localStorage del adaptador',
      evidencia: [
        'frontend/src/data/repositories/productRepository.ts:342',
        'frontend/src/data/repositories/productRepository.ts:496',
        'frontend/src/data/repositories/productRepository.ts:1134',
        'frontend/src/data/repositories/supabaseAdapter.ts:212-215',
        'frontend/src/services/systemCacheManager.ts:20',
        'frontend/src/data/repositories/productRepository.ts:567'
      ],
      nota: 'systemCacheManager es RAM (se pierde al recargar); LEVEL_2_CATALOG lo usa para kardex SWR (productRepository.ts:567)'
    },
    escritura_solo_local: {
      disponible: false,
      alcanzable_usuario: false,
      mecanismo: 'las mutaciones de catálogo/lotes usan RPCs online (rpc_soft_delete_product, rpc_actualizar_producto_catalogo, rpc_aplicar_inventariado_fisico)',
      evidencia: [
        'frontend/src/data/repositories/productRepository.ts:480',
        'frontend/src/data/repositories/productRepository.ts:1041-1042',
        'frontend/src/data/repositories/productRepository.ts:1101'
      ]
    },
    offline_capable: false
  },
  {
    entity: 'inventory_batches',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_registrar_entrada', evidence: 'frontend/src/data/repositories/productRepository.ts:778' },
      { operation: 'write', rpc: 'rpc_registrar_entrada_masiva', evidence: 'frontend/src/data/repositories/productRepository.ts:874' },
      { operation: 'write', rpc: 'rpc_registrar_salida_logistica', evidence: 'frontend/src/data/repositories/productRepository.ts:815' },
      { operation: 'write', rpc: 'rpc_registrar_movimiento_inventario', evidence: 'frontend/src/data/repositories/productRepository.ts:733' },
      { operation: 'write', rpc: 'rpc_aplicar_inventariado_fisico', evidence: 'frontend/src/data/repositories/productRepository.ts:969' },
      { operation: 'write', rpc: 'rpc_registrar_contra_movimiento', evidence: 'frontend/src/data/repositories/productRepository.ts:1015' },
      { operation: 'write', rpc: 'rpc_actualizar_precio_lote', evidence: 'frontend/src/data/repositories/productRepository.ts:1057', evidence_extra: ['frontend/src/stores/batches.ts:135'] }
    ],
    crud_adapter: [],
    from_directo: [
      { operation: 'read', evidence: 'frontend/src/data/repositories/productRepository.ts:1050', note: 'updateBatchPrice .select(cost_unit) (corregido: era clasificación de escritura en v1)' }
    ],
    offline_sync: null,
    lectura_offline: {
      disponible: false,
      mecanismo: 'sin caché local de lotes',
      evidencia: ['frontend/src/data/repositories/productRepository.ts:1041-1042'],
      nota: 'updateBatchPrice lanza OFFLINE_NOT_ALLOWED sin conexión (:1041-1042)'
    },
    cache_write_through: {
      disponible: false,
      mecanismo: 'sin escritura en caché local: todas las vías son RPC online',
      evidencia: ['frontend/src/data/repositories/productRepository.ts:1041-1042']
    },
    escritura_solo_local: {
      disponible: false,
      alcanzable_usuario: false,
      mecanismo: 'sin escritura local: updateBatchPrice lanza OFFLINE_NOT_ALLOWED',
      evidencia: ['frontend/src/data/repositories/productRepository.ts:1041-1042']
    },
    offline_capable: false,
    note: 'CREATE_MOVEMENT existe en la unión de TransactionType (syncQueue.ts:226) pero se descarta en el flush (FRD-012, syncQueue.ts:656-660)'
  },
  {
    entity: 'inventory_movements',
    rpc_directa: [
      { operation: 'write', rpc: null, evidence: 'frontend/src/services/schemaValidator.ts:351', note: 'vía RPCs de inventario (mismo conjunto que inventory_batches, backend los registra); mapping del validador CREATE_MOVEMENT → inventory_movements' }
    ],
    crud_adapter: [],
    from_directo: [],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'sin acceso directo desde frontend (tabla_no_referenciada_directamente, F-010)', evidencia: [] },
    cache_write_through: { disponible: false, mecanismo: 'sin escritura directa desde frontend', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'sin escritura directa desde frontend', evidencia: [] },
    offline_capable: false,
    note: 'online-only por FRD-012 (syncQueue.ts:657-660)'
  },
  {
    entity: 'cash_sessions',
    rpc_directa: [
      { operation: 'write', rpc: 'abrir_caja', evidence: 'frontend/src/data/repositories/cashRepository.ts:364', note: 'dispatch dinámico supabase.rpc(rpcName) (:386)' },
      { operation: 'write', rpc: 'cerrar_caja', evidence: 'frontend/src/data/repositories/cashRepository.ts:371', note: 'dispatch dinámico (:386)' },
      { operation: 'write', rpc: 'rpc_reconciliar_cierre_forzado', evidence: 'frontend/src/data/repositories/cashRepository.ts:621' },
      { operation: 'write', rpc: 'rpc_check_and_force_close_shifts', evidence: 'frontend/src/stores/cashRegister.ts:140' }
    ],
    crud_adapter: [],
    from_directo: [],
    offline_sync: null,
    lectura_offline: {
      disponible: false,
      mecanismo: 'sin caché local; la caja bloquea explícitamente el modo offline',
      evidencia: ['frontend/src/data/repositories/cashRepository.ts:340-346'],
      nota: 'authRepository.ts:525-531 lee cash_sessions online sin fallback'
    },
    cache_write_through: {
      disponible: false,
      mecanismo: 'sin caché de escritura: RPC online con guarda de conexión',
      evidencia: ['frontend/src/data/repositories/cashRepository.ts:340-346']
    },
    escritura_solo_local: {
      disponible: false,
      alcanzable_usuario: false,
      mecanismo: 'sin escritura local: la caja bloquea explícitamente el modo offline',
      evidencia: ['frontend/src/data/repositories/cashRepository.ts:340-346']
    },
    offline_capable: false,
    note: 'VER DECLARACIÓN OFFLINE EN offline_declaration: la caja bloquea explícitamente el modo offline'
  },
  {
    entity: 'cash_movements',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_registrar_gasto_v2', evidence: 'frontend/src/data/repositories/expenseRepository.ts:198', evidence_extra: ['frontend/src/data/repositories/cashRepository.ts:524'] },
      { operation: 'read', rpc: 'rpc_obtener_gastos_turno', evidence: 'frontend/src/data/repositories/cashRepository.ts:483' }
    ],
    crud_adapter: [
      { operation: 'write', evidence: 'frontend/src/data/repositories/expenseRepository.ts:32,74', note: "TABLE_NAME='cash_movements' (:32); createSupabaseRepository (:74)" }
    ],
    from_directo: [
      { operation: 'write', evidence: 'frontend/src/data/repositories/cashRepository.ts:556-557', note: '.insert movement_type=ingreso' },
      { operation: 'read', evidence: 'frontend/src/data/repositories/cashRepository.ts:452', note: 'getSessionTransactions .select (corregido: era clasificación de escritura en v1)' },
      { operation: 'read', evidence: 'frontend/src/data/repositories/expenseRepository.ts:98', note: 'getTodayExpenses .select (corregido: era clasificación de escritura en v1)' },
      { operation: 'read', evidence: 'frontend/src/data/repositories/expenseRepository.ts:145', note: 'getExpensesByDateRange .select (corregido: era clasificación de escritura en v1)' }
    ],
    offline_sync: null,
    lectura_offline: {
      disponible: true,
      alcance: 'parcial',
      mecanismo: 'gastos del día actual vía baseRepository.getAll → localStorage del adaptador',
      evidencia: [
        'frontend/src/data/repositories/expenseRepository.ts:117-124',
        'frontend/src/data/repositories/supabaseAdapter.ts:90-98'
      ],
      nota: 'getExpensesByDateRange LANZA sin conexión (expenseRepository.ts:135-137); getSessionTransactions sin ruta offline (cashRepository.ts:449-460)'
    },
    cache_write_through: {
      disponible: false,
      mecanismo: 'createExpense lanza sin conexión ANTES del RPC (:169-172); no escribe caché local sin conexión',
      evidencia: [
        'frontend/src/data/repositories/expenseRepository.ts:74',
        'frontend/src/data/repositories/expenseRepository.ts:169-172'
      ]
    },
    escritura_solo_local: {
      disponible: false,
      alcanzable_usuario: false,
      mecanismo: 'no existe escritura de gasto offline ni encolada',
      evidencia: ['frontend/src/data/repositories/expenseRepository.ts:169-172']
    },
    offline_capable: false,
    note: 'CREATE_EXPENSE solo existe en el mapping del validador (schemaValidator.ts:352), fuera de la unión TransactionType; expenseRepository lanza error sin conexión (expenseRepository.ts:169-172)'
  },
  {
    entity: 'clients',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_crear_cliente_fiado', evidence: 'frontend/src/data/repositories/clientRepository.ts:379' },
      { operation: 'write', rpc: 'rpc_actualizar_cliente', evidence: 'frontend/src/data/repositories/clientRepository.ts:436' },
      { operation: 'write', rpc: 'rpc_eliminar_cliente', evidence: 'frontend/src/data/repositories/clientRepository.ts:485' },
      { operation: 'write', rpc: 'rpc_actualizar_cupo_credito_global', evidence: 'frontend/src/data/repositories/clientRepository.ts:546' },
      { operation: 'write', rpc: 'rpc_registrar_abono', evidence: 'frontend/src/stores/clients.ts:253' },
      { operation: 'read', rpc: 'rpc_admin_get_clients', evidence: 'frontend/src/data/repositories/clientRepository.ts:277' }
    ],
    crud_adapter: [
      { operation: 'write', evidence: 'frontend/src/data/repositories/clientRepository.ts:17,229-233', note: "TABLE_NAME='clients' (:17); createSupabaseRepository con STORAGE_KEY='tienda-clients-db-cache' (:18,229-233)" }
    ],
    from_directo: [],
    offline_sync: null,
    lectura_offline: {
      disponible: true,
      alcance: 'parcial',
      mecanismo: "fallback localStorage 'tienda-clients-db-cache' en getPaginated",
      evidencia: [
        'frontend/src/data/repositories/clientRepository.ts:18',
        'frontend/src/data/repositories/clientRepository.ts:329-332',
        'frontend/src/data/repositories/clientRepository.ts:299-313'
      ],
      nota: 'La caché se puebla en paginación online vía upsertCachedClientRow (:299-313,122-131); solo contiene clientes ya paginados online. El store IndexedDB \'clients\' existe (IndexedDBDataSource.ts:35,47-50) pero NO se usa. Creación de clientes es online-only (ensureOnlineForClientRpc :105-120, llamada en :366)'
    },
    cache_write_through: {
      disponible: true,
      mecanismo: 'upsertCachedClientRow/removeCachedClientRow actualizan localStorage tras operaciones/lecturas online',
      evidencia: [
        'frontend/src/data/repositories/clientRepository.ts:122-131',
        'frontend/src/data/repositories/clientRepository.ts:133-137',
        'frontend/src/data/repositories/clientRepository.ts:299-313'
      ]
    },
    escritura_solo_local: {
      disponible: false,
      alcanzable_usuario: false,
      mecanismo: 'toda escritura de negocio de clientes es online-only: ensureOnlineForClientRpc lanza OFFLINE en :105-120 (:366,:423,:484,:545)',
      evidencia: [
        'frontend/src/data/repositories/clientRepository.ts:105-120',
        'frontend/src/data/repositories/clientRepository.ts:366'
      ]
    },
    offline_capable: false,
    note: 'CREATE_CLIENT en la unión (syncQueue.ts:226) pero descartado en flush por RN-OFF-01: creación de clientes online-only (syncQueue.ts:650-653); sin productor en producción (F-019)'
  },
  {
    entity: 'employees',
    rpc_directa: [
      { operation: 'write', rpc: 'crear_empleado', evidence: 'frontend/src/data/repositories/employeeRepository.ts:180' },
      { operation: 'write', rpc: 'actualizar_pin_empleado', evidence: 'frontend/src/data/repositories/employeeRepository.ts:227' },
      { operation: 'write', rpc: 'toggle_empleado_activo', evidence: 'frontend/src/data/repositories/employeeRepository.ts:257' },
      { operation: 'write', rpc: 'rpc_actualizar_permisos_empleado', evidence: 'frontend/src/data/repositories/employeeRepository.ts:143' }
    ],
    crud_adapter: [
      { operation: 'write', evidence: 'frontend/src/data/repositories/employeeRepository.ts:16,94-98', note: "TABLE_NAME='employees' (:16); createSupabaseRepository (:94-98); update vía baseRepository (:155)" }
    ],
    from_directo: [
      { operation: 'read', evidence: 'frontend/src/services/syncInterceptor.ts:125', note: ".from('employees').select('store_id') (corregido: era clasificación de escritura en v1)" }
    ],
    offline_sync: null,
    lectura_offline: {
      disponible: true,
      alcance: 'parcial',
      mecanismo: 'fallback localStorage del adaptador en getAll',
      evidencia: [
        'frontend/src/data/repositories/employeeRepository.ts:105,117',
        'frontend/src/data/repositories/supabaseAdapter.ts:90-98'
      ]
    },
    cache_write_through: {
      disponible: true,
      mecanismo: 'localStorage del adaptador (createSupabaseRepository) con write-through online y rollback en error',
      evidencia: ['frontend/src/data/repositories/employeeRepository.ts:94-98', 'frontend/src/data/repositories/supabaseAdapter.ts:212-243']
    },
    escritura_solo_local: {
      disponible: false,
      alcanzable_usuario: false,
      mecanismo: 'con Supabase configurado, las mutaciones de empleados usan RPCs online o fallan con rollback en el adaptador',
      evidencia: ['frontend/src/data/repositories/employeeRepository.ts:180', 'frontend/src/data/repositories/supabaseAdapter.ts:227-243']
    },
    offline_capable: false
  },
  {
    entity: 'audit_seguridad / audit_precios',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_log_security_event', evidence: 'frontend/src/data/repositories/auditRepository.ts:154', evidence_extra: ['frontend/src/data/repositories/cashRepository.ts:395'] },
      { operation: 'write', rpc: 'rpc_marcar_auditoria_revisada', evidence: 'frontend/src/data/repositories/auditRepository.ts:201' }
    ],
    crud_adapter: [],
    from_directo: [
      { operation: 'read', evidence: 'frontend/src/data/repositories/auditRepository.ts:219', note: 'getLogs .select (corregido: era clasificación de escritura en v1)' },
      { operation: 'read', evidence: 'frontend/src/data/repositories/auditRepository.ts:254', note: 'getPriceChangeLogs .select (corregido: era clasificación de escritura en v1)' }
    ],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'sin caché local; getClientOrThrow exige cliente online', evidencia: ['frontend/src/data/repositories/auditRepository.ts:217'] },
    cache_write_through: { disponible: false, mecanismo: 'sin escritura directa desde frontend (solo RPC)', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'sin escritura directa desde frontend (solo RPC)', evidencia: [] },
    offline_capable: false
  },
  {
    entity: 'legal_document_versions',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_publicar_version_legal', evidence: 'frontend/src/data/repositories/legalRepository.ts:223' },
      { operation: 'write', rpc: 'rpc_aceptar_version_legal_tienda', evidence: 'frontend/src/data/repositories/legalRepository.ts:181' }
    ],
    crud_adapter: [],
    from_directo: [
      { operation: 'read', evidence: 'frontend/src/data/repositories/legalRepository.ts:203', note: 'listAllVersions .select (corregido: era clasificación de escritura en v1)' }
    ],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'online-only: guarda ensureOnlineSupabase (legalRepository.ts:119,201), sin fallback localStorage', evidencia: ['frontend/src/data/repositories/legalRepository.ts:119', 'frontend/src/data/repositories/legalRepository.ts:201'] },
    cache_write_through: { disponible: false, mecanismo: 'sin escritura local', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'sin escritura local', evidencia: [] },
    offline_capable: false,
    note: 'Tabla ausente de database.types.ts (F-006)'
  },
  {
    entity: 'daily_passes',
    rpc_directa: [
      { operation: 'write', rpc: 'solicitar_pase_diario', evidence: 'frontend/src/data/repositories/authRepository.ts:611' },
      { operation: 'write', rpc: 'rpc_gestionar_dispositivo', evidence: 'frontend/src/data/repositories/authRepository.ts:568' },
      {
        operation: 'write',
        rpc: 'request_employee_access',
        evidence: 'frontend/src/data/repositories/authRepository.ts:457',
        evidence_extra: [
          'supabase/migrations/20261205223500_harden_p2_lote4_iam_passes_session_rpcs.sql:121',
          'supabase/migrations/20261205223500_harden_p2_lote4_iam_passes_session_rpcs.sql:148',
          'supabase/migrations/20261205223500_harden_p2_lote4_iam_passes_session_rpcs.sql:171'
        ],
        note: 'Asignación v2: login Zero-Auth de empleados. Backend escribe daily_passes (UPDATE :121, INSERT :148) y notifica en notifications (:171); lee employees (:34), daily_passes (:78) y cash_sessions (:86). Definición más reciente aplicada: migración 20261205223500'
      }
    ],
    crud_adapter: [],
    from_directo: [
      { operation: 'read', evidence: 'frontend/src/data/repositories/authRepository.ts:493', note: 'getPendingAccessRequests .select (corregido: era clasificación de escritura en v1)' },
      { operation: 'read', evidence: 'frontend/src/data/repositories/authRepository.ts:537', note: 'getAuthorizedDevices .select (corregido: era clasificación de escritura en v1)' }
    ],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'sin caché local; las consultas (:492-498, :536-542) no tienen rama offline', evidencia: ['frontend/src/data/repositories/authRepository.ts:492-498'] },
    cache_write_through: { disponible: false, mecanismo: 'sin escritura local (solo RPC)', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'sin escritura local (solo RPC)', evidencia: [] },
    offline_capable: false
  },
  {
    entity: 'admin_profiles',
    rpc_directa: [],
    crud_adapter: [],
    from_directo: [
      { operation: 'read', evidence: 'frontend/src/data/repositories/authRepository.ts:248', note: 'loginStore .select(store_id, role, stores(...)) (corregido: era clasificación de escritura en v1)' },
      { operation: 'read', evidence: 'frontend/src/data/repositories/authRepository.ts:313', note: 'getAdminProfile .select (corregido: era clasificación de escritura en v1)' },
      { operation: 'read', evidence: 'frontend/src/services/syncInterceptor.ts:115', note: ".from('admin_profiles').select('store_id') (corregido: era clasificación de escritura en v1)" }
    ],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'sin caché local', evidencia: ['frontend/src/data/repositories/authRepository.ts:247-251'] },
    cache_write_through: { disponible: false, mecanismo: 'sin escritura directa desde frontend en ninguna vía verificada', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'sin escritura directa desde frontend en ninguna vía verificada', evidencia: [] },
    offline_capable: false
  },
  {
    entity: 'stores',
    rpc_directa: [],
    crud_adapter: [],
    from_directo: [
      { operation: 'write', evidence: 'frontend/src/stores/auth.ts:459-460', note: '.update({ crypto_salt })' },
      { operation: 'read', evidence: 'frontend/src/stores/auth.ts:441', note: '.select(crypto_salt) (corregido: v1 agrupaba :441 con la escritura; :441 es lectura, :459-460 escritura)' },
      { operation: 'read', evidence: 'frontend/src/data/repositories/clientRepository.ts:534', note: '.select(default_credit_limit) — ya marcada como lectura en v1, ahora con operation estructurado' }
    ],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'sin caché local verificada en las rutas citadas', evidencia: ['frontend/src/stores/auth.ts:440-444'] },
    cache_write_through: { disponible: false, mecanismo: 'sin escritura local', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'sin escritura local', evidencia: [] },
    offline_capable: false
  },
  {
    entity: 'notifications',
    rpc_directa: [
      {
        operation: 'write',
        rpc: 'request_employee_access',
        evidence: 'supabase/migrations/20261205223500_harden_p2_lote4_iam_passes_session_rpcs.sql:171',
        note: 'escritura de servidor (INSERT notifications al solicitar acceso de empleado); sin llamada directa desde frontend'
      }
    ],
    crud_adapter: [],
    from_directo: [
      { operation: 'write', evidence: 'frontend/src/stores/notificationsStore.ts:345', note: '.update({ is_read: true })' },
      { operation: 'write', evidence: 'frontend/src/stores/notificationsStore.ts:367', note: '.update masivo (in ids)' },
      { operation: 'write', evidence: 'frontend/src/stores/notificationsStore.ts:384', note: '.delete' }
    ],
    offline_sync: null,
    lectura_offline: {
      disponible: true,
      alcance: 'parcial',
      mecanismo: 'UI: el store inicializa y refresca desde localStorage',
      evidencia: [
        'frontend/src/stores/notificationsStore.ts:112-114',
        'frontend/src/stores/notificationsStore.ts:184'
      ],
      nota: 'Caché de UI, no fuente de verdad de negocio'
    },
    cache_write_through: {
      disponible: true,
      mecanismo: 'markAsRead (:340-345) y markAllAsRead (:361-368) actualizan localStorage y luego intentan UPDATE en Supabase cuando hay red',
      evidencia: [
        'frontend/src/stores/notificationsStore.ts:340-345',
        'frontend/src/stores/notificationsStore.ts:361-368'
      ]
    },
    escritura_solo_local: {
      disponible: true,
      alcanzable_usuario: true,
      mecanismo: 'addNotification (:249) guarda notificaciones en localStorage sin envío a Supabase (invocado en flujos de usuario: useSaleProcessor:288, useSessionGuard:73, inventory:124,526, sales:365, devices:52); además markAsRead/markAllAsRead offline o ante fallo DB (:346-348,:370-372) dejan el estado leído solo en localStorage sin cola de reintento',
      evidencia: [
        'frontend/src/stores/notificationsStore.ts:249',
        'frontend/src/stores/notificationsStore.ts:340-349',
        'frontend/src/stores/notificationsStore.ts:361-373',
        'frontend/src/composables/useSaleProcessor.ts:288'
      ],
      nota: 'removeNotification (:384-388) sí propaga el error del delete DB'
    },
    offline_capable: false
  },
  {
    entity: 'suppliers / supplier_invoices / supplier_payments',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_asignar_proveedor_masivo', evidence: 'frontend/src/stores/suppliers.ts:201' },
      { operation: 'write', rpc: 'rpc_crear_factura_proveedor', evidence: 'frontend/src/stores/payables.ts:164' },
      { operation: 'write', rpc: 'rpc_pay_supplier_invoice', evidence: 'frontend/src/stores/payables.ts:194' }
    ],
    crud_adapter: [],
    from_directo: [
      { operation: 'write', evidence: 'frontend/src/stores/suppliers.ts:114', note: '.insert' },
      { operation: 'write', evidence: 'frontend/src/stores/suppliers.ts:146', note: '.update' },
      { operation: 'write', evidence: 'frontend/src/stores/suppliers.ts:174', note: '.delete' }
    ],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'sin caché local (grep localStorage/STORAGE_KEY en stores/suppliers.ts: 0 coincidencias)', evidencia: ['frontend/src/stores/suppliers.ts:111-179'] },
    cache_write_through: { disponible: false, mecanismo: 'sin escritura local', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'sin escritura local', evidencia: [] },
    offline_capable: false
  },
  {
    entity: 'client_ledger / client_transactions',
    rpc_directa: [
      { operation: 'write', rpc: 'rpc_registrar_abono', evidence: 'frontend/src/stores/clients.ts:253', note: 'el backend registra en ledger' }
    ],
    crud_adapter: [],
    from_directo: [],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'sin referencia directa desde frontend (F-010)', evidencia: [] },
    cache_write_through: { disponible: false, mecanismo: 'sin escritura directa desde frontend', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'sin escritura directa desde frontend', evidencia: [] },
    offline_capable: false,
    note: 'sin escritura directa desde frontend; acceso vía RPC (tabla_no_referenciada_directamente, F-010)'
  },
  {
    entity: 'system_parameters',
    rpc_directa: [
      { operation: 'read', rpc: 'rpc_get_system_config', evidence: 'frontend/src/stores/config.ts:87' }
    ],
    crud_adapter: [],
    from_directo: [],
    offline_sync: null,
    lectura_offline: { disponible: false, mecanismo: 'sin caché local verificada', evidencia: ['frontend/src/stores/config.ts:87'] },
    cache_write_through: { disponible: false, mecanismo: 'escritura no observada en frontend', evidencia: [] },
    escritura_solo_local: { disponible: false, alcanzable_usuario: false, mecanismo: 'escritura no observada en frontend', evidencia: [] },
    offline_capable: false,
    note: 'Tabla ausente de database.types.ts (F-006); escritura no observada en frontend'
  }
];

const CORRECTIONS_V2 = [
  { ref: 'frontend/src/services/syncInterceptor.ts:115', entity: 'admin_profiles', v1: 'from_directo (clasificado escritura)', v2: 'read (.select store_id)' },
  { ref: 'frontend/src/services/syncInterceptor.ts:125', entity: 'employees', v1: 'from_directo (clasificado escritura)', v2: 'read (.select store_id)' },
  { ref: 'frontend/src/data/repositories/saleRepository.ts:583', entity: 'sales', v1: 'from_directo (clasificado escritura)', v2: 'read (getSalesBreakdown .select)' },
  { ref: 'frontend/src/data/repositories/saleRepository.ts:646', entity: 'sales', v1: 'from_directo (clasificado escritura)', v2: 'read (getLastTicketNumber .select)' },
  { ref: 'frontend/src/data/repositories/authRepository.ts:248', entity: 'admin_profiles', v1: 'from_directo (clasificado escritura)', v2: 'read (loginStore .select)' },
  { ref: 'frontend/src/data/repositories/authRepository.ts:313', entity: 'admin_profiles', v1: 'from_directo (clasificado escritura)', v2: 'read (getAdminProfile .select)' },
  { ref: 'frontend/src/data/repositories/authRepository.ts:493', entity: 'daily_passes', v1: 'from_directo (clasificado escritura)', v2: 'read (getPendingAccessRequests .select)' },
  { ref: 'frontend/src/data/repositories/authRepository.ts:537', entity: 'daily_passes', v1: 'from_directo (clasificado escritura)', v2: 'read (getAuthorizedDevices .select)' },
  { ref: 'frontend/src/data/repositories/expenseRepository.ts:98', entity: 'cash_movements', v1: 'from_directo (clasificado escritura)', v2: 'read (getTodayExpenses .select)' },
  { ref: 'frontend/src/data/repositories/expenseRepository.ts:145', entity: 'cash_movements', v1: 'from_directo (clasificado escritura)', v2: 'read (getExpensesByDateRange .select)' },
  { ref: 'frontend/src/data/repositories/cashRepository.ts:452', entity: 'cash_movements', v1: 'from_directo (clasificado escritura)', v2: 'read (getSessionTransactions .select)' },
  { ref: 'frontend/src/data/repositories/auditRepository.ts:219', entity: 'audit_seguridad / audit_precios', v1: 'from_directo (clasificado escritura)', v2: 'read (getLogs .select)' },
  { ref: 'frontend/src/data/repositories/auditRepository.ts:254', entity: 'audit_seguridad / audit_precios', v1: 'from_directo (clasificado escritura)', v2: 'read (getPriceChangeLogs .select)' },
  { ref: 'frontend/src/data/repositories/legalRepository.ts:203', entity: 'legal_document_versions', v1: 'from_directo (clasificado escritura)', v2: 'read (listAllVersions .select)' },
  { ref: 'frontend/src/data/repositories/productRepository.ts:1050', entity: 'inventory_batches', v1: 'from_directo (clasificado escritura)', v2: 'read (updateBatchPrice .select cost_unit)' },
  { ref: 'frontend/src/stores/auth.ts:441', entity: 'stores', v1: 'from_directo agrupado con :459-460', v2: 'read (.select crypto_salt); la escritura es solo :459-460 (.update crypto_salt)' }
];

const SYNC_QUEUE = {
  accepted_operations_union: {
    value: ['CREATE_SALE', 'CREATE_CLIENT', 'CREATE_MOVEMENT'],
    evidence: 'frontend/src/data/syncQueue.ts:226 (export type TransactionType)'
  },
  validators_mapping: {
    value: {
      CREATE_SALE: 'sales',
      UPDATE_STOCK: 'products',
      CREATE_CLIENT: 'clients',
      UPDATE_DEBT: 'clients',
      CREATE_MOVEMENT: 'inventory_movements',
      CREATE_EXPENSE: 'cash_movements',
      CASH_EVENT: 'cash_sessions'
    },
    evidence: 'frontend/src/services/schemaValidator.ts:346-354',
    discrepancy: '4 de 7 tipos mapeados (UPDATE_STOCK, UPDATE_DEBT, CREATE_EXPENSE, CASH_EVENT) están fuera de la unión TransactionType; addToSyncQueue los rechazaría en compilación TS'
  },
  producers_in_production: [
    { operation: 'CREATE_SALE', evidence: 'frontend/src/data/repositories/saleRepository.ts:454' }
  ],
  producers_absent: [
    'CREATE_CLIENT: sin productor en producción (syncInterceptor.executeSync puede encolarlo, pero executeSync no tiene llamadores — syncInterceptor.ts:238 definido, grep de executeSync( sin coincidencias en frontend/src)',
    'CREATE_MOVEMENT: sin productor en producción (mismo motivo)'
  ],
  flush_behavior: {
    CREATE_SALE: 'procesa vía rpc_procesar_venta_v3 — syncQueue.ts:574,621',
    CREATE_CLIENT: 'DESCARTA con warning RN-OFF-01 (creación de clientes online-only) — syncQueue.ts:650-653',
    CREATE_MOVEMENT: 'DESCARTA con warning FRD-012 (movimientos online-only; drena ítems legacy) — syncQueue.ts:656-660',
    default: "lanza error 'Unsupported offline transaction' — syncQueue.ts:663-666"
  },
  infrastructure: {
    indexeddb_stores: ['sync_queue', 'dead_letter_queue', 'corrupted_items'],
    evidence: 'frontend/src/data/syncQueue.ts:26-28',
    max_queue_size: 50,
    max_queue_size_evidence: 'frontend/src/data/syncQueue.ts:29',
    backoff_ms: [2000, 6000, 15000],
    backoff_evidence: 'frontend/src/data/syncQueue.ts:31',
    db_version: 2,
    db_version_evidence: 'frontend/src/data/syncQueue.ts:25'
  }
};

const OFFLINE_DECLARATION = {
  subject: 'caja (cash_sessions y cash_movements)',
  statement: 'La caja NO tiene camino de escritura offline. El código lo confirma en tres puntos independientes.',
  confirmations: [
    {
      point: 'cashRepository bloquea explícitamente la operación sin conexión',
      evidence: "frontend/src/data/repositories/cashRepository.ts:340-346 ('Abrir o cerrar caja requiere conexión a internet')"
    },
    {
      point: 'CASH_EVENT y CREATE_EXPENSE no forman parte de la unión TransactionType de syncQueue',
      evidence: 'frontend/src/data/syncQueue.ts:226 vs frontend/src/services/schemaValidator.ts:352-353'
    },
    {
      point: 'expenseRepository lanza error cuando está sin conexión antes de invocar rpc_registrar_gasto_v2',
      evidence: 'frontend/src/data/repositories/expenseRepository.ts:169-172 (guarda navigator.onLine), RPC en :198'
    }
  ],
  cash_movements_offline_clarification: {
    lectura: 'getTodayExpenses SÍ tiene fallback offline: baseRepository.getAll → localStorage del adaptador, filtrando por día Bogotá (expenseRepository.ts:117-124; supabaseAdapter.ts:90-98). getExpensesByDateRange LANZA sin conexión (expenseRepository.ts:135-137). getSessionTransactions sin ruta offline (cashRepository.ts:449-460).',
    escritura: 'createExpense LANZA sin conexión (expenseRepository.ts:169-172) antes de rpc_registrar_gasto_v2 (:198). CREATE_EXPENSE está fuera de la unión TransactionType (syncQueue.ts:226). No existe escritura de gasto offline ni encolada.',
    evidencia: [
      'frontend/src/data/repositories/expenseRepository.ts:92,117-124,135-137,169-172,198',
      'frontend/src/data/repositories/supabaseAdapter.ts:90-98',
      'frontend/src/data/syncQueue.ts:226'
    ]
  },
  related_online_only_guards: [
    'legalRepository.ts:119 (isSupabaseConfigured, sin fallback)',
    'clients: RN-OFF-01 descarta CREATE_CLIENT en flush (syncQueue.ts:650-653); ensureOnlineForClientRpc lanza OFFLINE (clientRepository.ts:105-120)',
    'inventory_movements: FRD-012 descarta CREATE_MOVEMENT en flush (syncQueue.ts:656-660)',
    'sales: forceSale online-only (saleRepository.ts:478-484)'
  ]
};

const OFFLINE_SALES = {
  pregunta: '¿Se puede vender offline hoy, y con qué datos de catálogo y clientes?',
  respuesta: 'SÍ para ventas normales (encoladas y reproducidas al reconectar); NO para fuerza de venta, gastos ni caja.',
  venta_offline: {
    verificado: true,
    mecanismo: "processSale comprueba navigator.onLine && isSupabaseConfigured(); si no hay conexión encola addToSyncQueue('CREATE_SALE', enrichedPayload)",
    evidencia: [
      'frontend/src/data/repositories/saleRepository.ts:282',
      'frontend/src/data/repositories/saleRepository.ts:454',
      'frontend/src/data/syncQueue.ts:574,621 (flush → rpc_procesar_venta_v3)'
    ],
    limites: 'máximo 50 ítems en cola (syncQueue.ts:29); backoff [2000, 6000, 15000] ms (syncQueue.ts:31); cuarentena en dead_letter_queue/corrupted_items (syncQueue.ts:461)'
  },
  catalogo_offline: {
    fuente: "caché IndexedDB 'products' (tienda-cache-db) poblada durante lecturas online",
    evidencia: [
      'frontend/src/data/repositories/productRepository.ts:25',
      'frontend/src/data/repositories/productRepository.ts:342',
      'frontend/src/data/repositories/productRepository.ts:354-360',
      'frontend/src/data/repositories/productRepository.ts:410-415'
    ],
    frescura: 'stock/precios quedan como del último sync online (stale); productos nunca sincronizados no están disponibles'
  },
  clientes_offline: {
    fuente: "localStorage 'tienda-clients-db-cache' poblado durante paginación online",
    evidencia: [
      'frontend/src/data/repositories/clientRepository.ts:18',
      'frontend/src/data/repositories/clientRepository.ts:299-313',
      'frontend/src/data/repositories/clientRepository.ts:329-332'
    ],
    limites: 'solo contiene clientes ya paginados online (5 por página en getPaginated); no se pueden crear clientes offline (ensureOnlineForClientRpc lanza OFFLINE, clientRepository.ts:105-120,366)'
  },
  bloqueados_offline: [
    'forceSale: online-only (saleRepository.ts:478-484)',
    'createExpense: lanza sin conexión (expenseRepository.ts:169-172)',
    'abrir/cerrar caja: bloqueo explícito (cashRepository.ts:340-346)',
    'rpc_actualizar_precio_lote / updateBatchPrice: OFFLINE_NOT_ALLOWED (productRepository.ts:1041-1042)'
  ],
  cierre_forzado_turno: {
    pregunta: '¿Qué pasa con las ventas encoladas si el turno se cierra de forma forzada antes de reconectar?',
    respuesta: 'Se procesan igualmente al reconectar (late sync), no se pierden ni se rechazan por turno cerrado.',
    mecanismo: 'syncQueue.ts:613-614 envía p_is_offline_sync=true y p_origin_session_id a rpc_procesar_venta_v3. En backend, si p_origin_session_id (o la última sesión de la tienda) tiene status=closed, el RPC marca v_is_late_sync=true y continúa la venta; el límite de 24h (SHIFT_EXPIRED_24H) tiene guarda IF NOT p_is_offline_sync y tampoco bloquea.',
    evidencia: [
      'frontend/src/data/syncQueue.ts:613-614',
      'supabase/migrations/20261119220000_ola4_pos_retiro_clientes_canfiar_cxp.sql:310-318',
      'supabase/migrations/20261119220000_ola4_pos_retiro_clientes_canfiar_cxp.sql:328-337',
      'supabase/migrations/20261119220000_ola4_pos_retiro_clientes_canfiar_cxp.sql:344-346'
    ]
  },
  limite_50_items: {
    pregunta: '¿Qué ocurre al llegar a 50 ítems en cola?',
    respuesta: 'Se rechaza la nueva venta sin sobreescribir ni desalojar ítems previos.',
    mecanismo: 'MAX_QUEUE_SIZE=50 (syncQueue.ts:29). addToSyncQueue cuenta ítems por store_id; si storeCount >= 50 loguea error y retorna false (:331-339). saleRepository.ts:454-460 devuelve { success: false, error: "Queue full or storage error" }.',
    evidencia: [
      'frontend/src/data/syncQueue.ts:29',
      'frontend/src/data/syncQueue.ts:331-339',
      'frontend/src/data/repositories/saleRepository.ts:454-460'
    ]
  },
  ruta_alcanzable_solo_local: {
    pregunta: '¿Hay una ruta alcanzable por el usuario donde un dato quede solo local?',
    respuesta: 'SÍ: notifications (notificationsStore.ts). Todas las demás entidades con caché local son cache_write_through o encolan en syncQueue.',
    evidencia: [
      'frontend/src/stores/notificationsStore.ts:249 (addNotification solo localStorage, llamado desde useSaleProcessor.ts:288, useSessionGuard.ts:73, inventory.ts:124,526, sales.ts:365, devices.ts:52)',
      'frontend/src/stores/notificationsStore.ts:340-349 (markAsRead offline/catch solo local)',
      'frontend/src/stores/notificationsStore.ts:361-373 (markAllAsRead offline/catch solo local)'
    ]
  }
};

function buildMatrix() {
  return {
    generated_at: GENERATED_AT,
    schema_version: 2,
    description: 'Matriz entidad × camino de escritura v2. Fuentes: persistence-matrix.json + lectura línea a línea de fuente (rama architecture-map, base ec2a781). v2 añade operation por referencia, columnas lectura_offline/cache_write_through/escritura_solo_local, corrección de 16 referencias reclasificadas de escritura a lectura, y asignación de request_employee_access.',
    conventions: {
      operation: "'read' | 'write' por referencia; clasificada leyendo la línea citada (.select/.rpc de lectura = read; .insert/.update/.delete/.upsert/rpc de escritura = write)",
      lectura_offline: "¿existe una ruta de lectura VERIFICADA que funciona sin conexión? Alcance: 'total' (catálogo completo) | 'parcial' (subconjunto/filtros)",
      cache_write_through: '¿existe escritura en caché local (IndexedDB/localStorage/RAM) acompañada de lectura/escritura online o rollback?',
      escritura_solo_local: '¿existe escritura local SIN mecanismo de sincronización ni reproducción hacia Supabase? Incluye flag alcanzable_usuario',
      reference: 'archivo:línea verificado en la rama architecture-map (base ec2a781); rangos con guion, múltiples con coma'
    },
    write_path_kinds: {
      rpc_directa: "Invocación .rpc('nombre') desde repositorio o store de producción (incluye RPCs de lectura con operation='read')",
      crud_adapter: 'createSupabaseRepository(TABLE_NAME) → supabaseAdapter.ts (.insert :223 / .update :317 / .delete :375)',
      from_directo: "Llamada .from('tabla') directa fuera del adaptador; la operación (lectura/escritura) se determine por el campo operation de cada referencia",
      offline_sync: 'Encolado en syncQueue (IndexedDB) con reproducción en reconexión',
      backend_only: 'Escritura exclusiva de triggers/funciones SQL (sin llamada desde frontend)'
    },
    entities: ENTITIES,
    corrections_v2: CORRECTIONS_V2,
    sync_queue: SYNC_QUEUE,
    offline_declaration: OFFLINE_DECLARATION,
    offline_sales: OFFLINE_SALES
  };
}

// ---------------------------------------------------------------------------
// Verificación mecánica
// ---------------------------------------------------------------------------

function parseEvidence(ev) {
  // "frontend/src/x.ts:12,34-36" → { file, lines: [12,34,35,36] }
  const m = /^([^:]+):(.+)$/.exec(ev.trim());
  if (!m) return null;
  const file = m[1].trim();
  const lines = [];
  for (const part of m[2].split(',')) {
    const rm = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!rm) return null;
    const a = parseInt(rm[1], 10);
    const b = rm[2] ? parseInt(rm[2], 10) : a;
    for (let i = a; i <= b; i++) lines.push(i);
  }
  return { file, lines };
}

const TABLE_CANDIDATES = {
  'audit_seguridad / audit_precios': ['audit_seguridad', 'audit_precios'],
  'suppliers / supplier_invoices / supplier_payments': ['suppliers', 'supplier_invoices', 'supplier_payments'],
  'client_ledger / client_transactions': ['client_ledger', 'client_transactions']
};

function verify() {
  const results = [];
  const check = (name, fn) => {
    let r;
    try { r = fn(); } catch (e) { r = { pass: false, detail: `EXCEPCION: ${e.message}` }; }
    results.push({ name, ...r });
  };

  let matrix;
  check('write-path-matrix.json existe y parsea', () => {
    matrix = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    return { pass: true, detail: `schema_version=${matrix.schema_version}` };
  });
  if (!matrix) { report(results); return; }

  check('entities es array no vacío', () => Array.isArray(matrix.entities) && matrix.entities.length > 0
    ? { pass: true, detail: `${matrix.entities.length} entidades` } : { pass: false, detail: 'vacío' });

  let refCount = 0; let readCount = 0; let writeCount = 0;
  for (const ent of matrix.entities) {
    const e = ent.entity;
    check(`[${e}] columnas v2 presentes`, () => {
      const ok = ent.lectura_offline && typeof ent.lectura_offline.disponible === 'boolean'
        && ent.cache_write_through && typeof ent.cache_write_through.disponible === 'boolean'
        && ent.escritura_solo_local && typeof ent.escritura_solo_local.disponible === 'boolean'
        && typeof ent.escritura_solo_local.alcanzable_usuario === 'boolean';
      return ok ? { pass: true } : { pass: false, detail: 'falta lectura_offline/cache_write_through/escritura_solo_local con flags booleanos' };
    });
    check(`[${e}] columnas v2 con evidencia si disponible`, () => {
      const bad = [];
      if (ent.lectura_offline?.disponible && !(ent.lectura_offline.evidencia || []).length) bad.push('lectura_offline');
      if (ent.cache_write_through?.disponible && !(ent.cache_write_through.evidencia || []).length) bad.push('cache_write_through');
      if (ent.escritura_solo_local?.disponible && !(ent.escritura_solo_local.evidencia || []).length) bad.push('escritura_solo_local');
      return bad.length === 0 ? { pass: true } : { pass: false, detail: `sin evidencia: ${bad.join(',')}` };
    });

    const candidates = TABLE_CANDIDATES[e] || [e];
    for (const kind of ['rpc_directa', 'crud_adapter', 'from_directo']) {
      for (const ref of ent[kind] || []) {
        refCount++;
        if (ref.operation === 'read') readCount++;
        if (ref.operation === 'write') writeCount++;
        check(`[${e}.${kind}] ${ref.evidence} operation=${ref.operation}`, () => {
          if (!['read', 'write'].includes(ref.operation)) return { pass: false, detail: `operation inválida: ${ref.operation}` };
          const evidences = [ref.evidence, ...(ref.evidence_extra || [])];
          for (const ev of evidences) {
            const parsed = parseEvidence(ev);
            if (!parsed) return { pass: false, detail: `evidencia no parseable: ${ev}` };
            const abs = path.resolve(ROOT, parsed.file);
            if (!fs.existsSync(abs)) return { pass: false, detail: `archivo ausente: ${parsed.file}` };
            const lineCount = fs.readFileSync(abs, 'utf8').split('\n').length;
            const outOfRange = parsed.lines.filter((l) => l < 1 || l > lineCount);
            if (outOfRange.length) return { pass: false, detail: `líneas fuera de rango en ${parsed.file} (total ${lineCount}): ${outOfRange.join(',')}` };
          }
          // checks semánticos mecánicos
          const primary = parseEvidence(ref.evidence);
          const content = fs.readFileSync(path.resolve(ROOT, primary.file), 'utf8');
          if (ref.rpc) {
            if (!content.includes(ref.rpc)) return { pass: false, detail: `RPC '${ref.rpc}' no aparece en ${primary.file}` };
          }
          if (kind === 'from_directo') {
            const hit = candidates.some((t) => content.includes(`.from('${t}')`));
            if (!hit) return { pass: false, detail: `ningún .from('${candidates.join('|')}') en ${primary.file}` };
          }
          if (kind === 'crud_adapter') {
            if (!content.includes('createSupabaseRepository') && !content.includes('TABLE_NAME')) {
              return { pass: false, detail: `sin createSupabaseRepository/TABLE_NAME en ${primary.file}` };
            }
          }
          return { pass: true };
        });
      }
    }
  }

  check('corrections_v2: 16 correcciones con formato', () => matrix.corrections_v2?.length === 16
    ? { pass: true, detail: '16' } : { pass: false, detail: `${matrix.corrections_v2?.length ?? 0}` });
  for (const c of matrix.corrections_v2 || []) {
    check(`correction ${c.ref}`, () => {
      const parsed = parseEvidence(c.ref);
      if (!parsed) return { pass: false, detail: 'no parseable' };
      const abs = path.resolve(ROOT, parsed.file);
      if (!fs.existsSync(abs)) return { pass: false, detail: 'archivo ausente' };
      const lineCount = fs.readFileSync(abs, 'utf8').split('\n').length;
      const out = parsed.lines.filter((l) => l < 1 || l > lineCount);
      return out.length === 0 ? { pass: true } : { pass: false, detail: `líneas fuera de rango: ${out.join(',')}` };
    });
  }

  check('totales de referencias', () => {
    const ok = refCount === readCount + writeCount;
    return ok ? { pass: true, detail: `${refCount} refs = ${writeCount} write + ${readCount} read` }
      : { pass: false, detail: `${refCount} != ${readCount}+${writeCount}` };
  });

  report(results);
}

function report(results) {
  const pass = results.filter((r) => r.pass);
  const fail = results.filter((r) => !r.pass);
  console.log('=== build-write-path-matrix --verify ===');
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`);
  console.log(`\nTotal: ${results.length} comprobaciones, ${pass.length} OK, ${fail.length} FAIL`);
  process.exit(fail.length === 0 ? 0 : 1);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
if (args.includes('--generate')) {
  const matrix = buildMatrix();
  fs.writeFileSync(OUT, JSON.stringify(matrix, null, 2) + '\n');
  const refs = matrix.entities.reduce((acc, e) => acc + (e.rpc_directa?.length || 0) + (e.crud_adapter?.length || 0) + (e.from_directo?.length || 0), 0);
  console.log(`write-path-matrix.json v2 escrito: ${matrix.entities.length} entidades, ${refs} referencias tipadas, ${matrix.corrections_v2.length} correcciones`);
  process.exit(0);
} else if (args.includes('--verify')) {
  verify();
} else {
  console.error('Uso: node docs/architecture/scripts/build-write-path-matrix.mjs --generate | --verify');
  process.exit(2);
}