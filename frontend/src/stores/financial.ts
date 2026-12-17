import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
    reportsRepository,
    type OpexBreakdown,
    type PersonalConsumptionProfileItem,
    type PersonalConsumptionsSummary,
    type FinancialReportPayload,
    type InventoryHealth,
    type ClientLedgerSummary,
    type TopProductUnit,
    type StagnantProduct,
} from '../data/repositories/reportsRepository';
import { useAuthStore } from './auth';
import { registerSessionTeardown } from '../services/sessionLifecycle';

export type {
    OpexBreakdown,
    PersonalConsumptionProfileItem,
    PersonalConsumptionsSummary,
    FinancialReportPayload,
    InventoryHealth,
    ClientLedgerSummary,
    TopProductUnit,
    StagnantProduct,
};

export type PeriodType = 'today' | 'week' | 'month';

export const useFinancialStore = defineStore('financial', () => {
    // State - Snapshots (Static for the session)
    const inventoryHealth = ref<InventoryHealth | null>(null);
    const clientLedger = ref<ClientLedgerSummary | null>(null);
    const stagnantProducts = ref<StagnantProduct[]>([]);
    
    // State - Time-Series (Dynamic based on period)
    const summary = ref<FinancialReportPayload | null>(null);
    const topProductsByUnits = ref<TopProductUnit[]>([]);
    
    const isLoadingSnapshots = ref(false);
    const isLoadingTimeSeries = ref(false);
    const error = ref<string | null>(null);
    const activePeriod = ref<PeriodType>('today');
    let timeSeriesSeq = 0;

    // Dependencies
    const authStore = useAuthStore();

    // --- Helpers ---

    function toBogotaDateStr(date: Date): string {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Bogota',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(date);
    }

    function getDateRange(period: PeriodType): { start: string; end: string } {
        const now = new Date();
        const end = toBogotaDateStr(now); // YYYY-MM-DD en America/Bogota (RVC L50)

        switch (period) {
            case 'week': {
                const weekAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000); // Incluye hoy = 7 días
                return { start: toBogotaDateStr(weekAgo), end };
            }
            case 'month': {
                const [year, month] = end.split('-');
                return { start: `${year}-${month}-01`, end };
            }
            default: // 'today'
                return { start: end, end };
        }
    }

    // --- Actions: SNAPSHOTS (Load Once) ---
    
    const fetchInventoryHealth = async () => {
        if (!authStore.currentUser?.storeId) return;
        const data = await reportsRepository.getInventoryHealth(authStore.currentUser.storeId);
        if (data !== undefined) {
            inventoryHealth.value = data;
        }
    };

    const fetchClientLedgerSummary = async () => {
        if (!authStore.currentUser?.storeId) return;
        const data = await reportsRepository.getClientLedgerSummary(authStore.currentUser.storeId);
        if (data !== undefined) {
            clientLedger.value = data;
        }
    };

    const fetchStagnantProducts = async (threshold = 30) => {
        if (!authStore.currentUser?.storeId) return;
        const data = await reportsRepository.getStagnantProducts(authStore.currentUser.storeId, threshold);
        if (data !== undefined) {
            stagnantProducts.value = data;
        }
    };
    
    const loadSnapshots = async () => {
        if (!authStore.isAdmin) {
            error.value = 'Acceso restringido: solo administradores pueden consultar el panel financiero.';
            return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            error.value = 'Sin conexión a internet. El Centro de Inteligencia requiere conexión en línea.';
            return;
        }
        if (isLoadingSnapshots.value) return;
        isLoadingSnapshots.value = true;
        error.value = null;
        try {
            const results = await Promise.allSettled([
                fetchInventoryHealth(),
                fetchClientLedgerSummary(),
                fetchStagnantProducts()
            ]);
            const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
            if (rejected) {
                const msg = rejected.reason?.message || 'Error al cargar indicadores financieros';
                error.value = msg.includes('ADMIN_ONLY_ACTION')
                    ? 'Acceso exclusivo del Administrador.'
                    : msg;
            }
        } catch (err: any) {
            console.error('[FinancialStore] Error loading snapshots:', err);
            error.value = err?.message || 'Error al cargar indicadores financieros';
        } finally {
            isLoadingSnapshots.value = false;
        }
    };

    // --- Actions: TIME-SERIES (Load on Period Change) ---

    const fetchFinancialReport = async (startDate: string, endDate: string): Promise<FinancialReportPayload | undefined> => {
        if (!authStore.currentUser?.storeId) return undefined;
        return reportsRepository.getComprehensiveFinancialReport(authStore.currentUser.storeId, startDate, endDate);
    };

    const fetchTopProductsByUnits = async (startDate: string, endDate: string, limit = 10): Promise<TopProductUnit[] | undefined> => {
        if (!authStore.currentUser?.storeId) return undefined;
        return reportsRepository.getTopProductsByUnits(authStore.currentUser.storeId, startDate, endDate, limit);
    };

    /** Carga estricta de la serie de tiempo según el periodo seleccionado */
    const setPeriod = async (period: PeriodType) => {
        const seq = ++timeSeriesSeq;

        if (!authStore.isAdmin) {
            error.value = 'Acceso restringido: solo administradores pueden consultar reportes financieros.';
            summary.value = null;
            topProductsByUnits.value = [];
            isLoadingTimeSeries.value = false;
            return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            activePeriod.value = period;
            error.value = 'Sin conexión a internet. El Centro de Inteligencia requiere conexión en línea.';
            summary.value = null;
            topProductsByUnits.value = [];
            isLoadingTimeSeries.value = false;
            return;
        }
        activePeriod.value = period;
        isLoadingTimeSeries.value = true;
        error.value = null;

        try {
            const { start, end } = getDateRange(period);
            const [reportResult, topProductsResult] = await Promise.allSettled([
                fetchFinancialReport(start, end),
                fetchTopProductsByUnits(start, end)
            ]);

            if (seq !== timeSeriesSeq) return;

            if (reportResult.status === 'fulfilled' && reportResult.value !== undefined) {
                summary.value = reportResult.value;
            }
            if (topProductsResult.status === 'fulfilled' && topProductsResult.value !== undefined) {
                topProductsByUnits.value = topProductsResult.value;
            }

            const rejected = [reportResult, topProductsResult].find(
                (r): r is PromiseRejectedResult => r.status === 'rejected'
            );
            if (rejected) {
                const msg = rejected.reason?.message || 'Error al cargar los datos financieros del periodo';
                console.warn('[FinancialStore] Fetch TimeSeries failed:', rejected.reason);
                if (reportResult.status === 'rejected' && topProductsResult.status === 'rejected') {
                    throw rejected.reason;
                }
                error.value = msg.includes('ADMIN_ONLY_ACTION') ? 'Acceso exclusivo del Administrador.' : msg;
            }
        } catch (err: any) {
            if (seq !== timeSeriesSeq) return;
            console.error('[FinancialStore] Error loading time-series data:', err);
            const msg = err?.message || 'Error al cargar los datos financieros del periodo';
            error.value = msg.includes('ADMIN_ONLY_ACTION') ? 'Acceso exclusivo del Administrador.' : msg;
            summary.value = null;
            topProductsByUnits.value = [];
        } finally {
            if (seq === timeSeriesSeq) {
                isLoadingTimeSeries.value = false;
            }
        }
    };

    // PLAN_DECISION_3 (H1): limpieza de RAM registrada vía sessionLifecycle
    registerSessionTeardown(() => {
        summary.value = null;
        inventoryHealth.value = null;
        clientLedger.value = null;
        stagnantProducts.value = [];
        topProductsByUnits.value = [];
    });

    return {
        // State Arrays/Objects
        inventoryHealth,
        clientLedger,
        stagnantProducts,
        summary,
        topProductsByUnits,
        
        // UI State
        isLoadingSnapshots,
        isLoadingTimeSeries,
        error,
        activePeriod,

        // Orquestadores de Negocio
        loadSnapshots,
        fetchFinancialReport,
        setPeriod,
        getDateRange,
    };
});
