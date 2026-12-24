<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Lock, AlertTriangle, ChevronDown } from 'lucide-vue-next';
import { useAuthStore } from '../../stores/auth';
import cashRepository, {
  type OwnShiftMovement,
  type OwnShiftPaymentMethodFilter,
} from '../../data/repositories/cashRepository';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import BaseButton from '../ui/BaseButton.vue';
import BaseListSkeleton from '../ui/BaseListSkeleton.vue';

const emit = defineEmits<{
  (e: 'scroll-collapse', collapsed: boolean): void;
}>();

const authStore = useAuthStore();
const { formatCurrency } = useCurrencyFormat();

const movements = ref<OwnShiftMovement[]>([]);
const totalCount = ref(0);
const hasOpenShift = ref(false);
const shiftOpenedAt = ref<string | null>(null);
const selectedMethod = ref<OwnShiftPaymentMethodFilter>('all');
const isLoading = ref(false);
const error = ref<string | null>(null);
const expandedIds = ref<Set<string>>(new Set());
const isStickyCollapsed = ref(false);
const isFiltersExpanded = ref(false);

const selectedMethodLabel = computed(
  () => paymentFilters.find((f) => f.value === selectedMethod.value)?.label || 'Todos'
);

const toggleExpanded = (id: string) => {
  const next = new Set(expandedIds.value);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  expandedIds.value = next;
};

const isExpanded = (id: string) => expandedIds.value.has(id);

let lastScrollY = 0;
const handleWindowScroll = () => {
  const currentY = window.scrollY || 0;
  let nextCollapsed = isStickyCollapsed.value;
  if (currentY <= 10) {
    nextCollapsed = false;
  } else if (currentY > lastScrollY + 4 && currentY > 24) {
    nextCollapsed = true;
  } else if (currentY < lastScrollY - 4) {
    nextCollapsed = false;
  }
  if (nextCollapsed !== isStickyCollapsed.value) {
    isStickyCollapsed.value = nextCollapsed;
    emit('scroll-collapse', nextCollapsed);
  }
  lastScrollY = currentY <= 0 ? 0 : currentY;
};

const paymentFilters: Array<{ value: OwnShiftPaymentMethodFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'efectivo', label: 'Efectivo' },
  { value: 'nequi', label: 'Nequi' },
  { value: 'llave_bre', label: 'Llave Bre-B' },
  { value: 'fiado', label: 'Fiado' },
  { value: 'consumo_personal', label: 'Retiro Personal' },
];

const sourceLabelMap: Record<OwnShiftMovement['source'], string> = {
  sale: 'Venta',
  expense: 'Gasto',
  payment: 'Abono / Pago',
  refund: 'Devolución / Anulación',
  personal_withdrawal: 'Retiro Personal ($0)',
};

const channelLabelMap: Record<OwnShiftMovement['payment_method'], string> = {
  efectivo: 'Efectivo',
  nequi: 'Nequi',
  llave_bre: 'Llave Bre-B',
  fiado: 'Fiado',
  consumo_personal: 'Consumo Personal',
};

const loadMovements = async () => {
  const storeId = authStore.currentStore?.id || authStore.currentUser?.storeId;
  if (!storeId) {
    error.value = 'No hay una tienda activa seleccionada.';
    return;
  }

  isLoading.value = true;
  error.value = null;

  try {
    const res = await cashRepository.getOwnShiftMovements(storeId, selectedMethod.value, 100, 0);
    movements.value = res.data;
    totalCount.value = res.count;
    hasOpenShift.value = res.has_open_shift;
    shiftOpenedAt.value = res.shift_opened_at;
  } catch (e: any) {
    error.value = e?.message || 'Error al cargar tus movimientos del turno actual';
    movements.value = [];
  } finally {
    isLoading.value = false;
  }
};

const selectFilter = async (method: OwnShiftPaymentMethodFilter) => {
  selectedMethod.value = method;
  await loadMovements();
};

const openedAtFormatted = computed(() => {
  if (!shiftOpenedAt.value) return '';
  return new Date(shiftOpenedAt.value).toLocaleString('es-CO', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
});

onMounted(() => {
  loadMovements();
  if (typeof window !== 'undefined') {
    lastScrollY = window.scrollY || 0;
    window.addEventListener('scroll', handleWindowScroll, { passive: true });
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('scroll', handleWindowScroll);
  }
});
</script>

<template>
  <section class="flex-1 flex flex-col gap-3">
    <!-- Smart Sticky: Filtro Desplegable (2 renglones x 3 columnas, sin scroll horizontal) + Metadata Row -->
    <div
      class="smart-collapsible flex flex-col gap-2.5"
      :class="{ 'is-hidden': isStickyCollapsed }"
    >
      <div class="w-full">
        <button
          type="button"
          :aria-expanded="isFiltersExpanded"
          data-test="movements-filter-toggle"
          @click="isFiltersExpanded = !isFiltersExpanded"
          class="min-h-[44px] px-3.5 rounded-full bg-[#f2eede] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-xs font-semibold text-[#1c1c13] dark:text-[#f5f1e1] inline-flex items-center gap-1.5 hover:bg-[#ece8d9] dark:hover:bg-[#29303a] transition-colors"
        >
          <span>{{ selectedMethodLabel }}</span>
          <ChevronDown
            :size="16"
            class="text-[#57534e] dark:text-[#a8a29e] transition-transform duration-200 shrink-0"
            :class="{ 'rotate-180': isFiltersExpanded }"
          />
        </button>

        <div
          class="grid transition-all duration-200"
          :class="isFiltersExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'"
        >
          <div class="overflow-hidden">
            <div
              aria-label="Filtrar por canal de pago"
              role="group"
              class="grid grid-cols-3 gap-2 w-full pt-2"
            >
              <button
                v-for="f in paymentFilters"
                :key="f.value"
                type="button"
                :aria-pressed="selectedMethod === f.value"
                @click="selectFilter(f.value)"
                class="w-full px-2 py-2 rounded-full text-xs font-semibold min-h-[44px] transition-all active:scale-95 text-center truncate"
                :class="
                  selectedMethod === f.value
                    ? 'bg-[#0f766e] dark:bg-[#14b8a6] text-white'
                    : 'bg-[#fdf9e9] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#3e4947] dark:text-[#cbd5e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'
                "
              >
                {{ f.label }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="flex items-center justify-between px-1">
        <div class="flex items-center gap-2 min-w-0">
          <span
            id="movements-count"
            class="font-mono tabular-nums text-xs font-medium text-[#57534e] dark:text-[#a8a29e]"
          >
            {{ totalCount }} {{ totalCount === 1 ? 'movimiento' : 'movimientos' }}
          </span>
          <span
            v-if="hasOpenShift && openedAtFormatted"
            class="text-[11px] text-[#0f766e] dark:text-[#14b8a6] font-semibold truncate"
          >
            · Desde {{ openedAtFormatted }}
          </span>
        </div>
      </div>
    </div>

    <!-- Loading (BaseListSkeleton — sin spinner genérico) -->
    <BaseListSkeleton v-if="isLoading" :count="5" type="simple" />

    <!-- Error Persistente N3 + Reintentar -->
    <div
      v-else-if="error"
      data-test="own-movements-error"
      class="rounded-2xl border border-[#ba1a1a]/30 bg-[#ffdad6]/50 dark:bg-rose-950/30 dark:border-rose-800 p-5 text-center space-y-3"
    >
      <AlertTriangle :size="28" class="text-[#ba1a1a] dark:text-rose-400 mx-auto" />
      <p class="text-sm font-semibold text-[#93000a] dark:text-rose-300">{{ error }}</p>
      <BaseButton size="sm" variant="outline" @click="loadMovements">Reintentar</BaseButton>
    </div>

    <!-- Sin turno abierto -->
    <div
      v-else-if="!hasOpenShift"
      class="rounded-2xl border border-[#9d4300]/30 dark:border-amber-800 bg-[#ffdbca]/60 dark:bg-amber-950/20 p-6 text-center space-y-2"
    >
      <Lock :size="30" class="text-[#9d4300] dark:text-amber-400 mx-auto" />
      <h2 class="text-sm font-bold text-[#1c1c13] dark:text-[#f5f1e1]">Sin turno abierto</h2>
    </div>

    <!-- Lista vacía (texto libre centrado verticalmente) -->
    <div
      v-else-if="movements.length === 0"
      class="flex-1 flex items-center justify-center p-6 text-center"
    >
      <p class="text-sm text-[#6e7977] dark:text-[#94a3b8]">Sin movimientos</p>
    </div>

    <!-- Lista de Movimientos Propios en Acordeón (Stitch 1575bc35) -->
    <div v-else class="flex flex-col gap-1.5 pb-6" aria-label="Lista de movimientos">
      <article
        v-for="item in movements"
        :key="item.id"
        class="movement-card flex flex-col py-2 px-1 border-b border-[#e6e3d3]/60 dark:border-[#333c48]/60 last:border-b-0"
      >
        <button
          type="button"
          :aria-expanded="isExpanded(item.id)"
          @click="toggleExpanded(item.id)"
          class="movement-trigger w-full min-h-[44px] flex items-center justify-between gap-3 text-left active:opacity-75 transition-opacity"
        >
          <h2 class="min-w-0 flex-1 text-[16px] leading-[22px] font-semibold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
            {{ item.description }}
          </h2>
          <div class="shrink-0 flex items-center gap-1.5">
            <span
              class="font-mono tabular-nums text-[16px] leading-[22px] font-bold"
              :class="
                item.source === 'expense' || item.source === 'refund'
                  ? 'text-[#ba1a1a] dark:text-[#f87171]'
                  : 'text-[#0f766e] dark:text-[#14b8a6]'
              "
            >
              {{ item.source === 'expense' || item.source === 'refund' ? '- ' : '+ ' }}$ {{ formatCurrency(item.amount) }}
            </span>
            <ChevronDown
              :size="20"
              class="text-[#6e7977] dark:text-[#94a3b8] transition-transform duration-200"
              :class="{ 'rotate-180': isExpanded(item.id) }"
            />
          </div>
        </button>

        <div
          class="grid transition-all duration-200"
          :class="isExpanded(item.id) ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'"
        >
          <div class="overflow-hidden">
            <div class="pt-2 pb-1 flex flex-col gap-1.5">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  class="px-2 py-0.5 rounded-lg text-[11px] font-semibold uppercase"
                  :class="
                    item.source === 'expense' || item.source === 'refund'
                      ? 'bg-[#ffdad6] text-[#93000a] dark:bg-rose-900/40 dark:text-rose-200'
                      : 'bg-[#f2eede] text-[#3e4947] dark:bg-[#29303a] dark:text-[#cbd5e1]'
                  "
                >
                  {{ sourceLabelMap[item.source] || item.source }}
                </span>
                <span class="px-2 py-0.5 rounded-lg bg-[#9cf2e8]/35 dark:bg-[#0f766e]/30 text-[#0f766e] dark:text-[#80d5cb] text-[11px] font-semibold">
                  {{ channelLabelMap[item.payment_method] || item.payment_method }}
                </span>
                <span
                  v-if="item.category"
                  class="px-2 py-0.5 rounded-lg bg-[#f2eede] dark:bg-[#29303a] text-[#57534e] dark:text-[#a8a29e] text-[11px] font-medium"
                >
                  {{ item.category }}
                </span>
              </div>
              <p class="text-xs text-[#6e7977] dark:text-[#94a3b8]">
                {{ item.actor_name }} ·
                {{ new Date(item.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) }}
              </p>
            </div>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
.smart-collapsible {
  overflow: hidden;
  max-height: 220px;
  opacity: 1;
  transition: max-height 0.25s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}
.smart-collapsible.is-hidden {
  max-height: 0;
  opacity: 0;
  pointer-events: none;
}
</style>
