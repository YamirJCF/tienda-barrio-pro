import { requireSupabase } from '../supabaseClient';

export interface StoreAccountProfile {
  store_id: string;
  owner_name: string;
  owner_email: string;
  email_verified: boolean;
  changes_used: number;
  changes_limit: number;
  changes_remaining: number;
  next_allowed_at: string | null;
  store_name: string;
  store_nit: string;
  store_phone: string;
  store_address: string;
  terms_version: string | null;
  terms_accepted_at: string | null;
  privacy_version: string | null;
  privacy_accepted_at: string | null;
}

export interface UpdateStoreAccountPayload {
  storeId: string;
  ownerName: string;
  storeName: string;
  nit: string;
  phone: string;
  address: string;
}

function assertOnline(actionMessage: string): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(`OFFLINE_NOT_ALLOWED: ${actionMessage}`);
  }
}

export const accountRepository = {
  async getStoreAccount(storeId: string): Promise<StoreAccountProfile> {
    assertOnline('Sin conexión. Conéctate para consultar tu cuenta.');

    const supabase = requireSupabase();
    const { data, error } = await supabase.rpc('rpc_obtener_cuenta_tienda', {
      p_store_id: storeId,
    });

    if (error) {
      throw new Error(error.message || 'No se pudo cargar la información de la cuenta.');
    }

    if (!data) {
      throw new Error('ACCOUNT_LOAD_FAILED: Respuesta vacía al consultar la cuenta.');
    }

    return data as StoreAccountProfile;
  },

  async updateStoreAccount(payload: UpdateStoreAccountPayload): Promise<StoreAccountProfile> {
    assertOnline('Sin conexión. Conéctate para guardar los cambios.');

    const supabase = requireSupabase();
    const { data, error } = await supabase.rpc('rpc_actualizar_cuenta_tienda', {
      p_store_id: payload.storeId,
      p_owner_name: payload.ownerName,
      p_store_name: payload.storeName,
      p_nit: payload.nit || null,
      p_phone: payload.phone || null,
      p_address: payload.address || null,
    });

    if (error) {
      throw new Error(error.message || 'No se pudieron guardar los cambios.');
    }

    if (!data) {
      throw new Error('ACCOUNT_UPDATE_FAILED: Respuesta vacía al actualizar la cuenta.');
    }

    return data as StoreAccountProfile;
  },
};
