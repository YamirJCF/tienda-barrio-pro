import { defineStore } from 'pinia';
import { ref, computed, onUnmounted, getCurrentInstance } from 'vue';
import { Decimal } from 'decimal.js';
import { useNotificationsStore } from './notificationsStore';
import { useAuthStore } from './auth';
import type { Product } from '../types';
import {
  productRepository,
  productMapper,
  registerLocalProductLookup,
  type POSProductPageParams,
  type PaginatedPOSProductsResult,
} from '../data/repositories/productRepository';
import { registerSessionTeardown } from '../services/sessionLifecycle';
import { logger } from '../utils/logger';
import { getSupabaseClient, isSupabaseConfigured } from '../data/supabaseClient';
import { RealtimeChannel } from '@supabase/supabase-js';
import { systemCacheManager, CacheLevel } from '../services/systemCacheManager';

export const useInventoryStore = defineStore(
  'inventory',
  () => {
    const products = ref<Product[]>([]);
    const isLoading = ref(false);
    const error = ref<string | null>(null);
    const initialized = ref(false);
    // WO-006: Track loaded store to prevent data cross-contamination between sessions
    const loadedStoreId = ref<string | null>(null);
    let realtimeSubscription: RealtimeChannel | null = null;
    // PLAN_DECISION_4 (H1): suscripción a revalidaciones SWR en background
    let unsubscribeCache: (() => void) | null = null;
    let subscribedCacheKey: string | null = null;

    const totalProducts = computed(() => products.value.length);
    const lowStockProducts = computed(() => products.value.filter((p) => p.stock.lte(p.minStock) && p.notifiedLowStock));

    // Helper to ensure Decimal types after loading from raw JSON/Repo
    const ensureDecimals = (product: Partial<Product> & Record<string, any>): Product => {
      return {
        ...product as Product,
        price: new Decimal(product.price || 0),
        stock: new Decimal(product.stock || 0),
        cost: product.cost ? new Decimal(product.cost) : undefined,
      };
    };

    const productsByCategory = computed(() => {
      const grouped: Record<string, Product[]> = {};
      products.value.forEach((product) => {
        const category = product.category || 'Sin categoría';
        if (!grouped[category]) {
          grouped[category] = [];
        }
        grouped[category].push(product);
      });
      return grouped;
    });

    // 🛡️ SPEC-010: Redondeo híbrido a múltiplos de $50 (defensivo)
    const roundHybrid50 = (val: Decimal): Decimal => {
      const value = val.toNumber();
      const remainder = value % 50;
      return remainder <= 25
        ? new Decimal(Math.floor(value / 50) * 50)
        : new Decimal(Math.ceil(value / 50) * 50);
    };

    // Methods

    // T2.4: Realtime Subscriptions
    const setupRealtimeSubscription = (storeId?: string) => {
      if (!isSupabaseConfigured() || realtimeSubscription) return;

      const supabase = getSupabaseClient();
      if (!supabase) return;

      logger.log('[InventoryStore] Setting up realtime subscription');

      realtimeSubscription = supabase
        .channel('public:products')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'products' }, // Add filter if storeId available
          (payload) => {
            logger.log('[InventoryStore] Realtime update:', payload);
            handleRealtimeEvent(payload);
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            logger.log('[InventoryStore] Connected to realtime changes');
          }
        });
    };

    const handleRealtimeEvent = (payload: any) => {
      const { eventType, new: newRecord, old: oldRecord } = payload;

      // Map DB fields (current_stock, measurement_unit) to domain fields (stock, measurementUnit)
      const mapRecord = (record: any): Product => {
        try {
          return ensureDecimals(productMapper.toDomain(record));
        } catch (e) {
          // Fallback if mapper fails (e.g., missing fields in realtime payload)
          logger.warn('[InventoryStore] Realtime mapper fallback', e);
          return ensureDecimals(record);
        }
      };

      if (eventType === 'INSERT') {
        const exists = products.value.find(p => p.id === newRecord.id);
        if (!exists) {
          products.value.push(mapRecord(newRecord));
        }
      } else if (eventType === 'UPDATE') {
        const index = products.value.findIndex(p => p.id === newRecord.id);
        if (index !== -1) {
          const oldProduct = products.value[index];
          const updated = mapRecord(newRecord);
          products.value[index] = updated;

          // 📢 Stock bajo vía Realtime (notifications.md L63)
          const stockDecreased = updated.stock.lt(oldProduct.stock);
          const crossedThreshold = oldProduct.stock.gte(oldProduct.minStock);
          if (updated.stock.lt(updated.minStock) && !oldProduct.notifiedLowStock && (stockDecreased || crossedThreshold)) {
            const notificationsStore = useNotificationsStore();
            notificationsStore.addNotification({
              type: 'inventory',
              audience: 'all',
              icon: 'inventory_2',
              title: `Stock Bajo: ${updated.name}`,
              message: `Quedan ${updated.stock.toFixed(updated.measurementUnit === 'un' ? 0 : 2)} ${updated.measurementUnit}`,
              isRead: false,
              metadata: { productId: String(updated.id) },
            });
            updated.notifiedLowStock = true;
          }
          // Reset flag when stock recovers
          if (updated.stock.gte(updated.minStock) && oldProduct.notifiedLowStock) {
            updated.notifiedLowStock = false;
          }
        }
      } else if (eventType === 'DELETE') {
        const index = products.value.findIndex(p => p.id === oldRecord.id);
        if (index !== -1) {
          products.value.splice(index, 1);
        }
      }
    };

    const unsubscribeRealtime = () => {
      if (realtimeSubscription) {
        realtimeSubscription.unsubscribe();
        realtimeSubscription = null;
      }
    };

    /**
     * Initialize store by fetching from repository
     */
    const initialize = async (storeId?: string, forceReload: boolean = false) => {
      const authStore = useAuthStore();
      const effectiveStoreId = storeId || authStore.currentUser?.storeId;

      if (!effectiveStoreId) return;

      // If switching to a different store, reset products in memory immediately
      if (loadedStoreId.value && loadedStoreId.value !== effectiveStoreId) {
        products.value = [];
      }

      // PLAN_DECISION_4 (H1): suscribirse a las revalidaciones en background
      // del SystemCacheManager para la clave de catálogo de esta tienda.
      const cacheKey = `products:${effectiveStoreId}`;
      if (subscribedCacheKey !== cacheKey) {
        unsubscribeCache?.();
        unsubscribeCache = systemCacheManager.subscribe<Product[]>(cacheKey, (freshProducts) => {
          if (loadedStoreId.value === effectiveStoreId) {
            products.value = freshProducts.map(ensureDecimals);
          }
        });
        subscribedCacheKey = cacheKey;
      }

      isLoading.value = true;
      error.value = null;
      try {
        // Sin cortocircuito previo: fetchSWR gobierna el TTL.
        // Fresco (<5m) → responde en 0ms sin red; stale → responde y revalida en background.
        const { data: rawProducts, error: swrError } = await systemCacheManager.fetchSWR(
          cacheKey,
          () => productRepository.getAll(effectiveStoreId),
          { level: CacheLevel.LEVEL_2_CATALOG, forceFresh: forceReload }
        );

        if (rawProducts) {
          products.value = rawProducts.map(ensureDecimals);
        } else if (swrError) {
          // Regla 3: el error de revalidación se hace visible, no se silencia
          error.value = swrError instanceof Error ? swrError.message : String(swrError);
        }

        // Setup realtime if available
        if (isSupabaseConfigured()) {
          setupRealtimeSubscription(effectiveStoreId);
        }

        initialized.value = true;
        loadedStoreId.value = effectiveStoreId;
      } catch (e: any) {
        error.value = e.message || 'Error loading products';
        logger.error('[InventoryStore] Init failed', e);
      } finally {
        isLoading.value = false;
      }
    };

    const addProduct = async (productData: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>) => {
      const now = new Date().toISOString();
      const priceRounded = roundHybrid50(productData.price);

      const authStore = useAuthStore();
      const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;

      if (!storeId) {
        logger.error('[InventoryStore] Cannot create product: No store ID found in auth context');
        error.value = 'Error de sesión: No se identificó la tienda. Recargue la página.';
        return null;
      }

      // Save initial stock — product will be created with stock=0
      // then an 'entrada' movement registers the real stock via DB trigger
      const initialStock = new Decimal(productData.stock || 0);

      const newProductData = {
        ...productData,
        stock: new Decimal(0), // Start at 0, movement will set real stock
        price: priceRounded,
        createdAt: now,
        updatedAt: now,
        store_id: storeId, // For DB Compat
        storeId: storeId   // For Domain Compat
      };

      try {
        const created = await productRepository.create(newProductData);
        if (created) {
          // Mantener sincronizado el caché RAM de catálogo de esta tienda
          systemCacheManager.invalidate(`products:${storeId}`);
          const withDecimals = ensureDecimals(created);
          const exists = products.value.find(p => p.id === withDecimals.id);
          if (!exists) {
            products.value.push(withDecimals);
          }

          // Stock inicial: usar rpc_registrar_entrada (FIFO) en lugar de INSERT directo.
          // CRÍTICO: el error NO se silencia — si falla, el producto queda inconsistente.
          if (initialStock.gt(0)) {
            const initialCost = productData.cost
              ? new Decimal(productData.cost).toNumber()
              : ((productData as any).cost_price ?? 0);
            await productRepository.registerEntry(
              withDecimals.id,
              initialStock.toNumber(),
              initialCost,
              priceRounded.toNumber(),
              'Stock inicial al crear producto'
            );
            // Actualizar estado local tras movimiento confirmado en BD
            withDecimals.stock = initialStock;
            const idx = products.value.findIndex(p => p.id === withDecimals.id);
            if (idx !== -1) {
              products.value[idx] = withDecimals;
            }
            logger.log(`[InventoryStore] Stock inicial registrado vía RPC FIFO: ${initialStock} para ${withDecimals.name}`);
          }

          return withDecimals;
        }
      } catch (e: any) {
        const errorMsg = e.message || 'Error al agregar producto';
        error.value = errorMsg;
        logger.error('[InventoryStore] Add failed', e);
      }
      return null;
    };

    const updateProduct = async (
      id: string,
      updates: Partial<Omit<Product, 'id' | 'createdAt'>>,
      snapshot?: { expectedOldPrice: number; expectedName: string; expectedOldCost?: number }
    ) => {
      const index = products.value.findIndex((p) => p.id === id);
      if (index === -1) return null;

      const current = products.value[index];

      const priceDecimal = updates.price
        ? roundHybrid50(updates.price)
        : current.price;

      const expectedOldPrice = snapshot?.expectedOldPrice ?? current.price.toNumber();
      const expectedName = snapshot?.expectedName ?? current.name;
      const expectedOldCost = snapshot?.expectedOldCost ?? (current.cost ? current.cost.toNumber() : undefined);

      try {
        const normalizedBrand =
          updates.brand !== undefined
            ? (updates.brand ? updates.brand.trim() : '')
            : (current.brand ?? '');

        const result = await productRepository.updateCatalog({
          id,
          name: (updates.name ?? current.name).trim(),
          price: priceDecimal.toNumber(),
          expectedOldPrice,
          expectedName,
          cost: updates.cost ? updates.cost.toNumber() : (current.cost ? current.cost.toNumber() : undefined),
          minStock: updates.minStock !== undefined ? updates.minStock : current.minStock,
          plu: updates.plu !== undefined ? (updates.plu ? updates.plu.trim() : '') : current.plu,
          category: updates.category !== undefined ? (updates.category ? updates.category.trim() : '') : current.category,
          brand: normalizedBrand,
          expectedOldCost
        });

        if (result.success) {
          // Deuda D-7: current_stock permanece INTACTO. Se actualizan solo los campos comerciales.
          const merged = ensureDecimals({
            ...current,
            name: (updates.name ?? current.name).trim(),
            price: priceDecimal,
            cost: updates.cost ?? current.cost,
            minStock: updates.minStock !== undefined ? updates.minStock : current.minStock,
            plu: updates.plu !== undefined ? (updates.plu ? updates.plu.trim() : undefined) : current.plu,
            category: updates.category !== undefined ? (updates.category ? updates.category.trim() : undefined) : current.category,
            brand: normalizedBrand || undefined,
            updatedAt: new Date().toISOString()
          });
          products.value[index] = merged;

          // Invalidar caché en RAM para reflejar el cambio
          systemCacheManager.invalidate(`product:${id}`);
          if (loadedStoreId.value) {
            systemCacheManager.markStale(`products:${loadedStoreId.value}`);
          }

          return merged;
        } else {
          const errorMsg = result.error || 'Error al actualizar producto en catálogo';
          error.value = errorMsg;
          logger.warn('[InventoryStore] Update rejected by business rule:', result);

          // Purgar de memoria RAM para forzar recarga de la verdad
          systemCacheManager.invalidate(`product:${id}`);
          if (loadedStoreId.value) {
            systemCacheManager.invalidate(`products:${loadedStoreId.value}`);
          }

          const businessError: any = new Error(errorMsg);
          businessError.code = result.code;
          businessError.result = result;
          throw businessError;
        }
      } catch (e: any) {
        const errorMsg = e.message || 'Error al actualizar producto';
        error.value = errorMsg;
        if (e?.code === 'CONCURRENT_MUTATION_BLOCKED' || e?.code === 'MUTATION_COOLDOWN_ACTIVE') {
          systemCacheManager.invalidate(`product:${id}`);
          if (loadedStoreId.value) {
            systemCacheManager.invalidate(`products:${loadedStoreId.value}`);
          }
        }
        logger.error('[InventoryStore] Update failed', e);
        throw e;
      }
    };

    const deleteProduct = async (id: string) => {
      try {
        const success = await productRepository.delete(id);
        if (success) {
          // Mantener sincronizado el caché RAM de catálogo de esta tienda
          if (loadedStoreId.value) {
            systemCacheManager.invalidate(`products:${loadedStoreId.value}`);
          }
          const index = products.value.findIndex((p) => p.id === id);
          if (index !== -1) {
            products.value.splice(index, 1);
          }
          return true;
        }
        return false;
      } catch (e: any) {
        logger.error('[InventoryStore] Delete failed', e);
        // Throw the error so the UI can display the specific DB message
        throw e;
      }
    };

    const getProductById = (id: string) => {
      return products.value.find((p) => p.id === id);
    };

    const getProductByPLU = (plu: string) => {
      return products.value.find((p) => p.plu === plu);
    };

    const searchProducts = (query: string) => {
      const lowerQuery = query.toLowerCase();
      return products.value.filter((p) => {
        const nameMatch = p.name ? p.name.toLowerCase().includes(lowerQuery) : false;
        const brandMatch = p.brand ? p.brand.toLowerCase().includes(lowerQuery) : false;
        const catMatch = p.category ? p.category.toLowerCase().includes(lowerQuery) : false;
        const pluMatch = p.plu ? p.plu.includes(query) : false;

        return nameMatch || brandMatch || catMatch || pluMatch;
      });
    };

    const registerStockMovement = async (
      movement: {
        productId: string;
        type: 'entrada' | 'salida' | 'ajuste' | 'venta' | 'devolucion';
        quantity: number | Decimal;
        reason?: string;
        expirationDate?: string;
        unitCost?: number;
        supplierId?: string;
        invoiceRef?: string;
        referenceInvoiceId?: string;
        paymentType?: 'contado' | 'credito';
        salePrice?: number; // Added for WO-FIFO-003
      }
    ): Promise<{ success: boolean; product?: Product; error?: string }> => {
      const product = products.value.find((p) => p.id === movement.productId);
      if (!product) {
        return { success: false, error: 'Producto no encontrado' };
      }

      const qty = movement.quantity instanceof Decimal ? movement.quantity : new Decimal(movement.quantity);
      let newStock = product.stock;

      if (['entrada', 'devolucion'].includes(movement.type)) {
        newStock = newStock.plus(qty);
      } else if (movement.type === 'ajuste') {
        // CHK-507: Los ajustes soportan signo explícito (+/-)
        newStock = newStock.plus(qty);
      } else if (['salida', 'venta'].includes(movement.type)) {
        newStock = newStock.minus(qty.abs());
      }

      if (newStock.lt(0)) {
        return {
          success: false,
          error: `Stock insuficiente. Disponible: ${product.stock.toFixed(product.measurementUnit === 'un' ? 0 : 2)} ${product.measurementUnit}`,
        };
      }

      const oldStock = product.stock;
      product.stock = newStock;
      product.updatedAt = new Date().toISOString();

      try {
        let finalReason = movement.reason;
        if (movement.expirationDate) {
          finalReason = `${finalReason || ''} [Vence: ${movement.expirationDate}]`.trim();
        }

        const authStore = useAuthStore();
        let success = false;

        if (movement.type === 'entrada') {
          // Use the new FIFO Gatekeeper RPC for entries
          success = await productRepository.registerEntry(
            movement.productId,
            qty.toNumber(),
            movement.unitCost ?? 0,
            movement.salePrice ?? product.price.toNumber(),
            finalReason,
            movement.supplierId,
            movement.paymentType,
            movement.invoiceRef,
            movement.referenceInvoiceId
          );
        } else {
          // Legacy movement registration for other types
          success = await productRepository.registerMovement({
            productId: movement.productId,
            type: movement.type,
            quantity: qty.toNumber(),
            reason: finalReason,
            employeeId: authStore.currentUser?.id || undefined,
            supplierId: movement.supplierId,
            invoiceRef: movement.invoiceRef,
            paymentType: movement.paymentType
          });
        }

        if (!success) {
          product.stock = oldStock;
          return { success: false, error: 'Error al registrar movimiento en repositorio' };
        }

        if (movement.type === 'entrada' && movement.unitCost !== undefined && movement.unitCost > 0) {
          const incomingCost = new Decimal(movement.unitCost);

          if (oldStock.lte(0)) {
            product.cost = incomingCost.toDecimalPlaces(2);
            // SDD-028 D-7: rpc_registrar_entrada ya actualiza cost_price y price
            // de forma atómica en PostgreSQL. Prohibido UPDATE products genérico.
            logger.log(`[Inventory] FIFO: Zero stock detected. Server updates Active Cost to: ${product.cost}`);
          } else {
            logger.log(`[Inventory] FIFO: Stock exists (${oldStock}). New batch goes to queue. Cost remains: ${product.cost}`);
          }
        }
      } catch (e) {
        logger.error('[InventoryStore] Excepción al registrar movimiento:', e);
        product.stock = oldStock;
        return { success: false, error: e instanceof Error ? e.message : 'Excepción al registrar movimiento' };
      }

      const stockDecreased = product.stock.lt(oldStock);
      const crossedThreshold = oldStock.gte(product.minStock);
      if (product.stock.lt(product.minStock) && !product.notifiedLowStock && (stockDecreased || crossedThreshold)) {
        const notificationsStore = useNotificationsStore();
        notificationsStore.addNotification({
          type: 'inventory',
          audience: 'all',
          icon: 'inventory_2',
          title: `Stock Bajo: ${product.name}`,
          message: `Quedan ${product.stock.toFixed(product.measurementUnit === 'un' ? 0 : 2)} ${product.measurementUnit}`,
          isRead: false,
          metadata: {
            productId: String(product.id),
          },
        });
        product.notifiedLowStock = true;
      }

      if (product.stock.gte(product.minStock) && product.notifiedLowStock) {
        product.notifiedLowStock = false;
      }

      if (isSupabaseConfigured()) {
        try {
          const fresh = await productRepository.getById(product.id);
          if (fresh && fresh.stock) {
            product.stock = fresh.stock instanceof Decimal ? fresh.stock : new Decimal(fresh.stock);
          }
        } catch (syncErr) {
          logger.warn('[InventoryStore] Post-movement stock sync skipped:', syncErr);
        }
      }

      return { success: true, product };
    };

    if (getCurrentInstance()) {
      onUnmounted(() => {
        unsubscribeRealtime();
      });
    }

    const adjustStockLocal = (productId: string, delta: number | Decimal) => {
      const product = products.value.find((p) => p.id === productId);
      if (!product) return;

      const deltaDecimal = delta instanceof Decimal ? delta : new Decimal(delta);
      product.stock = product.stock.plus(deltaDecimal);
      product.updatedAt = new Date().toISOString();
    };

    const updateStock = (id: string, delta: number | Decimal): { success: boolean; product?: Product; error?: string } => {
      const product = products.value.find((p) => p.id === id);
      if (!product) {
        return { success: false, error: 'Producto no encontrado' };
      }
      const deltaDecimal = delta instanceof Decimal ? delta : new Decimal(delta);
      const newStock = product.stock.plus(deltaDecimal);
      if (newStock.lt(0)) {
        return { success: false, error: 'Stock insuficiente' };
      }
      product.stock = newStock;
      product.updatedAt = new Date().toISOString();
      return { success: true, product };
    };

    const fetchProducts = async (storeId?: string) => {
      initialized.value = false;
      await initialize(storeId, true);
    };

    const fetchProductsPage = async (
      params: POSProductPageParams
    ): Promise<PaginatedPOSProductsResult> => {
      const limit = params.limit ?? 7;
      const offset = params.offset ?? 0;
      const result = await productRepository.getPaginatedPOS({
        ...params,
        limit,
        offset,
      });

      // Sincronizar en memoria únicamente los productos recibidos para validar stock en carrito
      for (const item of result.data) {
        const normalized = ensureDecimals(item);
        const idx = products.value.findIndex((p) => p.id === normalized.id);
        if (idx !== -1) {
          products.value[idx] = normalized;
        } else {
          products.value.push(normalized);
        }
      }

      return result;
    };

    const registerLogisticExit = async (params: {
      productId: string;
      movementType: 'merma' | 'consumo_negocio' | 'ajuste_conteo' | 'devolucion_proveedor';
      quantity: number;
      reason: string;
      direction?: 'positive' | 'negative';
      supplierId?: string;
      batchId?: string | null;
    }) => {
      const product = products.value.find((p) => p.id === params.productId);
      const res = await productRepository.registerLogisticExit(params);

      // Sincronizar stock en memoria con la verdad autoritativa del servidor
      if (product && typeof res.newStock === 'number') {
        product.stock = new Decimal(res.newStock);
        product.updatedAt = res.createdAt || new Date().toISOString();
      }
      return res;
    };

    const registerBulkStockEntry = async (params: {
      items: Array<{
        productId: string;
        quantity: number;
        unitCost: number;
        salePrice: number;
        expirationDate?: string | null;
        reason?: string;
      }>;
      reason?: string;
      supplierId?: string | null;
      invoiceRef?: string | null;
    }) => {
      const authStore = useAuthStore();
      const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
      if (!storeId) {
        throw new Error('STORE_NOT_FOUND: No hay tienda activa para registrar la entrada.');
      }

      const result = await productRepository.registerBulkEntry({
        storeId,
        items: params.items,
        reason: params.reason,
        supplierId: params.supplierId ?? null,
        invoiceRef: params.invoiceRef ?? null,
      });

      // Revalidar catálogo autoritativo desde backend (stock, precio y costo FIFO)
      await fetchProducts(storeId);
      return result;
    };

    const applyPhysicalInventoryCount = async (params: {
      items: Array<{
        productId: string;
        countedQuantity: number;
        batchId?: string | null;
      }>;
      notes?: string | null;
    }) => {
      const authStore = useAuthStore();
      const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
      if (!storeId) {
        throw new Error('STORE_NOT_FOUND: No hay tienda activa para aplicar el inventariado.');
      }

      const result = await productRepository.applyPhysicalInventoryCount({
        storeId,
        items: params.items,
        notes: params.notes ?? null,
      });

      await fetchProducts(storeId);
      return result;
    };

    const registerCounterMovement = async (
      productId: string,
      originalMovementId: string,
      reason: string
    ) => {
      const product = products.value.find((p) => p.id === productId);
      const res = await productRepository.registerCounterMovement(originalMovementId, reason);
      if (product && typeof res.newStock === 'number') {
        product.stock = new Decimal(res.newStock);
        product.updatedAt = new Date().toISOString();
      }
      return res;
    };

    // PLAN_DECISION_3 (H1): limpieza de RAM y lookup local registrados vía sessionLifecycle
    // (antes ejecutados por destroyAllLocalData() en stores/auth)
    registerLocalProductLookup((id: string) => getProductById(id));
    registerSessionTeardown(() => {
      unsubscribeCache?.();
      unsubscribeCache = null;
      subscribedCacheKey = null;
      products.value = [];
      initialized.value = false;
      loadedStoreId.value = null;
    });

    return {
      products,
      isLoading,
      error,
      initialized,
      loadedStoreId,
      totalProducts,
      lowStockProducts,
      productsByCategory,
      initialize,
      fetchProducts,
      fetchProductsPage,
      addProduct,
      updateProduct,
      deleteProduct,
      getProductById,
      getProductByPLU,
      searchProducts,
      registerStockMovement,
      registerBulkStockEntry,
      applyPhysicalInventoryCount,
      registerLogisticExit,
      registerCounterMovement,
      adjustStockLocal,
      updateStock,
    };
  }
);
