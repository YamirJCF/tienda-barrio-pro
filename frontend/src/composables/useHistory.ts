import { ref, computed } from 'vue';
import { useAuthStore } from '../stores/auth';
import { auditRepository, AUDIT_EVENT_CATALOG, type AuditSeverity, type EvidenceHubDomain } from '../data/repositories/auditRepository';
import { expenseRepository } from '../data/repositories/expenseRepository';
import { historyRepository } from '../data/repositories/historyRepository';
import { logger } from '../utils/logger';
import { isRpcErrorCode } from '../utils/rpcError';
import { formatCurrency } from '../utils/currency';
import { parseHistoryShortcuts, type EmployeeRef } from '../utils/historyShortcutParser';
import type { HistoryType, DatePreset } from '../types';

// PLAN_DECISION_3: tipos consolidados en la capa base; re-export para importadores existentes
export type { HistoryType, DatePreset };

export interface HistoryItem {
    id: string;
    type: HistoryType;
    title: string;
    subtitle: string;
    date: string;
    amount?: number;
    amountFormatted?: string;
    user: string;
    icon: string;
    colorClass: string;
    badge?: { text: string; color: string };
    metadata?: any;
}

export interface HistorySummary {
    totalAmount?: number;
    count: number;
    label: string;
}

function toBogotaDateStr(d: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bogota',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(d);
}

function shiftBogotaDays(dateStr: string, deltaDays: number): string {
    const [year, month, day] = dateStr.split('-').map(Number);
    const utcDate = new Date(Date.UTC(year, month - 1, day + deltaDays));
    return utcDate.toISOString().slice(0, 10);
}

/**
 * Returns {start, end} date strings in America/Bogota for a given preset.
 * For 'custom', uses externally provided dates.
 */
function getDateRange(preset: DatePreset, customStart?: string, customEnd?: string): { start: string; end: string } {
    const todayStr = toBogotaDateStr(new Date());

    switch (preset) {
        case 'today':
            return { start: todayStr, end: todayStr };
        case 'yesterday': {
            const yesterdayStr = shiftBogotaDays(todayStr, -1);
            return { start: yesterdayStr, end: yesterdayStr };
        }
        case 'week':
            return { start: shiftBogotaDays(todayStr, -7), end: todayStr };
        case 'month':
            return { start: shiftBogotaDays(todayStr, -30), end: todayStr };
        case 'custom': {
            return {
                start: customStart || todayStr,
                end: customEnd || todayStr
            };
        }
    }
}

function isDateWithinRange(dateStr?: string, startStr?: string, endStr?: string): boolean {
    if (!dateStr || !startStr || !endStr) return true;
    const itemDate = dateStr.includes('T') && !Number.isNaN(new Date(dateStr).getTime())
        ? toBogotaDateStr(new Date(dateStr))
        : dateStr.slice(0, 10);
    return itemDate >= startStr && itemDate <= endStr;
}

function mapHistoryRpcError(err: any, fallback: string): string {
    const raw = String(err?.message || err || '');
    if (raw.includes('ADMIN_ONLY_ACTION') || err?.code === '42501') {
        return 'Acceso exclusivo del Administrador.';
    }
    return raw || fallback;
}

export function useHistory() {
    const authStore = useAuthStore();
    const isLoading = ref(false);
    const items = ref<HistoryItem[]>([]);
    const error = ref<string | null>(null);

    // Filters (FRD-005 Regla 6: Por defecto muestra los últimos 7 días)
    const currentType = ref<HistoryType>('sales');
    const dateFilter = ref<DatePreset>('week');
    const employeeFilter = ref<string | null>(null); // UUID or null for all
    const eventTypeFilter = ref<string>('all');
    const paymentMethodFilter = ref<string>('all'); // 'all', 'efectivo', 'digital', 'nequi', 'llave_bre'
    const auditDomainFilter = ref<EvidenceHubDomain>('todos');
    const auditSeverityFilter = ref<'all' | AuditSeverity>('all');

    // Custom date range
    const customStartDate = ref<string>('');
    const customEndDate = ref<string>('');

    // Search
    const searchQuery = ref<string>('');

    // Filtered items — client-side search and filters over loaded data
    const filteredItems = computed<HistoryItem[]>(() => {
        let result = items.value;

        // Apply employee filter
        if (employeeFilter.value) {
            const empId = employeeFilter.value;
            result = result.filter(item => {
                const m = item.metadata || {};
                if (m.employee_id === empId || m.cashier_id === empId || m.user_id === empId || m.created_by === empId || m.actor_id === empId) {
                    return true;
                }
                if (item.user && item.user.toLowerCase().includes(empId.toLowerCase())) {
                    return true;
                }
                return false;
            });
        }

        // Apply event type filter
        if (eventTypeFilter.value && eventTypeFilter.value.toLowerCase() !== 'all') {
            const ef = eventTypeFilter.value.toLowerCase();
            result = result.filter(item => {
                const m = item.metadata || {};
                const et = (m.event_type || m.transaction_type || '').toLowerCase();

                // Sales
                if (currentType.value === 'sales') {
                    if (ef === 'cancellations' || ef === 'anulaciones') return Boolean(m.is_voided);
                    if (ef === 'creations' || ef === 'creaciones') return !m.is_voided;
                }

                // Inventory / Compras
                if (currentType.value === 'inventory') {
                    if (ef === 'entries' || ef === 'entradas') return (m.quantity || 0) > 0 || et === 'entry';
                    if (ef === 'adjustments' || ef === 'ajustes') return et === 'adjustment' || et === 'ajuste';
                }

                // Cash
                if (currentType.value === 'cash') {
                    return et.includes(ef);
                }

                // Audit
                if (currentType.value === 'audit') {
                    return et.includes(ef) || (item.title && item.title.toLowerCase().includes(ef));
                }

                return et === ef;
            });
        }

        // Apply payment method filter (Multichannel - FRD-021)
        if (paymentMethodFilter.value && paymentMethodFilter.value.toLowerCase() !== 'all') {
            const pmKey = paymentMethodFilter.value.toLowerCase();
            result = result.filter(item => {
                const m = item.metadata;
                if (!m) return false;
                
                const pm = (m.payment_method || m.payment_type || '').toLowerCase();
                if (!pm) return false;

                if (pmKey === 'digital') {
                    return pm === 'nequi' || pm === 'llave_bre' || pm === 'digital';
                }
                
                return pm === pmKey;
            });
        }

        // Apply free text search
        const q = searchQuery.value.trim().toLowerCase();
        if (!q) return result;

        return result.filter(item => {
            if (item.title.toLowerCase().includes(q)) return true;
            if (item.subtitle.toLowerCase().includes(q)) return true;
            if (item.user.toLowerCase().includes(q)) return true;

            const m = item.metadata;
            if (!m) return false;

            if (m.client_name && String(m.client_name).toLowerCase().includes(q)) return true;
            if (m.product_name && String(m.product_name).toLowerCase().includes(q)) return true;
            if (m.supplier_name && String(m.supplier_name).toLowerCase().includes(q)) return true;
            if (m.ticket_number && String(m.ticket_number).includes(q)) return true;
            if (m.payment_method && String(m.payment_method).toLowerCase().includes(q)) return true;

            return false;
        });
    });

    // Summary — cumple SPEC-010/011 (no suma montos financieros en frontend)
    const summary = computed<HistorySummary>(() => {
        const labels: Record<HistoryType, string> = {
            sales: 'Total Ventas',
            cash: 'Sesiones',
            audit: 'Eventos',
            inventory: 'Entradas',
            expenses: 'Total Gastos',
            prices: 'Cambios',
            credits: 'Movimientos'
        };
        return {
            count: filteredItems.value.length,
            label: labels[currentType.value] || 'Total'
        };
    });

    const activeDateLabel = computed<string>(() => {
        switch (dateFilter.value) {
            case 'today': return 'Hoy';
            case 'yesterday': return 'Ayer';
            case 'week': return 'Últimos 7 días';
            case 'month': return 'Últimos 30 días';
            case 'custom': return `${customStartDate.value || '...'} a ${customEndDate.value || '...'}`;
            default: return 'Período';
        }
    });

    const hasActiveFilters = computed<boolean>(() => {
        return (
            dateFilter.value !== 'week' ||
            paymentMethodFilter.value.toLowerCase() !== 'all' ||
            eventTypeFilter.value.toLowerCase() !== 'all' ||
            auditDomainFilter.value !== 'todos' ||
            auditSeverityFilter.value !== 'all' ||
            employeeFilter.value !== null ||
            searchQuery.value.trim().length > 0
        );
    });

    const setCustomDateRange = async (start: string, end: string) => {
        customStartDate.value = start;
        customEndDate.value = end;
        dateFilter.value = 'custom';
        await fetchHistory();
    };

    const resetFilters = async () => {
        searchQuery.value = '';
        paymentMethodFilter.value = 'all';
        eventTypeFilter.value = 'all';
        auditDomainFilter.value = 'todos';
        auditSeverityFilter.value = 'all';
        employeeFilter.value = null;
        customStartDate.value = '';
        customEndDate.value = '';
        if (dateFilter.value !== 'week') {
            dateFilter.value = 'week';
            await fetchHistory();
        } else if (currentType.value === 'audit') {
            await fetchHistory('audit');
        }
    };

    const applyShortcutQuery = async (rawQuery: string, employees?: EmployeeRef[]) => {
        const { freeText, patches, matchedCount } = parseHistoryShortcuts(rawQuery, employees);
        let needsRefetch = false;

        if (patches.domain && patches.domain !== currentType.value) {
            currentType.value = patches.domain;
            needsRefetch = true;
        }
        if (patches.datePreset && patches.datePreset !== dateFilter.value) {
            dateFilter.value = patches.datePreset;
            needsRefetch = true;
        }
        if (patches.paymentMethod) {
            paymentMethodFilter.value = patches.paymentMethod;
        }
        if (patches.eventType) {
            eventTypeFilter.value = patches.eventType;
        }
        if (patches.employeeId !== undefined) {
            employeeFilter.value = patches.employeeId;
        }

        if (needsRefetch) {
            await fetchHistory();
        }

        searchQuery.value = freeText;

        return { matchedCount, freeText };
    };

    const fetchHistory = async (type?: HistoryType, preset?: DatePreset) => {
        if (!authStore.currentStore) return;

        if (type && type !== currentType.value) {
            currentType.value = type;
            eventTypeFilter.value = 'all'; // reset event filter on type change
        }
        if (preset) dateFilter.value = preset;

        // Clear search when switching type/period
        searchQuery.value = '';

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            isLoading.value = false;
            items.value = [];
            error.value = 'Sin conexión a internet. El historial de auditoría requiere conexión en línea.';
            return;
        }

        isLoading.value = true;
        error.value = null;
        items.value = [];

        const storeId = authStore.currentStore.id;

        try {
            switch (currentType.value) {
                case 'sales':
                    await fetchSalesLogs(storeId);
                    break;
                case 'cash':
                    await fetchCashLogs(storeId);
                    break;
                case 'inventory':
                    await fetchInventoryLogs(storeId);
                    break;
                case 'audit':
                    await fetchAuditLogs(storeId);
                    break;
                case 'prices':
                    await fetchPriceLogs(storeId);
                    break;
                case 'expenses':
                    await fetchExpenseLogs(storeId);
                    break;
                case 'credits':
                    await fetchCreditLogs(storeId);
                    break;
                default:
                    items.value = [];
            }
        } catch (e: any) {
            logger.error('[useHistory] Error fetching', e);
            const raw = String(e?.message || '');
            error.value = raw.includes('ADMIN_ONLY_ACTION')
                ? 'Acceso exclusivo del Administrador.'
                : (raw || 'Error al cargar el historial');
        } finally {
            isLoading.value = false;
        }
    };

    const fetchAllHistory = async (preset?: DatePreset) => {
        if (!authStore.currentStore) return;
        if (preset) dateFilter.value = preset;

        searchQuery.value = '';

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            isLoading.value = false;
            items.value = [];
            error.value = 'Sin conexión a internet. El historial de auditoría requiere conexión en línea.';
            return;
        }

        isLoading.value = true;
        error.value = null;
        items.value = [];

        const storeId = authStore.currentStore.id;
        const collected: HistoryItem[] = [];
        const errors: string[] = [];

        const runCollector = async (fn: (sid: string) => Promise<void>) => {
            items.value = [];
            error.value = null;
            try {
                await fn(storeId);
                if (error.value) {
                    errors.push(error.value);
                } else {
                    collected.push(...items.value);
                }
            } catch (e: unknown) {
                const msg = e instanceof Error ? e.message : 'Error al cargar historial';
                errors.push(msg);
            }
        };

        try {
            await runCollector(fetchSalesLogs);
            await runCollector(fetchCashLogs);
            await runCollector(fetchInventoryLogs);
            await runCollector(fetchExpenseLogs);
            await runCollector(fetchCreditLogs);

            collected.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
            items.value = collected;
            error.value = collected.length === 0 && errors.length > 0 ? errors[0] : null;
        } finally {
            isLoading.value = false;
        }
    };

    // =============================================
    // Sales — via RPC get_history_ventas
    // =============================================
    const fetchSalesLogs = async (storeId: string) => {
        const { start, end } = getDateRange(dateFilter.value, customStartDate.value, customEndDate.value);
        const { offline, data: rows, error: rpcError } = await historyRepository.getSalesHistory({
            storeId,
            startDate: start,
            endDate: end,
            employeeId: employeeFilter.value || null,
        });
        if (offline) { error.value = 'Sin conexión'; return; }

        if (rpcError) {
            logger.error('[useHistory] get_history_ventas RPC error', rpcError);
            error.value = mapHistoryRpcError(rpcError, 'Error al obtener ventas');
            return;
        }

        items.value = rows.map(sale => {
            const paymentLabel: Record<string, string> = {
                'efectivo': 'Efectivo',
                'nequi': 'Nequi',
                'llave_bre': 'Llave Bre-B',
                'fiado': 'Fiado',
                'consumo_personal': 'Retiro Personal'
            };
            return {
                id: sale.id,
                type: 'sales' as HistoryType,
                title: `Venta #${sale.ticket_number}`,
                subtitle: `${sale.items_count} producto${sale.items_count !== 1 ? 's' : ''} · ${paymentLabel[sale.payment_method] || sale.payment_method}${sale.client_name ? ` · ${sale.client_name}` : ''}`,
                date: sale.created_at,
                amount: Number(sale.total),
                amountFormatted: formatCurrency(sale.total),
                user: sale.actor_name || sale.employee_name || 'Sistema',
                icon: 'shopping_cart',
                colorClass: sale.is_voided
                    ? 'text-red-600 bg-red-100 dark:bg-red-900/30 dark:text-red-400'
                    : 'text-green-600 bg-green-100 dark:bg-green-900/30 dark:text-green-400',
                badge: sale.is_voided ? { text: 'Anulada', color: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300' } : undefined,
                metadata: sale
            };
        });
    };

    // =============================================
    // Cash Sessions — via RPC get_history_caja
    // =============================================
    const fetchCashLogs = async (storeId: string) => {
        const { start, end } = getDateRange(dateFilter.value, customStartDate.value, customEndDate.value);
        const { offline, data: rows, error: rpcError } = await historyRepository.getCashHistory({
            storeId,
            startDate: start,
            endDate: end,
        });
        if (offline) { error.value = 'Sin conexión'; return; }

        if (rpcError) {
            logger.error('[useHistory] get_history_caja RPC error', rpcError);
            error.value = isRpcErrorCode(rpcError, 'ADMIN_ONLY_ACTION', '42501')
                ? 'Acceso exclusivo del Administrador.'
                : 'Error al obtener historial de caja';
            return;
        }

        items.value = rows
            .filter(session => session.status === 'closed')
            .map(session => {
            const isClosed = session.status === 'closed';
            const isForced = Boolean(session.forced_close);
            const hasActualBalance = session.actual_balance !== null && session.actual_balance !== undefined;
            const hasDifference = session.difference !== null && session.difference !== undefined;
            const isPendingReconciliation =
                isClosed &&
                (session.reconciliation_status === 'forced_pending_reconciliation' || !hasActualBalance);

            let diffText: string;
            if (isPendingReconciliation) {
                diffText = 'Pendiente de reconciliación';
            } else if (!hasDifference) {
                diffText = 'Sin arqueo';
            } else {
                const diffNum = Number(session.difference);
                diffText = diffNum === 0
                    ? 'Cuadrada'
                    : diffNum > 0
                        ? `Sobrante: ${formatCurrency(Math.abs(diffNum))}`
                        : `Faltante: ${formatCurrency(Math.abs(diffNum))}`;
            }

            const title = !isClosed
                ? 'Turno Abierto'
                : isPendingReconciliation
                    ? 'Cierre Forzado (24h)'
                    : isForced
                        ? 'Turno Cerrado (Reconciliado)'
                        : 'Turno Cerrado';

            const netBalance = session.net_session_balance ?? session.expected_balance ?? session.opening_balance;
            const hasExpectedBalance = session.expected_balance !== null && session.expected_balance !== undefined;

            const amountFormatted = !isClosed
                ? formatCurrency(netBalance)
                : isPendingReconciliation
                    ? (hasExpectedBalance ? `Esp: ${formatCurrency(session.expected_balance ?? 0)}` : 'Pendiente arqueo')
                    : formatCurrency(session.actual_balance ?? 0);

            const closedByLabel = session.closed_by_name || (isForced ? 'Sistema (24h)' : 'Sin registro');
            const eventType = session.event_type || (isClosed ? 'CIERRE' : 'APERTURA');

            const colorClass = !isClosed
                ? 'text-emerald-600 bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-400'
                : isPendingReconciliation
                    ? 'text-amber-600 bg-amber-100 dark:bg-amber-900/30 dark:text-amber-400'
                    : 'text-slate-600 bg-slate-100 dark:bg-slate-800 dark:text-slate-300';

            const badge = !isClosed
                ? { text: 'Abierto', color: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300' }
                : isPendingReconciliation
                    ? { text: 'Sin Reconciliar', color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300' }
                    : isForced
                        ? { text: 'Forzado · Reconciliado', color: 'bg-orange-100 text-orange-700 dark:bg-orange-900/50 dark:text-orange-300' }
                        : { text: 'Cerrado', color: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' };

            return {
                id: session.id,
                type: 'cash' as HistoryType,
                title,
                subtitle: isClosed
                    ? `Base: ${formatCurrency(session.opening_balance)} · Ingresos: ${formatCurrency(session.total_income ?? 0)} · ${diffText}`
                    : `Base: ${formatCurrency(session.opening_balance)} · ${session.total_movements} movimientos`,
                date: isClosed ? (session.closed_at || session.opened_at) : session.opened_at,
                amount: isClosed && hasActualBalance ? Number(session.actual_balance) : Number(netBalance),
                amountFormatted,
                user: isClosed ? `${session.opened_by_name ?? 'Sin registro'} → ${closedByLabel}` : (session.opened_by_name ?? 'Sin registro'),
                icon: 'vault',
                colorClass,
                badge,
                metadata: { ...session, event_type: eventType }
            };
        });
    };

    // =============================================
    // Inventory (Compras) — via RPC get_history_compras
    // =============================================
    const fetchInventoryLogs = async (storeId: string) => {
        const { start, end } = getDateRange(dateFilter.value, customStartDate.value, customEndDate.value);
        const { offline, data: rows, error: rpcError } = await historyRepository.getPurchaseHistory({
            storeId,
            startDate: start,
            endDate: end,
        });
        if (offline) { error.value = 'Sin conexión'; return; }

        if (rpcError) {
            logger.error('[useHistory] get_history_compras RPC error', rpcError);
            error.value = mapHistoryRpcError(rpcError, 'Error al obtener historial de compras');
            return;
        }

        items.value = rows.map(mov => {
            const supplier = mov.supplier_name ? ` · Proveedor: ${mov.supplier_name}` : '';
            const invoice = mov.invoice_reference ? ` · Ref: ${mov.invoice_reference}` : '';
            const payment = mov.payment_type ? ` · ${mov.payment_type}` : '';

            return {
                id: mov.id,
                type: 'inventory' as HistoryType,
                title: mov.product_name,
                subtitle: `+${mov.quantity} unidades${supplier}${invoice}${payment}`,
                date: mov.created_at,
                user: mov.actor_name || mov.created_by_name || 'Sistema',
                icon: 'package',
                colorClass: 'text-indigo-600 bg-indigo-100 dark:bg-indigo-900/30 dark:text-indigo-400',
                metadata: mov
            };
        });
    };

    // =============================================
    // Audit Logs — Federated Evidence Hub (SDD-005 CHK-303/CHK-304)
    // =============================================
    const fetchAuditLogs = async (storeId: string) => {
        const { start, end } = getDateRange(dateFilter.value, customStartDate.value, customEndDate.value);
        const { data: events } = await auditRepository.getEvidenceHub({
            storeId,
            domain: auditDomainFilter.value,
            severity: auditSeverityFilter.value === 'all' ? null : auditSeverityFilter.value,
            startDate: `${start}T00:00:00-05:00`,
            endDate: `${end}T23:59:59-05:00`,
            limit: 100,
            offset: 0
        });

        const severityBadgeMap: Record<AuditSeverity, { text: string; color: string }> = {
            critical: { text: 'Crítico', color: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300' },
            warning: { text: 'Alerta', color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300' },
            info: { text: 'Info', color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300' },
        };

        items.value = events.map(evt => {
            const meta = evt.metadata || {};
            const domainLabel = evt.domain.toUpperCase();
            const descParts: string[] = [domainLabel];
            if (meta.reason || meta.description) {
                descParts.push(String(meta.reason || meta.description));
            } else if (meta.product_name) {
                descParts.push(String(meta.product_name));
            } else if (meta.client_name) {
                descParts.push(String(meta.client_name));
            } else if (evt.resource_id) {
                descParts.push(`Ref: ${evt.resource_id.slice(0, 8)}`);
            }

            return {
                id: evt.id,
                type: 'audit' as HistoryType,
                title: mapAuditEventTitle(evt.event_type),
                subtitle: descParts.join(' · '),
                date: evt.created_at,
                user: evt.actor_name || 'Sistema',
                icon: getAuditIcon(evt.event_type),
                colorClass: getAuditColor(evt.severity),
                badge: severityBadgeMap[evt.severity] || severityBadgeMap.info,
                metadata: {
                    ...evt,
                    ...meta,
                    event_type: evt.event_type,
                    actor_id: evt.actor_id,
                    actor_name: evt.actor_name,
                    actor_role: evt.actor_role,
                }
            };
        });
    };

    // =============================================
    // Price Logs (FRD-010)
    // =============================================
    const fetchPriceLogs = async (storeId: string) => {
        const { start, end } = getDateRange(dateFilter.value, customStartDate.value, customEndDate.value);
        const logs = await auditRepository.getPriceChangeLogs(storeId, 200);
        const filteredLogs = logs.filter(log => isDateWithinRange(log.date, start, end));

        items.value = filteredLogs.map(log => ({
            id: log.id,
            type: 'prices' as HistoryType,
            title: `Cambio: ${log.productName}`,
            subtitle: `Anterior: ${formatCurrency(log.oldPrice)} → Nuevo: ${formatCurrency(log.newPrice)}`,
            date: log.date,
            user: log.actor_name || log.employeeName || 'Administrador',
            icon: 'price_change',
            colorClass: 'text-purple-600 bg-purple-100 dark:bg-purple-900/30 dark:text-purple-400',
            metadata: log
        }));
    };

    // =============================================
    // Expenses
    // =============================================
    const fetchExpenseLogs = async (storeId: string) => {
        const { start, end } = getDateRange(dateFilter.value, customStartDate.value, customEndDate.value);
        const expenses = await expenseRepository.getExpensesByDateRange(storeId, start, end);
        const filtered = expenses.filter(exp => isDateWithinRange(exp.created_at, start, end));

        items.value = filtered.map(exp => ({
            id: exp.id,
            type: 'expenses' as HistoryType,
            title: exp.category || 'Gasto',
            subtitle: exp.description,
            date: exp.created_at || '',
            amount: exp.amount,
            amountFormatted: formatCurrency(exp.amount),
            user: exp.actor_name || 'Sistema',
            icon: 'payments',
            colorClass: 'text-orange-600 bg-orange-100 dark:bg-orange-900/30 dark:text-orange-400',
            metadata: exp
        }));
    };

    // =============================================
    // Credits — via RPC get_history_creditos
    // =============================================
    const fetchCreditLogs = async (storeId: string) => {
        const { start, end } = getDateRange(dateFilter.value, customStartDate.value, customEndDate.value);
        const { offline, data: rows, error: rpcError } = await historyRepository.getCreditHistory({
            storeId,
            startDate: start,
            endDate: end,
        });
        if (offline) { error.value = 'Sin conexión'; return; }

        if (rpcError) {
            logger.error('[useHistory] get_history_creditos RPC error', rpcError);
            error.value = mapHistoryRpcError(rpcError, 'Error al obtener historial de créditos');
            return;
        }

        items.value = rows.map(cred => {
            const isPayment = cred.transaction_type === 'abono' || cred.transaction_type === 'payment';
            return {
                id: cred.id,
                type: 'credits' as HistoryType,
                title: cred.client_name || 'Cliente',
                subtitle: cred.description || (isPayment ? 'Abono' : 'Nueva deuda'),
                date: cred.created_at,
                amount: Number(cred.amount),
                amountFormatted: formatCurrency(cred.amount),
                user: cred.actor_name || cred.employee_name || 'Desconocido',
                icon: 'credit_card',
                colorClass: isPayment
                    ? 'text-emerald-600 bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-400'
                    : 'text-red-600 bg-red-100 dark:bg-red-900/30 dark:text-red-400',
                metadata: { ...cred, event_type: cred.transaction_type }
            };
        });
    };

    // Utils
    const mapAuditEventTitle = (type: string) => {
        const key = String(type || '').toUpperCase();
        return AUDIT_EVENT_CATALOG[key]?.label || type;
    };

    const getAuditIcon = (type: string) => {
        const normalized = String(type || '').toLowerCase();
        if (normalized.includes('login')) return 'login';
        if (normalized.includes('pin') || normalized.includes('close')) return 'lock';
        if (normalized.includes('price')) return 'price_change';
        if (normalized.includes('sale') || normalized.includes('creacion') || normalized.includes('anulacion')) return 'shopping_cart';
        if (normalized.includes('cash')) return 'vault';
        return 'shield';
    };

    const getAuditColor = (severity: string) => {
        if (severity === 'critical') return 'text-red-600 bg-red-100 dark:bg-red-900/30 dark:text-red-400';
        if (severity === 'warning') return 'text-amber-600 bg-amber-100 dark:bg-amber-900/30 dark:text-amber-400';
        return 'text-blue-600 bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400';
    };

    return {
        items,
        filteredItems,
        isLoading,
        error,
        currentType,
        dateFilter,
        employeeFilter,
        eventTypeFilter,
        paymentMethodFilter,
        auditDomainFilter,
        auditSeverityFilter,
        searchQuery,
        customStartDate,
        customEndDate,
        summary,
        activeDateLabel,
        hasActiveFilters,
        fetchHistory,
        fetchAllHistory,
        setCustomDateRange,
        getDateRange,
        resetFilters,
        applyShortcutQuery
    };
}
