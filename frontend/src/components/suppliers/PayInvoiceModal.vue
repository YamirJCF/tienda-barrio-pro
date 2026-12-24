<template>
  <BaseModal
    :modelValue="show"
    variant="sheet"
    @update:modelValue="(val) => { if (!val) close(); }"
    title="Abonar Factura"
    :showCloseButton="true"
    maxHeight="90vh"
  >
    <div class="p-5 flex flex-col gap-4">
      <!-- Read Model Factura (Autoridad SQL — Stitch 42d437f4) -->
      <div class="pb-3 border-b border-[#e6e3d3] dark:border-[#333c48] flex flex-col gap-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
            {{ invoice?.supplier?.name || 'Proveedor' }}
          </span>
        </div>
        <div class="flex items-end justify-between gap-2">
          <div class="flex items-baseline gap-2">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-[#57534e] dark:text-[#94a3b8]">
              Pendiente
            </span>
            <span class="font-mono tabular-nums text-[22px] leading-7 font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
              {{ formatCurrency(pendingBalance) }}
            </span>
          </div>
          <button
            type="button"
            :disabled="isSubmitting"
            @click="payFullAmount"
            class="px-3 min-h-[44px] rounded-lg bg-[#0f766e]/10 dark:bg-[#14b8a6]/15 border border-[#0f766e]/30 dark:border-[#14b8a6]/40 text-[#0f766e] dark:text-[#14b8a6] text-xs font-bold hover:bg-[#0f766e]/20 active:scale-95 transition-all inline-flex items-center cursor-pointer disabled:opacity-60"
          >
            Pagar todo
          </button>
        </div>
      </div>

      <!-- Banner N3 Error de Sincronización de Caja (Fail-closed, Regla 3) -->
      <div
        v-if="cashSyncError"
        role="alert"
        data-testid="pay-modal-cash-sync-error"
        class="p-3 bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800/60 rounded-xl space-y-2"
      >
        <div class="flex items-start gap-2.5">
          <AlertTriangle :size="16" class="text-[#ba1a1a] dark:text-red-400 shrink-0 mt-0.5" />
          <p class="text-xs text-[#93000a] dark:text-red-300 font-medium">
            No se pudo verificar la caja ({{ cashSyncError }}). Reintenta o elige <strong>Fuera de caja</strong>.
          </p>
        </div>
        <BaseButton
          type="button"
          size="sm"
          variant="danger"
          data-testid="pay-modal-cash-sync-retry-btn"
          :disabled="isSyncingCash"
          :loading="isSyncingCash"
          @click="syncCashState"
        >
          Reintentar
        </BaseButton>
      </div>

      <!-- Banner N3 Turno Cerrado / Expirado +24h -->
      <div
        v-else-if="!isSyncingCash && (!cashRegisterStore.isOpen || cashRegisterStore.isStaleSession) && paymentMethod !== 'externo'"
        data-testid="pay-modal-cash-closed-banner"
        class="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl flex items-start gap-2.5"
      >
        <Info :size="16" class="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <p class="text-xs text-amber-800 dark:text-amber-300 font-medium">
          {{ cashRegisterStore.isStaleSession ? 'Turno vencido (+24h).' : 'Caja cerrada.' }} Elige <strong>Fuera de caja</strong> para abonar.
        </p>
      </div>

      <!-- Monto a abonar -->
      <div>
        <label class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1] mb-1.5" for="input-monto-abono">
          Monto
        </label>
        <div class="h-[54px] bg-white dark:bg-[#1e232a] border-2 border-[#0f766e] dark:border-[#14b8a6] rounded-xl px-4 flex items-center gap-2 focus-within:ring-2 focus-within:ring-[#0f766e]/20">
          <span class="font-mono text-lg font-bold text-[#0f766e] dark:text-[#14b8a6] select-none">$</span>
          <input
            id="input-monto-abono"
            v-model.number="amountToPay"
            type="number"
            inputmode="numeric"
            placeholder="0"
            :max="pendingBalance"
            min="0"
            step="1"
            :disabled="isSubmitting"
            class="w-full bg-transparent border-0 p-0 focus:ring-0 focus:outline-none font-mono tabular-nums text-xl font-bold text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8]"
          />
        </div>
      </div>

      <!-- Validación N1: supera saldo pendiente -->
      <div v-if="amountExceedsPending" class="text-xs text-[#ba1a1a] dark:text-red-400 font-semibold">
        El abono no puede superar la deuda pendiente.
      </div>

      <!-- Validación N1 estricta: Saldo insuficiente del canal -->
      <div
        v-if="isInternalPayment && amountExceedsChannel && !amountExceedsPending"
        data-testid="insufficient-channel-balance-alert"
        class="bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800/60 p-3 rounded-xl flex items-start gap-2.5"
      >
        <Ban :size="16" class="text-[#ba1a1a] dark:text-red-400 shrink-0 mt-0.5" />
        <p class="text-xs text-[#93000a] dark:text-red-300 font-medium">
          Saldo insuficiente en {{ selectedChannelLabel }} (<span class="font-mono tabular-nums">Disponible: {{ formatCurrency(selectedChannelBalance) }}</span>). No se permiten sobregiros.
        </p>
      </div>

      <!-- Error del servidor (N1/N3 persistente en modal) -->
      <div
        v-if="errorMessage"
        role="alert"
        class="text-xs font-medium text-[#93000a] dark:text-red-300 bg-[#ffdad6]/60 dark:bg-red-950/30 p-3 rounded-xl border border-[#ba1a1a]/30 dark:border-red-800/60"
      >
        {{ errorMessage }}
      </div>

      <!-- Selector Método de Pago (4 canales unificados a #0f766e) -->
      <div>
        <span class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1] mb-1.5">
          Método de Pago
        </span>
        <div class="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Método de pago">
          <button
            type="button"
            role="radio"
            :aria-checked="paymentMethod === 'efectivo'"
            data-testid="pay-method-efectivo"
            @click="paymentMethod = 'efectivo'"
            :class="paymentMethod === 'efectivo'
              ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
              : 'bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#f8f4e4] dark:hover:bg-[#29303a]'"
            class="min-h-[68px] p-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer"
          >
            <Banknote :size="20" :stroke-width="1.75" />
            <span class="text-[11px] font-semibold text-center leading-tight">Efectivo</span>
          </button>

          <button
            type="button"
            role="radio"
            :aria-checked="paymentMethod === 'nequi'"
            data-testid="pay-method-nequi"
            @click="paymentMethod = 'nequi'"
            :class="paymentMethod === 'nequi'
              ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
              : 'bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#f8f4e4] dark:hover:bg-[#29303a]'"
            class="min-h-[68px] p-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer"
          >
            <Smartphone :size="20" :stroke-width="1.75" />
            <span class="text-[11px] font-semibold text-center leading-tight">Nequi</span>
          </button>

          <button
            type="button"
            role="radio"
            :aria-checked="paymentMethod === 'llave_bre'"
            data-testid="pay-method-llave_bre"
            @click="paymentMethod = 'llave_bre'"
            :class="paymentMethod === 'llave_bre'
              ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
              : 'bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#f8f4e4] dark:hover:bg-[#29303a]'"
            class="min-h-[68px] p-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer"
          >
            <QrCode :size="20" :stroke-width="1.75" />
            <span class="text-[11px] font-semibold text-center leading-tight">Llave Bre-B</span>
          </button>

          <button
            type="button"
            role="radio"
            :aria-checked="paymentMethod === 'externo'"
            data-testid="pay-method-externo"
            @click="paymentMethod = 'externo'"
            :class="paymentMethod === 'externo'
              ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
              : 'bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#f8f4e4] dark:hover:bg-[#29303a]'"
            class="min-h-[68px] p-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer"
          >
            <Wallet :size="20" :stroke-width="1.75" />
            <span class="text-[11px] font-semibold leading-tight text-center">Fuera de caja</span>
          </button>
        </div>
      </div>

      <!-- Saldo disponible + Bloque colapsable "+ Agregar nota" -->
      <div>
        <p v-if="isInternalPayment" class="text-xs text-[#57534e] dark:text-[#94a3b8]" aria-live="polite">
          Disponible en {{ selectedChannelLabel }}:
          <span class="font-mono tabular-nums font-bold text-[#0f766e] dark:text-[#14b8a6]">
            {{ formatCurrency(selectedChannelBalance) }}
          </span>
        </p>

        <button
          v-if="!isNoteExpanded && !isInternalPayment"
          type="button"
          data-testid="toggle-add-note-btn"
          @click="isNoteExpanded = true"
          class="mt-1 text-left text-sm font-semibold text-[#0f766e] dark:text-[#14b8a6] hover:underline min-h-[44px] inline-flex items-center cursor-pointer"
        >
          + Agregar nota
        </button>

        <div v-if="isNoteExpanded || isInternalPayment" class="mt-2">
          <div class="flex items-center justify-between mb-1.5">
            <label class="text-xs font-semibold text-[#1c1c13] dark:text-[#f5f1e1]" for="input-nota-abono">
              {{ isInternalPayment ? 'Concepto (obligatorio)' : 'Nota (opcional)' }}
            </label>
            <button
              v-if="!isInternalPayment"
              type="button"
              @click="removeNote"
              class="text-xs font-semibold text-[#57534e] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#f5f1e1] cursor-pointer"
            >
              × Quitar nota
            </button>
          </div>
          <textarea
            id="input-nota-abono"
            v-model="description"
            data-testid="pay-invoice-description-input"
            rows="2"
            :disabled="isSubmitting"
            :placeholder="isInternalPayment ? 'Ej. Abono parcial factura semanal...' : 'Ej. Pagado con cuenta personal...'"
            class="w-full bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-3.5 py-2.5 text-sm text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:border-[#0f766e] focus:ring-2 focus:ring-[#0f766e]/20 focus:outline-none resize-none transition-all disabled:opacity-60"
          />
        </div>
      </div>
    </div>

    <template #footer>
      <div class="p-4 border-t border-[#e6e3d3] dark:border-[#333c48] grid grid-cols-2 gap-3 bg-[#fdf9e9] dark:bg-[#12161a]">
        <button
          type="button"
          :disabled="isSubmitting"
          @click="close"
          class="h-12 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] text-sm font-semibold rounded-xl flex items-center justify-center hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer disabled:opacity-60"
        >
          Cancelar
        </button>
        <button
          type="button"
          :disabled="!canSubmit || isSubmitting"
          @click="submitPayment"
          class="h-12 bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-bold rounded-xl flex items-center justify-center active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {{ isSubmitting ? 'Procesando...' : 'Confirmar Abono' }}
        </button>
      </div>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useCashRegisterStore } from '@/stores/cashRegister';
import { usePayablesStore, type SupplierInvoice } from '@/stores/payables';
import { useCurrencyFormat } from '@/composables/useCurrencyFormat';
import { useNotifications } from '@/composables/useNotifications';
import BaseModal from '@/components/ui/BaseModal.vue';
import BaseButton from '@/components/ui/BaseButton.vue';
import { Banknote, Smartphone, QrCode, Wallet, Info, Ban, AlertTriangle } from 'lucide-vue-next';

const props = defineProps<{
  show: boolean;
  invoice: SupplierInvoice | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'success'): void;
}>();

const { formatCurrency } = useCurrencyFormat();
const { showSuccess } = useNotifications();
const authStore = useAuthStore();
const cashRegisterStore = useCashRegisterStore();
const payablesStore = usePayablesStore();

const amountToPay = ref<number | ''>('');
const paymentMethod = ref(cashRegisterStore.isOpen && !cashRegisterStore.isStaleSession ? 'efectivo' : 'externo');
const description = ref('');
const isNoteExpanded = ref(false);
const isSubmitting = ref(false);
const errorMessage = ref<string | null>(null);
const isSyncingCash = ref(false);
const cashSyncError = ref<string | null>(null);

const removeNote = () => {
  description.value = '';
  isNoteExpanded.value = false;
};

const syncCashState = async () => {
  cashSyncError.value = null;
  const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
  if (storeId && typeof (cashRegisterStore as any).syncFromBackend === 'function') {
    isSyncingCash.value = true;
    try {
      await (cashRegisterStore as any).syncFromBackend(storeId, { throwOnError: true });
      paymentMethod.value = cashRegisterStore.isOpen && !cashRegisterStore.isStaleSession ? 'efectivo' : 'externo';
    } catch (e: any) {
      cashSyncError.value = e?.message || 'Error consultando turno de caja';
      paymentMethod.value = 'externo';
    } finally {
      isSyncingCash.value = false;
    }
    return;
  }
  paymentMethod.value = cashRegisterStore.isOpen && !cashRegisterStore.isStaleSession ? 'efectivo' : 'externo';
};

watch(
  () => props.show,
  async (isOpen) => {
    if (!isOpen) return;
    errorMessage.value = null;
    isNoteExpanded.value = false;
    await syncCashState();
  },
  { immediate: true }
);

const isInternalPayment = computed(() => paymentMethod.value !== 'externo');

const selectedChannelLabel = computed(() => {
  switch (paymentMethod.value) {
    case 'efectivo':
      return 'Efectivo';
    case 'nequi':
      return 'Nequi';
    case 'llave_bre':
      return 'Llave Bre-B';
    default:
      return 'Externo';
  }
});

const selectedChannelBalance = computed(() => {
  if (paymentMethod.value === 'externo') return Number.POSITIVE_INFINITY;
  const byMethod = (cashRegisterStore as any).balancesByMethod as Record<string, any> | undefined;
  if (byMethod && Object.keys(byMethod).length > 0) {
    const val = byMethod[paymentMethod.value];
    return val ? Number(val) : 0;
  }
  if (paymentMethod.value === 'efectivo') {
    return Number(cashRegisterStore.currentBalance ?? 0);
  }
  return 0;
});

const pendingBalance = computed(() => {
  if (!props.invoice) return 0;
  return Number(props.invoice.pending_balance ?? 0);
});

const amountExceedsPending = computed(() => {
  return Number(amountToPay.value) > pendingBalance.value;
});

const amountExceedsChannel = computed(() => {
  if (!isInternalPayment.value) return false;
  return Number(amountToPay.value) > selectedChannelBalance.value;
});

const canSubmit = computed(() => {
  if (!authStore.isAdmin) return false;
  const amount = Number(amountToPay.value);
  if (amount <= 0 || amountExceedsPending.value) return false;
  if (!isInternalPayment.value) return true;
  if (isSyncingCash.value || Boolean(cashSyncError.value)) return false;
  if (!cashRegisterStore.isOpen || cashRegisterStore.isStaleSession) return false;
  if (!description.value.trim()) return false;
  if (amountExceedsChannel.value) return false;
  return true;
});

const payFullAmount = () => {
  amountToPay.value = pendingBalance.value;
};

const resetForm = () => {
  amountToPay.value = '';
  description.value = '';
  isNoteExpanded.value = false;
  paymentMethod.value = cashRegisterStore.isOpen && !cashRegisterStore.isStaleSession ? 'efectivo' : 'externo';
  errorMessage.value = null;
  cashSyncError.value = null;
  isSyncingCash.value = false;
};

const close = () => {
  if (isSubmitting.value) return;
  resetForm();
  emit('close');
};

const submitPayment = async () => {
  if (!props.invoice || !canSubmit.value) return;

  isSubmitting.value = true;
  errorMessage.value = null;

  const cleanDescription = description.value.trim() || undefined;
  const { success, error } = await payablesStore.payInvoice(
    props.invoice.id,
    Number(amountToPay.value),
    paymentMethod.value,
    cleanDescription
  );

  isSubmitting.value = false;
  if (success) {
    showSuccess('Abono registrado correctamente');
    resetForm();
    emit('success');
    emit('close');
  } else {
    errorMessage.value = error || 'Error al registrar abono';
  }
};
</script>
