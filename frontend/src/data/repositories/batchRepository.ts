import { getSupabaseClient } from '../supabaseClient';
import type { InventoryBatch } from '../../types';

export const batchRepository = {
    async getByProduct(productId: string): Promise<{ batches: InventoryBatch[]; offlineError?: string }> {
        const supabase = getSupabaseClient();
        if (!supabase) {
            return {
                batches: [],
                offlineError: 'Sin conexión a internet. La consulta de lotes FIFO requiere conexión en línea.',
            };
        }

        const { data, error } = await supabase
            .from('inventory_batches')
            .select('*')
            .eq('product_id', productId)
            .order('created_at', { ascending: true });

        if (error) {
            throw error;
        }

        return {
            batches: (data || []) as InventoryBatch[],
        };
    },

    async updatePrice(
        batchId: string,
        costUnit: number,
        salePrice: number
    ): Promise<{ success: boolean; error?: string; offlineError?: string }> {
        const supabase = getSupabaseClient();
        if (!supabase) {
            return {
                success: false,
                offlineError: 'OFFLINE_NOT_ALLOWED: Actualizar precios de lotes requiere conexión en línea.',
            };
        }

        const { data, error } = await supabase.rpc('rpc_actualizar_precio_lote', {
            p_batch_id: batchId,
            p_cost_unit: costUnit,
            p_sale_price: salePrice,
        });

        if (error) {
            throw error;
        }

        const payload = data as { success?: boolean; error?: string } | null;
        if (payload && payload.success === false) {
            throw new Error(payload.error || 'Error al actualizar lote');
        }

        return { success: true };
    },
};

export default batchRepository;
