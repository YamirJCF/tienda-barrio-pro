import { supabase } from '@/lib/supabase';
import type { Database } from '@/types/database.types';

export type Supplier = Database['public']['Tables']['suppliers']['Row'] & {
    pending_debt?: number;
    open_invoices_count?: number;
};

export type SupplierInsert = Database['public']['Tables']['suppliers']['Insert'];
export type SupplierUpdatePayload = Database['public']['Tables']['suppliers']['Update'];

export interface SupplierInvoiceRow {
    id: string;
    store_id?: string;
    supplier_id: string;
    invoice_number?: string | null;
    total_amount: number;
    amount_paid: number;
    pending_balance?: number;
    issue_date?: string;
    due_date?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface SupplierInvoice extends SupplierInvoiceRow {
    status: 'pagada' | 'vencida' | 'pendiente';
    supplier?: {
        name: string;
    };
}

export interface PayablesRpcSummary {
    total_debt?: number;
    total_overdue?: number;
    pending_count?: number;
    overdue_count?: number;
}

export interface PayablesListResponse {
    success: boolean;
    error?: string;
    data?: SupplierInvoice[];
    count?: number;
    summary?: PayablesRpcSummary;
}

export interface CreateInvoiceResponse {
    success: boolean;
    error?: string;
    data?: {
        invoice?: SupplierInvoice;
    };
}

export interface PayInvoiceResponse {
    success?: boolean;
    error?: string;
}

export const suppliersRepository = {
    async getWithPayables(storeId: string): Promise<Supplier[]> {
        const { data: rpcData, error } = await supabase.rpc('rpc_obtener_proveedores_con_cxp', {
            p_store_id: storeId,
        });
        if (error) throw error;

        const payload = rpcData as { success?: boolean; error?: string; data?: Supplier[] } | null;
        if (!payload?.success || !Array.isArray(payload.data)) {
            throw new Error(payload?.error || 'Respuesta inválida al consultar proveedores');
        }

        return payload.data.map((row) => ({
            ...row,
            pending_debt: Number(row.pending_debt ?? 0),
            open_invoices_count: Number(row.open_invoices_count ?? 0),
        }));
    },

    async listByStore(storeId: string): Promise<Supplier[]> {
        const { data, error } = await supabase
            .from('suppliers')
            .select('*')
            .eq('store_id', storeId)
            .order('is_default', { ascending: false })
            .order('name');
        if (error) throw error;

        return (data || []).map((row) => ({
            ...row,
            pending_debt: 0,
            open_invoices_count: 0,
        }));
    },

    async bulkAssign(storeId: string, supplierId: string, productIds: string[]): Promise<void> {
        const { data, error } = await supabase.rpc('rpc_asignar_proveedor_masivo', {
            p_store_id: storeId,
            p_supplier_id: supplierId,
            p_product_ids: productIds,
        });
        if (error) throw error;
        const payload = data as { success?: boolean; error?: string } | null;
        if (payload && payload.success === false) {
            throw new Error(payload.error || 'Error al asignar proveedor');
        }
    },

    async getPayables(params: {
        storeId: string;
        status?: string;
        supplierId?: string;
        limit: number;
        offset: number;
    }): Promise<PayablesListResponse> {
        const { data, error } = await supabase.rpc('rpc_obtener_cuentas_por_pagar', {
            p_store_id: params.storeId,
            p_status: (params.status || null) as unknown as string | undefined,
            p_supplier_id: (params.supplierId || null) as unknown as string | undefined,
            p_limit: params.limit,
            p_offset: params.offset,
        });
        if (error) throw error;
        return (data ?? { success: false }) as unknown as PayablesListResponse;
    },

    async createInvoice(params: {
        storeId: string;
        supplierId?: string | null;
        supplierName?: string | null;
        totalAmount: number;
        dueDate?: string | null;
        invoiceNumber?: string | null;
    }): Promise<CreateInvoiceResponse> {
        const useSupplierId = Boolean(params.supplierId);
        const { data, error } = await supabase.rpc('rpc_crear_factura_proveedor', {
            p_store_id: params.storeId,
            p_supplier_id: (useSupplierId ? params.supplierId : null) as unknown as string | undefined,
            p_supplier_name: (useSupplierId ? null : (params.supplierName?.trim() || null)) as unknown as string | undefined,
            p_total_amount: params.totalAmount,
            p_due_date: (params.dueDate || null) as unknown as string | undefined,
            p_invoice_number: (params.invoiceNumber || null) as unknown as string | undefined,
        });
        if (error) throw error;
        return (data ?? { success: false }) as unknown as CreateInvoiceResponse;
    },

    async payInvoice(params: {
        invoiceId: string;
        amount: number;
        paymentMethod: string;
        description?: string;
    }): Promise<PayInvoiceResponse | null> {
        const { data, error } = await supabase.rpc('rpc_pay_supplier_invoice', {
            p_invoice_id: params.invoiceId,
            p_amount: params.amount,
            p_payment_method: params.paymentMethod,
            p_description: (params.description ?? null) as unknown as string | undefined,
        });
        if (error) throw error;
        return (data ?? null) as unknown as PayInvoiceResponse | null;
    },
};

export default suppliersRepository;
