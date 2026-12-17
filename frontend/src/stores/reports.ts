import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
    reportsRepository,
    type TrafficLight,
    type MoneyBreakdown,
    type Alert,
    type Reminder,
    type DailySummary,
    type SmartSupplyItem,
} from '../data/repositories/reportsRepository';
import { useAuthStore } from './auth';
import { logger } from '../utils/logger';

export type {
    TrafficLight,
    MoneyBreakdown,
    Alert,
    Reminder,
    DailySummary,
    SmartSupplyItem,
};

function mapReportError(err: any, fallback: string): string {
    const raw = String(err?.message || err || '');
    if (raw.includes('ADMIN_ONLY_ACTION') || err?.code === '42501') {
        return 'Acceso exclusivo del Administrador.';
    }
    if (raw.includes('STORE_ACCESS_DENIED')) {
        return 'No tienes acceso a esta tienda.';
    }
    return raw || fallback;
}

export const useReportsStore = defineStore('reports', () => {
    const summary = ref<DailySummary | null>(null);
    const smartSupply = ref<SmartSupplyItem[]>([]);
    const isLoading = ref(false);
    const isLoadingSupply = ref(false);
    const error = ref<string | null>(null);
    const lastFetched = ref<number | null>(null);

    const authStore = useAuthStore();

    const clear = () => {
        summary.value = null;
        smartSupply.value = [];
        error.value = null;
        lastFetched.value = null;
    };

    const fetchDailySummary = async (date?: string) => {
        if (!authStore.isAdmin) {
            summary.value = null;
            error.value = null;
            isLoading.value = false;
            return;
        }

        const storeId = authStore.currentStore?.id || authStore.currentUser?.storeId;
        if (!storeId) {
            error.value = 'Tienda no seleccionada';
            return;
        }

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            summary.value = null;
            error.value = 'Sin conexión a internet. Conéctate para consultar los reportes.';
            isLoading.value = false;
            return;
        }

        isLoading.value = true;
        error.value = null;

        try {
            summary.value = await reportsRepository.getDailySummary(storeId, date);
            lastFetched.value = Date.now();
        } catch (err: unknown) {
            logger.error('[ReportsStore] Error fetching daily summary:', err);
            summary.value = null;
            error.value = mapReportError(err, 'Error al cargar resumen diario');
        } finally {
            isLoading.value = false;
        }
    };

    const fetchSmartSupplyReport = async () => {
        if (!authStore.isAdmin) {
            smartSupply.value = [];
            error.value = 'Acceso exclusivo del Administrador.';
            throw new Error(error.value);
        }

        const storeId = authStore.currentStore?.id || authStore.currentUser?.storeId;
        if (!storeId) {
            error.value = 'Tienda no seleccionada';
            return [];
        }

        isLoadingSupply.value = true;
        error.value = null;

        try {
            smartSupply.value = await reportsRepository.getSmartSupplyReport(storeId);
            return smartSupply.value;
        } catch (err: unknown) {
            logger.error('[ReportsStore] Error fetching smart supply report:', err);
            smartSupply.value = [];
            error.value = mapReportError(err, 'Error al cargar reporte de abastecimiento');
            throw new Error(error.value);
        } finally {
            isLoadingSupply.value = false;
        }
    };

    return {
        summary,
        smartSupply,
        isLoading,
        isLoadingSupply,
        error,
        lastFetched,
        clear,
        fetchDailySummary,
        fetchSmartSupplyReport,
    };
});
