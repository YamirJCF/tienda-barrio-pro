import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
    suppliersRepository,
    type SupplierInvoiceRow,
    type SupplierInvoice,
} from '@/data/repositories/suppliersRepository';
import { logger } from '@/utils/logger';
import { useAuthStore } from './auth';
import { registerSessionTeardown } from '@/services/sessionLifecycle';

export type { SupplierInvoiceRow, SupplierInvoice };

export interface PayablesSummary {
    totalDebt: number;
    totalOverdue: number;
    pendingCount: number;
    overdueCount: number;
}

export interface FetchInvoicesOptions {
    storeId?: string;
    supplierId?: string;
    status?: string;
    limit?: number;
    offset?: number;
    append?: boolean;
}

function mapPayablesRpcError(rawMessage?: string): string {
    const raw = String(rawMessage || '');
    if (raw.includes('INSUFFICIENT_CHANNEL_BALANCE')) {
        return raw;
    }
    if (raw.includes('NO_OPEN_CASH_SESSION')) {
        return 'Debes abrir turno de caja para pagar desde Efectivo/Digital, o seleccionar Pago externo / fuera de caja.';
    }
    if (raw.includes('SHIFT_EXPIRED_24H')) {
        return 'El turno de caja superó 24 horas. Cierra el turno o registra el pago como Pago externo / fuera de caja.';
    }
    if (raw.includes('DESCRIPTION_REQUIRED')) {
        return 'La descripción del abono es obligatoria para egresos desde canales internos de caja.';
    }
    if (raw.includes('AMOUNT_EXCEEDS_PENDING')) {
        return 'El monto del abono supera el saldo pendiente de la factura.';
    }
    if (raw.includes('SUPPLIER_NOT_FOUND')) {
        return 'El proveedor seleccionado no existe en la tienda activa.';
    }
    if (raw.includes('INVALID_SUPPLIER_NAME')) {
        return 'El nombre del proveedor es obligatorio (mínimo 2 caracteres).';
    }
    if (raw.includes('ADMIN_ONLY_ACTION') || raw.includes('UNAUTHORIZED') || raw.includes('42501')) {
        return 'Acción restringida exclusivamente al Administrador de la tienda.';
    }
    if (raw.includes('INVOICE_NOT_FOUND')) {
        return 'La factura seleccionada no existe en la tienda activa.';
    }
    return raw || 'Error al procesar operación de Cuentas por Pagar';
}

const EMPTY_SUMMARY: PayablesSummary = {
    totalDebt: 0,
    totalOverdue: 0,
    pendingCount: 0,
    overdueCount: 0,
};

export const usePayablesStore = defineStore('payables', () => {
    const invoices = ref<SupplierInvoice[]>([]);
    const totalCount = ref<number>(0);
    const summary = ref<PayablesSummary>({ ...EMPTY_SUMMARY });
    const isLoading = ref(false);
    const error = ref<string | null>(null);

    const fetchInvoices = async (supplierIdOrOptions?: string | FetchInvoicesOptions) => {
        const opts: FetchInvoicesOptions =
            typeof supplierIdOrOptions === 'string'
                ? { supplierId: supplierIdOrOptions }
                : (supplierIdOrOptions || {});

        const authStore = useAuthStore();
        const storeId = opts.storeId || authStore.currentUser?.storeId || authStore.currentStore?.id;
        if (!storeId) {
            error.value = 'No hay tienda activa para consultar Cuentas por Pagar.';
            return;
        }

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            error.value = 'Sin conexión a internet. Conéctate para consultar Cuentas por Pagar.';
            isLoading.value = false;
            return;
        }

        if (!opts.append) {
            isLoading.value = true;
        }
        error.value = null;

        try {
            const payload = await suppliersRepository.getPayables({
                storeId,
                status: opts.status,
                supplierId: opts.supplierId,
                limit: opts.limit ?? 50,
                offset: opts.offset ?? 0,
            });

            if (!payload?.success || !Array.isArray(payload?.data)) {
                throw new Error(payload?.error || 'Respuesta inválida de Cuentas por Pagar');
            }

            const mapped = payload.data;
            if (opts.append) {
                const seen = new Set(invoices.value.map((i) => i.id));
                invoices.value = [...invoices.value, ...mapped.filter((i) => !seen.has(i.id))];
            } else {
                invoices.value = mapped;
            }
            totalCount.value = Number(payload.count ?? invoices.value.length);

            const serverSummary = payload.summary;
            summary.value = {
                totalDebt: Number(serverSummary?.total_debt ?? 0),
                totalOverdue: Number(serverSummary?.total_overdue ?? 0),
                pendingCount: Number(serverSummary?.pending_count ?? 0),
                overdueCount: Number(serverSummary?.overdue_count ?? 0),
            };
        } catch (e: unknown) {
            logger.error('[PayablesStore] Fetch failed', e);
            error.value = mapPayablesRpcError(e instanceof Error ? e.message : undefined);
        } finally {
            isLoading.value = false;
        }
    };

    const createInvoice = async (params: {
        storeId: string;
        supplierId?: string | null;
        supplierName?: string | null;
        totalAmount: number;
        dueDate?: string | null;
        invoiceNumber?: string | null;
    }): Promise<{ success: boolean; invoice?: SupplierInvoice; error?: string }> => {
        try {
            const payload = await suppliersRepository.createInvoice(params);

            if (!payload?.success || !payload?.data?.invoice) {
                return { success: false, error: mapPayablesRpcError(payload?.error) };
            }

            return { success: true, invoice: payload.data.invoice };
        } catch (e: unknown) {
            logger.error('[PayablesStore] Create invoice failed', e);
            return { success: false, error: mapPayablesRpcError(e instanceof Error ? e.message : undefined) };
        }
    };

    const payInvoice = async (
        invoiceId: string,
        amount: number,
        paymentMethod: string,
        description?: string
    ): Promise<{ success: boolean; error?: string }> => {
        try {
            const payload = await suppliersRepository.payInvoice({
                invoiceId,
                amount,
                paymentMethod,
                description,
            });

            if (payload && payload.success === false) {
                return { success: false, error: mapPayablesRpcError(payload.error) };
            }

            return { success: true };
        } catch (e: unknown) {
            logger.error('[PayablesStore] Pay invoice failed', e);
            return { success: false, error: mapPayablesRpcError(e instanceof Error ? e.message : undefined) };
        }
    };

    // PLAN_DECISION_3 (H1): limpieza de RAM registrada vía sessionLifecycle
    registerSessionTeardown(() => {
        invoices.value = [];
    });

    return {
        invoices,
        totalCount,
        summary,
        isLoading,
        error,
        fetchInvoices,
        createInvoice,
        payInvoice
    };
});
