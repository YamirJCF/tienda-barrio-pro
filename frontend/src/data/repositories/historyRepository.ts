import { getSupabaseClient } from '../supabaseClient';

export interface HistoryRpcResult<T> {
    offline?: boolean;
    data: T[];
    error: unknown | null;
}

export interface HistorySaleRow {
    id: string;
    ticket_number: number;
    items_count: number;
    payment_method: string;
    client_name?: string | null;
    created_at: string;
    total: number;
    actor_name?: string | null;
    employee_name?: string | null;
    is_voided?: boolean;
    [key: string]: unknown;
}

export interface HistoryCashSessionRow {
    id: string;
    status: string;
    forced_close?: boolean;
    actual_balance?: number | null;
    difference?: number | null;
    reconciliation_status?: string | null;
    net_session_balance?: number | null;
    expected_balance?: number | null;
    opening_balance: number;
    total_income?: number;
    total_movements?: number;
    closed_at?: string | null;
    opened_at: string;
    opened_by_name?: string | null;
    closed_by_name?: string | null;
    event_type?: string | null;
    transfer_total?: number;
    credit_total?: number;
    income_efectivo?: number;
    income_nequi?: number;
    income_llave_bre?: number;
    [key: string]: unknown;
}

export interface HistoryPurchaseRow {
    id: string;
    product_id?: string | null;
    product_name: string;
    quantity: number;
    measurement_unit?: string | null;
    unit_cost?: number | null;
    supplier_id?: string | null;
    supplier_name?: string | null;
    invoice_reference?: string | null;
    payment_type?: string | null;
    reason?: string | null;
    notes?: string | null;
    created_at: string;
    actor_name?: string | null;
    created_by_name?: string | null;
    [key: string]: unknown;
}

export interface HistoryCreditRow {
    id: string;
    client_id?: string | null;
    transaction_type?: string;
    payment_method?: string | null;
    client_name?: string | null;
    description?: string | null;
    previous_balance?: number;
    new_balance?: number;
    created_at: string;
    amount: number;
    actor_name?: string | null;
    employee_name?: string | null;
    [key: string]: unknown;
}

export const historyRepository = {
    async getSalesHistory(params: {
        storeId: string;
        startDate: string;
        endDate: string;
        employeeId?: string | null;
    }): Promise<HistoryRpcResult<HistorySaleRow>> {
        const supabase = getSupabaseClient();
        if (!supabase) return { offline: true, data: [], error: null };

        const rpcParams: {
            p_store_id: string;
            p_start_date: string;
            p_end_date: string;
            p_employee_id?: string;
        } = {
            p_store_id: params.storeId,
            p_start_date: params.startDate,
            p_end_date: params.endDate,
        };
        if (params.employeeId) {
            rpcParams.p_employee_id = params.employeeId;
        }

        const { data, error } = await supabase.rpc('get_history_ventas', rpcParams);
        return {
            data: (data || []) as unknown as HistorySaleRow[],
            error,
        };
    },

    async getCashHistory(params: {
        storeId: string;
        startDate: string;
        endDate: string;
    }): Promise<HistoryRpcResult<HistoryCashSessionRow>> {
        const supabase = getSupabaseClient();
        if (!supabase) return { offline: true, data: [], error: null };

        const { data, error } = await supabase.rpc('get_history_caja', {
            p_store_id: params.storeId,
            p_start_date: params.startDate,
            p_end_date: params.endDate,
        });
        return {
            data: (data || []) as unknown as HistoryCashSessionRow[],
            error,
        };
    },

    async getPurchaseHistory(params: {
        storeId: string;
        startDate: string;
        endDate: string;
    }): Promise<HistoryRpcResult<HistoryPurchaseRow>> {
        const supabase = getSupabaseClient();
        if (!supabase) return { offline: true, data: [], error: null };

        const { data, error } = await supabase.rpc('get_history_compras', {
            p_store_id: params.storeId,
            p_start_date: params.startDate,
            p_end_date: params.endDate,
        });
        return {
            data: (data || []) as unknown as HistoryPurchaseRow[],
            error,
        };
    },

    async getCreditHistory(params: {
        storeId: string;
        startDate: string;
        endDate: string;
    }): Promise<HistoryRpcResult<HistoryCreditRow>> {
        const supabase = getSupabaseClient();
        if (!supabase) return { offline: true, data: [], error: null };

        const { data, error } = await supabase.rpc('get_history_creditos', {
            p_store_id: params.storeId,
            p_start_date: `${params.startDate}T00:00:00-05:00`,
            p_end_date: `${params.endDate}T23:59:59-05:00`,
        });
        return {
            data: (data || []) as unknown as HistoryCreditRow[],
            error,
        };
    },
};

export default historyRepository;
