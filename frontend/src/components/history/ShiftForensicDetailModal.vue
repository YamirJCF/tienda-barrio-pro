<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import cashRepository, { type ShiftForensicReport } from '../../data/repositories/cashRepository';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import BaseModal from '../ui/BaseModal.vue';
import { AlertCircle, ChevronDown, RefreshCw } from 'lucide-vue-next';

const props = defineProps<{
  modelValue: boolean;
  sessionId: string | null;
  sessionSummary?: Record<string, unknown> | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const { formatWithSign } = useCurrencyFormat();
const isLoading = ref(false);
const error = ref<string | null>(null);
const report = ref<ShiftForensicReport | null>(null);
const showFullBreakdown = ref(false);

const loadReport = async (sessionId: string) => {
  isLoading.value = true;
  error.value = null;
  report.value = null;
  showFullBreakdown.value = false;
  try {
    report.value = await cashRepository.getShiftForensicReport(sessionId);
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Error al cargar el detalle del turno';
  } finally {
    isLoading.value = false;
  }
};

watch(
  () => [props.modelValue, props.sessionId] as const,
  ([open, id]) => {
    if (open && id) {
      loadReport(id);
    } else if (!open) {
      report.value = null;
      error.value = null;
      showFullBreakdown.value = false;
    }
  },
  { immediate: true }
);

const close = () => emit('update:modelValue', false);

const formatShiftDate = (iso?: string | null): string => {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(new Date(iso));
};

const isClosed = computed(() => report.value?.session.status === 'closed');

const differenceValue = computed(() => {
  const diff = report.value?.session.difference;
  return diff === null || diff === undefined ? null : Number(diff);
});

const statusBadge = computed(() => {
  if (!report.value) return null;
  if (!isClosed.value) {
    return {
      label: 'Abierto',
      classes: 'bg-[#e6f4f2] text-[#0f766e] dark:bg-teal-950/60 dark:text-[#14b8a6]',
    };
  }
  if (differenceValue.value === null) {
    return {
      label: 'Sin conteo',
      classes: 'bg-[#ffedd5] text-[#9a3412] dark:bg-amber-950/50 dark:text-amber-300',
    };
  }
  if (differenceValue.value === 0) {
    return {
      label: 'Cuadrado',
      classes: 'bg-[#e6f4f2] text-[#0f766e] dark:bg-teal-950/60 dark:text-[#14b8a6]',
    };
  }
  if (differenceValue.value < 0) {
    return {
      label: 'Faltante',
      classes: 'bg-[#fde8e8] text-[#ba1a1a] dark:bg-rose-950/50 dark:text-rose-300',
    };
  }
  return {
    label: 'Sobrante',
    classes: 'bg-[#ffedd5] text-[#9a3412] dark:bg-amber-950/50 dark:text-amber-300',
  };
});

const transferTotal = computed(() => {
  const fromSummary = props.sessionSummary?.transfer_total;
  if (fromSummary !== undefined && fromSummary !== null) {
    return Number(fromSummary);
  }
  const nequi = Number(report.value?.financial_summary.total_sales_nequi ?? 0);
  const breb = Number(report.value?.financial_summary.total_sales_llave_bre ?? 0);
  return nequi + breb;
});

const creditTotal = computed(() => {
  const fromSummary = props.sessionSummary?.credit_total;
  if (fromSummary !== undefined && fromSummary !== null) {
    return Number(fromSummary);
  }
  return 0;
});

const cashIncomeTotal = computed(() => {
  const fromSummary = props.sessionSummary?.income_efectivo;
  if (fromSummary !== undefined && fromSummary !== null) {
    return Number(fromSummary);
  }
  return Number(report.value?.financial_summary.total_sales_cash ?? 0);
});
</script>

<template>
  <BaseModal
    :modelValue="modelValue"
    @update:modelValue="emit('update:modelValue', $event)"
    variant="sheet"
    maxHeight="90vh"
    showCloseButton
    data-test="shift-forensic-modal"
  >
    <template #header>
      <div class="flex items-center gap-2.5 flex-wrap">
        <h2 class="text-lg font-bold text-[#1c1c13] dark:text-slate-100">
          {{ isClosed ? 'Turno cerrado' : 'Turno abierto' }}
        </h2>
        <span
          v-if="statusBadge"
          data-testid="shift-status-badge"
          class="inline-flex items-center text-xs font-bold rounded-full px-2.5 py-0.5"
          :class="statusBadge.classes"
        >
          {{ statusBadge.label }}
        </span>
      </div>
    </template>

    <div class="px-4 pb-6 space-y-5">
      <div v-if="isLoading" class="py-10 text-center space-y-2">
        <div class="w-7 h-7 border-2 border-[#0f766e] border-t-transparent rounded-full animate-spin mx-auto" />
        <p class="text-xs text-[#525c5a] dark:text-slate-400">Cargando detalle del turno...</p>
      </div>

      <div
        v-else-if="error"
        role="alert"
        class="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 text-center space-y-3"
      >
        <AlertCircle :size="24" class="text-[#ba1a1a] dark:text-rose-400 mx-auto" />
        <p class="text-sm font-semibold text-[#ba1a1a] dark:text-rose-300">{{ error }}</p>
        <button
          v-if="sessionId"
          type="button"
          @click="loadReport(sessionId)"
          class="min-h-[48px] px-4 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <RefreshCw :size="14" />
          <span>Reintentar</span>
        </button>
      </div>

      <template v-else-if="report">
        <!-- Metadatos compactos -->
        <div class="space-y-0.5 text-xs text-[#525c5a] dark:text-slate-400">
          <p>
            Abrió: {{ report.session.opened_by_name }} · {{ formatShiftDate(report.session.opened_at) }}
          </p>
          <p v-if="isClosed">
            Cerró: {{ report.session.closed_by_name || (report.session.forced_close ? 'Sistema (24h)' : 'Sin registro') }} · {{ formatShiftDate(report.session.closed_at) }}
          </p>
        </div>

        <!-- 3 cifras protagonistas del arqueo -->
        <div class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl divide-y divide-[#e6e3d3] dark:divide-[#333c48]">
          <div class="flex items-center justify-between px-4 py-3 min-h-[48px]">
            <span class="text-sm font-bold text-[#1c1c13] dark:text-slate-100">Esperado en cajón</span>
            <span class="font-mono tabular-nums text-sm font-bold text-[#1c1c13] dark:text-slate-100 text-right">
              {{ report.session.expected_balance !== null ? formatWithSign(report.session.expected_balance) : '—' }}
            </span>
          </div>

          <div class="flex items-center justify-between px-4 py-3 min-h-[48px]">
            <span class="text-sm font-bold text-[#1c1c13] dark:text-slate-100">Contado al cerrar</span>
            <span class="font-mono tabular-nums text-sm font-bold text-[#1c1c13] dark:text-slate-100 text-right">
              {{ report.session.actual_balance !== null ? formatWithSign(report.session.actual_balance) : 'Sin conteo' }}
            </span>
          </div>

          <div class="flex items-center justify-between px-4 py-3 min-h-[48px]">
            <span class="text-sm font-bold text-[#1c1c13] dark:text-slate-100">Diferencia</span>
            <span
              data-testid="shift-difference-value"
              class="font-mono tabular-nums text-sm font-bold text-right"
              :class="
                differenceValue === 0
                  ? 'text-[#0f766e] dark:text-[#14b8a6]'
                  : differenceValue !== null && differenceValue < 0
                    ? 'text-[#ba1a1a] dark:text-rose-400'
                    : 'text-[#9a3412] dark:text-amber-400'
              "
            >
              {{ differenceValue !== null ? formatWithSign(differenceValue) : 'Pendiente' }}
            </span>
          </div>
        </div>

        <!-- Divulgación progresiva -->
        <div>
          <button
            type="button"
            data-testid="shift-toggle-breakdown"
            @click="showFullBreakdown = !showFullBreakdown"
            class="min-h-[48px] inline-flex items-center gap-1.5 text-sm font-semibold text-[#0f766e] dark:text-[#14b8a6] hover:underline"
          >
            <span>{{ showFullBreakdown ? 'Ocultar desglose completo' : 'Ver desglose completo' }}</span>
            <ChevronDown
              :size="18"
              class="transition-transform duration-200"
              :class="showFullBreakdown ? 'rotate-180' : ''"
            />
          </button>
        </div>

        <!-- Desglose completo -->
        <div v-if="showFullBreakdown" class="space-y-4">
          <div class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl divide-y divide-[#e6e3d3] dark:divide-[#333c48]">
            <div class="flex items-center justify-between px-4 py-3 min-h-[48px]">
              <span class="text-sm text-[#525c5a] dark:text-slate-400">Base inicial</span>
              <span class="font-mono tabular-nums text-sm text-[#1c1c13] dark:text-slate-100">
                {{ formatWithSign(report.session.opening_balance) }}
              </span>
            </div>
            <div class="flex items-center justify-between px-4 py-3 min-h-[48px]">
              <span class="text-sm text-[#525c5a] dark:text-slate-400">Ingresos en efectivo</span>
              <span class="font-mono tabular-nums text-sm text-[#1c1c13] dark:text-slate-100">
                {{ formatWithSign(cashIncomeTotal) }}
              </span>
            </div>
            <div
              v-if="report.financial_summary.total_opex_expenses > 0"
              data-testid="shift-forensic-opex"
              class="flex items-center justify-between px-4 py-3 min-h-[48px]"
            >
              <span class="text-sm text-[#525c5a] dark:text-slate-400">Gastos de caja</span>
              <span class="font-mono tabular-nums text-sm text-[#ba1a1a] dark:text-rose-400">
                -{{ formatWithSign(report.financial_summary.total_opex_expenses) }}
              </span>
            </div>
            <div
              v-if="report.financial_summary.total_refunds > 0"
              data-testid="shift-forensic-refunds"
              class="flex items-center justify-between px-4 py-3 min-h-[48px]"
            >
              <span class="text-sm text-[#525c5a] dark:text-slate-400">Reembolsos</span>
              <span class="font-mono tabular-nums text-sm text-[#ba1a1a] dark:text-rose-400">
                -{{ formatWithSign(report.financial_summary.total_refunds) }}
              </span>
            </div>
          </div>

          <div class="px-2 space-y-2">
            <p class="text-xs font-semibold text-[#525c5a] dark:text-slate-400">Otros canales del turno</p>
            <div class="flex flex-col space-y-2 text-sm text-[#1c1c13] dark:text-slate-100">
              <div class="flex items-center justify-between">
                <span class="text-[#525c5a] dark:text-slate-400">Transferencias:</span>
                <span class="font-mono tabular-nums font-semibold whitespace-nowrap">
                  {{ formatWithSign(transferTotal) }}
                </span>
              </div>
              <div class="flex items-center justify-between">
                <span class="text-[#525c5a] dark:text-slate-400">Fiado:</span>
                <span class="font-mono tabular-nums font-semibold whitespace-nowrap">
                  {{ formatWithSign(creditTotal) }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="p-4 border-t border-[#e6e3d3] dark:border-[#333c48] bg-[#fdf9e9] dark:bg-[#12161a]">
        <button
          type="button"
          data-testid="shift-close-btn"
          @click="close"
          class="w-full min-h-[48px] bg-[#0f766e] text-white font-bold text-sm rounded-xl flex items-center justify-center active:scale-[0.99] transition-transform"
        >
          Cerrar
        </button>
      </div>
    </template>
  </BaseModal>
</template>
