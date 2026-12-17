import { getSupabaseClient } from '../supabaseClient';

export interface RawPaymentMethod {
    id?: string;
    code: string;
    name: string;
    is_active?: boolean;
    requires_reference?: boolean;
    allows_change?: boolean;
    sort_order?: number;
}

export interface RawTransactionType {
    code: string;
    description: string;
    impact_stock: number;
    impact_cash: number;
}

export interface RawSystemConfigPayload {
    payment_methods?: RawPaymentMethod[];
    transaction_types?: RawTransactionType[];
}

export const configRepository = {
    async getSystemConfig(): Promise<RawSystemConfigPayload | null> {
        const supabase = getSupabaseClient();
        if (!supabase) {
            throw new Error('Supabase client not initialized');
        }

        const { data, error } = await supabase.rpc('rpc_get_system_config');
        if (error) {
            throw error;
        }

        return (data as RawSystemConfigPayload | null) ?? null;
    },
};

export default configRepository;
