<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useCashRegisterStore } from '../stores/cashRegister';
import { useCurrencyFormat } from '../composables/useCurrencyFormat';
import { useNotifications } from '../composables/useNotifications';
import FormInputCurrency from '../components/ui/FormInputCurrency.vue';
import ForcedCloseAuditModal, { type PendingForcedSession } from '../components/ForcedCloseAuditModal.vue';
import BaseButton from '@/components/ui/BaseButton.vue';
import BaseModal from '../components/ui/BaseModal.vue';
import BaseListSkeleton from '../components/ui/BaseListSkeleton.vue';
import ShiftExpensesTab from '../components/cash/ShiftExpensesTab.vue';
import OwnShiftMovementsTab from '../components/cash/OwnShiftMovementsTab.vue';
import Decimal from 'decimal.js';
import { useAuthStore } from '../stores/auth';
import { useAsyncAction } from '../composables/useAsyncAction';
import { logger } from '../utils/logger';
import {
  ArrowLeft,
  LockOpen,
  Lock,
  Store,
  CheckCircle,
  AlertTriangle,
  RefreshCw
} from 'lucide-vue-next';

type CashTab = 'shift' | 'expenses' | 'movements';

const route = useRoute();
const router = useRouter();
const cashRegisterStore = useCashRegisterStore();
const authStore = useAuthStore();
const { formatWithSign } = useCurrencyFormat();
const { showSuccess, showError, showWarning } = useNotifications();
const { execute: executeAction, isLoading: isSubmitting } = useAsyncAction();

// =============================================
// PERMISOS Y PESTAÑAS DEL WORKSPACE (?tab=shift|expenses|movements)
// =============================================
const canOpenCloseCash = computed(() => authStore.canOpenCloseCash);

const availableTabs = computed<Array<{ id: CashTab; label: string }>>(() => {
  if (authStore.isAdmin) {
    return [
      { id: 'shift', label: 'Turno' },
      { id: 'expenses', label: 'Gastos' },
      { id: 'movements', label: 'Mis Movimientos' },
    ];
  }
  if (canOpenCloseCash.value) {
    return [
      { id: 'shift', label: 'Turno' },
      { id: 'movements', label: 'Mis Movimientos' },
    ];
  }
  return [];
});

// =============================================
// FORCED CLOSE AUDIT STATE (FRD-017 / FRD-027-02)
// =============================================
const pendingForcedSessions = ref<PendingForcedSession[]>([]);
const fetchForcedSessionsError = ref(false);
const isReconcilingForced = ref(false);
const forcedReconcileError = ref<string | null>(null);
const showAuditModal = computed(() => authStore.isAdmin && pendingForcedSessions.value.length > 0);

// Sync State (C2-H2: Fail-closed con skeleton desde frame 0 para no flashear ni montar tabs antes de sincronizar)
const isLoadingWorkspace = ref(Boolean(authStore.canOpenCloseCash));
const syncError = ref<string | null>(null);

const fetchPendingForcedSessions = async () => {
  if (!authStore.isAdmin) {
    pendingForcedSessions.value = [];
    return;
  }
  fetchForcedSessionsError.value = false;
  try {
    pendingForcedSessions.value = await cashRegisterStore.fetchPendingForcedSessions(authStore.currentStore?.id);
  } catch (e) {
    console.error('🚫 [CashControl] Failed to fetch pending forced sessions:', e);
    fetchForcedSessionsError.value = true;
  }
};

const translateReconciliationError = (message?: string): string => {
  const code = (message || '').split(':')[0].trim();
  const messages: Record<string, string> = {
    INVALID_BALANCE: 'Debes declarar explícitamente el efectivo físico recuperado (0 o mayor).',
    OBSERVATION_REQUIRED: 'Debes escribir una observación breve (mínimo 5 caracteres) al cerrar un turno vencido abierto por otro usuario.',
    SESSION_NOT_FOUND: 'El turno ya no existe. Actualiza e intenta de nuevo.',
    SESSION_NOT_RECONCILABLE: 'Este turno ya fue reconciliado. Actualiza para continuar.',
    STORE_ACCESS_DENIED: 'No tienes acceso a esta tienda.',
    ADMIN_ONLY_ACTION: 'Solo el Administrador puede ejecutar cierres forzosos administrativos.',
    EMPLOYEE_NOT_FOUND: 'Tu usuario no está registrado como empleado de esta tienda.',
    INSUFFICIENT_PERMISSIONS: 'No tienes permiso para reconciliar cierres de caja. Consulta con el administrador.',
    AUDIT_ACTOR_UNRESOLVABLE: 'Tu usuario no puede firmar la auditoría. Pide a un administrador que reconcilie el turno.',
  };
  return messages[code] || 'No se pudo reconciliar el turno. Intenta de nuevo.';
};

// Post-Cierre Confirmation State (POL-SEG-01 v1.5: empleados NUNCA ven esperado/diferencia; Admin sí)
const closedSealSummary = ref<{
  sealedWithAlert: boolean;
  closedByName?: string;
  expectedEfectivo?: number;
  actualEfectivo?: number;
  difference?: number;
} | null>(null);

// Assisted Close Retry State (Cierre Asistido 3 intentos)
const assistedRetryNotice = ref<{
  attemptsUsed: number;
  attemptsRemaining: number;
  message: string;
} | null>(null);

// Computed State
const currentActorId = computed(() => authStore.currentUser?.employeeId || authStore.currentUser?.id || null);
const pendingOpenerExpiredSession = computed(() => {
  const forced = cashRegisterStore.pendingForcedSessionInfo;
  if (!forced || authStore.isAdmin || !currentActorId.value) return null;
  return forced.openedBy === currentActorId.value ? forced : null;
});
const isClosingMode = computed(() => cashRegisterStore.isOpen || Boolean(pendingOpenerExpiredSession.value));
const isOpening = computed(() => !isClosingMode.value);
const isStale = computed(() => cashRegisterStore.isStaleSession || Boolean(pendingOpenerExpiredSession.value));
const staleDate = computed(() => {
  if (cashRegisterStore.staleSessionDate) return cashRegisterStore.staleSessionDate;
  if (!pendingOpenerExpiredSession.value?.openedAt) return '';
  return new Date(pendingOpenerExpiredSession.value.openedAt).toLocaleDateString('es-CO', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
});

// Prioridad Compuerta F (N5): bloquea navegación y cambio de pestaña si +24h o reconciliación forzada pendiente
const isForcedGateLocked = computed(
  () => showAuditModal.value || (isStale.value && canOpenCloseCash.value)
);

const resolveAuthorizedTab = (requested?: unknown): CashTab => {
  if (!canOpenCloseCash.value) return 'movements';
  if (isForcedGateLocked.value) return 'shift';
  if (requested === 'expenses' && authStore.isAdmin) return 'expenses';
  if (requested === 'movements') return 'movements';
  return 'shift';
};

const activeTab = ref<CashTab>(resolveAuthorizedTab(route?.query?.tab));
const isHeaderCollapsed = ref(false);

const normalizeRouteTabIfNeeded = (requested: unknown, resolved: CashTab) => {
  if (!route || typeof router.replace !== 'function') return;
  if (requested !== undefined && requested !== resolved) {
    router.replace({ query: { ...route.query, tab: resolved } });
  }
};

watch(
  () => [route?.query?.tab, authStore.isAdmin, canOpenCloseCash.value, isForcedGateLocked.value] as const,
  ([requested]) => {
    const resolved = resolveAuthorizedTab(requested);
    activeTab.value = resolved;
    isHeaderCollapsed.value = false;
    normalizeRouteTabIfNeeded(requested, resolved);
  },
  { immediate: true }
);

const selectTab = (tab: CashTab) => {
  if (isForcedGateLocked.value && tab !== 'shift') return;
  const resolved = resolveAuthorizedTab(tab);
  activeTab.value = resolved;
  isHeaderCollapsed.value = false;
  if (route && typeof router.replace === 'function') {
    router.replace({ query: { ...route.query, tab: resolved } });
  }
  if (resolved === 'shift') {
    void syncWorkspace();
  }
};

const syncWorkspace = async () => {
  if (!canOpenCloseCash.value) {
    syncError.value = null;
    isLoadingWorkspace.value = false;
    return;
  }

  const storeId = authStore.currentStore?.id || authStore.currentUser?.storeId;
  if (!storeId) {
    syncError.value = 'No hay una tienda activa cargada. Inicia sesión nuevamente.';
    isLoadingWorkspace.value = false;
    return;
  }

  isLoadingWorkspace.value = true;
  syncError.value = null;

  try {
    logger.log('🔍 [CashControl] Syncing Status for Store:', storeId);
    const result = await cashRegisterStore.syncFromBackend(storeId, { throwOnError: true });
    logger.log('✅ [CashControl] Sync Result:', {
      isOpen: cashRegisterStore.isOpen,
      result,
      session: cashRegisterStore.currentSession
    });

    const usedAttempts =
      cashRegisterStore.currentSession?.closingAttempts ||
      cashRegisterStore.pendingForcedSessionInfo?.closingAttempts ||
      0;
    if (usedAttempts > 0 && usedAttempts < 3) {
      assistedRetryNotice.value = {
        attemptsUsed: usedAttempts,
        attemptsRemaining: 3 - usedAttempts,
        message: 'Tienes un intento previo de conteo pendiente de completar.',
      };
    }

    await fetchPendingForcedSessions();
  } catch (e: any) {
    console.error('🚫 [CashControl] Mount Error:', e);
    syncError.value =
      e?.message ||
      cashRegisterStore.lastSyncError ||
      'No se pudo sincronizar el estado de la caja con el servidor.';
  } finally {
    isLoadingWorkspace.value = false;
  }
};

onMounted(() => {
  syncWorkspace();
});

const handleAuditConfirm = async (sessionId: string, actualBalance: number, forcedNotes?: string) => {
  const employeeId = authStore.currentUser?.employeeId || authStore.currentUser?.id;
  if (!employeeId) {
    forcedReconcileError.value = 'No se encontró el ID del usuario para la reconciliación.';
    showError(forcedReconcileError.value);
    return;
  }

  isReconcilingForced.value = true;
  forcedReconcileError.value = null;
  try {
    await cashRegisterStore.reconcileForcedClose(sessionId, employeeId, actualBalance, forcedNotes);

    pendingForcedSessions.value = pendingForcedSessions.value.filter(s => s.id !== sessionId);
    let syncRefreshFailed = false;
    if (pendingForcedSessions.value.length === 0 && authStore.currentStore?.id) {
      try {
        await cashRegisterStore.syncFromBackend(authStore.currentStore.id);
      } catch (syncErr) {
        syncRefreshFailed = true;
        logger.warn('[CashControl] Turno conciliado en BD pero falló el refresco de caja:', syncErr);
      }
    }
    if (syncRefreshFailed) {
      showWarning('Turno conciliado, pero no se pudo actualizar el estado de caja. Recarga la vista.');
    } else {
      showSuccess('Turno vencido cerrado y conciliado correctamente.');
    }
  } catch (e: any) {
    console.error('🚫 [CashControl] Reconciliation failed:', e);
    const translated = translateReconciliationError(e?.message);
    forcedReconcileError.value = translated;
    showError(translated);
  } finally {
    isReconcilingForced.value = false;
  }
};

const isShiftOwnedByOther = computed(() => {
  if (isOpening.value || authStore.isAdmin) return false;
  const openerId = cashRegisterStore.currentSession?.employeeId;
  return Boolean(openerId && openerId !== 'unknown' && currentActorId.value && openerId !== currentActorId.value);
});
const openerDisplayName = computed(() => cashRegisterStore.currentSession?.openedByName || 'otro usuario');

const title = computed(() => {
  if (!canOpenCloseCash.value) return 'Mis Movimientos del Turno';
  if (activeTab.value === 'expenses') return 'Gastos de Caja';
  if (activeTab.value === 'movements') return 'Mis Movimientos del Turno';
  if (isLoadingWorkspace.value || syncError.value) return 'Control de Caja';
  if (isStale.value) return 'Turno Expirado (+24h)';
  return isOpening.value ? 'Apertura de Caja' : 'Cierre de Caja';
});

const buttonText = computed(() => {
  if (isStale.value) return 'CERRAR TURNO EXPIRADO';
  return isOpening.value ? 'Abrir Turno' : 'Cerrar Caja';
});

const shiftOpenedMeta = computed(() => {
  const raw = cashRegisterStore.currentSession?.openingTime;
  if (!raw) return '';
  const openedDate = new Date(raw);
  if (Number.isNaN(openedDate.getTime())) return '';
  const timeStr = openedDate.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
  const diffMs = Math.max(0, Date.now() - openedDate.getTime());
  const totalMins = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const elapsed = hours >= 1 ? `Hace ${hours}h` : mins >= 1 ? `Hace ${mins}m` : 'Recién abierto';
  return `${timeStr} · ${elapsed}`;
});

// Form State (POL-SEG-01 v1.5: Nace vacío = null para prohibir envíos en blanco; solo Efectivo físico del cajón)
const amount = ref<number | null>(null);
const notes = ref('');
const amountValidationError = ref<string | null>(null);
const isAmountEmpty = computed(() => amount.value === null || !Number.isFinite(Number(amount.value)) || Number(amount.value) < 0);
const adminExpectedSummary = computed(() => (authStore.isAdmin ? cashRegisterStore.adminExpectedSummary : null));

// Ejecución online obligatoria (C2-H2: checkConnectivity: true)
const handleSubmit = async () => {
  amountValidationError.value = null;

  if (!canOpenCloseCash.value) {
    showError('No tienes permisos asignados para operar la caja.');
    return;
  }

  if (syncError.value) {
    showError('Sincroniza el estado de caja pulsando "Reintentar" antes de operar.');
    return;
  }

  if (isShiftOwnedByOther.value) {
    showError(`Solo ${openerDisplayName.value} o el Administrador pueden cerrar este turno.`);
    return;
  }

  if (amount.value === null || !Number.isFinite(Number(amount.value)) || Number(amount.value) < 0) {
    amountValidationError.value = isOpening.value
      ? 'Digita la base inicial en efectivo (si abres sin base, escribe 0).'
      : 'Digita el efectivo físico contado en el cajón (si está vacío, escribe 0).';
    return;
  }

  const parsedAmount = Number(amount.value);

  await executeAction(async () => {
    if (isOpening.value) {
      if (fetchForcedSessionsError.value) {
        showError('No se pudo verificar si hay turnos pendientes de reconciliar. Pulsa "Reintentar" antes de abrir la caja.');
        return;
      }

      if (pendingForcedSessions.value.length > 0) {
        showError('Debes reconciliar los turnos cerrados forzosamente antes de abrir una nueva caja.');
        return;
      }

      const storeId = authStore.currentStore?.id;
      if (!storeId) {
        showError('No hay tienda asociada. Cierra sesión e ingresa de nuevo.');
        return;
      }

      if (authStore.currentUser?.id) {
        const secureId = authStore.currentUser.employeeId || authStore.currentUser.id;
        await cashRegisterStore.openRegister(
          secureId,
          storeId,
          new Decimal(parsedAmount),
          notes.value
        );
      } else {
        throw new Error('Usuario no autenticado');
      }
      showSuccess('Caja abierta correctamente');
      router.push('/');
    } else {
      // Closing (POL-SEG-01 v1.5: Arqueo físico exclusivo sobre Efectivo del cajón)
      assistedRetryNotice.value = null;
      const closeResult = await cashRegisterStore.closeRegister(
        {
          efectivo: parsedAmount,
        },
        notes.value,
        authStore.currentStore?.id
      );

      if (!closeResult.success && closeResult.code === 'COUNT_MISMATCH_RETRY') {
        assistedRetryNotice.value = {
          attemptsUsed: closeResult.attemptsUsed ?? 1,
          attemptsRemaining: closeResult.attemptsRemaining ?? 2,
          message: closeResult.message || 'El conteo de efectivo no coincide con el registro del turno. Revisa y vuelve a intentar.',
        };
        showWarning(`${assistedRetryNotice.value.message} (Restan ${assistedRetryNotice.value.attemptsRemaining} intento(s))`);
        return;
      }

      if (closeResult.sealedWithAlert) {
        showWarning('Turno cerrado al 3.er intento. Se envió alerta al Administrador.');
      } else {
        showSuccess('Turno cerrado correctamente.');
      }
      closedSealSummary.value = {
        sealedWithAlert: Boolean(closeResult.sealedWithAlert),
        closedByName: closeResult.closedByName,
        expectedEfectivo: authStore.isAdmin ? closeResult.expectedEfectivo : undefined,
        actualEfectivo: authStore.isAdmin ? closeResult.actualEfectivo : undefined,
        difference: authStore.isAdmin ? closeResult.difference : undefined,
      };
    }
  }, {
    checkConnectivity: true,
    errorMessage: 'Error en la operación de caja'
  });
};

const finishClosing = () => {
  closedSealSummary.value = null;
  router.push('/');
};

const goBack = () => {
  if (isForcedGateLocked.value) return;
  if (typeof window !== 'undefined' && window.history.length > 1) {
    router.back();
  } else {
    router.push('/');
  }
};
</script>

<template>
  <div class="min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#f5f1e1] flex flex-col">
    <div class="w-full max-w-md mx-auto min-h-screen flex flex-col bg-[#fdf9e9] dark:bg-[#12161a]">
      <!-- Sticky Top Header -->
      <header class="sticky top-0 z-30 bg-[#fdf9e9] dark:bg-[#12161a] border-b border-[#e6e3d3] dark:border-[#333c48]">
        <div class="flex items-center h-14 px-2">
          <button
            type="button"
            aria-label="Volver"
            @click="goBack"
            class="w-12 h-12 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:bg-[#ece8d9] dark:active:bg-[#29303a] transition-colors"
            :class="{ 'opacity-30 cursor-not-allowed': isForcedGateLocked }"
            :disabled="isForcedGateLocked"
          >
            <ArrowLeft :size="24" :stroke-width="1.75" />
          </button>
          <div class="flex items-center gap-2 ml-1 min-w-0">
            <AlertTriangle
              v-if="activeTab === 'shift' && isStale"
              :size="18"
              class="text-[#9d4300] dark:text-amber-400 shrink-0"
            />
            <h1 class="text-[18px] leading-6 font-bold tracking-tight text-[#1c1c13] dark:text-[#f5f1e1] truncate">
              {{ title }}
            </h1>
          </div>
        </div>

        <!-- Barra de Pestañas (Segregada por Rol; oculta si !canOpenCloseCash; Smart Sticky en Gastos/Movimientos) -->
        <nav
          v-if="availableTabs.length > 1"
          data-test="cash-workspace-tabs"
          aria-label="Secciones de Control de Caja"
          role="tablist"
          class="smart-collapsible grid px-4 bg-[#fdf9e9] dark:bg-[#12161a]"
          :class="[
            availableTabs.length === 3 ? 'grid-cols-3' : 'grid-cols-2',
            isHeaderCollapsed && activeTab !== 'shift' ? 'is-hidden' : ''
          ]"
        >
          <button
            v-for="tab in availableTabs"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.id"
            :data-test="`tab-${tab.id}`"
            :disabled="isForcedGateLocked && tab.id !== 'shift'"
            @click="selectTab(tab.id)"
            class="h-12 min-h-[44px] flex items-center justify-center border-b-2 text-[14px] leading-5 transition-colors whitespace-nowrap"
            :class="[
              activeTab === tab.id
                ? 'border-[#0f766e] dark:border-[#14b8a6] font-bold text-[#0f766e] dark:text-[#14b8a6]'
                : 'border-transparent font-medium text-[#57534e] dark:text-[#a8a29e] hover:text-[#1c1c13] dark:hover:text-[#f5f1e1]',
              isForcedGateLocked && tab.id !== 'shift' ? 'opacity-40 cursor-not-allowed' : ''
            ]"
          >
            {{ tab.label }}
          </button>
        </nav>
      </header>

      <main class="flex-1 px-4 py-4 w-full flex flex-col gap-4">
        <!-- TAB 3: MIS MOVIMIENTOS DEL TURNO (Arquetipo E — Independiente de syncWorkspace de Apertura/Cierre) -->
        <OwnShiftMovementsTab
          v-if="activeTab === 'movements' || !canOpenCloseCash"
          @scroll-collapse="isHeaderCollapsed = $event"
        />

        <!-- Skeleton durante carga inicial (C2-H2: protege tanto Turno como Gastos; nunca flashear Apertura/Caja Cerrada) -->
        <BaseListSkeleton v-else-if="isLoadingWorkspace" :count="3" type="card" data-test="workspace-loading-skeleton" />

        <!-- Banner N3 Persistente de Error de Sincronización Inicial (Fail-Closed para Turno y Gastos) -->
        <div
          v-else-if="syncError"
          data-test="sync-error-banner"
          class="bg-[#ffdad6]/50 dark:bg-rose-950/30 border border-[#ba1a1a]/30 dark:border-rose-700 rounded-2xl p-4 space-y-3"
        >
          <div class="flex items-start gap-3">
            <AlertTriangle :size="20" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h3 class="text-sm font-bold text-[#93000a] dark:text-rose-200">
                No se pudo verificar el estado de la caja
              </h3>
              <p class="text-xs text-[#93000a] dark:text-rose-300 mt-1 leading-relaxed">
                {{ syncError }}
              </p>
            </div>
          </div>
          <BaseButton size="sm" variant="outline" data-test="btn-retry-sync" @click="syncWorkspace">
            <span class="flex items-center gap-1.5">
              <RefreshCw :size="14" />
              Reintentar
            </span>
          </BaseButton>
        </div>

        <!-- TAB 1: TURNO / ARQUEO -->
        <template v-else-if="activeTab === 'shift'">
          <div class="flex flex-col gap-4">
            <!-- Error de Carga de Cierres Forzados (Anti-Fallo Silencioso) -->
            <div
              v-if="fetchForcedSessionsError"
              class="bg-[#ffdad6]/50 dark:bg-rose-900/30 border border-[#ba1a1a]/40 dark:border-rose-600 rounded-2xl p-4 flex items-center justify-between gap-3"
            >
              <div class="flex items-center gap-3">
                <AlertTriangle :size="20" class="text-[#ba1a1a] dark:text-rose-400 shrink-0" />
                <p class="text-xs text-[#93000a] dark:text-rose-300 font-medium">
                  Error al verificar turnos forzados pendientes.
                </p>
              </div>
              <button
                type="button"
                @click="fetchPendingForcedSessions"
                class="px-3 py-1.5 bg-[#ba1a1a] text-white rounded-lg text-xs font-bold flex items-center gap-1.5 hover:bg-[#93000a] shrink-0"
              >
                <RefreshCw :size="14" /> Reintentar
              </button>
            </div>

            <!-- FRD-015: Stale Shift Alert Banner -->
            <div
              v-if="isStale"
              class="bg-[#ffdbca]/60 dark:bg-amber-900/30 border border-[#9d4300]/40 dark:border-amber-600 rounded-2xl p-4 animate-slide-up"
            >
              <div class="flex items-start gap-3">
                <div class="bg-[#ffdbca] dark:bg-amber-800/40 w-10 h-10 rounded-xl flex items-center justify-center shrink-0">
                  <AlertTriangle :size="22" class="text-[#9d4300] dark:text-amber-400" />
                </div>
                <div>
                  <h3 class="font-bold text-[#5c2400] dark:text-amber-200 text-sm">Turno Sin Cerrar</h3>
                  <p class="text-[#783200] dark:text-amber-300 text-xs mt-0.5 leading-relaxed">
                    Abierto el <strong>{{ staleDate }}</strong>. Ciérralo para continuar.
                  </p>
                </div>
              </div>
            </div>

            <!-- Opening State: Simple Form (Mostrador Cálido) -->
            <div
              v-if="isOpening"
              data-testid="cash-opening-panel"
              class="bg-[#ffffff] dark:bg-[#1e232a] rounded-2xl shadow-sm p-6 border border-[#e6e3d3] dark:border-[#333c48] animate-slide-up space-y-5"
            >
              <div class="flex justify-center">
                <div class="bg-[#9cf2e8]/50 dark:bg-[#0f766e]/25 w-14 h-14 rounded-2xl flex items-center justify-center">
                  <LockOpen :size="28" class="text-[#0f766e] dark:text-[#14b8a6]" />
                </div>
              </div>

              <div class="space-y-4">
                <div class="flex flex-col gap-2">
                  <label class="text-center text-[11px] font-semibold tracking-wider uppercase text-[#6e7977] dark:text-[#94a3b8]">
                    Base Inicial en Efectivo
                  </label>
                  <FormInputCurrency
                    v-model="amount"
                    :allow-null="true"
                    placeholder="0"
                    data-test="cash-amount-input"
                    data-testid="cash-opening-amount-input"
                    class="w-full h-[60px] rounded-xl bg-[#fdf9e9] dark:bg-[#12161a] border border-[#0f766e] dark:border-[#14b8a6] focus:ring-2 focus:ring-[#0f766e]/20 text-[24px] font-bold text-center font-mono tabular-nums text-[#1c1c13] dark:text-[#f5f1e1]"
                    :autofocus="true"
                    :disabled="!canOpenCloseCash"
                    @update:modelValue="amountValidationError = null"
                  />
                  <p
                    v-if="amountValidationError"
                    data-test="opening-amount-error"
                    class="mt-1 text-xs text-[#ba1a1a] dark:text-rose-400 text-center"
                  >
                    {{ amountValidationError }}
                  </p>
                </div>

                <div class="flex flex-col gap-1.5">
                  <label class="text-[12px] font-semibold text-[#3e4947] dark:text-[#cbd5e1]">
                    Nota (opcional)
                  </label>
                  <textarea
                    v-model="notes"
                    rows="3"
                    class="w-full rounded-xl bg-[#fdf9e9] dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48] focus:border-[#0f766e] dark:focus:border-[#14b8a6] px-3.5 py-2.5 text-sm text-[#1c1c13] dark:text-[#f5f1e1] resize-none outline-none placeholder:text-[#6e7977]"
                    placeholder="Observación de apertura..."
                    :disabled="!canOpenCloseCash"
                  ></textarea>
                </div>
              </div>
            </div>

            <!-- Closing State: Fidelidad 1:1 Stitch c2_turno.html -->
            <div v-else data-testid="cash-closing-panel" class="flex flex-col gap-4 animate-slide-up">
              <!-- Compact Shift Status Row -->
              <div class="flex items-center justify-between py-1">
                <div class="flex flex-col gap-0.5">
                  <div class="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      class="w-2.5 h-2.5 rounded-full bg-[#0f766e] dark:bg-[#14b8a6] inline-block shrink-0"
                    ></span>
                    <span class="text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">Turno abierto</span>
                  </div>
                  <span v-if="shiftOpenedMeta" class="text-xs pl-[18px] text-[#57534e] dark:text-[#a8a29e]">
                    {{ shiftOpenedMeta }}
                  </span>
                </div>
                <span class="px-2.5 py-1 rounded-full bg-[#ece8d9] dark:bg-[#29303a] text-[#3e4947] dark:text-[#cbd5e1] text-[11px] font-semibold">
                  {{ authStore.isAdmin ? 'Admin' : 'Cajero' }}
                </span>
              </div>

              <!-- Banner Propiedad Estricta del Turno (POL-SEG-03) -->
              <div
                v-if="isShiftOwnedByOther"
                class="bg-[#ffdad6]/50 dark:bg-rose-900/30 border border-[#ba1a1a]/40 dark:border-rose-600 rounded-2xl p-4"
              >
                <div class="flex items-start gap-3">
                  <AlertTriangle :size="22" class="text-[#ba1a1a] dark:text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <h4 class="font-bold text-[#93000a] dark:text-rose-200 text-sm">Turno de {{ openerDisplayName }}</h4>
                    <p class="text-[#93000a] dark:text-rose-300 text-xs mt-0.5 leading-relaxed">
                      Solo quien lo abrió o el Administrador pueden cerrarlo.
                    </p>
                  </div>
                </div>
              </div>

              <!-- Banner Cierre Asistido (Solo Empleados — Intentos 1 y 2 sin revelar esperado) -->
              <div
                v-if="!authStore.isAdmin && assistedRetryNotice"
                class="bg-[#ffdbca]/60 dark:bg-amber-900/30 border border-[#9d4300]/40 dark:border-amber-600 rounded-2xl p-4"
                data-test="assisted-retry-banner"
              >
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <h4 class="font-bold text-[#5c2400] dark:text-amber-200 text-sm">Revisa tu conteo</h4>
                    <p class="text-[#783200] dark:text-amber-300 text-xs mt-1 leading-relaxed">
                      {{ assistedRetryNotice.message }}
                    </p>
                  </div>
                  <span class="shrink-0 px-2.5 py-1 rounded-full bg-[#ffdbca] dark:bg-amber-800/60 text-[#5c2400] dark:text-amber-100 text-[11px] font-bold">
                    Intento {{ assistedRetryNotice.attemptsUsed }} de 3
                  </span>
                </div>
              </div>

              <!-- Expected Cash Read Model (EXCLUSIVO ADMINISTRADOR — Autoridad del Servidor) -->
              <section
                v-if="authStore.isAdmin && adminExpectedSummary"
                data-test="admin-expected-summary"
                class="flex flex-col gap-5 py-2"
              >
                <div class="flex items-center flex-col justify-center text-center gap-2">
                  <span class="text-[11px] font-semibold tracking-wider uppercase text-[#005c55] dark:text-[#80d5cb]">
                    EFECTIVO ESPERADO
                  </span>
                  <span class="font-mono tabular-nums text-3xl font-extrabold text-[#0f766e] dark:text-[#14b8a6]">
                    {{ formatWithSign(adminExpectedSummary.efectivo) }}
                  </span>
                </div>
                <div class="grid grid-cols-2 gap-6">
                  <div class="flex flex-col items-center text-center gap-1.5">
                    <span class="text-[11px] font-semibold tracking-wider uppercase text-[#57534e] dark:text-[#a8a29e]">
                      NEQUI
                    </span>
                    <span class="font-mono tabular-nums text-[15px] leading-5 font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
                      {{ formatWithSign(adminExpectedSummary.nequi) }}
                    </span>
                  </div>
                  <div class="flex flex-col items-center text-center gap-1.5">
                    <span class="text-[11px] font-semibold tracking-wider uppercase text-[#57534e] dark:text-[#a8a29e]">
                      LLAVE BRE-B
                    </span>
                    <span class="font-mono tabular-nums text-[15px] leading-5 font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
                      {{ formatWithSign(adminExpectedSummary.llave_bre) }}
                    </span>
                  </div>
                </div>
              </section>

              <!-- Physical Cash Count Section -->
              <section class="flex flex-col gap-4">
                <div class="flex flex-col gap-2">
                  <label class="text-center text-[11px] font-semibold tracking-wider uppercase text-[#6e7977] dark:text-[#94a3b8]">
                    Efectivo en Cajón
                  </label>
                  <FormInputCurrency
                    v-model="amount"
                    :allow-null="true"
                    placeholder="0"
                    data-test="cash-amount-input"
                    data-testid="cash-closing-amount-input"
                    class="w-full h-[60px] rounded-xl bg-[#fdf9e9] dark:bg-[#1e232a] border border-[#0f766e] dark:border-[#14b8a6] focus:ring-2 focus:ring-[#0f766e]/20 text-center font-mono tabular-nums text-[24px] font-bold text-[#1c1c13] dark:text-[#f5f1e1] outline-none"
                    :disabled="!canOpenCloseCash || isShiftOwnedByOther"
                    @update:modelValue="amountValidationError = null"
                  />
                  <p
                    v-if="amountValidationError"
                    data-test="closing-amount-error"
                    class="mt-1 text-xs text-[#ba1a1a] dark:text-rose-400 text-center"
                  >
                    {{ amountValidationError }}
                  </p>
                </div>

                <div class="flex flex-col gap-1.5">
                  <label class="text-[12px] font-semibold text-[#3e4947] dark:text-[#cbd5e1]">
                    Nota (opcional)
                  </label>
                  <textarea
                    v-model="notes"
                    rows="3"
                    class="w-full rounded-xl bg-[#fdf9e9] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] focus:border-[#0f766e] dark:focus:border-[#14b8a6] focus:ring-1 focus:ring-[#0f766e]/20 px-3.5 py-2.5 text-sm text-[#1c1c13] dark:text-[#f5f1e1] resize-none outline-none placeholder:text-[#6e7977]"
                    placeholder="Observación del cierre..."
                    :disabled="!canOpenCloseCash || isShiftOwnedByOther"
                  ></textarea>
                </div>
              </section>
            </div>
          </div>

          <!-- Primary CTA Button -->
          <div class="pt-2 pb-4">
            <BaseButton
              @click="handleSubmit"
              :loading="isSubmitting"
              :disabled="isSubmitting || !canOpenCloseCash || isShiftOwnedByOther || Boolean(syncError) || isAmountEmpty"
              :variant="isOpening ? 'success' : 'primary'"
              :data-testid="isOpening ? 'cash-open-submit-btn' : 'cash-close-submit-btn'"
              class="w-full h-[52px] rounded-xl font-bold text-sm shadow-sm bg-[#0f766e] hover:bg-[#005c55] text-white"
            >
              <div class="flex items-center justify-center gap-2">
                <component :is="isOpening ? Store : Lock" :size="20" />
                <span>{{ buttonText }}</span>
              </div>
            </BaseButton>
          </div>
        </template>

        <!-- TAB 2: GASTOS OPEX DEL TURNO (Estrictamente Admin) -->
        <ShiftExpensesTab
          v-else-if="activeTab === 'expenses' && authStore.isAdmin"
          :session-id="cashRegisterStore.currentSession?.id ?? null"
          :is-open="cashRegisterStore.isOpen"
          :is-header-collapsed="isHeaderCollapsed"
          @expense-registered="syncWorkspace"
          @scroll-collapse="isHeaderCollapsed = $event"
        />
      </main>
    </div>

    <!-- FRD-027-02 R5: Forced Close Audit Modal (Admin-only con declaración obligatoria de efectivo) -->
    <ForcedCloseAuditModal
      :isVisible="showAuditModal"
      :pendingSessions="pendingForcedSessions"
      :isSubmitting="isReconcilingForced"
      :errorMessage="forcedReconcileError"
      @confirm="handleAuditConfirm"
    />

    <!-- Post-Cierre Blind Confirmation Modal en BaseModal (POL-SEG-01: Cero exposición de esperado/diferencia) -->
    <BaseModal
      :model-value="Boolean(closedSealSummary)"
      variant="dialog"
      :show-drag-handle="false"
      :show-close-button="false"
      data-test="blind-close-modal"
      data-testid="cash-close-modal"
      @update:model-value="(val) => !val && finishClosing()"
    >
      <div v-if="closedSealSummary" class="p-6 flex flex-col items-center text-center gap-4">
        <div
          class="w-14 h-14 rounded-full flex items-center justify-center"
          :class="
            closedSealSummary.sealedWithAlert
              ? 'bg-[#ffdbca] text-[#9d4300] dark:bg-amber-900/30 dark:text-amber-400'
              : 'bg-[#0f766e]/10 text-[#0f766e] dark:bg-[#14b8a6]/15 dark:text-[#14b8a6]'
          "
        >
          <AlertTriangle v-if="closedSealSummary.sealedWithAlert" :size="32" />
          <CheckCircle v-else :size="32" />
        </div>
        <div class="flex flex-col gap-1">
          <h3 class="text-[20px] leading-7 font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
            {{ closedSealSummary.sealedWithAlert ? 'Turno Cerrado con Alerta' : 'Turno Cerrado' }}
          </h3>
          <p class="text-sm text-[#57534e] dark:text-[#a8a29e]">
            {{
              closedSealSummary.sealedWithAlert
                ? 'Cerrado en el 3.er intento. Se notificó al Administrador.'
                : 'Conteo guardado.'
            }}
          </p>
        </div>

        <div
          v-if="authStore.isAdmin && typeof closedSealSummary.difference === 'number'"
          data-test="admin-close-diff-summary"
          class="w-full px-2 py-2 flex flex-col text-left gap-3 text-sm"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-[#57534e] dark:text-[#a8a29e]">Esperado en cajón:</span>
            <span class="font-mono tabular-nums font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
              {{ formatWithSign(closedSealSummary.expectedEfectivo ?? 0) }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-[#57534e] dark:text-[#a8a29e]">Contado en cajón:</span>
            <span class="font-mono tabular-nums font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
              {{ formatWithSign(closedSealSummary.actualEfectivo ?? 0) }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2 pt-2 border-t border-[#e6e3d3] dark:border-[#333c48]">
            <span class="font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">Diferencia exacta:</span>
            <span
              class="font-mono tabular-nums font-bold"
              :class="
                (closedSealSummary.difference ?? 0) === 0
                  ? 'text-[#0f766e] dark:text-[#14b8a6]'
                  : (closedSealSummary.difference ?? 0) > 0
                    ? 'text-[#0f766e] dark:text-[#14b8a6]'
                    : 'text-[#ba1a1a] dark:text-rose-400'
              "
            >
              {{ formatWithSign(closedSealSummary.difference ?? 0) }}
            </span>
          </div>
        </div>

        <BaseButton
          data-testid="cash-close-confirm-btn"
          @click="finishClosing"
          class="w-full h-[48px] rounded-xl bg-[#0f766e] hover:bg-[#005c55] text-white font-bold"
        >
          Aceptar y Finalizar
        </BaseButton>
      </div>
    </BaseModal>
  </div>
</template>

<style scoped>
.animate-slide-up {
  animation: slideUp 0.4s ease-out;
}
@keyframes slideUp {
  from { opacity: 0; transform: translateY(20px); }
  to { opacity: 1; transform: translateY(0); }
}
.smart-collapsible {
  overflow: hidden;
  max-height: 96px;
  opacity: 1;
  transition: max-height 0.25s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}
.smart-collapsible.is-hidden {
  max-height: 0;
  opacity: 0;
  pointer-events: none;
}
</style>
