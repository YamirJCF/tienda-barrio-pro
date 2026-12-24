/**
 * Cash Repository
 * WO-003 T3.1: Cash Control Repository
 * WO-FE-008: Refactored for Schema v2 (cash_sessions, RPCs)
 * 
 * Handles interaction with 'cash_sessions'
 * Uses RPC `abrir_caja` and `cerrar_caja` for atomic operations
 *
 * @module data/repositories/cashRepository
 */

import { Decimal } from 'decimal.js';
import type { CashTransaction } from '../../types';

import { getSupabaseClient, isSupabaseConfigured, requireSupabase } from '../supabaseClient';
import { logger } from '../../utils/logger';
import { extractRpcErrorCode, isRpcErrorCode } from '../../utils/rpcError';
import { Database } from '../../types/database.types';

// Map to cash_movements (generated types)
type CashMovementRow = Database['public']['Tables']['cash_movements']['Row'];

/** Payload shape of the abrir_caja / cerrar_caja RPCs (Returns: Json). */
interface CashOperationResultData {
    success?: boolean;
    code?: string;
    message?: string;
    error?: string;
    session_id?: string;
    opened_by?: string;
    opened_by_name?: string;
    opened_by_role?: string;
    opened_at?: string;
    attempts_used?: number;
    attempts_remaining?: number;
    closed_at?: string;
    closing_attempts?: number;
    sealed_with_alert?: boolean;
    closed_by_name?: string;
    closed_by_role?: string;
    expected_efectivo?: number;
    actual_efectivo?: number;
    difference?: number;
    data?: CashOperationResultData;
}

/** Row shape of get_active_cash_session (camelCase JSON result). */
interface RawActiveCashSessionResult {
    isOpen?: boolean;
    openedBy?: string;
    openedByName?: string;
    openedByRole?: string;
    openedAt?: string;
    openingAmount?: number | string;
    sessionId?: string;
    closingAttempts?: number;
    isExpired24h?: boolean;
    lifecycleState?: 'open' | 'Expirado/Bloqueado' | 'closed';
    adminExpectedSummary?: {
        efectivo?: number | string;
        nequi?: number | string;
        llave_bre?: number | string;
    } | null;
    pendingForcedSession?: StoreCashStatus['pendingForcedSession'];
}

/** Raw row shape returned by rpc_obtener_turnos_forzados_pendientes. */
interface RawPendingForcedSessionRow {
    id: string;
    opened_at: string;
    opened_by_name?: string | null;
    opened_by_role?: string | null;
    opening_balance?: number | string | null;
    expected_efectivo?: number | string | null;
    nequi_summary?: number | string | null;
    llave_bre_summary?: number | string | null;
    is_opened_by_other?: boolean | null;
}

/** Raw JSON payload returned by rpc_registrar_gasto_v2 (Returns: Json). */
interface RawRegistrarGastoV2Result {
    success?: boolean;
    error?: string;
    message?: string;
    code?: string;
    data?: unknown;
}

// Interface adapted to what the UI Store expects, but mapped to DB
export interface CashControlEvent {
    id?: string; // Session ID (for close) or Generated ID
    store_id: string;
    type: 'open' | 'close';
    amount_declared: number;
    declared_nequi?: number;
    declared_llave_bre?: number;
    amount_expected?: number;
    difference?: number;
    authorized_by_id?: string; // Actor ID
    authorized_by_name: string;
    authorized_by_type: 'admin' | 'employee';
    created_at?: string;
}

export interface AdminExpectedCashSummary {
    efectivo: number;
    nequi: number;
    llave_bre: number;
}

export interface StoreCashStatus {
    isOpen: boolean;
    openingAmount: number;
    lastEvent?: CashControlEvent;
    sessionId?: string;
    openedByName?: string;
    openedByRole?: string;
    closingAttempts?: number;
    isExpired24h?: boolean;
    lifecycleState?: 'open' | 'Expirado/Bloqueado' | 'closed';
    adminExpectedSummary?: AdminExpectedCashSummary | null;
    pendingForcedSession?: {
        sessionId: string;
        openedBy?: string;
        openedByName?: string;
        openedByRole?: string;
        openedAt: string;
        closingAttempts?: number;
        lifecycleState?: string;
    } | null;
}

export type OwnShiftPaymentMethodFilter =
    | 'all'
    | 'efectivo'
    | 'digitales'
    | 'nequi'
    | 'llave_bre'
    | 'fiado'
    | 'consumo_personal';

export interface OwnShiftMovement {
    id: string;
    source: 'sale' | 'expense' | 'payment' | 'refund' | 'personal_withdrawal';
    payment_method: 'efectivo' | 'nequi' | 'llave_bre' | 'fiado' | 'consumo_personal';
    amount: number;
    description: string;
    category?: string | null;
    created_at: string;
    actor_name: string;
    actor_role: 'owner' | 'manager' | 'employee';
    ticket_number?: number | null;
    voucher_ref?: string | null;
}

export interface OwnShiftMovementsResponse {
    data: OwnShiftMovement[];
    count: number;
    has_open_shift: boolean;
    shift_id: string | null;
    shift_opened_at: string | null;
}

export interface MultichannelCashHistoryItem {
    id: string;
    session_id: string;
    movement_type: 'ingreso' | 'gasto' | 'pago_proveedor' | 'reembolso';
    origin_type: 'venta' | 'abono' | 'gasto_opex' | 'abono_proveedor' | 'reembolso';
    amount: number;
    payment_method: 'efectivo' | 'nequi' | 'llave_bre';
    description: string;
    category?: string | null;
    voucher_ref?: string | null;
    sale_id?: string | null;
    ticket_number?: number | null;
    actor_name: string;
    actor_role: string;
    created_at: string;
}

export interface ShiftForensicReport {
    session: {
        id: string;
        store_id: string;
        status: string;
        forced_close: boolean;
        forced_close_without_count: boolean;
        closing_attempts: number;
        opened_at: string;
        closed_at: string | null;
        opened_by_name: string;
        opened_by_role: string;
        closed_by_name: string | null;
        closed_by_role: string | null;
        opening_balance: number;
        expected_balance: number | null;
        actual_balance: number | null;
        difference: number | null;
    };
    financial_summary: {
        total_sales_cash: number;
        total_sales_nequi: number;
        total_sales_llave_bre: number;
        total_sales_transfer: number;
        total_credit_sales: number;
        total_client_abonos: number;
        total_opex_expenses: number;
        total_refunds: number;
        total_supplier_payments: number;
        net_cash_flow: number;
    };
    movements: Array<{
        id: string;
        movement_type: string;
        payment_method: 'efectivo' | 'nequi' | 'llave_bre';
        category?: string | null;
        voucher_ref?: string | null;
        amount: number;
        description: string;
        actor_name: string;
        actor_role: string;
        created_at: string;
    }>;
    operational_noise: {
        voided_sales: Array<{
            sale_id: string;
            ticket_number: number;
            total: number;
            payment_method: string;
            void_reason: string;
            voided_by_name: string;
            voided_by_role: string;
            voided_at: string | null;
        }>;
        security_alerts: Array<{
            id: string;
            event_type: string;
            severity: string;
            actor_name: string;
            actor_role: string;
            created_at: string;
            metadata: Record<string, unknown>;
        }>;
    };
}

export interface SessionOpexExpense {
    id: string;
    amount: number;
    description: string;
    category: string;
    payment_method: 'efectivo' | 'nequi' | 'llave_bre';
    voucher_ref?: string | null;
    actor_name: string;
    actor_role: string;
    created_at: string;
}

export interface SessionOpexExpensesResponse {
    success: boolean;
    session_id: string;
    session_status: 'open' | 'closed' | string;
    total_opex_expenses: number;
    count: number;
    data: SessionOpexExpense[];
}

export interface PendingForcedSessionDTO {
    id: string;
    openedAt: string;
    openedByName?: string;
    openedByRole?: string;
    openingBalance?: number;
    expectedEfectivo?: number;
    nequiSummary?: number;
    llaveBreSummary?: number;
    isOpenedByOther?: boolean;
    channels: string[];
}

export interface CashRepository {
    getStoreStatus(storeId: string): Promise<StoreCashStatus>;
    registerEvent(event: CashControlEvent): Promise<{ success: boolean; data?: CashOperationResultData; error?: string; code?: string }>;
    getSessionTransactions(sessionId: string): Promise<CashTransaction[]>;
    getSessionOpexExpenses(sessionId: string): Promise<SessionOpexExpensesResponse>;
    addMovement(transaction: CashTransaction, sessionId: string): Promise<{ success: boolean; data?: unknown; error?: string; code?: string }>;
    getPendingForcedSessions(storeId?: string): Promise<PendingForcedSessionDTO[]>;
    reconcileForcedSession(sessionId: string, employeeId: string, actualBalance: number, notes?: string): Promise<void>;
    getOwnShiftMovements(
        storeId: string,
        paymentMethod?: OwnShiftPaymentMethodFilter,
        limit?: number,
        offset?: number
    ): Promise<OwnShiftMovementsResponse>;
    getMultichannelCashHistory(params: {
        storeId: string;
        sessionId?: string;
        paymentMethod?: 'all' | 'efectivo' | 'digitales' | 'nequi' | 'llave_bre';
        startDate?: string;
        endDate?: string;
        limit?: number;
        offset?: number;
    }): Promise<{ data: MultichannelCashHistoryItem[]; count: number }>;
    getShiftForensicReport(sessionId: string): Promise<ShiftForensicReport>;
    isAvailable(): boolean;
    checkAndForceCloseShifts(): Promise<void>;
}

export const cashRepository: CashRepository = {

    /**
     * Check if store is currently open by querying active cash_sessions
     */
    async getStoreStatus(storeId: string): Promise<StoreCashStatus> {
        const isOnline = navigator.onLine && isSupabaseConfigured();

        // Default closed state
        const status: StoreCashStatus = {
            isOpen: false,
            openingAmount: 0,
            lastEvent: undefined,
            sessionId: undefined,
            pendingForcedSession: null,
        };

        // 1. Try Online via RPC (Regla 3: Cero fallbacks silenciosos a query parcial ni localStorage cuando está online)
        if (isOnline) {
            const supabase = getSupabaseClient()!;
            const { data, error } = await supabase.rpc('get_active_cash_session', { p_store_id: storeId });

            if (error) {
                logger.error('[CashRepo] get_active_cash_session RPC failed online:', error);
                throw new Error(error.message || 'Error consultando estado de caja en servidor');
            }

            if (data) {
                const result = data as unknown as RawActiveCashSessionResult;
                if (result.isOpen) {
                    const isAdminOpener = result.openedByRole === 'owner' || result.openedByRole === 'manager';
                    status.isOpen = true;
                    status.openingAmount = Number(result.openingAmount);
                    status.sessionId = result.sessionId;
                    status.openedByName = result.openedByName;
                    status.openedByRole = result.openedByRole;
                    status.closingAttempts = Number(result.closingAttempts ?? 0);
                    status.isExpired24h = Boolean(result.isExpired24h);
                    status.lifecycleState = result.lifecycleState || (status.isExpired24h ? 'Expirado/Bloqueado' : 'open');
                    if (result.adminExpectedSummary && typeof result.adminExpectedSummary === 'object') {
                        status.adminExpectedSummary = {
                            efectivo: Number(result.adminExpectedSummary.efectivo ?? 0),
                            nequi: Number(result.adminExpectedSummary.nequi ?? 0),
                            llave_bre: Number(result.adminExpectedSummary.llave_bre ?? 0),
                        };
                    } else {
                        status.adminExpectedSummary = null;
                    }
                    status.lastEvent = {
                        id: result.sessionId,
                        store_id: storeId,
                        type: 'open',
                        amount_declared: Number(result.openingAmount),
                        authorized_by_name: result.openedByName || 'Usuario',
                        authorized_by_type: isAdminOpener ? 'admin' : 'employee',
                        authorized_by_id: result.openedBy,
                        created_at: result.openedAt
                    };
                    return status;
                } else {
                    status.pendingForcedSession = result.pendingForcedSession ?? null;
                    return status;
                }
            }

            return status;
        }

        // 2. OFFLINE: fail-closed — el backend es la única autoridad del
        // estado de caja. Se prohíbe leer la clave global no particionada
        // 'tienda-store-status' (fuga multi-tenant y estado fantasma).
        throw new Error('OFFLINE_NOT_ALLOWED: Consultar el estado de caja requiere conexión en línea.');
    },

    /**
     * Register an Open or Close event
     */
    async registerEvent(event: CashControlEvent): Promise<{ success: boolean; data?: CashOperationResultData; error?: string; code?: string }> {
        if (!event.store_id || event.store_id.trim() === '') {
            const errorMsg = 'Cannot register CashEvent without valid store_id. This would fail RLS policies.';
            console.error('🚫 [CashRepo] RLSViolationError:', errorMsg);
            return { success: false, error: errorMsg };
        }

        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!uuidRegex.test(event.store_id)) {
            const errorMsg = `Invalid UUID format for store_id: "${event.store_id}"`;
            console.error('🚫 [CashRepo] ValidationError:', errorMsg);
            return { success: false, error: errorMsg };
        }

        if (!navigator.onLine) {
            logger.warn('[CashRepo] Cash operation blocked - requires connection');
            return {
                success: false,
                error: 'Abrir o cerrar caja requiere conexión a internet'
            };
        }

        const isOnline = navigator.onLine && isSupabaseConfigured();

        if (isOnline) {
            const supabase = getSupabaseClient()!;
            try {
                let rpcResult: { data: unknown; error: { message?: string } | null };

                if (event.type === 'open') {
                    if (event.authorized_by_id && !uuidRegex.test(event.authorized_by_id)) {
                        return {
                            success: false,
                            error: `Invalid Employee UUID: ${event.authorized_by_id}. (Check AuthStore prefixes)`
                        };
                    }

                    rpcResult = await supabase.rpc('abrir_caja', {
                        p_store_id: event.store_id,
                        p_employee_id: event.authorized_by_id,
                        p_opening_balance: event.amount_declared
                    });
                } else if (event.type === 'close') {
                    if (!event.id) {
                        return { success: false, error: "Session ID required for closing" };
                    }
                    rpcResult = await supabase.rpc('cerrar_caja', {
                        p_session_id: event.id,
                        p_employee_id: event.authorized_by_id ?? null,
                        p_actual_balance: event.amount_declared,
                        p_declared_nequi: event.declared_nequi ?? 0,
                        p_declared_llave_bre: event.declared_llave_bre ?? 0
                    });
                } else {
                    return { success: false, error: "Invalid event type" };
                }

                const { data, error } = rpcResult;

                if (error) {
                    logger.error('[CashRepo] RPC error', error);
                    const msg = error.message || '';

                    // Transacción dedicada para persistir rechazo por propiedad estricta tras rollback de RPC
                    if (msg.includes('SHIFT_OWNERSHIP_VIOLATION')) {
                        await Promise.allSettled([
                            supabase.rpc('rpc_log_security_event', {
                                p_event_type: 'UNAUTHORIZED_SHIFT_CLOSE',
                                p_store_id: event.store_id,
                                p_metadata: {
                                    session_id: event.id,
                                    reason: msg
                                }
                            })
                        ]);
                        return { success: false, code: 'SHIFT_OWNERSHIP_VIOLATION', error: msg };
                    }

                    if (!msg.includes('FetchError')) {
                        return { success: false, error: msg };
                    }
                } else {
                    const response = data as CashOperationResultData;
                    if (response?.success) {
                        return { success: true, data: response };
                    } else {
                        return {
                            success: false,
                            code: response?.code,
                            data: response,
                            error: response?.message || response?.error || 'Operation failed'
                        };
                    }
                }

            } catch (e: unknown) {
                logger.error('[CashRepo] RPC exception', e);
                const errObj = e as { message?: string } | null | undefined;
                return { success: false, error: errObj?.message || 'Error al procesar operación de caja' };
            }
        }

        return { success: false, error: 'Error al procesar operación de caja' };
    },

    /**
     * Get transactions for a specific session
     */
    async getSessionTransactions(sessionId: string): Promise<CashTransaction[]> {
        const supabase = getSupabaseClient()!;
        const { data, error } = await supabase
            .from('cash_movements')
            .select('*')
            .eq('session_id', sessionId)
            .order('created_at', { ascending: true });

        if (error) {
            logger.error('[CashRepo] Fetch transactions error', error);
            throw new Error(error.message || 'Error consultando movimientos de la sesión');
        }

        return (data || []).map((row: CashMovementRow) => ({
            id: row.id,
            type: row.movement_type === 'ingreso' ? 'income' : 'expense',
            movementType: row.movement_type,
            amount: new Decimal(row.amount),
            description: row.description,
            timestamp: row.created_at,
            relatedSaleId: row.sale_id as string,
            paymentMethod: row.payment_method || 'efectivo',
            category: row.category || 'General',
            voucherRef: row.voucher_ref ?? null,
            actorName: row.actor_name ?? null,
            actorRole: row.actor_role ?? null,
        }));
    },

    /**
     * Get authoritative OPEX expenses Read Model for a specific session (Admin-only)
     */
    async getSessionOpexExpenses(sessionId: string): Promise<SessionOpexExpensesResponse> {
        const supabase = requireSupabase();
        const { data, error } = await supabase.rpc('rpc_obtener_gastos_turno', {
            p_session_id: sessionId,
        });

        if (error) {
            logger.error('[CashRepo] rpc_obtener_gastos_turno failed:', error);
            if (isRpcErrorCode(error, 'ADMIN_ONLY_ACTION', '42501')) {
                throw new Error('ADMIN_ONLY_ACTION: Solo el Administrador puede consultar gastos OPEX.');
            }
            throw new Error(error.message || 'Error consultando gastos OPEX del turno');
        }

        const payload = (data || {}) as Partial<SessionOpexExpensesResponse>;
        if (!payload.success) {
            throw new Error('Respuesta inválida del servidor al consultar gastos OPEX');
        }

        return {
            success: true,
            session_id: payload.session_id || sessionId,
            session_status: payload.session_status || 'open',
            total_opex_expenses: Number(payload.total_opex_expenses ?? 0),
            count: Number(payload.count ?? 0),
            data: Array.isArray(payload.data) ? payload.data : [],
        };
    },

    /**
     * Add a manual movement (expense or income)
     */
    async addMovement(transaction: CashTransaction, sessionId: string): Promise<{ success: boolean; data?: unknown; error?: string; code?: string }> {
        const extractRpcCode = (message?: string, sqlCode?: string): string | undefined => {
            if (sqlCode === '42501') return 'ADMIN_ONLY_ACTION';
            return extractRpcErrorCode({ message, code: sqlCode });
        };

        const supabase = getSupabaseClient()!;
        try {
            if (transaction.type === 'expense') {
                const { data, error } = await supabase.rpc('rpc_registrar_gasto_v2', {
                    p_session_id: sessionId,
                    p_amount: transaction.amount.toNumber(),
                    p_description: transaction.description,
                    p_category: transaction.category || 'Servicios',
                    p_payment_method: transaction.paymentMethod || 'efectivo',
                    p_voucher_ref: transaction.voucherRef || undefined
                });

                if (error) {
                    return {
                        success: false,
                        error: error.message,
                        code: extractRpcCode(error.message, error.code),
                    };
                }
                const res = data as unknown as RawRegistrarGastoV2Result;
                if (res && res.success === false) {
                    const errMsg = res.error || res.message || 'Error al registrar gasto';
                    return {
                        success: false,
                        data: res.data,
                        error: errMsg,
                        code: res.code || extractRpcCode(errMsg),
                    };
                }
                return { success: true, data: res?.data ?? res };
            }

            const movementType = 'ingreso';

            const { error } = await supabase
                .from('cash_movements')
                .insert({
                    session_id: sessionId,
                    movement_type: movementType,
                    amount: transaction.amount.toNumber(),
                    description: transaction.description,
                    created_at: transaction.timestamp,
                    sale_id: transaction.relatedSaleId || null
                });

            if (error) {
                return {
                    success: false,
                    error: error.message,
                    code: extractRpcCode(error.message, error.code),
                };
            }
            return { success: true };
        } catch (e: unknown) {
            const errObj = e as { message?: string; code?: string } | null | undefined;
            return {
                success: false,
                error: errObj?.message || 'Error al registrar movimiento',
                code: extractRpcCode(errObj?.message, errObj?.code),
            };
        }
    },

    async getPendingForcedSessions(storeId?: string): Promise<PendingForcedSessionDTO[]> {
        const supabase = requireSupabase();
        if (!storeId) {
            return [];
        }

        const { data, error } = await supabase.rpc('rpc_obtener_turnos_forzados_pendientes', {
            p_store_id: storeId,
        });

        if (error) throw error;

        const pendingPayload = (data || {}) as { data?: RawPendingForcedSessionRow[] };
        const rows = Array.isArray(pendingPayload.data) ? pendingPayload.data : [];
        return rows.map((s: RawPendingForcedSessionRow) => ({
            id: s.id,
            openedAt: s.opened_at,
            openedByName: s.opened_by_name || 'Usuario',
            openedByRole: s.opened_by_role || 'employee',
            openingBalance: Number(s.opening_balance ?? 0),
            expectedEfectivo: Number(s.expected_efectivo ?? 0),
            nequiSummary: Number(s.nequi_summary ?? 0),
            llaveBreSummary: Number(s.llave_bre_summary ?? 0),
            isOpenedByOther: Boolean(s.is_opened_by_other),
            channels: ['efectivo'],
        }));
    },

    async reconcileForcedSession(sessionId: string, employeeId: string, actualBalance: number, notes?: string): Promise<void> {
        const supabase = requireSupabase();
        const rpcPayload: Record<string, unknown> = {
            p_session_id: sessionId,
            p_employee_id: employeeId,
            p_actual_balance: actualBalance,
        };
        if (notes && notes.trim().length > 0) {
            rpcPayload.p_notes = notes.trim();
        }

        const { data, error } = await supabase.rpc('rpc_reconciliar_cierre_forzado', rpcPayload);

        if (error) throw error;
        const reconcileResult = data as unknown as { success?: boolean } | null;
        if (!reconcileResult?.success) throw new Error('RECONCILIATION_FAILED');
    },

    async getOwnShiftMovements(
        storeId: string,
        paymentMethod: OwnShiftPaymentMethodFilter = 'all',
        limit = 50,
        offset = 0
    ): Promise<OwnShiftMovementsResponse> {
        const supabase = requireSupabase();
        const { data, error } = await supabase.rpc('rpc_obtener_mis_movimientos_turno', {
            p_store_id: storeId,
            p_payment_method: paymentMethod,
            p_limit: limit,
            p_offset: offset,
        });

        if (error) {
            logger.error('[CashRepo] rpc_obtener_mis_movimientos_turno failed:', error);
            throw new Error(error.message || 'Error consultando tus movimientos del turno actual');
        }

        const payload = (data || {}) as Partial<OwnShiftMovementsResponse>;
        return {
            data: Array.isArray(payload.data) ? payload.data : [],
            count: Number(payload.count ?? 0),
            has_open_shift: Boolean(payload.has_open_shift),
            shift_id: payload.shift_id ?? null,
            shift_opened_at: payload.shift_opened_at ?? null,
        };
    },

    async getMultichannelCashHistory(params): Promise<{ data: MultichannelCashHistoryItem[]; count: number }> {
        const supabase = requireSupabase();
        const { data, error } = await supabase.rpc('rpc_obtener_historial_caja_multicanal', {
            p_store_id: params.storeId,
            p_session_id: params.sessionId || undefined,
            p_payment_method: params.paymentMethod || 'all',
            p_start_date: params.startDate || undefined,
            p_end_date: params.endDate || undefined,
            p_limit: params.limit ?? 50,
            p_offset: params.offset ?? 0,
        });

        if (error) {
            logger.error('[CashRepo] rpc_obtener_historial_caja_multicanal failed:', error);
            if (isRpcErrorCode(error, 'ADMIN_ONLY_ACTION', '42501')) {
                throw new Error('ADMIN_ONLY_ACTION: Acceso exclusivo del Administrador.');
            }
            throw new Error(error.message || 'Error consultando movimientos multicanal');
        }

        const payload = (data || {}) as { data?: MultichannelCashHistoryItem[]; count?: number };
        return {
            data: Array.isArray(payload.data) ? payload.data : [],
            count: Number(payload.count ?? 0),
        };
    },

    async getShiftForensicReport(sessionId: string): Promise<ShiftForensicReport> {
        const supabase = requireSupabase();
        const { data, error } = await supabase.rpc('rpc_get_comprehensive_shift_report', {
            p_session_id: sessionId,
        });

        if (error) {
            logger.error('[CashRepo] rpc_get_comprehensive_shift_report failed:', error);
            if (isRpcErrorCode(error, 'ADMIN_ONLY_ACTION', '42501')) {
                throw new Error('ADMIN_ONLY_ACTION: Acceso exclusivo del Administrador.');
            }
            throw new Error(error.message || 'Error cargando expediente forense del turno');
        }

        const payload = data as { success?: boolean; data?: ShiftForensicReport };
        if (!payload?.success || !payload.data) {
            throw new Error('Respuesta inválida del reporte forense de turno');
        }

        return payload.data;
    },

    isAvailable(): boolean {
        return isSupabaseConfigured();
    },

    async checkAndForceCloseShifts(): Promise<void> {
        const supabase = requireSupabase();
        const { error } = await supabase.rpc('rpc_check_and_force_close_shifts');
        if (error) {
            throw error;
        }
    }
};

export default cashRepository;
