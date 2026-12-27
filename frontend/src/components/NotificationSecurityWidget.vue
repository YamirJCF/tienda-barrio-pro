<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useDevicesStore } from '../stores/devices';
import {
  Check,
  X,
  Smartphone,
  Monitor,
  UserX,
  Clock,
} from 'lucide-vue-next';

const devicesStore = useDevicesStore();

onMounted(() => {
  devicesStore.fetchPendingRequests();
  devicesStore.fetchConnectedDevices();
});

const hasPending = computed(() => devicesStore.pendingRequests.length > 0);
const hasConnected = computed(() => devicesStore.connectedDevices.length > 0);
const requestCount = computed(() => devicesStore.pendingRequests.length);
const connectedCount = computed(() => devicesStore.connectedDevices.length);
const isVisible = computed(() => hasPending.value || hasConnected.value);

const isDesktopAgent = (ua: string): boolean => {
  return Boolean(ua && (ua.includes('Windows') || ua.includes('Mac')));
};

const parseDevice = (ua: string): string => {
  if (!ua) return 'Dispositivo';
  if (ua.includes('iPhone')) return 'iPhone';
  if (ua.includes('Android')) return 'Android';
  if (ua.includes('Windows')) return 'Windows';
  if (ua.includes('Mac')) return 'Mac';
  return 'Dispositivo';
};

const formatDate = (isoDate: string): string => {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  return date.toLocaleDateString('es-CO', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};
</script>

<template>
  <section v-if="isVisible" aria-label="Control de Accesos" class="space-y-5 relative">
    <!-- Loading subtle indicator -->
    <div
      v-if="devicesStore.isLoading"
      class="text-xs font-mono text-[#57534e] dark:text-[#94a3b8] px-1"
    >
      Sincronizando accesos...
    </div>

    <!-- Sub-bloque A: Solicitudes pendientes (N) -->
    <div v-if="hasPending" class="space-y-3">
      <h2 class="text-xs font-bold text-[#9d4300] dark:text-orange-300 flex items-center gap-1.5 px-1">
        <Clock :size="15" />
        <span>Solicitudes pendientes ({{ requestCount }})</span>
      </h2>

      <div class="space-y-4">
        <div
          v-for="req in devicesStore.pendingRequests"
          :key="req.id"
          :data-testid="`pending-device-${req.id}`"
          class="space-y-2.5 py-1"
        >
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-10 h-10 rounded-xl bg-[#ffdbca] dark:bg-orange-950/50 text-[#9d4300] dark:text-orange-300 flex items-center justify-center shrink-0">
                <component :is="isDesktopAgent(req.userAgent) ? Monitor : Smartphone" :size="20" />
              </div>
              <div class="min-w-0">
                <p class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
                  {{ req.employeeName }}
                </p>
                <p class="text-xs font-mono tabular-nums text-[#57534e] dark:text-[#94a3b8] truncate">
                  {{ parseDevice(req.userAgent) }} · {{ formatDate(req.requestedAt) }}
                </p>
              </div>
            </div>
          </div>

          <div class="flex gap-2">
            <button
              type="button"
              @click="devicesStore.approveDevice(req.id)"
              class="flex-1 h-11 min-h-[44px] rounded-xl bg-[#0f766e] hover:bg-[#005c55] text-white text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            >
              <Check :size="15" />
              <span>Aprobar</span>
            </button>
            <button
              type="button"
              @click="devicesStore.rejectRequest(req.id)"
              class="flex-1 h-11 min-h-[44px] rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] hover:bg-[#ffdad6]/40 dark:hover:bg-red-950/30 text-[#ba1a1a] dark:text-red-400 text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            >
              <X :size="15" />
              <span>Rechazar</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sub-bloque B: Dispositivos conectados (N) -->
    <div v-if="hasConnected" class="space-y-3">
      <h2 class="text-xs font-bold text-[#3e4947] dark:text-[#cbd5e1] px-1">
        Dispositivos conectados ({{ connectedCount }})
      </h2>

      <div class="space-y-3">
        <div
          v-for="device in devicesStore.connectedDevices"
          :key="device.id"
          :data-testid="`connected-device-${device.id}`"
          class="flex items-center justify-between gap-3"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-9 h-9 rounded-xl bg-[#9cf2e8]/40 dark:bg-[#0f766e]/25 flex items-center justify-center text-[#0f766e] dark:text-[#14b8a6] relative shrink-0">
              <component :is="isDesktopAgent(device.userAgent) ? Monitor : Smartphone" :size="18" />
              <span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#0f766e] dark:bg-[#14b8a6] ring-2 ring-[#fdf9e9] dark:ring-[#12161a]" />
            </div>
            <div class="min-w-0">
              <p class="text-base font-semibold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
                {{ device.employeeName }}
              </p>
              <p class="text-xs text-[#57534e] dark:text-[#94a3b8]">
                {{ parseDevice(device.userAgent) }}
              </p>
            </div>
          </div>

          <button
            type="button"
            :aria-label="`Desconectar dispositivo de ${device.employeeName}`"
            @click="devicesStore.revokeDevice(device.id)"
            class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[#ba1a1a] dark:text-red-400 hover:bg-[#ffdad6]/40 dark:hover:bg-red-950/30 active:scale-95 transition-all shrink-0 cursor-pointer"
            title="Revocar Acceso"
          >
            <UserX :size="20" />
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
