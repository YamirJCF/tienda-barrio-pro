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
    type ProductPerformanceBand,
    type ProductPerformanceItem,
    type ProductPerformanceExcludedItem,
    type ProductPerformancePayload,
    type SmartSupplyItem,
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
    ProductPerformanceBand,
    ProductPerformanceItem,
    ProductPerformanceExcludedItem,
    ProductPerformancePayload,
    SmartSupplyItem,
};

export type PeriodType = 'today' | 'week' | 'month' | 'custom';

export const useFinancialStore = defineStore('financial', () => {
    // State - Snapshots (Static for the session)
    const inventoryHealth = ref<InventoryHealth | null>(null);
    const clientLedger = ref<ClientLedgerSummary | null>(null);
    const stagnantProducts = ref<StagnantProduct[]>([]);

    // State - Time-Series (Dynamic based on period)
    const summary = ref<FinancialReportPayload | null>(null);
    const topProductsByUnits = ref<TopProductUnit[]>([]);
    const productPerformance = ref<ProductPerformancePayload | null>(null);
    const smartSupply = ref<SmartSupplyItem[]>([]);

    const isLoadingSnapshots = ref(false);
    const isLoadingTimeSeries = ref(false);
    const isLoadingProductPerformance = ref(false);
    const isLoadingSmartSupply = ref(false);

    const error = ref<string | null>(null);
    const productPerformanceError = ref<string | null>(null);
    const smartSupplyError = ref<string | null>(null);

    const activePeriod = ref<PeriodType>('today');
    const customRange = ref<{ start: string; end: string } | null>(null);
    let timeSeriesSeq = 0;
    let performanceSeq = 0;
    let supplySeq = 0;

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
        if (period === 'custom' && customRange.value) {
            return { ...customRange.value };
        }
        const now = new Date();
        const end = toBogotaDateStr(now); // YYYY-MM-DD en America/Bogota (RVC L50)

        switch (period) {
            case 'week': {
                const weekAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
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

    // --- Actions: SNAPSHOTS ---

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
                fetchStagnantProducts(),
            ]);
            const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
            if (rejected) {
                const msg = rejected.reason?.message || 'Error al cargar indicadores financieros';
                error.value = msg.includes('ADMIN_ONLY_ACTION')
                    ? 'Acceso exclusivo del Administrador.'
                    : msg;
            }
        } catch (err: unknown) {
            console.error('[FinancialStore] Error loading snapshots:', err);
            const msg = err instanceof Error ? err.message : 'Error al cargar indicadores financieros';
            error.value = msg;
        } finally {
            isLoadingSnapshots.value = false;
        }
    };

    // --- Actions: TIME-SERIES (Resumen) ---

    const fetchFinancialReport = async (startDate: string, endDate: string): Promise<FinancialReportPayload | undefined> => {
        if (!authStore.currentUser?.storeId) return undefined;
        return reportsRepository.getComprehensiveFinancialReport(authStore.currentUser.storeId, startDate, endDate);
    };

    const fetchTopProductsByUnits = async (startDate: string, endDate: string, limit = 10): Promise<TopProductUnit[] | undefined> => {
        if (!authStore.currentUser?.storeId) return undefined;
        return reportsRepository.getTopProductsByUnits(authStore.currentUser.storeId, startDate, endDate, limit);
    };

    const loadRangeTimeSeries = async (period: PeriodType, start: string, end: string) => {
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
            const [reportResult, topProductsResult] = await Promise.allSettled([
                fetchFinancialReport(start, end),
                fetchTopProductsByUnits(start, end),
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
        } catch (err: unknown) {
            if (seq !== timeSeriesSeq) return;
            console.error('[FinancialStore] Error loading time-series data:', err);
            const msg = err instanceof Error ? err.message : 'Error al cargar los datos financieros del periodo';
            error.value = msg.includes('ADMIN_ONLY_ACTION') ? 'Acceso exclusivo del Administrador.' : msg;
            summary.value = null;
            topProductsByUnits.value = [];
        } finally {
            if (seq === timeSeriesSeq) {
                isLoadingTimeSeries.value = false;
            }
        }
    };

    const setPeriod = async (period: Exclude<PeriodType, 'custom'>) => {
        customRange.value = null;
        const { start, end } = getDateRange(period);
        await loadRangeTimeSeries(period, start, end);
    };

    const setCustomDateRange = async (start: string, end: string) => {
        customRange.value = { start, end };
        await loadRangeTimeSeries('custom', start, end);
    };

    // --- Actions: PRODUCT PERFORMANCE (Productos) ---

    const loadProductPerformance = async (period: Exclude<PeriodType, 'custom'> = 'week') => {
        const seq = ++performanceSeq;

        if (!authStore.isAdmin) {
            productPerformanceError.value = 'Acceso exclusivo del Administrador.';
            productPerformance.value = null;
            return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            productPerformanceError.value = 'Sin conexión a internet. Reintenta cuando vuelva la red.';
            productPerformance.value = null;
            return;
        }
        if (!authStore.currentUser?.storeId) return;

        isLoadingProductPerformance.value = true;
        productPerformanceError.value = null;

        try {
            const { start, end } = getDateRange(period);
            const data = await reportsRepository.getProductPerformance(authStore.currentUser.storeId, start, end);
            if (seq !== performanceSeq) return;
            productPerformance.value = data ?? null;
        } catch (err: unknown) {
            if (seq !== performanceSeq) return;
            const msg = err instanceof Error ? err.message : 'Error al cargar rendimiento de productos';
            productPerformanceError.value = msg.includes('ADMIN_ONLY_ACTION') ? 'Acceso exclusivo del Administrador.' : msg;
            productPerformance.value = null;
        } finally {
            if (seq === performanceSeq) {
                isLoadingProductPerformance.value = false;
            }
        }
    };

    // --- Actions: SMART SUPPLY (Comprar) ---

    const loadSmartSupply = async (coverageDays = 7, supplierId?: string | null) => {
        const seq = ++supplySeq;

        if (!authStore.isAdmin) {
            smartSupplyError.value = 'Acceso exclusivo del Administrador.';
            smartSupply.value = [];
            return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            smartSupplyError.value = 'Sin conexión a internet. Reintenta cuando vuelva la red.';
            smartSupply.value = [];
            return;
        }
        if (!authStore.currentUser?.storeId) return;

        isLoadingSmartSupply.value = true;
        smartSupplyError.value = null;

        try {
            const items = await reportsRepository.getSmartSupplyReport(
                authStore.currentUser.storeId,
                coverageDays,
                supplierId
            );
            if (seq !== supplySeq) return;
            smartSupply.value = items;
        } catch (err: unknown) {
            if (seq !== supplySeq) return;
            const msg = err instanceof Error ? err.message : 'Error al cargar lista de compras sugerida';
            smartSupplyError.value = msg.includes('ADMIN_ONLY_ACTION') ? 'Acceso exclusivo del Administrador.' : msg;
            smartSupply.value = [];
        } finally {
            if (seq === supplySeq) {
                isLoadingSmartSupply.value = false;
            }
        }
    };

    registerSessionTeardown(() => {
        summary.value = null;
        inventoryHealth.value = null;
        clientLedger.value = null;
        stagnantProducts.value = [];
        topProductsByUnits.value = [];
        productPerformance.value = null;
        smartSupply.value = [];
        customRange.value = null;
    });

    return {
        // State
        inventoryHealth,
        clientLedger,
        stagnantProducts,
        summary,
        topProductsByUnits,
        productPerformance,
        smartSupply,

        // UI State
        isLoadingSnapshots,
        isLoadingTimeSeries,
        isLoadingProductPerformance,
        isLoadingSmartSupply,
        error,
        productPerformanceError,
        smartSupplyError,
        activePeriod,
        customRange,

        // Actions
        loadSnapshots,
        fetchFinancialReport,
        setPeriod,
        setCustomDateRange,
        getDateRange,
        loadProductPerformance,
        loadSmartSupply,
        toBogotaDateStr,
    };
});
