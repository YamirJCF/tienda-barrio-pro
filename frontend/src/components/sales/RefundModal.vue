<template>
  <BaseModal
    v-model="isOpen"
    :title="selectedItem ? 'Confirmar Reembolso' : 'Reembolsos'"
    max-height="90vh"
    :show-close-button="true"
  >
    <div class="p-4 space-y-4 bg-[#fdf9e9] dark:bg-[#12161a]">
      <!-- Bloqueos N1 por conectividad / turno cerrado -->
      <div
        v-if="!isOnline"
        role="alert"
        data-testid="refund-offline-alert"
        class="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center gap-2 text-rose-700 dark:text-rose-300 text-xs font-semibold"
      >
        <WifiOff :size="16" class="shrink-0" />
        <span>Sin conexión. Conéctate para procesar reembolsos.</span>
      </div>

      <div
        v-else-if="!isCashUsable"
        role="alert"
        data-testid="refund-cash-closed-alert"
        class="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center gap-2 text-amber-800 dark:text-amber-300 text-xs font-semibold"
      >
        <AlertTriangle :size="16" class="shrink-0" />
        <span>
          {{ isCashStale
            ? 'El turno de caja superó las 24 horas y debe cerrarse primero.'
            : 'Abre la caja antes de procesar reembolsos.' }}
        </span>
      </div>

      <!-- PASO 1: BÚSQUEDA + LISTA EN ACORDEÓN -->
      <template v-if="!selectedItem">
        <div class="flex gap-2">
          <div class="relative flex-1">
            <Search class="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6e7977] dark:text-[#94a3b8] pointer-events-none" :size="18" />
            <input
              v-model="searchQuery"
              type="text"
              aria-label="Buscar ticket, producto o código"
              placeholder="Ticket #, producto o código..."
              @keyup.enter="searchTickets"
              class="w-full h-11 pl-10 pr-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-sm text-[#1c1c13] dark:text-[#e2e8f0] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:ring-2 focus:ring-[#0f766e] dark:focus:ring-[#14b8a6] outline-none"
            />
          </div>
          <BaseButton
            variant="primary"
            class="!bg-[#0f766e] hover:!bg-[#0d655e] !border-[#0f766e] rounded-xl h-11 px-4 font-semibold"
            @click="searchTickets"
            :loading="isSearching"
            :disabled="!isOnline"
          >
            Buscar
          </BaseButton>
        </div>

        <div class="space-y-3 max-h-[58vh] overflow-y-auto no-scrollbar pr-0.5">
          <div v-if="isSearching" class="py-8 text-center text-xs text-[#6e7977] dark:text-[#94a3b8]">
            Consultando historial de ventas...
          </div>

          <!-- Regla 3: Error real N3 de búsqueda con Reintentar -->
          <div
            v-else-if="searchError"
            role="alert"
            data-testid="refund-search-error"
            class="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex flex-col items-center text-center gap-2 text-rose-700 dark:text-rose-300 text-xs"
          >
            <AlertTriangle :size="20" />
            <span class="font-semibold">{{ searchError }}</span>
            <button
              type="button"
              data-testid="refund-search-retry-btn"
              @click="searchTickets"
              class="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer transition-colors"
            >
              Reintentar
            </button>
          </div>

          <div v-else-if="candidates.length === 0" class="py-8 text-center text-xs text-[#6e7977] dark:text-[#94a3b8]">
            No se encontraron ventas activas para reembolsar.
          </div>

          <!-- Tarjetas Acordeón de Tickets (Stitch b9aa) -->
          <article
            v-for="sale in candidates"
            :key="sale.sale_id"
            class="bg-white dark:bg-[#1e232a] rounded-2xl overflow-hidden transition-all"
            :class="isTicketExpanded(sale.sale_id)
              ? 'border-2 border-[#0f766e]/35 dark:border-[#14b8a6]/40 shadow-sm'
              : 'border border-[#e6e3d3] dark:border-[#333c48]'"
          >
            <!-- Cabecera del Ticket (Sticky cuando está expandido en listas largas) -->
            <button
              type="button"
              :aria-expanded="isTicketExpanded(sale.sale_id)"
              @click="toggleTicket(sale.sale_id)"
              class="w-full px-4 py-3 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
              :class="isTicketExpanded(sale.sale_id)
                ? 'sticky top-0 z-10 bg-[#f2eede] dark:bg-[#29303a] border-b border-[#e6e3d3] dark:border-[#333c48]'
                : 'hover:bg-[#f8f4e4] dark:hover:bg-[#242a32]'"
            >
              <div class="flex items-center gap-2 flex-wrap min-w-0">
                <span class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0]">
                  Ticket #{{ sale.ticket_number }}
                </span>
                <span class="px-2.5 py-0.5 rounded-full bg-[#f2eede] dark:bg-[#29303a] text-[#1c1c13] dark:text-[#e2e8f0] text-[11px] font-semibold">
                  {{ translateOriginalChannel(sale.payment_method) }}
                </span>
                <span class="text-xs text-[#6e7977] dark:text-[#94a3b8]">
                  {{ sale.items.length }} {{ sale.items.length === 1 ? 'prod.' : 'prods.' }}
                </span>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span class="font-mono tabular-nums font-bold text-[15px] text-[#0f766e] dark:text-[#14b8a6]">
                  {{ formatWithSign(sale.total) }}
                </span>
                <ChevronUp
                  v-if="isTicketExpanded(sale.sale_id)"
                  :size="18"
                  class="text-[#0f766e] dark:text-[#14b8a6]"
                />
                <ChevronDown
                  v-else
                  :size="18"
                  class="text-[#6e7977] dark:text-[#94a3b8]"
                />
              </div>
            </button>

            <!-- Filas de Productos (Sin muro de botones rojos) -->
            <div
              v-if="isTicketExpanded(sale.sale_id)"
              class="divide-y divide-[#e6e3d3] dark:divide-[#333c48] bg-white dark:bg-[#1e232a]"
            >
              <div
                v-for="item in sale.items"
                :key="item.sale_item_id"
                class="px-4 py-3 flex items-center justify-between gap-3"
              >
                <div class="min-w-0">
                  <p
                    class="text-sm font-semibold truncate"
                    :class="item.remaining_quantity > 0
                      ? 'text-[#1c1c13] dark:text-[#e2e8f0]'
                      : 'text-[#6e7977] dark:text-[#94a3b8]'"
                  >
                    {{ item.product_name }}
                  </p>
                  <p class="text-[11px] text-[#6e7977] dark:text-[#94a3b8] font-mono tabular-nums mt-0.5 truncate">
                    Disp. {{ item.remaining_quantity }} de {{ item.quantity }} · Stock {{ item.current_stock }}
                  </p>
                </div>

                <button
                  v-if="item.remaining_quantity > 0"
                  type="button"
                  data-testid="refund-item-action-btn"
                  @click="selectItemForRefund(sale, item)"
                  class="shrink-0 px-2.5 py-1.5 rounded-lg text-sm font-semibold text-[#0f766e] dark:text-[#14b8a6] hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <span>Devolver</span>
                  <ChevronRight :size="16" />
                </button>
                <span
                  v-else
                  class="shrink-0 px-2.5 py-1 rounded-full bg-[#f2eede] dark:bg-[#29303a] text-[#6e7977] dark:text-[#94a3b8] text-[11px] font-semibold"
                >
                  Reembolsado
                </span>
              </div>
            </div>
          </article>
        </div>
      </template>

      <!-- PASO 2: CONFIRMAR REEMBOLSO -->
      <div v-else class="space-y-4">
        <!-- Header Paso 2 (Stitch b9aa: volver + subtítulo Ticket · Producto) -->
        <div class="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            aria-label="Volver"
            data-testid="refund-step2-back"
            @click="clearSelectedItem"
            class="w-9 h-9 rounded-full flex items-center justify-center text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all shrink-0 cursor-pointer"
          >
            <ArrowLeft :size="20" />
          </button>
          <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
            Ticket #{{ selectedSale?.ticket_number }} · {{ selectedItem.product_name }}
          </p>
        </div>

        <!-- Tarjeta Producto + Stepper Cantidad (Autoridad Servidor) -->
        <div
          data-testid="refund-server-authority-card"
          class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-2xl p-4 space-y-3"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0] truncate">
                {{ selectedItem.product_name }}
              </p>
              <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] font-mono tabular-nums mt-0.5">
                Disp. <strong class="text-[#1c1c13] dark:text-[#e2e8f0]">{{ selectedItem.remaining_quantity }}</strong> de {{ selectedItem.quantity }}
              </p>
            </div>
            <span class="font-mono tabular-nums font-bold text-base text-[#0f766e] dark:text-[#14b8a6] shrink-0">
              {{ formatWithSign(selectedItem.unit_price) }}
            </span>
          </div>

          <div
            v-if="!isWeightItem"
            class="flex items-center justify-between gap-2 pt-3 border-t border-[#e6e3d3] dark:border-[#333c48]"
          >
            <!-- Stepper (solo productos por unidad) -->
            <div class="flex items-center gap-1 bg-[#f2eede] dark:bg-[#29303a] rounded-xl p-1">
              <button
                type="button"
                aria-label="Disminuir cantidad"
                :disabled="refundQty <= 1"
                @click="stepQty(-1)"
                class="w-9 h-9 rounded-lg bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#e2e8f0] flex items-center justify-center shadow-sm active:scale-95 transition-all disabled:opacity-40 cursor-pointer"
              >
                <Minus :size="16" />
              </button>
              <input
                v-model.number="refundQty"
                type="number"
                aria-label="Cantidad"
                :min="1"
                :max="selectedItem.remaining_quantity"
                :step="1"
                class="w-14 h-9 bg-transparent text-center font-mono tabular-nums font-bold text-sm text-[#1c1c13] dark:text-[#e2e8f0] outline-none"
              />
              <button
                type="button"
                aria-label="Aumentar cantidad"
                :disabled="refundQty >= selectedItem.remaining_quantity"
                @click="stepQty(1)"
                class="w-9 h-9 rounded-lg bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#e2e8f0] flex items-center justify-center shadow-sm active:scale-95 transition-all disabled:opacity-40 cursor-pointer"
              >
                <Plus :size="16" />
              </button>
            </div>

            <button
              type="button"
              @click="refundQty = selectedItem.remaining_quantity"
              class="px-3 py-2 rounded-xl bg-[#0f766e]/10 dark:bg-[#14b8a6]/15 text-[#0f766e] dark:text-[#14b8a6] text-xs font-semibold hover:bg-[#0f766e]/20 active:scale-95 transition-all cursor-pointer"
            >
              Devolver todo ({{ selectedItem.remaining_quantity }})
            </button>
          </div>

          <!-- Valor / Peso: cantidad bloqueada al remanente vendido (devolución total) -->
          <div
            v-else
            data-testid="refund-weight-readonly"
            class="flex items-center justify-between gap-2 pt-3 border-t border-[#e6e3d3] dark:border-[#333c48]"
          >
            <p class="font-mono tabular-nums text-sm font-bold text-[#1c1c13] dark:text-[#e2e8f0]">
              {{ selectedItem.remaining_quantity }} {{ selectedItem.measurement_unit }}
            </p>
            <span class="px-3 py-2 rounded-xl bg-[#f2eede] dark:bg-[#29303a] text-xs font-semibold text-[#6e7977] dark:text-[#94a3b8]">
              Devolución total
            </span>
          </div>
        </div>

        <!-- Devolver por (Stitch: solo píldoras de canal) -->
        <div class="space-y-2.5">
          <h3 class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0]">Devolver por</h3>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="ch in refundChannels"
              :key="ch.value"
              type="button"
              @click="refundChannel = ch.value"
              class="px-4 py-2 rounded-full text-xs font-semibold border transition-all active:scale-95 cursor-pointer"
              :class="refundChannel === ch.value
                ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
                : 'bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#e2e8f0] border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#f8f4e4] dark:hover:bg-[#242a32]'"
            >
              {{ ch.label }}
            </button>
          </div>
        </div>

        <!-- ¿Vuelve al inventario? (Stitch b9aa: switch "Reingresar al stock"; desactivado = merma) -->
        <div class="space-y-2.5">
          <h3 class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0]">¿Vuelve al inventario?</h3>
          <label
            class="flex items-center justify-between p-4 bg-white dark:bg-[#1e232a] rounded-2xl border transition-colors cursor-pointer active:bg-[#f8f4e4] dark:active:bg-[#242a32]"
            :class="isMerma
              ? 'border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950/30'
              : 'border-[#e6e3d3] dark:border-[#333c48]'"
          >
            <div>
              <p class="text-sm font-semibold" :class="isMerma ? 'text-orange-700 dark:text-orange-300' : 'text-[#1c1c13] dark:text-[#e2e8f0]'">
                Reingresar al stock
              </p>
              <p class="text-xs text-[#6e7977] dark:text-[#94a3b8]">
                {{ isMerma ? 'Se asentará como merma' : 'Disponible para la venta' }}
              </p>
            </div>
            <span class="relative inline-flex items-center shrink-0">
              <input
                v-model="restockEnabled"
                type="checkbox"
                data-testid="refund-restock-switch"
                class="sr-only peer"
              />
              <span class="w-12 h-7 rounded-full transition-colors peer-checked:bg-[#0f766e] bg-[#dedacb] dark:bg-[#333c48]"></span>
              <span
                class="absolute top-1 left-1 h-5 w-5 rounded-full bg-white dark:bg-[#e2e8f0] shadow-sm transition-transform"
                :class="restockEnabled ? 'translate-x-5' : 'translate-x-0'"
              ></span>
            </span>
          </label>
        </div>

        <!-- Motivo del reembolso (Stitch: solo píldoras) -->
        <div class="space-y-2.5 pb-2">
          <h3 class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0]">Motivo del reembolso</h3>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="preset in reasonPresets"
              :key="preset"
              type="button"
              @click="refundReason = preset"
              class="px-3.5 py-2 rounded-full text-xs font-semibold border transition-all active:scale-95 cursor-pointer"
              :class="refundReason.trim() === preset
                ? 'bg-[#0f766e] text-white border-[#0f766e]'
                : 'bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#e2e8f0] border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#f8f4e4] dark:hover:bg-[#242a32]'"
            >
              {{ preset }}
            </button>
          </div>
        </div>

        <!-- Error Inline N1 de envío -->
        <div
          v-if="submitError"
          role="alert"
          data-testid="refund-submit-error"
          class="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-start gap-2 text-rose-700 dark:text-rose-300 text-xs font-semibold"
        >
          <AlertTriangle :size="15" class="shrink-0 mt-0.5" />
          <span>{{ submitError }}</span>
        </div>

        <!-- Total a devolver (Stitch: fila previa al pie de acciones) -->
        <div class="flex items-center justify-between px-1">
          <span class="text-sm font-medium text-[#3e4947] dark:text-[#94a3b8]">Total a devolver</span>
          <span
            class="font-mono tabular-nums font-bold text-lg text-[#1c1c13] dark:text-[#e2e8f0]"
            data-testid="refund-total-preview"
          >
            {{ formatWithSign(refundTotalPreview) }}
          </span>
        </div>

        <!-- Acciones finales -->
        <div class="grid grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            @click="clearSelectedItem"
            class="h-11 rounded-xl bg-[#f2eede] dark:bg-[#29303a] text-[#1c1c13] dark:text-[#e2e8f0] text-sm font-semibold hover:bg-[#e6e3d3] dark:hover:bg-[#333c48] active:scale-95 transition-all cursor-pointer"
          >
            Cancelar
          </button>
          <BaseButton
            variant="danger"
            data-testid="refund-confirm-btn"
            class="w-full h-11 font-bold rounded-xl"
            :loading="isSubmitting"
            :disabled="!canSubmitRefund || isSubmitting"
            @click="submitRefund"
          >
            Confirmar Reembolso
          </BaseButton>
        </div>
      </div>
    </div>
  </BaseModal>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Decimal } from 'decimal.js';
import BaseModal from '../ui/BaseModal.vue';
import BaseButton from '../ui/BaseButton.vue';
import { useAuthStore } from '../../stores/auth';
import { useCashRegisterStore } from '../../stores/cashRegister';
import { useInventoryStore } from '../../stores/inventory';
import {
  saleRepository,
  type RefundCandidateSale,
  type RefundCandidateItem
} from '../../data/repositories/saleRepository';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import { useNotifications } from '../../composables/useNotifications';
import {
  Search,
  AlertTriangle,
  WifiOff,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  ArrowLeft,
  Minus,
  Plus
} from 'lucide-vue-next';

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

const isOpen = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v)
});

const authStore = useAuthStore();
const cashRegisterStore = useCashRegisterStore();
// PLAN_DECISION_3 (H3): refresco de inventario post-reembolso desde la capa stores (antes vivía en saleRepository)
const inventoryStore = useInventoryStore();
const { formatWithSign } = useCurrencyFormat();
const { showSuccess } = useNotifications();

const searchQuery = ref('');
const isSearching = ref(false);
const searchError = ref<string | null>(null);
const submitError = ref<string | null>(null);
const candidates = ref<RefundCandidateSale[]>([]);
const expandedSaleIds = ref<string[]>([]);
const selectedSale = ref<RefundCandidateSale | null>(null);
const selectedItem = ref<RefundCandidateItem | null>(null);
const isOnline = ref<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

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

const isCashStale = computed(() => Boolean(cashRegisterStore.isStaleSession));
const isCashUsable = computed(() => cashRegisterStore.isOpen && !isCashStale.value);

const refundQty = ref(1);
const originalChannel = ref<'efectivo' | 'nequi' | 'llave_bre' | 'fiado' | 'transferencia'>('efectivo');
const refundChannel = ref<'efectivo' | 'nequi' | 'llave_bre'>('efectivo');
const isMerma = ref(false);
const refundReason = ref('');
const isSubmitting = ref(false);

const refundChannels = [
  { value: 'efectivo', label: 'Efectivo' },
  { value: 'nequi', label: 'Nequi' },
  { value: 'llave_bre', label: 'Llave Bre-B' }
] as const;

const reasonPresets = [
  'Cambio de opinión',
  'Empaque dañado',
  'Producto vencido',
  'Error de cobro'
] as const;

// Switch Stitch "¿Vuelve al inventario?": activado = reingreso vendible, desactivado = merma
const restockEnabled = computed({
  get: () => !isMerma.value,
  set: (v: boolean) => { isMerma.value = !v; },
});

// Vista previa del total; el monto autoritativo lo devuelve el RPC.
// En Valor/Peso con remanente == cantidad vendida se muestra el subtotal exacto del servidor.
const refundTotalPreview = computed(() => {
  if (!selectedItem.value) return 0;
  const item = selectedItem.value;
  if (isWeightItem.value && item.remaining_quantity === item.quantity) {
    return Number(item.subtotal);
  }
  return Number(new Decimal(refundQty.value || 0).mul(item.unit_price).toFixed(2));
});

const isTicketExpanded = (saleId: string) => expandedSaleIds.value.includes(saleId);

const toggleTicket = (saleId: string) => {
  if (isTicketExpanded(saleId)) {
    expandedSaleIds.value = expandedSaleIds.value.filter((id) => id !== saleId);
  } else {
    expandedSaleIds.value = [...expandedSaleIds.value, saleId];
  }
};

const stepQty = (delta: number) => {
  if (!selectedItem.value) return;
  const min = 1;
  const max = selectedItem.value.remaining_quantity;
  const next = Number(refundQty.value || 0) + delta;
  refundQty.value = Math.min(max, Math.max(min, next));
};

// Valor / Peso (is_weighable): la cantidad no es editable; se reembolsa el remanente completo
const isWeightItem = computed(() => selectedItem.value?.is_weighable === true);

const canSubmitRefund = computed(() => {
  if (!isOnline.value || !isCashUsable.value || !selectedItem.value) return false;
  const qty = Number(refundQty.value);
  return (
    qty > 0 &&
    qty <= selectedItem.value.remaining_quantity &&
    refundReason.value.trim().length >= 5
  );
});

const searchTickets = async () => {
  syncOnlineStatus();
  searchError.value = null;

  if (!isOnline.value) {
    candidates.value = [];
    expandedSaleIds.value = [];
    searchError.value = 'Sin conexión en línea. Conéctate para consultar ventas reembolsables.';
    return;
  }

  const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
  if (!storeId) {
    candidates.value = [];
    expandedSaleIds.value = [];
    searchError.value = 'No se identificó la tienda activa para consultar ventas.';
    return;
  }

  isSearching.value = true;
  try {
    candidates.value = await saleRepository.searchRefundCandidates(storeId, searchQuery.value);
    if (candidates.value.length > 0) {
      expandedSaleIds.value = searchQuery.value.trim()
        ? candidates.value.map((s) => s.sale_id)
        : [candidates.value[0].sale_id];
    } else {
      expandedSaleIds.value = [];
    }
  } catch (err: any) {
    candidates.value = [];
    expandedSaleIds.value = [];
    searchError.value = err?.message || 'Error al buscar ventas para reembolso';
  } finally {
    isSearching.value = false;
  }
};

watch(() => props.modelValue, (open) => {
  if (open) {
    syncOnlineStatus();
    selectedSale.value = null;
    selectedItem.value = null;
    searchQuery.value = '';
    searchError.value = null;
    submitError.value = null;
    searchTickets();
  }
}, { immediate: true });

watch([refundQty, refundChannel, originalChannel, isMerma, refundReason], () => {
  if (submitError.value) {
    submitError.value = null;
  }
});

const clearSelectedItem = () => {
  selectedItem.value = null;
  submitError.value = null;
};

const selectItemForRefund = (sale: RefundCandidateSale, item: RefundCandidateItem) => {
  selectedSale.value = sale;
  selectedItem.value = item;
  submitError.value = null;
  refundQty.value = item.is_weighable
    ? item.remaining_quantity
    : (item.remaining_quantity > 1 ? 1 : item.remaining_quantity);
  const orig = ['efectivo', 'nequi', 'llave_bre', 'fiado', 'transferencia'].includes(sale.payment_method)
    ? (sale.payment_method as any)
    : 'efectivo';
  originalChannel.value = orig;
  refundChannel.value = (['efectivo', 'nequi', 'llave_bre'].includes(orig) ? orig : 'efectivo') as any;
  isMerma.value = false;
  refundReason.value = '';
};

const translateOriginalChannel = (ch: string) => {
  const map: Record<string, string> = {
    efectivo: 'Efectivo',
    nequi: 'Nequi',
    llave_bre: 'Llave Bre-B',
    fiado: 'Fiado',
    transferencia: 'Transferencia'
  };
  return map[ch] || ch;
};

const submitRefund = async () => {
  syncOnlineStatus();
  submitError.value = null;

  if (!isOnline.value) {
    submitError.value = 'Los reembolsos requieren conexión en línea activa.';
    return;
  }
  if (!isCashUsable.value) {
    submitError.value = isCashStale.value
      ? 'El turno de caja superó las 24 horas y debe cerrarse antes de procesar reembolsos.'
      : 'Debes tener un turno de caja abierto para procesar reembolsos.';
    return;
  }
  if (!selectedItem.value || !canSubmitRefund.value || isSubmitting.value) return;

  isSubmitting.value = true;
  try {
    const res = await saleRepository.processItemRefund({
      saleItemId: selectedItem.value.sale_item_id,
      quantity: Number(refundQty.value),
      refundChannel: refundChannel.value,
      originalChannel: originalChannel.value,
      reason: refundReason.value.trim(),
      isMerma: isMerma.value
    });

    const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
    if (storeId && typeof cashRegisterStore.syncFromBackend === 'function') {
      await cashRegisterStore.syncFromBackend(storeId);
    }
    // PLAN_DECISION_3 (H3): re-sincronizar stock en memoria desde la verdad del servidor post-reembolso
    if (!res.isMerma && typeof inventoryStore.fetchProducts === 'function') {
      await Promise.allSettled([inventoryStore.fetchProducts(storeId)]);
    }
    showSuccess(
      `Reembolso aprobado por ${formatWithSign(res.amountRefunded)} (${res.isMerma ? 'Asentado como merma' : 'Devuelto a stock vendible'})`
    );
    isOpen.value = false;
  } catch (err: any) {
    submitError.value = err?.message || 'No se pudo procesar el reembolso';
  } finally {
    isSubmitting.value = false;
  }
};
</script>
