<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import { useEmployeesStore } from '../stores/employees';
import type { Employee, EmployeePermissions } from '../types';
import { useAuthStore } from '../stores/auth';
import BaseModal from './ui/BaseModal.vue';
import { Check } from 'lucide-vue-next';
import { useNotifications } from '../composables/useNotifications';

interface Props {
  modelValue: boolean;
  employeeId?: string; // UUID
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [employee: Employee, action: 'create' | 'update'];
}>();

const employeesStore = useEmployeesStore();
const authStore = useAuthStore();
const { showSuccess } = useNotifications();

// Form state (SDD-003-01: exactamente 4 permisos delegables, false por defecto)
const formData = ref({
  name: '',
  username: '',
  pin: '',
  canManageInventory: false,
  canFiar: false,
  canOpenCloseCash: false,
  canManageRefunds: false,
});

const isSubmitting = ref(false);
const formError = ref<string | null>(null);

const isEdit = computed(() => !!props.employeeId);
const modalTitle = computed(() => (isEdit.value ? 'Editar Empleado' : 'Nuevo Empleado'));

const isValid = computed(() => {
  const { name, username, pin } = formData.value;
  const pinValid = isEdit.value || pin.length === 4;
  return name.trim().length >= 2 && username.trim().length >= 4 && pinValid;
});

const resetForm = () => {
  formData.value = {
    name: '',
    username: '',
    pin: '',
    canManageInventory: false,
    canFiar: false,
    canOpenCloseCash: false,
    canManageRefunds: false,
  };
  formError.value = null;
};

const close = () => {
  if (isSubmitting.value) return;
  emit('update:modelValue', false);
  resetForm();
};

const handleUsernameInput = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const val = input.value.replace(/\D/g, '');
  formData.value.username = val;
  if (input.value !== val) {
    input.value = val;
  }
};

const handlePinInput = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const val = input.value.replace(/\D/g, '').slice(0, 4);
  formData.value.pin = val;
  if (input.value !== val) {
    input.value = val;
  }
};

const save = async () => {
  if (!isValid.value || isSubmitting.value) return;

  isSubmitting.value = true;
  formError.value = null;

  try {
    const baseData = {
      name: formData.value.name.trim(),
      username: formData.value.username.trim(),
      pin: isEdit.value ? '' : formData.value.pin,
      permissions: {
        canManageInventory: formData.value.canManageInventory,
        canFiar: formData.value.canFiar,
        canOpenCloseCash: formData.value.canOpenCloseCash,
        canManageRefunds: formData.value.canManageRefunds,
      },
      isActive: true,
      storeId: authStore.currentUser?.storeId || authStore.currentStore?.id || '',
    };

    let employee: Employee | null;

    if (isEdit.value && props.employeeId) {
      employee = await employeesStore.updateEmployee(props.employeeId, baseData);
    } else {
      employee = await employeesStore.addEmployee(baseData);
    }

    if (employee) {
      showSuccess(isEdit.value ? 'Empleado actualizado' : 'Empleado creado');
      emit('saved', employee, isEdit.value ? 'update' : 'create');
      emit('update:modelValue', false);
      resetForm();
    } else {
      formError.value = 'No se recibió confirmación del servidor al guardar el empleado.';
    }
  } catch (e: any) {
    formError.value = e?.message || 'Error inesperado al guardar el empleado.';
  } finally {
    isSubmitting.value = false;
  }
};

watch(
  () => [props.modelValue, props.employeeId],
  ([show, employeeId]) => {
    formError.value = null;
    if (show && employeeId) {
      const employee = employeesStore.getEmployeeById(employeeId as string);
      if (employee) {
        const perms = (employee.permissions || {}) as Partial<EmployeePermissions>;
        formData.value = {
          name: employee.name,
          username: employee.username,
          pin: '',
          canManageInventory: Boolean(perms.canManageInventory),
          canFiar: Boolean(perms.canFiar),
          canOpenCloseCash: Boolean(perms.canOpenCloseCash),
          canManageRefunds: Boolean(perms.canManageRefunds),
        };
      }
    } else if (show && !employeeId) {
      resetForm();
    }
  },
  { immediate: true }
);
</script>

<template>
  <BaseModal
    :model-value="modelValue"
    variant="sheet"
    :title="modalTitle"
    :show-close-button="true"
    @update:model-value="(val) => !val && close()"
  >
    <form class="px-5 pb-5 pt-2 space-y-4" @submit.prevent="save">
      <!-- Alerta N1 Inline Persistente -->
      <div
        v-if="formError"
        role="alert"
        data-testid="employee-form-error"
        class="p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 text-xs font-semibold text-[#93000a] dark:text-red-300"
      >
        {{ formError }}
      </div>

      <!-- 1. Nombre Completo -->
      <div class="space-y-1.5">
        <label class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]" for="employee-full-name">
          Nombre Completo
        </label>
        <input
          id="employee-full-name"
          v-model="formData.name"
          data-testid="employee-name-input"
          type="text"
          placeholder="Ej: Juan Pérez"
          :disabled="isSubmitting"
          class="w-full h-12 px-4 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all disabled:opacity-60"
        />
      </div>

      <!-- 2. Usuario de Acceso -->
      <div class="space-y-1.5">
        <label class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]" for="employee-access-user">
          Usuario de Acceso
        </label>
        <input
          id="employee-access-user"
          :value="formData.username"
          data-testid="employee-username-input"
          type="tel"
          inputmode="numeric"
          placeholder="Teléfono o cédula"
          :disabled="isSubmitting"
          @input="handleUsernameInput"
          class="w-full h-12 px-4 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-sm font-mono tabular-nums text-[#1c1c13] dark:text-[#f5f1e1] placeholder:font-sans placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all disabled:opacity-60"
        />
      </div>

      <!-- 3. PIN de acceso (solo al crear) -->
      <div v-if="!isEdit" data-testid="employee-pin-section" class="space-y-1.5">
        <label class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]" for="employee-pin-code">
          PIN de acceso (4 dígitos)
        </label>
        <input
          id="employee-pin-code"
          :value="formData.pin"
          data-testid="employee-pin-input"
          type="password"
          inputmode="numeric"
          maxlength="4"
          placeholder="• • • •"
          :disabled="isSubmitting"
          @input="handlePinInput"
          class="w-full h-12 px-4 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl font-mono text-lg text-center tracking-[0.4em] text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all disabled:opacity-60"
        />
      </div>

      <!-- 4. Permisos (SDD-003-01: exactamente 4 delegables) -->
      <div class="space-y-2">
        <h3 class="text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">Permisos</h3>
        <div class="space-y-0.5">
          <label
            class="flex items-center justify-between px-3.5 rounded-xl cursor-pointer min-h-[48px] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a]/70 transition-colors"
          >
            <span class="text-sm text-[#1c1c13] dark:text-[#f5f1e1]">Inventario completo</span>
            <input
              v-model="formData.canManageInventory"
              class="sr-only peer"
              type="checkbox"
              :disabled="isSubmitting"
            />
            <span
              class="w-5 h-5 rounded border-2 flex items-center justify-center transition-colors"
              :class="formData.canManageInventory ? 'bg-[#0f766e] border-[#0f766e]' : 'border-[#6e7977] dark:border-[#64748b]'"
            >
              <Check v-if="formData.canManageInventory" :size="14" :stroke-width="3" class="text-white" />
            </span>
          </label>

          <label
            class="flex items-center justify-between px-3.5 rounded-xl cursor-pointer min-h-[48px] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a]/70 transition-colors"
          >
            <span class="text-sm text-[#1c1c13] dark:text-[#f5f1e1]">Fiar y cobrar abonos</span>
            <input
              v-model="formData.canFiar"
              class="sr-only peer"
              type="checkbox"
              :disabled="isSubmitting"
            />
            <span
              class="w-5 h-5 rounded border-2 flex items-center justify-center transition-colors"
              :class="formData.canFiar ? 'bg-[#0f766e] border-[#0f766e]' : 'border-[#6e7977] dark:border-[#64748b]'"
            >
              <Check v-if="formData.canFiar" :size="14" :stroke-width="3" class="text-white" />
            </span>
          </label>

          <label
            class="flex items-center justify-between px-3.5 rounded-xl cursor-pointer min-h-[48px] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a]/70 transition-colors"
          >
            <span class="text-sm text-[#1c1c13] dark:text-[#f5f1e1]">Abrir/cerrar caja</span>
            <input
              v-model="formData.canOpenCloseCash"
              class="sr-only peer"
              type="checkbox"
              :disabled="isSubmitting"
            />
            <span
              class="w-5 h-5 rounded border-2 flex items-center justify-center transition-colors"
              :class="formData.canOpenCloseCash ? 'bg-[#0f766e] border-[#0f766e]' : 'border-[#6e7977] dark:border-[#64748b]'"
            >
              <Check v-if="formData.canOpenCloseCash" :size="14" :stroke-width="3" class="text-white" />
            </span>
          </label>

          <label
            class="flex items-center justify-between px-3.5 rounded-xl cursor-pointer min-h-[48px] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a]/70 transition-colors"
          >
            <span class="text-sm text-[#1c1c13] dark:text-[#f5f1e1]">Reembolsos</span>
            <input
              v-model="formData.canManageRefunds"
              class="sr-only peer"
              type="checkbox"
              :disabled="isSubmitting"
            />
            <span
              class="w-5 h-5 rounded border-2 flex items-center justify-center transition-colors"
              :class="formData.canManageRefunds ? 'bg-[#0f766e] border-[#0f766e]' : 'border-[#6e7977] dark:border-[#64748b]'"
            >
              <Check v-if="formData.canManageRefunds" :size="14" :stroke-width="3" class="text-white" />
            </span>
          </label>
        </div>
      </div>
    </form>

    <!-- Footer compacto alineado a la derecha -->
    <template #footer>
      <div class="px-5 py-3.5 border-t border-[#e6e3d3] dark:border-[#333c48] bg-[#fdf9e9] dark:bg-[#12161a] flex justify-end gap-2.5">
        <button
          type="button"
          :disabled="isSubmitting"
          @click="close"
          class="h-11 min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#3e4947] dark:text-[#e2e8f0] text-sm font-semibold hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer disabled:opacity-60"
        >
          Cancelar
        </button>
        <button
          type="button"
          data-testid="employee-save-btn"
          :disabled="!isValid || isSubmitting"
          @click="save"
          class="h-11 min-h-[44px] px-5 rounded-xl bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-semibold active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {{ isSubmitting ? 'Guardando...' : 'Guardar' }}
        </button>
      </div>
    </template>
  </BaseModal>
</template>
