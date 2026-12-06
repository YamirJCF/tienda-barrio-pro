<template>
  <div v-if="isOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4">
    <div class="bg-[#fdf9e9] dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48] rounded-3xl shadow-2xl w-full max-w-md mx-auto overflow-hidden flex flex-col max-h-[90dvh]">
      <!-- Header -->
      <div class="bg-[#ffdad6]/50 dark:bg-red-950/30 p-4 border-b border-[#e6e3d3] dark:border-[#333c48] flex justify-between items-center">
        <div class="flex items-center gap-3">
          <div class="p-2 bg-[#ffdad6] dark:bg-red-950/50 rounded-xl text-[#ba1a1a] dark:text-red-400">
            <AlertCircle :size="20" />
          </div>
          <div>
            <h3 class="text-base font-bold text-[#1c1c13] dark:text-[#e2e8f0]">Conflictos de Sincronización</h3>
            <p class="text-xs text-[#6e7977] dark:text-[#94a3b8]">Estas operaciones requieren atención</p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Cerrar"
          @click="close"
          class="p-2 hover:bg-[#f2eede] dark:hover:bg-[#29303a] rounded-full text-[#6e7977] dark:text-[#94a3b8] transition-colors"
        >
          <X :size="20" />
        </button>
      </div>

      <!-- Persistent N1 Action Error Banner -->
      <div
        v-if="actionError"
        role="alert"
        data-testid="conflict-action-error"
        class="mx-4 mt-4 rounded-xl border border-[#ba1a1a]/30 bg-[#ffdad6]/60 dark:bg-red-950/40 p-3 flex items-center justify-between gap-3 text-sm text-[#ba1a1a] dark:text-red-300"
      >
        <div class="flex items-center gap-2 font-medium">
          <AlertTriangle :size="16" class="shrink-0" />
          <span>{{ actionError }}</span>
        </div>
        <button
          type="button"
          aria-label="Cerrar error"
          @click="actionError = null"
          class="p-1 rounded hover:bg-[#ffdad6] dark:hover:bg-red-900/40 shrink-0"
        >
          <X :size="16" />
        </button>
      </div>

      <!-- List -->
      <div class="flex-1 overflow-y-auto p-4 space-y-3 bg-[#fdf9e9] dark:bg-[#12161a]">
        <div v-if="loading" class="text-center py-8 text-[#6e7977] dark:text-[#94a3b8] flex flex-col items-center">
          <RefreshCw :size="28" class="animate-spin" />
          <p class="mt-2 text-sm">Cargando conflictos...</p>
        </div>

        <div v-else-if="items.length === 0" class="text-center py-12 flex flex-col items-center">
          <div class="p-4 bg-[#e6f4f2] dark:bg-[#0f766e]/20 rounded-2xl mb-3 text-[#0f766e] dark:text-[#14b8a6]">
            <CheckCircle2 :size="32" />
          </div>
          <h4 class="text-[#1c1c13] dark:text-[#e2e8f0] font-bold">Todo en orden</h4>
          <p class="text-[#6e7977] dark:text-[#94a3b8] text-sm mt-1">No hay conflictos pendientes.</p>
        </div>

        <div
          v-else
          v-for="item in items"
          :key="item.id"
          class="bg-white dark:bg-[#1e232a] rounded-xl border border-[#e6e3d3] dark:border-[#333c48] shadow-sm p-4 transition-shadow"
        >
          <!-- Item Header -->
          <div class="flex justify-between items-start mb-3">
            <div class="flex items-center gap-2">
              <span class="px-2 py-1 rounded-lg text-xs font-bold bg-[#f2eede] dark:bg-[#29303a] text-[#1c1c13] dark:text-[#e2e8f0]">
                {{ formatType(item.type) }}
              </span>
              <span class="text-xs text-[#6e7977] dark:text-[#94a3b8]">
                {{ formatDate(item.timestamp) }}
              </span>
            </div>
            <span class="text-[10px] text-[#6e7977] dark:text-[#94a3b8] font-mono">{{ item.id.slice(0, 8) }}...</span>
          </div>

          <!-- Error Content -->
          <div class="bg-[#ffdad6]/50 dark:bg-red-950/30 border border-[#ba1a1a]/25 rounded-xl p-3 mb-4">
            <p class="text-sm text-[#ba1a1a] dark:text-red-300 font-medium flex items-start gap-2">
              <AlertTriangle :size="16" class="mt-0.5 shrink-0" />
              <span>{{ item.error || 'Error desconocido' }}</span>
            </p>
          </div>

          <!-- Actions -->
          <div class="flex gap-2 justify-end pt-2 border-t border-[#f2eede] dark:border-[#29303a]">
            <button
              type="button"
              @click="deleteItem(item.id)"
              class="px-3 py-1.5 text-sm rounded-xl flex items-center gap-1 transition-all duration-200"
              :class="
                confirmDeleteId === item.id
                  ? 'bg-[#ba1a1a] text-white hover:bg-[#93000a] font-bold'
                  : 'text-[#ba1a1a] dark:text-red-400 hover:bg-[#ffdad6]/40 dark:hover:bg-red-950/30'
              "
            >
              <Check v-if="confirmDeleteId === item.id" :size="16" />
              <Trash2 v-else :size="16" />
              {{ confirmDeleteId === item.id ? '¿Confirmar?' : 'Eliminar' }}
            </button>
            <button
              type="button"
              @click="retryItem(item.id)"
              class="px-4 py-1.5 text-sm bg-primary text-white hover:bg-primary-dark rounded-xl shadow-sm flex items-center gap-1 transition-colors"
            >
              <RefreshCw :size="16" />
              Reintentar
            </button>
            <!-- Force Sale Button (Admin Only, Stock Errors) - FRD-014 -->
            <button
              v-if="isStockError(item) && isAdmin"
              type="button"
              @click="handleForceSale(item)"
              class="px-4 py-1.5 text-sm bg-[#9d4300] text-white hover:bg-[#7c3500] rounded-xl shadow-sm flex items-center gap-1 transition-colors"
            >
              <ShieldAlert :size="16" />
              Forzar Venta
            </button>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div v-if="items.length > 0" class="p-3.5 bg-white dark:bg-[#1e232a] border-t border-[#e6e3d3] dark:border-[#333c48] text-xs text-[#6e7977] dark:text-[#94a3b8] flex justify-between items-center">
        <span>{{ items.length }} conflicto(s) pendiente(s)</span>
      </div>
    </div>

    <!-- Force Sale Modal (FRD-014) -->
    <ForceSaleModal
      :is-open="showForceSaleModal"
      :items="forceSaleItems"
      @confirm="handleForceSaleConfirm"
      @cancel="handleForceSaleCancel"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import {
  AlertCircle,
  X,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Check,
  Trash2,
  ShieldAlert,
  Info,
} from 'lucide-vue-next';
import syncQueue, { processSyncQueue } from '../../data/syncQueue';
import ForceSaleModal from '../ForceSaleModal.vue';
import { useAuthStore } from '../../stores/auth';
import { useSalesStore } from '../../stores/sales';

const props = defineProps<{
  isOpen: boolean;
}>();

const emit = defineEmits(['close', 'resolved']);

const authStore = useAuthStore();
const isAdmin = computed(() => authStore.isAdmin);

const items = ref<any[]>([]);
const loading = ref(false);
const actionError = ref<string | null>(null);

// Force Sale State (FRD-014)
const showForceSaleModal = ref(false);
const forceSaleItems = ref<any[]>([]);
const pendingDLQItem = ref<any | null>(null);

const loadItems = async () => {
  if (!props.isOpen) return;
  loading.value = true;
  actionError.value = null;
  try {
    items.value = await syncQueue.getDLQItems();
  } catch (e: any) {
    console.error('Failed to load DLQ items', e);
    actionError.value = e?.message || 'Error al cargar los conflictos de sincronización';
  } finally {
    loading.value = false;
  }
};

const formatType = (type: string) => {
  const map: Record<string, string> = {
    CREATE_SALE: 'Venta',
    CREATE_CLIENT: 'Cliente',
    CREATE_MOVEMENT: 'Inventario',
  };
  return map[type] || type;
};

const formatDate = (ts: number) => {
  return new Date(ts).toLocaleString();
};

const confirmDeleteId = ref<string | null>(null);

const deleteItem = async (id: string) => {
  actionError.value = null;
  if (confirmDeleteId.value === id) {
    try {
      await syncQueue.deleteDLQItem(id);
      await loadItems();
      emit('resolved');
      confirmDeleteId.value = null;
    } catch (e: any) {
      console.error('Failed to delete item', e);
      actionError.value = e?.message || 'Error al eliminar el conflicto pendiente';
    }
  } else {
    confirmDeleteId.value = id;
    setTimeout(() => {
      if (confirmDeleteId.value === id) confirmDeleteId.value = null;
    }, 3000);
  }
};

const retryItem = async (id: string) => {
  actionError.value = null;
  try {
    await syncQueue.retryDLQItem(id);
    await loadItems();
    processSyncQueue();
    emit('resolved');
    emit('close');
  } catch (e: any) {
    console.error('Failed to retry item', e);
    actionError.value = e?.message || 'Error al reintentar el elemento';
  }
};

const close = () => {
  actionError.value = null;
  emit('close');
};

// Force Sale Handlers (FRD-014)
const isStockError = (item: any): boolean => {
  if (!item.error) return false;
  const errorMsg = item.error.toLowerCase();
  return errorMsg.includes('stock insuficiente') || errorMsg.includes('insufficient');
};

const handleForceSale = (item: any) => {
  actionError.value = null;
  const salePayload = item.payload;

  if (salePayload && salePayload.items) {
    forceSaleItems.value = salePayload.items.map((saleItem: any) => ({
      product_id: saleItem.productId,
      name: saleItem.productName,
      quantity: saleItem.quantity,
      deficit: saleItem.quantity,
    }));

    pendingDLQItem.value = item;
    showForceSaleModal.value = true;
  }
};

const handleForceSaleConfirm = async (justification: string) => {
  if (!pendingDLQItem.value) return;
  actionError.value = null;

  try {
    const salesStore = useSalesStore();
    const salePayload = pendingDLQItem.value.payload;

    const result = await salesStore.forceSale(
      {
        items: salePayload.items.map((item: any) => ({
          productId: item.productId,
          productName: item.productName,
          quantity: Number(item.quantity),
          price: item.price,
          subtotal: item.subtotal,
        })),
        total: salePayload.total,
        paymentMethod: salePayload.paymentMethod || 'efectivo',
        clientId: salePayload.clientId,
      },
      salePayload.storeId,
      justification
    );

    if (result.success) {
      await syncQueue.deleteDLQItem(pendingDLQItem.value.id);
      await loadItems();
      emit('resolved');

      showForceSaleModal.value = false;
      pendingDLQItem.value = null;
      forceSaleItems.value = [];
    } else {
      actionError.value = `Error al forzar venta: ${result.error}`;
    }
  } catch (e: any) {
    console.error('Force sale failed', e);
    actionError.value = e?.message ? `Error: ${e.message}` : 'Error al procesar venta forzada';
  }
};

const handleForceSaleCancel = () => {
  showForceSaleModal.value = false;
  pendingDLQItem.value = null;
  forceSaleItems.value = [];
};

watch(
  () => props.isOpen,
  (newVal) => {
    if (newVal) {
      loadItems();
    }
  }
);
</script>
