import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { batchRepository } from '../data/repositories/batchRepository';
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
            const result = await batchRepository.getByProduct(productId);
            if (result.offlineError) {
                logger.warn(`[BatchStore] ${result.offlineError}`);
                error.value = result.offlineError;
                return [];
            }

            batches.value = result.batches;
            return batches.value;
        } catch (err: unknown) {
            logger.error('Error fetching batches:', err);
            error.value = err instanceof Error ? err.message : 'Error al cargar lotes';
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
            const result = await batchRepository.updatePrice(batchId, costUnit, salePrice);
            if (result.offlineError) {
                logger.warn(`[BatchStore] ${result.offlineError}`);
                error.value = result.offlineError;
                return { success: false, error: result.offlineError };
            }

            // Update local state
            batches.value = batches.value.map(b =>
                b.id === batchId ? { ...b, cost_unit: costUnit, sale_price: salePrice } : b
            );

            return { success: true };
        } catch (err: unknown) {
            logger.error('Error updating batch:', err);
            error.value = err instanceof Error ? err.message : 'Error al actualizar lote';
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
