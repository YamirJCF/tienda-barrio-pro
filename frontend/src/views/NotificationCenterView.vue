<script setup lang="ts">
/**
 * NotificationCenterView - Centro de Notificaciones
 * FRD: 01_REQUIREMENTS/notifications.md v1.1
 */
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useNotificationsStore, type SystemNotification } from '../stores/notificationsStore';
import { useAuthStore } from '../stores/auth';
import { formatRelativeTime } from '../composables/useRelativeTime';
import { useNotifications } from '../composables/useNotifications';
import NotificationSecurityWidget from '../components/NotificationSecurityWidget.vue';
import {
  ArrowLeft,
  BellOff,
  ShieldCheck,
  Package,
  Banknote,
  Store,
  X,
  AlertTriangle,
  RefreshCw,
} from 'lucide-vue-next';

const router = useRouter();
const notificationsStore = useNotificationsStore();
const authStore = useAuthStore();
const { showError } = useNotifications();

const isAdmin = computed(() => authStore.isAdmin);
const userType = computed<'admin' | 'employee'>(() => (authStore.isAdmin ? 'admin' : 'employee'));
const activeStoreId = computed(() => authStore.currentStore?.id || authStore.currentUser?.storeId || '');

const reloadNotifications = async () => {
  if (!activeStoreId.value) return;
  try {
    await notificationsStore.fetchNotifications(activeStoreId.value);
  } catch (e: any) {
    showError(e?.message || 'No se pudieron sincronizar las notificaciones');
  }
};

onMounted(reloadNotifications);

const handleRemoveNotification = async (id: string) => {
  try {
    await notificationsStore.removeNotification(id);
  } catch (e: any) {
    showError(e?.message || 'No se pudo eliminar la notificación');
  }
};

const notifications = computed(() => {
  return notificationsStore
    .getVisibleNotifications(userType.value)
    .filter((n) => !n.metadata?.requestId);
});

const hasUnreadNotifications = computed(
  () => notificationsStore.getVisibleUnreadCount(userType.value) > 0
);
const isEmpty = computed(() => notifications.value.length === 0);

const goBack = () => {
  if (typeof window !== 'undefined' && window.history.length > 1) {
    router.back();
    return;
  }
  router.push('/');
};

const markAllAsRead = () => {
  notificationsStore.markAllAsRead(activeStoreId.value || undefined);
};

const isForcedSessionEvent = (notification: SystemNotification): boolean => {
  const eventType = String(notification.metadata?.eventType || '').toUpperCase();
  const title = (notification.title || '').toLowerCase();
  return (
    eventType.includes('FORCE') ||
    eventType.includes('24H') ||
    title.includes('forzad') ||
    title.includes('24h')
  );
};

const resolveNotificationTarget = (notification: SystemNotification): string | null => {
  const meta = notification.metadata;
  if (!meta) return null;

  if (meta.productId && authStore.canManageInventory) {
    return `/inventory?productId=${encodeURIComponent(String(meta.productId))}&tab=batches`;
  }
  if (meta.clientId && authStore.canFiar) {
    return `/clients/${encodeURIComponent(String(meta.clientId))}`;
  }
  if (meta.saleId && authStore.isAdmin) {
    return `/reports?tab=history&domain=sales&saleId=${encodeURIComponent(String(meta.saleId))}`;
  }
  if (meta.sessionId) {
    if (isForcedSessionEvent(notification) || !authStore.isAdmin) {
      return '/cash-control';
    }
    return `/reports?tab=history&domain=cash&sessionId=${encodeURIComponent(String(meta.sessionId))}`;
  }
  if ((meta.supplierId || meta.invoiceId) && authStore.isAdmin) {
    return '/suppliers?tab=payables';
  }
  return null;
};

const handleNotificationClick = (notification: SystemNotification) => {
  if (!notification.isRead) {
    notificationsStore.markAsRead(notification.id);
  }
  const target = resolveNotificationTarget(notification);
  if (target) {
    router.push(target);
  }
};

const getIconConfig = (notification: SystemNotification) => {
  if (notification.type === 'inventory') {
    return {
      component: Package,
      bgColor: 'bg-[#ffdbca] dark:bg-orange-950/50',
      textColor: 'text-[#9d4300] dark:text-orange-300',
    };
  }
  if (notification.type === 'finance') {
    return {
      component: Banknote,
      bgColor: 'bg-[#9cf2e8]/40 dark:bg-[#0f766e]/30',
      textColor: 'text-[#0f766e] dark:text-[#14b8a6]',
    };
  }
  if (notification.type === 'security') {
    if (isForcedSessionEvent(notification)) {
      return {
        component: AlertTriangle,
        bgColor: 'bg-[#ffdad6] dark:bg-red-950/50',
        textColor: 'text-[#ba1a1a] dark:text-red-400',
      };
    }
    return {
      component: ShieldCheck,
      bgColor: 'bg-[#f2eede] dark:bg-[#29303a]',
      textColor: 'text-[#6e7977] dark:text-[#94a3b8]',
    };
  }
  return {
    component: Store,
    bgColor: 'bg-[#f2eede] dark:bg-[#29303a]',
    textColor: 'text-[#6e7977] dark:text-[#94a3b8]',
  };
};

const getRelativeTime = (createdAt: string) => {
  return formatRelativeTime(createdAt);
};
</script>

<template>
  <div class="min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#f5f1e1] flex flex-col">
    <!-- TopAppBar sticky (Stitch 0e4ea40c) -->
    <header class="sticky top-0 z-50 w-full bg-white dark:bg-[#1e232a] border-b border-[#e6e3d3] dark:border-[#333c48] shrink-0">
      <div class="w-full max-w-md mx-auto flex items-center justify-between px-4 h-14">
        <div class="flex items-center gap-2 min-w-0">
          <button
            type="button"
            @click="goBack"
            aria-label="Volver"
            class="w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-transform cursor-pointer"
          >
            <ArrowLeft :size="22" :stroke-width="1.75" />
          </button>
          <h1 class="text-lg font-bold tracking-tight text-[#1c1c13] dark:text-[#f5f1e1] truncate">
            Notificaciones
          </h1>
        </div>

        <button
          v-if="hasUnreadNotifications"
          type="button"
          data-testid="mark-all-read-btn"
          @click="markAllAsRead"
          class="text-[#0f766e] dark:text-[#14b8a6] text-sm font-semibold px-2 py-1.5 rounded-lg hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all min-h-[44px] flex items-center justify-center cursor-pointer shrink-0"
        >
          Leer todo
        </button>
      </div>
    </header>

    <!-- Main Content -->
    <main class="flex-1 w-full max-w-md mx-auto px-4 pt-3 pb-8 space-y-6">
      <!-- Security Widget (Admin Only) -->
      <NotificationSecurityWidget v-if="isAdmin" />

      <!-- Server Load Error Banner (Regla 3: Cero Fallos Silenciosos) -->
      <div
        v-if="notificationsStore.fetchError"
        role="alert"
        data-test="notifications-error"
        class="bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 rounded-xl p-3 flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-2 text-xs text-[#93000a] dark:text-red-300 font-medium">
          <AlertTriangle :size="16" class="shrink-0 text-[#ba1a1a] dark:text-red-400" />
          <span>{{ notificationsStore.fetchError }}</span>
        </div>
        <button
          type="button"
          @click="reloadNotifications"
          class="px-3 py-1.5 min-h-[36px] rounded-lg bg-[#ba1a1a] hover:bg-[#93000a] text-white text-xs font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <RefreshCw :size="12" />
          <span>Reintentar</span>
        </button>
      </div>

      <!-- Empty State -->
      <div
        v-if="isEmpty"
        class="flex flex-col items-center justify-center text-center py-14"
      >
        <div class="w-14 h-14 rounded-2xl bg-[#f2eede] dark:bg-[#29303a] flex items-center justify-center text-[#6e7977] dark:text-[#94a3b8] mb-3">
          <BellOff :size="28" :stroke-width="1.5" />
        </div>
        <p class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1]">Estás al día</p>
        <p class="text-sm text-[#57534e] dark:text-[#94a3b8] mt-1">
          No tienes nuevas notificaciones
        </p>
      </div>

      <!-- Lista editorial plana (ACTIVIDAD RECIENTE) -->
      <section v-else aria-labelledby="section-activity">
        <h2
          id="section-activity"
          class="text-[11px] font-semibold uppercase tracking-wider mb-3 px-1 text-[#57534e] dark:text-[#94a3b8]"
        >
          ACTIVIDAD RECIENTE
        </h2>

        <div class="space-y-5">
          <article
            v-for="notification in notifications"
            :key="notification.id"
            data-testid="notification-card"
            @click="handleNotificationClick(notification)"
            class="relative py-1.5 transition-opacity duration-200"
            :class="[
              notification.isRead ? 'opacity-85 hover:opacity-100' : '',
              resolveNotificationTarget(notification) ? 'cursor-pointer active:scale-[0.99]' : ''
            ]"
          >
            <!-- Botón descartar X (44x44px) -->
            <button
              v-if="!notification.metadata?.requestId && (!notification.metadata?.fromDatabase || isAdmin)"
              type="button"
              :aria-label="`Descartar notificación: ${notification.title}`"
              @click.stop="handleRemoveNotification(notification.id)"
              class="absolute top-0 right-0 w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[#6e7977] dark:text-[#94a3b8] hover:bg-[#f2eede] dark:hover:bg-[#29303a] hover:text-[#ba1a1a] dark:hover:text-red-400 active:scale-95 transition-all cursor-pointer"
              title="Eliminar"
            >
              <X :size="18" />
            </button>

            <div class="flex items-start gap-3 pr-11">
              <!-- Squircle 40px -->
              <div
                class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                :class="[getIconConfig(notification).bgColor, getIconConfig(notification).textColor]"
              >
                <component :is="getIconConfig(notification).component" :size="20" :stroke-width="1.75" />
              </div>

              <!-- Contenido -->
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex items-center gap-2">
                  <span
                    v-if="!notification.isRead"
                    class="w-2 h-2 rounded-full bg-[#0f766e] dark:bg-[#14b8a6] shrink-0"
                    aria-hidden="true"
                  />
                  <h3 class="text-base font-semibold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
                    {{ notification.title }}
                  </h3>
                </div>

                <p class="text-sm text-[#3e4947] dark:text-[#cbd5e1] leading-snug">
                  {{ notification.message }}
                </p>

                <p class="font-mono text-xs tabular-nums pt-0.5 text-[#57534e] dark:text-[#94a3b8]">
                  {{ getRelativeTime(notification.createdAt) }}
                </p>
              </div>
            </div>
          </article>
        </div>
      </section>
    </main>
  </div>
</template>
