<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useEmployeesStore } from '../stores/employees';
import type { Employee } from '../types';
import { useAuthStore } from '../stores/auth';
import { useNotifications } from '../composables/useNotifications';
import EmployeeFormModal from '../components/EmployeeFormModal.vue';
import BottomNav from '../components/BottomNav.vue';
import BaseModal from '../components/ui/BaseModal.vue';
import BaseButton from '../components/ui/BaseButton.vue';
import BaseListSkeleton from '../components/ui/BaseListSkeleton.vue';
import {
  ArrowLeft,
  Users,
  UserPlus,
  KeyRound,
  AlertTriangle,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-vue-next';

const router = useRouter();
const authStore = useAuthStore();
const employeesStore = useEmployeesStore();
const { showSuccess, showError } = useNotifications();

const loadEmployees = async () => {
  const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
  if (storeId) {
    await employeesStore.initialize(storeId);
  }
};

onMounted(loadEmployees);

// State
const showEmployeeModal = ref(false);
const editingEmployeeId = ref<string | undefined>(undefined);
const showPinModal = ref(false);
const selectedEmployee = ref<Employee | null>(null);
const newPin = ref('');
const pinError = ref<string | null>(null);
const isSavingPin = ref(false);
const newlyCreatedId = ref<string | null>(null);
const statusFilter = ref<'all' | 'active' | 'inactive'>('all');
const searchQuery = ref('');

const showDeactivateModal = ref(false);
const employeeToDeactivate = ref<Employee | null>(null);
const deactivateError = ref<string | null>(null);
const isDeactivating = ref(false);
const togglingEmployeeId = ref<string | null>(null);

// Tope de 5 empleados activos excluye explícitamente perfiles técnicos owner_ (SDD-003 §0.3 D-4)
const operationalEmployees = computed(() => {
  return employeesStore.employees.filter((e) => !e.username.startsWith('owner_'));
});

const activeOperationalCount = computed(() => employeesStore.activeOperationalEmployees.length);
const isAtEmployeeLimit = computed(() => activeOperationalCount.value >= 5);

const visibleEmployees = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return operationalEmployees.value.filter((e) => {
    if (statusFilter.value === 'active' && !e.isActive) return false;
    if (statusFilter.value === 'inactive' && e.isActive) return false;
    if (q) {
      return e.name.toLowerCase().includes(q) || e.username.toLowerCase().includes(q);
    }
    return true;
  });
});

const hasOperationalEmployees = computed(() => operationalEmployees.value.length > 0);
const hasVisibleEmployees = computed(() => visibleEmployees.value.length > 0);

const getInitials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.substring(0, 2).toUpperCase();
};

const getActivePermissionChips = (employee: Employee): string[] => {
  const perms = employee.permissions;
  if (!perms) return [];
  const chips: string[] = [];
  if (perms.canManageInventory) chips.push('Inventario');
  if (perms.canFiar) chips.push('Fiado');
  if (perms.canOpenCloseCash) chips.push('Caja');
  if (perms.canManageRefunds) chips.push('Reembolsos');
  return chips;
};

const goBack = () => {
  router.push('/admin');
};

const openNewEmployee = () => {
  if (isAtEmployeeLimit.value) return;
  editingEmployeeId.value = undefined;
  showEmployeeModal.value = true;
};

const editEmployee = (employee: Employee) => {
  editingEmployeeId.value = employee.id;
  showEmployeeModal.value = true;
};

const confirmDeactivate = async () => {
  if (!employeeToDeactivate.value || isDeactivating.value) return;
  isDeactivating.value = true;
  deactivateError.value = null;

  try {
    await employeesStore.toggleActive(employeeToDeactivate.value.id);
    showSuccess('Empleado desactivado correctamente');
    showDeactivateModal.value = false;
    employeeToDeactivate.value = null;
  } catch (err: unknown) {
    deactivateError.value = err instanceof Error ? err.message : 'Error al desactivar empleado';
  } finally {
    isDeactivating.value = false;
  }
};

const toggleActive = async (employee: Employee) => {
  if (employee.isActive) {
    deactivateError.value = null;
    employeeToDeactivate.value = employee;
    showDeactivateModal.value = true;
    return;
  }

  if (togglingEmployeeId.value) return;
  togglingEmployeeId.value = employee.id;
  try {
    await employeesStore.toggleActive(employee.id);
    showSuccess('Empleado reactivado correctamente');
  } catch (err: unknown) {
    showError(err instanceof Error ? err.message : 'No se pudo activar el empleado');
  } finally {
    togglingEmployeeId.value = null;
  }
};

const openPinModal = (employee: Employee) => {
  selectedEmployee.value = employee;
  newPin.value = '';
  pinError.value = null;
  showPinModal.value = true;
};

const handlePinInput = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const sanitized = input.value.replace(/\D/g, '').slice(0, 4);
  newPin.value = sanitized;
  if (input.value !== sanitized) {
    input.value = sanitized;
  }
};

const savePin = async () => {
  if (!selectedEmployee.value || newPin.value.length !== 4 || isSavingPin.value) return;
  isSavingPin.value = true;
  pinError.value = null;

  try {
    await employeesStore.updatePin(selectedEmployee.value.id, newPin.value);
    showSuccess('PIN actualizado correctamente');
    showPinModal.value = false;
    selectedEmployee.value = null;
    newPin.value = '';
  } catch (err: unknown) {
    pinError.value = err instanceof Error ? err.message : 'Error al actualizar el PIN';
  } finally {
    isSavingPin.value = false;
  }
};

const handleEmployeeSaved = (employee: Employee, action: 'create' | 'update') => {
  showEmployeeModal.value = false;
  if (action === 'create') {
    newlyCreatedId.value = employee.id;
    setTimeout(() => {
      if (newlyCreatedId.value === employee.id) {
        newlyCreatedId.value = null;
      }
    }, 3000);
  }
};
</script>

<template>
  <div class="flex flex-col min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#f5f1e1] pb-24">
    <!-- 1. Header sticky (Stitch d07971c8) -->
    <header
      class="sticky top-0 z-40 w-full bg-white dark:bg-[#1e232a] border-b border-[#e6e3d3]/70 dark:border-[#333c48]"
    >
      <div class="w-full max-w-md mx-auto flex items-center justify-between px-4 py-3 gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <button
            type="button"
            @click="goBack"
            aria-label="Volver"
            class="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer"
          >
            <ArrowLeft :size="22" :stroke-width="2" />
          </button>
          <h1 class="text-xl font-bold tracking-tight text-[#1c1c13] dark:text-[#f5f1e1] truncate">
            Empleados
          </h1>
        </div>

        <button
          type="button"
          data-testid="new-employee-btn"
          :disabled="isAtEmployeeLimit"
          @click="openNewEmployee"
          class="h-10 min-h-[44px] px-4 rounded-full bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-semibold inline-flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
          :title="isAtEmployeeLimit ? 'Límite de 5 empleados alcanzado' : 'Crear nuevo empleado'"
        >
          <Plus :size="16" :stroke-width="2.5" />
          <span>Nuevo</span>
        </button>
      </div>
    </header>

    <!-- Main Content -->
    <main class="flex-1 w-full max-w-md mx-auto px-4 pt-3 space-y-4">
      <!-- Aviso N1 persistente de límite de personal 5/5 -->
      <div
        v-if="isAtEmployeeLimit"
        role="status"
        data-testid="employees-limit-banner"
        class="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-amber-900 dark:text-amber-200"
      >
        <AlertTriangle :size="16" class="text-amber-600 dark:text-amber-400 shrink-0" />
        <span>Cupo lleno (5/5 activos). Desactiva uno para agregar otro.</span>
      </div>

      <!-- 2. Barra de control -->
      <section v-if="hasOperationalEmployees" class="space-y-3">
        <div class="flex items-center gap-2">
          <div class="relative flex-1 min-w-0">
            <Search
              :size="18"
              aria-hidden="true"
              class="absolute left-3 top-1/2 -translate-y-1/2 text-[#6e7977] dark:text-[#94a3b8] pointer-events-none"
            />
            <input
              v-model="searchQuery"
              type="search"
              aria-label="Buscar empleado por nombre o alias"
              placeholder="Buscar por nombre o alias..."
              class="w-full h-12 pl-10 pr-3 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-sm text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all"
            />
          </div>
          <span
            data-testid="active-employees-count"
            class="h-12 px-3 rounded-xl bg-[#f2eede] dark:bg-[#29303a] text-[#3e4947] dark:text-[#e2e8f0] font-mono text-xs font-semibold tabular-nums flex items-center justify-center whitespace-nowrap shrink-0"
          >
            {{ activeOperationalCount }}/5 activos
          </span>
        </div>

        <!-- 3 chips de filtro -->
        <div aria-label="Filtrar empleados" class="flex items-center gap-2" role="tablist">
          <button
            type="button"
            role="tab"
            :aria-selected="statusFilter === 'all'"
            @click="statusFilter = 'all'"
            class="min-h-[44px] px-4 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer"
            :class="statusFilter === 'all'
              ? 'bg-[#0f766e] text-white'
              : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#3e4947] dark:text-[#94a3b8]'"
          >
            Todos
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="statusFilter === 'active'"
            @click="statusFilter = 'active'"
            class="min-h-[44px] px-4 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer"
            :class="statusFilter === 'active'
              ? 'bg-[#0f766e] text-white'
              : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#3e4947] dark:text-[#94a3b8]'"
          >
            Activos
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="statusFilter === 'inactive'"
            @click="statusFilter = 'inactive'"
            class="min-h-[44px] px-4 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer"
            :class="statusFilter === 'inactive'
              ? 'bg-[#0f766e] text-white'
              : 'bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#3e4947] dark:text-[#94a3b8]'"
          >
            Inactivos
          </button>
        </div>
      </section>

      <!-- Loading Skeleton -->
      <BaseListSkeleton
        v-if="employeesStore.loading"
        :count="4"
        type="card"
        data-testid="employees-loading-skeleton"
      />

      <!-- Error Banner N3 (Fail-Closed antes del Empty State) -->
      <div
        v-else-if="employeesStore.error"
        role="alert"
        data-testid="employees-error-banner"
        class="rounded-2xl border border-[#ba1a1a]/30 dark:border-red-800 bg-[#ffdad6]/50 dark:bg-red-950/30 p-5 text-center space-y-3 my-6"
      >
        <AlertTriangle :size="32" class="mx-auto text-[#ba1a1a] dark:text-red-400" />
        <p class="text-sm font-semibold text-[#93000a] dark:text-red-300">
          {{ employeesStore.error }}
        </p>
        <BaseButton
          data-testid="employees-retry-btn"
          variant="outline"
          size="sm"
          @click="loadEmployees"
        >
          <RefreshCw :size="14" class="mr-1.5" />
          Reintentar
        </BaseButton>
      </div>

      <!-- Empty State -->
      <div
        v-else-if="!hasOperationalEmployees"
        class="flex flex-col items-center justify-center py-16 text-center"
      >
        <div
          class="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#f2eede] dark:bg-[#29303a] text-[#6e7977] dark:text-[#94a3b8] mb-4"
        >
          <Users :size="32" :stroke-width="1.25" />
        </div>
        <h3 class="text-lg font-bold text-[#1c1c13] dark:text-[#f5f1e1] mb-1">Sin empleados</h3>
        <p class="text-sm text-[#57534e] dark:text-[#94a3b8] max-w-xs">
          Agrega empleados para que puedan acceder al sistema.
        </p>
        <button
          type="button"
          :disabled="isAtEmployeeLimit"
          @click="openNewEmployee"
          class="mt-6 h-12 px-5 rounded-full bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-semibold inline-flex items-center gap-2 active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <UserPlus :size="18" />
          <span>{{ isAtEmployeeLimit ? 'Límite Alcanzado (5/5)' : 'Agregar Empleado' }}</span>
        </button>
      </div>

      <!-- Empty Filtered State -->
      <div
        v-else-if="!hasVisibleEmployees"
        class="flex flex-col items-center justify-center py-12 text-center"
      >
        <p class="text-sm font-medium text-[#57534e] dark:text-[#94a3b8]">
          No hay empleados que coincidan con el filtro aplicado.
        </p>
      </div>

      <!-- 3. Lista de empleados -->
      <section v-else class="space-y-3" aria-label="Lista de empleados">
        <article
          v-for="employee in visibleEmployees"
          :key="employee.id"
          :data-testid="`employee-card-${employee.id}`"
          class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-2xl p-4 flex items-center justify-between gap-3 transition-opacity duration-200 cursor-pointer"
          :class="[
            !employee.isActive ? 'opacity-60' : '',
            employee.id === newlyCreatedId ? 'ring-2 ring-[#0f766e]/40' : ''
          ]"
          @click="editEmployee(employee)"
        >
          <div class="flex items-center gap-3 flex-1 min-w-0">
            <!-- Avatar squircle tonal cálido -->
            <div class="relative w-11 h-11 rounded-xl bg-[#f2eede] dark:bg-[#29303a] text-[#0f766e] dark:text-[#14b8a6] font-bold text-base flex items-center justify-center shrink-0">
              {{ getInitials(employee.name) }}
              <span
                v-if="employee.isActive"
                class="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#0f766e] dark:bg-[#14b8a6] ring-2 ring-white dark:ring-[#1e232a]"
              />
            </div>

            <div class="min-w-0 flex-1">
              <h2 class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
                {{ employee.name }}
              </h2>
              <p class="font-mono text-xs text-[#57534e] dark:text-[#94a3b8] tabular-nums truncate">
                @{{ employee.username }}
              </p>
              <div v-if="getActivePermissionChips(employee).length > 0" class="flex flex-wrap gap-1 mt-1.5">
                <span
                  v-for="chip in getActivePermissionChips(employee)"
                  :key="chip"
                  class="px-2 py-0.5 rounded-md bg-[#f2eede] dark:bg-[#29303a] text-[#3e4947] dark:text-[#cbd5e1] text-[11px] font-semibold"
                >
                  {{ chip }}
                </span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              :data-testid="`edit-pin-btn-${employee.id}`"
              :aria-label="`Cambiar PIN de ${employee.name}`"
              @click.stop="openPinModal(employee)"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[#f2eede] dark:bg-[#29303a] text-[#3e4947] dark:text-[#94a3b8] flex items-center justify-center hover:bg-[#e6e3d3] dark:hover:bg-[#333c48] active:scale-95 transition-all cursor-pointer"
            >
              <KeyRound :size="19" :stroke-width="1.75" />
            </button>

            <label
              class="relative inline-flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] cursor-pointer"
              :aria-label="`Acceso activo para ${employee.name}`"
              @click.stop
            >
              <input
                :data-testid="`toggle-active-${employee.id}`"
                :checked="employee.isActive"
                :disabled="togglingEmployeeId === employee.id"
                @change="toggleActive(employee)"
                class="sr-only peer"
                type="checkbox"
              />
              <span
                class="w-11 h-6 bg-[#e6e3d3] dark:bg-[#333c48] peer-focus:outline-none rounded-full peer-checked:bg-[#0f766e] transition-colors relative after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:after:translate-x-5"
              />
            </label>
          </div>
        </article>
      </section>
    </main>

    <BottomNav />

    <!-- Employee Form Modal (Sheet b5891e26) -->
    <EmployeeFormModal
      v-model="showEmployeeModal"
      :employee-id="editingEmployeeId"
      @saved="handleEmployeeSaved"
    />

    <!-- PIN Edit Modal (Sheet 6ac010e6) -->
    <BaseModal
      v-model="showPinModal"
      variant="sheet"
      title="Cambiar PIN"
      :show-close-button="true"
    >
      <div class="px-5 pb-5 pt-2 space-y-5">
        <!-- Identificador compacto -->
        <div class="flex items-center gap-3">
          <div class="w-11 h-11 rounded-xl bg-[#f2eede] dark:bg-[#29303a] text-[#0f766e] dark:text-[#14b8a6] flex items-center justify-center shrink-0">
            <KeyRound :size="20" :stroke-width="2" />
          </div>
          <div class="min-w-0">
            <p class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
              {{ selectedEmployee?.name }}
            </p>
            <p class="font-mono text-xs text-[#57534e] dark:text-[#94a3b8] truncate">
              @{{ selectedEmployee?.username }}
            </p>
          </div>
        </div>

        <div
          v-if="pinError"
          role="alert"
          data-testid="pin-modal-error"
          class="p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 text-xs font-semibold text-[#93000a] dark:text-red-300"
        >
          {{ pinError }}
        </div>

        <div class="space-y-2">
          <label class="block text-sm font-semibold text-[#3e4947] dark:text-[#cbd5e1]" for="new-pin-input">
            Nuevo PIN (4 dígitos)
          </label>
          <input
            id="new-pin-input"
            :value="newPin"
            @input="handlePinInput"
            data-testid="new-pin-input"
            inputmode="numeric"
            maxlength="4"
            placeholder="• • • •"
            type="password"
            :disabled="isSavingPin"
            class="w-full h-14 px-4 bg-white dark:bg-[#1e232a] border-[1.5px] border-[#0f766e] dark:border-[#14b8a6] rounded-xl text-center font-mono text-xl tracking-[0.5em] tabular-nums text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/25 transition-all disabled:opacity-60"
          />
        </div>
      </div>

      <template #footer>
        <div class="border-t border-[#e6e3d3] dark:border-[#333c48] px-5 py-3.5 bg-[#fdf9e9] dark:bg-[#12161a] flex justify-end gap-2.5">
          <button
            type="button"
            :disabled="isSavingPin"
            @click="showPinModal = false"
            class="h-11 min-h-[44px] px-4 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-[#3e4947] dark:text-[#e2e8f0] text-sm font-semibold hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="save-pin-btn"
            :disabled="newPin.length !== 4 || isSavingPin"
            @click="savePin"
            class="h-11 min-h-[44px] px-5 rounded-xl bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-semibold active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {{ isSavingPin ? 'Guardando...' : 'Guardar' }}
          </button>
        </div>
      </template>
    </BaseModal>

    <!-- Deactivate Confirmation Modal (Dialog 4456aba7) -->
    <BaseModal
      v-model="showDeactivateModal"
      variant="dialog"
      dialog-size="sm"
      :show-close-button="false"
    >
      <div class="p-6 text-center">
        <div class="w-12 h-12 rounded-full bg-[#ffdad6] dark:bg-red-950/50 flex items-center justify-center mx-auto mb-4">
          <AlertTriangle :size="24" class="text-[#ba1a1a] dark:text-red-400" />
        </div>
        <h2 class="text-lg font-bold text-[#1c1c13] dark:text-[#f5f1e1] mb-2">
          Desactivar empleado
        </h2>
        <p class="text-sm text-[#3e4947] dark:text-[#cbd5e1]">
          {{ employeeToDeactivate?.name }} perderá acceso inmediato al sistema.
        </p>

        <div
          v-if="deactivateError"
          role="alert"
          data-testid="deactivate-modal-error"
          class="mt-4 p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 text-xs font-semibold text-[#93000a] dark:text-red-300 text-left"
        >
          {{ deactivateError }}
        </div>

        <div class="flex items-center gap-2.5 mt-6">
          <button
            type="button"
            :disabled="isDeactivating"
            @click="showDeactivateModal = false"
            class="bg-transparent border border-[#e6e3d3] dark:border-[#333c48] text-[#3e4947] dark:text-[#e2e8f0] rounded-xl h-11 min-h-[44px] flex-1 text-sm font-semibold hover:bg-[#f2eede] dark:hover:bg-[#29303a] cursor-pointer disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="confirm-deactivate-btn"
            :disabled="isDeactivating"
            @click="confirmDeactivate"
            class="bg-[#ba1a1a] hover:bg-[#93000a] text-white rounded-xl h-11 min-h-[44px] flex-1 text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {{ isDeactivating ? 'Desactivando...' : 'Desactivar' }}
          </button>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
