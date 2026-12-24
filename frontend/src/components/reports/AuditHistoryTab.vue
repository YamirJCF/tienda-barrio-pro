<script setup lang="ts">
import { onMounted, onUnmounted, ref, computed, watch } from 'vue';
import {
  useHistory,
  type HistoryItem,
  type HistoryType,
  type DatePreset,
} from '../../composables/useHistory';
import { useAuthStore } from '../../stores/auth';
import { useEmployeesStore } from '../../stores/employees';
import { useNotifications } from '../../composables/useNotifications';
import { logger } from '../../utils/logger';
import SaleDetailModal from '../history/SaleDetailModal.vue';
import ShiftForensicDetailModal from '../history/ShiftForensicDetailModal.vue';
import HistoryMovementDetailModal from '../history/HistoryMovementDetailModal.vue';
import BaseModal from '../ui/BaseModal.vue';
import BaseListSkeleton from '../ui/BaseListSkeleton.vue';
import type { AuditSeverity } from '../../data/repositories/auditRepository';
import {
  Search,
  Calendar,
  SlidersHorizontal,
  ChevronRight,
  ChevronLeft,
  X,
  WifiOff,
  AlertCircle,
  RefreshCw,
} from 'lucide-vue-next';

const props = defineProps<{
  initialDomain?: string;
  initialSaleId?: string | null;
  initialSessionId?: string | null;
}>();

const VALID_DOMAINS: HistoryType[] = [
  'sales',
  'cash',
  'inventory',
  'expenses',
  'credits',
  'prices',
  'audit',
];

const domainOptions: Array<{ value: HistoryType; label: string }> = [
  { value: 'sales', label: 'Ventas' },
  { value: 'cash', label: 'Caja' },
  { value: 'inventory', label: 'Compras' },
  { value: 'expenses', label: 'Gastos' },
  { value: 'credits', label: 'Fiado' },
  { value: 'prices', label: 'Precios' },
  { value: 'audit', label: 'Seguridad' },
];

const authStore = useAuthStore();
const employeesStore = useEmployeesStore();
const { showWarning } = useNotifications();
const {
  filteredItems,
  isLoading,
  error,
  currentType,
  dateFilter,
  employeeFilter,
  auditSeverityFilter,
  searchQuery,
  activeDateLabel,
  fetchHistory,
  fetchAllHistory,
  setCustomDateRange,
  resetFilters,
} = useHistory();

const isOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true);
const handleOnline = () => { isOnline.value = true; };
const handleOffline = () => { isOnline.value = false; };

const employees = ref<Array<{ id: string; name: string }>>([]);

const loadEmployees = async () => {
  if (employees.value.length > 0 || !authStore.currentStore) return;
  try {
    await employeesStore.initialize(authStore.currentStore.id);
    employees.value = employeesStore.activeOperationalEmployees.map((e) => ({
      id: e.id,
      name: e.name,
    }));
  } catch (e) {
    logger.error('[AuditHistoryTab] Failed to load employees', e);
    showWarning('No se pudo cargar la lista de empleados.');
  }
};

// Modales de detalle
const showSaleDetail = ref(false);
const selectedSaleId = ref<string | null>(null);
const showShiftDetail = ref(false);
const selectedSessionId = ref<string | null>(null);
const selectedSessionSummary = ref<Record<string, unknown> | null>(null);
const showMovementDetail = ref(false);
const selectedMovementItem = ref<HistoryItem | null>(null);

// Modales de filtro y fecha (limpio por defecto: sin dominio seleccionado)
const selectedDomain = ref<HistoryType | null>(null);
const showFiltersSheet = ref(false);
const draftDomain = ref<HistoryType | null>(null);
const draftEmployee = ref<string>(employeeFilter.value || 'all');
const draftSeverity = ref<'all' | AuditSeverity>(auditSeverityFilter.value);

const reloadHistory = async () => {
  if (selectedDomain.value) {
    await fetchHistory(selectedDomain.value);
  } else {
    await fetchAllHistory();
  }
};

const showDateSheet = ref(false);
const todayBogota = computed(() =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
);
const draftDateFrom = ref(todayBogota.value);
const draftDateTo = ref(todayBogota.value);
const dateError = ref<string | null>(null);

// Calendario mensual interactivo (c7486adb / ef82a13a)
const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const calYear = ref(new Date().getFullYear());
const calMonth = ref(new Date().getMonth());

const calendarCells = computed(() => {
  const firstDay = new Date(calYear.value, calMonth.value, 1).getDay();
  const offset = (firstDay + 6) % 7;
  const daysInMonth = new Date(calYear.value, calMonth.value + 1, 0).getDate();
  const cells: Array<{ iso: string | null; day: number | null; disabled: boolean }> = [];

  for (let i = 0; i < offset; i++) {
    cells.push({ iso: null, day: null, disabled: true });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const mm = String(calMonth.value + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    const iso = `${calYear.value}-${mm}-${dd}`;
    cells.push({ iso, day: d, disabled: iso > todayBogota.value });
  }
  return cells;
});

const prevCalMonth = () => {
  if (calMonth.value === 0) {
    calMonth.value = 11;
    calYear.value -= 1;
  } else {
    calMonth.value -= 1;
  }
};

const nextCalMonth = () => {
  if (calMonth.value === 11) {
    calMonth.value = 0;
    calYear.value += 1;
  } else {
    calMonth.value += 1;
  }
};

const selectCalendarDay = (iso: string) => {
  dateError.value = null;
  if (!draftDateFrom.value || (draftDateFrom.value && draftDateTo.value && draftDateFrom.value !== draftDateTo.value)) {
    draftDateFrom.value = iso;
    draftDateTo.value = iso;
  } else if (iso < draftDateFrom.value) {
    draftDateTo.value = draftDateFrom.value;
    draftDateFrom.value = iso;
  } else {
    draftDateTo.value = iso;
  }
};

const openDateSheet = () => {
  dateError.value = null;
  const [y, m] = todayBogota.value.split('-');
  calYear.value = parseInt(y, 10);
  calMonth.value = parseInt(m, 10) - 1;
  showDateSheet.value = true;
};

const applyDateShortcut = async (preset: Exclude<DatePreset, 'custom'>) => {
  dateError.value = null;
  dateFilter.value = preset;
  showDateSheet.value = false;
  await reloadHistory();
};

const applyCustomDate = async () => {
  if (!draftDateFrom.value || !draftDateTo.value) {
    dateError.value = 'Selecciona ambas fechas.';
    return;
  }
  const from = new Date(`${draftDateFrom.value}T00:00:00`);
  const to = new Date(`${draftDateTo.value}T00:00:00`);
  if (from > to) {
    dateError.value = 'La fecha "Desde" no puede ser mayor que "Hasta".';
    return;
  }
  const diffDays = Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  if (diffDays > 90) {
    dateError.value = 'El rango máximo permitido es de 90 días.';
    return;
  }
  dateError.value = null;
  showDateSheet.value = false;
  setCustomDateRange(draftDateFrom.value, draftDateTo.value);
  await reloadHistory();
};

// Filtros (selección única de dominio opcional + sub-filtros)
const openFiltersSheet = () => {
  draftDomain.value = selectedDomain.value;
  draftEmployee.value = employeeFilter.value || 'all';
  draftSeverity.value = auditSeverityFilter.value;
  showFiltersSheet.value = true;
};

const toggleDraftDomain = (dom: HistoryType) => {
  draftDomain.value = draftDomain.value === dom ? null : dom;
};

const applyFilters = async () => {
  selectedDomain.value = draftDomain.value;
  employeeFilter.value = draftDomain.value === 'sales' && draftEmployee.value !== 'all' ? draftEmployee.value : null;
  auditSeverityFilter.value = draftDomain.value === 'audit' ? draftSeverity.value : 'all';
  showFiltersSheet.value = false;
  await reloadHistory();
};

const activeDomainLabel = computed(
  () => (selectedDomain.value ? domainOptions.find((d) => d.value === selectedDomain.value)?.label ?? 'Historial' : 'Historial')
);

const activeFilterChips = computed(() => {
  const chips: Array<{ key: string; label: string; remove: () => void }> = [];
  if (selectedDomain.value) {
    chips.push({
      key: 'domain',
      label: activeDomainLabel.value,
      remove: async () => {
        selectedDomain.value = null;
        employeeFilter.value = null;
        auditSeverityFilter.value = 'all';
        await reloadHistory();
      },
    });
  }
  if (selectedDomain.value === 'sales' && employeeFilter.value) {
    const emp = employees.value.find((e) => e.id === employeeFilter.value);
    chips.push({
      key: 'employee',
      label: emp?.name || 'Empleado',
      remove: async () => {
        employeeFilter.value = null;
        await reloadHistory();
      },
    });
  }
  if (selectedDomain.value === 'audit' && auditSeverityFilter.value !== 'all') {
    chips.push({
      key: 'severity',
      label: `Severidad: ${auditSeverityFilter.value}`,
      remove: async () => {
        auditSeverityFilter.value = 'all';
        await reloadHistory();
      },
    });
  }
  return chips;
});

const clearAllFilters = async () => {
  resetFilters();
  selectedDomain.value = null;
  await reloadHistory();
};

// Agrupación por día
const toBogotaDayKey = (iso: string): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));

const formatGroupHeader = (dayKey: string): string => {
  const today = todayBogota.value;
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(yesterdayDate);

  const parts = dayKey.split('-');
  const short = `${parseInt(parts[2], 10)} ${MONTH_SHORT[parseInt(parts[1], 10) - 1] || ''}`;
  if (dayKey === today) return `Hoy · ${short}`;
  if (dayKey === yesterday) return `Ayer · ${short}`;
  return short;
};

const groupedHistory = computed(() => {
  const groups = new Map<string, HistoryItem[]>();
  for (const item of filteredItems.value) {
    const key = toBogotaDayKey(item.date);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  return Array.from(groups.entries()).map(([dayKey, list]) => ({
    dayKey,
    label: formatGroupHeader(dayKey),
    items: list,
  }));
});

const formatRowTime = (iso: string): string =>
  new Intl.DateTimeFormat('es-CO', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(new Date(iso));

const handleRowClick = (item: HistoryItem) => {
  if (item.type === 'sales') {
    selectedSaleId.value = item.id;
    showSaleDetail.value = true;
    return;
  }
  if (item.type === 'cash') {
    selectedSessionId.value = item.id;
    selectedSessionSummary.value = (item.metadata ?? null) as Record<string, unknown> | null;
    showShiftDetail.value = true;
    return;
  }
  selectedMovementItem.value = item;
  showMovementDetail.value = true;
};

const handleSaleVoided = async () => {
  await reloadHistory();
};

watch(
  () => [props.initialDomain, props.initialSaleId, props.initialSessionId],
  ([domain, saleId, sessionId]) => {
    if (domain && VALID_DOMAINS.includes(domain as HistoryType)) {
      selectedDomain.value = domain as HistoryType;
      reloadHistory();
    }
    if (saleId) {
      selectedSaleId.value = saleId;
      showSaleDetail.value = true;
    }
    if (sessionId) {
      selectedSessionId.value = sessionId;
      showShiftDetail.value = true;
    }
  }
);

onMounted(async () => {
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  if (props.initialDomain && VALID_DOMAINS.includes(props.initialDomain as HistoryType)) {
    selectedDomain.value = props.initialDomain as HistoryType;
  }

  await loadEmployees();
  await reloadHistory();

  if (props.initialSaleId) {
    selectedSaleId.value = props.initialSaleId;
    showSaleDetail.value = true;
  } else if (props.initialSessionId) {
    selectedSessionId.value = props.initialSessionId;
    showShiftDetail.value = true;
  }
});

onUnmounted(() => {
  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
});
</script>

<template>
  <div class="px-4 pt-3 pb-6 flex flex-col gap-3">
    <!-- Buscador táctil 48px -->
    <div class="relative w-full">
      <Search
        :size="18"
        class="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#525c5a] dark:text-slate-400 pointer-events-none"
      />
      <label for="history-search-input" class="sr-only">Buscar venta, producto o cliente</label>
      <input
        id="history-search-input"
        v-model="searchQuery"
        type="search"
        placeholder="Buscar venta, producto o cliente..."
        class="w-full h-12 pl-10 pr-4 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-sm text-[#1c1c13] dark:text-slate-100 placeholder:text-[#525c5a] dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0f766e]"
      />
    </div>

    <!-- Fila compacta: Período + Filtros -->
    <div class="flex items-center justify-between gap-2 min-h-[48px]">
      <button
        type="button"
        data-testid="history-period-btn"
        aria-haspopup="dialog"
        :aria-expanded="showDateSheet"
        @click="openDateSheet"
        class="min-h-[48px] px-3 rounded-xl flex items-center gap-2 text-sm font-semibold text-[#1c1c13] dark:text-slate-100 hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-transform"
      >
        <Calendar :size="18" class="text-[#0f766e] dark:text-[#14b8a6]" />
        <span>{{ activeDateLabel }}</span>
      </button>

      <button
        type="button"
        data-testid="history-filters-btn"
        @click="openFiltersSheet"
        class="min-h-[48px] px-3 rounded-xl flex items-center gap-2 text-sm font-semibold text-[#1c1c13] dark:text-slate-100 hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-transform"
      >
        <SlidersHorizontal :size="18" />
        <span>Filtros</span>
        <span
          v-if="activeFilterChips.length > 0"
          class="w-5 h-5 rounded-full bg-[#0f766e] text-white text-xs font-bold flex items-center justify-center"
        >
          {{ activeFilterChips.length }}
        </span>
      </button>
    </div>

    <!-- Chips activos removibles -->
    <div v-if="activeFilterChips.length > 0" class="flex items-center flex-wrap gap-2">
      <button
        v-for="chip in activeFilterChips"
        :key="chip.key"
        type="button"
        @click="chip.remove()"
        class="min-h-[36px] px-3 rounded-full bg-[#e6f4f2] dark:bg-teal-950/60 text-[#0f766e] dark:text-[#14b8a6] text-xs font-semibold inline-flex items-center gap-1.5"
      >
        <span>{{ chip.label }}</span>
        <X :size="14" />
      </button>
      <button
        type="button"
        @click="clearAllFilters"
        class="min-h-[36px] px-2 text-xs font-semibold text-[#0f766e] dark:text-[#14b8a6] hover:underline"
      >
        Limpiar
      </button>
    </div>

    <!-- Banner offline N3 -->
    <div
      v-if="!isOnline"
      role="alert"
      data-testid="history-error-banner"
      class="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-center justify-between gap-3"
    >
      <div class="flex items-center gap-3 min-w-0">
        <WifiOff :size="20" class="text-[#9a3412] dark:text-amber-400 shrink-0" />
        <p class="text-sm text-[#9a3412] dark:text-amber-300">
          Sin conexión a internet. El historial requiere conexión en línea.
        </p>
      </div>
      <button
        type="button"
        data-testid="history-retry-btn"
        @click="reloadHistory"
        class="min-h-[48px] px-3 rounded-lg bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
      >
        <RefreshCw :size="14" />
        <span>Reintentar</span>
      </button>
    </div>

    <!-- Banner error N3 -->
    <div
      v-else-if="error"
      role="alert"
      data-testid="history-error-banner"
      class="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 flex items-center justify-between gap-3"
    >
      <div class="flex items-start gap-2.5 min-w-0">
        <AlertCircle :size="20" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
        <p class="text-sm text-[#ba1a1a] dark:text-rose-300">{{ error }}</p>
      </div>
      <button
        type="button"
        data-testid="history-retry-btn"
        @click="reloadHistory"
        class="min-h-[48px] px-3 rounded-lg bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
      >
        <RefreshCw :size="14" />
        <span>Reintentar</span>
      </button>
    </div>

    <BaseListSkeleton v-else-if="isLoading" :count="5" />

    <!-- Empty state -->
    <div
      v-else-if="groupedHistory.length === 0"
      class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl p-6 text-center space-y-1"
    >
      <p class="text-sm font-semibold text-[#1c1c13] dark:text-slate-100">
        {{ selectedDomain ? `Sin movimientos en ${activeDomainLabel.toLowerCase()}` : 'Sin movimientos en este período' }}
      </p>
      <p class="text-xs text-[#525c5a] dark:text-slate-400">
        Prueba cambiar el período o los filtros.
      </p>
    </div>

    <!-- Lista agrupada por fecha -->
    <template v-else>
      <section
        v-for="group in groupedHistory"
        :key="group.dayKey"
        class="flex flex-col gap-1.5 mt-1"
      >
        <h2 class="text-xs font-bold text-[#525c5a] dark:text-slate-400 px-1">
          {{ group.label }}
        </h2>
        <ul class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl divide-y divide-[#e6e3d3] dark:divide-[#333c48] overflow-hidden">
          <li v-for="item in group.items" :key="item.id">
            <button
              type="button"
              data-testid="history-row"
              @click="handleRowClick(item)"
              class="w-full min-h-[60px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f2eede]/50 dark:hover:bg-[#29303a]/50 active:bg-[#f2eede] dark:active:bg-[#29303a] transition-colors"
            >
              <div class="min-w-0 flex-1">
                <p class="text-sm font-semibold text-[#1c1c13] dark:text-slate-100 truncate">
                  {{ item.title }}
                </p>
                <p class="text-xs text-[#525c5a] dark:text-slate-400 truncate">
                  {{ formatRowTime(item.date) }} · {{ item.user || 'Admin' }} · {{ item.subtitle }}
                </p>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span
                  v-if="item.amountFormatted"
                  class="font-mono tabular-nums text-sm font-bold text-right"
                  :class="
                    item.badge?.text?.toLowerCase().includes('anulad')
                      ? 'text-[#ba1a1a] dark:text-rose-400'
                      : 'text-[#1c1c13] dark:text-slate-100'
                  "
                >
                  {{ item.amountFormatted }}
                </span>
                <ChevronRight :size="18" class="text-[#525c5a] dark:text-slate-400" />
              </div>
            </button>
          </li>
        </ul>
      </section>
    </template>

    <!-- Sheet: Filtrar historial (selección única de dominio) -->
    <BaseModal
      v-model="showFiltersSheet"
      variant="sheet"
      title="Filtrar historial"
      showCloseButton
    >
      <div class="p-4 space-y-5">
        <div class="flex flex-wrap gap-2" role="radiogroup" aria-label="Dominio">
          <button
            v-for="dom in domainOptions"
            :key="dom.value"
            type="button"
            role="radio"
            :aria-checked="draftDomain === dom.value"
            :data-testid="`history-domain-${dom.value}`"
            @click="toggleDraftDomain(dom.value)"
            class="min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors"
            :class="
              draftDomain === dom.value
                ? 'bg-[#0f766e] text-white'
                : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
            "
          >
            {{ dom.label }}
          </button>
        </div>

        <!-- Sub-filtro Empleado (solo Ventas) -->
        <div v-if="draftDomain === 'sales' && employees.length > 0" class="space-y-2">
          <p class="text-xs font-semibold text-[#525c5a] dark:text-slate-400">Vendedor</p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              @click="draftEmployee = 'all'"
              class="min-h-[40px] px-3 rounded-full text-xs font-semibold"
              :class="
                draftEmployee === 'all'
                  ? 'bg-[#0f766e] text-white'
                  : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
              "
            >
              Todos
            </button>
            <button
              v-for="emp in employees"
              :key="emp.id"
              type="button"
              @click="draftEmployee = emp.id"
              class="min-h-[40px] px-3 rounded-full text-xs font-semibold"
              :class="
                draftEmployee === emp.id
                  ? 'bg-[#0f766e] text-white'
                  : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
              "
            >
              {{ emp.name }}
            </button>
          </div>
        </div>

        <!-- Sub-filtro Severidad (solo Seguridad) -->
        <div v-if="draftDomain === 'audit'" class="space-y-2">
          <p class="text-xs font-semibold text-[#525c5a] dark:text-slate-400">Severidad</p>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="sev in ([
                { value: 'all', label: 'Todas' },
                { value: 'critical', label: 'Crítico' },
                { value: 'warning', label: 'Alerta' },
                { value: 'info', label: 'Info' },
              ] as const)"
              :key="sev.value"
              type="button"
              @click="draftSeverity = sev.value"
              class="min-h-[40px] px-3 rounded-full text-xs font-semibold"
              :class="
                draftSeverity === sev.value
                  ? 'bg-[#0f766e] text-white'
                  : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
              "
            >
              {{ sev.label }}
            </button>
          </div>
        </div>

        <button
          type="button"
          data-testid="history-apply-filters-btn"
          @click="applyFilters"
          class="w-full min-h-[48px] bg-[#0f766e] text-white rounded-xl text-sm font-bold active:scale-[0.99]"
        >
          Aplicar filtros
        </button>
      </div>
    </BaseModal>

    <!-- Sheet: Seleccionar período con calendario interactivo -->
    <BaseModal
      v-model="showDateSheet"
      variant="sheet"
      title="Seleccionar período"
      showCloseButton
    >
      <div class="p-4 space-y-4">
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            @click="applyDateShortcut('today')"
            class="min-h-[44px] px-3.5 rounded-full text-xs font-semibold"
            :class="
              dateFilter === 'today'
                ? 'bg-[#0f766e] text-white'
                : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
            "
          >
            Hoy
          </button>
          <button
            type="button"
            @click="applyDateShortcut('week')"
            class="min-h-[44px] px-3.5 rounded-full text-xs font-semibold"
            :class="
              dateFilter === 'week'
                ? 'bg-[#0f766e] text-white'
                : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
            "
          >
            Últimos 7 días
          </button>
          <button
            type="button"
            @click="applyDateShortcut('month')"
            class="min-h-[44px] px-3.5 rounded-full text-xs font-semibold"
            :class="
              dateFilter === 'month'
                ? 'bg-[#0f766e] text-white'
                : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
            "
          >
            Este mes
          </button>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div>
            <label for="hist-date-from" class="block text-xs text-[#525c5a] dark:text-slate-400 mb-1">Desde</label>
            <input
              id="hist-date-from"
              v-model="draftDateFrom"
              type="date"
              :max="todayBogota"
              class="w-full min-h-[44px] px-3 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm text-[#1c1c13] dark:text-slate-100"
            />
          </div>
          <div>
            <label for="hist-date-to" class="block text-xs text-[#525c5a] dark:text-slate-400 mb-1">Hasta</label>
            <input
              id="hist-date-to"
              v-model="draftDateTo"
              type="date"
              :max="todayBogota"
              class="w-full min-h-[44px] px-3 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm text-[#1c1c13] dark:text-slate-100"
            />
          </div>
        </div>

        <!-- Calendario mensual -->
        <div class="bg-[#f2eede]/70 dark:bg-[#1e232a] rounded-xl p-3 space-y-2">
          <div class="flex items-center justify-between px-1">
            <button
              type="button"
              aria-label="Mes anterior"
              @click="prevCalMonth"
              class="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[#e6e3d3]/60 dark:hover:bg-[#29303a]"
            >
              <ChevronLeft :size="18" />
            </button>
            <span class="text-sm font-semibold capitalize text-[#1c1c13] dark:text-slate-100">
              {{ MONTH_NAMES[calMonth] }} {{ calYear }}
            </span>
            <button
              type="button"
              aria-label="Mes siguiente"
              @click="nextCalMonth"
              class="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[#e6e3d3]/60 dark:hover:bg-[#29303a]"
            >
              <ChevronRight :size="18" />
            </button>
          </div>
          <div class="grid grid-cols-7 text-center text-xs font-semibold text-[#525c5a] dark:text-slate-400">
            <span>L</span><span>M</span><span>X</span><span>J</span><span>V</span><span>S</span><span>D</span>
          </div>
          <div class="grid grid-cols-7 gap-y-1 text-center">
            <template v-for="(cell, idx) in calendarCells" :key="idx">
              <div v-if="!cell.iso" class="h-9" />
              <button
                v-else
                type="button"
                :disabled="cell.disabled"
                @click="selectCalendarDay(cell.iso)"
                class="h-9 w-full flex items-center justify-center text-xs rounded-full transition-colors"
                :class="[
                  cell.disabled
                    ? 'text-[#525c5a]/30 dark:text-slate-600 cursor-not-allowed'
                    : cell.iso === draftDateFrom || cell.iso === draftDateTo
                      ? 'bg-[#0f766e] text-white font-bold'
                      : cell.iso > draftDateFrom && cell.iso < draftDateTo
                        ? 'bg-[#0f766e]/20 text-[#0f766e] dark:text-[#14b8a6] font-semibold'
                        : 'text-[#1c1c13] dark:text-slate-200 hover:bg-[#e6e3d3]/60 dark:hover:bg-[#29303a]',
                ]"
              >
                {{ cell.day }}
              </button>
            </template>
          </div>
        </div>

        <p v-if="dateError" role="alert" class="text-xs font-medium text-[#ba1a1a] dark:text-rose-400">
          {{ dateError }}
        </p>

        <button
          type="button"
          data-testid="history-apply-date-btn"
          @click="applyCustomDate"
          class="w-full min-h-[48px] bg-[#0f766e] text-white rounded-xl text-sm font-bold active:scale-[0.99]"
        >
          Aplicar
        </button>
      </div>
    </BaseModal>

    <!-- Modales de detalle forense -->
    <SaleDetailModal
      v-model="showSaleDetail"
      :sale-id="selectedSaleId"
      @voided="handleSaleVoided"
    />

    <ShiftForensicDetailModal
      v-model="showShiftDetail"
      :session-id="selectedSessionId"
      :session-summary="selectedSessionSummary"
    />

    <HistoryMovementDetailModal
      v-model="showMovementDetail"
      :item="selectedMovementItem"
    />
  </div>
</template>
