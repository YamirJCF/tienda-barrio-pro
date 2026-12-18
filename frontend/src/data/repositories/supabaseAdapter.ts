/**
 * Supabase Repository Adapter
 * WO-002 T2.2: Implements StorageAdapter for Supabase
 * WO-FE-005: Adds Mapper Layer for Domain/Persistence separation
 * PLAN_DECISION_4 (Bloque B): Online-only, stateless, fail-closed.
 *
 * Provides CRUD operations against Supabase tables.
 * - NO localStorage reads/writes: the backend is the only authority.
 * - NO optimistic mutations, NO phantom offline success.
 * - Every method requires an online Supabase client; otherwise it throws
 *   a visible error (OFFLINE_NOT_ALLOWED / SUPABASE_UNAVAILABLE).
 * - Real PostgreSQL/RLS errors are always propagated (never swallowed,
 *   never returned as fake entities or empty arrays).
 *
 * @module data/repositories/supabaseAdapter
 */

import { getSupabaseClient, isSupabaseConfigured } from '../supabaseClient';
import { logger } from '../../utils/logger';
import { enrichPayloadWithContext, validatePayloadSchema, SyncEvents, emitSyncEvent } from '../../services/syncInterceptor';

/**
 * Generic repository interface for entity operations
 */
export interface EntityRepository<T> {
    getAll(storeId?: string): Promise<T[]>;
    getById(id: string): Promise<T | null>;
    create(data: Omit<T, 'id'>): Promise<T | null>;
    update(id: string, data: Partial<T>): Promise<T | null>;
    delete(id: string): Promise<boolean>;
}

/**
 * Mapper interface for transforming between Persistence (DB) and Domain (App) models
 * WO-FE-005: Enforces strict separation.
 */
export interface RepositoryMappers<TPersistence, TDomain> {
    toDomain: (row: TPersistence) => TDomain;
    toPersistence: (entity: TDomain) => TPersistence;
}

/**
 * Create a Supabase repository for a specific table.
 *
 * Online-only and stateless: every operation hits PostgreSQL and propagates
 * errors. There is no localStorage fallback by design (SDD-028 / Plan B).
 *
 * @param tableName - Name of the Supabase table
 * @param mappers - Optional mappers for Domain/Persistence transformation.
 */
export function createSupabaseRepository<TDomain extends { id: string }, TPersistence extends { id: string } = TDomain>(
    tableName: string,
    mappers?: RepositoryMappers<TPersistence, TDomain>
): EntityRepository<TDomain> {

    /**
     * Fail-closed gate: guarantees an online, configured Supabase client.
     * Throws instead of silently degrading to local data.
     */
    const requireOnlineClient = (action: string) => {
        if (typeof navigator === 'undefined' || !navigator.onLine) {
            throw new Error(`OFFLINE_NOT_ALLOWED: ${action} on '${tableName}' requires an online connection.`);
        }
        if (!isSupabaseConfigured() || getSupabaseClient() === null) {
            throw new Error(`SUPABASE_UNAVAILABLE: ${action} on '${tableName}' requires a configured Supabase client.`);
        }
        return getSupabaseClient()!;
    };

    /**
     * Helper to transform row(s) to domain
     */
    const mapToDomain = (data: TPersistence | TPersistence[]): TDomain | TDomain[] => {
        if (!mappers) return data as unknown as TDomain | TDomain[];
        if (Array.isArray(data)) {
            return data.map(mappers.toDomain);
        }
        return mappers.toDomain(data);
    };

    /**
     * Get all records.
     * Online-only: a real PostgreSQL/RLS error is thrown, never masked
     * with an empty array or stale local data.
     */
    const getAll = async (storeId?: string): Promise<TDomain[]> => {
        const supabase = requireOnlineClient('getAll');

        let query = supabase.from(tableName).select('*');
        if (storeId) {
            query = query.eq('store_id', storeId);
        }
        const { data, error } = await query;

        if (error) {
            logger.error(`[SupabaseRepo:${tableName}] getAll error:`, error.message);
            throw new Error(`Error al obtener ${tableName}: ${error.message}`);
        }

        // Defensive: PostgREST returns null only on malformed responses.
        if (!data) {
            logger.warn(`[SupabaseRepo:${tableName}] getAll returned null, using empty array`);
            return [];
        }

        return mapToDomain(data as unknown as TPersistence[]) as TDomain[];
    };

    /**
     * Get record by ID.
     * Online-only: real errors are thrown. `null` is returned only when
     * the record genuinely does not exist.
     */
    const getById = async (id: string): Promise<TDomain | null> => {
        const supabase = requireOnlineClient('getById');

        const { data, error } = await supabase
            .from(tableName)
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (error) {
            logger.error(`[SupabaseRepo:${tableName}] getById error:`, error.message);
            throw new Error(`Error al obtener ${tableName} por id: ${error.message}`);
        }

        if (!data) {
            return null;
        }

        return mapToDomain(data as unknown as TPersistence) as TDomain;
    };

    /**
     * Create new record.
     * FRD-006: Uses Sync Interceptor for validation.
     * Online-only: returns ONLY the entity confirmed by PostgreSQL.
     * Any rejection (including RLS) throws — no fake "saved locally" success.
     */
    const create = async (data: Omit<TDomain, 'id'>): Promise<TDomain | null> => {
        const supabase = requireOnlineClient('create');

        // Generate ID locally so the domain object satisfies TDomain.
        const newId = crypto.randomUUID();
        const newEntityDomain = { ...data, id: newId } as TDomain;

        let payload: TPersistence;
        if (mappers) {
            payload = mappers.toPersistence(newEntityDomain);
        } else {
            payload = newEntityDomain as unknown as TPersistence;
        }

        // FRD-006: Auto-heal store_id from session context
        const enrichedPayload = await enrichPayloadWithContext(
            payload as unknown as Record<string, unknown>,
            tableName
        ) as unknown as TPersistence;

        // FRD-006: Validate schema before network request
        const schemaValidation = validatePayloadSchema(
            enrichedPayload as unknown as Record<string, unknown>,
            tableName
        );

        if (!schemaValidation.valid) {
            const errorMsg = `Schema validation failed for ${tableName}: ` +
                schemaValidation.missingFields.join(', ');
            logger.error(`[SupabaseRepo:${tableName}] ${errorMsg}`);
            emitSyncEvent(SyncEvents.SCHEMA_ERROR, { table: tableName, ...schemaValidation });
            throw new Error(`Schema validation failed for ${tableName}: ${schemaValidation.missingFields.join(', ')}`);
        }

        const { data: created, error } = await supabase
            .from(tableName)
            .insert(enrichedPayload)
            .select()
            .single();

        if (error) {
            // FRD-006: Check for RLS error specifically
            if (error.code === '42501' || error.message?.includes('row-level security')) {
                logger.error(`[SupabaseRepo:${tableName}] RLS rejection:`, error.message);
                emitSyncEvent(SyncEvents.RLS_ERROR, { table: tableName, error: error.message });
            }
            logger.error(`[SupabaseRepo:${tableName}] create FAILED:`, error.message);
            throw new Error(`Error al crear ${tableName}: ${error.message}`);
        }

        // Return ONLY the authoritative row confirmed by PostgreSQL.
        return mapToDomain(created as unknown as TPersistence) as TDomain;
    };

    /**
     * Update existing record.
     * Online-only: fetches the current row from the server, merges, and
     * persists. Zero local mutations, zero rollback hacks.
     */
    const update = async (id: string, updateData: Partial<TDomain>): Promise<TDomain | null> => {
        requireOnlineClient('update');

        // Server is the source of truth for the current row (guarantees
        // store_id and all fields are valid, avoiding RLS issues).
        const currentDomain = await getById(id);
        if (!currentDomain) return null;

        // Merge: updateData fields override current, preserving all fields
        // not included in updateData.
        const updatedDomain = { ...currentDomain, ...updateData };

        let payload: TPersistence;
        if (mappers) {
            payload = mappers.toPersistence(updatedDomain);
        } else {
            payload = updatedDomain as unknown as TPersistence;
        }

        const supabase = requireOnlineClient('update');
        const { data: updated, error } = await supabase
            .from(tableName)
            .update(payload)
            .eq('id', id)
            .select()
            .single();

        if (error) {
            logger.error(`[SupabaseRepo:${tableName}] update FAILED:`, error.message);
            throw new Error(`Error al actualizar ${tableName}: ${error.message}`);
        }

        return mapToDomain(updated as unknown as TPersistence) as TDomain;
    };

    /**
     * Delete record.
     * Online-only: errors are thrown, never returned as a silent `false`
     * nor as a phantom offline success.
     */
    const deleteRecord = async (id: string): Promise<boolean> => {
        const supabase = requireOnlineClient('delete');

        const { error } = await supabase
            .from(tableName)
            .delete()
            .eq('id', id);

        if (error) {
            logger.error(`[SupabaseRepo:${tableName}] delete FAILED:`, error.message);
            throw new Error(`Error al eliminar en ${tableName}: ${error.message}`);
        }

        return true;
    };

    return {
        getAll,
        getById,
        create,
        update,
        delete: deleteRecord,
    };
}

export default createSupabaseRepository;