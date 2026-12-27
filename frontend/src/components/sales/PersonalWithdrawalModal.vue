<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import Decimal from 'decimal.js';
import UIBaseModal from '@/components/ui/BaseModal.vue';
import BaseDropdown, { type DropdownOption } from '@/components/ui/BaseDropdown.vue';
import { useAuthStore } from '../../stores/auth';
import { useEmployeesStore } from '../../stores/employees';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import type { PaymentTransaction } from '../../types';
import { WifiOff, AlertTriangle } from 'lucide-vue-next';

interface Props {
  modelValue: boolean;
  total: Decimal;
  itemCount?: number;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  'complete': [payments: PaymentTransaction[], totalPaid: Decimal, clientId?: string, beneficiaryEmployeeId?: string];
}>();

const authStore = useAuthStore();
const employeesStore = useEmployeesStore();
const { formatCurrency } = useCurrencyFormat();

const selectedBeneficiaryEmployeeId = ref<string>('');
const withdrawalError = ref<string | null>(null);
const employeesLoadError = ref<string | null>(null);
const isOnline = ref<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

const beneficiaryOptions = computed<DropdownOption[]>(() => [
  { value: '', label: authStore.currentUser?.name || 'Administrador' },
  ...employeesStore.activeOperationalEmployees.map((emp) => ({
    value: emp.id,
    label: `${emp.name} (@${emp.username})`,
  })),
]);

const syncOnlineStatus = () => {
  isOnline.value = typeof navigator !== 'undefined' ? navigator.onLine : true;
};

onMounted(() => {
  syncOnlineStatus();
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
});

onUnmounted(() => {
  window.removeEventListener('online', syncOnlineStatus);
  window.removeEventListener('offline', syncOnlineStatus);
});

watch(
  () => props.modelValue,
  async (open) => {
    if (!open) return;
    syncOnlineStatus();
    selectedBeneficiaryEmployeeId.value = '';
    withdrawalError.value = null;
    employeesLoadError.value = null;

    const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
    if (
      authStore.isAdmin &&
      storeId &&
      employeesStore.employees.length === 0 &&
      typeof employeesStore.initialize === 'function'
    ) {
      try {
        await employeesStore.initialize(storeId);
      } catch (err: any) {
        employeesLoadError.value = err?.message || 'No se pudo cargar la lista de colaboradores.';
      }
    }
  },
  { immediate: true }
);

const close = () => {
  emit('update:modelValue', false);
};

const confirmWithdrawal = () => {
  syncOnlineStatus();
  withdrawalError.value = null;

  if (!isOnline.value) {
    withdrawalError.value = 'Los retiros personales requieren conexión en línea para acreditar el costo FIFO en servidor.';
    return;
  }

  const beneficiaryId =
    authStore.isAdmin && selectedBeneficiaryEmployeeId.value
      ? selectedBeneficiaryEmployeeId.value
      : undefined;

  // CHK-403: Consumo personal nunca envía client_id y siempre liquida $0 en caja
  emit(
    'complete',
    [{ method: 'consumo_personal', amount: new Decimal(0) }],
    new Decimal(0),
    undefined,
    beneficiaryId
  );
};
</script>

<template>
  <UIBaseModal
    :modelValue="modelValue"
    title="Retiro Personal"
    @update:modelValue="close"
  >
    <div class="p-4 space-y-4 bg-[#fdf9e9] dark:bg-[#12161a]">
      <!-- Read Model Header ($0 en Caja + referencia comercial) -->
      <div
        data-testid="personal-withdrawal-panel"
        class="rounded-2xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] p-4 text-center space-y-1 shadow-sm"
      >
        <p class="text-[11px] font-bold uppercase tracking-wider text-[#6e7977] dark:text-[#94a3b8]">
          Cobro en Caja
        </p>
        <p class="text-3xl font-black font-mono tabular-nums text-[#1c1c13] dark:text-[#e2e8f0]">
          $0
        </p>
        <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] font-mono tabular-nums">
          <span v-if="typeof itemCount === 'number'">{{ itemCount }} {{ itemCount === 1 ? 'ítem' : 'ítems' }} · </span>Valor ref. ${{ formatCurrency(total) }}
        </p>
      </div>

      <!-- Offline Blocking Alert (N1 Inline) -->
      <div
        v-if="!isOnline"
        role="alert"
        data-testid="personal-withdrawal-offline-alert"
        class="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-start gap-2.5 text-rose-700 dark:text-rose-300 text-xs font-medium"
      >
        <WifiOff :size="16" class="shrink-0 mt-0.5" />
        <span>Sin conexión. Conéctate para registrar este retiro.</span>
      </div>

      <!-- Error al cargar empleados (Regla 3) -->
      <div
        v-if="employeesLoadError"
        role="alert"
        class="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center gap-2 text-amber-800 dark:text-amber-300 text-xs"
      >
        <AlertTriangle :size="15" class="shrink-0" />
        <span>{{ employeesLoadError }}</span>
      </div>

      <!-- Selector de beneficiario (Solo Admin) vs Asignación fija (Empleado) -->
      <div v-if="authStore.isAdmin" class="space-y-1.5">
        <label class="block text-xs font-bold uppercase tracking-wide text-[#6e7977] dark:text-[#94a3b8]">
          Para quién
        </label>
        <div data-testid="beneficiary-employee-select">
          <BaseDropdown
            v-model="selectedBeneficiaryEmployeeId"
            :options="beneficiaryOptions"
            class="w-full [&>button]:w-full [&>button]:justify-between [&>button]:h-11 [&>button]:rounded-xl [&>button]:text-sm"
          />
        </div>
      </div>

      <div
        v-else
        class="p-3 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-xs text-[#6e7977] dark:text-[#94a3b8]"
      >
        Para: <strong class="text-[#1c1c13] dark:text-[#e2e8f0]">{{ authStore.currentUser?.name || 'Colaborador actual' }}</strong>
      </div>

      <!-- Error Inline de confirmación (N1) -->
      <div
        v-if="withdrawalError"
        role="alert"
        data-testid="personal-withdrawal-error"
        class="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-start gap-2 text-rose-700 dark:text-rose-300 text-xs font-semibold"
      >
        <AlertTriangle :size="15" class="shrink-0 mt-0.5" />
        <span>{{ withdrawalError }}</span>
      </div>

      <!-- Acciones -->
      <div class="grid grid-cols-2 gap-2.5 pt-1">
        <button
          type="button"
          @click="close"
          class="h-12 px-4 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-sm font-bold text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors cursor-pointer"
        >
          Cancelar
        </button>
        <button
          type="button"
          data-testid="personal-withdrawal-confirm-btn"
          :disabled="!isOnline"
          @click="confirmWithdrawal"
          class="h-12 rounded-xl bg-[#0f766e] hover:bg-[#0d655e] active:scale-[0.99] disabled:bg-[#f2eede] disabled:text-[#6e7977] disabled:dark:bg-[#29303a] disabled:dark:text-[#94a3b8] text-white font-bold text-sm shadow-sm transition-all cursor-pointer disabled:cursor-not-allowed flex items-center justify-center"
        >
          Confirmar Retiro
        </button>
      </div>
    </div>
  </UIBaseModal>
</template>
