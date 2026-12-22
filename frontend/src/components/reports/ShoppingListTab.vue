<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { SlidersHorizontal, X, AlertCircle, RefreshCw, Search } from 'lucide-vue-next';
import { useFinancialStore, type SmartSupplyItem } from '../../stores/financial';
import { useInventoryStore } from '../../stores/inventory';
import { useAuthStore } from '../../stores/auth';
import suppliersRepository, { type SupplierSummaryRow } from '../../data/repositories/suppliersRepository';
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

const coverageDays = ref(7);
const selectedSupplierId = ref<string | null>(null);
const suppliers = ref<SupplierSummaryRow[]>([]);

const rows = ref<ShoppingRow[]>([]);
const removedStack = ref<Array<{ row: ShoppingRow; index: number }>>([]);
const lastRemovedName = ref<string | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | null = null;

const showFiltersSheet = ref(false);
const showAddSheet = ref(false);
const addSearch = ref('');
const copiedFeedback = ref(false);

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

const calculatedTimeLabel = computed(() => {
  const firstTs = financialStore.smartSupply[0]?.calculated_at;
  const d = firstTs ? new Date(firstTs) : new Date();
  return new Intl.DateTimeFormat('es-CO', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(d);
});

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

const addManualProduct = (p: { id: string | number; name: string; stock: number; measurementUnit?: string }) => {
  const unit = (p.measurementUnit || 'und').trim();
  const isDec = isDecimalUnit(unit);
  rows.value.push({
    productId: String(p.id),
    productName: p.name,
    currentStock: Number(p.stock || 0),
    unit,
    daysRemaining: null,
    qtyInput: isDec ? '1,0' : '1',
    isDecimal: isDec,
  });
  showAddSheet.value = false;
  addSearch.value = '';
};

const applyFilters = async () => {
  showFiltersSheet.value = false;
  await financialStore.loadSmartSupply(coverageDays.value, selectedSupplierId.value);
  syncRowsFromStore(financialStore.smartSupply);
};

const copyList = async () => {
  if (rows.value.length === 0) return;
  const lines = rows.value.map((r) => `• ${r.productName}: ${r.qtyInput} ${r.unit}`);
  const text = `Lista de compras (para ${coverageDays.value} días):\n${lines.join('\n')}`;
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

const loadInitial = async () => {
  await financialStore.loadSmartSupply(coverageDays.value, selectedSupplierId.value);
  syncRowsFromStore(financialStore.smartSupply);

  if (authStore.currentUser?.storeId) {
    try {
      suppliers.value = await suppliersRepository.getSuppliersWithPayables(authStore.currentUser.storeId);
    } catch {
      suppliers.value = [];
    }
  }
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
          Para {{ coverageDays }} días · Calculado {{ calculatedTimeLabel }}
        </p>
      </div>
      <button
        type="button"
        data-testid="buy-filters-btn"
        @click="showFiltersSheet = true"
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
        Todo surtido para {{ coverageDays }} días
      </p>
      <p class="text-xs text-[#525c5a] dark:text-slate-400">
        Puedes agregar productos manualmente con "+ Agregar".
      </p>
    </div>

    <!-- Lista editorial sin tarjetas anidadas -->
    <section v-else aria-label="Lista de compras sugerida" class="space-y-5">
      <article
        v-for="(item, idx) in rows"
        :key="item.productId"
        class="flex items-center justify-between gap-2 w-full"
      >
        <button
          type="button"
          @click="openStockReview(item.productId)"
          class="min-w-0 flex-1 text-left py-1 rounded-lg hover:bg-[#f2eede]/50 dark:hover:bg-[#1e232a]/60 transition-colors"
        >
          <h3 class="text-base font-semibold text-[#1c1c13] dark:text-slate-100 truncate">
            {{ item.productName }}
          </h3>
          <p class="text-xs truncate text-[#525c5a] dark:text-slate-400">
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

        <div class="flex items-center gap-1 shrink-0">
          <div class="inline-flex items-center bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-lg h-10 px-2 focus-within:ring-2 focus-within:ring-[#0f766e]">
            <label :for="`qty-${item.productId}`" class="sr-only">
              Cantidad {{ item.productName }}
            </label>
            <input
              :id="`qty-${item.productId}`"
              v-model="item.qtyInput"
              type="text"
              inputmode="decimal"
              class="w-12 bg-transparent border-0 p-0 text-right font-mono tabular-nums font-semibold text-xs text-[#1c1c13] dark:text-slate-100 focus:ring-0 focus:outline-none"
            />
            <span class="text-xs text-[#525c5a] dark:text-slate-400 ml-1 select-none">
              {{ item.unit }}
            </span>
          </div>

          <button
            type="button"
            :aria-label="`Quitar ${item.productName} de la lista`"
            @click="removeRow(idx)"
            class="min-w-[48px] min-h-[48px] flex items-center justify-center rounded-lg text-[#525c5a] dark:text-slate-400 hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-transform"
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

    <!-- Sheet: Filtros de Comprar -->
    <BaseModal
      v-model="showFiltersSheet"
      variant="sheet"
      title="Filtrar lista"
      showCloseButton
    >
      <div class="p-4 space-y-5">
        <div class="space-y-2">
          <p class="text-xs font-semibold text-[#525c5a] dark:text-slate-400">Días de cobertura</p>
          <div class="grid grid-cols-4 gap-2">
            <button
              v-for="d in coverageOptions"
              :key="d"
              type="button"
              @click="coverageDays = d"
              class="min-h-[48px] rounded-xl text-sm font-semibold transition-colors"
              :class="
                coverageDays === d
                  ? 'bg-[#0f766e] text-white'
                  : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
              "
            >
              {{ d }}d
            </button>
          </div>
        </div>

        <div class="space-y-2">
          <p class="text-xs font-semibold text-[#525c5a] dark:text-slate-400">Proveedor</p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              @click="selectedSupplierId = null"
              class="min-h-[44px] px-3.5 rounded-full text-xs font-semibold"
              :class="
                selectedSupplierId === null
                  ? 'bg-[#0f766e] text-white'
                  : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
              "
            >
              Todos
            </button>
            <button
              v-for="sup in suppliers"
              :key="sup.id"
              type="button"
              @click="selectedSupplierId = sup.id"
              class="min-h-[44px] px-3.5 rounded-full text-xs font-semibold"
              :class="
                selectedSupplierId === sup.id
                  ? 'bg-[#0f766e] text-white'
                  : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
              "
            >
              {{ sup.name }}
            </button>
          </div>
        </div>

        <button
          type="button"
          @click="applyFilters"
          class="w-full min-h-[48px] rounded-xl bg-[#0f766e] text-white text-sm font-bold active:scale-[0.99]"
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
