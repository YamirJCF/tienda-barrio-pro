<template>
  <div class="space-y-4">
    <!-- 3 Tarjetas KPI Compactas (Mostrador Cálido + Modo Oscuro) -->
    <div class="grid grid-cols-3 gap-2">
      <div class="bg-white dark:bg-[#1e232a] rounded-xl p-2.5 border border-[#e6e3d3] dark:border-[#333c48] shadow-sm text-center">
        <span class="block text-[10px] uppercase font-bold text-[#6e7977] dark:text-[#94a3b8] tracking-wider">Stock Total</span>
        <span class="font-mono tabular-nums text-base font-bold text-[#1c1c13] dark:text-white">
          {{ formatQuantity(totalStock) }}
          <span class="text-xs font-sans font-normal text-[#6e7977] dark:text-[#94a3b8]">{{ product.measurementUnit || 'un' }}</span>
        </span>
      </div>
      <div class="bg-white dark:bg-[#1e232a] rounded-xl p-2.5 border border-[#e6e3d3] dark:border-[#333c48] shadow-sm text-center">
        <span class="block text-[10px] uppercase font-bold text-[#6e7977] dark:text-[#94a3b8] tracking-wider">Capas Activas</span>
        <span class="font-mono tabular-nums text-base font-bold text-[#0f766e] dark:text-[#14b8a6]">
          {{ activeBatchesCount }}
          <span class="text-xs font-sans font-normal text-[#6e7977] dark:text-[#94a3b8]">{{ activeBatchesCount === 1 ? 'lote' : 'lotes' }}</span>
        </span>
      </div>
      <div class="bg-white dark:bg-[#1e232a] rounded-xl p-2.5 border border-[#e6e3d3] dark:border-[#333c48] shadow-sm text-center">
        <span class="block text-[10px] uppercase font-bold text-[#6e7977] dark:text-[#94a3b8] tracking-wider">Costo Activo</span>
        <span class="font-mono tabular-nums text-base font-bold text-[#1c1c13] dark:text-white">
          {{ activeBatchUnitCost !== null ? formatWithSign(activeBatchUnitCost) : '—' }}
        </span>
      </div>
    </div>

    <!-- Fila de Filtros + Botón Registrar Salida -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <button
          v-for="tab in statusFilters"
          :key="tab.value"
          type="button"
          @click="batchFilter = tab.value"
          class="px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer active:scale-95 border"
          :class="batchFilter === tab.value
            ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
            : 'bg-white dark:bg-[#1e232a] text-[#6e7977] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'"
        >
          {{ tab.label }}
        </button>
      </div>

      <button
        v-if="hasActiveStock && canManageInventory"
        type="button"
        @click="openExitModal"
        data-testid="open-batch-exit-btn"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-[#ffedd5] dark:bg-amber-950/50 text-[#9d4300] dark:text-amber-300 border border-[#fed7aa] dark:border-amber-800/60 hover:bg-[#fed7aa]/60 transition-all active:scale-95 cursor-pointer"
      >
        <PackageMinus :size="15" />
        <span>Registrar salida</span>
      </button>
    </div>

    <!-- Loading State -->
    <BaseListSkeleton v-if="batchStore.isLoading && !editingBatchId" :count="3" type="simple" />

    <!-- Error State (N3 persistente, nunca fallo silencioso) -->
    <div
      v-else-if="batchStore.error"
      class="bg-[#ffdad6]/50 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800/60 rounded-xl p-4 text-center space-y-2"
    >
      <p class="text-xs font-bold text-[#ba1a1a] dark:text-red-300">Error al cargar los lotes</p>
      <p class="text-xs text-[#3e4947] dark:text-slate-300">{{ batchStore.error }}</p>
      <BaseButton type="button" variant="danger" size="sm" @click="loadBatches">
        Reintentar
      </BaseButton>
    </div>

    <!-- Empty State -->
    <div
      v-else-if="filteredBatches.length === 0"
      class="py-8 text-center text-[#6e7977] dark:text-[#94a3b8] bg-white dark:bg-[#1e232a] rounded-xl border border-[#e6e3d3] dark:border-[#333c48]"
    >
      <Layers class="mx-auto mb-2 text-[#6e7977] dark:text-[#94a3b8]" :size="28" :stroke-width="1.5" />
      <p class="text-sm font-medium">Sin lotes para este filtro</p>
    </div>

    <!-- Tarjetas Ergonómicas de Lote (Edición In-Situ) -->
    <div v-else class="space-y-3">
      <article
        v-for="batch in filteredBatches"
        :key="batch.id"
        class="rounded-xl p-3.5 border transition-all flex flex-col gap-2.5"
        :class="Number(batch.quantity_remaining) > 0
          ? editingBatchId === batch.id && isEditPriceBelowCost
            ? 'bg-white dark:bg-[#1e232a] border-2 border-[#ba1a1a] shadow-sm'
            : 'bg-white dark:bg-[#1e232a] border-[#e6e3d3] dark:border-[#333c48] shadow-sm'
          : 'bg-[#f2eede]/60 dark:bg-[#1e232a]/60 border-[#e6e3d3] dark:border-[#29303a] opacity-75'"
      >
        <!-- Cabecera de tarjeta: Badge de posición + Fecha -->
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span
              v-if="getActiveOrder(batch.id) === 1"
              class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-[#e6f4f2] dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] border border-[#0f766e]/20 shrink-0"
            >
              En despacho 1°
            </span>
            <span
              v-else-if="getActiveOrder(batch.id) > 1"
              class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-[#ffedd5] dark:bg-amber-950/50 text-[#9d4300] dark:text-amber-300 border border-[#f97316]/20 shrink-0"
            >
              En cola {{ getActiveOrder(batch.id) }}°
            </span>
            <span
              v-else
              class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-[#e6e3d3] dark:bg-[#29303a] text-[#6e7977] dark:text-[#94a3b8] shrink-0"
            >
              Consumido
            </span>

            <span class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
              {{ formatDate(batch.created_at) }}
            </span>
          </div>

          <span
            v-if="batch.expiration_date"
            class="text-[11px] text-[#9d4300] dark:text-amber-300 font-mono tabular-nums shrink-0"
          >
            Vence: {{ batch.expiration_date }}
          </span>
        </div>

        <!-- Métricas de Lote (Stock | Costo | P. Venta) -->
        <div class="grid grid-cols-3 gap-2 pt-2 border-t border-[#f2eede] dark:border-[#29303a]">
          <div>
            <span class="block text-[10px] text-[#6e7977] dark:text-[#94a3b8] font-medium">Stock</span>
            <span class="font-mono tabular-nums text-xs font-bold" :class="Number(batch.quantity_remaining) > 0 ? 'text-[#1c1c13] dark:text-white' : 'text-[#6e7977]'">
              {{ formatQuantity(batch.quantity_remaining) }}
              <span class="font-normal text-[#6e7977] dark:text-[#94a3b8]">/ {{ formatQuantity(batch.quantity_initial) }}</span>
            </span>
          </div>
          <div>
            <span class="block text-[10px] text-[#6e7977] dark:text-[#94a3b8] font-medium">Costo</span>
            <span class="font-mono tabular-nums text-xs font-semibold text-[#1c1c13] dark:text-white">
              {{ formatWithSign(batch.cost_unit) }}
            </span>
          </div>
          <div class="text-right">
            <span class="block text-[10px] text-[#6e7977] dark:text-[#94a3b8] font-medium">P. Venta</span>
            <span class="font-mono tabular-nums text-xs font-bold text-[#0f766e] dark:text-[#14b8a6]">
              {{ formatWithSign(batch.sale_price) }}
            </span>
          </div>
        </div>

        <!-- Botón Editar (solo lotes activos cuando NO se está editando) -->
        <div
          v-if="Number(batch.quantity_remaining) > 0 && canManageInventory && editingBatchId !== batch.id"
          class="flex justify-end pt-1"
        >
          <button
            type="button"
            @click="startEdit(batch)"
            class="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f766e] dark:text-[#14b8a6] hover:bg-[#e6f4f2] dark:hover:bg-[#0f766e]/20 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
          >
            <Pencil :size="13" />
            <span>Editar</span>
          </button>
        </div>

        <!-- Edición In-Situ dentro de la misma tarjeta -->
        <div
          v-if="editingBatchId === batch.id"
          class="pt-2.5 border-t border-[#e6e3d3] dark:border-[#333c48] space-y-3"
        >
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[11px] font-bold text-[#3e4947] dark:text-[#cbd5e1] mb-1">
                Costo ($)
              </label>
              <input
                v-model.number="editForm.cost_unit"
                type="number"
                inputmode="decimal"
                min="0"
                step="50"
                class="w-full h-10 px-3 rounded-xl text-sm font-mono tabular-nums font-semibold bg-[#fdf9e9] dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-white outline-none focus:border-[#0f766e]"
              />
            </div>
            <div>
              <label
                class="block text-[11px] font-bold mb-1"
                :class="isEditPriceBelowCost ? 'text-[#ba1a1a] dark:text-red-400' : 'text-[#3e4947] dark:text-[#cbd5e1]'"
              >
                P. Venta ($)
              </label>
              <input
                v-model.number="editForm.sale_price"
                type="number"
                inputmode="decimal"
                min="1"
                step="50"
                class="w-full h-10 px-3 rounded-xl text-sm font-mono tabular-nums font-bold outline-none"
                :class="isEditPriceBelowCost
                  ? 'bg-[#ffdad6]/30 dark:bg-red-950/40 border-2 border-[#ba1a1a] text-[#ba1a1a] dark:text-red-300'
                  : 'bg-[#fdf9e9] dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48] text-[#0f766e] dark:text-[#14b8a6] focus:border-[#0f766e]'"
              />
            </div>
          </div>

          <p
            v-if="isEditPriceBelowCost"
            class="px-3 py-2 rounded-lg bg-[#ffdad6]/50 dark:bg-red-950/40 border border-[#ba1a1a]/30 text-xs font-semibold text-[#ba1a1a] dark:text-red-300"
          >
            Precio menor al costo
          </p>

          <p
            v-if="editInlineError"
            class="px-3 py-2 rounded-lg bg-[#ffdad6]/50 dark:bg-red-950/40 border border-[#ba1a1a]/30 text-xs font-semibold text-[#ba1a1a] dark:text-red-300"
          >
            {{ editInlineError }}
          </p>

          <div class="flex items-center justify-end gap-2">
            <button
              type="button"
              @click="cancelEdit"
              :disabled="batchStore.isLoading"
              class="h-9 px-3.5 rounded-xl text-xs font-bold text-[#6e7977] dark:text-[#94a3b8] hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              @click="saveEdit"
              :disabled="batchStore.isLoading"
              class="h-9 px-4 rounded-xl text-xs font-bold bg-[#0f766e] hover:bg-[#005c55] text-white shadow-sm transition-all active:scale-95 disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
            >
              <Check :size="14" />
              <span>Guardar</span>
            </button>
          </div>
        </div>
      </article>
    </div>

    <!-- Hoja Transaccional Arquetipo D: Salida por Lote -->
    <BaseModal
      v-model="showExitModal"
      :title="`Salida: ${product.name}`"
      :show-close-button="true"
      content-class="overflow-y-auto bg-[#fdf9e9] dark:bg-[#12161a]"
    >
      <div class="p-4 space-y-4">
        <!-- Selector de Lote en Estantería (oculto si <= 1 lote, visible si >= 2) -->
        <BatchShelfSelector
          v-model="exitForm.batchId"
          :batches="batchStore.activeBatches"
          :unit="product.measurementUnit"
        />

        <!-- Tipo de Salida (Custom Dropdown sin <select> nativo) -->
        <div class="space-y-1.5">
          <label class="text-xs font-bold uppercase tracking-wider text-[#3e4947] dark:text-[#cbd5e1] block">
            Motivo de Salida
          </label>
          <BaseDropdown
            v-model="exitForm.movementType"
            :options="exitTypeOptions"
            class="w-full"
          />
        </div>

        <!-- Proveedor (solo devolucion_proveedor) -->
        <div v-if="exitForm.movementType === 'devolucion_proveedor'" class="space-y-1.5">
          <label class="text-xs font-bold uppercase tracking-wider text-[#3e4947] dark:text-[#cbd5e1] block">
            Proveedor (Opcional)
          </label>
          <BaseDropdown
            v-model="exitForm.supplierId"
            :options="supplierOptions"
            class="w-full"
          />
        </div>

        <!-- Cantidad + N1 inline -->
        <div class="space-y-1.5">
          <div class="flex justify-between items-center">
            <label class="text-xs font-bold uppercase tracking-wider text-[#3e4947] dark:text-[#cbd5e1]">
              Cantidad a Retirar ({{ product.measurementUnit || 'un' }})
            </label>
            <span class="text-xs text-[#6e7977] dark:text-[#94a3b8] font-mono tabular-nums">
              Máx. lote: {{ formatQuantity(selectedBatchRemaining) }}
            </span>
          </div>
          <input
            v-model.number="exitForm.quantity"
            type="number"
            inputmode="decimal"
            min="0.01"
            :max="selectedBatchRemaining"
            step="any"
            class="w-full h-10 px-3 rounded-xl text-sm font-mono tabular-nums bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-white outline-none focus:border-[#0f766e]"
          />
          <p v-if="quantityInlineError" class="text-xs text-[#ba1a1a] dark:text-red-400">
            {{ quantityInlineError }}
          </p>
        </div>

        <!-- Motivo obligatorio >= 3 chars + N1 inline -->
        <div class="space-y-1.5">
          <label class="text-xs font-bold uppercase tracking-wider text-[#3e4947] dark:text-[#cbd5e1] block">
            Motivo Obligatorio
          </label>
          <textarea
            v-model="exitForm.reason"
            rows="2"
            placeholder="Ej. Empaque averiado, producto vencido..."
            class="w-full p-2.5 rounded-xl text-sm bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-white outline-none focus:border-[#0f766e] resize-none"
          />
          <p v-if="reasonInlineError" class="text-xs text-[#ba1a1a] dark:text-red-400">
            {{ reasonInlineError }}
          </p>
        </div>

        <!-- Preview Antes -> Después -->
        <div class="rounded-xl p-3 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] flex items-center justify-between text-xs">
          <span class="font-semibold text-[#6e7977] dark:text-[#94a3b8]">Stock lote:</span>
          <div class="font-mono tabular-nums font-bold text-[#1c1c13] dark:text-white flex items-center gap-2">
            <span>{{ formatQuantity(selectedBatchRemaining) }} {{ product.measurementUnit || 'un' }}</span>
            <ArrowRight :size="14" class="text-[#6e7977]" />
            <span :class="projectedAfterBatch < 0 ? 'text-[#ba1a1a] dark:text-red-400' : 'text-[#0f766e] dark:text-[#14b8a6]'">
              {{ formatQuantity(projectedAfterBatch) }} {{ product.measurementUnit || 'un' }}
            </span>
          </div>
        </div>

        <!-- Error N3 explícito del servidor -->
        <div
          v-if="exitSubmitError"
          data-testid="batch-exit-error-banner"
          class="rounded-xl p-3 bg-[#ffdad6]/60 dark:bg-red-950/40 border border-[#ba1a1a]/30 text-xs text-[#ba1a1a] dark:text-red-300"
        >
          {{ exitSubmitError }}
        </div>
      </div>

      <template #footer>
        <div class="p-4 flex gap-3 bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#29303a]">
          <BaseButton
            type="button"
            variant="secondary"
            class="flex-1 !rounded-xl"
            :disabled="isSubmittingExit"
            @click="showExitModal = false"
          >
            Cancelar
          </BaseButton>
          <BaseButton
            type="button"
            variant="danger"
            class="flex-1 !rounded-xl !bg-[#ba1a1a] hover:!bg-[#93000a]"
            :disabled="!canConfirmExit || isSubmittingExit"
            :loading="isSubmittingExit"
            @click="confirmLogisticExit"
            data-testid="confirm-batch-exit-btn"
          >
            Confirmar Salida
          </BaseButton>
        </div>
      </template>
    </BaseModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Pencil, Check, Layers, PackageMinus, ArrowRight } from 'lucide-vue-next';
import { useBatchStore, type InventoryBatch } from '../../stores/batches';
import { useInventoryStore } from '../../stores/inventory';
import { useAuthStore } from '../../stores/auth';
import { useSuppliersStore } from '../../stores/suppliers';
import type { Product } from '../../types';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import { useNotifications } from '../../composables/useNotifications';
import { useAsyncAction } from '../../composables/useAsyncAction';
import { extractRpcErrorCode } from '../../utils/rpcError';
import BaseButton from '../ui/BaseButton.vue';
import BaseModal from '../ui/BaseModal.vue';
import BaseDropdown, { type DropdownOption } from '../ui/BaseDropdown.vue';
import BaseListSkeleton from '../ui/BaseListSkeleton.vue';
import BatchShelfSelector from './BatchShelfSelector.vue';

const props = defineProps<{
  product: Product;
}>();

const emit = defineEmits<{
  'stock-updated': [];
  'price-updated': [];
}>();

const batchStore = useBatchStore();
const inventoryStore = useInventoryStore();
const authStore = useAuthStore();
const suppliersStore = useSuppliersStore();
const { formatWithSign } = useCurrencyFormat();
const { showSuccess, showError } = useNotifications();
const { execute: executeExit, isLoading: isSubmittingExit } = useAsyncAction();

const canManageInventory = computed(() => authStore.canManageInventory || authStore.isAdmin);

const batchFilter = ref<'all' | 'active' | 'exhausted'>('all');

const statusFilters = [
  { value: 'all', label: 'Todos' },
  { value: 'active', label: 'Activos' },
  { value: 'exhausted', label: 'Agotados' },
] as const;

const exitTypeOptions: DropdownOption[] = [
  { value: 'merma', label: 'Merma / Daño' },
  { value: 'consumo_negocio', label: 'Consumo del Negocio' },
  { value: 'devolucion_proveedor', label: 'Devolución a Proveedor' },
];

const supplierOptions = computed<DropdownOption[]>(() => [
  { value: '', label: 'Sin proveedor específico' },
  ...suppliersStore.suppliers.map((s) => ({ value: s.id, label: s.name })),
]);

const totalStock = computed(() => {
  if (batchStore.batches.length > 0) {
    return batchStore.batches.reduce((sum, b) => sum + Number(b.quantity_remaining), 0);
  }
  return props.product.stock?.toNumber?.() ?? Number(props.product.stock || 0);
});

const activeBatchesCount = computed(() => batchStore.activeBatches.length);
const hasActiveStock = computed(() => batchStore.activeBatches.length > 0);

const activeBatchUnitCost = computed<number | null>(() => {
  const firstActive = batchStore.activeBatches[0];
  if (firstActive && Number.isFinite(Number(firstActive.cost_unit))) {
    return Number(firstActive.cost_unit);
  }
  return props.product.cost ? Number(props.product.cost) : null;
});

const filteredBatches = computed(() => {
  if (batchFilter.value === 'active') {
    return batchStore.batches.filter((b) => Number(b.quantity_remaining) > 0);
  }
  if (batchFilter.value === 'exhausted') {
    return batchStore.batches.filter((b) => Number(b.quantity_remaining) <= 0);
  }
  return batchStore.batches;
});

const getActiveOrder = (batchId: string): number => {
  const idx = batchStore.activeBatches.findIndex((b) => b.id === batchId);
  return idx >= 0 ? idx + 1 : 0;
};

const loadBatches = async () => {
  if (props.product?.id) {
    await batchStore.fetchBatchesByProduct(props.product.id);
  }
};

onMounted(() => {
  loadBatches();
});

watch(
  () => props.product?.id,
  () => {
    editingBatchId.value = null;
    editInlineError.value = null;
    batchFilter.value = 'all';
    loadBatches();
  }
);

// Inline batch price/cost editing
const editingBatchId = ref<string | null>(null);
const editForm = ref({ cost_unit: 0, sale_price: 0 });
const editInlineError = ref<string | null>(null);

const isEditPriceBelowCost = computed(() => {
  return (
    Number.isFinite(editForm.value.cost_unit) &&
    Number.isFinite(editForm.value.sale_price) &&
    editForm.value.sale_price > 0 &&
    editForm.value.cost_unit > 0 &&
    editForm.value.sale_price < editForm.value.cost_unit
  );
});

const startEdit = (batch: InventoryBatch) => {
  editInlineError.value = null;
  editingBatchId.value = batch.id;
  editForm.value = {
    cost_unit: Number(batch.cost_unit) || 0,
    sale_price: Number(batch.sale_price) || 0,
  };
};

const cancelEdit = () => {
  editingBatchId.value = null;
  editInlineError.value = null;
};

const saveEdit = async () => {
  if (!editingBatchId.value) return;
  if (!Number.isFinite(editForm.value.cost_unit) || editForm.value.cost_unit < 0) {
    editInlineError.value = 'El costo unitario no puede ser negativo.';
    return;
  }
  if (!Number.isFinite(editForm.value.sale_price) || editForm.value.sale_price <= 0) {
    editInlineError.value = 'El precio de venta debe ser mayor a $0.';
    return;
  }
  editInlineError.value = null;
  const res = await batchStore.updateBatchPrice(
    editingBatchId.value,
    editForm.value.cost_unit,
    editForm.value.sale_price
  );
  if (res.success) {
    editingBatchId.value = null;
    showSuccess('Lote actualizado correctamente');
    emit('price-updated');
  } else {
    showError(res.error || 'No se pudo actualizar el lote');
  }
};

// Merma / Salida ($0) Archetype D modal state
const showExitModal = ref(false);
const exitSubmitError = ref<string | null>(null);
const exitTouched = ref(false);
const exitForm = ref({
  batchId: null as string | null,
  movementType: 'merma' as 'merma' | 'consumo_negocio' | 'devolucion_proveedor',
  quantity: 1,
  reason: '',
  supplierId: '',
});

const openExitModal = async () => {
  exitSubmitError.value = null;
  exitTouched.value = false;
  exitForm.value = {
    batchId: batchStore.activeBatches[0]?.id ?? null,
    movementType: 'merma',
    quantity: 1,
    reason: '',
    supplierId: '',
  };
  showExitModal.value = true;
  const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
  if (storeId && suppliersStore.suppliers.length === 0) {
    await suppliersStore.fetchSuppliers(storeId);
  }
};

const selectedBatch = computed(() =>
  batchStore.activeBatches.find((b) => b.id === exitForm.value.batchId) || batchStore.activeBatches[0] || null
);

const selectedBatchRemaining = computed(() =>
  selectedBatch.value ? Number(selectedBatch.value.quantity_remaining) : totalStock.value
);

const projectedAfterBatch = computed(() => {
  const qty = Number(exitForm.value.quantity || 0);
  if (!Number.isFinite(qty) || qty <= 0) return selectedBatchRemaining.value;
  return selectedBatchRemaining.value - qty;
});

const quantityInlineError = computed(() => {
  const qty = Number(exitForm.value.quantity);
  if (!Number.isFinite(qty) || qty <= 0) return 'Ingresa una cantidad mayor a cero.';
  if (qty > selectedBatchRemaining.value) {
    return `Excede el saldo del lote (${formatQuantity(selectedBatchRemaining.value)}).`;
  }
  return null;
});

const reasonInlineError = computed(() => {
  if (!exitTouched.value && exitForm.value.reason.length === 0) return null;
  if (exitForm.value.reason.trim().length < 3) {
    return 'El motivo debe tener al menos 3 caracteres.';
  }
  return null;
});

const canConfirmExit = computed(() => {
  return !quantityInlineError.value && exitForm.value.reason.trim().length >= 3 && hasActiveStock.value;
});

const translateExitError = (rawMessage: string): string => {
  const code = extractRpcErrorCode(rawMessage);
  if (code === 'OFFLINE_NOT_ALLOWED') {
    return 'Sin conexión a internet. Las salidas de inventario requieren conexión activa.';
  }
  if (code === 'BATCH_STOCK_INSUFFICIENT') {
    return 'El saldo actual del lote en servidor es menor al solicitado. Recarga los lotes e intenta de nuevo.';
  }
  if (code === 'PERMISSION_DENIED' || code === '42501') {
    return 'No cuentas con permiso vigente de inventario para registrar esta salida.';
  }
  return rawMessage || 'No se pudo registrar la salida del lote.';
};

const confirmLogisticExit = async () => {
  exitTouched.value = true;
  exitSubmitError.value = null;
  if (!canConfirmExit.value) return;

  if (!navigator.onLine) {
    exitSubmitError.value =
      'Sin conexión a internet. Las salidas de inventario requieren conexión activa.';
    return;
  }

  const res = await executeExit(
    async () => {
      try {
        return await inventoryStore.registerLogisticExit({
          productId: props.product.id,
          movementType: exitForm.value.movementType,
          quantity: Number(exitForm.value.quantity),
          reason: exitForm.value.reason.trim(),
          direction: 'negative',
          supplierId:
            exitForm.value.movementType === 'devolucion_proveedor' && exitForm.value.supplierId
              ? exitForm.value.supplierId
              : undefined,
          batchId: exitForm.value.batchId ?? selectedBatch.value?.id ?? null,
        });
      } catch (err: any) {
        exitSubmitError.value = translateExitError(err?.message || '');
        return null;
      }
    },
    { checkConnectivity: true, showSuccessToast: false }
  );

  if (res) {
    await loadBatches();
    emit('stock-updated');
    showExitModal.value = false;
    showSuccess('Salida registrada y lote actualizado correctamente.');
  }
};

const formatQuantity = (qty: number): string => {
  const num = Number(qty);
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

const formatDate = (dateString: string): string => {
  if (!dateString) return '-';
  return new Date(dateString).toLocaleDateString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
  });
};
</script>
