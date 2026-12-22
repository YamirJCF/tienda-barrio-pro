<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import type { Product, MeasurementUnit } from '../types';
import { Decimal } from 'decimal.js';
import { useCurrencyFormat } from '../composables/useCurrencyFormat';
import BaseModal from './ui/BaseModal.vue';
import BaseButton from './ui/BaseButton.vue';
import { Scale, Banknote, ShoppingCart, Delete } from 'lucide-vue-next';

// WO: UNIT_LABELS definido localmente (antes importado de sampleData eliminado)
const UNIT_LABELS: Record<string, string> = {
  un: 'Unidades',
  kg: 'Kilogramos',
  g: 'Gramos',
  lb: 'Libras',
  l: 'Litros',
  ml: 'Mililitros',
};

// Conversion factors to base unit (grams)
const TO_GRAMS: Record<string, number> = {
  g: 1,
  kg: 1000,
  lb: 453.592,
};

// Props
interface Props {
  modelValue: boolean;
  product: Product | null;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  confirm: [{ product: Product; quantity: Decimal; subtotal: Decimal }];
}>();

// Composables
const { roundHybrid50 } = useCurrencyFormat();

// State
const inputMode = ref<'weight' | 'value'>('value');
const inputValue = ref('');
const sellUnit = ref<MeasurementUnit>('lb'); // Default sell unit

// Initialize mode, sell unit and input when modal opens or product changes
watch(
  [() => props.modelValue, () => props.product],
  ([isOpen, product]) => {
    if (isOpen && product) {
      sellUnit.value = product.measurementUnit;
      inputMode.value = 'value';
      inputValue.value = '';
    }
  },
  { immediate: true },
);

// Convert between units
const convertUnits = (
  value: Decimal,
  fromUnit: MeasurementUnit,
  toUnit: MeasurementUnit,
): Decimal => {
  if (fromUnit === toUnit) return value;

  // Convert to grams first, then to target unit
  const inGrams = value.times(TO_GRAMS[fromUnit] || 1);
  return inGrams.div(TO_GRAMS[toUnit] || 1);
};

// Price per unit based on sell unit (converted from product's base unit)
const pricePerSellUnit = computed(() => {
  if (!props.product) return new Decimal(0);

  const basePrice = props.product.price;
  const baseUnit = props.product.measurementUnit;

  if (baseUnit === sellUnit.value) return basePrice;

  // Convert: if base is kg at $5000, and selling in g, price per g = $5000/1000 = $5
  const baseToGrams = TO_GRAMS[baseUnit] || 1;
  const sellToGrams = TO_GRAMS[sellUnit.value] || 1;

  // Price per gram = base price / grams in base unit
  // Price per sell unit = price per gram * grams in sell unit
  return basePrice.div(baseToGrams).times(sellToGrams);
});

// Calculated value (redondeado a múltiplos de $50)
const calculatedValue = computed(() => {
  if (!props.product || !inputValue.value || inputValue.value === '.') return new Decimal(0);
  const value = new Decimal(inputValue.value || 0);

  if (inputMode.value === 'weight') {
    return roundHybrid50(value.times(pricePerSellUnit.value));
  } else {
    return roundHybrid50(value);
  }
});

// Calculated weight in sell unit
const calculatedWeight = computed(() => {
  if (!props.product || !inputValue.value || inputValue.value === '.') return new Decimal(0);
  const value = new Decimal(inputValue.value || 0);

  if (inputMode.value === 'value') {
    // peso = valor_redondeado / precio_por_unidad_de_venta
    if (pricePerSellUnit.value.isZero() || calculatedValue.value.lte(0)) return new Decimal(0);
    return calculatedValue.value.div(pricePerSellUnit.value);
  } else {
    return value;
  }
});

// Quantity in product's base unit (for stock update)
const quantityInBaseUnit = computed(() => {
  if (!props.product) return new Decimal(0);
  const raw = convertUnits(calculatedWeight.value, sellUnit.value, props.product.measurementUnit);
  if (props.product.measurementUnit === 'g') {
    return raw.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  }
  return raw;
});

const isValid = computed(() => {
  if (!inputValue.value || inputValue.value === '.') return false;
  return calculatedValue.value.gte(50) && quantityInBaseUnit.value.gt(0);
});

const formattedPrice = computed(() => {
  return formatCurrency(pricePerSellUnit.value);
});

const sellUnitLabel = computed(() => {
  return UNIT_LABELS[sellUnit.value] || sellUnit.value;
});

const formattedResult = computed(() => {
  if (inputMode.value === 'value') {
    const formattedWeight =
      sellUnit.value === 'g'
        ? calculatedWeight.value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toString()
        : calculatedWeight.value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
    return `= ${formattedWeight} ${sellUnit.value}`;
  } else {
    return `= ${formatCurrency(calculatedValue.value)}`;
  }
});

// Methods
const formatCurrency = (val: Decimal) => {
  return `$ ${val
    .toDecimalPlaces(0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
};

const close = () => {
  emit('update:modelValue', false);
  inputValue.value = '';
};

const confirm = () => {
  if (!props.product || !isValid.value) return;

  emit('confirm', {
    product: props.product,
    quantity: quantityInBaseUnit.value, // Always in product's base unit
    subtotal: calculatedValue.value,
  });

  close();
};

const handleNumpad = (value: string) => {
  if (value === 'backspace') {
    inputValue.value = inputValue.value.slice(0, -1);
  } else if (value === '.') {
    // Block decimals in 'value' mode (COP is integer) and for integer grams unit (SPEC-011)
    if (inputMode.value === 'value' || sellUnit.value === 'g') return;
    // Prevent double dot in 'weight' mode
    if (inputValue.value.includes('.')) return;
    inputValue.value += value;
  } else {
    inputValue.value += value;
  }
};

const clear = () => {
  inputValue.value = '';
};
</script>

<template>
  <BaseModal
    :model-value="modelValue"
    @update:model-value="close"
    content-class="flex flex-col overflow-y-auto bg-[#fdf9e9] dark:bg-[#12161a]"
    max-height="100dvh"
    :show-drag-handle="false"
  >
    <template #header>
      <div class="bg-[#0f766e] text-white px-5 pt-2.5 pb-4 w-full">
        <div class="flex justify-center mb-2">
          <div class="w-10 h-1 rounded-full bg-white/35 cursor-pointer" @click="close"></div>
        </div>
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <h2 class="text-lg font-bold leading-tight truncate">{{ product?.name }}</h2>
            <p class="text-sm text-[#a3faef] font-mono tabular-nums mt-0.5">{{ formattedPrice }} / {{ sellUnitLabel }}</p>
          </div>
          <div class="size-11 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
            <Scale :size="24" class="text-white" />
          </div>
        </div>
      </div>
    </template>

    <div class="px-4 py-3 space-y-3 bg-[#fdf9e9] dark:bg-[#12161a]">
      <!-- Mode Toggle -->
      <div class="bg-[#f2eede] dark:bg-[#29303a] p-1 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] grid grid-cols-2 gap-1">
        <button
          type="button"
          class="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer"
          :class="
            inputMode === 'weight'
              ? 'bg-white dark:bg-[#1e232a] text-[#0f766e] dark:text-[#14b8a6] shadow-sm'
              : 'text-[#6e7977] dark:text-[#94a3b8]'
          "
          @click="
            inputMode = 'weight';
            clear();
          "
        >
          <Scale :size="14" />
          Por Peso
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer"
          :class="
            inputMode === 'value'
              ? 'bg-white dark:bg-[#1e232a] text-[#0f766e] dark:text-[#14b8a6] shadow-sm'
              : 'text-[#6e7977] dark:text-[#94a3b8]'
          "
          @click="
            inputMode = 'value';
            if (product) sellUnit = product.measurementUnit;
            clear();
          "
        >
          <Banknote :size="14" />
          Por Valor
        </button>
      </div>

      <!-- Sell Unit Selector (solo visible en modo Por Peso) -->
      <div
        v-if="inputMode === 'weight'"
        class="flex items-center justify-between gap-2"
      >
        <span class="text-xs font-bold text-[#6e7977] dark:text-[#94a3b8] shrink-0">
          Vender en:
        </span>
        <div class="flex gap-1.5 flex-1 justify-end">
          <button
            v-for="unit in (['kg', 'lb', 'g'] as const)"
            :key="unit"
            type="button"
            class="px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer"
            :class="sellUnit === unit
              ? 'bg-[#0f766e] border-[#0f766e] text-white shadow-sm'
              : 'bg-[#f2eede] dark:bg-[#29303a] border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#e2e8f0] hover:border-[#0f766e]/50'"
            @click="sellUnit = unit; clear();"
          >
            {{ unit === 'lb' ? 'Libras' : unit === 'g' ? 'Gramos' : 'kg' }}
          </button>
        </div>
      </div>

      <!-- Input Display -->
      <div class="px-4 py-3 text-center bg-white dark:bg-[#1e232a] rounded-2xl border border-[#e6e3d3] dark:border-[#333c48]">
        <div class="text-[11px] font-bold text-[#6e7977] dark:text-[#94a3b8] uppercase tracking-wider mb-1">
          {{ inputMode === 'value' ? 'Valor a cobrar' : `Cantidad (${sellUnit})` }}
        </div>
        <div
          class="text-3xl font-black font-mono text-[#1c1c13] dark:text-[#e2e8f0] min-h-[38px] tabular-nums"
        >
          {{ inputMode === 'value' ? '$ ' : '' }}{{ inputValue || '0'
          }}{{ inputMode === 'weight' ? ` ${sellUnit}` : '' }}
        </div>
        <div v-if="inputValue" class="text-sm font-mono tabular-nums text-[#0f766e] dark:text-[#14b8a6] font-bold mt-0.5">
          {{ formattedResult }}
        </div>
      </div>

      <!-- Numpad 3x4 + Borrar -->
      <div class="space-y-2">
        <div class="grid grid-cols-3 gap-2">
          <BaseButton
            v-for="num in ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '00']"
            :key="num"
            @click="handleNumpad(num)"
            :disabled="num === '.' && (inputMode === 'value' || sellUnit === 'g')"
            variant="secondary"
            class="h-12 text-xl font-bold font-mono !bg-white dark:!bg-[#1e232a] !border-[#e6e3d3] dark:!border-[#333c48] !text-[#1c1c13] dark:!text-[#e2e8f0] rounded-xl shadow-sm active:!bg-[#f2eede] dark:active:!bg-[#29303a]"
            :class="{ 'opacity-30 cursor-not-allowed': num === '.' && (inputMode === 'value' || sellUnit === 'g') }"
          >
            {{ num }}
          </BaseButton>
        </div>
        <button
          type="button"
          @click="handleNumpad('backspace')"
          class="w-full h-11 rounded-xl bg-[#FFF1F2] dark:bg-rose-950/40 border border-[#FECDD3] dark:border-rose-800 text-[#F97066] dark:text-rose-400 font-bold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
        >
          <Delete :size="18" />
          <span>Borrar</span>
        </button>
      </div>
    </div>

    <template #footer>
      <div class="grid grid-cols-2 gap-2.5 px-4 py-3 bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#333c48] pb-safe">
        <BaseButton
          @click="close"
          variant="secondary"
          class="h-12 rounded-xl !bg-[#f2eede] dark:!bg-[#29303a] !border-[#e6e3d3] dark:!border-[#333c48] !text-[#1c1c13] dark:!text-[#e2e8f0] font-bold"
        >
          Cancelar
        </BaseButton>
        <BaseButton
          @click="confirm"
          :disabled="!isValid"
          variant="primary"
          class="h-12 rounded-xl !bg-[#0f766e] hover:!bg-[#0d655e] !border-[#0f766e] !text-white font-bold font-mono tabular-nums"
          :icon="ShoppingCart"
        >
          Agregar {{ formatCurrency(calculatedValue) }}
        </BaseButton>
      </div>
    </template>
  </BaseModal>
</template>


