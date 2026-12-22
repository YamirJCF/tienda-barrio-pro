<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useCashRegisterStore } from '../stores/cashRegister';
import { useAuthStore } from '../stores/auth';
import { useDevicesStore } from '../stores/devices';
import {
  ArrowLeft,
  Users,
  Banknote,
  ReceiptText,
  PackagePlus,
  ClipboardCheck,
  Store,
  ShieldCheck,
  Lock,
  ChevronRight,
} from 'lucide-vue-next';
import BottomNav from '../components/BottomNav.vue';
import UserProfileSidebar from '../components/UserProfileSidebar.vue';

const router = useRouter();
const cashRegisterStore = useCashRegisterStore();
const authStore = useAuthStore();
const devicesStore = useDevicesStore();

const showProfileSidebar = ref(false);
const isInitialLoading = ref(false);

const isAdmin = computed(() => authStore.isAdmin);
const isCashOpen = computed(() => cashRegisterStore.isOpen);
const pendingDevicesCount = computed(() => devicesStore.pendingRequests.length);

const userInitials = computed(() => {
  const name = authStore.currentUser?.name?.trim() || authStore.currentStore?.storeName?.trim() || 'YL';
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.substring(0, 2).toUpperCase() || 'YL';
});

onMounted(async () => {
  const activeStoreId = authStore.currentStore?.id || authStore.currentUser?.storeId;
  if (!activeStoreId) return;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await cashRegisterStore.syncFromBackend(activeStoreId);
    isInitialLoading.value = false;
    return;
  }

  isInitialLoading.value = true;
  try {
    await Promise.all([
      cashRegisterStore.syncFromBackend(activeStoreId),
      isAdmin.value ? devicesStore.fetchPendingRequests() : Promise.resolve(),
    ]);
  } finally {
    isInitialLoading.value = false;
  }
});

const goBack = () => {
  router.push('/');
};

const navigateTo = (route: string) => {
  router.push(route);
};
</script>

<template>
  <div
    class="h-[100dvh] w-full flex flex-col overflow-hidden pb-16 bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#e2e8f0]"
  >
    <!-- TopAppBar -->
    <header class="w-full max-w-md mx-auto flex items-center justify-between px-4 pt-3.5 pb-2.5 bg-[#fdf9e9] dark:bg-[#12161a] shadow-[0_2px_8px_rgba(28,28,19,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.25)] shrink-0 z-10">
      <div class="flex items-center gap-3">
        <button
          type="button"
          @click="goBack"
          aria-label="Volver al inicio"
          class="w-10 h-10 -ml-2 flex items-center justify-center rounded-full text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede] dark:hover:bg-[#1e232a] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
        >
          <ArrowLeft :size="22" :stroke-width="2" />
        </button>
        <h1 class="text-xl font-bold tracking-tight text-[#1c1c13] dark:text-[#e2e8f0]">
          Administración
        </h1>
      </div>

      <button
        type="button"
        @click="showProfileSidebar = true"
        aria-label="Perfil de usuario"
        class="w-9 h-9 rounded-full bg-[#0f766e] dark:bg-[#14b8a6] text-white dark:text-[#12161a] flex items-center justify-center text-xs font-bold tracking-wide hover:opacity-90 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
      >
        {{ userInitials }}
      </button>
    </header>

    <!-- Estado de Carga / Skeleton (Contrato Stitch c42df4fc) -->
    <main
      v-if="isInitialLoading"
      aria-busy="true"
      aria-label="Cargando opciones de administración"
      class="flex-1 w-full max-w-md mx-auto px-4 flex flex-col justify-between overflow-hidden gap-6 pt-4 pb-6 animate-pulse"
    >
      <section>
        <div class="h-3 w-32 rounded-full bg-[#e6e3d3] dark:bg-[#29303a] mb-3 mx-1"></div>
        <div class="py-3 px-1 flex items-center justify-between">
          <div class="flex items-center gap-3.5">
            <div class="w-9 h-9 rounded-xl bg-[#e6e3d3] dark:bg-[#29303a]"></div>
            <div class="space-y-2">
              <div class="h-3.5 w-40 rounded-full bg-[#e6e3d3] dark:bg-[#29303a]"></div>
              <div class="h-2.5 w-28 rounded-full bg-[#e6e3d3]/70 dark:bg-[#29303a]/70"></div>
            </div>
          </div>
          <div class="w-5 h-5 rounded-full bg-[#e6e3d3] dark:bg-[#29303a]"></div>
        </div>
      </section>

      <section>
        <div class="h-3 w-36 rounded-full bg-[#e6e3d3] dark:bg-[#29303a] mb-3 mx-1"></div>
        <div v-for="i in 4" :key="i" class="py-3 px-1 flex items-center justify-between">
          <div class="flex items-center gap-3.5">
            <div class="w-9 h-9 rounded-xl bg-[#e6e3d3] dark:bg-[#29303a]"></div>
            <div class="space-y-2">
              <div class="h-3.5 w-36 rounded-full bg-[#e6e3d3] dark:bg-[#29303a]"></div>
              <div class="h-2.5 w-44 rounded-full bg-[#e6e3d3]/70 dark:bg-[#29303a]/70"></div>
            </div>
          </div>
          <div class="w-3 h-4 rounded bg-[#e6e3d3]/70 dark:bg-[#29303a]/70"></div>
        </div>
      </section>

      <section>
        <div class="h-3 w-28 rounded-full bg-[#e6e3d3] dark:bg-[#29303a] mb-3 mx-1"></div>
        <div v-for="i in 2" :key="i" class="py-3 px-1 flex items-center justify-between">
          <div class="flex items-center gap-3.5">
            <div class="w-9 h-9 rounded-xl bg-[#e6e3d3] dark:bg-[#29303a]"></div>
            <div class="space-y-2">
              <div class="h-3.5 w-40 rounded-full bg-[#e6e3d3] dark:bg-[#29303a]"></div>
              <div class="h-2.5 w-32 rounded-full bg-[#e6e3d3]/70 dark:bg-[#29303a]/70"></div>
            </div>
          </div>
          <div class="w-3 h-4 rounded bg-[#e6e3d3]/70 dark:bg-[#29303a]/70"></div>
        </div>
      </section>
    </main>

    <!-- Main Flat Editorial Content (Contrato Stitch 52830aca + d8c13638) -->
    <main
      v-else
      class="flex-1 w-full max-w-md mx-auto px-4 flex flex-col justify-evenly overflow-y-auto no-scrollbar gap-2 pt-3 pb-3"
    >
      <!-- Banner compacto cuando Caja/Tienda está Cerrada (Contrato Stitch d8c13638) -->
      <div
        v-if="!isCashOpen"
        class="bg-[#f8f4e4] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl px-4 py-3 flex items-center justify-between gap-3 shrink-0"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <Lock :size="18" class="text-[#6e7977] dark:text-[#94a3b8] shrink-0" />
          <p class="text-xs text-[#3e4947] dark:text-[#94a3b8] font-medium truncate">
            Caja cerrada · Turno en pausa
          </p>
        </div>
        <button
          type="button"
          @click="navigateTo('/cash-control')"
          class="text-xs font-bold text-[#0f766e] dark:text-[#14b8a6] hover:underline shrink-0 flex items-center gap-0.5"
        >
          Abrir Caja
          <ChevronRight :size="14" />
        </button>
      </div>

      <!-- 1. EQUIPO Y SEGURIDAD -->
      <section v-if="isAdmin">
        <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[#6e7977] dark:text-[#94a3b8] mb-1 px-1">
          EQUIPO Y SEGURIDAD
        </h2>
        <button
          type="button"
          @click="navigateTo('/employees')"
          class="w-full py-2.5 px-1 flex items-center justify-between text-left hover:bg-[#f2eede]/60 dark:hover:bg-[#1e232a]/60 rounded-xl transition-colors group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
        >
          <div class="flex items-center gap-3.5 min-w-0">
            <Users :size="21" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
            <div class="min-w-0">
              <p class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0] leading-snug truncate">
                Empleados y Permisos
              </p>
              <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
                Accesos, roles y dispositivos
              </p>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0 ml-2">
            <span
              v-if="pendingDevicesCount > 0"
              class="font-mono text-[11px] font-semibold bg-[#ba1a1a] text-white px-2 py-0.5 rounded-full leading-none tabular-nums"
            >
              {{ pendingDevicesCount }}
            </span>
            <ChevronRight
              :size="18"
              class="text-[#6e7977] dark:text-[#94a3b8] group-hover:translate-x-0.5 transition-transform"
            />
          </div>
        </button>
      </section>

      <!-- 2. CAJA E INVENTARIO -->
      <section>
        <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[#6e7977] dark:text-[#94a3b8] mb-1 px-1">
          CAJA E INVENTARIO
        </h2>
        <div class="space-y-0.5">
          <button
            type="button"
            @click="navigateTo('/cash-control?tab=expenses')"
            class="w-full py-2.5 px-1 flex items-center justify-between text-left hover:bg-[#f2eede]/60 dark:hover:bg-[#1e232a]/60 rounded-xl transition-colors group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-3.5 min-w-0">
              <Banknote :size="21" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <div class="min-w-0">
                <p class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0] leading-snug truncate">
                  Gastos de Caja
                </p>
                <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
                  Salidas operativas del turno
                </p>
              </div>
            </div>
            <ChevronRight
              :size="18"
              class="text-[#6e7977] dark:text-[#94a3b8] ml-2 shrink-0 group-hover:translate-x-0.5 transition-transform"
            />
          </button>

          <button
            type="button"
            @click="navigateTo('/cash-control')"
            class="w-full py-2.5 px-1 flex items-center justify-between text-left hover:bg-[#f2eede]/60 dark:hover:bg-[#1e232a]/60 rounded-xl transition-colors group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-3.5 min-w-0">
              <ReceiptText :size="21" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <div class="min-w-0">
                <p class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0] leading-snug truncate">
                  Historial y Arqueos
                </p>
                <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
                  Turnos y cierres de caja
                </p>
              </div>
            </div>
            <ChevronRight
              :size="18"
              class="text-[#6e7977] dark:text-[#94a3b8] ml-2 shrink-0 group-hover:translate-x-0.5 transition-transform"
            />
          </button>

          <button
            type="button"
            @click="navigateTo('/stock-entry')"
            class="w-full py-2.5 px-1 flex items-center justify-between text-left hover:bg-[#f2eede]/60 dark:hover:bg-[#1e232a]/60 rounded-xl transition-colors group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-3.5 min-w-0">
              <PackagePlus :size="21" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <div class="min-w-0">
                <p class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0] leading-snug truncate">
                  Entrada de Mercancía
                </p>
                <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
                  Compras y registro de lotes
                </p>
              </div>
            </div>
            <ChevronRight
              :size="18"
              class="text-[#6e7977] dark:text-[#94a3b8] ml-2 shrink-0 group-hover:translate-x-0.5 transition-transform"
            />
          </button>

          <button
            type="button"
            @click="navigateTo('/inventory-count')"
            class="w-full py-2.5 px-1 flex items-center justify-between text-left hover:bg-[#f2eede]/60 dark:hover:bg-[#1e232a]/60 rounded-xl transition-colors group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-3.5 min-w-0">
              <ClipboardCheck :size="21" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <div class="min-w-0">
                <p class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0] leading-snug truncate">
                  Conteo Físico
                </p>
                <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
                  Auditoría de stock
                </p>
              </div>
            </div>
            <ChevronRight
              :size="18"
              class="text-[#6e7977] dark:text-[#94a3b8] ml-2 shrink-0 group-hover:translate-x-0.5 transition-transform"
            />
          </button>
        </div>
      </section>

      <!-- 3. TIENDA Y CUENTA -->
      <section>
        <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[#6e7977] dark:text-[#94a3b8] mb-1 px-1">
          TIENDA Y CUENTA
        </h2>
        <div class="space-y-0.5">
          <button
            type="button"
            @click="showProfileSidebar = true"
            class="w-full py-2.5 px-1 flex items-center justify-between text-left hover:bg-[#f2eede]/60 dark:hover:bg-[#1e232a]/60 rounded-xl transition-colors group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-3.5 min-w-0">
              <Store :size="21" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <div class="min-w-0">
                <p class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0] leading-snug truncate">
                  Datos de Tienda y Tema
                </p>
                <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
                  Perfil, tienda y modo oscuro
                </p>
              </div>
            </div>
            <ChevronRight
              :size="18"
              class="text-[#6e7977] dark:text-[#94a3b8] ml-2 shrink-0 group-hover:translate-x-0.5 transition-transform"
            />
          </button>

          <button
            type="button"
            @click="navigateTo('/legal/privacy')"
            class="w-full py-2.5 px-1 flex items-center justify-between text-left hover:bg-[#f2eede]/60 dark:hover:bg-[#1e232a]/60 rounded-xl transition-colors group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <div class="flex items-center gap-3.5 min-w-0">
              <ShieldCheck :size="21" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
              <div class="min-w-0">
                <p class="text-[15px] font-bold text-[#1c1c13] dark:text-[#e2e8f0] leading-snug truncate">
                  Privacidad y Términos
                </p>
                <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] truncate">
                  Políticas de la tienda
                </p>
              </div>
            </div>
            <ChevronRight
              :size="18"
              class="text-[#6e7977] dark:text-[#94a3b8] ml-2 shrink-0 group-hover:translate-x-0.5 transition-transform"
            />
          </button>
        </div>
      </section>
    </main>

    <UserProfileSidebar
      :isOpen="showProfileSidebar"
      @close="showProfileSidebar = false"
      @logout="router.push('/login')"
    />

    <BottomNav />
  </div>
</template>
