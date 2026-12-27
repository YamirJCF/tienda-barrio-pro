<script setup lang="ts">
/**
 * GlobalAccessRequestModal
 * OT-5: Blocking modal overlay for admin — fires when an employee requests access.
 *
 * Visibility: pendingRequests.length > 0 && !isModalMinimized
 * Rendered via <Teleport to="body"> at z-[400] — above CriticalAlertModal (z-[300]).
 *
 * Actions:
 *   Aprobar  → devicesStore.approveDevice(id)   (server UPDATE → Realtime closes modal)
 *   Rechazar → devicesStore.rejectRequest(id)    (server UPDATE → Realtime closes modal)
 *   Ignorar  → isModalMinimized = true           (client only — no server call)
 */
import { computed, ref } from 'vue';
import { useDevicesStore } from '../stores/devices';
import { ShieldCheck, Check, X, Smartphone, Monitor, Clock } from 'lucide-vue-next';

const devicesStore = useDevicesStore();

const isVisible = computed(
  () => devicesStore.pendingRequests.length > 0 && !devicesStore.isModalMinimized
);

const primaryRequest = computed(() => devicesStore.pendingRequests[0] ?? null);
const extraCount = computed(() => Math.max(0, devicesStore.pendingRequests.length - 1));
const loadingAction = ref<'approve' | 'reject' | null>(null);

const formatTime = (isoDate: string): string => {
  if (!isoDate) return '';
  return new Date(isoDate).toLocaleTimeString('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
  });
};

const isDesktopAgent = (ua: string): boolean => {
  return Boolean(ua && (ua.includes('Windows') || ua.includes('Mac')));
};

const parseDevice = (ua: string): string => {
  if (!ua || ua === 'N/A') return 'Dispositivo desconocido';
  if (ua.includes('iPhone')) return 'iPhone';
  if (ua.includes('Android')) return 'Android';
  if (ua.includes('Windows')) return 'Windows';
  if (ua.includes('Mac')) return 'Mac';
  return 'Dispositivo';
};

const handleApprove = async () => {
  if (!primaryRequest.value || loadingAction.value) return;
  loadingAction.value = 'approve';
  try {
    await devicesStore.approveDevice(primaryRequest.value.id);
  } finally {
    loadingAction.value = null;
  }
};

const handleReject = async () => {
  if (!primaryRequest.value || loadingAction.value) return;
  loadingAction.value = 'reject';
  try {
    await devicesStore.rejectRequest(primaryRequest.value.id);
  } finally {
    loadingAction.value = null;
  }
};

const handleMinimize = () => {
  devicesStore.isModalMinimized = true;
};
</script>

<template>
  <Teleport to="body">
    <Transition name="modal-global">
      <div
        v-if="isVisible && primaryRequest"
        class="fixed inset-0 z-[400] flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="access-modal-title"
      >
        <!-- Overlay translúcido (no cierra al hacer click) -->
        <div class="absolute inset-0 bg-black/60 backdrop-blur-[2px]" />

        <!-- Modal Card (Stitch 50e8b310: max-w-[340px] rounded-3xl) -->
        <div
          class="relative w-full max-w-[340px] mx-auto bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-3xl p-6 shadow-xl animate-scale-in"
        >
          <!-- 1) Cabecera en fila -->
          <div class="flex items-center gap-3.5">
            <div class="w-12 h-12 rounded-2xl bg-[#ffdbca] dark:bg-orange-950/50 flex items-center justify-center shrink-0">
              <ShieldCheck class="text-[#9d4300] dark:text-orange-300" :size="24" :stroke-width="1.8" />
            </div>
            <div class="min-w-0">
              <p class="text-[11px] font-bold uppercase tracking-wider text-[#9d4300] dark:text-orange-300">
                SOLICITUD DE ACCESO
              </p>
              <h2
                id="access-modal-title"
                class="text-xl font-bold text-[#1c1c13] dark:text-[#f5f1e1] truncate mt-0.5 leading-6"
              >
                {{ primaryRequest.employeeName }}
              </h2>
            </div>
          </div>

          <!-- 2) Detalles del dispositivo -->
          <div class="my-5 space-y-2.5">
            <div class="flex items-center gap-2.5">
              <component
                :is="isDesktopAgent(primaryRequest.userAgent) ? Monitor : Smartphone"
                :size="18"
                class="text-[#0f766e] dark:text-[#14b8a6] shrink-0"
              />
              <span class="text-sm font-semibold text-[#57534e] dark:text-[#cbd5e1]">
                {{ parseDevice(primaryRequest.userAgent) }}
              </span>
            </div>

            <div class="flex items-center gap-2.5">
              <Clock :size="18" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <span class="text-[13px] font-semibold font-mono tabular-nums text-[#57534e] dark:text-[#cbd5e1]">
                Solicitado a las {{ formatTime(primaryRequest.requestedAt) }}
              </span>
            </div>

            <div v-if="extraCount > 0" class="pt-1">
              <span class="inline-flex items-center bg-[#ffdbca] dark:bg-orange-950/50 text-[#9d4300] dark:text-orange-300 text-xs font-bold px-2.5 py-1 rounded-full">
                +{{ extraCount }} más esperando
              </span>
            </div>
          </div>

          <!-- 3) Divisor horizontal -->
          <div class="h-px bg-[#e6e3d3] dark:bg-[#333c48] mb-5" />

          <!-- 4) Acciones en columna -->
          <div class="flex flex-col gap-2.5">
            <button
              id="modal-btn-approve"
              type="button"
              @click="handleApprove"
              :disabled="!!loadingAction"
              class="w-full h-12 rounded-xl bg-[#0f766e] hover:bg-[#005c55] disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold text-base flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
            >
              <span v-if="loadingAction === 'approve'" class="h-4 w-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
              <Check v-else :size="20" :stroke-width="2.25" />
              <span>Aprobar Acceso</span>
            </button>

            <button
              id="modal-btn-reject"
              type="button"
              @click="handleReject"
              :disabled="!!loadingAction"
              class="w-full h-11 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#ffdad6]/40 dark:hover:bg-red-950/30 disabled:opacity-60 disabled:cursor-not-allowed text-[#ba1a1a] dark:text-red-400 font-semibold text-base flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
            >
              <span v-if="loadingAction === 'reject'" class="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" />
              <X v-else :size="20" :stroke-width="2.25" />
              <span>Rechazar</span>
            </button>

            <button
              id="modal-btn-minimize"
              type="button"
              @click="handleMinimize"
              :disabled="!!loadingAction"
              class="w-full h-10 text-xs font-medium text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#f5f1e1] disabled:opacity-40 transition-colors cursor-pointer"
            >
              Ignorar por ahora
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-global-enter-active,
.modal-global-leave-active {
  transition: opacity 0.25s ease;
}

.modal-global-enter-from,
.modal-global-leave-to {
  opacity: 0;
}

.animate-scale-in {
  animation: scaleIn 0.25s cubic-bezier(0.25, 1, 0.5, 1);
}

@keyframes scaleIn {
  from {
    opacity: 0;
    transform: scale(0.88);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
</style>
