import { getSupabaseClient } from '../supabaseClient';

export interface OpexBreakdown {
    cash_expenses: number;
    servicios: number;
    nomina: number;
    transporte: number;
    mantenimiento: number;
    insumos: number;
    otros: number;
    merma_cost: number;
    consumo_negocio_cost: number;
    consumo_personal_cost: number;
    total: number;
}

export interface PersonalConsumptionProfileItem {
    profile_id: string | null;
    profile_key: string;
    profile_name: string;
    profile_role: string;
    total_cost: number;
    total_reference_sale_price: number;
    movements_count: number;
    items_count: number;
}

export interface PersonalConsumptionsSummary {
    total_cost: number;
    total_reference_sale_price: number;
    movements_count: number;
    by_profile: PersonalConsumptionProfileItem[];
}

export interface FinancialReportPayload {
    period: { start: string; end: string };
    gross_sales?: number;
    refunds_total?: number;
    revenue: number;
    cogs: number;
    gross_profit: number;
    gross_margin: number;
    operational_expenses: number;
    net_profit: number;
    opex_breakdown?: OpexBreakdown;
    personal_consumptions_summary?: PersonalConsumptionsSummary;
    inventory_value: number;
    payment_breakdown: {
        cash: number;
        transfer: number;
        credit: number;
        efectivo?: number;
        fiado?: number;
        nequi?: number;
        llave_bre?: number;
    };
    fiado_pendiente: number;
    traffic_light: { status: 'green' | 'red' | 'gray'; message: string };
}

export interface InventoryHealth {
    valor_total: number;
    dias_inventario: number;
    estado: 'optimo' | 'riesgo' | 'saludable' | 'sobre_inventario' | 'desconocido';
    distribucion_rotacion: {
        rapida: { count: number; valor: number; porcentaje: number };
        normal: { count: number; valor: number; porcentaje: number };
        lenta: { count: number; valor: number; porcentaje: number };
    };
}

export interface ClientLedgerSummary {
    cartera_total: number;
    cartera_vencida: number;
    clientes_con_deuda: number;
    clientes_morosos: number;
    top_deudores: Array<{
        client_id: string;
        client_name: string;
        balance: number;
        dias_sin_pagar: number;
        ultima_compra: string;
    }>;
}

export interface TopProductUnit {
    product_id: string;
    product_name: string;
    units_sold: number;
    dias_rotacion: number;
    stock_actual: number;
}

export interface StagnantProduct {
    product_id: string;
    product_name: string;
    last_sale_date: string | null;
    days_stagnant: number;
    stock_value: number;
}

export interface TrafficLight {
    status: 'green' | 'red' | 'gray';
    message: string;
}

export interface MoneyBreakdown {
    cash: number;
    transfer: number;
    credit: number;
    nequi?: number;
    llave_bre?: number;
}

export interface Alert {
    type: string;
    message: string;
    target_id?: string;
    stock?: number;
}

export interface Reminder {
    message: string;
}

export interface DailySummary {
    traffic_light: TrafficLight;
    hero_number: number;
    money_breakdown: MoneyBreakdown;
    alerts: Alert[];
    reminder: Reminder;
}

export interface SmartSupplyItem {
    product_id: string;
    product_name: string;
    current_stock: number;
    velocity: number;
    doi: number;
    revenue_at_risk: number;
    status: 'CRITICAL' | 'WARNING' | 'OK' | 'LEARNING' | 'UNKNOWN';
    suggestion: string;
}

export const reportsRepository = {
    async getInventoryHealth(storeId: string): Promise<InventoryHealth | undefined> {
        const supabase = getSupabaseClient();
        if (!supabase) return undefined;
        const { data, error } = await supabase.rpc('get_inventory_health', {
            p_store_id: storeId,
        });
        if (error) throw error;
        return data as unknown as InventoryHealth;
    },

    async getClientLedgerSummary(storeId: string): Promise<ClientLedgerSummary | undefined> {
        const supabase = getSupabaseClient();
        if (!supabase) return undefined;
        const { data, error } = await supabase.rpc('get_client_ledger_summary', {
            p_store_id: storeId,
        });
        if (error) throw error;
        return data as unknown as ClientLedgerSummary;
    },

    async getStagnantProducts(storeId: string, threshold = 30): Promise<StagnantProduct[] | undefined> {
        const supabase = getSupabaseClient();
        if (!supabase) return undefined;
        const { data, error } = await supabase.rpc('get_stagnant_products', {
            p_store_id: storeId,
            p_days_threshold: threshold,
        });
        if (error) throw error;
        return (data ?? []) as unknown as StagnantProduct[];
    },

    async getComprehensiveFinancialReport(
        storeId: string,
        startDate: string,
        endDate: string
    ): Promise<FinancialReportPayload | undefined> {
        const supabase = getSupabaseClient();
        if (!supabase) return undefined;
        const { data, error } = await supabase.rpc('rpc_get_comprehensive_financial_report', {
            p_store_id: storeId,
            p_start_date: startDate,
            p_end_date: endDate,
        });
        if (error) throw error;
        return data as unknown as FinancialReportPayload;
    },

    async getTopProductsByUnits(
        storeId: string,
        startDate: string,
        endDate: string,
        limit = 10
    ): Promise<TopProductUnit[] | undefined> {
        const supabase = getSupabaseClient();
        if (!supabase) return undefined;
        const { data, error } = await supabase.rpc('get_top_products_by_units', {
            p_store_id: storeId,
            p_start_date: startDate,
            p_end_date: endDate,
            p_limit: limit,
        });
        if (error) throw error;
        return (data ?? []) as unknown as TopProductUnit[];
    },

    async getDailySummary(storeId: string, date?: string): Promise<DailySummary> {
        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Sin conexión con el servidor');
        const params: { p_store_id: string; p_date?: string } = { p_store_id: storeId };
        if (date) {
            params.p_date = date;
        }
        const { data, error } = await supabase.rpc('get_daily_summary', params);
        if (error) throw error;
        return data as unknown as DailySummary;
    },

    async getSmartSupplyReport(storeId: string): Promise<SmartSupplyItem[]> {
        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Sin conexión con el servidor');
        const { data, error } = await supabase.rpc('get_smart_supply_report', {
            p_store_id: storeId,
        });
        if (error) throw error;
        return (data ?? []) as unknown as SmartSupplyItem[];
    },
};

export default reportsRepository;
