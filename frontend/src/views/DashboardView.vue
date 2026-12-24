<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useSalesStore } from '../stores/sales';
import { useInventoryStore } from '../stores/inventory';
import { useCashRegisterStore } from '../stores/cashRegister';
import { useAuthStore } from '../stores/auth';
import { useNotificationsStore } from '../stores/notificationsStore';
import { useDevicesStore } from '../stores/devices';
import { useReportsStore } from '../stores/reports';
import { usePayablesStore } from '../stores/payables';
import {
  Bell,
  Truck,
  Users,
  ShieldCheck,
  Smartphone,
  Package,
  CheckCircle2,
  ChevronRight,
  Calculator,
  ClipboardList,
  LockKeyhole,
  Verified,
  MoveRight,
} from 'lucide-vue-next';
import BottomNav from '../components/BottomNav.vue';
import UserProfileSidebar from '../components/UserProfileSidebar.vue';
import SyncIndicator from '../components/common/SyncIndicator.vue';
import { useCurrencyFormat } from '../composables/useCurrencyFormat';
import { useNotifications } from '../composables/useNotifications';
import { logger } from '../utils/logger';

const router = useRouter();
const salesStore = useSalesStore();
const inventoryStore = useInventoryStore();
const cashRegisterStore = useCashRegisterStore();
const authStore = useAuthStore();
const notificationsStore = useNotificationsStore();
const devicesStore = useDevicesStore();
const reportsStore = useReportsStore();
const payablesStore = usePayablesStore();
const { showWarning } = useNotifications();
const { formatWithSign } = useCurrencyFormat();

const profileSidebarOpen = ref(false);
const isOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true);

const handleOnline = () => {
  isOnline.value = true;
};
const handleOffline = () => {
  isOnline.value = false;
};

onMounted(async () => {
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  salesStore.initialize();
  inventoryStore.initialize();

  if (authStore.isAdmin) {
    reportsStore.fetchDailySummary();
    payablesStore.fetchInvoices();
    if (isOnline.value) {
      devicesStore.fetchPendingRequests();
    }
  } else {
    reportsStore.clear();
  }

  const activeStoreId = authStore.currentStore?.id || authStore.currentUser?.storeId;
  if (activeStoreId) {
    await cashRegisterStore.syncFromBackend(activeStoreId);
    if (isOnline.value) {
      notificationsStore.fetchNotifications(activeStoreId).catch((err) => {
        logger.error('⚠️ [Dashboard] Error cargando notificaciones:', err);
        showWarning('No se pudieron cargar las notificaciones del servidor.');
      });
    }
  } else {
    console.warn('⚠️ [Dashboard] No active store ID found for sync');
  }
});

onUnmounted(() => {
  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
});

const isAdmin = computed(() => authStore.isAdmin);
const isEmployee = computed(() => authStore.isEmployee);
const currentUser = computed(() => authStore.currentUser);
const currentStore = computed(() => authStore.currentStore);
const storeName = computed(() => currentStore.value?.storeName || 'Mi Tiendita');
const userInitials = computed(() => {
  const name = currentUser.value?.name?.trim() || storeName.value.trim();
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.substring(0, 2).toUpperCase() || 'MT';
});

const isStoreOpen = computed(() => salesStore.isStoreOpen);
const totalProducts = computed(() => inventoryStore.totalProducts);

const unreadNotificationsCount = computed(() =>
  notificationsStore.getVisibleUnreadCount(isAdmin.value ? 'admin' : 'employee')
);

const formattedCajaBalance = computed(() => {
  if (!cashRegisterStore.isOpen) {
    return formatWithSign(0);
  }
  return formatWithSign(cashRegisterStore.currentBalance.toNumber());
});

const formattedTodayTotal = computed(() => {
  if (reportsStore.isLoading && !reportsStore.summary) return '...';
  if (reportsStore.summary?.hero_number !== undefined) {
    return formatWithSign(reportsStore.summary.hero_number);
  }
  return '—';
});

// Desglose visual proporcional sobre totales ya calculados por get_daily_summary
const channelBreakdown = computed(() => {
  const mb = reportsStore.summary?.money_breakdown;
  const cash = Number(mb?.cash ?? 0);
  const digital = Number(mb?.transfer ?? 0);
  const credit = Number(mb?.credit ?? 0);
  const sum = cash + digital + credit;

  if (sum <= 0) {
    return {
      hasSales: false,
      cashAmount: formatWithSign(0),
      digitalAmount: formatWithSign(0),
      creditAmount: formatWithSign(0),
      cashPct: 0,
      digitalPct: 0,
      creditPct: 0,
    };
  }

  const cashPct = Math.round((cash / sum) * 100);
  const digitalPct = Math.round((digital / sum) * 100);
  const creditPct = Math.max(0, 100 - cashPct - digitalPct);

  return {
    hasSales: true,
    cashAmount: formatWithSign(cash),
    digitalAmount: formatWithSign(digital),
    creditAmount: formatWithSign(credit),
    cashPct,
    digitalPct,
    creditPct,
  };
});

const pendingDevicesCount = computed(() => devicesStore.pendingRequests.length);

const criticalStockAlerts = computed(() => {
  const serverAlerts = reportsStore.summary?.alerts?.filter(
    (a) => a.type === 'stock_critical' || a.type === 'low_stock'
  );
  if (serverAlerts && serverAlerts.length > 0) {
    return serverAlerts.slice(0, pendingDevicesCount.value > 0 ? 1 : 2).map((a) => {
      const cleanName = a.message
        .split('·')[0]
        ?.replace(/^⚠️\s*/u, '')
        .replace(/^Bajo stock:\s*/i, '')
        .trim();
      return {
        id: a.target_id || a.message,
        name: cleanName || a.message,
        detail: a.stock !== undefined ? `Quedan ${a.stock} unidades` : 'Stock crítico',
      };
    });
  }
  return inventoryStore.lowStockProducts
    .slice(0, pendingDevicesCount.value > 0 ? 1 : 2)
    .map((p) => ({
      id: p.id,
      name: p.name,
      detail: `Quedan ${p.stock} unidades`,
    }));
});

const hasImmediateAttention = computed(
  () => pendingDevicesCount.value > 0 || criticalStockAlerts.value.length > 0
);

const toggleStore = () => {
  if (!authStore.canOpenCloseCash) {
    router.push('/cash-control?tab=movements');
    return;
  }
  router.push('/cash-control');
};

const navigateTo = (route: string) => {
  router.push(route);
};

const openProfileSidebar = () => {
  profileSidebarOpen.value = true;
};

const closeProfileSidebar = () => {
  profileSidebarOpen.value = false;
};

const handleLogout = () => {
  profileSidebarOpen.value = false;
  router.push('/login');
};

const navigateToNotifications = () => {
  router.push('/notifications');
};
</script>

<template>
  <div class="h-[100dvh] overflow-hidden flex flex-col pb-16 bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#e2e8f0]">
    <!-- TopAppBar -->
    <header class="w-full max-w-md mx-auto px-5 pt-4 pb-3 bg-[#fdf9e9] dark:bg-[#12161a] shadow-[0_4px_12px_rgba(28,28,19,0.06)] dark:shadow-[0_4px_12px_rgba(0,0,0,0.3)] flex items-center justify-between shrink-0 z-10">
      <div class="flex items-center gap-3 min-w-0">
        <button
          type="button"
          @click="openProfileSidebar"
          aria-label="Abrir perfil"
          class="w-10 h-10 rounded-full bg-[#0f766e] dark:bg-[#14b8a6] text-white dark:text-[#12161a] flex items-center justify-center font-bold text-sm tracking-tight shrink-0 hover:opacity-90 transition-opacity"
        >
          {{ userInitials }}
        </button>
        <h1 class="text-xl font-extrabold text-[#1c1c13] dark:text-[#e2e8f0] tracking-tight truncate">
          {{ storeName }}
        </h1>
      </div>

      <div class="flex items-center gap-4 shrink-0">
        <SyncIndicator />
        <button
          type="button"
          @click="navigateToNotifications"
          aria-label="Notificaciones"
          class="relative w-10 h-10 rounded-full flex items-center justify-center text-[#3e4947] dark:text-[#94a3b8] hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-all"
        >
          <Bell :size="22" :stroke-width="1.8" />
          <span
            v-if="unreadNotificationsCount > 0"
            class="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-[#ba1a1a] dark:bg-rose-400 ring-2 ring-[#fdf9e9] dark:ring-[#12161a]"
          ></span>
        </button>
      </div>
    </header>

    <!-- Main Content -->
    <main class="flex-1 w-full max-w-md mx-auto px-5 pt-6 pb-3 flex flex-col justify-between overflow-y-auto no-scrollbar">
      <!-- Bloque sólido Caja (#0f766e -> #0a4f49) intacto como único contenedor sólido -->
      <section class="bg-gradient-to-br from-[#0f766e] to-[#0a4f49] text-white rounded-2xl px-4 py-3.5 flex items-center justify-between shadow-md shadow-[#0f766e]/20 shrink-0">
        <div class="min-w-0">
          <p
            v-if="authStore.isAdmin"
            class="font-mono text-xl font-bold tabular-nums tracking-tight leading-tight"
          >
            Caja: {{ formattedCajaBalance }}
          </p>
          <p
            v-else
            class="text-xl font-bold tracking-tight leading-tight"
          >
            {{ isStoreOpen ? 'Tienda Abierta' : 'Tienda Cerrada' }}
          </p>
          <p class="text-xs text-[#a3faef] mt-0.5">
            {{ isOnline ? 'En línea' : 'Sin conexión' }} · {{ isStoreOpen ? 'Abierta' : 'Cerrada' }}
          </p>
        </div>

        <button
          v-if="authStore.canOpenCloseCash"
          type="button"
          role="switch"
          :aria-checked="isStoreOpen"
          aria-label="Estado de caja"
          @click="toggleStore"
          class="w-12 h-7 rounded-full p-1 flex items-center transition-all duration-200 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          :class="isStoreOpen ? 'bg-[#006a63] justify-end' : 'bg-white/25 justify-start'"
        >
          <span class="w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-200"></span>
        </button>

        <button
          v-else
          type="button"
          data-test="btn-status-my-movements"
          @click="navigateTo('/cash-control?tab=movements')"
          class="shrink-0 rounded-full bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 transition-colors flex items-center gap-1"
        >
          <ClipboardList :size="15" />
          Movimientos
        </button>
      </section>

      <!-- VISTA ADMINISTRADOR (Contrato Stitch ce2e66b5 1:1, cero tarjetas debajo de Caja) -->
      <template v-if="isAdmin">
        <!-- Banner onboarding si tienda recién creada sin productos -->
        <div
          v-if="!isStoreOpen && totalProducts === 0"
          class="py-2 border-b border-[#e6e3d3] dark:border-[#333c48] flex items-center justify-between gap-3 shrink-0"
        >
          <div class="flex items-center gap-2 min-w-0">
            <Verified :size="18" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
            <p class="text-xs font-medium text-[#1c1c13] dark:text-[#e2e8f0] truncate">
              Agrega tu primer producto para empezar a vender.
            </p>
          </div>
          <button
            type="button"
            @click="navigateTo('/inventory')"
            class="text-xs font-semibold text-[#0f766e] dark:text-[#14b8a6] shrink-0 flex items-center gap-1"
          >
            Inventario
            <MoveRight :size="14" />
          </button>
        </div>

        <!-- 1. VENTAS HOY plano directo sobre el lienzo -->
        <section class="pt-3 pb-2.5 shrink-0" data-test="admin-kpi-grid">
          <div class="flex items-center justify-between">
            <h2 class="text-[11px] uppercase tracking-wider font-semibold text-[#525e5c] dark:text-[#94a3b8]">
              VENTAS HOY
            </h2>
          </div>

          <!-- Error explícito N3 sin fallo silencioso -->
          <div
            v-if="reportsStore.error"
            class="mt-2 py-1.5 flex items-center justify-between gap-2 text-xs text-[#ba1a1a] dark:text-rose-400"
          >
            <span>No se pudo cargar el resumen ({{ reportsStore.error }}).</span>
            <button
              type="button"
              @click="reportsStore.fetchDailySummary()"
              class="font-bold underline shrink-0"
            >
              Reintentar
            </button>
          </div>

          <template v-else>
            <div class="flex items-baseline justify-between mt-1.5">
              <span class="font-mono text-[28px] leading-[34px] font-extrabold text-[#0a4f49] dark:text-[#14b8a6] tabular-nums">
                {{ formattedTodayTotal }}
              </span>
              <span class="text-xs text-[#525e5c] dark:text-[#94a3b8] font-medium tabular-nums">
                {{ salesStore.todayCount }} {{ salesStore.todayCount === 1 ? 'venta' : 'ventas' }}
              </span>
            </div>

            <!-- Barra proporcional segmentada -->
            <div class="w-full h-2.5 rounded-full overflow-hidden flex gap-0.5 mt-3 bg-[#e6e3d3] dark:bg-[#29303a]" aria-hidden="true">
              <template v-if="channelBreakdown.hasSales">
                <div
                  v-if="channelBreakdown.cashPct > 0"
                  class="h-full bg-[#0f766e]"
                  :style="{ width: `${channelBreakdown.cashPct}%` }"
                ></div>
                <div
                  v-if="channelBreakdown.digitalPct > 0"
                  class="h-full bg-[#14b8a6]"
                  :style="{ width: `${channelBreakdown.digitalPct}%` }"
                ></div>
                <div
                  v-if="channelBreakdown.creditPct > 0"
                  class="h-full bg-[#f97316]"
                  :style="{ width: `${channelBreakdown.creditPct}%` }"
                ></div>
              </template>
            </div>

            <!-- Leyenda 3 columnas -->
            <div class="grid grid-cols-3 gap-2 mt-2.5">
              <div>
                <div class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-[#0f766e] shrink-0"></span>
                  <span class="text-[11px] font-semibold text-[#525e5c] dark:text-[#94a3b8]">Efectivo</span>
                </div>
                <p class="font-mono text-xs font-semibold text-[#1c1c13] dark:text-[#e2e8f0] tabular-nums mt-0.5">
                  {{ channelBreakdown.cashAmount }}
                  <span class="text-[#525e5c] dark:text-[#94a3b8] font-normal">{{ channelBreakdown.cashPct }}%</span>
                </p>
              </div>
              <div>
                <div class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-[#14b8a6] shrink-0"></span>
                  <span class="text-[11px] font-semibold text-[#525e5c] dark:text-[#94a3b8]">Digital</span>
                </div>
                <p class="font-mono text-xs font-semibold text-[#1c1c13] dark:text-[#e2e8f0] tabular-nums mt-0.5">
                  {{ channelBreakdown.digitalAmount }}
                  <span class="text-[#525e5c] dark:text-[#94a3b8] font-normal">{{ channelBreakdown.digitalPct }}%</span>
                </p>
              </div>
              <div>
                <div class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-[#f97316] shrink-0"></span>
                  <span class="text-[11px] font-semibold text-[#525e5c] dark:text-[#94a3b8]">Fiado</span>
                </div>
                <p class="font-mono text-xs font-semibold text-[#1c1c13] dark:text-[#e2e8f0] tabular-nums mt-0.5">
                  {{ channelBreakdown.creditAmount }}
                  <span class="text-[#525e5c] dark:text-[#94a3b8] font-normal">{{ channelBreakdown.creditPct }}%</span>
                </p>
              </div>
            </div>
          </template>
        </section>

        <!-- 2. PROVEEDORES Y FACTURAS plano (sin tarjetas ni montos) -->
        <section class="py-2.5 shrink-0">
          <div class="flex items-center justify-between mb-1.5">
            <h2 class="text-[11px] uppercase tracking-wider font-semibold text-[#525e5c] dark:text-[#94a3b8]">
              PROVEEDORES Y FACTURAS
            </h2>
            <button
              type="button"
              @click="navigateTo('/suppliers?tab=payables')"
              class="text-xs font-semibold text-[#0f766e] dark:text-[#14b8a6] inline-flex items-center justify-end min-h-[44px] min-w-[44px] py-2 px-1 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
            >
              Ver todo ›
            </button>
          </div>

          <div
            v-if="payablesStore.error"
            class="flex items-center justify-between py-1 text-xs text-[#ba1a1a] dark:text-rose-400"
          >
            <span>Error al cargar facturas</span>
            <button
              type="button"
              @click="payablesStore.fetchInvoices()"
              class="font-bold underline shrink-0"
            >
              Reintentar
            </button>
          </div>

          <button
            v-else
            type="button"
            @click="navigateTo('/suppliers?tab=payables')"
            class="w-full flex items-center justify-between py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-2.5">
              <div class="w-9 h-9 rounded-xl bg-[#0f766e]/10 dark:bg-[#14b8a6]/15 flex items-center justify-center shrink-0">
                <Truck :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
              </div>
              <span class="text-sm font-bold text-[#1c1c13] dark:text-[#e2e8f0]">
                {{
                  payablesStore.summary.pendingCount === 0
                    ? 'Sin facturas pendientes'
                    : `${payablesStore.summary.pendingCount} ${payablesStore.summary.pendingCount === 1 ? 'factura pendiente' : 'facturas pendientes'}`
                }}
              </span>
            </div>
            <span
              v-if="payablesStore.summary.overdueCount > 0"
              class="text-xs font-semibold bg-[#ba1a1a]/10 dark:bg-rose-500/15 px-2.5 py-1 rounded-full text-[#ba1a1a] dark:text-rose-400 shrink-0"
            >
              {{ payablesStore.summary.overdueCount }} {{ payablesStore.summary.overdueCount === 1 ? 'vencida' : 'vencidas' }}
            </span>
          </button>
        </section>

        <!-- 3. Tira plana de 2 columnas: Clientes | Admin (cero tarjetas, sin chevrons) -->
        <section class="grid grid-cols-2 py-2.5 shrink-0">
          <button
            type="button"
            @click="navigateTo('/clients')"
            class="flex items-center justify-between pr-3 border-r border-[#e6e3d3] dark:border-[#333c48] text-left active:scale-95 transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-2.5">
              <Users :size="20" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <span class="text-base font-bold text-[#1c1c13] dark:text-[#e2e8f0]">Clientes</span>
            </div>
          </button>

          <button
            type="button"
            @click="navigateTo('/admin')"
            class="flex items-center justify-between pl-3 text-left active:scale-95 transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-2.5">
              <ShieldCheck :size="20" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <span class="text-base font-bold text-[#1c1c13] dark:text-[#e2e8f0]">Admin</span>
            </div>
          </button>
        </section>

        <!-- 4. ATENCIÓN INMEDIATA plano (sin tarjetas, 2 líneas sin truncamiento) -->
        <section class="pt-2.5 pb-6 shrink-0">
          <div class="mb-2">
            <h2 class="text-[11px] uppercase tracking-wider font-semibold text-[#525e5c] dark:text-[#94a3b8]">
              ATENCIÓN INMEDIATA
            </h2>
          </div>

          <div v-if="hasImmediateAttention" class="space-y-3">
            <div
              v-if="pendingDevicesCount > 0"
              class="flex items-center justify-between gap-2"
            >
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-xl bg-[#0f766e]/10 dark:bg-[#14b8a6]/15 flex items-center justify-center shrink-0">
                  <Smartphone :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
                </div>
                <div>
                  <p class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0] leading-tight">
                    Dispositivo esperando aprobación
                  </p>
                  <p class="text-xs text-[#525e5c] dark:text-[#94a3b8] leading-tight mt-0.5">
                    {{ pendingDevicesCount }} {{ pendingDevicesCount === 1 ? 'solicitud pendiente' : 'solicitudes pendientes' }}
                  </p>
                </div>
              </div>
              <button
                type="button"
                @click="navigateTo('/employees')"
                class="text-xs font-semibold text-[#0f766e] dark:text-[#14b8a6] shrink-0 inline-flex items-center justify-end min-h-[44px] min-w-[44px] py-2 px-1 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
              >
                Revisar ›
              </button>
            </div>

            <div
              v-for="alert in criticalStockAlerts"
              :key="alert.id"
              class="flex items-center justify-between gap-2"
            >
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-xl bg-[#ba1a1a]/10 dark:bg-rose-500/15 flex items-center justify-center shrink-0">
                  <Package :size="20" class="text-[#ba1a1a] dark:text-rose-400" />
                </div>
                <div>
                  <p class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0] leading-tight">
                    {{ alert.name }}
                  </p>
                  <p class="text-xs text-[#525e5c] dark:text-[#94a3b8] leading-tight mt-0.5">
                    {{ alert.detail }}
                  </p>
                </div>
              </div>
              <button
                type="button"
                @click="navigateTo('/stock-entry')"
                class="text-xs font-semibold text-[#ba1a1a] dark:text-rose-400 shrink-0 inline-flex items-center justify-end min-h-[44px] min-w-[44px] py-2 px-1 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
              >
                Reponer ›
              </button>
            </div>
          </div>

          <div
            v-else
            class="flex items-center gap-2.5 py-2 text-[#0f766e] dark:text-[#14b8a6]"
          >
            <CheckCircle2 :size="18" class="shrink-0" />
            <p class="text-sm font-medium">Todo al día · Sin pendientes hoy</p>
          </div>
        </section>
      </template>

      <!-- VISTA OPERATIVA ACOTADA PARA COLABORADOR (SDD-008 CHK-307 / CHK-308) -->
      <template v-else>
        <!-- Banner Jornada no Aprobada -->
        <div
          v-if="isEmployee && authStore.deviceApproved !== 'approved'"
          class="py-3 border-b border-[#e6e3d3] dark:border-[#333c48] flex items-center gap-3 shrink-0"
        >
          <LockKeyhole :size="20" class="text-[#d97706] shrink-0" />
          <div>
            <p class="text-sm font-bold text-[#1c1c13] dark:text-[#e2e8f0]">Acceso Pendiente</p>
            <p class="text-xs text-[#6e7977] dark:text-[#94a3b8]">
              Tu dispositivo requiere aprobación del administrador para vender.
            </p>
          </div>
        </div>

        <!-- Mi Turno Actual -->
        <section
          data-test="employee-shift-card"
          class="py-3 border-b border-[#e6e3d3] dark:border-[#333c48] flex items-center justify-between gap-3 shrink-0"
        >
          <div>
            <span class="text-[11px] uppercase tracking-wider font-semibold text-[#6e7977] dark:text-[#94a3b8]">
              MI TURNO ACTUAL
            </span>
            <p class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0] mt-0.5">
              Consulta tus ventas, devoluciones y retiros del turno
            </p>
          </div>
          <button
            type="button"
            data-test="btn-my-shift-movements"
            @click="navigateTo('/cash-control?tab=movements')"
            class="shrink-0 rounded-xl bg-[#0f766e] px-3 py-2 text-xs font-semibold text-white hover:opacity-90 transition-opacity flex items-center gap-1"
          >
            <ClipboardList :size="15" />
            Ver Movimientos
          </button>
        </section>

        <!-- Acciones Rápidas de Empleado (planas sobre el lienzo) -->
        <section class="py-3 flex-1">
          <span class="text-[11px] uppercase tracking-wider font-semibold text-[#6e7977] dark:text-[#94a3b8] block mb-2">
            ACCIONES RÁPIDAS
          </span>
          <div class="divide-y divide-[#e6e3d3] dark:divide-[#333c48]">
            <button
              type="button"
              @click="navigateTo('/pos')"
              class="flex w-full items-center justify-between py-3 text-left"
            >
              <div class="flex items-center gap-3">
                <Calculator :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
                <span class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0]">Realizar Venta</span>
              </div>
              <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
            </button>

            <button
              type="button"
              @click="navigateTo('/cash-control?tab=movements')"
              class="flex w-full items-center justify-between py-3 text-left"
            >
              <div class="flex items-center gap-3">
                <ClipboardList :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
                <span class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0]">Mis Movimientos del Turno</span>
              </div>
              <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
            </button>

            <button
              v-if="authStore.canManageInventory"
              type="button"
              @click="navigateTo('/inventory')"
              class="flex w-full items-center justify-between py-3 text-left"
            >
              <div class="flex items-center gap-3">
                <Package :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
                <span class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0]">Gestionar Productos</span>
              </div>
              <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
            </button>

            <button
              v-if="authStore.canFiar"
              type="button"
              @click="navigateTo('/clients')"
              class="flex w-full items-center justify-between py-3 text-left"
            >
              <div class="flex items-center gap-3">
                <Users :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
                <span class="text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0]">Ver Clientes</span>
              </div>
              <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
            </button>
          </div>
        </section>
      </template>
    </main>

    <!-- User Profile Sidebar -->
    <UserProfileSidebar
      :isOpen="profileSidebarOpen"
      @close="closeProfileSidebar"
      @logout="handleLogout"
    />

    <BottomNav />
  </div>
</template>
