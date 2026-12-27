<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useDataSource } from '../composables/useDataSource';
import { getQueueSize } from '../data/syncQueue';
import { useRouter } from 'vue-router';
import { usePreferencesStore } from '../stores/preferences';
import { useAuthStore } from '../stores/auth';
import ChangePasswordModal from '@/components/security/ChangePasswordModal.vue';
import {
  X,
  ShieldCheck,
  FileText,
  LogOut,
  ChevronRight,
  AlertTriangle,
} from 'lucide-vue-next';

interface Props {
  isOpen: boolean;
  userType?: 'admin' | 'employee';
  userName?: string;
  userEmail?: string;
  userRole?: string;
}

const props = withDefaults(defineProps<Props>(), {
  userType: 'admin',
  userName: 'Don José',
  userEmail: 'tienda@ejemplo.com',
  userRole: 'EMPLEADO',
});

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'logout'): void;
}>();

const router = useRouter();
const authStore = useAuthStore();
const preferencesStore = usePreferencesStore();

// Guardia de Cierre de Sesión (Regla 3: cero fallos silenciosos)
const { isOnline } = useDataSource();
const pendingSyncCount = ref(0);
const queueCheckError = ref<string | null>(null);
const isLoggingOut = ref(false);
const logoutError = ref<string | null>(null);

const checkQueue = async () => {
  queueCheckError.value = null;
  try {
    pendingSyncCount.value = await getQueueSize();
  } catch (e: unknown) {
    queueCheckError.value =
      e instanceof Error ? e.message : 'No se pudo verificar la cola de sincronización.';
  }
};

watch(
  () => props.isOpen,
  (newVal) => {
    if (newVal) {
      logoutError.value = null;
      checkQueue();
    }
  }
);

onMounted(() => {
  checkQueue();
});

const canLogout = computed(
  () => isOnline.value && !queueCheckError.value && pendingSyncCount.value === 0 && !isLoggingOut.value
);

const logoutBlockedReason = computed(() => {
  if (queueCheckError.value) return queueCheckError.value;
  if (!isOnline.value) return 'Sin conexión. Conéctate para cerrar sesión.';
  if (pendingSyncCount.value > 0) {
    return `Tienes ${pendingSyncCount.value} ${pendingSyncCount.value === 1 ? 'cambio pendiente' : 'cambios pendientes'} por sincronizar.`;
  }
  return null;
});

// User info from store (Authority source)
const currentUser = computed(() => authStore.currentUser);
const displayUserName = computed(() => currentUser.value?.name || props.userName);
const displayUserEmail = computed(() => currentUser.value?.email || props.userEmail);
const displayUsername = computed(() => {
  const user = currentUser.value as (typeof currentUser.value & { username?: string }) | null;
  return user?.username || '';
});
const isAdmin = computed(() => currentUser.value?.type === 'admin');

const saleSoundsEnabled = computed({
  get: () => preferencesStore.saleSoundsEnabled,
  set: () => preferencesStore.toggleSaleSounds(),
});

const darkModeEnabled = computed({
  get: () => preferencesStore.darkModeEnabled,
  set: (val: boolean) => preferencesStore.setDarkMode(val),
});

const notificationsEnabled = computed({
  get: () => preferencesStore.notificationsEnabled,
  set: () => preferencesStore.toggleNotifications(),
});

const userInitials = computed(() => {
  const name = displayUserName.value;
  if (!name) return '??';
  return name
    .split(' ')
    .filter((word) => word.length > 0)
    .map((word) => word[0])
    .join('')
    .substring(0, 2)
    .toUpperCase();
});

const closeSidebar = () => {
  emit('close');
};

const navigateToAccount = () => {
  closeSidebar();
  router.push('/account');
};

const navigateToLegal = (doc: 'terms' | 'privacy') => {
  closeSidebar();
  router.push(`/legal/privacy?doc=${doc}`);
};

const handleLogout = async () => {
  if (!canLogout.value) return;
  isLoggingOut.value = true;
  logoutError.value = null;

  try {
    const success = await authStore.logout();
    if (success) {
      emit('logout');
      router.push('/login');
    } else {
      logoutError.value = 'No se pudo cerrar la sesión. Intenta de nuevo.';
    }
  } catch (e: unknown) {
    logoutError.value = e instanceof Error ? e.message : 'Error inesperado al cerrar sesión.';
  } finally {
    isLoggingOut.value = false;
  }
};

// Password change modal state
const showPasswordModal = ref(false);

const navigateToSecurity = () => {
  showPasswordModal.value = true;
};
</script>

<template>
  <Teleport to="body">
    <Transition name="sidebar">
      <div v-if="isOpen" class="fixed inset-0 z-50">
        <!-- Overlay -->
        <div
          class="absolute inset-0 bg-black/45 backdrop-blur-sm transition-opacity duration-200"
          @click="closeSidebar"
        ></div>

        <!-- Sidebar Panel -->
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Menú de perfil"
          class="fixed inset-y-0 right-0 z-50 w-full max-w-[320px] bg-[#fdf9e9] dark:bg-[#12161a] shadow-2xl transform transition-transform duration-300 ease-in-out flex flex-col justify-between h-full border-l border-[#e6e3d3] dark:border-[#333c48]"
        >
          <!-- 1) Cabecera -->
          <div
            class="relative flex flex-col items-center text-center bg-white dark:bg-[#1e232a] border-b border-[#e6e3d3] dark:border-[#333c48] pt-10 pb-6 px-6 shrink-0"
          >
            <!-- Botón cerrar "X" (44px) -->
            <button
              type="button"
              aria-label="Cerrar menú de perfil"
              @click="closeSidebar"
              class="absolute top-3 right-3 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer"
            >
              <X :size="20" :stroke-width="1.75" />
            </button>

            <!-- Avatar Squircle (88px x 88px, sin badge de lápiz) -->
            <div
              class="w-[88px] h-[88px] rounded-3xl flex items-center justify-center mb-3.5 select-none"
              :class="isAdmin
                ? 'bg-[#9cf2e8]/40 dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6]'
                : 'bg-[#f2eede] dark:bg-[#29303a] text-[#3e4947] dark:text-[#cbd5e1]'"
              aria-hidden="true"
            >
              <span class="text-2xl font-bold tracking-tight">{{ userInitials }}</span>
            </div>

            <!-- Nombre, Badge y Correo / @alias -->
            <h2 class="text-xl font-bold text-[#1c1c13] dark:text-[#f5f1e1] tracking-tight">
              {{ displayUserName }}
            </h2>

            <span
              v-if="isAdmin"
              class="mt-1.5 inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9cf2e8]/40 dark:bg-[#0f766e]/25 text-[#0f766e] dark:text-[#14b8a6] tracking-wider uppercase"
            >
              ADMINISTRADOR
            </span>
            <span
              v-else
              class="mt-1.5 inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#f2eede] dark:bg-[#29303a] text-[#3e4947] dark:text-[#cbd5e1] border border-[#e6e3d3] dark:border-[#333c48] tracking-wider uppercase"
            >
              EMPLEADO
            </span>

            <p v-if="isAdmin" class="mt-2 text-sm text-[#57534e] dark:text-[#94a3b8] font-normal break-all">
              {{ displayUserEmail }}
            </p>
            <p v-else-if="displayUsername" class="mt-1.5 font-mono text-xs text-[#57534e] dark:text-[#94a3b8]">
              @{{ displayUsername }}
            </p>
          </div>

          <!-- 2) Contenido scrollable sobre #fdf9e9 -->
          <div class="flex-1 overflow-y-auto scrollbar-hide p-4 space-y-6 bg-[#fdf9e9] dark:bg-[#12161a]">
            <!-- Admin-only sections -->
            <template v-if="isAdmin">
              <section>
                <h3 class="px-3 mb-2 text-[11px] font-semibold text-[#57534e] dark:text-[#94a3b8] uppercase tracking-wider">
                  MI CUENTA
                </h3>
                <div class="space-y-1">
                  <!-- Administrar Cuenta -->
                  <button
                    type="button"
                    data-testid="sidebar-account-btn"
                    @click="navigateToAccount"
                    class="w-full flex items-center justify-between p-3 rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-[0.98] transition-all text-left min-h-[44px] cursor-pointer"
                  >
                    <span class="text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">Administrar Cuenta</span>
                    <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
                  </button>

                  <!-- Seguridad y Contraseña -->
                  <button
                    type="button"
                    data-testid="sidebar-security-btn"
                    @click="navigateToSecurity"
                    class="w-full flex items-center justify-between p-3 rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-[0.98] transition-all text-left min-h-[44px] cursor-pointer"
                  >
                    <span class="text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">Seguridad y Contraseña</span>
                    <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
                  </button>

                  <!-- Notificaciones -->
                  <div class="w-full flex items-center justify-between p-3 rounded-xl">
                    <span id="label-notificaciones" class="text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">
                      Notificaciones
                    </span>
                    <label class="relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] cursor-pointer">
                      <input
                        v-model="notificationsEnabled"
                        type="checkbox"
                        role="switch"
                        :aria-checked="notificationsEnabled"
                        aria-labelledby="label-notificaciones"
                        class="sr-only peer"
                      />
                      <span
                        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 bg-[#e6e3d3] dark:bg-[#29303a] peer-checked:bg-[#0f766e] dark:peer-checked:bg-[#14b8a6] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5"
                      />
                    </label>
                  </div>

                  <!-- Modo Oscuro -->
                  <div class="w-full flex items-center justify-between p-3 rounded-xl">
                    <span id="label-modo-oscuro-admin" class="text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">
                      Modo Oscuro
                    </span>
                    <label class="relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] cursor-pointer">
                      <input
                        v-model="darkModeEnabled"
                        type="checkbox"
                        role="switch"
                        :aria-checked="darkModeEnabled"
                        aria-label="Modo Oscuro"
                        aria-labelledby="label-modo-oscuro-admin"
                        class="sr-only peer"
                      />
                      <span
                        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 bg-[#e6e3d3] dark:bg-[#29303a] peer-checked:bg-[#0f766e] dark:peer-checked:bg-[#14b8a6] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5"
                      />
                    </label>
                  </div>
                </div>
              </section>

              <section>
                <h3 class="px-3 mb-2 text-[11px] font-semibold text-[#57534e] dark:text-[#94a3b8] uppercase tracking-wider">
                  LEGAL
                </h3>
                <div class="space-y-1">
                  <button
                    type="button"
                    data-testid="sidebar-terms-btn"
                    @click="navigateToLegal('terms')"
                    class="w-full flex items-center justify-between p-3 rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-[0.98] transition-all text-left min-h-[44px] cursor-pointer"
                  >
                    <span class="flex items-center gap-2.5 text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">
                      <FileText :size="16" class="text-[#6e7977] dark:text-[#94a3b8]" />
                      <span>Términos y Condiciones</span>
                    </span>
                    <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
                  </button>

                  <button
                    type="button"
                    data-testid="sidebar-privacy-btn"
                    @click="navigateToLegal('privacy')"
                    class="w-full flex items-center justify-between p-3 rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-[0.98] transition-all text-left min-h-[44px] cursor-pointer"
                  >
                    <span class="flex items-center gap-2.5 text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">
                      <ShieldCheck :size="16" class="text-[#6e7977] dark:text-[#94a3b8]" />
                      <span>Política de Datos</span>
                    </span>
                    <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
                  </button>
                </div>
              </section>
            </template>

            <!-- Employee-only sections -->
            <template v-else>
              <section>
                <h3 class="px-3 mb-2 text-[11px] font-semibold text-[#57534e] dark:text-[#94a3b8] uppercase tracking-wider">
                  PREFERENCIAS
                </h3>
                <div class="space-y-1">
                  <!-- Sonidos de Venta -->
                  <div class="w-full flex items-center justify-between p-3 rounded-xl">
                    <span id="label-sonidos" class="text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">
                      Sonidos de Venta
                    </span>
                    <label class="relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] cursor-pointer">
                      <input
                        v-model="saleSoundsEnabled"
                        type="checkbox"
                        role="switch"
                        :aria-checked="saleSoundsEnabled"
                        aria-labelledby="label-sonidos"
                        class="sr-only peer"
                      />
                      <span
                        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 bg-[#e6e3d3] dark:bg-[#29303a] peer-checked:bg-[#0f766e] dark:peer-checked:bg-[#14b8a6] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5"
                      />
                    </label>
                  </div>

                  <!-- Modo Oscuro -->
                  <div class="w-full flex items-center justify-between p-3 rounded-xl">
                    <span id="label-modo-oscuro-emp" class="text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">
                      Modo Oscuro
                    </span>
                    <label class="relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] cursor-pointer">
                      <input
                        v-model="darkModeEnabled"
                        type="checkbox"
                        role="switch"
                        :aria-checked="darkModeEnabled"
                        aria-label="Modo Oscuro"
                        aria-labelledby="label-modo-oscuro-emp"
                        class="sr-only peer"
                      />
                      <span
                        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 bg-[#e6e3d3] dark:bg-[#29303a] peer-checked:bg-[#0f766e] dark:peer-checked:bg-[#14b8a6] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5"
                      />
                    </label>
                  </div>
                </div>
              </section>

              <section>
                <h3 class="px-3 mb-2 text-[11px] font-semibold text-[#57534e] dark:text-[#94a3b8] uppercase tracking-wider">
                  LEGAL
                </h3>
                <div class="space-y-1">
                  <button
                    type="button"
                    data-testid="sidebar-terms-btn"
                    @click="navigateToLegal('terms')"
                    class="w-full flex items-center justify-between p-3 rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-[0.98] transition-all text-left min-h-[44px] cursor-pointer"
                  >
                    <span class="flex items-center gap-2.5 text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">
                      <FileText :size="16" class="text-[#6e7977] dark:text-[#94a3b8]" />
                      <span>Términos y Condiciones</span>
                    </span>
                    <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
                  </button>

                  <button
                    type="button"
                    data-testid="sidebar-privacy-btn"
                    @click="navigateToLegal('privacy')"
                    class="w-full flex items-center justify-between p-3 rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-[0.98] transition-all text-left min-h-[44px] cursor-pointer"
                  >
                    <span class="flex items-center gap-2.5 text-sm font-medium text-[#1c1c13] dark:text-[#f5f1e1]">
                      <ShieldCheck :size="16" class="text-[#6e7977] dark:text-[#94a3b8]" />
                      <span>Política de Datos</span>
                    </span>
                    <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" />
                  </button>
                </div>
              </section>

              <!-- Nota cálida para Empleado (<= 25 palabras) -->
              <div class="bg-[#f8f4e4] dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl p-3.5 flex items-start gap-3">
                <ShieldCheck :size="18" :stroke-width="1.75" class="text-[#6e7977] dark:text-[#94a3b8] shrink-0 mt-0.5" />
                <p class="text-xs text-[#3e4947] dark:text-[#cbd5e1] leading-relaxed">
                  Para cambiar tu PIN o datos, contacta al administrador.
                </p>
              </div>
            </template>
          </div>

          <!-- 3) Footer fijo -->
          <footer class="p-4 pb-6 border-t border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] shrink-0 space-y-2.5">
            <!-- Aviso N1 si el cierre está bloqueado -->
            <div
              v-if="logoutBlockedReason"
              role="alert"
              data-testid="sidebar-logout-blocked-alert"
              class="p-2.5 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800/60 flex items-start gap-2 text-xs font-medium text-[#93000a] dark:text-red-300"
            >
              <AlertTriangle :size="15" class="shrink-0 mt-0.5 text-[#ba1a1a] dark:text-red-400" />
              <span>{{ logoutBlockedReason }}</span>
            </div>

            <!-- Error N1 si falla authStore.logout() -->
            <div
              v-if="logoutError"
              role="alert"
              data-testid="sidebar-logout-error-alert"
              class="p-2.5 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800/60 text-xs font-medium text-[#93000a] dark:text-red-300"
            >
              {{ logoutError }}
            </div>

            <button
              type="button"
              data-testid="sidebar-logout-btn"
              @click="handleLogout"
              :disabled="!canLogout"
              class="w-full h-12 min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-[#ffdad6]/60 hover:bg-[#ffdad6] text-[#ba1a1a] dark:bg-red-950/40 dark:hover:bg-red-950/60 dark:text-red-300 transition-colors text-sm font-semibold active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <LogOut :size="18" :stroke-width="1.75" />
              <span>{{ isLoggingOut ? 'Cerrando sesión...' : 'Cerrar Sesión' }}</span>
            </button>

            <p class="text-center font-mono text-[11px] leading-[14px] text-[#57534e] dark:text-[#94a3b8]">
              v1.9.0
            </p>
          </footer>
        </aside>
      </div>
    </Transition>
  </Teleport>

  <!-- Password Change Modal -->
  <ChangePasswordModal v-model="showPasswordModal" />
</template>

<style scoped>
.scrollbar-hide::-webkit-scrollbar {
  display: none;
}

.scrollbar-hide {
  -ms-overflow-style: none;
  scrollbar-width: none;
}

.sidebar-enter-active,
.sidebar-leave-active {
  transition: opacity 0.3s ease;
}

.sidebar-enter-from,
.sidebar-leave-to {
  opacity: 0;
}

.sidebar-enter-active .fixed.inset-y-0 {
  animation: slideInRight 0.3s ease-out;
}

.sidebar-leave-active .fixed.inset-y-0 {
  animation: slideOutRight 0.3s ease-in;
}

@keyframes slideInRight {
  from {
    transform: translateX(100%);
  }

  to {
    transform: translateX(0);
  }
}

@keyframes slideOutRight {
  from {
    transform: translateX(0);
  }

  to {
    transform: translateX(100%);
  }
}
</style>
