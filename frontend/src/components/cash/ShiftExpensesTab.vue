<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import Decimal from 'decimal.js';
import { Plus, Lock, AlertTriangle, RefreshCw, ChevronDown } from 'lucide-vue-next';
import cashRepository, { type SessionOpexExpense } from '../../data/repositories/cashRepository';
import { useCashRegisterStore } from '../../stores/cashRegister';
import { useAuthStore } from '../../stores/auth';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import { useNotifications } from '../../composables/useNotifications';
import { useAsyncAction } from '../../composables/useAsyncAction';
import { extractRpcErrorCode, extractRpcErrorMessage, stripRpcErrorPrefix } from '../../utils/rpcError';
import BaseButton from '../ui/BaseButton.vue';
import BaseModal from '../ui/BaseModal.vue';
import BaseListSkeleton from '../ui/BaseListSkeleton.vue';
import FormInputCurrency from '../ui/FormInputCurrency.vue';

const props = defineProps<{
  sessionId: string | null;
  isOpen: boolean;
  isHeaderCollapsed?: boolean;
}>();

const emit = defineEmits<{
  (e: 'expense-registered'): void;
  (e: 'scroll-collapse', collapsed: boolean): void;
}>();

const authStore = useAuthStore();
const cashRegisterStore = useCashRegisterStore();
const { formatCurrency } = useCurrencyFormat();
const { showSuccess } = useNotifications();
const { execute: executeExpense, isLoading: isSubmitting } = useAsyncAction();

const expenses = ref<SessionOpexExpense[]>([]);
const totalOpexExpenses = ref(0);
const expenseCount = ref(0);
const isLoading = ref(false);
const loadError = ref<string | null>(null);

// Filtros locales (nunca recalculan KPI total_opex_expenses del servidor)
type CategoryFilter = 'Todas' | 'Servicios' | 'Nomina' | 'Transporte' | 'Mantenimiento' | 'Insumos';
type ChannelFilter = 'all' | 'efectivo' | 'nequi' | 'llave_bre';

const selectedCategoryFilter = ref<CategoryFilter>('Todas');
const selectedChannelFilter = ref<ChannelFilter>('all');
const openDropdown = ref<'category' | 'channel' | null>(null);

const categoryOptions: Array<{ value: CategoryFilter; label: string }> = [
  { value: 'Todas', label: 'Todas' },
  { value: 'Servicios', label: 'Servicios' },
  { value: 'Nomina', label: 'Nómina' },
  { value: 'Transporte', label: 'Transporte' },
  { value: 'Mantenimiento', label: 'Mantenimiento' },
  { value: 'Insumos', label: 'Insumos' },
];

const channelOptions: Array<{ value: ChannelFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'efectivo', label: 'Efectivo' },
  { value: 'nequi', label: 'Nequi' },
  { value: 'llave_bre', label: 'Llave Bre-B' },
];

const selectedCategoryLabel = computed(
  () => categoryOptions.find((o) => o.value === selectedCategoryFilter.value)?.label || 'Todas'
);
const selectedChannelLabel = computed(
  () => channelOptions.find((o) => o.value === selectedChannelFilter.value)?.label || 'Todos'
);

const normalizeCategory = (cat?: string) =>
  (cat || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const filteredExpenses = computed(() => {
  return expenses.value.filter((exp) => {
    const matchCat =
      selectedCategoryFilter.value === 'Todas' ||
      normalizeCategory(exp.category) === normalizeCategory(selectedCategoryFilter.value);
    const matchChan =
      selectedChannelFilter.value === 'all' ||
      (exp.payment_method || 'efectivo') === selectedChannelFilter.value;
    return matchCat && matchChan;
  });
});

const toggleDropdown = (which: 'category' | 'channel') => {
  openDropdown.value = openDropdown.value === which ? null : which;
};

const closeDropdowns = () => {
  openDropdown.value = null;
};

// Smart Sticky scroll behavior
let lastScrollY = 0;
const handleWindowScroll = () => {
  const currentY = window.scrollY || 0;
  if (currentY <= 10) {
    emit('scroll-collapse', false);
  } else if (currentY > lastScrollY + 4 && currentY > 24) {
    emit('scroll-collapse', true);
  } else if (currentY < lastScrollY - 6) {
    emit('scroll-collapse', false);
  }
  lastScrollY = currentY <= 0 ? 0 : currentY;
};

const showAddModal = ref(false);
const submitError = ref<string | null>(null);
const fieldErrors = ref<{ amount: string | null; description: string | null }>({
  amount: null,
  description: null,
});

const newExpense = ref<{
  amount: number;
  description: string;
  category: 'Servicios' | 'Nomina' | 'Transporte' | 'Mantenimiento' | 'Insumos';
  paymentMethod: 'efectivo' | 'nequi' | 'llave_bre';
  voucherRef: string;
}>({
  amount: 0,
  description: '',
  category: 'Servicios',
  paymentMethod: 'efectivo',
  voucherRef: '',
});

// Catálogo OPEX cerrado de 5 categorías (POL-FIN-04 / SDD-026)
const categories: Array<'Servicios' | 'Nomina' | 'Transporte' | 'Mantenimiento' | 'Insumos'> = [
  'Servicios',
  'Nomina',
  'Transporte',
  'Mantenimiento',
  'Insumos',
];

const paymentMethods: Array<{ id: 'efectivo' | 'nequi' | 'llave_bre'; name: string }> = [
  { id: 'efectivo', name: 'Efectivo' },
  { id: 'nequi', name: 'Nequi' },
  { id: 'llave_bre', name: 'Llave Bre-B' },
];

const channelLabel = (method?: string) =>
  paymentMethods.find((pm) => pm.id === method)?.name || 'Efectivo';

const translateExpenseError = (err: unknown): string => {
  const rawMessage = extractRpcErrorMessage(err);
  const code = extractRpcErrorCode(err);

  if (code === 'ADMIN_ONLY_ACTION' || code === '42501') {
    return 'Solo el Administrador puede registrar o consultar gastos de caja.';
  }
  if (code === 'INSUFFICIENT_CHANNEL_FUNDS' || code === 'INSUFFICIENT_FUNDS') {
    return stripRpcErrorPrefix(rawMessage) || 'Fondos insuficientes en el canal seleccionado.';
  }
  if (code === 'SHIFT_EXPIRED_24H' || code === 'SESSION_EXPIRED') {
    return 'El turno superó las 24 horas y debe cerrarse antes de registrar gastos.';
  }
  if (code === 'NO_OPEN_SESSION') {
    return 'No existe un turno de caja abierto para registrar gastos.';
  }
  if (code === 'INVALID_OPEX_CATEGORY') {
    return 'Categoría del gasto no autorizada.';
  }
  return rawMessage || 'No se pudo registrar el gasto de caja.';
};

const loadExpenses = async () => {
  if (!authStore.isAdmin) {
    loadError.value = 'Solo el Administrador puede consultar gastos de caja.';
    expenses.value = [];
    totalOpexExpenses.value = 0;
    expenseCount.value = 0;
    return;
  }

  if (!props.isOpen || !props.sessionId) {
    expenses.value = [];
    totalOpexExpenses.value = 0;
    expenseCount.value = 0;
    loadError.value = null;
    return;
  }

  isLoading.value = true;
  loadError.value = null;

  try {
    const res = await cashRepository.getSessionOpexExpenses(props.sessionId);
    expenses.value = res.data;
    totalOpexExpenses.value = res.total_opex_expenses;
    expenseCount.value = res.count;
  } catch (e: any) {
    loadError.value = translateExpenseError(e);
    expenses.value = [];
    totalOpexExpenses.value = 0;
    expenseCount.value = 0;
  } finally {
    isLoading.value = false;
  }
};

const openModal = () => {
  submitError.value = null;
  fieldErrors.value = { amount: null, description: null };
  newExpense.value = {
    amount: 0,
    description: '',
    category: 'Servicios',
    paymentMethod: 'efectivo',
    voucherRef: '',
  };
  showAddModal.value = true;
};

const validateFields = (): boolean => {
  const amountVal = Number(newExpense.value.amount);
  const descVal = newExpense.value.description.trim();

  fieldErrors.value = {
    amount: !Number.isFinite(amountVal) || amountVal <= 0 ? 'Ingresa un monto positivo mayor a cero.' : null,
    description: descVal.length < 3 ? 'Ingresa un concepto de al menos 3 caracteres.' : null,
  };

  return !fieldErrors.value.amount && !fieldErrors.value.description;
};

const handleSubmit = async () => {
  submitError.value = null;
  if (!validateFields()) {
    return;
  }

  const res = await executeExpense(
    async () => {
      try {
        const opexRes = await cashRegisterStore.registerExpense(
          new Decimal(newExpense.value.amount),
          newExpense.value.description.trim(),
          newExpense.value.category,
          newExpense.value.paymentMethod,
          newExpense.value.paymentMethod !== 'efectivo'
            ? newExpense.value.voucherRef.trim() || undefined
            : undefined
        );

        if (opexRes && typeof opexRes.total_opex_expenses === 'number') {
          expenses.value = opexRes.data;
          totalOpexExpenses.value = opexRes.total_opex_expenses;
          expenseCount.value = opexRes.count;
        } else {
          await loadExpenses();
        }

        showAddModal.value = false;
        showSuccess('Gasto de caja registrado correctamente');
        emit('expense-registered');
        return true;
      } catch (err: any) {
        submitError.value = translateExpenseError(err);
        return false;
      }
    },
    {
      checkConnectivity: true,
      showSuccessToast: false,
      errorMessage: 'Error al registrar el gasto de caja',
    }
  );

  if (res === null && !navigator.onLine) {
    submitError.value = 'Se requiere conexión a internet para registrar gastos de caja.';
  }
};

watch(
  () => [props.sessionId, props.isOpen] as const,
  () => {
    loadExpenses();
  }
);

onMounted(() => {
  loadExpenses();
  if (typeof document !== 'undefined') {
    document.addEventListener('click', closeDropdowns);
  }
  if (typeof window !== 'undefined') {
    lastScrollY = window.scrollY || 0;
    window.addEventListener('scroll', handleWindowScroll, { passive: true });
  }
});

onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', closeDropdowns);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('scroll', handleWindowScroll);
  }
});
</script>

<template>
  <section class="flex-1 flex flex-col justify-between gap-4">
    <div class="flex-1 flex flex-col gap-4">
      <!-- Caja Cerrada (N3) -->
      <div
        v-if="!isOpen || !sessionId"
        data-test="expenses-closed-banner"
        class="bg-[#ffdbca]/60 dark:bg-amber-900/20 border border-[#9d4300]/30 dark:border-amber-700 rounded-2xl p-4 flex items-start gap-3"
      >
        <Lock :size="20" class="text-[#9d4300] dark:text-amber-400 shrink-0 mt-0.5" />
        <div>
          <h3 class="text-sm font-bold text-[#5c2400] dark:text-amber-200">Caja Cerrada</h3>
          <p class="text-xs text-[#783200] dark:text-amber-300 mt-0.5">
            Abre turno para registrar gastos.
          </p>
        </div>
      </div>

      <!-- Loading (Skeleton) -->
      <BaseListSkeleton v-else-if="isLoading" :count="4" type="simple" />

      <!-- Error Persistente N3 + Reintentar -->
      <div
        v-else-if="loadError"
        data-test="expenses-error-banner"
        class="bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-800 rounded-2xl p-4 flex items-center justify-between gap-3"
      >
        <div class="flex items-start gap-3">
          <AlertTriangle :size="20" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
          <p class="text-xs font-medium text-[#93000a] dark:text-rose-200">{{ loadError }}</p>
        </div>
        <BaseButton size="sm" variant="outline" @click="loadExpenses">
          <span class="flex items-center gap-1.5">
            <RefreshCw :size="14" />
            Reintentar
          </span>
        </BaseButton>
      </div>

      <!-- Contenido Autoritativo OPEX (Stitch c2_gastos.html) -->
      <template v-else>
        <!-- Smart Sticky KPI + Dropdown Filters -->
        <div
          class="smart-sticky-block space-y-3"
          :class="{ 'is-collapsed': isHeaderCollapsed }"
        >
          <section aria-label="Resumen de gastos del turno" class="pt-1 flex flex-col gap-0.5">
            <span class="text-[11px] leading-[14px] font-semibold tracking-wider uppercase text-[#57534e] dark:text-[#a8a29e]">
              Gastos del Turno
            </span>
            <span
              data-test="total-opex-expenses"
              class="font-mono tabular-nums text-[26px] leading-[32px] font-bold text-[#ba1a1a] dark:text-[#f87171]"
            >
              {{ formatCurrency(totalOpexExpenses) }}
            </span>
            <span class="font-mono tabular-nums text-[12px] leading-[16px] text-[#57534e] dark:text-[#a8a29e]">
              {{ expenseCount }} {{ expenseCount === 1 ? 'gasto' : 'gastos' }}
            </span>
          </section>

          <!-- 2 Custom Dropdowns (Categoría + Canal, sin <select> nativo) -->
          <section aria-label="Filtros de gastos" class="flex items-center gap-2 flex-wrap">
            <div class="relative" @click.stop>
              <button
                type="button"
                aria-haspopup="listbox"
                :aria-expanded="openDropdown === 'category'"
                data-test="filter-category-btn"
                @click="toggleDropdown('category')"
                class="min-h-[44px] px-3 rounded-full bg-[#f2eede] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] text-xs font-semibold flex items-center gap-1.5 hover:bg-[#ece8d9] dark:hover:bg-[#29303a] transition-colors"
              >
                <span>Categoría: {{ selectedCategoryLabel }}</span>
                <ChevronDown :size="14" class="text-[#57534e] dark:text-[#a8a29e]" />
              </button>
              <ul
                v-if="openDropdown === 'category'"
                role="listbox"
                aria-label="Categoría"
                data-test="filter-category-menu"
                class="absolute left-0 mt-1 w-48 py-1 rounded-xl bg-[#fdf9e9] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] shadow-md z-30"
              >
                <li
                  v-for="opt in categoryOptions"
                  :key="opt.value"
                  role="option"
                  :aria-selected="selectedCategoryFilter === opt.value"
                  @click="selectedCategoryFilter = opt.value; openDropdown = null"
                  class="px-3 py-2.5 text-xs cursor-pointer transition-colors"
                  :class="
                    selectedCategoryFilter === opt.value
                      ? 'font-semibold text-[#0f766e] dark:text-[#14b8a6] bg-[#f2eede] dark:bg-[#29303a]'
                      : 'font-medium text-[#57534e] dark:text-[#cbd5e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'
                  "
                >
                  {{ opt.label }}
                </li>
              </ul>
            </div>

            <div class="relative" @click.stop>
              <button
                type="button"
                aria-haspopup="listbox"
                :aria-expanded="openDropdown === 'channel'"
                data-test="filter-channel-btn"
                @click="toggleDropdown('channel')"
                class="min-h-[44px] px-3 rounded-full bg-[#f2eede] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] text-xs font-semibold flex items-center gap-1.5 hover:bg-[#ece8d9] dark:hover:bg-[#29303a] transition-colors"
              >
                <span>Canal: {{ selectedChannelLabel }}</span>
                <ChevronDown :size="14" class="text-[#57534e] dark:text-[#a8a29e]" />
              </button>
              <ul
                v-if="openDropdown === 'channel'"
                role="listbox"
                aria-label="Canal"
                data-test="filter-channel-menu"
                class="absolute left-0 mt-1 w-44 py-1 rounded-xl bg-[#fdf9e9] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] shadow-md z-30"
              >
                <li
                  v-for="opt in channelOptions"
                  :key="opt.value"
                  role="option"
                  :aria-selected="selectedChannelFilter === opt.value"
                  @click="selectedChannelFilter = opt.value; openDropdown = null"
                  class="px-3 py-2.5 text-xs cursor-pointer transition-colors"
                  :class="
                    selectedChannelFilter === opt.value
                      ? 'font-semibold text-[#0f766e] dark:text-[#14b8a6] bg-[#f2eede] dark:bg-[#29303a]'
                      : 'font-medium text-[#57534e] dark:text-[#cbd5e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'
                  "
                >
                  {{ opt.label }}
                </li>
              </ul>
            </div>
          </section>
        </div>

        <!-- Empty State (texto libre centrado verticalmente) -->
        <div
          v-if="expenses.length === 0"
          class="flex-1 flex items-center justify-center p-6 text-center"
        >
          <p class="text-sm text-[#6e7977] dark:text-[#94a3b8]">
            Sin gastos en este turno
          </p>
        </div>

        <!-- Filtered Empty State -->
        <div
          v-else-if="filteredExpenses.length === 0"
          class="flex-1 flex items-center justify-center p-6 text-center"
        >
          <p class="text-sm text-[#6e7977] dark:text-[#94a3b8]">
            No hay gastos registrados para este filtro.
          </p>
        </div>

        <!-- Lista OPEX -->
        <div v-else class="flex flex-col gap-2.5 pb-2">
          <article
            v-for="expense in filteredExpenses"
            :key="expense.id"
            class="p-[14px] rounded-xl bg-[#ffffff] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] flex justify-between items-start gap-3"
          >
            <div class="flex flex-col gap-1.5 w-full min-w-0">
              <div class="flex justify-between items-start gap-3">
                <h2 class="text-[15px] leading-snug font-bold text-[#1c1c13] dark:text-[#f5f1e1] break-words">
                  {{ expense.description }}
                </h2>
                <span class="font-mono tabular-nums text-[15px] leading-[22px] font-bold text-[#ba1a1a] dark:text-[#f87171] whitespace-nowrap shrink-0">
                  - {{ formatCurrency(expense.amount) }}
                </span>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="px-2 py-0.5 rounded-md bg-[#f2eede] dark:bg-[#29303a] text-[#3e4947] dark:text-[#cbd5e1] text-[11px] font-semibold uppercase">
                  {{ expense.category }}
                </span>
                <span class="px-2 py-0.5 rounded-md bg-[#9cf2e8]/40 dark:bg-[#0f766e]/30 text-[#0f766e] dark:text-[#80d5cb] text-[11px] font-semibold">
                  {{ channelLabel(expense.payment_method) }}
                </span>
                <span
                  v-if="expense.voucher_ref"
                  class="px-2 py-0.5 rounded-md bg-[#f2eede] dark:bg-[#29303a] font-mono text-[11px] text-[#57534e] dark:text-[#a8a29e]"
                >
                  Ref: {{ expense.voucher_ref }}
                </span>
                <span class="text-xs text-[#57534e] dark:text-[#a8a29e]">
                  {{ expense.actor_name }} ·
                  {{ new Date(expense.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) }}
                </span>
              </div>
            </div>
          </article>
        </div>
      </template>
    </div>

    <!-- Fixed Bottom Action Bar (Stitch c2_gastos.html) -->
    <div
      v-if="isOpen && sessionId && !isLoading && !loadError"
      class="sticky bottom-0 z-20 -mx-4 px-4 py-3 bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#333c48]"
    >
      <button
        type="button"
        data-test="btn-register-expense"
        @click="openModal"
        class="w-full min-h-[48px] rounded-xl bg-[#ba1a1a] hover:bg-[#93000a] text-white text-sm font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
      >
        <Plus :size="18" />
        <span>Nuevo Gasto</span>
      </button>
    </div>

    <!-- Hoja Transaccional Arquetipo D (BaseModal variant="sheet") -->
    <BaseModal
      v-model="showAddModal"
      variant="sheet"
      title="Nuevo Gasto"
      :show-close-button="true"
      data-test="expense-create-modal"
    >
      <div class="px-5 pb-6 flex flex-col gap-4">
        <div
          v-if="submitError"
          data-test="expense-submit-error"
          class="rounded-xl border border-[#ba1a1a]/30 dark:border-rose-700 bg-[#ffdad6]/50 dark:bg-rose-950/30 p-3 flex items-start gap-2.5 text-xs text-[#93000a] dark:text-rose-200"
        >
          <AlertTriangle :size="16" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
          <span>{{ submitError }}</span>
        </div>

        <!-- MONTO (borde inferior Stitch) -->
        <div class="flex flex-col gap-1">
          <label class="text-[11px] font-semibold text-[#6e7977] dark:text-[#94a3b8] tracking-wider uppercase">
            MONTO
          </label>
          <div class="border-b-2 transition-colors" :class="fieldErrors.amount ? 'border-[#ba1a1a]' : 'border-[#0f766e] dark:border-[#14b8a6]'">
            <FormInputCurrency
              v-model="newExpense.amount"
              placeholder="0"
              class="w-full h-12 px-0 bg-transparent border-0 text-[#1c1c13] dark:text-[#f5f1e1] font-mono tabular-nums text-lg font-bold focus:outline-none focus:ring-0"
              :autofocus="true"
              @update:modelValue="fieldErrors.amount = null"
            />
          </div>
          <p v-if="fieldErrors.amount" data-test="error-expense-amount" class="mt-0.5 text-xs text-[#ba1a1a] dark:text-rose-400">
            {{ fieldErrors.amount }}
          </p>
        </div>

        <!-- Concepto (borde inferior Stitch) -->
        <div class="flex flex-col gap-1">
          <label for="expense-description" class="text-xs font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">
            Concepto
          </label>
          <input
            id="expense-description"
            v-model="newExpense.description"
            type="text"
            placeholder="Ej. Pago recibo de energía eléctrica"
            @input="fieldErrors.description = null"
            class="w-full h-11 px-0 bg-transparent border-0 border-b text-sm text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977]/70 focus:outline-none transition-colors"
            :class="fieldErrors.description ? 'border-[#ba1a1a]' : 'border-[#e6e3d3] dark:border-[#333c48] focus:border-[#0f766e] dark:focus:border-[#14b8a6]'"
          />
          <p
            v-if="fieldErrors.description"
            id="expense-description-error"
            class="mt-0.5 text-xs text-[#ba1a1a] dark:text-rose-400"
          >
            {{ fieldErrors.description }}
          </p>
        </div>

        <!-- MEDIO DE PAGO (underline tabs Stitch) -->
        <div class="flex flex-col gap-1.5">
          <span class="text-[11px] font-semibold text-[#6e7977] dark:text-[#94a3b8] tracking-wider uppercase">
            MEDIO DE PAGO
          </span>
          <div class="flex flex-wrap gap-3">
            <button
              v-for="pm in paymentMethods"
              :key="pm.id"
              type="button"
              @click="newExpense.paymentMethod = pm.id"
              class="py-1.5 px-1 text-xs border-b-2 transition-colors min-h-[44px]"
              :class="
                newExpense.paymentMethod === pm.id
                  ? 'font-semibold text-[#0f766e] dark:text-[#14b8a6] border-[#0f766e] dark:border-[#14b8a6]'
                  : 'font-medium text-[#3e4947] dark:text-[#a8a29e] border-transparent hover:text-[#1c1c13] dark:hover:text-[#f5f1e1]'
              "
            >
              {{ pm.name }}
            </button>
          </div>
        </div>

        <!-- Referencia condicional (Nequi / Llave Bre-B) con mismo estilo borde inferior -->
        <div v-if="newExpense.paymentMethod !== 'efectivo'" class="flex flex-col gap-1">
          <label for="expense-voucher-ref" class="text-xs font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">
            Referencia (opcional)
          </label>
          <input
            id="expense-voucher-ref"
            v-model="newExpense.voucherRef"
            type="text"
            placeholder="Ej. Comprobante Nequi #4821"
            class="w-full h-11 px-0 bg-transparent border-0 border-b border-[#e6e3d3] dark:border-[#333c48] text-sm font-mono text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977]/70 focus:outline-none focus:border-[#0f766e] dark:focus:border-[#14b8a6] transition-colors"
          />
        </div>

        <!-- CATEGORÍA DEL GASTO (underline tabs Stitch) -->
        <div class="flex flex-col gap-1.5">
          <span class="text-[11px] font-semibold text-[#6e7977] dark:text-[#94a3b8] tracking-wider uppercase">
            CATEGORÍA DEL GASTO
          </span>
          <div class="flex flex-wrap gap-3">
            <button
              v-for="cat in categories"
              :key="cat"
              type="button"
              @click="newExpense.category = cat"
              class="py-1.5 px-1 text-xs border-b-2 transition-colors min-h-[44px]"
              :class="
                newExpense.category === cat
                  ? 'font-semibold text-[#0f766e] dark:text-[#14b8a6] border-[#0f766e] dark:border-[#14b8a6]'
                  : 'font-medium text-[#3e4947] dark:text-[#a8a29e] border-transparent hover:text-[#1c1c13] dark:hover:text-[#f5f1e1]'
              "
            >
              {{ cat }}
            </button>
          </div>
        </div>

        <BaseButton
          type="button"
          variant="danger"
          class="w-full h-12 mt-1 rounded-xl bg-[#ba1a1a] hover:bg-[#93000a] text-white font-bold tracking-wide uppercase"
          data-test="btn-confirm-expense"
          :disabled="isSubmitting"
          :loading="isSubmitting"
          @click="handleSubmit"
        >
          CONFIRMAR GASTO
        </BaseButton>
      </div>
    </BaseModal>
  </section>
</template>

<style scoped>
.smart-sticky-block {
  max-height: 240px;
  opacity: 1;
  transition: max-height 280ms cubic-bezier(0.4, 0, 0.2, 1), opacity 220ms ease;
}
.smart-sticky-block.is-collapsed {
  max-height: 0;
  opacity: 0;
  overflow: hidden;
  pointer-events: none;
}
</style>
