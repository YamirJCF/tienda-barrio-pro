/**
 * Product Repository
 * WO-002 T2.2: Implementing repository pattern for Products
 * WO-FE-006: Implementing Mapper Layer for Schema v2 Compatibility
 * 
 * Uses SupabaseAdapter to provide data access for Products
 * Handles fallback to localStorage automatically via adapter
 * 
 * @module data/repositories/productRepository
 */

import { Product } from '../../types';
import type { InventoryBatch } from '../../types';
import { Database } from '../../types/database.types';
import { Decimal } from 'decimal.js';
import { createSupabaseRepository, EntityRepository, RepositoryMappers } from './supabaseAdapter';
import { getSupabaseClient, isSupabaseConfigured } from '../supabaseClient';
import { isNetworkTransportError } from './authRepository';
import { logger } from '../../utils/logger';
import { createIndexedDBDataSource } from '../sources/IndexedDBDataSource';
import type { LocalDataSource } from '../interfaces/DataSource';
import { systemCacheManager, CacheLevel } from '../../services/systemCacheManager';
import { getPendingMovements } from '../syncQueue';
import { getActivePinia, type Pinia } from 'pinia';

// IDB Cache Layer — replaces localStorage for product data
const productCache: LocalDataSource<Product> = createIndexedDBDataSource<Product>('products');

// =============================================
// PLAN_DECISION_3 (H3/H4): lookup local invertido (stores → data)
// stores/inventory.ts registra su getProductById en memoria; saleRepository
// lo consume sin importar stores/. Fallback: caché IndexedDB de esta capa.
// =============================================
const productLookupsByPinia = new WeakMap<Pinia, (productId: string) => Product | undefined>();

/** Registra el lookup en memoria de productos para el Pinia activo. */
export function registerLocalProductLookup(lookup: (productId: string) => Product | undefined): void {
    const pinia = getActivePinia();
    if (pinia) {
        productLookupsByPinia.set(pinia, lookup);
    }
}

/** Resuelve un producto offline: lookup en memoria del store activo o caché local IDB. */
export async function resolveOfflineProductForSale(productId: string): Promise<Product | null> {
    const pinia = getActivePinia();
    const lookup = pinia ? productLookupsByPinia.get(pinia) : undefined;
    const inMemory = lookup ? lookup(productId) : undefined;
    if (inMemory) return inMemory;
    return (await productCache.getById(productId)) ?? null;
}

// Constants
const TABLE_NAME = 'products';

// Type Alias for DB Row
type ProductDB = Database['public']['Tables']['products']['Row'];

/** Raw product row returned by buscar_producto_pos (paginación POS). */
interface RawPosProductRow {
    id: string;
    name: string;
    plu?: string | null;
    price?: number | string | null;
    current_stock?: number | string | null;
    min_stock?: number | string | null;
    brand?: string | null;
    category?: string | null;
    is_weighable?: boolean | null;
    measurement_unit?: string | null;
}

/** Raw JSON payload of buscar_producto_pos (Returns: Json). */
interface RawPosSearchResult {
    data?: RawPosProductRow[];
    count?: number;
    match_type?: string;
}

/** Raw JSON payload of simple mutation RPCs (Returns: Json). */
interface RawSimpleMutationResult {
    success?: boolean;
    error?: string;
}

/** Raw movement row of get_inventory_kardex. */
interface RawKardexRow {
    id: string;
    movement_type: string;
    quantity: number | string;
    reason?: string | null;
    created_at: string;
    actor_name?: string | null;
    actor_role?: string | null;
    unit_cost?: number | string | null;
    reference_sale_price?: number | string | null;
    reversed_movement_id?: string | null;
    is_reversed?: boolean | null;
    supplier_name?: string | null;
}

/** Raw actor row of get_inventory_kardex. */
interface RawKardexActor {
    actor_key: string;
    actor_name: string;
    actor_role: string;
}

/** Raw JSON payload of get_inventory_kardex (Returns: Json). */
interface RawKardexResult {
    data?: RawKardexRow[];
    actors?: RawKardexActor[];
}

/** Raw data payload of rpc_registrar_salida_logistica. */
interface RawLogisticExitData {
    movement_id: string;
    product_id: string;
    batch_id?: string | null;
    movement_type: LogisticExitType;
    quantity: number | string;
    new_stock: number | string;
    unit_cost?: number | string | null;
    actor_name: string;
    actor_role: string;
    created_at: string;
}

/** Raw JSON payload of rpc_registrar_salida_logistica (Returns: Json). */
interface RawLogisticExitResult {
    success?: boolean;
    error?: string;
    data?: RawLogisticExitData;
}

/** Raw data payload of rpc_registrar_entrada_masiva. */
interface RawBulkEntryData {
    items_processed?: number | string | null;
    processed_count?: number | string | null;
    total_units?: number | string | null;
    total_entry_cost?: number | string | null;
    created_batch_ids?: string[] | null;
    actor_name?: string | null;
    timestamp?: string | null;
}

/** Raw JSON payload of rpc_registrar_entrada_masiva (Returns: Json). */
interface RawBulkEntryResult {
    success?: boolean;
    error?: string;
    data?: RawBulkEntryData;
}

/** Raw JSON payload of rpc_obtener_lotes_activos_tienda (Returns: Json). */
interface RawStoreBatchesResult {
    success?: boolean;
    error?: string;
    has_open_cash_session?: boolean;
    batches?: InventoryBatch[];
}

/** Raw data payload of rpc_aplicar_inventariado_fisico. */
interface RawPhysicalCountData {
    verified_total?: number | string | null;
    unchanged_count?: number | string | null;
    adjusted_count?: number | string | null;
    shortages_count?: number | string | null;
    surpluses_count?: number | string | null;
    timestamp?: string | null;
}

/** Raw JSON payload of rpc_aplicar_inventariado_fisico (Returns: Json). */
interface RawPhysicalCountResult {
    success?: boolean;
    error?: string;
    data?: RawPhysicalCountData;
}

/** Raw data payload of rpc_registrar_contra_movimiento. */
interface RawCounterMovementData {
    counter_movement_id: string;
    new_stock: number | string;
    quantity: number | string;
}

/** Raw JSON payload of rpc_registrar_contra_movimiento (Returns: Json). */
interface RawCounterMovementResult {
    success?: boolean;
    error?: string;
    data?: RawCounterMovementData;
}

/** Raw JSON payload of rpc_actualizar_producto_catalogo (Returns: Json). */
interface RawUpdateCatalogResult {
    success: boolean;
    error?: string;
    code?: string;
    data?: unknown;
}

// Measurement Units: DB uses 'unidad', Frontend domain uses 'un'
// Translation happens in mapper (toDomain/toPersistence) — QA-FIX-001

/**
 * ProductMapper: Bidirectional transformer
 * CRITICAL: Does NOT allow empty/invalid storeId
 * 
 * Field Mapping:
 * 1. price (Decimal) <-> price (numeric)
 * 2. stock (Domain) <-> current_stock (DB)
 * 3. cost (Domain) <-> cost_price (DB)
 * 4. measurementUnit ('un') <-> measurement_unit ('unidad') [translated in mapper]
 */
export const productMapper: RepositoryMappers<ProductDB, Product> = {
    toDomain: (row: ProductDB): Product => {
        return {
            id: row.id,
            name: row.name,
            plu: row.plu || undefined, // CRITICAL: Map PLU for POS search functionality
            price: new Decimal(row.price),
            // Map current_stock (DB) to stock (Domain)
            stock: new Decimal(row.current_stock ?? 0),
            // QA-FIX-001: Translate DB 'unidad' -> Domain 'un'
            measurementUnit: (row.measurement_unit === 'unidad' ? 'un' : (row.measurement_unit || 'un')) as Product['measurementUnit'],
            // Handle Category: Now properly mapped to text column
            category: row.category || undefined,
            brand: row.brand || undefined,
            minStock: row.min_stock ?? 0,
            // Map cost_price (DB) to cost (Domain)
            cost: row.cost_price ? new Decimal(row.cost_price) : undefined,
            // Extra fields
            isWeighable: row.is_weighable ?? (row.measurement_unit !== 'unidad'),
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            storeId: row.store_id,
            // Map low_stock_alerted (DB) to notifiedLowStock (Domain)
            notifiedLowStock: row.low_stock_alerted || false,
            // Soft delete state
            isActive: row.is_active ?? true
        };
    },
    toPersistence: (entity: Product): ProductDB => {
        // ===== VALIDATION CHECKPOINT =====
        // This is the "aduana" - block dirty data before it reaches persistence

        if (!entity.storeId || entity.storeId.trim() === '') {
            // Assuming RLSViolationError and ValidationError are defined elsewhere
            const error = new Error('Cannot persist Product without valid storeId. This would fail RLS policies.');
            logger.error('[ProductRepo] RLSViolationError:', error.message);
            throw error;
        }

        // Validate UUID format (basic check)
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!uuidRegex.test(entity.storeId)) {
            const error = new Error(`Invalid UUID format for storeId: "${entity.storeId}"`);
            logger.error('[ProductRepo] ValidationError:', error.message);
            throw error;
        }

        return {
            id: entity.id,
            name: entity.name,
            price: entity.price.toNumber(),
            // Map stock (Domain) to current_stock (DB)
            current_stock: entity.stock.toNumber(),
            // QA-FIX-001: Translate Domain 'un' -> DB 'unidad'
            measurement_unit: entity.measurementUnit === 'un' ? 'unidad' : entity.measurementUnit,
            // Correct mapping for Schema V2 (Text category)
            category: entity.category || null,
            brand: entity.brand || null,
            min_stock: entity.minStock,
            // Map cost (Domain) to cost_price (DB)
            cost_price: entity.cost ? entity.cost.toNumber() : null,
            created_at: entity.createdAt || new Date().toISOString(),
            updated_at: new Date().toISOString(),
            // NO FALLBACK - storeId is validated above
            store_id: entity.storeId,
            // Fields with defaults or potential mappings
            plu: entity.plu || null,
            is_weighable: entity.isWeighable || false,
            // Map notifiedLowStock (Domain) to low_stock_alerted (DB)
            low_stock_alerted: entity.notifiedLowStock || false,
            // Supplier FK - preserve existing value
            supplier_id: entity.supplierId || null,
            // Soft delete state
            is_active: entity.isActive ?? true
        };
    }
};

/**
 * Interface extending base repository with product-specific methods
 */
export interface InventoryMovementHistory {
    id: string;
    type: string;
    quantity: number;
    reason?: string;
    date: string;
    user: string;
    actorName?: string | null;
    actorRole?: string | null;
    unitCost?: number | null;
    referenceSalePrice?: number | null;
    reversedMovementId?: string | null;
    isReversed?: boolean;
    supplierName?: string | null;
}

export interface KardexActorOption {
    actorKey: string;
    actorName: string;
    actorRole: string;
}

export type LogisticExitType = 'merma' | 'consumo_negocio' | 'ajuste_conteo' | 'devolucion_proveedor';

export interface LogisticExitParams {
    productId: string;
    movementType: LogisticExitType;
    quantity: number;
    reason: string;
    direction?: 'positive' | 'negative';
    supplierId?: string;
    batchId?: string | null;
}

export interface LogisticExitResult {
    movementId: string;
    productId: string;
    batchId?: string | null;
    movementType: LogisticExitType;
    quantity: number;
    newStock: number;
    unitCost: number | null;
    actorName: string;
    actorRole: string;
    createdAt: string;
}

export interface BulkStockEntryItem {
    productId: string;
    quantity: number;
    unitCost: number;
    salePrice: number;
    expirationDate?: string | null;
    reason?: string;
}

export interface BulkStockEntryParams {
    storeId: string;
    items: BulkStockEntryItem[];
    reason?: string;
    supplierId?: string | null;
    invoiceRef?: string | null;
}

export interface BulkStockEntryResult {
    itemsProcessed: number;
    totalUnits: number;
    totalEntryCost: number;
    createdBatchIds: string[];
    actorName?: string;
    timestamp?: string;
}

export interface StoreActiveBatchesStatus {
    hasOpenCashSession: boolean;
    batches: InventoryBatch[];
}

export interface PhysicalInventoryCountItem {
    productId: string;
    countedQuantity: number;
    batchId?: string | null;
}

export interface PhysicalInventoryCountResult {
    verifiedTotal: number;
    unchangedCount: number;
    adjustedCount: number;
    shortagesCount: number;
    surplusesCount: number;
    timestamp?: string;
}

/**
 * Interface extending base repository with product-specific methods
 */
export interface MovementHistoryFilters {
    startDate?: string;
    endDate?: string;
    movementType?: string;
    createdBy?: string;
    limit?: number;
}

export interface POSProductPageParams {
    storeId: string;
    limit?: number;
    offset?: number;
    search?: string;
    includeZeroStock?: boolean;
}

export interface PaginatedPOSProductsResult {
    data: Product[];
    count: number;
    matchType?: string;
}

function normalizePosPrefix(value: string): string {
    return value
        .toLowerCase()
        .replace(/á/g, 'a')
        .replace(/é/g, 'e')
        .replace(/í/g, 'i')
        .replace(/ó/g, 'o')
        .replace(/[úü]/g, 'u');
}

function mapRpcPosProduct(item: RawPosProductRow, storeId: string): Product {
    const unitRaw = item.measurement_unit;
    return {
        id: item.id,
        name: item.name,
        plu: item.plu || undefined,
        price: new Decimal(item.price ?? 0),
        cost: undefined,
        stock: new Decimal(item.current_stock ?? 0),
        minStock: Number(item.min_stock ?? 5),
        brand: item.brand || undefined,
        category: item.category || undefined,
        isWeighable: Boolean(item.is_weighable),
        measurementUnit: (unitRaw === 'unidad' ? 'un' : (unitRaw || 'un')) as Product['measurementUnit'],
        storeId,
        isActive: true,
    };
}

export interface ProductRepository extends EntityRepository<Product> {
    getAll(storeId?: string, includeInactive?: boolean): Promise<Product[]>;
    getPaginatedPOS(params: POSProductPageParams): Promise<PaginatedPOSProductsResult>;
    getByPlu(plu: string, storeId?: string): Promise<Product | null>;
    searchByName(query: string, storeId?: string): Promise<Product[]>;
    registerMovement(movement: {
        productId: string;
        type: 'entrada' | 'salida' | 'ajuste' | 'venta' | 'devolucion';
        quantity: number;
        reason?: string;
        storeId?: string;
        employeeId?: string;
        supplierId?: string;
        invoiceRef?: string;
        paymentType?: 'contado' | 'credito';
    }): Promise<boolean>;
    getMovementHistory(productId: string, optionsOrLimit?: number | MovementHistoryFilters): Promise<InventoryMovementHistory[]>;
    getKardexWithActors(productId: string, filters?: MovementHistoryFilters): Promise<{ movements: InventoryMovementHistory[]; actors: KardexActorOption[] }>;
    registerEntry(productId: string, quantity: number, purchasePrice: number, salePrice: number, reason?: string, supplierId?: string, paymentType?: string, invoiceRef?: string, referenceInvoiceId?: string): Promise<boolean>;
    registerLogisticExit(params: LogisticExitParams): Promise<LogisticExitResult>;
    registerCounterMovement(originalMovementId: string, reason: string): Promise<{ counterMovementId: string; newStock: number; quantity: number }>;
    updateBatchPrice(batchId: string, newSalePrice: number, costUnit?: number): Promise<boolean>;
    updateCatalog(params: {
        id: string;
        name: string;
        price: number;
        expectedOldPrice: number;
        expectedName: string;
        cost?: number;
        minStock?: number;
        plu?: string;
        category?: string;
        brand?: string;
        expectedOldCost?: number;
    }): Promise<{ success: boolean; data?: unknown; error?: string; code?: string }>;
    registerBulkEntry(params: BulkStockEntryParams): Promise<BulkStockEntryResult>;
    getStoreActiveBatchesStatus(storeId: string): Promise<StoreActiveBatchesStatus>;
    applyPhysicalInventoryCount(params: {
        storeId: string;
        items: PhysicalInventoryCountItem[];
        notes?: string | null;
    }): Promise<PhysicalInventoryCountResult>;
}

// Create base repository with Mappers
// Generics: <TDomain, TPersistence>
const baseRepository = createSupabaseRepository<Product, ProductDB>(
    TABLE_NAME,
    productMapper
);

/**
 * Extended Product Repository implementation
 */
export const productRepository: ProductRepository = {
    ...baseRepository,

    /**
     * Get all products — Network-First Strategy (SDD-028 / PLAN_DECISION_4)
     * 1. ONLINE: fetch from Supabase (authority); sync the IndexedDB cache;
     *    real PostgreSQL/RLS errors are re-thrown — only network transport
     *    errors degrade to the offline cache.
     * 2. OFFLINE: read from IndexedDB cache scoped to storeId.
     */
    async getAll(storeId?: string, includeInactive: boolean = false): Promise<Product[]> {
        let results: Product[] = [];
        let fetchedOnline = false;

        // 1. ONLINE: Always fetch fresh from Supabase (source of truth)
        if (navigator.onLine && isSupabaseConfigured()) {
            try {
                const fresh = await baseRepository.getAll(storeId);
                // Supabase is authority: sync cache with fresh data (even if empty).
                // Regla 2/3: un fallo de IDB se PROPAGA (el llamador lo hace
                // visible) — nunca se silencia con un catch solo-log.
                if (storeId) {
                    await productCache.replaceByStore(storeId, fresh);
                } else {
                    await productCache.saveBulk(fresh);
                }
                results = fresh;
                fetchedOnline = true;
            } catch (e) {
                // Only network transport errors may degrade to the offline
                // cache; real PostgreSQL/RLS errors must propagate (Regla 3).
                if (!isNetworkTransportError(e)) {
                    throw e;
                }
                logger.warn('[ProductRepo] Network transport error, falling back to IDB cache', e);
            }
        }

        // 2. OFFLINE or transport error: Read from cache scoped to storeId
        if (!fetchedOnline) {
            if (storeId) {
                results = await productCache.getByIndex('by_store', storeId);
            } else {
                results = await productCache.getAll();
            }
        }

        // 4. CRITICAL: Filter out soft-deleted products for UI consumption unless includeInactive is true
        if (includeInactive) {
            return results;
        }
        return results.filter(p => p.isActive !== false);
    },

    /**
     * Búsqueda paginada POS (7 en 7) delegada al RPC buscar_producto_pos con fallback offline IDB
     */
    async getPaginatedPOS(params: POSProductPageParams): Promise<PaginatedPOSProductsResult> {
        const limit = Math.max(1, params.limit ?? 7);
        const offset = Math.max(0, params.offset ?? 0);
        const cleanSearch = (params.search || '').trim();
        const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

        if (isSupabaseConfigured() && isOnline) {
            const supabase = getSupabaseClient();
            if (!supabase) {
                throw new Error('No hay conexión activa con el servidor.');
            }

            const { data, error } = await supabase.rpc('buscar_producto_pos', {
                p_store_id: params.storeId,
                p_term: cleanSearch,
                p_limit: limit,
                p_offset: offset,
                p_include_zero_stock: Boolean(params.includeZeroStock),
            });

            if (error) {
                logger.error('[ProductRepo] Error en buscar_producto_pos:', error);
                throw new Error(error.message || 'Error al cargar productos del POS');
            }

            const res = data as unknown as RawPosSearchResult;
            if (!res || !Array.isArray(res.data)) {
                throw new Error('Respuesta inválida del servidor al buscar productos.');
            }

            const mapped = res.data.map((item: RawPosProductRow) => mapRpcPosProduct(item, params.storeId));

            // Enrich the offline catalog with this server-confirmed page
            // (upsertBulk preserves the rest of the cached catalog).
            await productCache.upsertBulk(mapped);

            return {
                data: mapped,
                count: typeof res.count === 'number' ? res.count : mapped.length,
                matchType: res.match_type,
            };
        }

        // Fallback offline: caché local IDB aplicando las mismas reglas de filtrado
        let cached = await productCache.getByIndex('by_store', params.storeId);
        if (cached.length === 0) {
            const allCached = await productCache.getAll();
            cached = allCached.filter((p) => p.storeId === params.storeId);
        }

        const activeProducts = cached
            .filter((p) => p.isActive !== false)
            .map((p) => ({
                ...p,
                price: p.price instanceof Decimal ? p.price : new Decimal(p.price ?? 0),
                stock: p.stock instanceof Decimal ? p.stock : new Decimal(p.stock ?? 0),
            }));

        if (!cleanSearch) {
            const filtered = activeProducts
                .filter((p) => p.stock.gt(0))
                .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            return {
                data: filtered.slice(offset, offset + limit),
                count: filtered.length,
                matchType: 'catalog_page',
            };
        }

        if (/^[0-9]+$/.test(cleanSearch)) {
            const hasExact = activeProducts.some((p) => p.plu === cleanSearch);
            const filtered = activeProducts
                .filter((p) => p.plu === cleanSearch || (Boolean(p.plu?.startsWith(cleanSearch)) && p.stock.gt(0)))
                .sort((a, b) => {
                    const aExact = a.plu === cleanSearch ? 0 : 1;
                    const bExact = b.plu === cleanSearch ? 0 : 1;
                    if (aExact !== bExact) return aExact - bExact;
                    const pluCmp = (a.plu || '').localeCompare(b.plu || '');
                    if (pluCmp !== 0) return pluCmp;
                    return (a.name || '').localeCompare(b.name || '');
                });
            return {
                data: filtered.slice(offset, offset + limit),
                count: filtered.length,
                matchType: filtered.length === 0 ? 'not_found' : hasExact ? 'exact_plu' : 'prefix_plu',
            };
        }

        const normPrefix = normalizePosPrefix(cleanSearch);
        const filtered = activeProducts
            .filter((p) => (Boolean(params.includeZeroStock) || p.stock.gt(0)) && normalizePosPrefix(p.name || '').startsWith(normPrefix))
            .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

        return {
            data: filtered.slice(offset, offset + limit),
            count: filtered.length,
            matchType: 'prefix_name',
        };
    },

    /**
     * Soft Delete Product — Delegated to Supabase RPC
     * Adheres to strictly defined business rules for stock and payables.
     */
    async delete(id: string): Promise<boolean> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            throw new Error('OFFLINE_NOT_ALLOWED: Eliminar productos requiere conexión a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const { data, error } = await supabase.rpc('rpc_soft_delete_product', {
            p_product_id: id
        });

        if (error) {
            logger.error('[ProductRepo] Failed to soft delete product (RPC Error)', error);
            throw error;
        }

        const res = data as unknown as RawSimpleMutationResult;
        if (res && res.success === false) {
            logger.error('[ProductRepo] Failed to soft delete product (Business Error)', res.error);
            throw new Error(res.error || 'Error desconocido al eliminar el producto');
        }

        // Remove from local cache immediately
        await productCache.remove(id);

        return true;
    },

    /**
     * Create product — ONLINE ONLY (backend authority).
     * Stores ONLY the entity confirmed by PostgreSQL in the offline cache
     * and invalidates the RAM catalog cache for that store.
     */
    async create(data: Omit<Product, 'id'>): Promise<Product | null> {
        const created = await baseRepository.create(data);
        if (created) {
            await productCache.save(created);
            if (created.storeId) {
                systemCacheManager.invalidate(`products:${created.storeId}`);
            }
        }
        return created;
    },

    /**
     * Update product — ONLINE ONLY, with D-7 blindaje.
     * `current_stock` is NEVER updatable through this generic path:
     * stock changes must go through Kardex RPCs (SDD-028 D-7).
     */
    async update(id: string, data: Partial<Product>): Promise<Product | null> {
        if (Object.prototype.hasOwnProperty.call(data, 'stock')) {
            throw new Error('D7_VIOLATION: Use rpc_actualizar_producto_catalogo o RPCs de Kardex para modificar stock.');
        }
        const updated = await baseRepository.update(id, data);
        if (updated && updated.storeId) {
            systemCacheManager.invalidate(`products:${updated.storeId}`);
        }
        return updated;
    },

    /**
     * Get product by ID — Server-first (authority), IDB cache as offline fallback
     */
    async getById(id: string): Promise<Product | null> {
        if (navigator.onLine && isSupabaseConfigured()) {
            try {
                const fresh = await baseRepository.getById(id);
                if (fresh) {
                    await productCache.save(fresh);
                }
                return fresh;
            } catch (e) {
                // Only network transport errors may degrade to the offline cache;
                // real PostgreSQL/RLS errors must propagate (Regla 3).
                if (!isNetworkTransportError(e)) {
                    throw e;
                }
                logger.warn('[ProductRepo] Network transport error in getById, reading IDB cache', e);
            }
        }

        // Offline: read from IDB cache
        return productCache.getById(id);
    },

    /**
     * Get product by PLU — Uses IDB index for O(1) lookup
     */
    async getByPlu(plu: string, storeId?: string): Promise<Product | null> {
        // 1. Fast indexed lookup in IDB
        const results = await productCache.getByIndex('by_plu', plu);
        const activeResults = results.filter(p => p.isActive !== false);
        if (activeResults.length > 0) return activeResults[0];

        // 2. Fallback: full scan (legacy path)
        const all = await this.getAll(storeId); // getAll already filters isActive
        return all.find(p => p.plu === plu) || null;
    },

    /**
     * Search products by name (case insensitive)
     */
    async searchByName(query: string, storeId?: string): Promise<Product[]> {
        const all = await this.getAll(storeId);
        const lowerQuery = query.toLowerCase();
        return all.filter(p => p.name.toLowerCase().includes(lowerQuery));
    },

    /**
     * Get movement history (Kardex) under Nivel 5 LRU Cache Governance (SDD_028 / SDD_006)
     */
    async getMovementHistory(
        productId: string,
        optionsOrLimit?: number | MovementHistoryFilters
    ): Promise<InventoryMovementHistory[]> {
        const filters: MovementHistoryFilters =
            typeof optionsOrLimit === 'number'
                ? { limit: optionsOrLimit }
                : (optionsOrLimit || {});
        const limit = filters.limit || 50;

        const cacheKey = `kardex:${productId}:${JSON.stringify(filters)}`;
        const { data } = await systemCacheManager.fetchSWR<InventoryMovementHistory[]>(
            cacheKey,
            async () => {
                // Online first strategy for history
                const isOnline = isSupabaseConfigured() && navigator.onLine;
                let remoteHistory: InventoryMovementHistory[] = [];

                if (isOnline) {
                    const supabase = getSupabaseClient();
                    if (supabase) {
                        const { data: rpcRes, error } = await supabase.rpc('get_inventory_kardex', {
                            p_product_id: productId,
                            p_movement_type: filters.movementType && filters.movementType !== 'all' ? filters.movementType : undefined,
                            p_actor_filter: filters.createdBy && filters.createdBy !== 'all' ? filters.createdBy : undefined,
                            p_start_date: filters.startDate || undefined,
                            p_end_date: filters.endDate || undefined,
                            p_limit: limit,
                            p_offset: 0
                        });

                        if (!error && rpcRes) {
                            const payload = rpcRes as unknown as RawKardexResult;
                            const rows = Array.isArray(payload.data) ? payload.data : [];
                            remoteHistory = rows.map((m: RawKardexRow): InventoryMovementHistory => ({
                                id: m.id,
                                type: m.movement_type,
                                quantity: Number(m.quantity),
                                reason: m.reason ?? undefined,
                                date: m.created_at,
                                user: m.actor_name || 'Administrador',
                                actorName: m.actor_name || 'Administrador',
                                actorRole: m.actor_role || 'employee',
                                unitCost: m.unit_cost !== null && m.unit_cost !== undefined ? Number(m.unit_cost) : null,
                                referenceSalePrice: m.reference_sale_price !== null && m.reference_sale_price !== undefined ? Number(m.reference_sale_price) : null,
                                reversedMovementId: m.reversed_movement_id || null,
                                isReversed: Boolean(m.is_reversed),
                                supplierName: m.supplier_name || null
                            }));
                        } else if (error) {
                            logger.error('[ProductRepo] Failed to fetch kardex RPC', error);
                            throw error;
                        }
                    }
                }

                // Fetch Local Pending Movements (Offline / Audit Mode)
                try {
                    const pending = await getPendingMovements(productId);

                    // Transform pending to match InventoryMovementHistory if not already
                    const formattedPending = pending
                        .filter(p => {
                            if (filters.movementType && filters.movementType !== 'all') {
                                return p.movement_type === filters.movementType;
                            }
                            return true;
                        })
                        .map(p => ({
                            id: p.id,
                            type: p.movement_type,
                            quantity: p.quantity,
                            reason: p.reason,
                            date: p.created_at,
                            user: p.employees?.name || 'Pendiente'
                        }));

                    // Merge: Pending first (newest), then Remote
                    return [...formattedPending, ...remoteHistory];

                } catch (e) {
                    logger.warn('[ProductRepo] Failed to load local history', e);
                    return remoteHistory;
                }
            },
            {
                level: CacheLevel.LEVEL_5_QUERIES,
                namespace: `kardex:${productId}`
            }
        );

        return data || [];
    },

    async getKardexWithActors(
        productId: string,
        filters: MovementHistoryFilters = {}
    ): Promise<{ movements: InventoryMovementHistory[]; actors: KardexActorOption[] }> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            const movements = await this.getMovementHistory(productId, filters);
            return { movements, actors: [] };
        }
        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const { data: rpcRes, error } = await supabase.rpc('get_inventory_kardex', {
            p_product_id: productId,
            p_movement_type: filters.movementType && filters.movementType !== 'all' ? filters.movementType : undefined,
            p_actor_filter: filters.createdBy && filters.createdBy !== 'all' ? filters.createdBy : undefined,
            p_start_date: filters.startDate || undefined,
            p_end_date: filters.endDate || undefined,
            p_limit: filters.limit || 50,
            p_offset: 0
        });

        if (error) {
            logger.error('[ProductRepo] Error in getKardexWithActors:', error);
            throw error;
        }

        const payload = (rpcRes as unknown as RawKardexResult) || ({} as RawKardexResult);
        const movements: InventoryMovementHistory[] = (Array.isArray(payload.data) ? payload.data : []).map((m: RawKardexRow) => ({
            id: m.id,
            type: m.movement_type,
            quantity: Number(m.quantity),
            reason: m.reason ?? undefined,
            date: m.created_at,
            user: m.actor_name || 'Administrador',
            actorName: m.actor_name || 'Administrador',
            actorRole: m.actor_role || 'employee',
            unitCost: m.unit_cost !== null && m.unit_cost !== undefined ? Number(m.unit_cost) : null,
            referenceSalePrice: m.reference_sale_price !== null && m.reference_sale_price !== undefined ? Number(m.reference_sale_price) : null,
            reversedMovementId: m.reversed_movement_id || null,
            isReversed: Boolean(m.is_reversed),
            supplierName: m.supplier_name || null
        }));

        const actors: KardexActorOption[] = (Array.isArray(payload.actors) ? payload.actors : []).map((a: RawKardexActor) => ({
            actorKey: a.actor_key,
            actorName: a.actor_name,
            actorRole: a.actor_role
        }));

        return { movements, actors };
    },

    /**
     * Register an inventory movement (Entrada, Salida, Ajuste)
     */
    async registerMovement(
        movement: {
            productId: string;
            type: 'entrada' | 'salida' | 'ajuste' | 'venta' | 'devolucion' | 'merma' | 'CORRECCION_SISTEMA';
            quantity: number;
            reason?: string;
            storeId?: string;
            employeeId?: string;
            supplierId?: string;
            invoiceRef?: string;
            paymentType?: 'contado' | 'credito';
        }
    ): Promise<boolean> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;

        // FRD-012 Línea 24: "Operaciones offline: Solo ventas POS"
        // Movimientos de inventario REQUIEREN conexión activa.
        if (!isOnline) {
            logger.error('[ProductRepo] ❌ OFFLINE_NOT_ALLOWED: Inventory movements require active connection (FRD-012)');
            throw new Error('OFFLINE_NOT_ALLOWED: Los movimientos de inventario requieren conexión a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) {
            throw new Error('Supabase client not available');
        }

        const { data, error } = await supabase.rpc('rpc_registrar_movimiento_inventario', {
            p_product_id: movement.productId,
            p_movement_type: movement.type,
            p_quantity: movement.quantity,
            p_reason: movement.reason || null,
            p_supplier_id: movement.supplierId || null,
            p_payment_type: movement.paymentType || null,
            p_invoice_reference: movement.invoiceRef || null
        });

        if (error) {
            logger.error('[ProductRepo] Failed to register movement (RPC Error)', error);
            throw error;
        }

        if (data && data.success === false) {
            logger.error('[ProductRepo] Failed to register movement (Business Error)', data.error);
            throw new Error(data.error || 'Error desconocido al registrar el movimiento');
        }

        return true;
    },

    /**
     * Register a product entry with explicit purchase and sale prices (FIFO logic)
     */
    async registerEntry(
        productId: string,
        quantity: number,
        purchasePrice: number,
        salePrice: number,
        reason?: string,
        supplierId?: string,
        paymentType?: string,
        invoiceRef?: string,
        referenceInvoiceId?: string
    ): Promise<boolean> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            throw new Error('OFFLINE_NOT_ALLOWED: Los movimientos de inventario requieren conexión a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const { data, error } = await supabase.rpc('rpc_registrar_entrada', {
            p_product_id: productId,
            p_quantity: quantity,
            p_purchase_price: purchasePrice,
            p_sale_price: salePrice,
            p_reason: reason || 'Entrada de mercancía',
            p_supplier_id: supplierId || null,
            p_payment_type: paymentType || null,
            p_invoice_reference: invoiceRef || null,
            p_reference_invoice_id: referenceInvoiceId || null
        });

        if (error) {
            logger.error('[ProductRepo] Failed to register entry', error);
            throw error;
        }

        const res = data as unknown as RawSimpleMutationResult;
        if (res && !res.success) {
            throw new Error(res.error || 'Error registrando entrada');
        }

        return true;
    },

    /**
     * CHK-503: Register a $0 logistic exit / count adjustment via rpc_registrar_salida_logistica
     */
    async registerLogisticExit(params: LogisticExitParams): Promise<LogisticExitResult> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            throw new Error('OFFLINE_NOT_ALLOWED: Las salidas de inventario requieren conexión a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const { data, error } = await supabase.rpc('rpc_registrar_salida_logistica', {
            p_product_id: params.productId,
            p_movement_type: params.movementType,
            p_quantity: params.quantity,
            p_reason: params.reason,
            p_direction: params.direction || 'negative',
            p_supplier_id: params.supplierId || null,
            p_batch_id: params.batchId ?? null
        });

        if (error) {
            logger.error('[ProductRepo] Failed to register logistic exit', error);
            throw error;
        }

        const res = data as unknown as RawLogisticExitResult;
        if (!res || res.success === false || !res.data) {
            throw new Error(res?.error || 'Error al registrar salida logística');
        }

        systemCacheManager.invalidateNamespace(`kardex:${params.productId}`);

        const d = res.data;
        return {
            movementId: d.movement_id,
            productId: d.product_id,
            batchId: d.batch_id ?? null,
            movementType: d.movement_type,
            quantity: Number(d.quantity),
            newStock: Number(d.new_stock),
            unitCost: d.unit_cost !== null && d.unit_cost !== undefined ? Number(d.unit_cost) : null,
            actorName: d.actor_name,
            actorRole: d.actor_role,
            createdAt: d.created_at
        };
    },

    /**
     * WO-OLA2-C3-001 (UX-ADR-003): Atomic all-or-nothing bulk stock entry via rpc_registrar_entrada_masiva.
     * Server persists expiration_date and computes authoritative total_entry_cost.
     */
    async registerBulkEntry(params: BulkStockEntryParams): Promise<BulkStockEntryResult> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            throw new Error('OFFLINE_NOT_ALLOWED: La entrada masiva de inventario requiere conexión a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const rpcItems = params.items.map((item) => ({
            product_id: item.productId,
            quantity: item.quantity,
            unit_cost: item.unitCost,
            sale_price: item.salePrice,
            expiration_date: item.expirationDate || null,
            ...(item.reason ? { reason: item.reason } : {})
        }));

        const { data, error } = await supabase.rpc('rpc_registrar_entrada_masiva', {
            p_store_id: params.storeId,
            p_items: rpcItems,
            p_reason: params.reason || 'Compra masiva',
            p_supplier_id: params.supplierId || null,
            p_invoice_ref: params.invoiceRef || null
        });

        if (error) {
            logger.error('[ProductRepo] Failed to register bulk entry', error);
            throw error;
        }

        const res = data as unknown as RawBulkEntryResult;
        if (!res || res.success === false || !res.data) {
            throw new Error(res?.error || 'Error al registrar entrada masiva');
        }

        for (const item of params.items) {
            systemCacheManager.invalidateNamespace(`kardex:${item.productId}`);
        }

        const d = res.data;
        return {
            itemsProcessed: Number(d.items_processed ?? d.processed_count ?? 0),
            totalUnits: Number(d.total_units ?? 0),
            totalEntryCost: Number(d.total_entry_cost ?? 0),
            createdBatchIds: Array.isArray(d.created_batch_ids) ? d.created_batch_ids : [],
            actorName: d.actor_name ?? undefined,
            timestamp: d.timestamp ?? undefined
        };
    },

    /**
     * WO-OLA2-C3-002 (UX-ADR-004): Single-query active FIFO batches + open cash session check
     */
    async getStoreActiveBatchesStatus(storeId: string): Promise<StoreActiveBatchesStatus> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            throw new Error('OFFLINE_NOT_ALLOWED: El inventariado físico requiere conexión a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const { data, error } = await supabase.rpc('rpc_obtener_lotes_activos_tienda', {
            p_store_id: storeId
        });

        if (error) {
            logger.error('[ProductRepo] Failed to fetch store active batches status', error);
            throw error;
        }

        const res = data as unknown as RawStoreBatchesResult;
        if (!res || res.success === false) {
            throw new Error(res?.error || 'Error verificando lotes activos y estado de caja');
        }

        return {
            hasOpenCashSession: Boolean(res.has_open_cash_session),
            batches: Array.isArray(res.batches)
                ? res.batches.map((b: InventoryBatch) => ({
                    ...b,
                    quantity_initial: Number(b.quantity_initial ?? 0),
                    quantity_remaining: Number(b.quantity_remaining ?? 0),
                    cost_unit: Number(b.cost_unit ?? 0),
                    sale_price: Number(b.sale_price ?? 0),
                }))
                : []
        };
    },

    /**
     * WO-OLA2-C3-002 (UX-ADR-004): Atomic physical inventory count via rpc_aplicar_inventariado_fisico
     */
    async applyPhysicalInventoryCount(params: {
        storeId: string;
        items: PhysicalInventoryCountItem[];
        notes?: string | null;
    }): Promise<PhysicalInventoryCountResult> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            throw new Error('OFFLINE_NOT_ALLOWED: El inventariado físico requiere conexión a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const rpcItems = params.items.map((item) => ({
            product_id: item.productId,
            counted_quantity: item.countedQuantity,
            batch_id: item.batchId ?? null
        }));

        const { data, error } = await supabase.rpc('rpc_aplicar_inventariado_fisico', {
            p_store_id: params.storeId,
            p_items: rpcItems,
            p_notes: params.notes || null
        });

        if (error) {
            logger.error('[ProductRepo] Failed to apply physical inventory count', error);
            throw error;
        }

        const res = data as unknown as RawPhysicalCountResult;
        if (!res || res.success === false || !res.data) {
            throw new Error(res?.error || 'Error aplicando el inventariado físico');
        }

        for (const item of params.items) {
            systemCacheManager.invalidateNamespace(`kardex:${item.productId}`);
        }

        const d = res.data;
        return {
            verifiedTotal: Number(d.verified_total ?? 0),
            unchangedCount: Number(d.unchanged_count ?? 0),
            adjustedCount: Number(d.adjusted_count ?? 0),
            shortagesCount: Number(d.shortages_count ?? 0),
            surplusesCount: Number(d.surpluses_count ?? 0),
            timestamp: d.timestamp ?? undefined
        };
    },

    /**
     * CHK-503 / CHK-510: Register compensating counter-movement in Kardex
     */
    async registerCounterMovement(
        originalMovementId: string,
        reason: string
    ): Promise<{ counterMovementId: string; newStock: number; quantity: number }> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            throw new Error('OFFLINE_NOT_ALLOWED: Los contra-movimientos requieren conexión a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const { data, error } = await supabase.rpc('rpc_registrar_contra_movimiento', {
            p_original_movement_id: originalMovementId,
            p_reason: reason
        });

        if (error) {
            logger.error('[ProductRepo] Failed to register counter movement', error);
            throw error;
        }

        const res = data as unknown as RawCounterMovementResult;
        if (!res || res.success === false || !res.data) {
            throw new Error(res?.error || 'Error registrando contra-movimiento');
        }

        return {
            counterMovementId: res.data.counter_movement_id,
            newStock: Number(res.data.new_stock),
            quantity: Number(res.data.quantity)
        };
    },

    /**
     * Update the cost & sale price of a specific active batch (3-arg canonical RPC)
     */
    async updateBatchPrice(batchId: string, newSalePrice: number, costUnit?: number): Promise<boolean> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) throw new Error('OFFLINE_NOT_ALLOWED: Actualizar precios requiere conexión a internet.');

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        let resolvedCost = costUnit;
        if (resolvedCost === undefined) {
            const { data: batchRow } = await supabase
                .from('inventory_batches')
                .select('cost_unit')
                .eq('id', batchId)
                .single();
            resolvedCost = Number(batchRow?.cost_unit ?? 0);
        }

        const { data, error } = await supabase.rpc('rpc_actualizar_precio_lote', {
            p_batch_id: batchId,
            p_cost_unit: resolvedCost,
            p_sale_price: newSalePrice
        });

        if (error) {
            logger.error('[ProductRepo] Failed to update batch price', error);
            throw error;
        }

        const res = data as unknown as RawSimpleMutationResult;
        if (res && !res.success) {
            throw new Error(res.error || 'Error actualizando precio del lote');
        }

        return true;
    },

    /**
     * Actualizar Catálogo con Escudos 1 y 2 (SDD-028 v2.0.0 / SDD-006)
     * Desacopla el vector comercial del vector logístico (current_stock permanece intacto)
     */
    async updateCatalog(params: {
        id: string;
        name: string;
        price: number;
        expectedOldPrice: number;
        expectedName: string;
        cost?: number;
        minStock?: number;
        plu?: string;
        category?: string;
        brand?: string;
        expectedOldCost?: number;
    }): Promise<{ success: boolean; data?: unknown; error?: string; code?: string }> {
        const isOnline = isSupabaseConfigured() && navigator.onLine;
        if (!isOnline) {
            throw new Error('OFFLINE_NOT_ALLOWED: La edición de catálogo requiere conexión activa a internet.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client not available');

        const { data, error } = await supabase.rpc('rpc_actualizar_producto_catalogo', {
            p_product_id: params.id,
            p_name: params.name,
            p_price: params.price,
            p_expected_old_price: params.expectedOldPrice,
            p_expected_name: params.expectedName,
            p_cost: params.cost !== undefined ? params.cost : null,
            p_min_stock: params.minStock !== undefined ? params.minStock : 0,
            p_plu: params.plu || null,
            p_category: params.category || null,
            p_expected_old_cost: params.expectedOldCost !== undefined ? params.expectedOldCost : null,
            p_brand: params.brand !== undefined ? (params.brand.trim() || null) : null
        });

        if (error) {
            logger.error('[ProductRepo] RPC Error in updateCatalog', error);
            const rawMessage = error.message || 'Error al actualizar producto en catálogo';
            const prefixMatch = rawMessage.match(/^([A-Z0-9_]+):/);
            if (prefixMatch) {
                const businessError = new Error(rawMessage) as Error & { code?: string; sqlState?: string };
                businessError.code = prefixMatch[1];
                businessError.sqlState = error.code;
                throw businessError;
            }
            throw error;
        }

        const res = data as unknown as RawUpdateCatalogResult;
        if (res && res.success) {
            // Actualizar caché IDB local de forma asíncrona preservando stock
            try {
                const existing = await productCache.getById(params.id);
                if (existing) {
                    await productCache.save({
                        ...existing,
                        name: params.name,
                        price: new Decimal(params.price),
                        cost: params.cost !== undefined ? new Decimal(params.cost) : existing.cost,
                        minStock: params.minStock !== undefined ? params.minStock : existing.minStock,
                        plu: params.plu !== undefined ? (params.plu.trim() || undefined) : existing.plu,
                        category: params.category !== undefined ? (params.category.trim() || undefined) : existing.category,
                        brand: params.brand !== undefined ? (params.brand.trim() || undefined) : existing.brand,
                        updatedAt: new Date().toISOString()
                    });
                }
            } catch (cacheErr) {
                logger.warn('[ProductRepo] Failed to update local IDB cache after catalog update', cacheErr);
            }
        }

        return res;
    }
};

export default productRepository;
