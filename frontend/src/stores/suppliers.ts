import { defineStore } from 'pinia';
import { ref } from 'vue';
import { supabase } from '@/lib/supabase';
import {
    suppliersRepository,
    type Supplier,
    type SupplierInsert,
    type SupplierUpdatePayload,
} from '@/data/repositories/suppliersRepository';
import { logger } from '@/utils/logger';
import { useAuthStore } from './auth';
import { registerSessionTeardown } from '@/services/sessionLifecycle';

export type { Supplier };

function mapSuppliersError(err: any, fallback: string): string {
    const code = String(err?.code || '');
    const raw = String(err?.message || err || '');

    if (code === '23503' || /foreign key|violates foreign key constraint/i.test(raw)) {
        return 'No se puede eliminar este proveedor porque tiene facturas, productos o entradas asociadas en el historial.';
    }
    if (code === '23505' || /duplicate key|unique constraint/i.test(raw)) {
        return 'Ya existe un proveedor con ese nombre en la tienda.';
    }
    if (code === '42501' || raw.includes('ADMIN_ONLY_ACTION') || raw.includes('UNAUTHORIZED') || raw.includes('42501')) {
        return 'Acción restringida exclusivamente al Administrador de la tienda.';
    }
    return raw || fallback;
}

export const useSuppliersStore = defineStore(
    'suppliers',
    () => {
        const suppliers = ref<Supplier[]>([]);
        const isLoading = ref(false);
        const error = ref<string | null>(null);

        /**
         * Fetch suppliers with server-computed pending debt and open invoices count (Admin only RPC)
         */
        const fetchSuppliersWithPayables = async (storeId: string) => {
            if (!storeId) return;

            isLoading.value = true;
            error.value = null;

            try {
                suppliers.value = await suppliersRepository.getWithPayables(storeId);
            } catch (e: unknown) {
                logger.error('[SuppliersStore] Fetch with payables failed', e);
                error.value = mapSuppliersError(e, 'Error al cargar proveedores');
            } finally {
                isLoading.value = false;
            }
        };

        /**
         * Fetch all suppliers for a store (delegates to Admin RPC when Admin; read-only select for inventory staff)
         */
        const fetchSuppliers = async (storeId: string) => {
            if (!storeId) return;

            const authStore = useAuthStore();
            if (authStore.isAdmin) {
                await fetchSuppliersWithPayables(storeId);
                return;
            }

            isLoading.value = true;
            error.value = null;

            try {
                suppliers.value = await suppliersRepository.listByStore(storeId);
            } catch (e: unknown) {
                logger.error('[SuppliersStore] Fetch failed', e);
                error.value = mapSuppliersError(e, 'Error al cargar proveedores');
            } finally {
                isLoading.value = false;
            }
        };

        /**
         * Create a new supplier
         */
        const createSupplier = async (supplier: SupplierInsert): Promise<{ success: boolean; data?: Supplier; error?: string }> => {
            try {
                const { data, error: insertError } = await supabase
                    .from('suppliers')
                    .insert(supplier)
                    .select()
                    .single();

                if (insertError) throw insertError;

                if (data) {
                    suppliers.value.push(data);
                    return { success: true, data };
                }
                return { success: false, error: 'No data returned' };
            } catch (e: unknown) {
                logger.error('[SuppliersStore] Create failed', e);
                return { success: false, error: mapSuppliersError(e, 'Error al crear proveedor') };
            }
        };

        /**
         * Update an existing supplier
         */
        const updateSupplier = async (id: string, updates: Partial<Supplier>): Promise<{ success: boolean; error?: string }> => {
            try {
                const payload: SupplierUpdatePayload = {
                    updated_at: new Date().toISOString(),
                };
                if (updates.name !== undefined) payload.name = updates.name;
                if (updates.delivery_day !== undefined) payload.delivery_day = updates.delivery_day;
                if (updates.frequency_days !== undefined) payload.frequency_days = updates.frequency_days;
                if (updates.lead_time_days !== undefined) payload.lead_time_days = updates.lead_time_days;

                const { error: updateError } = await supabase
                    .from('suppliers')
                    .update(payload)
                    .eq('id', id);

                if (updateError) throw updateError;

                const index = suppliers.value.findIndex(s => s.id === id);
                if (index !== -1) {
                    suppliers.value[index] = { ...suppliers.value[index], ...payload };
                }
                return { success: true };
            } catch (e: unknown) {
                logger.error('[SuppliersStore] Update failed', e);
                return { success: false, error: mapSuppliersError(e, 'Error al actualizar proveedor') };
            }
        };

        /**
         * Delete a supplier (only if not default)
         */
        const deleteSupplier = async (id: string): Promise<{ success: boolean; error?: string }> => {
            const supplier = suppliers.value.find(s => s.id === id);
            if (supplier?.is_default) {
                return { success: false, error: 'No se puede eliminar el proveedor por defecto' };
            }

            try {
                const { error: deleteError } = await supabase
                    .from('suppliers')
                    .delete()
                    .eq('id', id);

                if (deleteError) throw deleteError;

                suppliers.value = suppliers.value.filter(s => s.id !== id);
                return { success: true };
            } catch (e: unknown) {
                logger.error('[SuppliersStore] Delete failed', e);
                return { success: false, error: mapSuppliersError(e, 'Error al eliminar proveedor') };
            }
        };

        /**
         * Bulk assign a supplier to multiple products
         */
        const bulkAssignSupplier = async (productIds: string[], supplierId: string): Promise<{ success: boolean; error?: string }> => {
            if (productIds.length === 0) {
                return { success: false, error: 'No se seleccionaron productos' };
            }

            try {
                const authStore = useAuthStore();
                const storeId = authStore.currentStore?.id || authStore.currentUser?.storeId;
                if (!storeId) throw new Error('No hay sesión de tienda activa');

                await suppliersRepository.bulkAssign(storeId, supplierId, productIds);

                return { success: true };
            } catch (e: unknown) {
                logger.error('[SuppliersStore] Bulk assign failed', e);
                return { success: false, error: e instanceof Error ? e.message : 'Error al asignar proveedor' };
            }
        };

        /**
         * Get the default supplier for a store
         */
        const getDefaultSupplier = () => {
            return suppliers.value.find(s => s.is_default);
        };

        /**
         * Get supplier by ID
         */
        const getSupplierById = (id: string) => {
            return suppliers.value.find(s => s.id === id);
        };

        // PLAN_DECISION_3 (H1): limpieza de RAM registrada vía sessionLifecycle
        registerSessionTeardown(() => {
            suppliers.value = [];
        });

        return {
            suppliers,
            isLoading,
            error,
            fetchSuppliers,
            fetchSuppliersWithPayables,
            createSupplier,
            updateSupplier,
            deleteSupplier,
            bulkAssignSupplier,
            getDefaultSupplier,
            getSupplierById,
        };
    }
);
