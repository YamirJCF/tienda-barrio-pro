<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useInventoryStore } from '../stores/inventory';
import { useAuthStore } from '../stores/auth';
import type { Product } from '../types';
import { Decimal } from 'decimal.js';
import { useNotifications } from '../composables/useNotifications';
import { logger } from '../utils/logger';
import { getMarginLoss } from '../utils/currency';
import BaseModal from './ui/BaseModal.vue';
import BaseInput from './ui/BaseInput.vue';
import BaseButton from './ui/BaseButton.vue';
import ProductBatchesTab from './inventory/ProductBatchesTab.vue';
import ProductKardexTab from './inventory/ProductKardexTab.vue';
import {
  Search,
  LayoutGrid,
  Package2,
  Scale,
  DollarSign,
  Banknote,
  AlertTriangle,
  TrendingUp,
  Check,
  Save,
  Layers,
  History,
  FileText,
} from 'lucide-vue-next';

export type ProductFichaTab = 'data' | 'batches' | 'kardex';

interface Props {
  modelValue: boolean;
  productId?: string;
  initialTab?: ProductFichaTab;
}

const props = withDefaults(defineProps<Props>(), {
  initialTab: 'data',
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [product: Product, action: 'create' | 'update'];
}>();

const inventoryStore = useInventoryStore();
const authStore = useAuthStore();
const { showSuccess, showError, showWarning } = useNotifications();

const activeTab = ref<ProductFichaTab>('data');
const isSubmitting = ref(false);

// Preservar stock original para evitar pérdida de precisión
const originalStock = ref<Decimal | null>(null);
const stockWasModified = ref(false);

// Sello de Estado Base (Escudo 2 - SDD-028 §4.8)
const originalPrice = ref<number | null>(null);
const originalName = ref<string | null>(null);
const originalCost = ref<number | null>(null);

const editingProduct = computed<Product | undefined>(() =>
  props.productId ? inventoryStore.getProductById(props.productId) : undefined
);

const canManageInventory = computed(() => authStore.canManageInventory || authStore.isAdmin);

const formatQuantity = (qty: number | Decimal): string => {
  const num = qty instanceof Decimal ? qty.toNumber() : Number(qty);
  return Number.isInteger(num) ? num.toString() : num.toFixed(2);
};

const convertStock = (
  value: number,
  fromUnit: 'kg' | 'lb' | 'g',
  toUnit: 'kg' | 'lb' | 'g',
): number => {
  if (fromUnit === toUnit) return value;
  let grams: number;
  switch (fromUnit) {
    case 'kg':
      grams = value * 1000;
      break;
    case 'lb':
      grams = value * 453.592;
      break;
    case 'g':
      grams = value;
      break;
  }
  switch (toUnit) {
    case 'kg':
      return grams / 1000;
    case 'lb':
      return grams / 453.592;
    case 'g':
      return grams;
  }
};

const formData = ref({
  name: '',
  brand: '',
  category: '',
  plu: '',
  saleMode: 'unit' as 'unit' | 'weight',
  measurementUnit: 'lb' as 'kg' | 'lb' | 'g',
  cost: '',
  price: '',
  stock: '',
  minStock: '5',
});

const margin = computed(() => {
  if (!formData.value.cost || !formData.value.price) return 0;
  const cost = parseFloat(formData.value.cost);
  const price = parseFloat(formData.value.price);
  if (cost === 0) return 0;
  return ((price - cost) / cost) * 100;
});

const marginLoss = computed(() => {
  if (!formData.value.price) return 0;
  const price = parseFloat(formData.value.price);
  if (isNaN(price) || price <= 0) return 0;
  return getMarginLoss(price).toNumber();
});

const isPriceBelowCost = computed(() => {
  if (!formData.value.cost || !formData.value.price) return false;
  const cost = parseFloat(formData.value.cost);
  const price = parseFloat(formData.value.price);
  return price > 0 && cost > 0 && price < cost;
});

const isPluDuplicate = computed(() => {
  const plu = String(formData.value.plu || '').trim();
  if (!plu) return false;
  return inventoryStore.products.some((p) => p.plu === plu && p.id !== props.productId);
});

const isValid = computed(() => {
  const name = String(formData.value.name || '').trim();
  const price = formData.value.price;
  const priceNum = parseFloat(String(price));
  const plu = String(formData.value.plu || '').trim();
  const isPluValid = plu === '' || /^\d{1,10}$/.test(plu);
  const isDuplicate = isPluDuplicate.value;
  return name !== '' && isPluValid && !isDuplicate && price !== '' && price !== null && !isNaN(priceNum) && priceNum > 0;
});

const existingCategories = computed(() => {
  const cats = new Set(
    inventoryStore.products.map((p) => p.category).filter((c): c is string => Boolean(c)),
  );
  return Array.from(cats).sort();
});

const blockNonNumeric = (e: KeyboardEvent) => {
  if (
    [
      'Backspace',
      'Delete',
      'Tab',
      'Escape',
      'Enter',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
    ].includes(e.key)
  ) {
    return;
  }
  if (!/^\d$/.test(e.key)) {
    e.preventDefault();
  }
};

const close = () => {
  emit('update:modelValue', false);
  setTimeout(resetForm, 300);
};

const resetForm = () => {
  formData.value = {
    name: '',
    brand: '',
    category: '',
    plu: '',
    saleMode: 'unit',
    measurementUnit: 'lb',
    cost: '',
    price: '',
    stock: '',
    minStock: '5',
  };
  originalStock.value = null;
  originalPrice.value = null;
  originalName.value = null;
  originalCost.value = null;
  stockWasModified.value = false;
  activeTab.value = 'data';
};

const syncFormFromProduct = (product: Product) => {
  originalStock.value = product.stock;
  originalPrice.value = product.price.toNumber();
  originalName.value = product.name;
  originalCost.value = product.cost ? product.cost.toNumber() : null;
  stockWasModified.value = false;

  formData.value = {
    name: product.name,
    brand: product.brand || '',
    category: product.category || '',
    plu: product.plu || '',
    saleMode: product.isWeighable ? 'weight' : 'unit',
    measurementUnit:
      product.measurementUnit !== 'un'
        ? (product.measurementUnit as 'kg' | 'lb' | 'g')
        : 'lb',
    cost: product.cost ? Number(product.cost).toFixed(2) : '',
    price: product.price.toString(),
    stock: formatQuantity(product.stock),
    minStock: product.minStock.toString(),
  };
};

const save = async () => {
  if (!isValid.value) return;

  isSubmitting.value = true;
  let savedProduct: Product | undefined;

  try {
    if (props.productId) {
      const snapshot = {
        expectedOldPrice: originalPrice.value ?? new Decimal(formData.value.price).toNumber(),
        expectedName: originalName.value ?? formData.value.name.trim(),
        expectedOldCost: originalCost.value ?? (formData.value.cost ? Number(formData.value.cost) : undefined),
      };

      const updateData = {
        name: formData.value.name.trim(),
        brand: formData.value.brand.trim(),
        category: formData.value.category.trim(),
        plu: formData.value.plu.trim(),
        price: new Decimal(formData.value.price),
        cost: formData.value.cost ? new Decimal(formData.value.cost) : undefined,
        minStock: parseInt(formData.value.minStock) || 5,
        storeId: authStore.currentUser?.storeId || authStore.currentStore?.id || '',
      };

      savedProduct = (await inventoryStore.updateProduct(props.productId, updateData, snapshot)) || undefined;
    } else {
      const createData = {
        name: formData.value.name.trim(),
        brand: formData.value.brand.trim() || undefined,
        category: formData.value.category.trim() || undefined,
        plu: formData.value.plu.trim() || undefined,
        isWeighable: formData.value.saleMode === 'weight',
        measurementUnit:
          formData.value.saleMode === 'weight' ? formData.value.measurementUnit : ('un' as const),
        price: new Decimal(formData.value.price),
        cost: formData.value.cost ? new Decimal(formData.value.cost) : undefined,
        stock: new Decimal(formData.value.stock || 0),
        minStock: parseInt(formData.value.minStock) || 5,
        storeId: authStore.currentUser?.storeId || authStore.currentStore?.id || '',
      };
      savedProduct = (await inventoryStore.addProduct(createData)) || undefined;
    }

    if (savedProduct) {
      showSuccess(props.productId ? 'Cambios guardados' : 'Producto creado exitosamente');
      emit('saved', savedProduct, props.productId ? 'update' : 'create');
      close();
    } else {
      showError('Error al guardar el producto');
    }
  } catch (err: any) {
    if (err?.code === 'CONCURRENT_MUTATION_BLOCKED') {
      showError('Operación bloqueada. El producto fue modificado concurrentemente desde otro terminal.');
      close();
      inventoryStore.initialize(authStore.currentStore?.id, true);
    } else if (err?.code === 'MUTATION_COOLDOWN_ACTIVE') {
      showWarning('Operación bloqueada temporalmente por cooldown de seguridad (3 segundos). Espere un momento e intente de nuevo.');
    } else {
      showError(err?.message || 'Error al guardar el producto');
      logger.error('[ProductForm] Error saving product:', err);
    }
  } finally {
    isSubmitting.value = false;
  }
};

const handleStockSynced = () => {
  if (editingProduct.value) {
    formData.value.stock = formatQuantity(editingProduct.value.stock);
  }
};

const handlePriceSynced = async () => {
  const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
  if (storeId) {
    await inventoryStore.fetchProducts(storeId);
  }
  if (editingProduct.value) {
    syncFormFromProduct(editingProduct.value);
  }
};

const toggleSaleMode = (mode: 'unit' | 'weight') => {
  if (props.productId) return;
  formData.value.saleMode = mode;
};

watch(
  [() => props.modelValue, () => props.productId, () => props.initialTab],
  ([isOpen, id, initial]) => {
    if (!isOpen) return;
    activeTab.value = id ? (initial || 'data') : 'data';
    if (id) {
      const product = inventoryStore.getProductById(id);
      if (product) {
        syncFormFromProduct(product);
      }
    } else {
      resetForm();
    }
  },
  { immediate: true },
);

watch(
  () => formData.value.stock,
  (newVal, oldVal) => {
    if (oldVal !== undefined && newVal !== oldVal) {
      stockWasModified.value = true;
    }
  },
);

watch(
  () => formData.value.measurementUnit,
  (newUnit, oldUnit) => {
    if (props.productId) return;
    if (formData.value.saleMode !== 'weight') return;
    if (!formData.value.stock || formData.value.stock === '0') return;
    if (oldUnit === newUnit) return;

    const currentValue = parseFloat(formData.value.stock.replace(',', '.'));
    if (isNaN(currentValue)) return;

    const convertedValue = convertStock(currentValue, oldUnit, newUnit);
    formData.value.stock = formatQuantity(convertedValue);
  },
);
</script>

<template>
  <BaseModal
    :model-value="modelValue"
    @update:model-value="close"
    :show-close-button="true"
    max-height="90dvh"
    content-class="overflow-y-auto bg-[#fdf9e9] dark:bg-[#12161a]"
  >
    <template #header>
      <div class="flex items-center gap-2.5 min-w-0">
        <Package2 :size="20" :stroke-width="1.8" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
        <h2 class="text-base font-bold text-[#1c1c13] dark:text-[#e2e8f0] truncate">
          {{ productId ? (editingProduct?.name || 'Ficha del Producto') : 'Nuevo Producto' }}
        </h2>
      </div>
    </template>
    <div class="p-4 space-y-4">
      <!-- Barra de 3 Pestañas (solo en modo edición / Ficha Producto) -->
      <div
        v-if="productId"
        class="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#f2eede] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48]"
        role="tablist"
        aria-label="Ficha de producto"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'data'"
          @click="activeTab = 'data'"
          data-testid="ficha-tab-data"
          class="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer"
          :class="activeTab === 'data'
            ? 'bg-[#0f766e] text-white shadow-sm'
            : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-white'"
        >
          <FileText :size="14" />
          <span>Datos</span>
        </button>

        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'batches'"
          @click="activeTab = 'batches'"
          data-testid="ficha-tab-batches"
          class="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer"
          :class="activeTab === 'batches'
            ? 'bg-[#0f766e] text-white shadow-sm'
            : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-white'"
        >
          <Layers :size="14" />
          <span>Lotes</span>
        </button>

        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'kardex'"
          @click="activeTab = 'kardex'"
          data-testid="ficha-tab-kardex"
          class="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer"
          :class="activeTab === 'kardex'
            ? 'bg-[#0f766e] text-white shadow-sm'
            : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-white'"
        >
          <History :size="14" />
          <span>Historial</span>
        </button>
      </div>

      <!-- TAB 1: DATOS DE CATÁLOGO (o creación directa) -->
      <div v-if="!productId || activeTab === 'data'" class="grid grid-cols-12 gap-3 pb-2">
        <div class="col-span-12">
          <BaseInput
            v-model="formData.name"
            label="Nombre del Producto"
            placeholder="Ej. Coca Cola 3L Original"
            required
          />
        </div>

        <div class="col-span-8">
          <BaseInput
            v-model="formData.brand"
            label="Marca"
            placeholder="Buscar..."
            :icon="Search"
          />
        </div>
        <div class="col-span-4">
          <BaseInput
            :model-value="formData.plu"
            @update:model-value="val => formData.plu = String(val).replace(/[^0-9]/g, '').slice(0, 10)"
            @keydown="blockNonNumeric"
            :error="isPluDuplicate ? 'Código en uso' : undefined"
            label="Cód. Rápido"
            placeholder="PLU"
            class="text-center font-mono tabular-nums font-semibold"
            maxlength="10"
            inputmode="numeric"
          />
        </div>

        <div class="col-span-12">
          <BaseInput
            v-model="formData.category"
            label="Categoría"
            placeholder="Seleccionar o escribir..."
            list="categories"
            :icon="LayoutGrid"
          />
          <datalist id="categories">
            <option v-for="cat in existingCategories" :key="cat" :value="cat" />
          </datalist>
        </div>

        <div class="col-span-12 pt-1 space-y-1.5">
          <div class="flex items-center justify-between">
            <label class="block text-sm font-medium text-[#1c1c13] dark:text-[#e2e8f0]">
              Modo de venta
            </label>
            <span v-if="props.productId" class="text-[11px] font-medium text-[#6e7977] dark:text-[#94a3b8]">
              No editable
            </span>
          </div>
          <div
            class="bg-[#f2eede] dark:bg-[#1e232a] p-1 rounded-xl grid grid-cols-2 gap-1 border border-[#e6e3d3] dark:border-[#333c48]"
            :class="{ 'opacity-65': !!props.productId }"
          >
            <button
              type="button"
              :disabled="!!props.productId"
              class="flex items-center justify-center gap-2 rounded-lg text-xs font-bold py-2.5 transition-all"
              :class="[
                props.productId ? 'cursor-not-allowed' : 'cursor-pointer',
                formData.saleMode === 'unit'
                  ? 'bg-white dark:bg-[#29303a] text-[#0f766e] dark:text-[#14b8a6] shadow-sm'
                  : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-white',
              ]"
              @click="toggleSaleMode('unit')"
            >
              <Package2 :size="15" />
              Unidad
            </button>
            <button
              type="button"
              :disabled="!!props.productId"
              class="flex items-center justify-center gap-2 rounded-lg text-xs font-bold py-2.5 transition-all"
              :class="[
                props.productId ? 'cursor-not-allowed' : 'cursor-pointer',
                formData.saleMode === 'weight'
                  ? 'bg-white dark:bg-[#29303a] text-[#0f766e] dark:text-[#14b8a6] shadow-sm'
                  : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-white',
              ]"
              @click="toggleSaleMode('weight')"
            >
              <Scale :size="15" />
              Valor / Peso
            </button>
          </div>
        </div>

        <div
          v-if="formData.saleMode === 'weight'"
          class="col-span-12 bg-[#f2eede] dark:bg-[#1e232a] p-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48]"
          :class="{ 'opacity-65': !!props.productId }"
        >
          <label class="block text-[10px] uppercase font-bold text-[#0f766e] dark:text-[#14b8a6] tracking-wider mb-2">
            Unidad de Medida
          </label>
          <div class="grid grid-cols-3 gap-2">
            <button
              type="button"
              :disabled="!!props.productId"
              class="h-9 rounded-lg flex items-center justify-center text-xs font-bold transition-all border"
              :class="[
                props.productId ? 'cursor-not-allowed' : 'cursor-pointer',
                formData.measurementUnit === 'kg'
                  ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
                  : 'bg-white dark:bg-[#12161a] text-[#3e4947] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48]',
              ]"
              @click="!props.productId && (formData.measurementUnit = 'kg')"
            >
              kg
            </button>
            <button
              type="button"
              :disabled="!!props.productId"
              class="h-9 rounded-lg flex items-center justify-center text-xs font-bold transition-all border"
              :class="[
                props.productId ? 'cursor-not-allowed' : 'cursor-pointer',
                formData.measurementUnit === 'lb'
                  ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
                  : 'bg-white dark:bg-[#12161a] text-[#3e4947] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48]',
              ]"
              @click="!props.productId && (formData.measurementUnit = 'lb')"
            >
              Libras
            </button>
            <button
              type="button"
              :disabled="!!props.productId"
              class="h-9 rounded-lg flex items-center justify-center text-xs font-bold transition-all border"
              :class="[
                props.productId ? 'cursor-not-allowed' : 'cursor-pointer',
                formData.measurementUnit === 'g'
                  ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
                  : 'bg-white dark:bg-[#12161a] text-[#3e4947] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48]',
              ]"
              @click="!props.productId && (formData.measurementUnit = 'g')"
            >
              Gramos
            </button>
          </div>
        </div>

        <div v-if="canManageInventory" class="col-span-6">
          <BaseInput
            v-model="formData.cost"
            label="Costo ($)"
            placeholder="0"
            type="number"
            inputmode="decimal"
            step="0.01"
            :icon="DollarSign"
            class="font-mono tabular-nums"
          />
        </div>
        <div :class="canManageInventory ? 'col-span-6' : 'col-span-12'">
          <BaseInput
            v-model="formData.price"
            label="Precio Venta ($)"
            placeholder="0"
            type="number"
            inputmode="decimal"
            step="0.01"
            required
            :icon="DollarSign"
            class="font-mono tabular-nums font-bold text-[#0f766e] dark:text-[#14b8a6]"
          />
        </div>

        <div v-if="marginLoss > 0" class="col-span-12 -mt-1">
          <div class="flex items-center gap-2 p-2.5 bg-[#ffedd5] dark:bg-amber-950/30 border border-[#fed7aa] dark:border-amber-700/50 rounded-xl">
            <Banknote class="text-[#9d4300] dark:text-amber-400 shrink-0" :size="18" />
            <span class="text-xs font-medium text-[#9d4300] dark:text-amber-300 leading-tight">
              Pierdes <b class="font-mono tabular-nums">${{ marginLoss }}</b> por unidad en efectivo por redondeo.
            </span>
          </div>
        </div>

        <div v-if="isPriceBelowCost" class="col-span-12 -mt-1">
          <div class="flex items-center gap-2 p-2.5 bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800/60 rounded-xl">
            <AlertTriangle class="text-[#ba1a1a] dark:text-red-400 shrink-0" :size="18" />
            <span class="text-xs font-semibold text-[#ba1a1a] dark:text-red-300">
              Precio menor al costo
            </span>
          </div>
        </div>

        <div class="col-span-12 flex justify-end -mt-1">
          <span
            v-if="margin > 0"
            class="text-[11px] font-mono tabular-nums font-semibold text-[#005c55] dark:text-[#14b8a6] bg-[#e6f4f2] dark:bg-[#0f766e]/20 px-2.5 py-0.5 rounded-full border border-[#0f766e]/20 flex items-center gap-1"
          >
            <TrendingUp :size="12" />
            Margen: {{ margin.toFixed(1) }}%
          </span>
        </div>

        <div class="col-span-12 border-t border-[#e6e3d3] dark:border-[#29303a] my-1"></div>

        <div class="col-span-6">
          <BaseInput
            v-model="formData.stock"
            :label="formData.saleMode === 'weight' ? `Stock Actual (${formData.measurementUnit})` : 'Stock Actual (un)'"
            placeholder="0"
            type="number"
            inputmode="decimal"
            step="any"
            min="0"
            :disabled="!!props.productId"
            class="font-mono tabular-nums"
          />
          <p v-if="props.productId" class="text-[10px] text-[#6e7977] dark:text-[#94a3b8] mt-1">
            Solo vía Lotes / Entradas
          </p>
        </div>
        <div class="col-span-6">
          <BaseInput
            v-model="formData.minStock"
            label="Stock Mínimo"
            placeholder="5"
            type="number"
            inputmode="numeric"
            min="0"
            class="font-mono tabular-nums"
          />
        </div>
      </div>

      <!-- TAB 2: LOTES + SALIDA POR LOTE -->
      <ProductBatchesTab
        v-else-if="productId && activeTab === 'batches' && editingProduct"
        :product="editingProduct"
        @stock-updated="handleStockSynced"
        @price-updated="handlePriceSynced"
      />

      <!-- TAB 3: HISTORIAL DE MOVIMIENTOS -->
      <ProductKardexTab
        v-else-if="productId && activeTab === 'kardex'"
        :product-id="productId"
        @stock-updated="handleStockSynced"
      />
    </div>

    <template #footer>
      <div
        v-if="!productId || activeTab === 'data'"
        class="px-4 py-3 flex items-center justify-end gap-2.5 bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#29303a]"
      >
        <BaseButton
          type="button"
          @click="close"
          variant="secondary"
          class="!rounded-xl !px-4 !bg-white dark:!bg-[#1e232a] !text-[#1c1c13] dark:!text-[#e2e8f0] border border-[#e6e3d3] dark:border-[#333c48]"
        >
          Cancelar
        </BaseButton>
        <BaseButton
          type="button"
          @click="save"
          :disabled="!isValid || isSubmitting"
          :loading="isSubmitting"
          variant="primary"
          class="!rounded-xl !px-5 !bg-[#0f766e] hover:!bg-[#005c55] !text-white"
          :icon="productId ? Save : Check"
        >
          {{ productId ? 'Guardar' : 'Crear Producto' }}
        </BaseButton>
      </div>
      <div v-else class="px-4 py-3 flex justify-end bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#29303a]">
        <BaseButton
          type="button"
          variant="secondary"
          @click="close"
          class="!rounded-xl !px-4 !bg-white dark:!bg-[#1e232a] !text-[#1c1c13] dark:!text-[#e2e8f0] border border-[#e6e3d3] dark:border-[#333c48]"
        >
          Cerrar
        </BaseButton>
      </div>
    </template>
  </BaseModal>
</template>
