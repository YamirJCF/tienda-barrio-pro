<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useClientsStore } from '../stores/clients';
import { useAuthStore } from '../stores/auth';
import { useCashRegisterStore } from '../stores/cashRegister';
import { type ClientTransaction } from '../types';
import type { ClientStatement, ClientStatementMovement } from '../data/repositories/clientRepository';
import { Decimal } from 'decimal.js';
import BaseModal from '../components/ui/BaseModal.vue';
import BaseButton from '../components/ui/BaseButton.vue';
import BaseListSkeleton from '../components/ui/BaseListSkeleton.vue';
import ClientFormModal from '../components/ClientFormModal.vue';
import {
  MoreVertical,
  Trash2,
  Receipt,
  Banknote,
  ShoppingCart,
  Plus,
  AlertTriangle,
  ArrowLeft,
  Pencil,
  Smartphone,
  CreditCard,
  Download,
  RefreshCw,
  Info
} from 'lucide-vue-next';
import { useCurrencyFormat } from '../composables/useCurrencyFormat';
import { useNotifications } from '../composables/useNotifications';

const router = useRouter();
const route = useRoute();
const clientsStore = useClientsStore();
const authStore = useAuthStore();
const cashRegisterStore = useCashRegisterStore();
const isAdmin = computed(() => authStore.isAdmin);
const canOperateFiado = computed(() => authStore.canFiar || authStore.isAdmin);
const { formatCurrency: rawFormatCurrency } = useCurrencyFormat();
const { showSuccess } = useNotifications();

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  efectivo: 'Abono Efectivo',
  nequi: 'Abono Nequi',
  llave_bre: 'Abono Llave Bre-B',
};

// State
const paymentAmount = ref('');
const paymentMethod = ref('efectivo');
const showPaymentModal = ref(false);
const isSubmittingPayment = ref(false);
const isSyncingCash = ref(false);
const cashSyncError = ref<string | null>(null);
const paymentSubmitError = ref<string | null>(null);
const showOptionsMenu = ref(false);
const showDeleteConfirm = ref(false);
const deleteError = ref<string | null>(null);
const showDebtAlert = ref(false);
const showEditModal = ref(false);
const isDeleting = ref(false);
const isLoadingStatement = ref(false);
const statementError = ref('');
const statementData = ref<ClientStatement | null>(null);
let statementSeq = 0;

// Get client ID from route
const clientId = computed(() => String(route.params.id));

const matchedStatementClient = computed(() =>
  statementData.value?.client?.id === clientId.value ? statementData.value.client : null
);

const client = computed(
  () => matchedStatementClient.value || clientsStore.getClientById(clientId.value) || null
);

const transactions = ref<(ClientTransaction | ClientStatementMovement)[]>([]);

const loadStatement = async (id: string) => {
  if (!id) return;
  const seq = ++statementSeq;
  if (statementData.value?.client?.id !== id) {
    statementData.value = null;
    transactions.value = [];
  }
  isLoadingStatement.value = true;
  statementError.value = '';
  try {
    if (typeof clientsStore.getClientStatement === 'function') {
      const stmt = await clientsStore.getClientStatement(id, 200, 0);
      if (seq !== statementSeq || id !== clientId.value) return;
      statementData.value = stmt;
      transactions.value = stmt.movements;
    } else {
      const txs = await clientsStore.getClientTransactions(id);
      if (seq !== statementSeq || id !== clientId.value) return;
      statementData.value = null;
      transactions.value = txs;
    }
  } catch (err: any) {
    if (seq !== statementSeq || id !== clientId.value) return;
    statementError.value =
      err?.message || 'No se pudo consultar el estado de cuenta en el servidor.';
  } finally {
    if (seq === statementSeq) {
      isLoadingStatement.value = false;
    }
  }
};

watch(clientId, async (newId) => {
  if (newId) {
    await loadStatement(newId);
  }
}, { immediate: true });

type ClientDatePreset = 'today' | 'week' | 'month' | 'all';
const dateFilter = ref<ClientDatePreset>('all');

const filteredTransactions = computed(() => {
  if (dateFilter.value === 'all') return transactions.value;

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  return transactions.value.filter((tx) => {
    const txTime = new Date(tx.date).getTime();
    switch (dateFilter.value) {
      case 'today': return txTime >= todayStart;
      case 'week': return txTime >= todayStart - 7 * 24 * 60 * 60 * 1000;
      case 'month': return txTime >= todayStart - 30 * 24 * 60 * 60 * 1000;
      default: return true;
    }
  });
});

const availableCredit = computed(
  () => matchedStatementClient.value?.creditAvailable ?? clientsStore.getAvailableCredit(clientId.value)
);

const creditUsagePercent = computed(() => {
  if (!client.value || !client.value.creditLimit || client.value.creditLimit.isZero()) return 0;
  return client.value.totalDebt.div(client.value.creditLimit).times(100).toNumber();
});

const creditBarColorClass = computed(() => {
  if (creditUsagePercent.value >= 100) return 'bg-[#ba1a1a] dark:bg-rose-500';
  if (creditUsagePercent.value >= 80) return 'bg-[#9d4300] dark:bg-amber-500';
  return 'bg-[#0f766e] dark:bg-[#14b8a6]';
});

const parsedPaymentAmount = computed(() => {
  const num = Number(paymentAmount.value);
  if (!paymentAmount.value || !Number.isFinite(num)) return new Decimal(0);
  return new Decimal(num);
});

const isPositivePayment = computed(() => parsedPaymentAmount.value.gt(0));

const isOverpayment = computed(() => {
  if (!client.value || !isPositivePayment.value) return false;
  return parsedPaymentAmount.value.gt(client.value.totalDebt);
});

const canConfirmPayment = computed(() => {
  if (!client.value) return false;
  if (!isPositivePayment.value || isOverpayment.value) return false;
  if (isSubmittingPayment.value || isSyncingCash.value || Boolean(cashSyncError.value)) return false;
  if (!cashRegisterStore.isOpen || cashRegisterStore.isStaleSession) return false;
  return true;
});

// Methods
const formatCurrency = (val: Decimal | number) => {
  return rawFormatCurrency(val instanceof Decimal ? val.toNumber() : val);
};

const formatCedula = (cedula: string) => {
  return cedula.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};

const formatDate = (dateStr: string) => {
  const date = new Date(dateStr);
  const day = date.getDate();
  const months = [
    'Ene',
    'Feb',
    'Mar',
    'Abr',
    'May',
    'Jun',
    'Jul',
    'Ago',
    'Sep',
    'Oct',
    'Nov',
    'Dic',
  ];
  const month = months[date.getMonth()];
  const hours = date.getHours();
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 || 12;
  return `${day} ${month}, ${hour12}:${minutes} ${ampm}`;
};

const goBack = () => {
  if (route.query?.from === 'pos') {
    router.push({ path: '/pos', query: { checkoutClientId: clientId.value } });
    return;
  }
  router.push('/clients');
};

const toggleOptionsMenu = () => {
  showOptionsMenu.value = !showOptionsMenu.value;
};

const closeOptionsMenu = () => {
  showOptionsMenu.value = false;
};

const confirmDelete = () => {
  showOptionsMenu.value = false;
  deleteError.value = null;

  if (client.value && client.value.totalDebt.gt(0)) {
    showDebtAlert.value = true;
    return;
  }

  showDeleteConfirm.value = true;
};

const deleteClient = async () => {
  if (isDeleting.value) return;
  isDeleting.value = true;
  deleteError.value = null;
  try {
    const result = await clientsStore.deleteClient(clientId.value);
    if (!result?.success) {
      if (result?.code === 'CLIENT_HAS_DEBT' || result?.code === 'DEBT_PENDING') {
        showDeleteConfirm.value = false;
        showDebtAlert.value = true;
      } else {
        deleteError.value = result?.error || 'No se pudo eliminar el cliente.';
      }
      return;
    }
    showDeleteConfirm.value = false;
    showSuccess('Cliente eliminado correctamente');
    router.push('/clients');
  } catch (err: any) {
    deleteError.value = err?.message || 'Error inesperado al eliminar el cliente.';
  } finally {
    isDeleting.value = false;
  }
};

const exportStatementCsv = () => {
  if (!client.value) return;
  const activeClient = statementData.value?.client || client.value;
  const rows = filteredTransactions.value;
  const escapeCsv = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;

  const lines: string[] = [
    ['Estado de Cuenta - Cliente Fiado', activeClient.name].map(escapeCsv).join(','),
    ['Documento / C.C.', activeClient.cc].map(escapeCsv).join(','),
    ['Saldo Pendiente', activeClient.totalDebt.toString()].map(escapeCsv).join(','),
    ['Cupo Autorizado', (activeClient.creditLimit || new Decimal(0)).toString()].map(escapeCsv).join(','),
    ['Generado (Servidor)', statementData.value?.generatedAt || new Date().toISOString()].map(escapeCsv).join(','),
    '',
    ['Fecha', 'Tipo', 'Detalle', 'Monto', 'Saldo Anterior', 'Saldo Nuevo'].map(escapeCsv).join(','),
  ];

  for (const tx of rows as any[]) {
    lines.push(
      [
        tx.date,
        tx.type === 'payment' ? 'Pago / Ajuste' : 'Compra Fiada',
        tx.description,
        tx.amount instanceof Decimal ? tx.amount.toString() : String(tx.amount),
        tx.previousBalance instanceof Decimal ? tx.previousBalance.toString() : '',
        tx.newBalance instanceof Decimal ? tx.newBalance.toString() : '',
      ]
        .map(escapeCsv)
        .join(',')
    );
  }

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `estado-cuenta-${activeClient.cc}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  showSuccess('Estado de cuenta exportado');
};

const syncCashForPayment = async () => {
  cashSyncError.value = null;
  const storeId = authStore.currentStore?.id || authStore.currentUser?.storeId;
  if (!storeId || typeof (cashRegisterStore as any).syncFromBackend !== 'function') {
    return;
  }
  isSyncingCash.value = true;
  try {
    await (cashRegisterStore as any).syncFromBackend(storeId, { throwOnError: true });
  } catch (err: any) {
    cashSyncError.value = err?.message || 'No se pudo verificar el estado real de caja en el servidor.';
  } finally {
    isSyncingCash.value = false;
  }
};

const openPaymentModal = async () => {
  paymentSubmitError.value = null;
  showPaymentModal.value = true;
  await syncCashForPayment();
};

const fillTotalBalance = () => {
  if (!client.value) return;
  paymentAmount.value = client.value.totalDebt.toString();
  paymentSubmitError.value = null;
};

const registerPayment = async () => {
  if (!canConfirmPayment.value || !client.value) return;

  isSubmittingPayment.value = true;
  paymentSubmitError.value = null;
  try {
    const paymentLabel = PAYMENT_METHOD_LABELS[paymentMethod.value] || 'Abono';
    await clientsStore.registerPayment(
      clientId.value,
      parsedPaymentAmount.value,
      paymentLabel,
      paymentMethod.value
    );
    showSuccess('Abono registrado exitosamente');
    paymentAmount.value = '';
    paymentMethod.value = 'efectivo';
    showPaymentModal.value = false;
    await loadStatement(clientId.value);
  } catch (err: any) {
    paymentSubmitError.value = err?.message || 'Error al registrar el abono';
  } finally {
    isSubmittingPayment.value = false;
  }
};

const handleClientEdited = async () => {
  showEditModal.value = false;
  await loadStatement(clientId.value);
};
</script>

<template>
  <div class="min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#f5f1e1] pb-28 flex flex-col">
    <div class="w-full max-w-md mx-auto min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] flex flex-col relative">
      <!-- Loading Inicial en Frío / Deep-Link sin caché previa -->
      <div v-if="isLoadingStatement && !client" data-testid="client-detail-loading" class="p-4 space-y-4">
        <div class="flex items-center gap-3">
          <button
            type="button"
            @click="goBack"
            aria-label="Volver"
            class="w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-full text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#1e232a]"
          >
            <ArrowLeft :size="24" :stroke-width="1.75" />
          </button>
          <div class="h-6 w-48 rounded-lg bg-[#e6e3d3] dark:bg-[#1e232a] animate-pulse"></div>
        </div>
        <BaseListSkeleton :count="4" type="detail" />
      </div>

      <!-- Error Fail-Closed en Carga en Frío -->
      <div
        v-else-if="statementError && !client"
        role="alert"
        data-testid="client-detail-error-card"
        class="m-4 p-5 rounded-2xl bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-800 space-y-3"
      >
        <div class="flex items-start gap-2.5">
          <AlertTriangle :size="20" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
          <p class="text-sm font-semibold text-[#93000a] dark:text-rose-200">{{ statementError }}</p>
        </div>
        <div class="flex gap-2">
          <BaseButton type="button" size="sm" variant="secondary" @click="goBack">
            Volver
          </BaseButton>
          <BaseButton type="button" size="sm" variant="danger" @click="loadStatement(clientId)">
            <RefreshCw :size="14" class="mr-1.5" />
            Reintentar
          </BaseButton>
        </div>
      </div>

      <!-- Hero Header Section (Stitch ce697e96 — Mostrador Cálido + .dark) -->
      <header
        v-else-if="client"
        data-testid="client-detail-hero"
        class="bg-[#fdf9e9] dark:bg-[#12161a] border-b border-[#e6e3d3] dark:border-[#333c48] px-5 pt-4 pb-6 relative z-10"
      >
        <!-- Navigation -->
        <nav class="flex justify-between items-center w-full h-11 relative">
          <button
            type="button"
            @click="goBack"
            aria-label="Volver"
            class="w-[44px] h-[44px] min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-full text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-all cursor-pointer"
          >
            <ArrowLeft :size="24" :stroke-width="1.75" />
          </button>

          <div class="relative">
            <button
              v-if="isAdmin || canOperateFiado"
              type="button"
              @click="toggleOptionsMenu"
              :aria-label="isAdmin ? 'Opciones' : 'Más opciones'"
              aria-haspopup="menu"
              :aria-expanded="showOptionsMenu"
              class="w-[44px] h-[44px] min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-all cursor-pointer"
            >
              <MoreVertical :size="22" :stroke-width="1.75" />
            </button>

            <!-- Dropdown Menu (Editar / Exportar CSV / Eliminar) -->
            <div
              v-if="showOptionsMenu"
              role="menu"
              class="absolute right-0 top-12 bg-white dark:bg-[#1e232a] rounded-xl shadow-xl border border-[#e6e3d3] dark:border-[#333c48] overflow-hidden min-w-[190px] z-50"
            >
              <button
                v-if="isAdmin"
                type="button"
                role="menuitem"
                @click="showEditModal = true; closeOptionsMenu()"
                class="w-full px-4 py-3 flex items-center gap-3 text-sm text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f8f4e4] dark:hover:bg-[#29303a] transition-colors text-left cursor-pointer"
              >
                <Pencil :size="18" :stroke-width="1.75" />
                <span class="font-medium">Editar cliente</span>
              </button>
              <button
                v-if="client && canOperateFiado"
                type="button"
                role="menuitem"
                data-testid="export-client-csv-btn"
                :disabled="isLoadingStatement"
                @click="exportStatementCsv(); closeOptionsMenu()"
                class="w-full px-4 py-3 flex items-center gap-3 text-sm text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f8f4e4] dark:hover:bg-[#29303a] transition-colors text-left cursor-pointer disabled:opacity-50"
              >
                <Download :size="18" :stroke-width="1.75" />
                <span class="font-medium">Exportar CSV</span>
              </button>
              <button
                v-if="isAdmin"
                type="button"
                role="menuitem"
                @click="confirmDelete"
                class="w-full px-4 py-3 flex items-center gap-3 text-sm text-[#ba1a1a] dark:text-rose-400 hover:bg-[#ffdad6]/40 dark:hover:bg-rose-950/30 transition-colors text-left cursor-pointer"
              >
                <Trash2 :size="18" :stroke-width="1.75" />
                <span class="font-medium">Eliminar cliente</span>
              </button>
            </div>
          </div>

          <div v-if="showOptionsMenu" class="fixed inset-0 z-40" @click="closeOptionsMenu"></div>
        </nav>

        <!-- Client Info -->
        <div class="flex flex-col items-center text-center mt-1">
          <h1 class="text-[20px] leading-[26px] font-bold text-[#1c1c13] dark:text-[#f5f1e1]">{{ client.name }}</h1>
          <p class="font-mono text-[13px] leading-[18px] mt-0.5 tabular-nums text-[#57534e] dark:text-[#a8a29e]">
            C.C. {{ formatCedula(client.cc) }}
          </p>
        </div>

        <!-- Gigantic Balance -->
        <div class="flex flex-col items-center text-center mt-5">
          <span
            class="text-[11px] font-bold tracking-wider uppercase"
            :class="client.totalDebt.gt(0) ? 'text-[#ba1a1a] dark:text-[#f87171]' : 'text-[#0f766e] dark:text-[#14b8a6]'"
          >
            SALDO PENDIENTE
          </span>
          <div class="font-mono text-[44px] leading-[50px] font-bold text-[#1c1c13] dark:text-[#f5f1e1] tabular-nums mt-1 tracking-tight">
            {{ formatCurrency(client.totalDebt) }}
          </div>
        </div>

        <!-- Credit Limit Progress Bar (limpia sin tarjeta anidada) -->
        <div class="mt-5">
          <div class="flex items-center justify-between">
            <span class="text-[13px] font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">Cupo de Crédito</span>
            <span class="font-mono text-[12px] font-bold text-[#0f766e] dark:text-[#14b8a6] tabular-nums">
              Disponibles: {{ formatCurrency(availableCredit) }}
            </span>
          </div>
          <div
            class="w-full h-[10px] bg-[#f2eede] dark:bg-[#29303a] rounded-full overflow-hidden mt-2.5"
            role="progressbar"
            aria-label="Uso del cupo de crédito"
            :aria-valuenow="client.totalDebt.toNumber()"
            aria-valuemin="0"
            :aria-valuemax="(client.creditLimit ?? new Decimal(0)).toNumber()"
          >
            <div
              class="h-full rounded-full transition-all"
              :class="creditBarColorClass"
              :style="{ width: `${Math.min(creditUsagePercent, 100)}%` }"
            ></div>
          </div>
          <div class="flex items-center justify-between mt-2.5 font-mono text-[11px] tabular-nums text-[#57534e] dark:text-[#a8a29e]">
            <span>Uso: {{ formatCurrency(client.totalDebt) }}</span>
            <span>Total: {{ formatCurrency(client.creditLimit ?? 0) }}</span>
          </div>
        </div>
      </header>

      <!-- Main Content: Transaction History -->
      <main v-if="client || !statementError" class="flex-1 px-4 pt-5 pb-28 flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <h2 class="text-[17px] font-bold text-[#1c1c13] dark:text-[#f5f1e1]">Movimientos</h2>
        </div>

        <!-- Loading Skeleton -->
        <div v-if="isLoadingStatement" class="px-1">
          <BaseListSkeleton :count="3" type="simple" />
        </div>

        <!-- Statement Error (No Silent Fallback) -->
        <div
          v-else-if="statementError"
          role="alert"
          class="p-4 rounded-xl bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-800 space-y-2.5"
        >
          <p class="text-xs sm:text-sm text-[#93000a] dark:text-rose-200 font-medium">
            {{ statementError }}
          </p>
          <button
            type="button"
            @click="loadStatement(clientId)"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ba1a1a] text-white text-xs font-semibold hover:bg-[#93000a] active:scale-95 cursor-pointer"
          >
            <RefreshCw :size="13" />
            Reintentar
          </button>
        </div>

        <!-- Filters -->
        <div v-else class="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          <button
            v-for="preset in [
              { label: 'Todos', value: 'all' },
              { label: 'Hoy', value: 'today' },
              { label: 'Semana', value: 'week' },
              { label: 'Mes', value: 'month' }
            ]"
            :key="preset.value"
            type="button"
            :aria-pressed="dateFilter === preset.value"
            @click="dateFilter = preset.value as ClientDatePreset"
            class="h-[34px] min-h-[44px] px-4 rounded-full text-[13px] font-semibold whitespace-nowrap transition-all cursor-pointer"
            :class="
              dateFilter === preset.value
                ? 'bg-[#0f766e] dark:bg-[#14b8a6] text-white border border-[#0f766e] dark:border-[#14b8a6]'
                : 'bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#cbd5e1] border border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#f8f4e4] dark:hover:bg-[#29303a]'
            "
          >
            {{ preset.label }}
          </button>
        </div>

        <!-- Empty State -->
        <div v-if="!isLoadingStatement && !statementError && filteredTransactions.length === 0" class="flex flex-col items-center py-12 text-center">
          <div class="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#f2eede] dark:bg-[#1e232a] text-[#6e7977] dark:text-[#94a3b8] mb-4">
            <Receipt :size="32" :stroke-width="1.5" />
          </div>
          <p class="text-[#57534e] dark:text-[#a8a29e] text-sm">Sin movimientos registrados</p>
        </div>

        <!-- Transaction List (limpia sin tarjetas anidadas) -->
        <ul v-else-if="!isLoadingStatement && !statementError" role="list" class="flex flex-col mt-1 gap-[18px]">
          <li v-for="tx in filteredTransactions" :key="tx.id">
            <article class="flex items-center justify-between gap-3 active:scale-[0.99] transition-transform">
              <div class="flex items-center gap-3 min-w-0">
                <div
                  class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                  :class="
                    tx.type === 'payment'
                      ? 'bg-[#9cf2e8]/40 dark:bg-[#0f766e]/30 text-[#0f766e] dark:text-[#14b8a6]'
                      : 'bg-[#ffdad6] dark:bg-rose-900/40 text-[#ba1a1a] dark:text-rose-400'
                  "
                >
                  <component :is="tx.type === 'payment' ? Banknote : ShoppingCart" :size="22" :stroke-width="1.75" />
                </div>
                <div class="min-w-0">
                  <h3 class="text-[14px] font-bold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
                    {{ tx.description }}
                  </h3>
                  <p class="text-[12px] text-[#57534e] dark:text-[#a8a29e] mt-0.5 truncate">
                    {{ formatDate(tx.date) }}
                  </p>
                </div>
              </div>
              <div class="text-right shrink-0">
                <div
                  class="font-mono text-[14px] font-bold tabular-nums"
                  :class="
                    tx.type === 'payment'
                      ? 'text-[#0f766e] dark:text-[#14b8a6]'
                      : 'text-[#ba1a1a] dark:text-[#f87171]'
                  "
                >
                  {{ tx.type === 'payment' ? '-' : '+' }}{{ formatCurrency(new Decimal(tx.amount)) }}
                </div>
                <div class="text-[10px] font-semibold tracking-wider uppercase text-[#57534e] dark:text-[#a8a29e] mt-0.5">
                  {{ tx.type === 'payment' ? 'PAGO' : 'DEUDA' }}
                </div>
              </div>
            </article>
          </li>
        </ul>
      </main>

      <!-- Sticky Footer Action -->
      <div
        v-if="client && canOperateFiado"
        class="fixed bottom-0 inset-x-0 w-full max-w-md mx-auto bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#333c48] px-4 py-3.5 z-20"
      >
        <button
          type="button"
          data-testid="register-payment-btn"
          @click="openPaymentModal"
          class="w-full h-[52px] rounded-xl bg-[#0f766e] hover:bg-[#005c55] text-white text-[15px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer"
        >
          <Plus :size="20" />
          <span>Registrar Abono</span>
        </button>
      </div>
    </div>

    <!-- Payment Modal (Stitch 9accf3ae — Arquetipo D en BaseModal variant="sheet") -->
    <BaseModal
      v-model="showPaymentModal"
      variant="sheet"
      title="Registrar Abono"
      :showCloseButton="true"
    >
      <div class="p-5 flex flex-col gap-4">
        <!-- Read Model Balance Row -->
        <div
          v-if="client"
          class="py-2 flex justify-between items-center gap-3"
        >
          <div class="flex flex-col gap-0.5">
            <span class="text-[11px] font-bold text-[#6e7977] dark:text-[#94a3b8] uppercase tracking-wider">
              SALDO PENDIENTE
            </span>
            <span class="font-mono font-bold text-[22px] leading-tight text-[#1c1c13] dark:text-[#f5f1e1] tabular-nums">
              {{ formatCurrency(client.totalDebt) }}
            </span>
          </div>
          <button
            v-if="client.totalDebt.gt(0)"
            type="button"
            data-testid="payment-full-balance-btn"
            @click="fillTotalBalance"
            class="h-9 min-h-[44px] px-3 rounded-lg bg-[#9cf2e8]/40 dark:bg-[#0f766e]/30 border border-[#0f766e]/30 dark:border-[#14b8a6]/40 text-[#0f766e] dark:text-[#80d5cb] text-[11px] font-bold tracking-wide active:scale-95 transition-transform cursor-pointer"
          >
            SALDO TOTAL
          </button>
        </div>

        <!-- Banner N3 Error al sincronizar caja (Fail-Closed) -->
        <div
          v-if="cashSyncError"
          role="alert"
          data-testid="payment-cash-sync-error"
          class="p-3 rounded-xl bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-800 space-y-2"
        >
          <p class="text-xs text-[#93000a] dark:text-rose-300 font-medium">
            No se pudo verificar el estado de caja ({{ cashSyncError }}). Reintenta antes de registrar abonos.
          </p>
          <BaseButton
            type="button"
            size="sm"
            variant="danger"
            data-testid="payment-cash-sync-retry-btn"
            :loading="isSyncingCash"
            :disabled="isSyncingCash"
            @click="syncCashForPayment"
          >
            Reintentar
          </BaseButton>
        </div>

        <!-- Banner N3 Turno cerrado / +24h -->
        <div
          v-else-if="!isSyncingCash && (!cashRegisterStore.isOpen || cashRegisterStore.isStaleSession)"
          data-testid="payment-cash-closed-banner"
          class="p-3 rounded-xl bg-[#ffdbca]/60 dark:bg-amber-950/30 border border-[#9d4300]/30 dark:border-amber-800/60 flex items-start gap-2"
        >
          <Info :size="16" class="text-[#9d4300] dark:text-amber-400 shrink-0 mt-0.5" />
          <p class="text-xs text-[#783200] dark:text-amber-300 font-medium">
            {{ cashRegisterStore.isStaleSession ? 'Cierra primero el turno vencido (+24h).' : 'Abre la caja antes de registrar abonos.' }}
          </p>
        </div>

        <!-- Amount Input Field (Stitch 9accf3ae) -->
        <div class="flex flex-col gap-1.5">
          <label class="font-semibold text-[#1c1c13] dark:text-[#f5f1e1] text-[13px]" for="abono-input">
            Monto del abono
          </label>
          <div class="h-14 bg-white dark:bg-[#1e232a] border-2 border-[#0f766e] dark:border-[#14b8a6] rounded-xl px-4 flex items-center gap-2 focus-within:ring-4 focus-within:ring-[#0f766e]/20 transition-shadow">
            <span class="font-mono font-bold text-[22px] text-[#0f766e] dark:text-[#14b8a6] select-none">$</span>
            <input
              id="abono-input"
              v-model="paymentAmount"
              type="number"
              inputmode="numeric"
              placeholder="0"
              autofocus
              class="w-full bg-transparent border-0 p-0 font-mono font-bold text-[22px] text-[#1c1c13] dark:text-[#f5f1e1] tabular-nums focus:ring-0 focus:outline-none"
            />
          </div>
          <p
            v-if="isOverpayment"
            role="alert"
            data-testid="payment-overpayment-alert"
            class="mt-1 text-xs font-semibold text-[#ba1a1a] dark:text-rose-400"
          >
            El abono no puede superar la deuda actual ({{ client ? formatCurrency(client.totalDebt) : '$0' }}).
          </p>
        </div>

        <!-- Error RPC inline N1 -->
        <div
          v-if="paymentSubmitError"
          role="alert"
          data-testid="payment-modal-error"
          class="p-3 rounded-xl bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-800 text-xs font-semibold text-[#93000a] dark:text-rose-300"
        >
          {{ paymentSubmitError }}
        </div>

        <!-- Método de Pago Selector -->
        <div class="flex flex-col gap-1.5">
          <span class="font-semibold text-[#1c1c13] dark:text-[#f5f1e1] text-[13px]">Método de Pago</span>
          <div class="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              :aria-pressed="paymentMethod === 'efectivo'"
              @click="paymentMethod = 'efectivo'"
              :class="
                paymentMethod === 'efectivo'
                  ? 'bg-[#0f766e] dark:bg-[#14b8a6] text-white border-[#0f766e] dark:border-[#14b8a6] font-bold'
                  : 'bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#cbd5e1] border-[#e6e3d3] dark:border-[#333c48] font-semibold'
              "
              class="rounded-xl py-3.5 px-2 flex flex-col items-center justify-center gap-1.5 min-h-[72px] border transition-all active:scale-95 cursor-pointer"
            >
              <Banknote :size="22" :stroke-width="1.75" />
              <span class="text-xs">Efectivo</span>
            </button>
            <button
              type="button"
              :aria-pressed="paymentMethod === 'nequi'"
              @click="paymentMethod = 'nequi'"
              :class="
                paymentMethod === 'nequi'
                  ? 'bg-[#0f766e] dark:bg-[#14b8a6] text-white border-[#0f766e] dark:border-[#14b8a6] font-bold'
                  : 'bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#cbd5e1] border-[#e6e3d3] dark:border-[#333c48] font-semibold'
              "
              class="rounded-xl py-3.5 px-2 flex flex-col items-center justify-center gap-1.5 min-h-[72px] border transition-all active:scale-95 cursor-pointer"
            >
              <Smartphone :size="22" :stroke-width="1.75" />
              <span class="text-xs">Nequi</span>
            </button>
            <button
              type="button"
              :aria-pressed="paymentMethod === 'llave_bre'"
              @click="paymentMethod = 'llave_bre'"
              :class="
                paymentMethod === 'llave_bre'
                  ? 'bg-[#0f766e] dark:bg-[#14b8a6] text-white border-[#0f766e] dark:border-[#14b8a6] font-bold'
                  : 'bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#cbd5e1] border-[#e6e3d3] dark:border-[#333c48] font-semibold'
              "
              class="rounded-xl py-3.5 px-2 flex flex-col items-center justify-center gap-1.5 min-h-[72px] border transition-all active:scale-95 cursor-pointer"
            >
              <CreditCard :size="22" :stroke-width="1.75" />
              <span class="text-xs">Llave Bre-B</span>
            </button>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="border-t border-[#e6e3d3] dark:border-[#333c48] px-5 py-4 grid grid-cols-2 gap-3 bg-[#fdf9e9] dark:bg-[#12161a]">
          <button
            type="button"
            @click="showPaymentModal = false"
            :disabled="isSubmittingPayment"
            class="h-12 min-h-[44px] bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] rounded-xl text-sm font-semibold active:scale-95 transition-transform disabled:opacity-50 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="confirm-payment-btn"
            @click="registerPayment"
            :disabled="!canConfirmPayment"
            class="h-12 min-h-[44px] bg-[#0f766e] hover:bg-[#005c55] text-white rounded-xl text-sm font-bold active:scale-95 transition-transform disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {{ isSubmittingPayment ? 'Confirmando...' : 'Confirmar' }}
          </button>
        </div>
      </template>
    </BaseModal>

    <!-- Delete Confirmation Modal -->
    <BaseModal
      v-model="showDeleteConfirm"
      variant="dialog"
      title="¿Eliminar cliente?"
    >
      <div class="p-6 text-center">
        <div class="flex items-center justify-center w-14 h-14 rounded-full bg-[#ffdad6] dark:bg-rose-900/30 mx-auto mb-4">
          <AlertTriangle :size="28" class="text-[#ba1a1a] dark:text-rose-400" />
        </div>
        <p class="text-[#57534e] dark:text-[#a8a29e] text-sm">
          Se retirará a <strong class="text-[#1c1c13] dark:text-[#f5f1e1]">{{ client?.name }}</strong>. No se puede deshacer.
        </p>
        <div
          v-if="deleteError"
          role="alert"
          data-testid="delete-client-error"
          class="mt-4 p-3 rounded-xl bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-800 text-xs font-semibold text-[#93000a] dark:text-rose-300 text-left"
        >
          {{ deleteError }}
        </div>
      </div>

      <template #footer>
        <div class="p-6 pt-0 flex gap-3">
          <BaseButton
            @click="showDeleteConfirm = false"
            variant="secondary"
            class="flex-1"
            :disabled="isDeleting"
          >
            Cancelar
          </BaseButton>
          <BaseButton
            @click="deleteClient"
            variant="danger"
            class="flex-1"
            :loading="isDeleting"
            :disabled="isDeleting"
          >
            <Trash2 :size="20" class="mr-2" />
            {{ isDeleting ? 'Eliminando...' : 'Eliminar' }}
          </BaseButton>
        </div>
      </template>
    </BaseModal>

    <!-- Debt Blocking Alert Modal -->
    <BaseModal
      v-model="showDebtAlert"
      variant="dialog"
      title="Tiene Saldo Pendiente"
    >
      <div class="p-6 text-center">
        <div class="flex items-center justify-center w-14 h-14 rounded-full bg-[#ffdad6] dark:bg-rose-900/30 mx-auto mb-4">
          <AlertTriangle :size="28" class="text-[#ba1a1a] dark:text-rose-400" />
        </div>
        <p class="text-[#57534e] dark:text-[#a8a29e] text-sm">
          <strong class="text-[#1c1c13] dark:text-[#f5f1e1]">{{ client?.name }}</strong> tiene una deuda activa:
        </p>
        <p class="text-2xl font-bold text-[#ba1a1a] dark:text-[#f87171] my-3 font-mono tabular-nums">
          {{ client ? formatCurrency(client.totalDebt) : '$0' }}
        </p>
        <p class="text-[#6e7977] dark:text-[#94a3b8] text-xs">
          Registra el pago total antes de eliminarlo.
        </p>
      </div>

      <template #footer>
        <div class="p-6 pt-0">
          <BaseButton
            @click="showDebtAlert = false"
            variant="primary"
            class="w-full"
          >
            Entendido
          </BaseButton>
        </div>
      </template>
    </BaseModal>

    <!-- Edit Client Modal -->
    <ClientFormModal v-model="showEditModal" :client-id="clientId" @saved="handleClientEdited" />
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
