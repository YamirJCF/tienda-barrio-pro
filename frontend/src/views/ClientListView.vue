<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useClientsStore } from '../stores/clients';
import { useAuthStore } from '../stores/auth';
import type { Client } from '../types';
import type { ClientDebtFilter, ClientOrderBy } from '../data/repositories/clientRepository';
import BottomNav from '../components/BottomNav.vue';
import ClientFormModal from '../components/ClientFormModal.vue';
import { Decimal } from 'decimal.js';
import BaseButton from '@/components/ui/BaseButton.vue';
import BaseModal from '@/components/ui/BaseModal.vue';
import BaseListSkeleton from '@/components/ui/BaseListSkeleton.vue';
import BaseEmptyState from '@/components/ui/BaseEmptyState.vue';
import {
  ArrowLeft,
  Search,
  Users,
  ChevronRight,
  ChevronDown,
  Plus,
  RefreshCw,
  Loader2,
  SlidersHorizontal
} from 'lucide-vue-next';
import { useCurrencyFormat } from '../composables/useCurrencyFormat';
import { useNotifications } from '../composables/useNotifications';

const PAGE_SIZE = 20;

const router = useRouter();
const route = useRoute();
const clientsStore = useClientsStore();
const authStore = useAuthStore();
const { formatCurrency: rawFormatCurrency } = useCurrencyFormat();
const { showSuccess } = useNotifications();

// State
const searchQuery = ref('');
const initialDebtParam = route?.query?.debt;
const debtFilter = ref<ClientDebtFilter>(
  initialDebtParam === 'with_debt' || initialDebtParam === 'up_to_date' || initialDebtParam === 'all'
    ? initialDebtParam
    : 'all'
);
const orderBy = ref<ClientOrderBy>('name_asc');
const pagedClients = ref<Client[]>([]);
const totalClientsCount = ref(0);
const totalPortfolioDebt = ref<Decimal>(new Decimal(0));
const debtorsCount = ref(0);
const isLoadingPage = ref(false);
const isLoadingMore = ref(false);
const fetchError = ref<string | null>(null);
const showClientModal = ref(false);
const editingClientId = ref<string | undefined>(undefined);
const newlyCreatedId = ref<string | null>(null);

// Política de Cupo Global (Admin-only, migrado desde C7 AdminHubView)
const showGlobalCreditModal = ref(false);
const globalCreditLimit = ref<number>(0);
const isLoadingCreditLimit = ref(false);
const isSavingCreditLimit = ref(false);
const creditLimitError = ref<string | null>(null);
const showOrderMenu = ref(false);

const orderOptions: Array<{ value: ClientOrderBy; label: string }> = [
  { value: 'name_asc', label: 'Nombre A-Z' },
  { value: 'name_desc', label: 'Nombre Z-A' },
  { value: 'balance_desc', label: 'Mayor Deuda' },
  { value: 'balance_asc', label: 'Menor Deuda' },
];

const selectedOrderLabel = computed(
  () => orderOptions.find((o) => o.value === orderBy.value)?.label || 'Nombre A-Z'
);

const closeOrderMenu = () => {
  showOrderMenu.value = false;
};

let fetchSeq = 0;

const storeId = computed(() => authStore.currentUser?.storeId || authStore.currentStore?.id || '');

const loadClients = async (reset: boolean = true) => {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    fetchError.value = 'Sin conexión a internet. La cartera de clientes requiere conexión en línea.';
    isLoadingPage.value = false;
    isLoadingMore.value = false;
    return;
  }
  if (!storeId.value) return;

  const offset = reset ? 0 : pagedClients.value.length;
  const seq = ++fetchSeq;
  if (reset) {
    isLoadingPage.value = true;
    fetchError.value = null;
  } else {
    isLoadingMore.value = true;
  }

  try {
    const result = await clientsStore.fetchClientsPage({
      storeId: storeId.value,
      limit: PAGE_SIZE,
      offset,
      search: searchQuery.value.trim(),
      debtFilter: debtFilter.value,
      orderBy: orderBy.value,
    });
    if (seq !== fetchSeq) return;

    if (reset) {
      pagedClients.value = result.data;
    } else {
      const seen = new Set(pagedClients.value.map((c) => c.id));
      pagedClients.value = [...pagedClients.value, ...result.data.filter((c) => !seen.has(c.id))];
    }
    totalClientsCount.value = result.count;
    totalPortfolioDebt.value = result.totalPortfolioDebt ?? new Decimal(0);
    debtorsCount.value = result.debtorsCount ?? 0;
  } catch (err: any) {
    if (seq !== fetchSeq) return;
    fetchError.value = err?.message || 'No se pudo cargar la cartera de clientes.';
  } finally {
    if (seq === fetchSeq) {
      isLoadingPage.value = false;
      isLoadingMore.value = false;
    }
  }
};

onMounted(async () => {
  if (typeof document !== 'undefined') {
    document.addEventListener('click', closeOrderMenu);
  }
  await loadClients(true);
});

onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', closeOrderMenu);
  }
});

watch([searchQuery, debtFilter, orderBy], () => {
  loadClients(true);
});

// Computed
const filteredClients = computed(() => pagedClients.value);
const hasMore = computed(() => pagedClients.value.length < totalClientsCount.value);
const canManageClients = computed(() => authStore.isAdmin);

const openGlobalCreditModal = async () => {
  if (!canManageClients.value || !storeId.value) return;
  showGlobalCreditModal.value = true;
  isLoadingCreditLimit.value = true;
  creditLimitError.value = null;
  try {
    globalCreditLimit.value = await clientsStore.getDefaultCreditLimit(storeId.value);
  } catch (e: any) {
    creditLimitError.value = e?.message || 'No se pudo cargar el cupo por defecto.';
  } finally {
    isLoadingCreditLimit.value = false;
  }
};

const saveGlobalCreditLimit = async () => {
  if (!storeId.value || isSavingCreditLimit.value) return;
  const numericLimit = Number(globalCreditLimit.value);
  if (!Number.isFinite(numericLimit) || numericLimit < 0) {
    creditLimitError.value = 'El cupo por defecto debe ser mayor o igual a cero.';
    return;
  }

  isSavingCreditLimit.value = true;
  creditLimitError.value = null;
  try {
    const updated = await clientsStore.updateGlobalCreditLimit(storeId.value, numericLimit);
    globalCreditLimit.value = updated;
    showGlobalCreditModal.value = false;
    showSuccess('Cupo global por defecto actualizado (aplica a clientes nuevos)');
  } catch (e: any) {
    creditLimitError.value = e?.message || 'No se pudo guardar el cupo por defecto.';
  } finally {
    isSavingCreditLimit.value = false;
  }
};

const getInitials = (name: string) => {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.substring(0, 2).toUpperCase();
};

const formatCurrency = (val: Decimal | number) => {
  return rawFormatCurrency(val instanceof Decimal ? val.toNumber() : val);
};

const formatCedula = (cedula: string) => {
  return cedula.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};

const goToDashboard = () => {
  router.push('/');
};

const openNewClient = () => {
  editingClientId.value = undefined;
  showClientModal.value = true;
};

const openClientDetail = (clientId: string) => {
  router.push(`/clients/${clientId}`);
};

const handleClientSaved = async (client: { id: string }, action: 'create' | 'update') => {
  showClientModal.value = false;
  await loadClients(true);
  if (action === 'create') {
    newlyCreatedId.value = client.id;
    setTimeout(() => {
      if (newlyCreatedId.value === client.id) {
        newlyCreatedId.value = null;
      }
    }, 3000);
  }
};
</script>

<template>
  <div class="min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#f5f1e1] pb-24 flex flex-col">
    <div class="w-full max-w-md mx-auto flex-1 flex flex-col bg-[#fdf9e9] dark:bg-[#12161a]">
      <!-- 1. Sticky Top Header -->
      <header class="sticky top-0 z-40 bg-[#fdf9e9] dark:bg-[#12161a]">
        <div class="flex justify-between items-center w-full px-4 h-16 border-b border-[#e6e3d3] dark:border-[#333c48]">
          <div class="flex items-center gap-2 min-w-0">
            <button
              type="button"
              @click="goToDashboard"
              aria-label="Volver al Dashboard"
              class="w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-full text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-all cursor-pointer"
            >
              <ArrowLeft :size="22" :stroke-width="1.75" />
            </button>
            <h1 class="text-[20px] leading-7 font-bold text-[#1c1c13] dark:text-[#f5f1e1] tracking-tight truncate">
              Clientes
            </h1>
          </div>

          <button
            v-if="canManageClients"
            type="button"
            data-testid="open-global-credit-modal-btn"
            @click="openGlobalCreditModal"
            class="h-9 min-h-[44px] px-3 rounded-full bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#0f766e] dark:text-[#14b8a6] text-xs font-bold flex items-center gap-1.5 hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal :size="16" />
            <span>Cupo Global</span>
          </button>
        </div>

        <!-- 2. Portfolio Debt Summary Strip -->
        <section
          v-if="!isLoadingPage && !fetchError"
          data-testid="portfolio-total-debt-badge"
          class="bg-[#fdf9e9] dark:bg-[#12161a] border-b border-[#e6e3d3] dark:border-[#333c48] px-4 py-3 flex justify-between items-baseline gap-3"
        >
          <div>
            <p class="text-[11px] leading-[14px] font-semibold uppercase tracking-wider text-[#57534e] dark:text-[#a8a29e]">
              CARTERA POR COBRAR
            </p>
            <p
              class="font-mono font-bold text-[24px] leading-[30px] tabular-nums mt-0.5"
              :class="totalPortfolioDebt.gt(0) ? 'text-[#ba1a1a] dark:text-[#f87171]' : 'text-[#0f766e] dark:text-[#14b8a6]'"
            >
              {{ formatCurrency(totalPortfolioDebt) }}
            </p>
          </div>
          <p class="font-mono text-[12px] leading-[16px] text-[#57534e] dark:text-[#a8a29e] tabular-nums whitespace-nowrap">
            {{ debtorsCount }} con saldo · {{ totalClientsCount }} clientes
          </p>
        </section>

        <!-- 3. Search & Filter Bar -->
        <section class="px-4 py-3 flex flex-col gap-2.5 bg-[#fdf9e9] dark:bg-[#12161a] border-b border-[#e6e3d3]/60 dark:border-[#333c48]/60">
          <div class="relative w-full">
            <Search :size="20" class="text-[#6e7977] dark:text-[#94a3b8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              v-model="searchQuery"
              type="search"
              placeholder="Buscar por nombre o cédula..."
              aria-label="Buscar cliente por nombre o cédula"
              class="w-full h-11 min-h-[44px] pl-10 pr-4 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-sm text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#57534e] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-shadow"
            />
          </div>

          <div class="flex items-center justify-between gap-1.5">
            <div class="flex items-center gap-1" role="group" aria-label="Filtro de estado de deuda">
              <button
                v-for="tab in [
                  { value: 'all', label: 'Todos' },
                  { value: 'with_debt', label: 'Con Deuda' },
                  { value: 'up_to_date', label: 'Al Día' }
                ]"
                :key="tab.value"
                type="button"
                :data-testid="`filter-debt-${tab.value}`"
                :aria-pressed="debtFilter === tab.value"
                @click="debtFilter = tab.value as ClientDebtFilter"
                class="min-h-[44px] px-2.5 rounded-full text-[11px] sm:text-xs font-semibold whitespace-nowrap active:scale-95 transition-all cursor-pointer"
                :class="
                  debtFilter === tab.value
                    ? 'bg-[#0f766e] dark:bg-[#14b8a6] text-white'
                    : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#3e4947] dark:text-[#cbd5e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a]'
                "
              >
                {{ tab.label }}
              </button>
            </div>

            <!-- Custom Sort Dropdown (cero <select> nativo) -->
            <div class="relative shrink-0" @click.stop>
              <button
                type="button"
                data-testid="client-order-select"
                aria-haspopup="listbox"
                :aria-expanded="showOrderMenu"
                aria-label="Ordenar clientes por"
                @click="showOrderMenu = !showOrderMenu"
                class="min-h-[44px] px-2.5 rounded-full bg-[#f2eede] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] text-[11px] sm:text-xs font-semibold flex items-center gap-1 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
              >
                <span>{{ selectedOrderLabel }}</span>
                <ChevronDown :size="13" class="shrink-0 text-[#57534e] dark:text-[#a8a29e]" />
              </button>
              <div
                v-if="showOrderMenu"
                role="listbox"
                aria-label="Ordenar clientes"
                class="absolute right-0 mt-1.5 w-40 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] shadow-lg py-1 z-30"
              >
                <button
                  v-for="opt in orderOptions"
                  :key="opt.value"
                  type="button"
                  role="option"
                  :aria-selected="orderBy === opt.value"
                  @click="orderBy = opt.value; showOrderMenu = false"
                  class="w-full text-left px-3.5 py-2.5 text-xs font-semibold transition-colors cursor-pointer"
                  :class="
                    orderBy === opt.value
                      ? 'text-[#0f766e] dark:text-[#14b8a6] bg-[#f8f4e4] dark:bg-[#29303a]'
                      : 'text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f8f4e4] dark:hover:bg-[#29303a]'
                  "
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </div>
        </section>
      </header>

      <!-- Loading State -->
      <div v-if="isLoadingPage" class="flex-1 px-4 py-4">
        <BaseListSkeleton :count="6" type="detail" />
      </div>

      <!-- Explicit Error State (Regla 3) -->
      <div
        v-else-if="fetchError"
        role="alert"
        data-testid="clients-error-banner"
        class="m-4 p-4 rounded-2xl bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-800 space-y-3"
      >
        <p class="text-sm font-semibold text-[#93000a] dark:text-rose-300">{{ fetchError }}</p>
        <BaseButton size="sm" variant="danger" @click="loadClients(true)">
          <RefreshCw :size="14" class="mr-1.5" />
          Reintentar
        </BaseButton>
      </div>

      <!-- 4. Scrollable Client List (Stitch cda0fced) -->
      <main v-else-if="filteredClients.length > 0" class="flex-1 px-4 pb-4 flex flex-col">
        <div
          v-for="client in filteredClients"
          :key="client.id"
          :data-testid="`client-card-${client.id}`"
          @click="openClientDetail(client.id)"
          class="p-[14px] flex items-center justify-between gap-3 border-b border-[#e6e3d3]/70 dark:border-[#333c48]/70 last:border-b-0 hover:bg-[#f8f4e4] dark:hover:bg-[#1e232a] active:scale-[0.99] transition-all cursor-pointer min-h-[44px]"
          :class="client.id === newlyCreatedId ? 'ring-2 ring-[#0f766e]/40 rounded-xl' : ''"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div
              class="w-11 h-11 rounded-xl bg-[#f2eede] dark:bg-[#1e232a] text-[#0f766e] dark:text-[#14b8a6] text-base font-bold flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              {{ getInitials(client.name) }}
            </div>
            <div class="min-w-0">
              <p class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
                {{ client.name }}
              </p>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <p
              class="font-mono font-bold text-[15px] leading-[20px] tabular-nums"
              :class="client.totalDebt.gt(0) ? 'text-[#ba1a1a] dark:text-[#f87171]' : 'text-[#0f766e] dark:text-[#14b8a6]'"
            >
              {{ client.totalDebt.gt(0) ? '- ' : '' }}{{ formatCurrency(client.totalDebt.abs()) }}
            </p>
            <ChevronRight :size="20" class="text-[#6e7977] dark:text-[#94a3b8] shrink-0" />
          </div>
        </div>

        <button
          v-if="hasMore"
          type="button"
          data-testid="load-more-clients-list-btn"
          :disabled="isLoadingMore"
          @click="loadClients(false)"
          class="mt-3 w-full py-2.5 min-h-[44px] rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-xs font-bold text-[#0f766e] dark:text-[#14b8a6] hover:bg-[#f2eede] dark:hover:bg-[#29303a] flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
        >
          <Loader2 v-if="isLoadingMore" :size="14" class="animate-spin" />
          <span>{{ isLoadingMore ? 'Cargando más...' : `Cargar más (${totalClientsCount - filteredClients.length} restantes)` }}</span>
        </button>
      </main>

      <!-- Empty State -->
      <BaseEmptyState
        v-else
        :title="searchQuery ? 'No se encontraron clientes' : 'Sin clientes registrados'"
        :description="searchQuery ? 'Intenta con otro término de búsqueda' : 'Agrega tu primer cliente para comenzar'"
        :icon="Users"
        :action-label="!searchQuery && canManageClients ? 'Agregar Cliente' : undefined"
        @action="openNewClient"
      />
    </div>

    <!-- 5. FAB -->
    <div class="fixed right-4 bottom-20 z-40">
      <button
        v-if="canManageClients"
        type="button"
        aria-label="Nuevo cliente"
        @click="openNewClient"
        class="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0f766e] hover:bg-[#005c55] text-white shadow-lg transition-all active:scale-95 cursor-pointer"
      >
        <Plus :size="28" :stroke-width="1.75" />
      </button>
    </div>

    <BottomNav />

    <!-- Client Form Modal -->
    <ClientFormModal
      v-model="showClientModal"
      :client-id="editingClientId"
      @saved="handleClientSaved"
    />

    <!-- Política de Cupo Global Modal (Stitch 620e390b — BaseModal variant="dialog" dialogSize="md") -->
    <BaseModal
      v-model="showGlobalCreditModal"
      variant="dialog"
      dialogSize="md"
      title="Cupo Inicial"
      :showCloseButton="true"
    >
      <div class="p-5 space-y-4">
        <p class="text-sm text-[#57534e] dark:text-[#a8a29e]">
          Aplica solo a clientes nuevos.
        </p>

        <div
          v-if="creditLimitError"
          role="alert"
          data-testid="global-credit-limit-error"
          class="p-3 rounded-xl bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-800 text-xs font-semibold text-[#93000a] dark:text-rose-300"
        >
          {{ creditLimitError }}
        </div>

        <div class="space-y-2">
          <label for="default-credit-limit" class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">
            Monto por defecto
          </label>
          <div class="flex items-center h-14 px-4 rounded-xl bg-white dark:bg-[#12161a] border-2 border-[#0f766e] dark:border-[#14b8a6] focus-within:ring-4 focus-within:ring-[#0f766e]/20 transition-all">
            <span class="font-mono font-bold text-[22px] text-[#0f766e] dark:text-[#14b8a6] mr-2 select-none" aria-hidden="true">$</span>
            <input
              id="default-credit-limit"
              v-model.number="globalCreditLimit"
              data-testid="global-credit-limit-input"
              type="number"
              min="0"
              step="1000"
              :disabled="isLoadingCreditLimit || isSavingCreditLimit"
              class="w-full bg-transparent border-0 p-0 font-mono font-bold text-[22px] text-[#1c1c13] dark:text-[#f5f1e1] tabular-nums focus:ring-0 focus:outline-none"
            />
          </div>
        </div>
      </div>

      <template #footer>
        <div class="border-t border-[#e6e3d3] dark:border-[#333c48] p-4 grid grid-cols-2 gap-3">
          <button
            type="button"
            :disabled="isSavingCreditLimit"
            @click="showGlobalCreditModal = false"
            class="h-12 min-h-[44px] rounded-xl bg-white dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48] text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="save-global-credit-limit-btn"
            :disabled="isLoadingCreditLimit || isSavingCreditLimit"
            @click="saveGlobalCreditLimit"
            class="h-12 min-h-[44px] rounded-xl bg-[#0f766e] hover:bg-[#005c55] text-sm font-bold text-white active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
          >
            {{ isSavingCreditLimit ? 'Guardando...' : 'Guardar Cupo' }}
          </button>
        </div>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
