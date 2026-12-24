/**
 * Client Repository
 * SDD-030: All writes & statement reads enforce Backend Authority via SECURITY DEFINER RPCs.
 * Direct PostgREST INSERT/UPDATE/DELETE on public.clients is closed by RLS & privileges.
 *
 * @module data/repositories/clientRepository
 */

import { Client, ClientTransaction } from '../../types';
import { Database } from '../../types/database.types';
import { Decimal } from 'decimal.js';
import { EntityRepository, RepositoryMappers } from './supabaseAdapter';
import { getSupabaseClient, isSupabaseConfigured } from '../supabaseClient';
import { createIndexedDBDataSource } from '../sources/IndexedDBDataSource';
import type { LocalDataSource } from '../interfaces/DataSource';
import { isNetworkTransportError } from './authRepository';
import { logger } from '../../utils/logger';

const TABLE_NAME = 'clients';

type ClientDB = Database['public']['Tables']['clients']['Row'];

export interface ClientStatementMovement extends ClientTransaction {
    transactionType: string;
    previousBalance: Decimal;
    newBalance: Decimal;
    ticketNumber?: number | null;
    referenceId?: string | null;
}

export interface ClientStatement {
    client: Client & { creditAvailable: Decimal };
    movements: ClientStatementMovement[];
    count: number;
    generatedAt: string;
}

/** Input shape of ClientRepository.addTransaction (write-intent only). */
export interface ClientTransactionInput {
    id: string;
    clientId: string;
    type: 'purchase' | 'payment';
    amount: number;
    description: string;
    date: string;
    saleId?: string;
}

/** Raw JSON payload of rpc_admin_get_clients (Returns: Json). */
interface RawAdminClientsPayload {
    success?: boolean;
    data?: ClientDB[];
    count?: number;
    total_portfolio_debt?: number | string;
    debtors_count?: number;
    error?: string;
    message?: string;
}

/** Raw JSON payload of rpc_crear_cliente_fiado / rpc_actualizar_cliente (Returns: Json). */
interface RawClientWritePayload {
    success?: boolean;
    data?: { client?: ClientDB };
    error?: string;
    message?: string;
}

/** Raw JSON payload of rpc_eliminar_cliente (Returns: Json). */
interface RawDeleteClientPayload {
    success?: boolean;
    data?: { deleted?: boolean };
    error?: string;
}

/** Raw JSON payload of rpc_actualizar_cupo_credito_global (Returns: Json). */
interface RawGlobalLimitPayload {
    success?: boolean;
    data?: { default_credit_limit?: number | string };
    error?: string;
}

/** Client row enriched by rpc_obtener_estado_cuenta_cliente. */
interface RawStatementClientRow extends ClientDB {
    credit_available?: number | string | null;
}

/** Raw movement row of rpc_obtener_estado_cuenta_cliente. */
interface RawStatementMovementRow {
    id: string;
    transaction_type?: string | null;
    amount?: number | string | null;
    previous_balance?: number | string | null;
    new_balance?: number | string | null;
    ticket_number?: number | null;
    reference_id?: string | null;
    created_at: string;
}

/** Raw JSON payload of rpc_obtener_estado_cuenta_cliente (Returns: Json). */
interface RawStatementPayload {
    success?: boolean;
    data?: {
        client?: RawStatementClientRow;
        movements?: RawStatementMovementRow[];
        generated_at?: string;
    };
    count?: number;
    error?: string;
}

export class ClientRepositoryError extends Error {
    code: string;
    constructor(message: string, code: string = 'CLIENT_ERROR') {
        super(message);
        this.name = 'ClientRepositoryError';
        this.code = code;
    }
}

function mapClientRpcError(err: unknown, fallback: string): ClientRepositoryError {
    const errObj = err as { message?: string; code?: string } | null | undefined;
    const raw = String(errObj?.message || err || '');
    if (raw.includes('DUPLICATE_CLIENT_ID_NUMBER') || errObj?.code === '23505') {
        return new ClientRepositoryError(
            'Ya existe un cliente registrado con esta cédula en la tienda.',
            'DUPLICATE_CLIENT_ID_NUMBER'
        );
    }
    if (raw.includes('CLIENT_HAS_DEBT')) {
        return new ClientRepositoryError(
            'No se puede eliminar al cliente porque mantiene un saldo pendiente de pago.',
            'CLIENT_HAS_DEBT'
        );
    }
    if (raw.includes('CLIENT_NOT_FOUND') || errObj?.code === 'P0002') {
        return new ClientRepositoryError(
            'El cliente no existe o no se encuentra activo en la cartera.',
            'CLIENT_NOT_FOUND'
        );
    }
    if (raw.includes('INVALID_CLIENT_NAME')) {
        return new ClientRepositoryError(
            'El nombre del cliente debe tener al menos 3 caracteres.',
            'INVALID_CLIENT_NAME'
        );
    }
    if (raw.includes('INVALID_ID_NUMBER')) {
        return new ClientRepositoryError(
            'El número de identificación (cédula) es obligatorio.',
            'INVALID_ID_NUMBER'
        );
    }
    if (raw.includes('INVALID_CREDIT_LIMIT')) {
        return new ClientRepositoryError(
            'El límite de crédito debe ser mayor o igual a cero.',
            'INVALID_CREDIT_LIMIT'
        );
    }
    if (raw.includes('PERMISSION_DENIED')) {
        return new ClientRepositoryError(
            'No tienes permiso autorizado (canFiar) o tu pase diario expiró para operar cartera.',
            'PERMISSION_DENIED'
        );
    }
    if (raw.includes('UNAUTHORIZED') || errObj?.code === '42501') {
        return new ClientRepositoryError(
            'No tienes permisos autorizados para realizar esta acción sobre la cartera.',
            'UNAUTHORIZED'
        );
    }
    if (raw.includes('STORE_ACCESS_DENIED')) {
        return new ClientRepositoryError(
            'Sesión sin acceso válido a la tienda activa. Recarga o inicia sesión nuevamente.',
            'STORE_ACCESS_DENIED'
        );
    }
    return new ClientRepositoryError(raw || fallback, errObj?.code || 'CLIENT_ERROR');
}

function ensureOnlineForClientRpc(actionLabel: string) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
        throw new ClientRepositoryError(
            `Sin conexión a internet. ${actionLabel} requiere conexión en línea.`,
            'OFFLINE'
        );
    }
    const client = getSupabaseClient();
    if (!client) {
        throw new ClientRepositoryError(
            'No hay conexión activa con el servidor.',
            'SUPABASE_UNAVAILABLE'
        );
    }
    return client;
}

/**
 * Offline read cache (IndexedDB 'clients' store of tienda-cache-db).
 * Holds ONLY server-confirmed rows. Never written on optimistic mutations.
 */
const clientCache: LocalDataSource<Client> = createIndexedDBDataSource<Client>('clients');

function mapRawClientToDomain(raw: ClientDB): Client {
    return {
        id: raw.id,
        name: raw.name,
        cc: raw.id_number,
        phone: raw.phone || undefined,
        email: undefined,
        totalDebt: new Decimal(raw.balance || 0),
        notes: undefined,
        creditLimit: new Decimal(raw.credit_limit || 0),
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
        storeId: raw.store_id,
    };
}

export const clientMapper: RepositoryMappers<ClientDB, Client> = {
    toDomain: (row: ClientDB): Client => ({
        id: row.id,
        name: row.name,
        cc: row.id_number,
        phone: row.phone || undefined,
        email: undefined,
        totalDebt: new Decimal(row.balance || 0),
        notes: undefined,
        creditLimit: new Decimal(row.credit_limit || 0),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        storeId: row.store_id,
    }),
    toPersistence: (entity: Client): ClientDB => {
        if (!entity.storeId || entity.storeId.trim() === '') {
            throw new Error('Cannot persist Client without valid storeId. This would fail RLS policies.');
        }

        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!uuidRegex.test(entity.storeId)) {
            throw new Error(`Invalid UUID format for storeId: "${entity.storeId}"`);
        }

        return {
            id: entity.id,
            name: entity.name,
            id_number: entity.cc,
            phone: entity.phone || null,
            balance: entity.totalDebt.toNumber(),
            credit_limit: entity.creditLimit ? entity.creditLimit.toNumber() : 0,
            created_at: entity.createdAt || new Date().toISOString(),
            updated_at: new Date().toISOString(),
            store_id: entity.storeId,
            deleted_at: null,
            is_deleted: false,
        };
    },
};

export type ClientDebtFilter = 'all' | 'with_debt' | 'up_to_date';
export type ClientOrderBy = 'name_asc' | 'name_desc' | 'balance_desc' | 'balance_asc';

export interface ClientPageParams {
    storeId: string;
    limit?: number;
    offset?: number;
    search?: string;
    debtFilter?: ClientDebtFilter;
    orderBy?: ClientOrderBy;
}

export interface PaginatedClientsResult {
    data: Client[];
    count: number;
    totalPortfolioDebt: Decimal;
    debtorsCount: number;
}

export interface ClientRepository extends EntityRepository<Client> {
    getPaginated(params: ClientPageParams): Promise<PaginatedClientsResult>;
    getByCedula(cedula: string, storeId?: string): Promise<Client | null>;
    searchByName(query: string, storeId?: string): Promise<Client[]>;
    updateDebt(id: string, amount: number): Promise<boolean>;
    getTransactions(clientId: string): Promise<ClientTransaction[]>;
    getStatement(clientId: string, limit?: number, offset?: number): Promise<ClientStatement>;
    getDefaultCreditLimit(storeId: string): Promise<number>;
    updateGlobalCreditLimit(storeId: string, limit: number): Promise<number>;
    addTransaction(tx: ClientTransactionInput): Promise<boolean>;
    updatePendingTransactionSaleId(description: string, saleId: string): Promise<boolean>;
    registerPayment(params: {
        clientId: string;
        amount: number;
        paymentMethod: string;
        notes: string;
    }): Promise<{ newBalance?: number }>;
}

function mapMovementDescription(txType: string, ticketNumber?: number | null): string {
    const ticketSuffix = ticketNumber ? ` #${ticketNumber}` : '';
    switch (txType) {
        case 'venta_fiado':
        case 'compra':
            return `Venta Fiado${ticketSuffix}`;
        case 'anulacion_fiado':
            return `Anulación Fiado${ticketSuffix}`;
        case 'abono':
        case 'pago':
            return 'Abono a cuenta';
        default:
            return txType || 'Movimiento';
    }
}

/**
 * Online-first fetch of all clients for a store (or all stores).
 * Real PostgreSQL/RLS errors are propagated; only network transport
 * errors fall back to the server-confirmed IndexedDB cache.
 */
async function fetchAllClients(storeId?: string): Promise<Client[]> {
    const isOnline = typeof navigator !== 'undefined' && navigator.onLine;

    if (isOnline && isSupabaseConfigured()) {
        const supabase = getSupabaseClient();
        if (!supabase) {
            throw new ClientRepositoryError(
                'No hay conexión activa con el servidor.',
                'SUPABASE_UNAVAILABLE'
            );
        }

        let query = supabase.from(TABLE_NAME).select('*').eq('is_deleted', false);
        if (storeId) {
            query = query.eq('store_id', storeId);
        }

        try {
            const { data, error } = await query;

            if (error) {
                throw mapClientRpcError(error, 'Error al cargar clientes.');
            }

            const mapped = ((data as ClientDB[] | null) ?? []).map(clientMapper.toDomain);

            // Sync server-confirmed rows into the offline cache
            if (storeId) {
                await clientCache.replaceByStore(storeId, mapped);
            } else {
                await clientCache.saveBulk(mapped);
            }

            return mapped;
        } catch (err) {
            // Only network transport errors may degrade to the offline cache;
            // real PostgreSQL/RLS errors must propagate (fail-closed).
            if (isNetworkTransportError(err)) {
                logger.warn('[ClientRepo] Network transport error in getAll, reading offline cache:', err);
            } else {
                throw err;
            }
        }
    }

    // Offline: read server-confirmed rows from IndexedDB
    return storeId
        ? clientCache.getByIndex('by_store', storeId)
        : clientCache.getAll();
}

/**
 * Online-first fetch of a single client by id.
 * Real errors propagate; only transport errors read the offline cache.
 */
async function fetchClientById(id: string): Promise<Client | null> {
    const isOnline = typeof navigator !== 'undefined' && navigator.onLine;

    if (isOnline && isSupabaseConfigured()) {
        const supabase = getSupabaseClient();
        if (!supabase) {
            throw new ClientRepositoryError(
                'No hay conexión activa con el servidor.',
                'SUPABASE_UNAVAILABLE'
            );
        }

        try {
            const { data, error } = await supabase
                .from(TABLE_NAME)
                .select('*')
                .eq('id', id)
                .maybeSingle();

            if (error) {
                throw mapClientRpcError(error, 'Error al cargar el cliente.');
            }

            if (!data) {
                return null;
            }

            const domain = clientMapper.toDomain(data as ClientDB);
            await clientCache.save(domain);
            return domain;
        } catch (err) {
            if (isNetworkTransportError(err)) {
                logger.warn('[ClientRepo] Network transport error in getById, reading offline cache:', err);
            } else {
                throw err;
            }
        }
    }

    return clientCache.getById(id);
}

export const clientRepository: ClientRepository = {
    getAll: fetchAllClients,
    getById: fetchClientById,

    async getPaginated(params: ClientPageParams): Promise<PaginatedClientsResult> {
        const limit = Math.max(1, params.limit ?? 5);
        const offset = Math.max(0, params.offset ?? 0);
        const orderBy: ClientOrderBy = params.orderBy ?? 'name_asc';
        const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

        if (isSupabaseConfigured() && isOnline) {
            const supabase = getSupabaseClient();
            if (!supabase) {
                throw new ClientRepositoryError(
                    'No hay conexión activa con el servidor.',
                    'SUPABASE_UNAVAILABLE'
                );
            }

            const filterDebtMap: Record<ClientDebtFilter, string> = {
                all: 'todos',
                with_debt: 'con_deuda',
                up_to_date: 'sin_deuda',
            };
            const p_filter_debt = params.debtFilter ? (filterDebtMap[params.debtFilter] || 'todos') : 'todos';
            const cleanSearch = (params.search || '').trim() || null;

            const { data: rpcData, error } = await supabase.rpc('rpc_admin_get_clients', {
                p_store_id: params.storeId,
                p_filter_debt,
                p_search_query: cleanSearch,
                p_order_by: orderBy,
                p_limit: limit,
                p_offset: offset,
            });

            if (error) {
                throw mapClientRpcError(error, 'Error al cargar la lista paginada de clientes.');
            }

            const payload = rpcData as unknown as RawAdminClientsPayload;
            if (!payload?.success || !Array.isArray(payload?.data)) {
                throw new ClientRepositoryError(
                    'Respuesta inválida del servidor al consultar clientes.',
                    'INVALID_RESPONSE'
                );
            }

            const rawRows = payload.data as ClientDB[];
            const mapped = rawRows.map((r) =>
                mapRawClientToDomain({
                    ...r,
                    store_id: r.store_id ?? params.storeId,
                })
            );

            // Persist the server-confirmed page into the offline cache
            // (upsertBulk preserves pages outside this batch).
            await clientCache.upsertBulk(mapped);

            return {
                data: mapped,
                count: typeof payload.count === 'number' ? payload.count : mapped.length,
                totalPortfolioDebt: new Decimal(Number(payload.total_portfolio_debt ?? 0)),
                debtorsCount: Number(payload.debtors_count ?? 0),
            };
        }

        // Offline: read server-confirmed clients from IndexedDB (by_store)
        const cached = await clientCache.getByIndex('by_store', params.storeId);
        const q = (params.search || '').trim().toLowerCase();
        const filtered = cached
            .filter((c) => {
                if (q) {
                    const matchName = (c.name || '').toLowerCase().includes(q);
                    const matchCc = (c.cc || '').toLowerCase().includes(q);
                    const matchPhone = (c.phone || '').toLowerCase().includes(q);
                    if (!matchName && !matchCc && !matchPhone) return false;
                }
                if (params.debtFilter === 'with_debt') return c.totalDebt.gt(0);
                if (params.debtFilter === 'up_to_date') return c.totalDebt.lte(0);
                return true;
            })
            .sort((a, b) => {
                if (orderBy === 'name_desc') return (b.name || '').localeCompare(a.name || '');
                if (orderBy === 'balance_desc') return b.totalDebt.minus(a.totalDebt).toNumber();
                if (orderBy === 'balance_asc') return a.totalDebt.minus(b.totalDebt).toNumber();
                return (a.name || '').localeCompare(b.name || '');
            });

        return {
            data: filtered.slice(offset, offset + limit),
            count: filtered.length,
            totalPortfolioDebt: new Decimal(0),
            debtorsCount: 0,
        };
    },

    async create(data: Omit<Client, 'id'>): Promise<Client | null> {
        // Offline is NOT allowed: client creation is a business mutation
        // that must be confirmed by the backend (RPC).
        const supabase = ensureOnlineForClientRpc('Registrar o reactivar clientes');
        if (!data.storeId) {
            throw new ClientRepositoryError(
                'No se identificó la tienda activa para registrar al cliente.',
                'STORE_ACCESS_DENIED'
            );
        }

        const creditLimitNum =
            data.creditLimit instanceof Decimal
                ? data.creditLimit.toNumber()
                : Number(data.creditLimit || 0);

        const { data: rpcData, error } = await supabase.rpc('rpc_crear_cliente_fiado', {
            p_store_id: data.storeId,
            p_name: data.name,
            p_id_number: data.cc,
            p_phone: data.phone || null,
            p_credit_limit: creditLimitNum,
        });

        if (error) {
            throw mapClientRpcError(error, 'Error al guardar el cliente.');
        }

        const payload = rpcData as unknown as RawClientWritePayload;
        if (!payload?.success || !payload?.data?.client) {
            throw new ClientRepositoryError(
                'Respuesta inválida del servidor al registrar el cliente.',
                'INVALID_RESPONSE'
            );
        }

        const rawClient = payload.data.client;
        const domainClient = mapRawClientToDomain(rawClient);
        await clientCache.save(domainClient);

        return domainClient;
    },

    async update(id: string, data: Partial<Client>): Promise<Client | null> {
        // Offline is NOT allowed: client updates must be confirmed by the
        // backend (RPC). ensureOnlineForClientRpc throws when offline.
        const supabase = ensureOnlineForClientRpc('Actualizar datos del cliente');
        const existingLocal = await fetchClientById(id);

        const name = data.name ?? existingLocal?.name ?? '';
        const idNumber = data.cc ?? existingLocal?.cc ?? '';
        const phone = data.phone !== undefined ? data.phone : existingLocal?.phone;
        const creditLimitSource =
            data.creditLimit !== undefined ? data.creditLimit : existingLocal?.creditLimit;
        const creditLimitNum =
            creditLimitSource instanceof Decimal
                ? creditLimitSource.toNumber()
                : Number(creditLimitSource ?? 0);

        const { data: rpcData, error } = await supabase.rpc('rpc_actualizar_cliente', {
            p_client_id: id,
            p_name: name,
            p_id_number: idNumber,
            p_phone: phone || null,
            p_credit_limit: creditLimitNum,
        });

        if (error) {
            throw mapClientRpcError(error, 'Error al actualizar datos del cliente.');
        }

        const payload = rpcData as unknown as RawClientWritePayload;
        if (!payload?.success || !payload?.data?.client) {
            throw new ClientRepositoryError(
                'Respuesta inválida del servidor al actualizar el cliente.',
                'INVALID_RESPONSE'
            );
        }

        const rawClient = payload.data.client;
        const domainClient = mapRawClientToDomain({
            ...rawClient,
            created_at: existingLocal?.createdAt as string,
        });

        await clientCache.save(domainClient);

        return domainClient;
    },

    async delete(id: string): Promise<boolean> {
        // Offline is NOT allowed: deletions must be confirmed by the backend.
        const supabase = ensureOnlineForClientRpc('Eliminar clientes');
        const { data: rpcData, error } = await supabase.rpc('rpc_eliminar_cliente', {
            p_client_id: id,
        });

        if (error) {
            throw mapClientRpcError(error, 'No se pudo eliminar al cliente.');
        }

        const payload = rpcData as unknown as RawDeleteClientPayload;
        if (!payload?.success || !payload?.data?.deleted) {
            throw new ClientRepositoryError('No se recibió confirmación de eliminación.', 'DELETE_FAILED');
        }

        await clientCache.remove(id);
        return true;
    },

    async getByCedula(cedula: string, storeId?: string): Promise<Client | null> {
        const all = await fetchAllClients(storeId);
        return all.find((c) => c.cc === cedula) || null;
    },

    async searchByName(query: string, storeId?: string): Promise<Client[]> {
        const all = await fetchAllClients(storeId);
        const lowerQuery = query.toLowerCase();
        return all.filter((c) => c.name.toLowerCase().includes(lowerQuery));
    },

    async updateDebt(_id: string, _amount: number): Promise<boolean> {
        // Debt updates happen atomically inside rpc_procesar_venta_v3 on the
        // server. Offline mutation of local debt is FORBIDDEN (fiado/abonos
        // are OFFLINE_NOT_ALLOWED per SDD-012).
        if (isSupabaseConfigured() && navigator.onLine) {
            return true;
        }

        throw new ClientRepositoryError(
            'Sin conexión a internet. Actualizar deuda de cliente requiere conexión en línea.',
            'OFFLINE'
        );
    },

    async getDefaultCreditLimit(storeId: string): Promise<number> {
        if (!isSupabaseConfigured() || !storeId) return 0;
        const supabase = getSupabaseClient();
        if (!supabase) return 0;
        const { data, error } = await supabase
            .from('stores')
            .select('default_credit_limit')
            .eq('id', storeId)
            .single();
        if (error) {
            throw mapClientRpcError(error, 'No se pudo consultar el cupo global por defecto.');
        }
        const limitRow = data as { default_credit_limit?: number | string } | null;
        return Number(limitRow?.default_credit_limit ?? 0);
    },

    async updateGlobalCreditLimit(storeId: string, limit: number): Promise<number> {
        const supabase = ensureOnlineForClientRpc('Actualizar cupo de crédito global');
        const { data: rpcData, error } = await supabase.rpc('rpc_actualizar_cupo_credito_global', {
            p_store_id: storeId,
            p_default_credit_limit: limit,
        });
        if (error) {
            throw mapClientRpcError(error, 'No se pudo actualizar el cupo global por defecto.');
        }
        const payload = rpcData as unknown as RawGlobalLimitPayload;
        if (!payload?.success) {
            throw new ClientRepositoryError(
                payload?.error || 'Error al actualizar el cupo global por defecto.',
                'INVALID_RESPONSE'
            );
        }
        return Number(payload?.data?.default_credit_limit ?? limit);
    },

    async getStatement(clientId: string, limit: number = 100, offset: number = 0): Promise<ClientStatement> {
        const supabase = ensureOnlineForClientRpc('Consultar el estado de cuenta');
        const { data: rpcData, error } = await supabase.rpc('rpc_obtener_estado_cuenta_cliente', {
            p_client_id: clientId,
            p_limit: limit,
            p_offset: offset,
        });

        if (error) {
            throw mapClientRpcError(error, 'No se pudo consultar el estado de cuenta del cliente.');
        }

        const payload = rpcData as unknown as RawStatementPayload;
        if (!payload?.success || !payload?.data?.client) {
            throw new ClientRepositoryError('Respuesta inválida del servidor.', 'INVALID_RESPONSE');
        }

        const rawClient = payload.data.client;
        const movements: ClientStatementMovement[] = (payload.data.movements || []).map((m: RawStatementMovementRow) => {
            const txType = String(m.transaction_type || '');
            const uiType: 'purchase' | 'payment' =
                txType === 'venta_fiado' || txType === 'compra' ? 'purchase' : 'payment';
            return {
                id: m.id,
                clientId,
                type: uiType,
                transactionType: txType,
                amount: new Decimal(Math.abs(Number(m.amount || 0))),
                previousBalance: new Decimal(Number(m.previous_balance || 0)),
                newBalance: new Decimal(Number(m.new_balance || 0)),
                description: mapMovementDescription(txType, m.ticket_number),
                date: m.created_at,
                saleId: m.reference_id || undefined,
                ticketNumber: m.ticket_number ?? null,
                referenceId: m.reference_id ?? null,
            };
        });

        const statementClient = mapRawClientToDomain({
            ...rawClient,
            store_id: rawClient.store_id ?? '',
            created_at: rawClient.created_at,
            updated_at: rawClient.updated_at,
        });

        // Refresh the offline cache with the server-confirmed client row
        if (statementClient.storeId) {
            await clientCache.save(statementClient);
        }

        return {
            client: {
                ...statementClient,
                creditAvailable: new Decimal(Number(rawClient.credit_available || 0)),
            },
            movements,
            count: Number(payload.count ?? movements.length),
            generatedAt: payload.data.generated_at || new Date().toISOString(),
        };
    },

    async getTransactions(clientId: string): Promise<ClientTransaction[]> {
        if (isSupabaseConfigured()) {
            if (typeof navigator !== 'undefined' && !navigator.onLine) {
                throw new ClientRepositoryError(
                    'Sin conexión a internet. Consulta el estado de cuenta en línea.',
                    'OFFLINE'
                );
            }
            const statement = await clientRepository.getStatement(clientId, 100, 0);
            return statement.movements;
        }
        return [];
    },

    async addTransaction(_tx: {
        id: string;
        clientId: string;
        type: 'purchase' | 'payment';
        amount: number;
        description: string;
        date: string;
        saleId?: string;
    }): Promise<boolean> {
        if (isSupabaseConfigured() && navigator.onLine) {
            return true;
        }
        console.warn('[ClientRepo] Offline - transaction not persisted, will sync with sale');
        return false;
    },

    async updatePendingTransactionSaleId(description: string, saleId: string): Promise<boolean> {
        logger.log('[ClientRepo] updatePendingTransactionSaleId is a no-op (view-based reconciliation).', {
            description,
            saleId,
        });
        return true;
    },

    async registerPayment(params: {
        clientId: string;
        amount: number;
        paymentMethod: string;
        notes: string;
    }): Promise<{ newBalance?: number }> {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            throw new Error('Sin conexión a internet. Registrar abonos requiere conexión en línea.');
        }
        if (!isSupabaseConfigured()) {
            throw new Error('No hay conexión activa con el servidor.');
        }

        const supabase = getSupabaseClient();
        if (!supabase) {
            throw new Error('No hay conexión activa con el servidor.');
        }

        const { data, error } = await supabase.rpc('rpc_registrar_abono', {
            p_client_id: params.clientId,
            p_amount: params.amount,
            p_payment_method: params.paymentMethod,
            p_notes: params.notes,
        });

        const payload = data as { success?: boolean; error?: string; data?: { new_balance?: number } } | null;

        if (error || !payload?.success) {
            const rawMsg = String(payload?.error || error?.message || 'Error al registrar el abono');
            if (rawMsg.includes('PERMISSION_DENIED')) {
                throw new Error('No tienes permiso autorizado (canFiar) o tu pase diario expiró para cobrar abonos.');
            }
            if (rawMsg.includes('CLIENT_NOT_FOUND')) {
                throw new Error('El cliente no existe o fue archivado de la cartera.');
            }
            throw new Error(rawMsg);
        }

        return {
            newBalance: payload.data?.new_balance,
        };
    },
};

export default clientRepository;
