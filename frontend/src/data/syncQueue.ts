/**
 * Sync Queue
 * WO-003 T3.1: Offline transaction queue using IndexedDB
 * 
 * Features:
 * - Stores mutations when offline
 * - Replays them when online
 * - FIFO order
 * - Dead Letter Queue (DLQ) for failed items
 * - Max 50 pending transactions
 * 
 * @module data/syncQueue
 */

import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { logger } from '../utils/logger';
import { getSupabaseClient } from './supabaseClient';
import { detectSchemaDrift, sanitizeCamelToSnake, getTableFromTransactionType } from '../services/schemaValidator';
import { getActivePinia, type Pinia } from 'pinia';
import { decryptData } from '../utils/crypto';
import { systemCacheManager } from '../services/systemCacheManager';
import { useNotifications } from '../composables/useNotifications';

// =============================================
// PLAN_DECISION_3 (H2): lector de sesión invertido (stores → data)
// El store de autenticación registra el reader; data/ nunca importa stores/.
// =============================================
export interface SyncSessionReader {
    getActiveStoreId: () => string | null;
    getCryptoKey: () => CryptoKey | null;
}

const sessionReadersByPinia = new WeakMap<Pinia, SyncSessionReader>();
let fallbackSessionReader: SyncSessionReader | null = null;

/** Registra el reader de sesión para el Pinia activo (o fallback global si no hay Pinia). */
export function registerSyncSessionReader(reader: SyncSessionReader): void {
    const pinia = getActivePinia();
    if (pinia) {
        sessionReadersByPinia.set(pinia, reader);
    } else {
        fallbackSessionReader = reader;
    }
}

function resolveSessionReader(): SyncSessionReader | null {
    const pinia = getActivePinia();
    return (pinia ? sessionReadersByPinia.get(pinia) : fallbackSessionReader) ?? null;
}

const DB_NAME = 'tienda-sync-db';
const DB_VERSION = 2; // Incremented for corrupted_items store
const QUEUE_STORE = 'sync_queue';
const DLQ_STORE = 'dead_letter_queue';
const CORRUPTED_STORE = 'corrupted_items';
const MAX_QUEUE_SIZE = 50;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BACKOFF_DELAYS_MS = [2000, 6000, 15000];

let activeSyncPromise: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function clearScheduledRetry(): void {
    if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }
}

function scheduleBackoffRetry(attemptNumber: number): void {
    clearScheduledRetry();
    const delayMs = BACKOFF_DELAYS_MS[Math.min(Math.max(attemptNumber - 1, 0), BACKOFF_DELAYS_MS.length - 1)];
    logger.log(`[SyncQueue] ⏳ Reintento #${attemptNumber} programado en ${delayMs}ms`);
    retryTimer = setTimeout(() => {
        retryTimer = null;
        if (typeof navigator === 'undefined' || navigator.onLine) {
            processSyncQueue();
        }
    }, delayMs);
}

export function sanitizeUuidValue(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    const withoutPrefix = trimmed.startsWith('offline-') ? trimmed.slice('offline-'.length) : trimmed;
    return UUID_REGEX.test(withoutPrefix) ? withoutPrefix : null;
}

function getActiveStoreId(explicitStoreId?: string): string | null {
    if (explicitStoreId) return explicitStoreId;
    return resolveSessionReader()?.getActiveStoreId() ?? null;
}

function getItemStoreId(item: QueueItem): string | null {
    const payload = item?.payload;
    if (!payload || payload.__encrypted) return null;
    return payload.store_id || payload.storeId || null;
}

async function quarantineLegacyEncryptedItem(db: IDBPDatabase<SyncDB>, item: QueueItem): Promise<void> {
    try {
        const tx = db.transaction([QUEUE_STORE, CORRUPTED_STORE], 'readwrite');
        await tx.objectStore(CORRUPTED_STORE).put({
            ...item,
            corruptedAt: Date.now(),
            reason: 'UNREADABLE_LEGACY_ENCRYPTED_ITEM',
            obsoleteFields: [],
            missingRequired: []
        });
        await tx.objectStore(QUEUE_STORE).delete(item.id);
        await tx.done;
        logger.warn(`[SyncQueue] 🧹 Ítem cifrado legado ilegible movido a corrupted_items (${item.id})`);
    } catch (err) {
        logger.warn(`[SyncQueue] No se pudo cuarentenar ítem cifrado legado (${item.id}):`, err);
    }
}

async function resolveReadablePayload(db: IDBPDatabase<SyncDB>, item: QueueItem): Promise<SyncSalePayload | null> {
    const rawPayload = item.payload;
    if (!rawPayload || !rawPayload.__encrypted) {
        return rawPayload;
    }

    try {
        const cryptoKey = resolveSessionReader()?.getCryptoKey() ?? null;
        if (cryptoKey && rawPayload.cipherText && rawPayload.iv) {
            const cipherBuffer = new Uint8Array(rawPayload.cipherText).buffer;
            const ivArray = new Uint8Array(rawPayload.iv);
            return await decryptData(cipherBuffer, ivArray, cryptoKey);
        }
    } catch (decErr) {
        logger.warn('[SyncQueue] No se pudo descifrar ítem legado; enviando a cuarentena:', decErr);
    }

    await quarantineLegacyEncryptedItem(db, item);
    return null;
}

type SyncErrorKind = 'auth' | 'business' | 'transient';

const BUSINESS_ERROR_CODES = new Set([
    'INSUFFICIENT_STOCK',
    'CREDIT_LIMIT_EXCEEDED',
    'NO_OPEN_CASH_SESSION',
    'SHIFT_EXPIRED_24H',
    'SHIFT_EXPIRED',
    'CLIENT_NOT_FOUND',
    'CLIENT_REQUIRED',
    'PERMISSION_DENIED',
    'P0001',
    'P0002',
    '22P02',
    '23505',
    '23503',
    'RPC_NOT_FOUND',
    'PGRST202',
    'INVALID_OFFLINE_IDEMPOTENCY_KEY'
]);

function classifySyncError(error: unknown): SyncErrorKind {
    const errObj = error as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown } | null | undefined;
    const status = Number(errObj?.status || errObj?.statusCode || 0);
    const code = String(errObj?.code || '').toUpperCase();
    const message = String(errObj?.message || error || '').toLowerCase();

    if (
        status === 401 ||
        status === 403 ||
        code === 'PGRST301' ||
        code === '42501' ||
        code === 'AUTH_REQUIRED' ||
        code === 'AUTH_EXPIRED' ||
        code === 'STORE_ACCESS_DENIED' ||
        code === 'PASS_EXPIRED_CALENDAR' ||
        code === 'PASS_EXPIRED_OR_PENDING' ||
        code === 'DAILY_PASS_EXPIRED' ||
        message.includes('jwt expired') ||
        message.includes('invalid jwt') ||
        message.includes('unauthenticated') ||
        message.includes('requires_login') ||
        message.includes('requires_daily_pass') ||
        message.includes('not authenticated') ||
        message.includes('store_access_denied') ||
        message.includes('pass_expired_calendar') ||
        message.includes('auth_expired')
    ) {
        return 'auth';
    }

    if (
        BUSINESS_ERROR_CODES.has(code) ||
        (status >= 400 && status < 500 && status !== 408 && status !== 429) ||
        message.includes('insufficient_stock') ||
        message.includes('credit_limit_exceeded') ||
        message.includes('no_open_cash_session') ||
        message.includes('shift_expired') ||
        message.includes('rpc_not_found') ||
        message.includes('stock insuficiente')
    ) {
        return 'business';
    }

    return 'transient';
}

async function runPostSyncRefresh(syncedCount: number, activeStoreId: string): Promise<void> {
    if (syncedCount <= 0) return;

    try {
        systemCacheManager.invalidateAll();
    } catch (e) {
        logger.warn('[SyncQueue] Advertencia al invalidar SystemCacheManager:', e);
    }

    try {
        const [{ useSalesStore }, { useInventoryStore }, { useCashRegisterStore }] = await Promise.all([
            import('../stores/sales'),
            import('../stores/inventory'),
            import('../stores/cashRegister')
        ]);

        await Promise.allSettled([
            useSalesStore().initialize(),
            useInventoryStore().initialize(undefined, true),
            useCashRegisterStore().syncFromBackend(activeStoreId, { throwOnError: false })
        ]);
    } catch (e) {
        logger.warn('[SyncQueue] Advertencia al refrescar stores post-sync:', e);
    }

    try {
        const { showSuccess } = useNotifications();
        showSuccess(
            syncedCount === 1
                ? '1 venta sincronizada'
                : `${syncedCount} ventas sincronizadas`
        );
    } catch (notifyErr) {
        logger.warn('[SyncQueue] Sistema de notificaciones no disponible tras sync:', notifyErr);
    }

    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sync:completed', { detail: { count: syncedCount } }));
    }
}

/**
 * Transaction Types
 */
export type TransactionType = 'CREATE_SALE';

/**
 * One line item of a CREATE_SALE offline payload (SDD-012 v3.1.0).
 * Keys may arrive camelCase (pre-sanitize) or snake_case (post-sanitize).
 */
export interface SyncSaleItem {
    productId?: string;
    product_id?: string;
    product_name?: string;
    quantity?: number;
    unitPrice?: number | string;
    unit_price?: number | string;
    price?: number | string;
    subtotal?: number | string;
    [key: string]: unknown;
}

/**
 * Payload of a CREATE_SALE offline queue item (SDD-012 v3.1.0).
 * Legacy encrypted items carry __encrypted/cipherText/iv instead of sale fields.
 */
export interface SyncSalePayload {
    id?: string;
    store_id?: string;
    storeId?: string;
    local_id?: string;
    localId?: string;
    idempotency_key?: string;
    idempotencyKey?: string;
    items?: SyncSaleItem[];
    total?: number | string;
    amountReceived?: number | { toNumber(): number };
    amount_received?: number | { toNumber(): number };
    paymentMethod?: string;
    payment_method?: string;
    clientId?: string | null;
    client_id?: string | null;
    employeeId?: string | null;
    employee_id?: string | null;
    soldBy?: string | null;
    sold_by?: string | null;
    originSessionId?: string | null;
    origin_session_id?: string | null;
    sessionId?: string | null;
    session_id?: string | null;
    beneficiaryEmployeeId?: string | null;
    beneficiary_employee_id?: string | null;
    payments?: unknown[];
    __encrypted?: boolean;
    cipherText?: Uint8Array | number[];
    iv?: Uint8Array | number[];
    [key: string]: unknown;
}

/** Pending offline sale movement projected into the Kardex view. */
export interface PendingMovement {
    id: string;
    movement_type: string;
    quantity: number;
    reason: string;
    created_at: string;
    employees: { name: string };
}

/** Pending offline sale as stored in the queue, with its FIFO timestamp. */
export type PendingSale = SyncSalePayload & { timestamp: number };



/**
 * Queue Item Structure
 */
export interface QueueItem {
    id: string;
    type: TransactionType;
    payload: SyncSalePayload;
    timestamp: number;
    retryCount: number;
    isAudit?: boolean; // 🛡️ Safety Flag
}

/**
 * IndexedDB Schema
 */
interface SyncDB extends DBSchema {
    sync_queue: {
        key: string;
        value: QueueItem;
        indexes: { 'by-timestamp': number };
    };
    dead_letter_queue: {
        key: string;
        value: QueueItem & { error: string; failedAt: number };
    };
    corrupted_items: {
        key: string;
        value: QueueItem & {
            corruptedAt: number;
            reason: string;
            obsoleteFields: string[];
            missingRequired: string[];
        };
    };
}

let dbPromise: Promise<IDBPDatabase<SyncDB>> | null = null;

/**
 * Get DB Connection
 */
const getDB = async () => {
    if (!dbPromise) {
        dbPromise = openDB<SyncDB>(DB_NAME, DB_VERSION, {
            upgrade(db, oldVersion) {
                // Queue Store
                if (!db.objectStoreNames.contains(QUEUE_STORE)) {
                    const store = db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
                    store.createIndex('by-timestamp', 'timestamp');
                }
                // DLQ Store
                if (!db.objectStoreNames.contains(DLQ_STORE)) {
                    db.createObjectStore(DLQ_STORE, { keyPath: 'id' });
                }
                // Corrupted Items Store (v2)
                if (oldVersion < 2 && !db.objectStoreNames.contains(CORRUPTED_STORE)) {
                    db.createObjectStore(CORRUPTED_STORE, { keyPath: 'id' });
                }
            },
        });
    }
    return dbPromise;
};

/**
 * Add item to sync queue
 */
import { isAuditMode } from './supabaseClient';

/**
 * Add item to sync queue
 * BLINDAJE: Only accepts validated, snake_case payloads
 */
export const addToSyncQueue = async (type: TransactionType, payload: SyncSalePayload): Promise<boolean> => {
    // PLAN_DECISION_2: la cola offline acepta exclusivamente CREATE_SALE (SDD-012 v3.1.0)
    if ((type as string) !== 'CREATE_SALE') {
        logger.error(`[SyncQueue] 🚫 Unsupported offline transaction type: ${String(type)} — only CREATE_SALE is allowed offline`);
        return false;
    }

    // 🛡️ MODIFIED FLOW: Store locally but flag as Audit
    const auditMode = isAuditMode();
    if (auditMode) {
        logger.log(`[SyncQueue] 🛡️ Audit Mode: Storing ${type} locally with isAudit flag`);
    }

    // ===== GATEWAY CHECKPOINT: Sanitize & Validate BEFORE IndexedDB =====
    const tableName = getTableFromTransactionType(type);
    const sanitizedPayload = sanitizeCamelToSnake(payload);

    // Validate against schema
    const driftResult = detectSchemaDrift(sanitizedPayload, tableName);
    if (driftResult.drifted) {
        logger.error(`[SyncQueue] 🚫 Schema validation failed for ${type}:`, {
            obsoleteFields: driftResult.obsoleteFields,
            missingRequired: driftResult.missingRequired
        });
        // Emit event for UI notification
        window.dispatchEvent(new CustomEvent('sync:validation_failed', {
            detail: { type, tableName, ...driftResult }
        }));
        return false; // Reject - don't pollute IndexedDB with dirty data
    }

    const db = await getDB();

    // Check limit (scoped by store_id when available)
    const activeStoreId = getActiveStoreId(sanitizedPayload.store_id);
    const allItems = await db.getAll(QUEUE_STORE);
    const storeCount = activeStoreId
        ? allItems.filter((i) => getItemStoreId(i) === activeStoreId).length
        : allItems.length;
    if (storeCount >= MAX_QUEUE_SIZE) {
        logger.error('[SyncQueue] Queue full, rejecting transaction');
        return false;
    }

    // SDD-012 §3.7 / SDD-028 RN-CACHE-03: No cifrar con llave RAM-only (sobrevive a F5 offline particionado por store_id)
    // PLAN_DECISION_2: sellar llave de idempotencia y local_id una sola vez al encolar (sin regeneración en reintentos)
    const itemId = crypto.randomUUID();
    const sealedIdempotencyKey =
        sanitizeUuidValue(sanitizedPayload.idempotency_key) ||
        sanitizeUuidValue(sanitizedPayload.local_id) ||
        sanitizeUuidValue(sanitizedPayload.id) ||
        itemId;
    const rawLocal =
        typeof sanitizedPayload.local_id === 'string' && sanitizedPayload.local_id.trim().length > 0
            ? sanitizedPayload.local_id.trim()
            : '';
    const sealedLocalId = sanitizeUuidValue(rawLocal) || rawLocal || sealedIdempotencyKey;
    sanitizedPayload.idempotency_key = sealedIdempotencyKey;
    sanitizedPayload.local_id = sealedLocalId;

    const item: QueueItem = {
        id: itemId,
        type,
        payload: sanitizedPayload,
        timestamp: Date.now(),
        retryCount: 0,
        isAudit: auditMode
    };

    await db.put(QUEUE_STORE, item);
    logger.log(`[SyncQueue] Added ${type} to queue`);

    // Try to process immediately if online AND not in audit mode
    if (navigator.onLine && !isAuditMode()) {
        processSyncQueue(); // Fire and forget
    }

    return true;
};

/**
 * Process the queue
 * Contract Validation Middleware: Anti-401 Protocol & Schema Drift Detection
 */
export const processSyncQueue = async (): Promise<void> => {
    if (!navigator.onLine || isAuditMode()) return; // 🛡️ Prevent syncing in Audit Mode

    if (activeSyncPromise) {
        return activeSyncPromise;
    }

    clearScheduledRetry();

    activeSyncPromise = (async () => {
        const supabase = getSupabaseClient();
        if (!supabase) {
            logger.warn('[SyncQueue] Supabase client not available');
            return;
        }

        const activeStoreId = getActiveStoreId();
        if (!activeStoreId) {
            logger.log('[SyncQueue] No active store_id in session, skipping sync.');
            return;
        }

        // ===== ANTI-401 PROTOCOL: Session Auto-Recovery =====
        const { data: initialData, error: sessionError } = await supabase.auth.getSession();
        let session = initialData.session;

        if (sessionError || !session) {
            const hasStoredSession = Object.keys(localStorage).some(key =>
                key.includes('supabase') && key.includes('auth')
            );
            if (!hasStoredSession) {
                logger.log('[SyncQueue] No stored session found - user not authenticated, skipping.');
                return;
            }

            logger.warn('[SyncQueue] 🔄 Session missing - attempting auto-refresh...');
            const { data: refreshData, error: refreshError } = await supabase.auth.refreshSession();

            if (refreshError || !refreshData.session) {
                logger.error('[SyncQueue] 🔒 AUTH_REQUIRED: Session refresh failed - PausadaPorAuth');
                window.dispatchEvent(new CustomEvent('sync:auth_required', {
                    detail: {
                        reason: 'Session expired and auto-refresh failed',
                        originalError: refreshError?.message || 'No session available',
                        timestamp: new Date().toISOString()
                    }
                }));
                return; // PausadaPorAuth: sin incrementar retryCount ni mover a DLQ
            }

            session = refreshData.session;
            logger.log('[SyncQueue] ✅ Session auto-refreshed successfully');
        }

        if (!session?.access_token) {
            logger.error('[SyncQueue] 🔒 Invalid session - missing access_token (PausadaPorAuth)');
            window.dispatchEvent(new CustomEvent('sync:auth_required', {
                detail: { reason: 'Session lacks access token' }
            }));
            return;
        }

        const db = await getDB();

        // PHASE 1: Read all queue items in FIFO order
        const queueItems: QueueItem[] = [];
        const readTx = db.transaction(QUEUE_STORE, 'readonly');
        const readStore = readTx.objectStore(QUEUE_STORE);
        const readIndex = readStore.index('by-timestamp');
        let readCursor = await readIndex.openCursor();

        while (readCursor) {
            queueItems.push(readCursor.value);
            readCursor = await readCursor.continue();
        }
        await readTx.done;

        if (queueItems.length === 0) {
            return;
        }

        let syncedCount = 0;
        let maxScheduledRetryAttempt = 0;

        // PHASE 2: Process items belonging strictly to activeStoreId
        for (const item of queueItems) {
            if (item.isAudit) {
                const deleteTx = db.transaction(QUEUE_STORE, 'readwrite');
                await deleteTx.objectStore(QUEUE_STORE).delete(item.id);
                await deleteTx.done;
                continue;
            }

            const rawPayload = await resolveReadablePayload(db, item);
            if (!rawPayload) {
                continue; // Cuarentenado en corrupted_items sin bloquear la cola
            }

            const itemStoreId = rawPayload.store_id || rawPayload.storeId || null;
            if (itemStoreId !== activeStoreId) {
                continue; // POL-AUTH-01: Aislamiento estricto por store_id
            }

            // ===== PLAN_DECISION_2: cuarentena de tipos legacy distintos de CREATE_SALE =====
            if ((item.type as string) !== 'CREATE_SALE') {
                logger.warn(`[SyncQueue] 🚫 Unsupported offline transaction type ${(item.type as string)} (${item.id}) — moviendo a corrupted_items`);
                const quarantineTx = db.transaction([QUEUE_STORE, CORRUPTED_STORE], 'readwrite');
                await quarantineTx.objectStore(CORRUPTED_STORE).put({
                    ...item,
                    corruptedAt: Date.now(),
                    reason: 'Unsupported offline transaction type',
                    obsoleteFields: [],
                    missingRequired: []
                });
                await quarantineTx.objectStore(QUEUE_STORE).delete(item.id);
                await quarantineTx.done;
                continue; // No incrementar syncedCount
            }

            // ===== SCHEMA DRIFT DETECTION =====
            const tableName = getTableFromTransactionType(item.type);
            const sanitizedPayload = sanitizeCamelToSnake(rawPayload);
            const driftResult = detectSchemaDrift(sanitizedPayload, tableName);

            if (driftResult.drifted) {
                logger.error(`[SyncQueue] 🚨 SCHEMA_DRIFT detected for ${item.id}:`, {
                    obsoleteFields: driftResult.obsoleteFields,
                    missingRequired: driftResult.missingRequired
                });

                const corruptTx = db.transaction([QUEUE_STORE, CORRUPTED_STORE], 'readwrite');
                await corruptTx.objectStore(CORRUPTED_STORE).put({
                    ...item,
                    corruptedAt: Date.now(),
                    reason: 'Schema Drift',
                    obsoleteFields: driftResult.obsoleteFields,
                    missingRequired: driftResult.missingRequired
                });
                await corruptTx.objectStore(QUEUE_STORE).delete(item.id);
                await corruptTx.done;

                window.dispatchEvent(new CustomEvent('sync:schema_drift', {
                    detail: { itemId: item.id, type: item.type, ...driftResult }
                }));
                continue;
            }

            // Process the item
            try {
                const success = await processItem({ ...item, payload: sanitizedPayload });

                if (success) {
                    const deleteTx = db.transaction(QUEUE_STORE, 'readwrite');
                    await deleteTx.objectStore(QUEUE_STORE).delete(item.id);
                    await deleteTx.done;
                    syncedCount++;
                    logger.log(`[SyncQueue] ✅ Processed ${item.type} (${item.id})`);
                } else {
                    throw new Error('Processing failed');
                }
            } catch (error: unknown) {
                const errorKind = classifySyncError(error);
                logger.error(`[SyncQueue] ❌ Failed to process ${item.id} [${errorKind}]`, error);
                const errObj = error as { message?: string } | null | undefined;

                if (errorKind === 'auth') {
                    // PausadaPorAuth: no incrementar retryCount ni enviar a DLQ
                    clearScheduledRetry();
                    window.dispatchEvent(new CustomEvent('sync:auth_required', {
                        detail: {
                            reason: errObj?.message || 'AUTH_REQUIRED',
                            itemId: item.id,
                            timestamp: new Date().toISOString()
                        }
                    }));
                    break;
                }

                if (errorKind === 'business' || item.retryCount >= 3) {
                    // 4xx / negocio (ej. INSUFFICIENT_STOCK) o reintentos agotados -> DLQ inmediato sin detener cola
                    const dlqTx = db.transaction([QUEUE_STORE, DLQ_STORE], 'readwrite');
                    await dlqTx.objectStore(DLQ_STORE).put({
                        ...item,
                        error: errObj?.message || 'Unknown error',
                        failedAt: Date.now()
                    });
                    await dlqTx.objectStore(QUEUE_STORE).delete(item.id);
                    await dlqTx.done;
                    logger.log(`[SyncQueue] Moved ${item.id} to DLQ (${errorKind})`);
                } else {
                    // Transporte / 5xx -> incrementar retryCount y programar backoff (2s -> 6s -> 15s)
                    const nextRetry = item.retryCount + 1;
                    const updateTx = db.transaction(QUEUE_STORE, 'readwrite');
                    await updateTx.objectStore(QUEUE_STORE).put({ ...item, retryCount: nextRetry });
                    await updateTx.done;
                    maxScheduledRetryAttempt = Math.max(maxScheduledRetryAttempt, nextRetry);
                    logger.log(`[SyncQueue] Retry count for ${item.id}: ${nextRetry}`);
                }
            }
        }

        if (maxScheduledRetryAttempt > 0) {
            scheduleBackoffRetry(maxScheduledRetryAttempt);
        }

        if (syncedCount > 0) {
            await runPostSyncRefresh(syncedCount, activeStoreId);
        }
    })();

    try {
        await activeSyncPromise;
    } finally {
        activeSyncPromise = null;
    }
};

/**
 * Process individual item
 */
async function processItem(item: QueueItem): Promise<boolean> {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error('Supabase client not available');

    switch (item.type) {
        case 'CREATE_SALE': {
            // FRD-012-R / RN-R03: Use RPC V2 (Financial Core)
            // V2 does NOT accept prices - server calculates from DB
            const p_items_v2 = (item.payload.items as SyncSaleItem[]).map((i: SyncSaleItem) => ({
                product_id: i.productId || i.product_id,
                quantity: Number(i.quantity),
                unit_price: Number(i.unitPrice || i.unit_price || i.price || 0)
            }));

            // ARCH-005: RPC-Based Sync (Restored)
            // DIAGNOSTIC RESULT 2026-02-07: RPC is healthy, Table does not exist.
            // Reverting to RPC strategy to restore immediate functionality.

            // FIX 2026-02-07: Convert Decimal objects to numbers for JSON serialization
            // Decimal objects from IndexedDB cause "t.NN.unidad" serialization errors
            const rawAmountReceived = item.payload.amountReceived || item.payload.amount_received;
            const numericAmountReceived = rawAmountReceived
                ? (typeof rawAmountReceived === 'object' && rawAmountReceived.toNumber
                    ? rawAmountReceived.toNumber()
                    : Number(rawAmountReceived))
                : null;

            const rawLocalId = item.payload.localId || item.payload.local_id || item.payload.id || item.id;
            // PLAN_DECISION_2: llaves deterministas sin fallback crypto.randomUUID() (cero regeneración en reintentos)
            const cleanLocalId =
                sanitizeUuidValue(rawLocalId) ||
                (typeof rawLocalId === 'string' && rawLocalId.trim().length > 0 ? rawLocalId.trim() : null) ||
                sanitizeUuidValue(item.id);
            const rawIdempotency = item.payload.idempotencyKey || item.payload.idempotency_key || cleanLocalId;
            const idempotencyKey = sanitizeUuidValue(rawIdempotency) || sanitizeUuidValue(cleanLocalId) || sanitizeUuidValue(item.id);
            if (!idempotencyKey || !cleanLocalId) {
                throw Object.assign(
                    new Error('INVALID_OFFLINE_IDEMPOTENCY_KEY: Offline sale lacks deterministic UUID key'),
                    { code: 'INVALID_OFFLINE_IDEMPOTENCY_KEY' }
                );
            }
            const rawPaymentMethod = item.payload.paymentMethod || item.payload.payment_method;
            const normalizedOfflineMethod = ['cash', 'mixed', 'efectivo'].includes(rawPaymentMethod as string)
                ? 'efectivo'
                : (rawPaymentMethod || 'efectivo');

            const rpcPayload = {
                p_store_id: item.payload.storeId || item.payload.store_id,
                p_client_id: normalizedOfflineMethod === 'fiado' ? (item.payload.clientId || item.payload.client_id || null) : null,
                p_payment_method: normalizedOfflineMethod,
                p_amount_received: numericAmountReceived,
                p_items: p_items_v2,
                p_idempotency_key: idempotencyKey,
                p_local_id: cleanLocalId,
                p_is_offline_sync: true,
                p_origin_session_id: item.payload.originSessionId || item.payload.origin_session_id || item.payload.sessionId || item.payload.session_id || null,
                p_sold_by: item.payload.employeeId || item.payload.employee_id || item.payload.soldBy || item.payload.sold_by || null,
                p_beneficiary_employee_id: normalizedOfflineMethod === 'consumo_personal'
                    ? (item.payload.beneficiaryEmployeeId || item.payload.beneficiary_employee_id || null)
                    : null
            };

            const { data, error } = await supabase.rpc('rpc_procesar_venta_v3', rpcPayload);

            if (error) {
                if (error.code === 'PGRST202') {
                    throw Object.assign(new Error('RPC_NOT_FOUND: Server function missing'), { code: 'RPC_NOT_FOUND' });
                }
                throw Object.assign(new Error(error.message || 'RPC error'), {
                    code: error.code,
                    status: (error as unknown as { status?: number }).status
                });
            }

            if (data?.code === 'DUPLICATE_RESOLVED') {
                logger.log(`[SyncQueue] 🔁 Sale already synchronized (${item.id}): ${data.message || 'Duplicate resolved'}`);
                return true;
            }

            if (!data || !data.success) {
                throw Object.assign(new Error(data?.error || 'RPC processing failed without specific error'), {
                    code: data?.code
                });
            }

            // Success!
            const resData = data?.data ?? data;
            logger.log(`[SyncQueue] ✅ RPC processed sale ${item.id} -> SaleID: ${resData?.sale_id}`);
            return true;
        }

        default:
            // FRD-012: Only sales-related types are supported offline
            logger.error(`[SyncQueue] ❌ Unsupported transaction type: ${item.type}`);
            throw new Error(`Unsupported offline transaction: ${item.type}`);
    }
}

/**
 * Move to Dead Letter Queue
 */
async function addToDLQ(item: QueueItem, error: string): Promise<void> {
    const db = await getDB();
    await db.put(DLQ_STORE, {
        ...item,
        error,
        failedAt: Date.now(),
    });
    logger.log(`[SyncQueue] Moved ${item.id} to DLQ`);
}

/**
 * Get pending count
 */
export const getQueueSize = async (storeId?: string): Promise<number> => {
    if (typeof indexedDB === 'undefined') return 0;
    const activeStoreId = getActiveStoreId(storeId);
    if (!activeStoreId) return 0;
    const db = await getDB();
    const all = await db.getAll(QUEUE_STORE);
    return all.filter((item) => getItemStoreId(item) === activeStoreId).length;
};


/**
 * Get pending movements for a product
 */
export const getPendingMovements = async (productId?: string, storeId?: string): Promise<PendingMovement[]> => {
    if (typeof indexedDB === 'undefined') return [];
    const activeStoreId = getActiveStoreId(storeId);
    if (!activeStoreId) return [];

    const db = await getDB();
    const all = await db.getAll(QUEUE_STORE);

    const movements: PendingMovement[] = [];

    for (const item of all) {
        const payload = await resolveReadablePayload(db, item);
        if (!payload) continue;
        const itemStoreId = payload.store_id || payload.storeId || null;
        if (itemStoreId !== activeStoreId) continue;

        if (item.type === 'CREATE_SALE') {
            const saleItems = Array.isArray(payload.items) ? payload.items : [];
            saleItems.forEach((si: SyncSaleItem) => {
                const itemProdId = si.product_id || si.productId;
                if (!productId || itemProdId === productId) {
                    movements.push({
                        id: item.id + '_' + (itemProdId as string),
                        movement_type: 'venta',
                        quantity: si.quantity as number,
                        reason: 'Venta (Pendiente)',
                        created_at: new Date(item.timestamp).toISOString(),
                        employees: { name: 'Sistema (Offline)' }
                    });
                }
            });
        }
    }

    return movements.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
};

export const getPendingSales = async (storeId?: string): Promise<PendingSale[]> => {
    if (typeof indexedDB === 'undefined') return [];
    const activeStoreId = getActiveStoreId(storeId);
    if (!activeStoreId) return [];

    const db = await getDB();
    const all = await db.getAll(QUEUE_STORE);
    const sales: PendingSale[] = [];

    for (const item of all) {
        if (item.type !== 'CREATE_SALE') continue;
        const payload = await resolveReadablePayload(db, item);
        if (!payload) continue;
        const itemStoreId = payload.store_id || payload.storeId || null;
        if (itemStoreId !== activeStoreId) continue;

        sales.push({
            ...payload,
            timestamp: item.timestamp
        });
    }

    return sales.sort((a, b) => b.timestamp - a.timestamp);
};

export default {
    addToSyncQueue,
    processSyncQueue,
    getQueueSize,
    getPendingMovements,
    getPendingSales,

    // Conflict Resolution Exports
    getDLQItems: async (): Promise<QueueItem[]> => {
        const db = await getDB();
        return db.getAll(DLQ_STORE);
    },

    getDLQSize: async (): Promise<number> => {
        const db = await getDB();
        return db.count(DLQ_STORE);
    },

    retryDLQItem: async (id: string): Promise<void> => {
        const db = await getDB();
        const tx = db.transaction([DLQ_STORE, QUEUE_STORE], 'readwrite');
        const item = await tx.objectStore(DLQ_STORE).get(id);

        if (item) {
            // Reset retry count and timestamp to process immediately
            const retriedItem = {
                ...item,
                retryCount: 0,
                error: undefined,
                failedAt: undefined
            };
            await tx.objectStore(QUEUE_STORE).put(retriedItem);
            await tx.objectStore(DLQ_STORE).delete(id);
            logger.log(`[SyncQueue] Retrying item from DLQ: ${id}`);
        }
        await tx.done;
    },

    deleteDLQItem: async (id: string): Promise<void> => {
        const db = await getDB();
        await db.delete(DLQ_STORE, id);
        logger.log(`[SyncQueue] Deleted item from DLQ: ${id}`);
    }
};
