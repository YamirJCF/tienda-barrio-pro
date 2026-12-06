<template>
  <div class="h-screen flex flex-col overflow-hidden bg-background-light bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#e2e8f0]">
    <!-- Header Smart Sticky (Mostrador Cálido + Modo Oscuro) -->
    <header class="z-30 bg-[#fdf9e9]/95 dark:bg-[#12161a]/95 backdrop-blur border-b border-[#e6e3d3] dark:border-[#29303a] px-4 py-3.5 flex items-center justify-between shrink-0">
      <div class="flex items-center gap-3 min-w-0">
        <button
          type="button"
          @click="router.back()"
          aria-label="Volver"
          class="size-10 -ml-1.5 flex items-center justify-center rounded-full text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede] dark:hover:bg-[#1e232a] transition-colors cursor-pointer"
        >
          <ArrowLeft :size="22" :stroke-width="1.75" />
        </button>
        <div class="min-w-0">
          <h1 class="text-lg font-bold text-[#1c1c13] dark:text-white leading-tight truncate">Registrar Entrada</h1>
          <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] capitalize truncate">{{ currentDate }}</p>
        </div>
      </div>
    </header>

    <main class="flex-1 overflow-y-auto w-full p-4 space-y-4">
      <div class="max-w-3xl mx-auto space-y-4">
        <!-- Resumen de confirmación autoritativa del servidor -->
        <section
          v-if="confirmedReceipt"
          data-testid="bulk-entry-confirmed-banner"
          class="bg-[#e6f4f2] dark:bg-[#0f766e]/20 border border-[#0f766e]/30 dark:border-[#14b8a6]/40 rounded-2xl p-4 space-y-2"
        >
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-2 text-[#0f766e] dark:text-[#14b8a6] font-bold text-sm">
              <CheckCircle2 :size="18" />
              <span>Entrada Registrada</span>
            </div>
            <span class="font-mono tabular-nums text-base font-bold text-[#0f766e] dark:text-[#14b8a6]">
              Total: {{ formatWithSign(confirmedReceipt.totalEntryCost) }}
            </span>
          </div>
          <p class="text-xs text-[#005c55] dark:text-[#9cf2e8] font-mono tabular-nums">
            {{ confirmedReceipt.itemsProcessed }} producto(s) · {{ confirmedReceipt.totalUnits }} unidad(es)
          </p>
          <div class="pt-1 flex gap-2">
            <BaseButton type="button" size="sm" variant="primary" class="!rounded-xl !bg-[#0f766e] hover:!bg-[#005c55]" @click="router.push('/inventory')">
              Ver Inventario
            </BaseButton>
            <BaseButton type="button" size="sm" variant="secondary" class="!rounded-xl" @click="confirmedReceipt = null">
              Nueva Captura
            </BaseButton>
          </div>
        </section>

        <!-- Error N3 persistente si falla el RPC atómico (preserva ítems capturados) -->
        <section
          v-if="submitError"
          data-testid="bulk-entry-error-banner"
          class="bg-[#ffdad6]/60 dark:bg-red-950/40 border border-[#ba1a1a]/30 dark:border-red-800 rounded-2xl p-4 flex items-start gap-3"
        >
          <AlertCircle :size="18" class="text-[#ba1a1a] dark:text-red-400 shrink-0 mt-0.5" />
          <div class="flex-1 min-w-0">
            <p class="text-xs font-bold text-[#ba1a1a] dark:text-red-300">No se pudo registrar la entrada</p>
            <p class="text-xs text-[#93000a] dark:text-red-200 mt-0.5">{{ submitError }}</p>
            <p class="text-[11px] text-[#6e7977] dark:text-slate-400 mt-1">
              Tus productos siguen en la lista.
            </p>
          </div>
        </section>

        <!-- Datos de Entrada (Desplegables personalizados sin <select> nativo) -->
        <section class="bg-white dark:bg-[#1e232a] rounded-2xl p-4 shadow-sm border border-[#e6e3d3] dark:border-[#333c48] space-y-3.5">
          <!-- Dropdown Personalizado: Motivo -->
          <div ref="reasonMenuRef" class="relative space-y-1">
            <label class="text-xs font-bold text-[#3e4947] dark:text-[#cbd5e1] block">
              Motivo
            </label>
            <button
              type="button"
              @click="toggleReasonMenu"
              :aria-expanded="showReasonMenu"
              aria-haspopup="listbox"
              class="w-full h-11 px-3.5 rounded-xl bg-[#fdf9e9] dark:bg-[#12161a] border text-sm font-semibold text-[#1c1c13] dark:text-white flex items-center justify-between transition-all cursor-pointer"
              :class="showReasonMenu ? 'border-[#0f766e] ring-2 ring-[#0f766e]/20' : 'border-[#e6e3d3] dark:border-[#333c48]'"
            >
              <span class="truncate">{{ reason }}</span>
              <ChevronDown :size="16" class="text-[#6e7977] transition-transform shrink-0" :class="{ 'rotate-180': showReasonMenu }" />
            </button>
            <div
              v-show="showReasonMenu"
              role="listbox"
              aria-label="Motivo de entrada"
              class="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] shadow-xl py-1 overflow-hidden"
            >
              <button
                v-for="r in availableReasons"
                :key="r"
                type="button"
                role="option"
                :aria-selected="reason === r"
                @click="selectReason(r)"
                class="w-full px-3.5 py-2.5 text-left text-sm flex items-center justify-between transition-colors cursor-pointer"
                :class="reason === r
                  ? 'bg-[#e6f4f2] dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] font-bold'
                  : 'text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a]'"
              >
                <span>{{ r }}</span>
                <Check v-if="reason === r" :size="15" class="text-[#0f766e] dark:text-[#14b8a6]" />
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <!-- Dropdown Personalizado: Proveedor (Opcional) -->
            <div ref="supplierMenuRef" class="relative space-y-1">
              <label class="text-xs font-bold text-[#3e4947] dark:text-[#cbd5e1] block">
                Proveedor (Opcional)
              </label>
              <button
                type="button"
                @click="toggleSupplierMenu"
                :aria-expanded="showSupplierMenu"
                aria-haspopup="listbox"
                class="w-full h-11 px-3.5 rounded-xl bg-[#fdf9e9] dark:bg-[#12161a] border text-sm font-medium text-[#1c1c13] dark:text-white flex items-center justify-between transition-all cursor-pointer"
                :class="showSupplierMenu ? 'border-[#0f766e] ring-2 ring-[#0f766e]/20' : 'border-[#e6e3d3] dark:border-[#333c48]'"
              >
                <span class="truncate">{{ selectedSupplierName }}</span>
                <ChevronDown :size="16" class="text-[#6e7977] transition-transform shrink-0" :class="{ 'rotate-180': showSupplierMenu }" />
              </button>
              <div
                v-show="showSupplierMenu"
                role="listbox"
                aria-label="Proveedor"
                class="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] shadow-xl py-1 max-h-56 overflow-y-auto"
              >
                <button
                  type="button"
                  role="option"
                  :aria-selected="selectedSupplierId === ''"
                  @click="selectSupplier('')"
                  class="w-full px-3.5 py-2.5 text-left text-sm flex items-center justify-between transition-colors cursor-pointer"
                  :class="selectedSupplierId === ''
                    ? 'bg-[#e6f4f2] dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] font-bold'
                    : 'text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a]'"
                >
                  <span>Sin asignar</span>
                  <Check v-if="selectedSupplierId === ''" :size="15" class="text-[#0f766e] dark:text-[#14b8a6]" />
                </button>
                <button
                  v-for="supplier in suppliers"
                  :key="supplier.id"
                  type="button"
                  role="option"
                  :aria-selected="selectedSupplierId === supplier.id"
                  @click="selectSupplier(supplier.id)"
                  class="w-full px-3.5 py-2.5 text-left text-sm flex items-center justify-between transition-colors cursor-pointer"
                  :class="selectedSupplierId === supplier.id
                    ? 'bg-[#e6f4f2] dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] font-bold'
                    : 'text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a]'"
                >
                  <span class="truncate">{{ supplier.name }}</span>
                  <Check v-if="selectedSupplierId === supplier.id" :size="15" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
                </button>
              </div>
            </div>

            <div class="space-y-1">
              <BaseInput
                v-model="invoiceRef"
                label="Remisión / Factura (Opcional)"
                placeholder="Ej: REM-001"
                class="font-mono tabular-nums"
              />
            </div>
          </div>
        </section>

        <!-- Items List -->
        <section class="space-y-3">
          <div
            v-if="entryItems.length === 0"
            class="text-center py-10 text-[#6e7977] dark:text-[#94a3b8] bg-white dark:bg-[#1e232a] rounded-2xl border border-[#e6e3d3] dark:border-[#333c48]"
          >
            <ListPlus class="mx-auto mb-2 text-[#0f766e] dark:text-[#14b8a6]" :size="36" />
            <p class="text-sm font-medium">Busca y agrega productos abajo</p>
          </div>

          <div
            v-for="(item, index) in entryItems"
            :key="item.productId"
            class="bg-white dark:bg-[#1e232a] rounded-2xl p-3.5 shadow-sm border flex flex-col gap-3 relative overflow-hidden"
            :class="getRowErrors(item).length > 0 ? 'border-[#ba1a1a] dark:border-red-700' : 'border-[#e6e3d3] dark:border-[#333c48]'"
          >
            <div class="flex justify-between items-start gap-2">
              <div>
                <h3 class="font-bold text-[#1c1c13] dark:text-white text-sm">{{ item.productName }}</h3>
                <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] uppercase">{{ item.measurementUnit }}</p>
              </div>
              <button
                type="button"
                @click="removeItem(index)"
                aria-label="Quitar producto"
                class="text-[#6e7977] hover:text-[#ba1a1a] p-1 rounded-lg transition-colors cursor-pointer"
              >
                <X :size="16" />
              </button>
            </div>

            <div class="grid grid-cols-3 gap-2.5 items-end">
              <div class="space-y-1">
                <label class="text-[10px] font-bold text-[#6e7977] dark:text-[#94a3b8] uppercase">Cantidad</label>
                <input
                  v-model.number="item.quantity"
                  type="number"
                  inputmode="decimal"
                  min="0.01"
                  step="0.01"
                  class="w-full h-9 bg-[#fdf9e9] dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-2.5 text-right text-[#1c1c13] dark:text-white font-mono tabular-nums text-sm focus:border-[#0f766e] outline-none"
                />
              </div>

              <div class="space-y-1">
                <label class="text-[10px] font-bold text-[#6e7977] dark:text-[#94a3b8] uppercase">Costo Unit.</label>
                <div class="relative">
                  <span class="absolute left-2.5 top-2 text-[#6e7977] text-xs">$</span>
                  <input
                    v-model.number="item.unitCost"
                    type="number"
                    inputmode="decimal"
                    min="0"
                    step="50"
                    class="w-full h-9 bg-[#fdf9e9] dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl pl-6 pr-2.5 text-right text-[#1c1c13] dark:text-white font-mono tabular-nums text-sm focus:border-[#0f766e] outline-none"
                  />
                </div>
              </div>

              <div class="space-y-1">
                <label class="text-[10px] font-bold text-[#6e7977] dark:text-[#94a3b8] uppercase">P. Venta</label>
                <div class="relative">
                  <span class="absolute left-2.5 top-2 text-[#0f766e] dark:text-[#14b8a6] text-xs">$</span>
                  <input
                    v-model.number="item.salePrice"
                    type="number"
                    inputmode="decimal"
                    min="1"
                    step="50"
                    class="w-full h-9 bg-[#fdf9e9] dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl pl-6 pr-2.5 text-right text-[#0f766e] dark:text-[#14b8a6] font-mono tabular-nums font-bold text-sm focus:border-[#0f766e] outline-none"
                  />
                </div>
              </div>
            </div>

            <!-- Validación N1 inline por fila -->
            <div v-if="getRowErrors(item).length > 0" class="text-xs text-[#ba1a1a] dark:text-red-400 space-y-0.5">
              <p v-for="err in getRowErrors(item)" :key="err">{{ err }}</p>
            </div>
          </div>
        </section>
      </div>
    </main>

    <!-- Footer Search & Actions -->
    <div class="bg-[#fdf9e9]/95 dark:bg-[#12161a]/95 backdrop-blur border-t border-[#e6e3d3] dark:border-[#29303a] p-3 pb-6 z-40 shrink-0">
      <div class="max-w-3xl mx-auto space-y-3">
        <!-- Resumen operativo (SIN cálculos monetarios en cliente — autoridad servidor) -->
        <div v-if="entryItems.length > 0" class="flex justify-between items-center px-1">
          <div class="text-xs font-semibold text-[#6e7977] dark:text-[#94a3b8] font-mono tabular-nums">
            {{ entryItems.length }} producto(s) · {{ totalUnitsFormatted }} unidad(es)
          </div>
        </div>

        <!-- Search Input -->
        <div class="relative">
          <BaseInput v-model="searchQuery" placeholder="Buscar producto...">
            <template #prefix>
              <Search :size="18" class="text-[#6e7977]" />
            </template>
          </BaseInput>

          <div
            v-if="searchResults.length > 0 && searchQuery"
            class="absolute bottom-full left-0 right-0 mb-2 bg-white dark:bg-[#1e232a] rounded-2xl border border-[#e6e3d3] dark:border-[#333c48] shadow-2xl max-h-60 overflow-y-auto"
          >
            <div
              v-for="product in searchResults"
              :key="product.id"
              :data-testid="`stock-entry-search-result-${product.id}`"
              @click="addItem(product)"
              class="p-3 border-b border-[#f2eede] dark:border-[#29303a] last:border-0 hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a] cursor-pointer flex justify-between items-center"
            >
              <div>
                <div class="font-semibold text-[#1c1c13] dark:text-white text-sm">{{ product.name }}</div>
                <div class="text-xs text-[#6e7977] dark:text-[#94a3b8] font-mono tabular-nums">{{ product.plu }} • {{ product.brand }}</div>
              </div>
              <div class="text-xs font-mono tabular-nums bg-[#e6f4f2] dark:bg-[#0f766e]/20 px-2 py-1 rounded-lg border border-[#0f766e]/20 text-[#0f766e] dark:text-[#14b8a6] font-bold">
                Stock: {{ product.stock }}
              </div>
            </div>
          </div>
        </div>

        <BaseButton
          @click="saveEntry"
          :disabled="entryItems.length === 0 || hasAnyRowError || isSaving"
          :loading="isSaving"
          variant="primary"
          class="w-full h-12 !rounded-xl !bg-[#0f766e] hover:!bg-[#005c55] !text-white font-bold"
        >
          <div class="flex items-center justify-center gap-2">
            <Save :size="20" />
            GUARDAR ENTRADA
          </div>
        </BaseButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useInventoryStore } from '../stores/inventory';
import { useAuthStore } from '../stores/auth';
import { Decimal } from 'decimal.js';
import type { Product } from '../types';
import { useSuppliersStore } from '../stores/suppliers';
import type { BulkStockEntryResult } from '../data/repositories/productRepository';
import BaseInput from '@/components/ui/BaseInput.vue';
import BaseButton from '@/components/ui/BaseButton.vue';
import { ArrowLeft, Search, ListPlus, X, Save, AlertCircle, CheckCircle2, ChevronDown, Check } from 'lucide-vue-next';
import { useCurrencyFormat } from '../composables/useCurrencyFormat';
import { useAsyncAction } from '../composables/useAsyncAction';
import { useNotifications } from '../composables/useNotifications';

const router = useRouter();
const inventoryStore = useInventoryStore();
const authStore = useAuthStore();
const suppliersStore = useSuppliersStore();
const { formatWithSign } = useCurrencyFormat();
const { execute: executeSave, isLoading: isSaving } = useAsyncAction();
const { showSuccess } = useNotifications();

const showReasonMenu = ref(false);
const showSupplierMenu = ref(false);
const reasonMenuRef = ref<HTMLElement | null>(null);
const supplierMenuRef = ref<HTMLElement | null>(null);

const toggleReasonMenu = () => {
  showReasonMenu.value = !showReasonMenu.value;
  if (showReasonMenu.value) showSupplierMenu.value = false;
};

const toggleSupplierMenu = () => {
  showSupplierMenu.value = !showSupplierMenu.value;
  if (showSupplierMenu.value) showReasonMenu.value = false;
};

const selectReason = (val: string) => {
  reason.value = val;
  showReasonMenu.value = false;
};

const selectSupplier = (id: string) => {
  selectedSupplierId.value = id;
  showSupplierMenu.value = false;
};

const handleOutsideClick = (e: MouseEvent) => {
  const target = e.target as Node;
  if (reasonMenuRef.value && !reasonMenuRef.value.contains(target)) {
    showReasonMenu.value = false;
  }
  if (supplierMenuRef.value && !supplierMenuRef.value.contains(target)) {
    showSupplierMenu.value = false;
  }
};

const loadSuppliers = async () => {
  const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
  if (storeId) {
    await suppliersStore.fetchSuppliers(storeId);
  }
};

onMounted(async () => {
  document.addEventListener('click', handleOutsideClick);
  await loadSuppliers();
});

onUnmounted(() => {
  document.removeEventListener('click', handleOutsideClick);
});

watch(
  () => authStore.currentUser?.storeId || authStore.currentStore?.id,
  async (newStoreId) => {
    if (newStoreId) {
      await loadSuppliers();
    }
  }
);

const suppliers = computed(() => suppliersStore.suppliers);

const selectedSupplierId = ref('');
const invoiceRef = ref('');
const reason = ref('Compra');
const searchQuery = ref('');
const searchResults = ref<Product[]>([]);
const submitError = ref<string | null>(null);
const confirmedReceipt = ref<BulkStockEntryResult | null>(null);

const selectedSupplierName = computed(() => {
  if (!selectedSupplierId.value) return 'Sin asignar';
  return suppliers.value.find((s) => s.id === selectedSupplierId.value)?.name || 'Sin asignar';
});

interface EntryItem {
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  salePrice: number;
  measurementUnit: string;
}

const entryItems = ref<EntryItem[]>([]);

const currentDate = computed(() =>
  new Date().toLocaleDateString('es-CO', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
);

const totalUnitsFormatted = computed(() => {
  const sum = entryItems.value.reduce((acc, item) => {
    const q = Number(item.quantity);
    return acc + (Number.isFinite(q) && q > 0 ? q : 0);
  }, 0);
  return Number.isInteger(sum) ? String(sum) : sum.toFixed(2);
});

const availableReasons = computed(() => ['Compra', 'Reposición de Proveedor']);

const getRowErrors = (item: EntryItem): string[] => {
  const errors: string[] = [];
  const qty = Number(item.quantity);
  const cost = Number(item.unitCost);
  const sale = Number(item.salePrice);
  if (!Number.isFinite(qty) || qty <= 0) errors.push('La cantidad debe ser mayor a 0.');
  if (!Number.isFinite(cost) || cost < 0) errors.push('El costo unitario no puede ser negativo.');
  if (!Number.isFinite(sale) || sale <= 0) errors.push('El precio de venta debe ser mayor a 0.');
  return errors;
};

const hasAnyRowError = computed(() =>
  entryItems.value.some((item) => getRowErrors(item).length > 0)
);

watch(searchQuery, () => {
  handleSearch();
});

const handleSearch = () => {
  if (!searchQuery.value) {
    searchResults.value = [];
    return;
  }
  searchResults.value = inventoryStore.searchProducts(searchQuery.value);
};

const addItem = (product: Product) => {
  submitError.value = null;
  confirmedReceipt.value = null;
  const existing = entryItems.value.find((i) => i.productId === product.id);
  if (existing) {
    searchQuery.value = '';
    searchResults.value = [];
    return;
  }

  entryItems.value.unshift({
    productId: product.id,
    productName: product.name,
    quantity: 1,
    unitCost: product.cost ? new Decimal(product.cost).toNumber() : 0,
    salePrice: product.price ? new Decimal(product.price).toNumber() : 0,
    measurementUnit: product.measurementUnit,
  });

  searchQuery.value = '';
  searchResults.value = [];
};

const removeItem = (index: number) => {
  entryItems.value.splice(index, 1);
};

const saveEntry = async () => {
  if (entryItems.value.length === 0 || hasAnyRowError.value) return;
  submitError.value = null;

  if (!navigator.onLine) {
    submitError.value =
      'Sin conexión a internet. La entrada masiva requiere conexión activa con el servidor.';
    return;
  }

  const result = await executeSave(
    async () => {
      try {
        return await inventoryStore.registerBulkStockEntry({
          items: entryItems.value.map((item) => ({
            productId: item.productId,
            quantity: Number(item.quantity),
            unitCost: Number(item.unitCost),
            salePrice: Number(item.salePrice),
            expirationDate: null,
          })),
          reason: reason.value,
          supplierId: selectedSupplierId.value || null,
          invoiceRef: invoiceRef.value.trim() || null,
        });
      } catch (err: any) {
        const msg = err?.message || 'Error al registrar la entrada masiva';
        submitError.value = msg.includes('OFFLINE_NOT_ALLOWED')
          ? 'Sin conexión a internet. La entrada masiva requiere conexión activa con el servidor.'
          : msg;
        return null;
      }
    },
    {
      checkConnectivity: true,
      showSuccessToast: false,
    }
  );

  if (result) {
    confirmedReceipt.value = result;
    entryItems.value = [];
    invoiceRef.value = '';
    selectedSupplierId.value = '';
    showSuccess(
      `Entrada registrada (${result.itemsProcessed} productos · Total: ${formatWithSign(result.totalEntryCost)})`
    );
  }
};
</script>
