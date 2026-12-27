<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ChevronRight, AlertCircle, RefreshCw } from 'lucide-vue-next';
import {
  useFinancialStore,
  type ProductPerformanceBand,
  type ProductPerformanceExcludedItem,
} from '../../stores/financial';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import BaseModal from '../ui/BaseModal.vue';
import BaseListSkeleton from '../ui/BaseListSkeleton.vue';

const router = useRouter();
const store = useFinancialStore();
const { formatQuantity } = useCurrencyFormat();

type PerformancePeriod = 'today' | 'week' | 'month';

const selectedPeriod = ref<PerformancePeriod>('week');
const selectedBand = ref<ProductPerformanceBand>('rinde_bien');
const showExcludedSheet = ref(false);

const periodOptions: Array<{ id: PerformancePeriod; label: string; phrase: string }> = [
  { id: 'today', label: 'Hoy', phrase: 'hoy' },
  { id: 'week', label: 'Semana', phrase: 'esta semana' },
  { id: 'month', label: 'Mes', phrase: 'este mes' },
];

const bandChips = computed(() => [
  {
    id: 'rinde_bien' as ProductPerformanceBand,
    label: `Rinde bien · ${store.productPerformance?.counts.rinde_bien ?? 0}`,
  },
  {
    id: 'normal' as ProductPerformanceBand,
    label: `Normal · ${store.productPerformance?.counts.normal ?? 0}`,
  },
  {
    id: 'rinde_poco' as ProductPerformanceBand,
    label: `Rinde poco · ${store.productPerformance?.counts.rinde_poco ?? 0}`,
  },
]);

const filteredProducts = computed(() =>
  (store.productPerformance?.products ?? []).filter((p) => p.band === selectedBand.value)
);

const maxUnitsInBand = computed(() => {
  const units = filteredProducts.value.map((p) => Number(p.units_sold || 0));
  return Math.max(...units, 1);
});

const activePeriodPhrase = computed(
  () => periodOptions.find((p) => p.id === selectedPeriod.value)?.phrase ?? 'esta semana'
);

const activeBandCount = computed(
  () => store.productPerformance?.counts[selectedBand.value] ?? 0
);

const activeBandSharePct = computed(
  () => store.productPerformance?.band_share_pct[selectedBand.value] ?? 0
);

const excludedCount = computed(() => store.productPerformance?.counts.excluded ?? 0);

const excludeReasonLabel = (reason: ProductPerformanceExcludedItem['reason']): string => {
  if (reason === 'agotado') return 'Agotado';
  if (reason === 'nuevo') return 'Nuevo';
  return 'Sin ventas';
};

const changePeriod = async (period: PerformancePeriod) => {
  selectedPeriod.value = period;
  await store.loadProductPerformance(period);
};

const openProduct = (productId: string) => {
  showExcludedSheet.value = false;
  router.push({ path: '/inventory', query: { productId } });
};

onMounted(async () => {
  await store.loadProductPerformance(selectedPeriod.value);
});
</script>

<template>
  <div class="px-4 pt-4 pb-6 flex flex-col gap-4">
    <!-- Control segmentado Hoy / Semana / Mes -->
    <div
      role="group"
      aria-label="Período de tiempo"
      class="grid grid-cols-3 p-1 bg-[#f2eede] dark:bg-[#1e232a] rounded-xl h-12 items-center"
    >
      <button
        v-for="opt in periodOptions"
        :key="opt.id"
        type="button"
        :data-testid="`products-period-${opt.id}`"
        @click="changePeriod(opt.id)"
        class="h-10 rounded-lg text-xs transition-colors"
        :class="
          selectedPeriod === opt.id
            ? 'bg-white dark:bg-[#29303a] text-[#0f766e] dark:text-[#14b8a6] font-bold shadow-xs'
            : 'text-[#525c5a] dark:text-slate-400 font-medium hover:text-[#1c1c13] dark:hover:text-slate-200'
        "
      >
        {{ opt.label }}
      </button>
    </div>

    <!-- Banner N3 error -->
    <div
      v-if="store.productPerformanceError"
      role="alert"
      class="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 flex items-center justify-between gap-3"
    >
      <div class="flex items-start gap-2.5 min-w-0">
        <AlertCircle :size="20" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
        <p class="text-sm text-[#ba1a1a] dark:text-rose-300">{{ store.productPerformanceError }}</p>
      </div>
      <button
        type="button"
        @click="store.loadProductPerformance(selectedPeriod)"
        class="min-h-[48px] px-3 rounded-lg bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-xs font-semibold text-[#1c1c13] dark:text-slate-100 inline-flex items-center gap-1.5 shrink-0"
      >
        <RefreshCw :size="14" />
        <span>Reintentar</span>
      </button>
    </div>

    <BaseListSkeleton v-else-if="store.isLoadingProductPerformance && !store.productPerformance" :count="5" />

    <template v-else-if="store.productPerformance">
      <!-- 3 chips de banda -->
      <div
        role="group"
        aria-label="Clasificación de productos"
        class="grid grid-cols-3 gap-2"
      >
        <button
          v-for="chip in bandChips"
          :key="chip.id"
          type="button"
          :data-testid="`products-band-${chip.id}`"
          @click="selectedBand = chip.id"
          class="min-h-[48px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center text-center active:scale-95 transition-transform"
          :class="
            selectedBand === chip.id
              ? 'bg-[#0f766e] text-white'
              : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-slate-200'
          "
        >
          {{ chip.label }}
        </button>
      </div>

      <!-- Resumen de participación -->
      <p class="text-sm font-medium text-[#1c1c13] dark:text-slate-100 leading-snug">
        {{ activeBandCount }} productos mueven el
        <span class="font-mono tabular-nums font-semibold">{{ activeBandSharePct }} %</span>
        de tus ventas {{ activePeriodPhrase }}
      </p>

      <!-- Lista de productos en la banda seleccionada -->
      <div
        v-if="filteredProducts.length === 0"
        class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl p-6 text-center text-sm text-[#525c5a] dark:text-slate-400"
      >
        Sin productos en esta banda para este período.
      </div>

      <section
        v-else
        aria-label="Rendimiento de productos"
        class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl divide-y divide-[#e6e3d3] dark:divide-[#333c48] overflow-hidden"
      >
        <button
          v-for="item in filteredProducts"
          :key="item.product_id"
          type="button"
          @click="openProduct(item.product_id)"
          class="w-full text-left px-4 py-3 min-h-[72px] flex items-center justify-between gap-2 hover:bg-[#f2eede]/50 dark:hover:bg-[#29303a]/50 active:scale-[0.99] transition-transform"
        >
          <div class="flex-1 min-w-0 flex flex-col gap-1.5">
            <div class="flex items-baseline justify-between gap-2">
              <span class="text-sm font-medium text-[#1c1c13] dark:text-slate-100 truncate">
                {{ item.product_name }}
              </span>
              <span class="font-mono tabular-nums text-sm font-bold text-[#1c1c13] dark:text-slate-100 shrink-0">
                {{ formatQuantity(item.units_sold, item.measurement_unit) }}
              </span>
            </div>
            <div class="w-full h-2 bg-[#f2eede] dark:bg-[#29303a] rounded-full overflow-hidden">
              <div
                class="h-full bg-[#0f766e] dark:bg-[#14b8a6] rounded-full"
                :style="{ width: `${Math.max(4, Math.round((item.units_sold / maxUnitsInBand) * 100))}%` }"
              />
            </div>
            <span class="text-xs text-[#525c5a] dark:text-slate-400">
              Rota cada {{ Math.max(1, Math.round(item.dias_rotacion)) }} días · Stock: {{ formatQuantity(item.stock_actual, item.measurement_unit) }}
            </span>
          </div>
          <ChevronRight :size="20" class="text-[#525c5a] dark:text-slate-400 shrink-0" />
        </button>
      </section>

      <!-- Franja de excluidos -->
      <div
        v-if="excludedCount > 0"
        class="min-h-[48px] bg-[#f2eede] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-4 py-2 flex items-center justify-between gap-2"
      >
        <span class="text-xs text-[#525c5a] dark:text-slate-300 leading-snug">
          {{ excludedCount }} productos no incluidos (agotados, nuevos o sin ventas)
        </span>
        <button
          type="button"
          data-testid="products-excluded-btn"
          @click="showExcludedSheet = true"
          class="text-xs text-[#0f766e] dark:text-[#14b8a6] font-semibold shrink-0 min-h-[48px] flex items-center pl-2 hover:underline"
        >
          Ver ›
        </button>
      </div>
    </template>

    <!-- Sheet: Productos no incluidos -->
    <BaseModal
      v-model="showExcludedSheet"
      variant="sheet"
      title="Productos no incluidos"
      showCloseButton
    >
      <div class="p-4">
        <div
          class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl divide-y divide-[#e6e3d3] dark:divide-[#333c48]"
        >
          <button
            v-for="item in store.productPerformance?.excluded ?? []"
            :key="item.product_id"
            type="button"
            @click="openProduct(item.product_id)"
            class="w-full px-4 py-3 min-h-[56px] flex items-center justify-between gap-3 text-left hover:bg-[#f2eede]/50 dark:hover:bg-[#29303a]/50"
          >
            <div class="min-w-0">
              <p class="text-sm font-semibold text-[#1c1c13] dark:text-slate-100 truncate">
                {{ item.product_name }}
              </p>
              <p class="text-xs text-[#525c5a] dark:text-slate-400">
                Stock: {{ formatQuantity(item.stock_actual, item.measurement_unit) }}
              </p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span
                class="px-2.5 py-0.5 rounded-full text-xs font-semibold"
                :class="
                  item.reason === 'agotado'
                    ? 'bg-[#fde8e8] text-[#ba1a1a] dark:bg-rose-950/50 dark:text-rose-300'
                    : 'bg-[#f2eede] text-[#525c5a] dark:bg-[#29303a] dark:text-slate-300'
                "
              >
                {{ excludeReasonLabel(item.reason) }}
              </span>
              <ChevronRight :size="18" class="text-[#525c5a] dark:text-slate-400" />
            </div>
          </button>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
