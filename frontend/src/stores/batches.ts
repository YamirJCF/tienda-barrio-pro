import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { getSupabaseClient } from '../data/supabaseClient';
import { logger } from '../utils/logger';
import type { InventoryBatch } from '../types';

// PLAN_DECISION_3: tipo consolidado en la capa base; re-export para importadores existentes
export type { InventoryBatch };

export const useBatchStore = defineStore('batches', () => {
    const batches = ref<InventoryBatch[]>([]);
    const isLoading = ref(false);
    const error = ref<string | null>(null);

    /**
     * Active batches (quantity_remaining > 0) ordered strictly by FIFO (created_at ASC)
     */
    const activeBatches = computed<InventoryBatch[]>(() =>
        batches.value
            .filter((b) => Number(b.quantity_remaining) > 0)
            .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    );

    /**
     * Fetch batches for a specific product, ordered by creation date (FIFO)
     */
    async function fetchBatchesByProduct(productId: string): Promise<InventoryBatch[]> {
        isLoading.value = true;
        error.value = null;
        batches.value = [];

        try {
            const supabase = getSupabaseClient();

            // PLAN_DECISION_4 (H6): el modo auditoría offline ya NO lee ni
            // escribe localStorage['audit-batches']. Sin cliente Supabase se
            // asigna un error de conexión explícito y visible (Regla 3).
            if (!supabase) {
                const offlineMsg = 'Sin conexión a internet. La consulta de lotes FIFO requiere conexión en línea.';
                logger.warn(`[BatchStore] ${offlineMsg}`);
                error.value = offlineMsg;
                return [];
            }

            // Online Mode
            const { data, error: err } = await supabase
                .from('inventory_batches')
                .select('*')
                .eq('product_id', productId)
                .order('created_at', { ascending: true });

            if (err) throw err;

            batches.value = data || [];
            return batches.value;
        } catch (err: any) {
            logger.error('Error fetching batches:', err);
            error.value = err.message || 'Error al cargar lotes';
            return [];
        } finally {
            isLoading.value = false;
        }
    }

    /**
     * Update cost and sale price of a specific batch
     */
    async function updateBatchPrice(batchId: string, costUnit: number, salePrice: number): Promise<{ success: boolean; error?: string }> {
        isLoading.value = true;
        error.value = null;

        try {
            const supabase = getSupabaseClient();

            // PLAN_DECISION_4 (H6): sin cliente Supabase la actualización de
            // precios se rechaza de forma explícita (fail-closed, sin mutación
            // local de localStorage['audit-batches']).
            if (!supabase) {
                const offlineMsg = 'OFFLINE_NOT_ALLOWED: Actualizar precios de lotes requiere conexión en línea.';
                logger.warn(`[BatchStore] ${offlineMsg}`);
                error.value = offlineMsg;
                return { success: false, error: offlineMsg };
            }

            // Online Mode
            const { data, error: err } = await supabase.rpc('rpc_actualizar_precio_lote', {
                p_batch_id: batchId,
                p_cost_unit: costUnit,
                p_sale_price: salePrice
            });

            if (err) throw err;
            if (data && !data.success) throw new Error(data.error || 'Error al actualizar lote');

            // Update local state
            batches.value = batches.value.map(b => 
                b.id === batchId ? { ...b, cost_unit: costUnit, sale_price: salePrice } : b
            );

            return { success: true };
        } catch (err: any) {
            logger.error('Error updating batch:', err);
            error.value = err.message || 'Error al actualizar lote';
            return { success: false, error: error.value };
        } finally {
            isLoading.value = false;
        }
    }

    return {
        batches,
        activeBatches,
        isLoading,
        error,
        fetchBatchesByProduct,
        updateBatchPrice
    };
});
