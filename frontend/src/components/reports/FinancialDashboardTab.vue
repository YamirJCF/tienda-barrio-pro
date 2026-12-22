<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import {
  Calendar,
  TrendingUp,
  TrendingDown,
  ChevronRight,
  AlertCircle,
  RefreshCw,
} from 'lucide-vue-next';
import { useFinancialStore, type PeriodType } from '../../stores/financial';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import BaseModal from '../ui/BaseModal.vue';
import BaseListSkeleton from '../ui/BaseListSkeleton.vue';

const emit = defineEmits<{
  'go-buy': [];
}>();

const router = useRouter();
const store = useFinancialStore();
const { formatWithSign } = useCurrencyFormat();

const showPeriodSheet = ref(false);
const showExpensesSheet = ref(false);
const customFrom = ref('');
const customTo = ref('');
const periodError = ref<string | null>(null);

const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const todayIso = computed(() => store.toBogotaDateStr(new Date()));

const formatShortDate = (iso: string): string => {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const day = parseInt(parts[2], 10);
  const monthIdx = parseInt(parts[1], 10) - 1;
  return `${day} ${MONTH_SHORT[monthIdx] || ''}`;
};

const currentRange = computed(() => store.getDateRange(store.activePeriod));

const periodButtonLabel = computed(() => {
  if (store.activePeriod === 'today') {
    return `Hoy · ${formatShortDate(todayIso.value)}`;
  }
  if (store.activePeriod === 'week') {
    return 'Últimos 7 días';
  }
  if (store.activePeriod === 'month') {
    return 'Este mes';
  }
  const { start, end } = currentRange.value;
  return start === end ? formatShortDate(start) : `${formatShortDate(start)}–${formatShortDate(end)}`;
});

const updatedTimeLabel = computed(() => {
  const ts = store.summary?.calculated_at ? new Date(store.summary.calculated_at) : new Date();
  return new Intl.DateTimeFormat('es-CO', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(ts);
});

const revenueDelta = computed(() => Number(store.summary?.revenue_delta ?? 0));
const isDeltaPositive = computed(() => revenueDelta.value >= 0);

const comparativeScopeLabel = computed(() => {
  if (store.activePeriod === 'today') return 'vs. ayer';
  if (store.activePeriod === 'week') return 'vs. 7 días anteriores';
  if (store.activePeriod === 'month') return 'vs. mes anterior';
  return 'vs. período anterior';
});

const comparativePrefix = computed(() => {
  if (store.activePeriod === 'today') return 'Hoy vas';
  if (store.activePeriod === 'week') return 'Semana';
  if (store.activePeriod === 'month') return 'Este mes';
  return 'Período';
});

const paymentBars = computed(() => {
  const pb = store.summary?.payment_breakdown;
  const cash = Number(pb?.cash ?? pb?.efectivo ?? 0);
  const transfer = Number(pb?.transfer ?? 0);
  const credit = Number(pb?.credit ?? pb?.fiado ?? 0);
  const maxVal = Math.max(cash + transfer + credit, 1);

  return [
    {
      key: 'cash',
      label: 'Efectivo',
      amount: cash,
      pct: Math.round((cash / maxVal) * 100),
      barClass: 'bg-[#0f766e] dark:bg-[#14b8a6]',
    },
    {
      key: 'transfer',
      label: 'Transferencias',
      amount: transfer,
      pct: Math.round((transfer / maxVal) * 100),
      barClass: 'bg-[#006a63] dark:bg-teal-400',
    },
    {
      key: 'credit',
      label: 'Fiado',
      amount: credit,
      pct: Math.round((credit / maxVal) * 100),
      barClass: 'bg-[#9a3412] dark:bg-amber-500',
    },
  ];
});

const urgentSupplyCount = computed(() =>
  store.smartSupply.filter((item) => item.status === 'CRITICAL' || (item.days_remaining ?? item.doi) <= 2).length
);

const overdueDebtAmount = computed(() => Number(store.clientLedger?.cartera_vencida ?? 0));
const overdueDebtClients = computed(() => Number(store.clientLedger?.clientes_morosos ?? 0));

const expenseBreakdownRows = computed(() => {
  const b = store.summary?.opex_breakdown;
  if (!b) return [];
  const rows = [
    { label: 'Servicios', amount: Number(b.servicios || 0) },
    { label: 'Nómina', amount: Number(b.nomina || 0) },
    { label: 'Transporte', amount: Number(b.transporte || 0) },
    { label: 'Mantenimiento', amount: Number(b.mantenimiento || 0) },
    { label: 'Insumos', amount: Number(b.insumos || 0) },
    { label: 'Otros gastos', amount: Number(b.otros || 0) },
    { label: 'Mermas', amount: Number(b.merma_cost || 0) },
    { label: 'Consumo negocio', amount: Number(b.consumo_negocio_cost || 0) },
    { label: 'Retiro personal', amount: Number(b.consumo_personal_cost || 0) },
  ];
  return rows.filter((r) => r.amount > 0);
});

const openPeriodSheet = () => {
  const { start, end } = currentRange.value;
  customFrom.value = start;
  customTo.value = end;
  periodError.value = null;
  showPeriodSheet.value = true;
};

const selectQuickPeriod = async (period: Exclude<PeriodType, 'custom'>) => {
  periodError.value = null;
  showPeriodSheet.value = false;
  await store.setPeriod(period);
};

const selectFirstHalfMonth = async () => {
  const [year, month] = todayIso.value.split('-');
  const start = `${year}-${month}-01`;
  const fifteenth = `${year}-${month}-15`;
  const end = fifteenth > todayIso.value ? todayIso.value : fifteenth;
  periodError.value = null;
  showPeriodSheet.value = false;
  await store.setCustomDateRange(start, end);
};

const firstHalfLabel = computed(() => {
  const parts = todayIso.value.split('-');
  const mIdx = parseInt(parts[1] || '1', 10) - 1;
  return `1–15 ${MONTH_SHORT[mIdx] || ''}`;
});

const applyCustomPeriod = async () => {
  if (!customFrom.value || !customTo.value) {
    periodError.value = 'Selecciona ambas fechas.';
    return;
  }
  const from = new Date(`${customFrom.value}T00:00:00`);
  const to = new Date(`${customTo.value}T00:00:00`);
  if (from > to) {
    periodError.value = 'La fecha "Desde" no puede ser mayor que "Hasta".';
    return;
  }
  const diffDays = Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  if (diffDays > 90) {
    periodError.value = 'El rango máximo permitido es de 90 días.';
    return;
  }
  periodError.value = null;
  showPeriodSheet.value = false;
  await store.setCustomDateRange(customFrom.value, customTo.value);
};

const retryAll = async () => {
  await Promise.all([
    store.loadSnapshots(),
    store.activePeriod === 'custom' && store.customRange
      ? store.setCustomDateRange(store.customRange.start, store.customRange.end)
      : store.setPeriod(store.activePeriod === 'custom' ? 'today' : store.activePeriod),
    store.loadSmartSupply(7),
  ]);
};

const goToOverdueClients = () => {
  router.push({ path: '/clients', query: { debt: 'with_debt' } });
};

onMounted(async () => {
  await Promise.all([
    store.loadSnapshots(),
    store.setPeriod(store.activePeriod === 'custom' ? 'today' : store.activePeriod),
    store.loadSmartSupply(7),
  ]);
});
</script>

<template>
  <div class="px-4 pt-3 pb-6 space-y-6">
    <!-- Selector de período compacto -->
    <button
      type="button"
      data-testid="summary-period-selector"
      aria-haspopup="dialog"
      :aria-expanded="showPeriodSheet"
      @click="openPeriodSheet"
      class="w-full min-h-[48px] px-4 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-100 text-sm font-semibold flex items-center justify-between active:scale-[0.99] transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
    >
      <span class="inline-flex items-center gap-2">
        <Calendar :size="18" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
        <span>{{ periodButtonLabel }}</span>
      </span>
      <span class="text-xs font-medium text-[#525c5a] dark:text-slate-400">Cambiar</span>
    </button>

    <!-- Banner N3 de error u offline -->
    <div
      v-if="store.error"
      role="alert"
      data-testid="reports-error-banner"
      class="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 flex items-center justify-between gap-3"
    >
      <div class="flex items-start gap-2.5 min-w-0">
        <AlertCircle :size="20" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
        <p class="text-sm text-[#ba1a1a] dark:text-rose-300">{{ store.error }}</p>
      </div>
      <button
        type="button"
        data-testid="reports-retry-btn"
        @click="retryAll"
        class="min-h-[48px] px-3 rounded-lg bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-xs font-semibold text-[#1c1c13] dark:text-slate-100 inline-flex items-center gap-1.5 shrink-0 active:scale-95"
      >
        <RefreshCw :size="14" />
        <span>Reintentar</span>
      </button>
    </div>

    <!-- Skeleton mientras carga -->
    <BaseListSkeleton v-else-if="store.isLoadingTimeSeries && !store.summary" :count="4" />

    <template v-else-if="store.summary">
      <!-- Titular comparativo en una línea -->
      <div class="flex items-center justify-between gap-2 px-1">
        <div class="flex items-center gap-1.5 min-w-0">
          <TrendingUp
            v-if="isDeltaPositive"
            :size="18"
            class="text-[#0f766e] dark:text-[#14b8a6] shrink-0"
          />
          <TrendingDown
            v-else
            :size="18"
            class="text-[#ba1a1a] dark:text-rose-400 shrink-0"
          />
          <p class="text-sm font-semibold text-[#1c1c13] dark:text-slate-100 truncate">
            {{ comparativePrefix }}
            <span
              class="font-mono tabular-nums"
              :class="isDeltaPositive ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#ba1a1a] dark:text-rose-400'"
            >
              {{ formatWithSign(Math.abs(revenueDelta)) }}
            </span>
            {{ isDeltaPositive ? 'arriba' : 'abajo' }} {{ comparativeScopeLabel }}
          </p>
        </div>
        <span class="text-xs text-[#525c5a] dark:text-slate-400 shrink-0">
          Actualizado {{ updatedTimeLabel }}
        </span>
      </div>

      <!-- Bloque único de 3 cifras clave -->
      <section aria-label="Cifras clave del período" class="space-y-1">
        <div class="flex items-center justify-between px-4 py-3 min-h-[52px]">
          <span class="text-base font-semibold text-[#1c1c13] dark:text-slate-100">Vendiste</span>
          <span
            data-testid="summary-revenue-value"
            class="font-mono tabular-nums text-2xl font-bold text-[#1c1c13] dark:text-slate-100 text-right"
          >
            {{ formatWithSign(store.summary.revenue) }}
          </span>
        </div>

        <div class="flex items-center justify-between px-4 py-2.5 min-h-[48px]">
          <span class="text-sm font-medium text-[#525c5a] dark:text-slate-400">Ganancia neta</span>
          <span
            data-testid="summary-net-profit-value"
            class="font-mono tabular-nums text-lg font-bold text-right"
            :class="store.summary.net_profit >= 0 ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#ba1a1a] dark:text-rose-400'"
          >
            {{ formatWithSign(store.summary.net_profit) }}
          </span>
        </div>

        <div class="flex items-center justify-between px-4 py-2.5 min-h-[48px]">
          <div class="flex items-center gap-2">
            <span class="text-sm font-medium text-[#525c5a] dark:text-slate-400">Gastos</span>
            <button
              type="button"
              data-testid="summary-expenses-detail-btn"
              @click="showExpensesSheet = true"
              class="min-h-[48px] -my-2.5 px-1 flex items-center text-xs font-semibold text-[#0f766e] dark:text-[#14b8a6] hover:underline active:scale-95"
            >
              Ver detalle ›
            </button>
          </div>
          <span
            data-testid="summary-expenses-value"
            class="font-mono tabular-nums text-base font-semibold text-[#1c1c13] dark:text-slate-100 text-right"
          >
            {{ formatWithSign(store.summary.operational_expenses) }}
          </span>
        </div>
      </section>

      <!-- ¿Dónde está el dinero? -->
      <section aria-label="¿Dónde está el dinero?" class="px-4 py-3 space-y-3">
        <h2 class="text-base font-bold text-[#1c1c13] dark:text-slate-100">¿Dónde está el dinero?</h2>
        <div v-for="bar in paymentBars" :key="bar.key" class="space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium text-[#1c1c13] dark:text-slate-200">{{ bar.label }}</span>
            <span class="font-mono tabular-nums text-sm font-semibold text-[#1c1c13] dark:text-slate-100">
              {{ formatWithSign(bar.amount) }}
            </span>
          </div>
          <div class="w-full h-2 bg-[#f2eede] dark:bg-[#29303a] rounded-full overflow-hidden">
            <div
              class="h-full rounded-full transition-all duration-300"
              :class="bar.barClass"
              :style="{ width: `${bar.pct}%` }"
            />
          </div>
        </div>
      </section>

      <!-- Dos filas planas de acceso contextual -->
      <section aria-label="Accesos rápidos" class="space-y-2">
        <button
          type="button"
          data-testid="summary-go-buy-btn"
          @click="emit('go-buy')"
          class="w-full min-h-[48px] bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-4 py-2.5 flex items-center justify-between hover:bg-[#f2eede]/60 dark:hover:bg-[#29303a] active:scale-[0.99] transition-transform"
        >
          <span class="text-sm font-semibold text-[#1c1c13] dark:text-slate-100">Lista de compras</span>
          <div class="flex items-center gap-2">
            <span
              v-if="urgentSupplyCount > 0"
              class="px-2.5 py-0.5 rounded-full bg-[#ffedd5] dark:bg-amber-950/50 text-[#9a3412] dark:text-amber-300 text-xs font-semibold"
            >
              {{ urgentSupplyCount }} urgentes
            </span>
            <span
              v-else
              class="text-xs text-[#525c5a] dark:text-slate-400"
            >
              {{ store.smartSupply.length }} por pedir
            </span>
            <ChevronRight :size="20" class="text-[#525c5a] dark:text-slate-400" />
          </div>
        </button>

        <button
          type="button"
          data-testid="summary-go-overdue-btn"
          @click="goToOverdueClients"
          class="w-full min-h-[48px] bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-4 py-2.5 flex items-center justify-between hover:bg-[#f2eede]/60 dark:hover:bg-[#29303a] active:scale-[0.99] transition-transform"
        >
          <span class="text-sm font-semibold text-[#1c1c13] dark:text-slate-100">Fiado vencido</span>
          <div class="flex items-center gap-2">
            <span class="text-xs text-[#525c5a] dark:text-slate-400">
              <span class="font-mono tabular-nums font-semibold text-[#1c1c13] dark:text-slate-100">
                {{ formatWithSign(overdueDebtAmount) }}
              </span>
              · {{ overdueDebtClients }} clientes
            </span>
            <ChevronRight :size="20" class="text-[#525c5a] dark:text-slate-400" />
          </div>
        </button>
      </section>
    </template>

    <!-- Sheet: Seleccionar período -->
    <BaseModal
      v-model="showPeriodSheet"
      variant="sheet"
      title="Seleccionar período"
      showCloseButton
    >
      <div class="p-4 space-y-5">
        <div class="space-y-2">
          <p class="text-xs font-semibold text-[#525c5a] dark:text-slate-400">Atajos rápidos</p>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              @click="selectQuickPeriod('today')"
              class="min-h-[48px] px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-slate-100 text-xs font-semibold text-left active:scale-95"
            >
              Hoy · {{ formatShortDate(todayIso) }}
            </button>
            <button
              type="button"
              @click="selectQuickPeriod('week')"
              class="min-h-[48px] px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-slate-100 text-xs font-semibold text-left active:scale-95"
            >
              Últimos 7 días
            </button>
            <button
              type="button"
              @click="selectQuickPeriod('month')"
              class="min-h-[48px] px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-slate-100 text-xs font-semibold text-left active:scale-95"
            >
              Este mes
            </button>
            <button
              type="button"
              @click="selectFirstHalfMonth"
              class="min-h-[48px] px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-slate-100 text-xs font-semibold text-left active:scale-95"
            >
              {{ firstHalfLabel }}
            </button>
          </div>
        </div>

        <div class="space-y-2">
          <p class="text-xs font-semibold text-[#525c5a] dark:text-slate-400">Rango personalizado</p>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label for="summary-date-from" class="block text-xs text-[#525c5a] dark:text-slate-400 mb-1">Desde</label>
              <input
                id="summary-date-from"
                v-model="customFrom"
                type="date"
                :max="todayIso"
                class="w-full min-h-[48px] px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-slate-100 text-sm"
              />
            </div>
            <div>
              <label for="summary-date-to" class="block text-xs text-[#525c5a] dark:text-slate-400 mb-1">Hasta</label>
              <input
                id="summary-date-to"
                v-model="customTo"
                type="date"
                :max="todayIso"
                class="w-full min-h-[48px] px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-slate-100 text-sm"
              />
            </div>
          </div>
          <p v-if="periodError" role="alert" class="text-xs font-medium text-[#ba1a1a] dark:text-rose-400">
            {{ periodError }}
          </p>
        </div>

        <button
          type="button"
          data-testid="summary-apply-period-btn"
          @click="applyCustomPeriod"
          class="w-full min-h-[48px] rounded-xl bg-[#0f766e] text-white text-sm font-bold active:scale-[0.99] transition-transform"
        >
          Aplicar
        </button>
      </div>
    </BaseModal>

    <!-- Sheet: Detalle de Gastos -->
    <BaseModal
      v-model="showExpensesSheet"
      variant="sheet"
      title="Detalle de gastos"
      showCloseButton
    >
      <div class="p-4 space-y-4">
        <div
          v-if="expenseBreakdownRows.length === 0"
          class="py-6 text-center text-sm text-[#525c5a] dark:text-slate-400"
        >
          Sin gastos registrados en este período.
        </div>
        <div
          v-else
          class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl divide-y divide-[#e6e3d3] dark:divide-[#333c48]"
        >
          <div
            v-for="row in expenseBreakdownRows"
            :key="row.label"
            class="flex items-center justify-between px-4 py-3 min-h-[48px]"
          >
            <span class="text-sm text-[#525c5a] dark:text-slate-300">{{ row.label }}</span>
            <span class="font-mono tabular-nums text-sm font-semibold text-[#1c1c13] dark:text-slate-100">
              {{ formatWithSign(row.amount) }}
            </span>
          </div>
          <div class="flex items-center justify-between px-4 py-3 min-h-[48px] bg-[#f2eede]/50 dark:bg-[#29303a]/50">
            <span class="text-sm font-bold text-[#1c1c13] dark:text-slate-100">Total gastos</span>
            <span class="font-mono tabular-nums text-sm font-bold text-[#1c1c13] dark:text-slate-100">
              {{ formatWithSign(store.summary?.operational_expenses ?? 0) }}
            </span>
          </div>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
