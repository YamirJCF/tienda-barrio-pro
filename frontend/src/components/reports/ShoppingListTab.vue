<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { SlidersHorizontal, X, AlertCircle, RefreshCw, Search, ChevronDown, Check } from 'lucide-vue-next';
import { useFinancialStore, type SmartSupplyItem } from '../../stores/financial';
import { useInventoryStore } from '../../stores/inventory';
import { useAuthStore } from '../../stores/auth';
import suppliersRepository, { type Supplier } from '../../data/repositories/suppliersRepository';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import { useNotifications } from '../../composables/useNotifications';
import BaseModal from '../ui/BaseModal.vue';
import BaseListSkeleton from '../ui/BaseListSkeleton.vue';

interface ShoppingRow {
  productId: string;
  productName: string;
  currentStock: number;
  unit: string;
  daysRemaining: number | null;
  qtyInput: string;
  isDecimal: boolean;
}

const router = useRouter();
const financialStore = useFinancialStore();
const inventoryStore = useInventoryStore();
const authStore = useAuthStore();
const { formatQuantity, formatDecimal } = useCurrencyFormat();
const { showSuccess } = useNotifications();

const coverageDays = ref<number | null>(null);
const selectedSupplierId = ref<string | null>(null);
const suppliers = ref<Supplier[]>([]);
const suppliersError = ref<string | null>(null);
const isLoadingSuppliers = ref(false);

const rows = ref<ShoppingRow[]>([]);
const removedStack = ref<Array<{ row: ShoppingRow; index: number }>>([]);
const lastRemovedName = ref<string | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | null = null;

const showFiltersSheet = ref(false);
const showAddSheet = ref(false);
const showSupplierMenu = ref(false);
const filterDateFrom = ref('');
const filterDateTo = ref('');
const addSearch = ref('');
const copiedFeedback = ref(false);

const dateRangeValidation = computed(() => {
  const from = filterDateFrom.value.trim();
  const to = filterDateTo.value.trim();
  if (!from && !to) {
    return { active: false, valid: true, days: null as number | null, error: null as string | null };
  }
  if (!from || !to) {
    return {
      active: true,
      valid: false,
      days: null as number | null,
      error: 'Selecciona ambas fechas (Desde y Hasta).',
    };
  }
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  const diffDays = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  if (Number.isNaN(diffDays) || diffDays < 1) {
    return {
      active: true,
      valid: false,
      days: null as number | null,
      error: 'La fecha "Hasta" debe ser igual o posterior a "Desde".',
    };
  }
  if (diffDays > 365) {
    return {
      active: true,
      valid: false,
      days: null as number | null,
      error: 'El rango máximo permitido es de 365 días.',
    };
  }
  return { active: true, valid: true, days: diffDays, error: null as string | null };
});

const canApplyFilters = computed(() => dateRangeValidation.value.valid);

const selectCoveragePreset = (days: number) => {
  coverageDays.value = coverageDays.value === days ? null : days;
  filterDateFrom.value = '';
  filterDateTo.value = '';
};

const selectedSupplierLabel = computed(() => {
  if (!selectedSupplierId.value) return 'Todos';
  return suppliers.value.find((s) => s.id === selectedSupplierId.value)?.name ?? 'Todos';
});

const openFiltersSheet = () => {
  showSupplierMenu.value = false;
  showFiltersSheet.value = true;
};

const selectSupplierOption = (id: string | null) => {
  selectedSupplierId.value = id;
  showSupplierMenu.value = false;
};

const openDatePicker = (event: MouseEvent) => {
  const input = event.currentTarget as HTMLInputElement | null;
  if (input && typeof input.showPicker === 'function') {
    input.showPicker();
  }
};

const decimalUnits = new Set(['kg', 'lb', 'g', 'l', 'ml']);
const coverageOptions = [3, 7, 15, 30];

const isDecimalUnit = (unit?: string | null) =>
  decimalUnits.has((unit || 'und').trim().toLowerCase());

const toInputValue = (val: number, isDec: boolean): string =>
  isDec ? formatDecimal(val, 1) : String(Math.max(1, Math.round(val)));

const syncRowsFromStore = (items: SmartSupplyItem[]) => {
  rows.value = items
    .filter((item) => Number(item.suggested_qty ?? 0) > 0)
    .map((item) => {
      const unit = (item.measurement_unit || 'und').trim();
      const isDec = isDecimalUnit(unit);
      return {
        productId: item.product_id,
        productName: item.product_name,
        currentStock: Number(item.current_stock ?? 0),
        unit,
        daysRemaining: item.days_remaining ?? item.doi ?? null,
        qtyInput: toInputValue(Number(item.suggested_qty ?? 1), isDec),
        isDecimal: isDec,
      };
    });
};

const daysLabel = (days: number | null): string => {
  if (days === null || days >= 999) return 'Pedido manual';
  const rounded = Math.max(0, Math.round(days));
  if (rounded <= 0) return 'Agotado hoy';
  if (rounded === 1) return 'Queda 1 día';
  return `Quedan ${rounded} días`;
};

const isUrgentDays = (days: number | null): boolean => days !== null && days <= 2;

const removeRow = (index: number) => {
  const [removed] = rows.value.splice(index, 1);
  if (!removed) return;
  removedStack.value.push({ row: removed, index });
  lastRemovedName.value = removed.productName;
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    lastRemovedName.value = null;
  }, 6000);
};

const handleUndo = () => {
  const last = removedStack.value.pop();
  if (!last) return;
  const insertAt = Math.min(last.index, rows.value.length);
  rows.value.splice(insertAt, 0, last.row);
  lastRemovedName.value = null;
  if (undoTimer) clearTimeout(undoTimer);
};

const openStockReview = (productId: string) => {
  router.push({ path: '/inventory', query: { productId, tab: 'batches' } });
};

const availableToAdd = computed(() => {
  const existingIds = new Set(rows.value.map((r) => r.productId));
  const q = addSearch.value.trim().toLowerCase();
  return inventoryStore.products
    .filter((p) => !existingIds.has(String(p.id)))
    .filter((p) => !q || p.name.toLowerCase().includes(q))
    .slice(0, 25);
});

const addManualProduct = (p: {
  id: string | number;
  name: string;
  stock: number | { toNumber(): number };
  measurementUnit?: string;
}) => {
  const unit = (p.measurementUnit || 'und').trim();
  const isDec = isDecimalUnit(unit);
  const numericStock = typeof p.stock === 'number' ? p.stock : p.stock.toNumber();
  rows.value.push({
    productId: String(p.id),
    productName: p.name,
    currentStock: Number(numericStock || 0),
    unit,
    daysRemaining: null,
    qtyInput: isDec ? '1,0' : '1',
    isDecimal: isDec,
  });
  showAddSheet.value = false;
  addSearch.value = '';
};

const applyFilters = async () => {
  if (!canApplyFilters.value) return;
  if (dateRangeValidation.value.active && dateRangeValidation.value.days !== null) {
    coverageDays.value = dateRangeValidation.value.days;
  }
  showSupplierMenu.value = false;
  showFiltersSheet.value = false;
  await financialStore.loadSmartSupply(coverageDays.value ?? undefined, selectedSupplierId.value);
  syncRowsFromStore(financialStore.smartSupply);
};

const copyList = async () => {
  if (rows.value.length === 0) return;
  const lines = rows.value.map((r) => `• ${r.productName}: ${r.qtyInput} ${r.unit}`);
  const header = coverageDays.value ? `Lista de compras (para ${coverageDays.value} días):` : 'Lista de compras:';
  const text = `${header}\n${lines.join('\n')}`;
  try {
    await navigator.clipboard.writeText(text);
    copiedFeedback.value = true;
    showSuccess('Lista copiada');
    setTimeout(() => {
      copiedFeedback.value = false;
    }, 1500);
  } catch {
    showSuccess('Lista preparada');
  }
};

const loadSuppliers = async () => {
  const storeId = authStore.currentStore?.id || authStore.currentUser?.storeId;
  if (!storeId) {
    suppliers.value = [];
    suppliersError.value = null;
    return;
  }
  isLoadingSuppliers.value = true;
  suppliersError.value = null;
  try {
    suppliers.value = await suppliersRepository.listByStore(storeId);
  } catch (err) {
    suppliers.value = [];
    suppliersError.value = err instanceof Error ? err.message : 'No se pudieron cargar los proveedores';
  } finally {
    isLoadingSuppliers.value = false;
  }
};

const loadInitial = async () => {
  await financialStore.loadSmartSupply(coverageDays.value ?? undefined, selectedSupplierId.value);
  syncRowsFromStore(financialStore.smartSupply);
  await loadSuppliers();
};

onMounted(async () => {
  await loadInitial();
});
</script>

<template>
  <div class="px-4 pt-4 pb-36 space-y-5">
    <!-- Fila superior de estado + Filtros -->
    <section class="flex items-center justify-between gap-3">
      <div>
        <h2
          data-testid="buy-count-heading"
          class="text-base font-bold text-[#1c1c13] dark:text-slate-100"
        >
          {{ rows.length }} productos por pedir
        </h2>
        <p class="text-xs mt-0.5 text-[#525c5a] dark:text-slate-400">
          {{ coverageDays ? `Para ${coverageDays} días` : 'Sin filtro' }}
        </p>
      </div>
      <button
        type="button"
        data-testid="buy-filters-btn"
        @click="openFiltersSheet"
        class="min-h-[48px] px-3 rounded-lg flex items-center gap-2 text-sm font-semibold text-[#1c1c13] dark:text-slate-100 hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-transform shrink-0"
      >
        <SlidersHorizontal :size="18" class="text-[#525c5a] dark:text-slate-400" />
        <span>Filtros</span>
      </button>
    </section>

    <!-- Banner N3 error -->
    <div
      v-if="financialStore.smartSupplyError"
      role="alert"
      class="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 flex items-center justify-between gap-3"
    >
      <div class="flex items-start gap-2.5 min-w-0">
        <AlertCircle :size="20" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
        <p class="text-sm text-[#ba1a1a] dark:text-rose-300">{{ financialStore.smartSupplyError }}</p>
      </div>
      <button
        type="button"
        @click="loadInitial"
        class="min-h-[48px] px-3 rounded-lg bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
      >
        <RefreshCw :size="14" />
        <span>Reintentar</span>
      </button>
    </div>

    <BaseListSkeleton v-else-if="financialStore.isLoadingSmartSupply && rows.length === 0" :count="4" />

    <!-- Empty state -->
    <div
      v-else-if="rows.length === 0"
      class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl p-6 text-center space-y-2"
    >
      <p class="text-sm font-semibold text-[#1c1c13] dark:text-slate-100">
        {{ coverageDays ? `Todo surtido para ${coverageDays} días` : 'Todo surtido' }}
      </p>
      <p class="text-xs text-[#525c5a] dark:text-slate-400">
        Puedes agregar productos manualmente con "+ Agregar".
      </p>
    </div>

    <!-- Lista editorial sin tarjetas ni divisores (Stitch f343680e actualizado) -->
    <section v-else aria-label="Lista de compras sugerida" class="space-y-4">
      <article
        v-for="(item, idx) in rows"
        :key="item.productId"
        class="flex items-center justify-between gap-3 w-full"
      >
        <button
          type="button"
          @click="openStockReview(item.productId)"
          class="min-w-0 flex-1 text-left py-1 rounded-lg hover:bg-[#f2eede]/50 dark:hover:bg-[#1e232a]/60 transition-colors"
        >
          <h3 class="text-base font-semibold text-[#1c1c13] dark:text-slate-100 truncate">
            {{ item.productName }}
          </h3>
          <p class="text-xs truncate text-[#57534e] dark:text-slate-400">
            <span class="font-mono tabular-nums">{{ formatQuantity(item.currentStock, item.unit) }}</span>
            ·
            <span
              :class="
                isUrgentDays(item.daysRemaining)
                  ? 'font-semibold text-[#9a3412] dark:text-amber-400'
                  : ''
              "
            >
              {{ daysLabel(item.daysRemaining) }}
            </span>
          </p>
        </button>

        <div class="flex items-center shrink-0 gap-2">
          <div class="inline-flex items-center bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-lg h-9 px-2 focus-within:ring-2 focus-within:ring-[#0f766e] focus-within:border-[#0f766e]">
            <label :for="`qty-${item.productId}`" class="sr-only">
              Cantidad {{ item.productName }} en {{ item.unit }}
            </label>
            <input
              :id="`qty-${item.productId}`"
              v-model="item.qtyInput"
              :aria-label="`Cantidad ${item.productName}`"
              type="text"
              inputmode="decimal"
              class="w-12 bg-transparent border-0 p-0 text-right font-mono tabular-nums font-semibold text-xs text-[#1c1c13] dark:text-slate-100 focus:ring-0 focus:outline-none"
            />
          </div>
          <span class="text-xs text-[#525c5a] dark:text-slate-400 select-none w-7">
            {{ item.unit }}
          </span>

          <button
            type="button"
            :aria-label="`Quitar ${item.productName} de la lista`"
            @click="removeRow(idx)"
            class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-[#525c5a] dark:text-slate-400 hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <X :size="18" />
          </button>
        </div>
      </article>
    </section>

    <!-- Barra discreta Deshacer (N2) -->
    <div
      v-if="lastRemovedName"
      role="status"
      data-testid="buy-undo-bar"
      class="fixed bottom-[136px] left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-md z-40 bg-[#1c1c13] dark:bg-slate-100 text-[#fdf9e9] dark:text-[#12161a] rounded-xl px-4 min-h-[48px] flex items-center justify-between shadow-sm"
    >
      <span class="text-sm truncate">Quitaste {{ lastRemovedName }}</span>
      <button
        type="button"
        @click="handleUndo"
        class="min-h-[48px] px-2 text-sm font-bold text-[#7df7e3] dark:text-[#0f766e] active:scale-95 shrink-0"
      >
        Deshacer
      </button>
    </div>

    <!-- Barra fija de acciones al alcance del pulgar -->
    <div class="fixed bottom-16 left-1/2 -translate-x-1/2 w-full max-w-md z-30 bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#333c48] p-3 flex items-center gap-3">
      <button
        type="button"
        data-testid="buy-add-btn"
        @click="showAddSheet = true"
        class="min-h-[48px] px-4 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm font-semibold text-[#1c1c13] dark:text-slate-100 active:scale-95 transition-transform shrink-0"
      >
        + Agregar
      </button>
      <button
        type="button"
        data-testid="buy-copy-btn"
        :disabled="rows.length === 0"
        @click="copyList"
        class="flex-1 min-h-[48px] px-4 bg-[#0f766e] text-white rounded-xl text-sm font-bold disabled:opacity-40 active:scale-[0.99] transition-transform"
      >
        {{ copiedFeedback ? 'Lista copiada' : `Copiar lista (${rows.length})` }}
      </button>
    </div>

    <!-- Sheet: Filtros de Comprar (Stitch f343680e actualizado) -->
    <BaseModal
      v-model="showFiltersSheet"
      variant="sheet"
      title="Filtrar lista"
      showCloseButton
    >
      <div class="p-5 space-y-5 overflow-visible">
        <div class="space-y-2.5">
          <p class="text-xs font-semibold text-[#57534e] dark:text-slate-400">Días de cobertura</p>
          <div class="grid grid-cols-4 gap-2">
            <button
              v-for="d in coverageOptions"
              :key="d"
              type="button"
              @click="selectCoveragePreset(d)"
              class="min-h-[44px] rounded-2xl text-sm font-semibold border transition-all active:scale-95"
              :class="
                coverageDays === d && !filterDateFrom && !filterDateTo
                  ? 'bg-[#0f766e] border-[#0f766e] text-white'
                  : 'bg-white dark:bg-[#1e232a] border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200 hover:bg-[#f8f4e4] dark:hover:bg-[#29303a]'
              "
            >
              {{ d }}d
            </button>
          </div>
        </div>

        <div class="space-y-2.5">
          <p class="text-xs font-semibold text-[#57534e] dark:text-slate-400">Rango de fechas</p>
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1">
              <label for="filter-date-from" class="block text-xs text-[#57534e] dark:text-slate-400">Desde</label>
              <input
                id="filter-date-from"
                v-model="filterDateFrom"
                type="date"
                @click="openDatePicker"
                class="w-full min-h-[44px] cursor-pointer bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-3 py-2 text-sm text-[#1c1c13] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e]"
              />
            </div>
            <div class="space-y-1">
              <label for="filter-date-to" class="block text-xs text-[#57534e] dark:text-slate-400">Hasta</label>
              <input
                id="filter-date-to"
                v-model="filterDateTo"
                type="date"
                @click="openDatePicker"
                class="w-full min-h-[44px] cursor-pointer bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-3 py-2 text-sm text-[#1c1c13] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e]"
              />
            </div>
          </div>
          <p
            v-if="dateRangeValidation.error"
            role="alert"
            class="text-xs font-medium text-[#ba1a1a] dark:text-rose-400"
          >
            {{ dateRangeValidation.error }}
          </p>
        </div>

        <div class="space-y-2.5 relative">
          <p class="text-xs font-semibold text-[#57534e] dark:text-slate-400">Proveedor</p>
          <button
            type="button"
            data-testid="buy-supplier-dropdown-trigger"
            :aria-expanded="showSupplierMenu"
            aria-haspopup="listbox"
            @click="showSupplierMenu = !showSupplierMenu"
            class="w-full min-h-[44px] bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-3.5 py-2 text-sm font-semibold text-[#1c1c13] dark:text-slate-100 flex items-center justify-between focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e]"
          >
            <span class="truncate">{{ selectedSupplierLabel }}</span>
            <ChevronDown
              :size="18"
              class="text-[#525c5a] dark:text-slate-400 shrink-0 transition-transform"
              :class="{ 'rotate-180': showSupplierMenu }"
            />
          </button>

          <p
            v-if="suppliersError"
            role="alert"
            class="text-xs font-medium text-[#ba1a1a] dark:text-rose-400 flex items-center justify-between gap-2"
          >
            <span>{{ suppliersError }}</span>
            <button type="button" @click="loadSuppliers" class="underline shrink-0">Reintentar</button>
          </p>

          <!-- Menú superpuesto hacia arriba (no empuja "Aplicar" ni se corta) -->
          <div
            v-if="showSupplierMenu"
            role="listbox"
            aria-label="Seleccionar proveedor"
            class="absolute left-0 right-0 bottom-full mb-1.5 z-50 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-2xl shadow-xl max-h-60 overflow-y-auto py-1 divide-y divide-[#e6e3d3]/60 dark:divide-[#333c48]/60"
          >
            <div v-if="isLoadingSuppliers" class="px-4 py-3 text-xs text-[#57534e] dark:text-slate-400">
              Cargando proveedores...
            </div>
            <template v-else>
              <button
                type="button"
                role="option"
                :aria-selected="selectedSupplierId === null"
                @click="selectSupplierOption(null)"
                class="w-full px-4 py-2.5 min-h-[44px] text-sm flex items-center justify-between text-left hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a] text-[#1c1c13] dark:text-slate-200"
              >
                <span>Todos</span>
              </button>
              <button
                v-for="sup in suppliers"
                :key="sup.id"
                type="button"
                role="option"
                :aria-selected="selectedSupplierId === sup.id"
                @click="selectSupplierOption(sup.id)"
                class="w-full px-4 py-2.5 min-h-[44px] text-sm flex items-center justify-between text-left hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a]"
                :class="selectedSupplierId === sup.id ? 'font-bold text-[#0f766e] dark:text-[#14b8a6] bg-[#e6f4f2] dark:bg-[#0f766e]/20' : 'text-[#1c1c13] dark:text-slate-200'"
              >
                <span class="truncate">{{ sup.name }}</span>
                <Check v-if="selectedSupplierId === sup.id" :size="16" class="shrink-0 ml-2" />
              </button>
            </template>
          </div>
        </div>

        <button
          type="button"
          data-testid="buy-filters-apply-btn"
          :disabled="!canApplyFilters"
          @click="applyFilters"
          class="w-full min-h-[48px] rounded-2xl bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-bold flex items-center justify-center active:scale-95 transition-transform disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Aplicar
        </button>
      </div>
    </BaseModal>

    <!-- Sheet: + Agregar producto manual -->
    <BaseModal
      v-model="showAddSheet"
      variant="sheet"
      title="Agregar a la lista"
      showCloseButton
    >
      <div class="p-4 space-y-3">
        <div class="relative">
          <Search :size="18" class="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#525c5a] dark:text-slate-400 pointer-events-none" />
          <input
            v-model="addSearch"
            type="search"
            placeholder="Buscar producto..."
            class="w-full h-12 pl-10 pr-4 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-sm text-[#1c1c13] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0f766e]"
          />
        </div>

        <div
          v-if="availableToAdd.length === 0"
          class="py-6 text-center text-xs text-[#525c5a] dark:text-slate-400"
        >
          Sin productos disponibles para agregar.
        </div>

        <div
          v-else
          class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl divide-y divide-[#e6e3d3] dark:divide-[#333c48] max-h-72 overflow-y-auto"
        >
          <button
            v-for="p in availableToAdd"
            :key="p.id"
            type="button"
            @click="addManualProduct(p)"
            class="w-full px-4 py-3 min-h-[52px] flex items-center justify-between text-left hover:bg-[#f2eede]/50 dark:hover:bg-[#29303a]/50"
          >
            <span class="text-sm font-medium text-[#1c1c13] dark:text-slate-100 truncate">
              {{ p.name }}
            </span>
            <span class="text-xs font-mono tabular-nums text-[#525c5a] dark:text-slate-400 shrink-0 ml-2">
              {{ formatQuantity(p.stock, p.measurementUnit) }}
            </span>
          </button>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
