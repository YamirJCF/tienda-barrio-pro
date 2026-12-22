<script setup lang="ts">
import BaseButton from '../ui/BaseButton.vue';
import { Delete, Plus } from 'lucide-vue-next';

defineProps<{
  isQuantityMode: boolean;
}>();

const emit = defineEmits<{
  (e: 'click', value: string): void;
  (e: 'backspace'): void;
  (e: 'quantity'): void;
  (e: 'add'): void;
}>();
</script>

<template>
  <div class="grid grid-cols-4 gap-1.5 h-auto select-none">
    <!-- Fila 1 (cols 1-3) -->
    <BaseButton
      v-for="num in ['7', '8', '9']"
      :key="num"
      @click="emit('click', num)"
      variant="secondary"
      class="h-12 text-xl font-semibold !bg-white dark:!bg-[#1e232a] !border-[#e6e3d3] dark:!border-[#333c48] !text-[#1c1c13] dark:!text-[#e2e8f0] rounded-xl shadow-sm active:!bg-[#f2eede] dark:active:!bg-[#29303a] hover:scale-100"
    >
      {{ num }}
    </BaseButton>

    <!-- Cant. × (col 4, filas 1-2) -->
    <button
      type="button"
      data-testid="pos-numpad-qty"
      class="col-start-4 row-start-1 row-span-2 h-full min-h-[102px] border rounded-xl flex items-center justify-center active:scale-95 touch-manipulation transition-all cursor-pointer"
      :class="
        isQuantityMode
          ? 'bg-[#0f766e] border-[#115e59] text-white shadow-md'
          : 'bg-[#D1FAE5] dark:bg-emerald-950/60 border-[#A7F3D0] dark:border-emerald-800 text-[#065F46] dark:text-emerald-300 hover:brightness-95'
      "
      @click="emit('quantity')"
    >
      <span class="text-[11px] font-bold uppercase block w-full text-center leading-tight tracking-wide">
        Cant.<br /><span class="text-xl font-black">×</span>
      </span>
    </button>

    <!-- Fila 2 (cols 1-3) -->
    <BaseButton
      v-for="num in ['4', '5', '6']"
      :key="num"
      @click="emit('click', num)"
      variant="secondary"
      class="h-12 text-xl font-semibold !bg-white dark:!bg-[#1e232a] !border-[#e6e3d3] dark:!border-[#333c48] !text-[#1c1c13] dark:!text-[#e2e8f0] rounded-xl shadow-sm active:!bg-[#f2eede] dark:active:!bg-[#29303a] hover:scale-100"
    >
      {{ num }}
    </BaseButton>

    <!-- Fila 3 (cols 1-3) -->
    <BaseButton
      v-for="num in ['1', '2', '3']"
      :key="num"
      @click="emit('click', num)"
      variant="secondary"
      class="h-12 text-xl font-semibold !bg-white dark:!bg-[#1e232a] !border-[#e6e3d3] dark:!border-[#333c48] !text-[#1c1c13] dark:!text-[#e2e8f0] rounded-xl shadow-sm active:!bg-[#f2eede] dark:active:!bg-[#29303a] hover:scale-100"
    >
      {{ num }}
    </BaseButton>

    <!-- + Agregar (col 4, filas 3-4) -->
    <button
      type="button"
      data-testid="pos-numpad-add"
      class="col-start-4 row-start-3 row-span-2 h-full min-h-[102px] bg-[#F97316] hover:bg-[#ea580c] text-white rounded-xl shadow-[0_4px_0_#C2410C] active:scale-95 active:shadow-inner transition-all flex flex-col items-center justify-center gap-1 touch-manipulation cursor-pointer"
      @click="emit('add')"
    >
      <Plus :size="26" :stroke-width="3" />
      <span class="text-[10px] font-bold uppercase tracking-wider">Agregar</span>
    </button>

    <!-- Fila 4: 0 ancho doble (cols 1-2) + Borrar (col 3) -->
    <BaseButton
      @click="emit('click', '0')"
      variant="secondary"
      class="col-span-2 h-12 text-xl font-semibold !bg-white dark:!bg-[#1e232a] !border-[#e6e3d3] dark:!border-[#333c48] !text-[#1c1c13] dark:!text-[#e2e8f0] rounded-xl shadow-sm active:!bg-[#f2eede] dark:active:!bg-[#29303a] hover:scale-100"
    >
      0
    </BaseButton>

    <button
      type="button"
      aria-label="Borrar"
      data-testid="pos-numpad-backspace"
      class="col-span-1 h-12 bg-[#FFF1F2] dark:bg-rose-950/40 border border-[#FECDD3] dark:border-rose-800 rounded-xl flex items-center justify-center text-[#F97066] dark:text-rose-400 active:brightness-95 touch-manipulation transition-transform active:scale-95 cursor-pointer"
      @click="emit('backspace')"
    >
      <Delete :size="22" />
    </button>
  </div>
</template>
