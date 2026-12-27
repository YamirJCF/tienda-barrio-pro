<template>
  <div class="space-y-5">
    <!-- Smart Sticky Controls: CTA + Custom Dropdowns + Summary KPIs -->
    <div
      class="space-y-4 transition-all duration-300 ease-in-out"
      :class="controlsCollapsed ? 'max-h-0 opacity-0 overflow-hidden pointer-events-none !mt-0' : 'max-h-[500px] opacity-100'"
    >
      <!-- Nueva Factura CTA -->
      <div v-if="authStore.isAdmin" class="flex items-center justify-between pt-1">
        <button
          type="button"
          data-testid="open-create-invoice-btn"
          @click="openCreateModal"
          class="inline-flex items-center gap-1.5 bg-[#0f766e] hover:bg-[#005c55] text-white px-4 py-2.5 rounded-full text-sm font-semibold shadow-sm active:scale-95 transition-all min-h-[44px] cursor-pointer"
        >
          <Plus :size="18" :stroke-width="2.25" />
          <span>Nueva Factura</span>
        </button>
      </div>

      <!-- 2 Custom Dropdowns (Proveedor + Estado, cero <select> nativo) -->
      <div class="grid grid-cols-2 gap-3">
        <!-- Custom Dropdown: Proveedor -->
        <div ref="supplierFilterRef" class="relative">
          <button
            type="button"
            data-testid="payables-supplier-filter"
            :aria-expanded="isSupplierFilterOpen"
            aria-haspopup="listbox"
            aria-label="Filtrar por proveedor"
            @click="toggleSupplierFilter"
            class="w-full h-12 min-h-[44px] px-3 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm text-[#1c1c13] dark:text-[#f5f1e1] flex items-center justify-between gap-1.5 focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all cursor-pointer"
          >
            <span class="truncate">{{ selectedSupplierLabel }}</span>
            <ChevronDown
              :size="18"
              class="shrink-0 text-[#3e4947] dark:text-[#94a3b8] transition-transform duration-200"
              :class="{ 'rotate-180': isSupplierFilterOpen }"
            />
          </button>

          <ul
            v-if="isSupplierFilterOpen"
            role="listbox"
            class="absolute left-0 right-0 top-full mt-1.5 z-50 max-h-60 overflow-y-auto py-1 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl shadow-xl"
          >
            <li
              role="option"
              :aria-selected="selectedSupplierId === ''"
              @click="selectSupplierFilter('')"
              class="px-3.5 py-2.5 text-sm flex items-center justify-between cursor-pointer transition-colors"
              :class="selectedSupplierId === ''
                ? 'bg-[#e6f4f2] dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] font-semibold'
                : 'text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'"
            >
              <span class="truncate">Todos los proveedores</span>
              <Check v-if="selectedSupplierId === ''" :size="15" class="shrink-0 ml-2" />
            </li>
            <li
              v-for="supplier in suppliersStore.suppliers"
              :key="supplier.id"
              role="option"
              :aria-selected="selectedSupplierId === supplier.id"
              @click="selectSupplierFilter(supplier.id)"
              class="px-3.5 py-2.5 text-sm flex items-center justify-between cursor-pointer transition-colors"
              :class="selectedSupplierId === supplier.id
                ? 'bg-[#e6f4f2] dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] font-semibold'
                : 'text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'"
            >
              <span class="truncate">{{ supplier.name }}</span>
              <Check v-if="selectedSupplierId === supplier.id" :size="15" class="shrink-0 ml-2" />
            </li>
          </ul>
        </div>

        <!-- Custom Dropdown: Estado -->
        <div ref="statusFilterRef" class="relative">
          <button
            type="button"
            data-testid="payables-status-filter"
            :aria-expanded="isStatusFilterOpen"
            aria-haspopup="listbox"
            aria-label="Filtrar por estado"
            @click="toggleStatusFilter"
            class="w-full h-12 min-h-[44px] px-3 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm text-[#1c1c13] dark:text-[#f5f1e1] flex items-center justify-between gap-1.5 focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all cursor-pointer"
          >
            <span class="truncate">{{ selectedStatusLabel }}</span>
            <ChevronDown
              :size="18"
              class="shrink-0 text-[#3e4947] dark:text-[#94a3b8] transition-transform duration-200"
              :class="{ 'rotate-180': isStatusFilterOpen }"
            />
          </button>

          <ul
            v-if="isStatusFilterOpen"
            role="listbox"
            class="absolute left-0 right-0 top-full mt-1.5 z-50 py-1 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl shadow-xl"
          >
            <li
              v-for="opt in statusOptions"
              :key="opt.value"
              role="option"
              :aria-selected="selectedStatus === opt.value"
              :data-testid="`filter-status-${opt.value || 'all'}`"
              @click="selectStatusFilter(opt.value)"
              class="px-3.5 py-2.5 text-sm flex items-center justify-between cursor-pointer transition-colors"
              :class="selectedStatus === opt.value
                ? 'bg-[#e6f4f2] dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] font-semibold'
                : 'text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'"
            >
              <span>{{ opt.label }}</span>
              <Check v-if="selectedStatus === opt.value" :size="15" class="shrink-0 ml-2" />
            </li>
          </ul>
        </div>
      </div>

      <!-- Summary KPIs (100% Backend Summary Authority — flat Stitch abc1ea2d) -->
      <div class="grid grid-cols-2 gap-3 py-1">
        <div
          data-testid="kpi-total-debt"
          class="p-3 flex flex-col items-center justify-center text-center space-y-1"
        >
          <p class="text-[11px] font-semibold uppercase tracking-wider text-[#57534e] dark:text-[#94a3b8]">
            Deuda Total
          </p>
          <div class="text-2xl font-bold text-[#1c1c13] dark:text-[#f5f1e1] font-mono tabular-nums">
            <Skeleton v-if="payablesStore.isLoading" width="96px" height="28px" class="mx-auto" />
            <span v-else>{{ formatCurrency(payablesStore.summary.totalDebt) }}</span>
          </div>
        </div>

        <div
          data-testid="kpi-total-overdue"
          class="p-3 flex flex-col items-center justify-center text-center space-y-1"
        >
          <p class="text-[11px] font-semibold uppercase tracking-wider text-[#ba1a1a] dark:text-red-400">
            Total Vencido
          </p>
          <div class="text-2xl font-bold text-[#ba1a1a] dark:text-red-400 font-mono tabular-nums">
            <Skeleton v-if="payablesStore.isLoading" width="96px" height="28px" class="mx-auto" />
            <span v-else>{{ formatCurrency(payablesStore.summary.totalOverdue) }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Error State N3 Persistente (Regla 3: nunca mostrar vacío en error) -->
    <div
      v-if="payablesStore.error"
      role="alert"
      data-testid="payables-error-banner"
      class="p-4 rounded-2xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 space-y-2"
    >
      <p class="text-sm font-semibold text-[#93000a] dark:text-red-300">{{ payablesStore.error }}</p>
      <BaseButton size="sm" variant="danger" data-testid="payables-retry-btn" @click="loadInvoicesPage(true)">
        Reintentar
      </BaseButton>
    </div>

    <!-- Loading Skeleton -->
    <BaseListSkeleton v-else-if="payablesStore.isLoading" :count="3" type="card" />

    <!-- Accordion Invoices List (<details> — Stitch abc1ea2d) -->
    <template v-else-if="filteredInvoices.length > 0">
      <ul aria-label="Lista de facturas" class="space-y-4 pt-1" role="list">
        <li
          v-for="invoice in filteredInvoices"
          :key="invoice.id"
          :data-testid="`invoice-card-${invoice.id}`"
          class="rounded-xl transition-all"
          :class="highlightedInvoiceId === invoice.id ? 'ring-2 ring-[#0f766e]/40 px-2 bg-[#0f766e]/5' : ''"
        >
          <details class="group">
            <summary class="list-none [&::-webkit-details-marker]:hidden cursor-pointer flex items-center justify-between gap-2 py-2.5 min-h-[44px]">
              <div class="flex flex-col items-start gap-1 min-w-0">
                <h3 class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1] truncate max-w-full">
                  {{ invoice.supplier?.name || 'Desconocido' }}
                </h3>
                <span
                  class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide font-mono tabular-nums"
                  :class="{
                    'bg-[#ffdad6] dark:bg-red-950/50 text-[#93000a] dark:text-red-300': invoice.status === 'vencida',
                    'bg-[#ffdbca] dark:bg-amber-950/50 text-[#783200] dark:text-amber-300': invoice.status === 'pendiente',
                    'bg-[#9cf2e8] dark:bg-[#0f766e]/30 text-[#00504a] dark:text-[#9cf2e8]': invoice.status === 'pagada'
                  }"
                >
                  {{
                    invoice.due_date && invoice.status !== 'pagada'
                      ? 'Vence: ' + invoice.due_date
                      : invoice.status
                  }}
                </span>
              </div>

              <div class="flex items-center gap-2 shrink-0">
                <span
                  class="text-base font-bold font-mono tabular-nums"
                  :class="{
                    'text-[#ba1a1a] dark:text-red-400': invoice.status === 'vencida',
                    'text-[#0f766e] dark:text-[#14b8a6]': invoice.status === 'pagada',
                    'text-[#1c1c13] dark:text-[#f5f1e1]': invoice.status === 'pendiente'
                  }"
                >
                  {{ formatCurrency(Number(invoice.pending_balance ?? 0)) }}
                </span>

                <button
                  v-if="invoice.status !== 'pagada' && authStore.isAdmin"
                  type="button"
                  :data-testid="`pay-invoice-btn-${invoice.id}`"
                  @click.stop.prevent="openPaymentModal(invoice)"
                  class="inline-flex items-center justify-center bg-[#0f766e] hover:bg-[#005c55] text-white px-3 py-1.5 min-h-[44px] rounded-full text-xs font-semibold shadow-sm active:scale-95 transition-all cursor-pointer"
                >
                  Abonar
                </button>

                <ChevronDown
                  :size="18"
                  aria-hidden="true"
                  class="text-[#57534e] dark:text-[#94a3b8] transition-transform duration-200 group-open:rotate-180 shrink-0"
                />
              </div>
            </summary>

            <div class="pb-2.5 pt-1 flex items-center justify-between text-xs text-[#57534e] dark:text-[#94a3b8] font-mono tabular-nums">
              <span>Ref: F-{{ invoice.invoice_number || 'N/A' }}</span>
              <span>Original: {{ formatCurrency(invoice.total_amount) }}</span>
            </div>
          </details>
        </li>
      </ul>

      <button
        v-if="payablesStore.invoices.length < payablesStore.totalCount"
        type="button"
        data-testid="load-more-invoices-btn"
        @click="loadMoreInvoices"
        class="w-full py-2.5 min-h-[44px] rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-xs font-bold text-[#0f766e] dark:text-[#14b8a6] hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors cursor-pointer"
      >
        Cargar más facturas ({{ payablesStore.totalCount - payablesStore.invoices.length }} restantes)
      </button>
    </template>

    <!-- Empty State -->
    <div v-else class="flex flex-col items-center justify-center py-12 text-center">
      <Receipt :size="56" :stroke-width="1.25" class="text-[#6e7977] dark:text-[#64748b] mb-3" />
      <h3 class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1] mb-1">Todo al día</h3>
      <p class="text-sm text-[#57534e] dark:text-[#94a3b8] max-w-xs">
        {{ emptyStateMessage }}
      </p>
    </div>

    <!-- Payment Modal (Sheet — Stitch 42d437f4) -->
    <PayInvoiceModal
      :show="isPaymentModalOpen"
      :invoice="selectedInvoice"
      @close="closePaymentModal"
      @success="handlePaymentSuccess"
    />

    <!-- Nueva Factura Proveedor Modal (Sheet — Stitch db72c52c) -->
    <BaseModal
      v-model="showCreateModal"
      variant="sheet"
      title="Nueva Factura"
      :showCloseButton="true"
      maxHeight="90vh"
    >
      <template #title-icon>
        <Receipt :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
      </template>

      <div class="px-4 py-4 space-y-4">
        <div
          v-if="createError"
          role="alert"
          data-testid="create-invoice-error"
          class="p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 text-xs font-semibold text-[#93000a] dark:text-red-300"
        >
          {{ createError }}
        </div>

        <!-- Field 1: Proveedor (Custom Dropdown, cero <select> nativo) -->
        <div ref="createSupplierRef" class="relative">
          <div class="flex items-center justify-between mb-1">
            <label class="text-xs font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">
              Proveedor
            </label>
            <button
              type="button"
              data-testid="toggle-new-supplier-mode"
              @click="toggleSupplierInputMode"
              class="text-xs font-bold text-[#0f766e] dark:text-[#14b8a6] hover:underline min-h-[36px] inline-flex items-center cursor-pointer"
            >
              {{ useNewSupplierName ? 'Elegir existente' : '+ Crear nuevo' }}
            </button>
          </div>

          <template v-if="!useNewSupplierName">
            <button
              type="button"
              data-testid="create-invoice-supplier-select"
              :aria-expanded="isCreateSupplierOpen"
              aria-haspopup="listbox"
              @click="isCreateSupplierOpen = !isCreateSupplierOpen"
              class="w-full h-12 px-3.5 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl flex items-center justify-between text-left text-base focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all cursor-pointer"
            >
              <span
                class="truncate"
                :class="newInvoiceForm.supplierId ? 'text-[#1c1c13] dark:text-[#f5f1e1]' : 'text-[#6e7977] dark:text-[#94a3b8]'"
              >
                {{ createSelectedSupplierLabel }}
              </span>
              <ChevronDown
                :size="18"
                class="shrink-0 text-[#6e7977] dark:text-[#94a3b8] transition-transform duration-200"
                :class="{ 'rotate-180': isCreateSupplierOpen }"
              />
            </button>

            <ul
              v-if="isCreateSupplierOpen"
              role="listbox"
              class="absolute z-50 left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl py-1 shadow-xl"
            >
              <li
                v-for="sup in suppliersStore.suppliers"
                :key="sup.id"
                role="option"
                :aria-selected="newInvoiceForm.supplierId === sup.id"
                :data-testid="`create-invoice-supplier-option-${sup.id}`"
                @click="selectCreateSupplier(sup.id)"
                class="px-3.5 py-2.5 text-sm flex items-center justify-between cursor-pointer transition-colors"
                :class="newInvoiceForm.supplierId === sup.id
                  ? 'bg-[#e6f4f2] dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] font-semibold'
                  : 'text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'"
              >
                <span class="truncate">{{ sup.name }}</span>
                <Check v-if="newInvoiceForm.supplierId === sup.id" :size="15" class="shrink-0 ml-2" />
              </li>
              <li v-if="suppliersStore.suppliers.length === 0" class="px-3.5 py-3 text-xs text-[#6e7977] dark:text-[#94a3b8] text-center">
                Sin proveedores registrados
              </li>
            </ul>
          </template>

          <input
            v-else
            v-model="newInvoiceForm.supplierName"
            data-testid="create-invoice-supplier-input"
            type="text"
            placeholder="Ej. Distribuidora Central"
            class="w-full h-12 px-3.5 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-base text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e]"
          />
        </div>

        <!-- Field 2: Valor total -->
        <div>
          <label class="block text-xs font-semibold text-[#1c1c13] dark:text-[#f5f1e1] mb-1.5" for="valor-total-factura">
            Valor total
          </label>
          <div class="h-[54px] px-3.5 bg-white dark:bg-[#1e232a] border border-[#0f766e] dark:border-[#14b8a6] rounded-xl flex items-center gap-2 focus-within:ring-2 focus-within:ring-[#0f766e]/25">
            <span class="font-mono text-lg font-bold text-[#0f766e] dark:text-[#14b8a6] select-none">$</span>
            <input
              id="valor-total-factura"
              v-model.number="newInvoiceForm.totalAmount"
              data-testid="create-invoice-amount-input"
              type="number"
              inputmode="numeric"
              min="1"
              step="100"
              placeholder="0"
              class="w-full bg-transparent border-0 p-0 font-mono text-lg font-bold text-[#1c1c13] dark:text-[#f5f1e1] tabular-nums focus:ring-0 focus:outline-none"
            />
          </div>
        </div>

        <!-- Row 3: Vencimiento & N° Referencia -->
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-semibold text-[#1c1c13] dark:text-[#f5f1e1] mb-1.5" for="vencimiento-factura">
              Vencimiento (opcional)
            </label>
            <input
              id="vencimiento-factura"
              v-model="newInvoiceForm.dueDate"
              data-testid="create-invoice-duedate-input"
              type="date"
              class="w-full h-12 px-3 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm text-[#1c1c13] dark:text-[#f5f1e1] focus:border-[#0f766e] focus:ring-2 focus:ring-[#0f766e]/20 focus:outline-none"
            />
          </div>
          <div>
            <label class="block text-xs font-semibold text-[#1c1c13] dark:text-[#f5f1e1] mb-1.5" for="referencia-factura">
              N° Referencia (opcional)
            </label>
            <input
              id="referencia-factura"
              v-model="newInvoiceForm.invoiceNumber"
              data-testid="create-invoice-ref-input"
              type="text"
              placeholder="Ej. FAC-001"
              class="w-full h-12 px-3 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:border-[#0f766e] focus:ring-2 focus:ring-[#0f766e]/20 focus:outline-none"
            />
          </div>
        </div>
      </div>

      <template #footer>
        <div class="p-4 border-t border-[#e6e3d3] dark:border-[#333c48] grid grid-cols-2 gap-3 bg-[#fdf9e9] dark:bg-[#12161a]">
          <button
            type="button"
            :disabled="isCreatingInvoice"
            @click="showCreateModal = false"
            class="h-12 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] text-sm font-semibold rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="submit-create-invoice-btn"
            :disabled="isCreatingInvoice"
            @click="submitCreateInvoice"
            class="h-12 bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-bold rounded-xl active:scale-95 transition-all cursor-pointer disabled:opacity-60"
          >
            {{ isCreatingInvoice ? 'Guardando...' : 'Guardar Factura' }}
          </button>
        </div>
      </template>
    </BaseModal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { usePayablesStore, type SupplierInvoice } from '@/stores/payables';
import { useSuppliersStore } from '@/stores/suppliers';
import { useCurrencyFormat } from '@/composables/useCurrencyFormat';
import { useNotifications } from '@/composables/useNotifications';
import PayInvoiceModal from '@/components/suppliers/PayInvoiceModal.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import BaseListSkeleton from '@/components/ui/BaseListSkeleton.vue';
import BaseButton from '@/components/ui/BaseButton.vue';
import BaseModal from '@/components/ui/BaseModal.vue';
import { Receipt, Plus, ChevronDown, Check } from 'lucide-vue-next';

const INVOICES_PAGE_SIZE = 50;

const props = withDefaults(defineProps<{
  initialSupplierId?: string;
  highlightedInvoiceId?: string;
  controlsCollapsed?: boolean;
}>(), {
  controlsCollapsed: false,
});

const emit = defineEmits<{
  (e: 'supplier-filter-change', supplierId: string): void;
  (e: 'invoices-mutated'): void;
}>();

const statusOptions = [
  { value: '', label: 'Todas' },
  { value: 'pendiente', label: 'Pendientes' },
  { value: 'vencida', label: 'Vencidas' },
  { value: 'pagada', label: 'Pagadas' },
];

const { formatCurrency } = useCurrencyFormat();
const { showSuccess } = useNotifications();
const authStore = useAuthStore();
const payablesStore = usePayablesStore();
const suppliersStore = useSuppliersStore();

const selectedSupplierId = ref<string>(props.initialSupplierId || '');
const selectedStatus = ref<string>('');
const isSupplierFilterOpen = ref(false);
const isStatusFilterOpen = ref(false);
const isCreateSupplierOpen = ref(false);
const supplierFilterRef = ref<HTMLElement | null>(null);
const statusFilterRef = ref<HTMLElement | null>(null);
const createSupplierRef = ref<HTMLElement | null>(null);

const isPaymentModalOpen = ref(false);
const selectedInvoice = ref<SupplierInvoice | null>(null);
const showCreateModal = ref(false);
const useNewSupplierName = ref(false);
const isCreatingInvoice = ref(false);
const createError = ref<string | null>(null);

const newInvoiceForm = ref({
  supplierId: '',
  supplierName: '',
  totalAmount: null as number | null,
  dueDate: '',
  invoiceNumber: '',
});

const storeId = computed(() => authStore.currentUser?.storeId || authStore.currentStore?.id || '');

const selectedSupplierLabel = computed(() => {
  if (!selectedSupplierId.value) return 'Todos los proveedores';
  const match = suppliersStore.suppliers.find((s) => s.id === selectedSupplierId.value);
  return match?.name || 'Todos los proveedores';
});

const selectedStatusLabel = computed(() => {
  const match = statusOptions.find((o) => o.value === selectedStatus.value);
  return match?.label || 'Todas';
});

const createSelectedSupplierLabel = computed(() => {
  if (!newInvoiceForm.value.supplierId) return 'Selecciona un proveedor';
  const match = suppliersStore.suppliers.find((s) => s.id === newInvoiceForm.value.supplierId);
  return match?.name || 'Selecciona un proveedor';
});

const toggleSupplierFilter = () => {
  isStatusFilterOpen.value = false;
  isSupplierFilterOpen.value = !isSupplierFilterOpen.value;
};

const toggleStatusFilter = () => {
  isSupplierFilterOpen.value = false;
  isStatusFilterOpen.value = !isStatusFilterOpen.value;
};

const selectSupplierFilter = (id: string) => {
  selectedSupplierId.value = id;
  isSupplierFilterOpen.value = false;
};

const selectStatusFilter = (status: string) => {
  selectedStatus.value = status;
  isStatusFilterOpen.value = false;
};

const selectCreateSupplier = (id: string) => {
  newInvoiceForm.value.supplierId = id;
  isCreateSupplierOpen.value = false;
};

const handleOutsideClick = (event: MouseEvent) => {
  const target = event.target as Node;
  if (supplierFilterRef.value && !supplierFilterRef.value.contains(target)) {
    isSupplierFilterOpen.value = false;
  }
  if (statusFilterRef.value && !statusFilterRef.value.contains(target)) {
    isStatusFilterOpen.value = false;
  }
  if (createSupplierRef.value && !createSupplierRef.value.contains(target)) {
    isCreateSupplierOpen.value = false;
  }
};

const loadInvoicesPage = async (reset = true) => {
  if (!storeId.value) return;
  const offset = reset ? 0 : payablesStore.invoices.length;
  await payablesStore.fetchInvoices({
    storeId: storeId.value,
    supplierId: selectedSupplierId.value || undefined,
    status: selectedStatus.value || undefined,
    limit: INVOICES_PAGE_SIZE,
    offset,
    append: !reset,
  });
};

const loadMoreInvoices = async () => {
  await loadInvoicesPage(false);
};

watch(
  () => props.initialSupplierId,
  (nextId) => {
    const normalized = nextId || '';
    if (normalized !== selectedSupplierId.value) {
      selectedSupplierId.value = normalized;
    }
  }
);

watch([selectedSupplierId, selectedStatus], async ([newSup]) => {
  emit('supplier-filter-change', newSup);
  await loadInvoicesPage(true);
});

watch(storeId, async (newId) => {
  if (newId) {
    await loadInvoicesPage(true);
  }
});

onMounted(async () => {
  document.addEventListener('click', handleOutsideClick);
  await loadInvoicesPage(true);
});

onUnmounted(() => {
  document.removeEventListener('click', handleOutsideClick);
});

const filteredInvoices = computed(() => payablesStore.invoices);

const emptyStateMessage = computed(() => {
  if (selectedStatus.value === 'vencida') return 'No tienes facturas vencidas.';
  if (selectedStatus.value === 'pendiente') return 'No tienes facturas pendientes por pagar.';
  if (selectedStatus.value === 'pagada') return 'No hay facturas pagadas registradas aún.';
  return 'No hay facturas registradas en Cuentas por Pagar.';
});

const openPaymentModal = (invoice: SupplierInvoice) => {
  selectedInvoice.value = invoice;
  isPaymentModalOpen.value = true;
};

const closePaymentModal = () => {
  isPaymentModalOpen.value = false;
  selectedInvoice.value = null;
};

const handlePaymentSuccess = async () => {
  await loadInvoicesPage(true);
  emit('invoices-mutated');
};

const openCreateModal = () => {
  createError.value = null;
  isCreateSupplierOpen.value = false;
  useNewSupplierName.value = suppliersStore.suppliers.length === 0;
  newInvoiceForm.value = {
    supplierId: selectedSupplierId.value || '',
    supplierName: '',
    totalAmount: null,
    dueDate: '',
    invoiceNumber: '',
  };
  showCreateModal.value = true;
};

const toggleSupplierInputMode = () => {
  createError.value = null;
  isCreateSupplierOpen.value = false;
  useNewSupplierName.value = !useNewSupplierName.value;
};

const submitCreateInvoice = async () => {
  if (isCreatingInvoice.value) return;
  if (!storeId.value) {
    createError.value = 'No hay tienda activa.';
    return;
  }

  const amount = Number(newInvoiceForm.value.totalAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    createError.value = 'El valor total de la factura debe ser mayor a cero.';
    return;
  }

  if (!useNewSupplierName.value) {
    if (!newInvoiceForm.value.supplierId) {
      createError.value = 'Selecciona un proveedor del catálogo o crea uno nuevo.';
      return;
    }
  } else if (newInvoiceForm.value.supplierName.trim().length < 2) {
    createError.value = 'El nombre del proveedor es obligatorio (mínimo 2 caracteres).';
    return;
  }

  isCreatingInvoice.value = true;
  createError.value = null;

  const result = await payablesStore.createInvoice({
    storeId: storeId.value,
    supplierId: useNewSupplierName.value ? null : newInvoiceForm.value.supplierId,
    supplierName: useNewSupplierName.value ? newInvoiceForm.value.supplierName.trim() : null,
    totalAmount: amount,
    dueDate: newInvoiceForm.value.dueDate || null,
    invoiceNumber: newInvoiceForm.value.invoiceNumber.trim() || null,
  });

  isCreatingInvoice.value = false;

  if (!result.success) {
    createError.value = result.error || 'No se pudo crear la factura.';
    return;
  }

  showSuccess('Factura registrada en Cuentas por Pagar');
  showCreateModal.value = false;
  await loadInvoicesPage(true);
  emit('invoices-mutated');
};
</script>
