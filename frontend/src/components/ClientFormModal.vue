<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import { useClientsStore } from '../stores/clients';
import { type Client } from '../types';
import { Decimal } from 'decimal.js';
import { 
  X, 
  User, 
  CreditCard, 
  Phone, 
  Banknote, 
  Save 
} from 'lucide-vue-next';
import { useNotifications } from '../composables/useNotifications';

// Props
// WO-001: Changed clientId from number to string for UUID
interface Props {
  modelValue: boolean;
  clientId?: string; // UUID for editing existing client
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [client: Client, action: 'create' | 'update'];
}>();

const clientsStore = useClientsStore();
import { useAuthStore } from '../stores/auth';
const authStore = useAuthStore();
const { showError, showSuccess } = useNotifications();

// Form state
const formData = ref({
  name: '',
  cc: '',
  phone: '',
  creditLimit: '',
});

const isSubmitting = ref(false);
const errorMessage = ref('');

// Computed
const isEdit = computed(() => !!props.clientId);
const modalTitle = computed(() => (isEdit.value ? 'Editar Cliente' : 'Datos del Cliente'));

const isValid = computed(() => {
  return formData.value.name.trim() !== '' && formData.value.cc.trim() !== '';
});

// Methods
const resetForm = () => {
  formData.value = {
    name: '',
    cc: '',
    phone: '',
    creditLimit: '',
  };
  errorMessage.value = '';
};

const close = () => {
  emit('update:modelValue', false);
  setTimeout(resetForm, 300);
};

const save = async () => {
  if (!isValid.value || isSubmitting.value) return;
  errorMessage.value = '';

  if (formData.value.name.trim().length < 3) {
    errorMessage.value = 'El nombre completo debe tener al menos 3 caracteres.';
    showError(errorMessage.value);
    return;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    errorMessage.value = 'Sin conexión a internet. Registrar o editar clientes requiere conexión en línea.';
    showError(errorMessage.value);
    return;
  }

  isSubmitting.value = true;
  try {
    const data = {
      name: formData.value.name.trim(),
      cc: formData.value.cc.trim(),
      phone: formData.value.phone.trim() || undefined,
      creditLimit: new Decimal(formData.value.creditLimit || 0),
    };

    let client: Client | null;

    if (isEdit.value && props.clientId) {
      const updateData = {
          name: data.name,
          cc: data.cc,
          phone: data.phone,
          creditLimit: data.creditLimit
      };
      client = await clientsStore.updateClient(props.clientId, updateData);
    } else {
      // FIX: Inject storeId from AuthStore
      const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
      if (!storeId) {
          showError('Error: No se ha identificado la tienda activa. Recarga la página.');
          isSubmitting.value = false;
          return;
      }

      const createData = {
          name: data.name,
          cc: data.cc, 
          phone: data.phone,
          creditLimit: data.creditLimit,
          storeId: storeId
      };
      client = await clientsStore.addClient(createData);
    }

    if (client) {
      showSuccess(isEdit.value ? 'Cambios guardados' : 'Cliente creado exitosamente');
      emit('saved', client, isEdit.value ? 'update' : 'create');
      close();
    } else {
      errorMessage.value = 'No se recibió confirmación del servidor al guardar el cliente.';
      showError(errorMessage.value);
    }
  } catch (err: any) {
    const msg = err?.message || 'Error inesperado al guardar';
    errorMessage.value = msg;
    showError(msg);
  } finally {
    isSubmitting.value = false;
  }
};

// Load existing client data for editing or prefill global default credit limit on create
watch(
  () => [props.modelValue, props.clientId],
  async ([show, clientId]) => {
    if (show && clientId) {
      // WO-001: clientId is now string
      const client = clientsStore.getClientById(clientId as string);
      if (client) {
        formData.value = {
          name: client.name,
          cc: client.cc,
          phone: client.phone || '',
          creditLimit: client.creditLimit.toString(),
        };
      }
    } else if (show && !clientId) {
      resetForm();
      const storeId = authStore.currentUser?.storeId || authStore.currentStore?.id;
      if (storeId && typeof clientsStore.getDefaultCreditLimit === 'function') {
        try {
          const defLimit = await clientsStore.getDefaultCreditLimit(storeId);
          formData.value.creditLimit = String(defLimit ?? 0);
        } catch (err: any) {
          errorMessage.value = err?.message || 'No se pudo cargar el cupo por defecto del servidor.';
        }
      }
    }
  },
  { immediate: true },
);
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="modelValue"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px]"
        @click.self="close"
      >
        <!-- Modal Container -->
        <div
          class="w-full max-w-md mx-auto bg-[#fdf9e9] dark:bg-[#12161a] border-t border-x border-[#e6e3d3] dark:border-[#333c48] rounded-t-3xl shadow-2xl flex flex-col max-h-[90dvh] overflow-hidden animate-slide-up"
        >
          <!-- Handle & Header -->
          <div class="flex-none pt-3 px-6 pb-2 bg-[#fdf9e9] dark:bg-[#12161a]">
            <!-- Drag Handle -->
            <div class="w-full flex justify-center mb-3 cursor-pointer" @click="close">
              <div
                class="h-1 w-10 rounded-full bg-[#dedacb] dark:bg-[#333c48]"
              ></div>
            </div>
            <!-- Title Row -->
            <div class="flex justify-between items-center">
              <h2 class="text-lg font-bold text-[#1c1c13] dark:text-[#e2e8f0] tracking-tight">
                {{ modalTitle }}
              </h2>
              <button
                @click="close"
                class="text-[#6e7977] hover:text-[#1c1c13] dark:text-[#94a3b8] dark:hover:text-[#e2e8f0] hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors p-2 -mr-2 rounded-full"
              >
                <X :size="24" />
              </button>
            </div>
            <div class="h-[1px] w-full bg-[#e6e3d3] dark:bg-[#29303a] mt-3"></div>
          </div>

          <!-- Scrollable Form Content -->
          <div class="flex-1 overflow-y-auto px-6 py-4 space-y-5">
            <!-- Field 1: Name -->
            <div class="flex flex-col gap-2">
              <label class="text-[#1c1c13] dark:text-[#e2e8f0] text-sm font-semibold leading-normal">
                Nombre Completo
              </label>
              <div class="relative">
                <span class="absolute left-4 top-1/2 -translate-y-1/2 text-[#6e7977] dark:text-[#94a3b8]">
                  <User :size="20" />
                </span>
                <input
                  v-model="formData.name"
                  class="form-input flex w-full rounded-xl text-[#1c1c13] dark:text-[#e2e8f0] border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] focus:border-primary focus:ring-1 focus:ring-primary h-12 pl-11 pr-4 text-base font-normal placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] transition-all"
                  placeholder="Ej. María Pérez"
                  type="text"
                />
              </div>
            </div>

            <!-- Field 2: ID (Critical) -->
            <div class="flex flex-col gap-2">
              <label
                class="text-[#1c1c13] dark:text-[#e2e8f0] text-sm font-semibold leading-normal flex justify-between"
              >
                <span>Número de Identificación (Cédula)</span>
                <span
                  class="text-xs font-semibold text-[#0f766e] dark:text-[#14b8a6] bg-[#e6f4f2] dark:bg-[#0f766e]/20 px-2 py-0.5 rounded-full"
                  >Requerido</span
                >
              </label>
              <div class="relative group">
                <span
                  class="absolute left-4 top-1/2 -translate-y-1/2 text-primary group-focus-within:text-primary"
                >
                  <CreditCard :size="20" />
                </span>
                <input
                  v-model="formData.cc"
                  class="form-input flex w-full rounded-xl text-[#1c1c13] dark:text-[#e2e8f0] border-2 border-primary/30 dark:border-primary-light/40 bg-white dark:bg-[#1e232a] focus:border-primary focus:ring-0 h-14 pl-11 pr-4 text-lg font-medium font-mono tabular-nums placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] shadow-sm transition-all"
                  inputmode="numeric"
                  pattern="[0-9]*"
                  placeholder="Ej. 1020304050"
                  type="tel"
                  :disabled="isEdit"
                />
                <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] mt-1.5 ml-1">
                  Único identificador válido para deudas.
                </p>
              </div>
            </div>

            <!-- Field 3: Phone -->
            <div class="flex flex-col gap-2">
              <label class="text-[#1c1c13] dark:text-[#e2e8f0] text-sm font-semibold leading-normal">
                Teléfono <span class="text-[#6e7977] dark:text-[#94a3b8] font-normal">(Opcional)</span>
              </label>
              <div class="relative">
                <span class="absolute left-4 top-1/2 -translate-y-1/2 text-[#6e7977] dark:text-[#94a3b8]">
                  <Phone :size="20" />
                </span>
                <input
                  v-model="formData.phone"
                  class="form-input flex w-full rounded-xl text-[#1c1c13] dark:text-[#e2e8f0] border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] focus:border-primary focus:ring-1 focus:ring-primary h-12 pl-11 pr-4 text-base font-normal font-mono tabular-nums placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] transition-all"
                  placeholder="300 123 4567"
                  type="tel"
                />
              </div>
            </div>

            <!-- Field 4: Credit Limit -->
            <div class="flex flex-col gap-2">
              <label class="text-[#1c1c13] dark:text-[#e2e8f0] text-sm font-semibold leading-normal">
                Cupo Máximo
              </label>
              <div class="relative">
                <span
                  class="absolute left-4 top-1/2 -translate-y-1/2 text-[#0f766e] dark:text-[#14b8a6] font-bold text-lg"
                >
                  $
                </span>
                <input
                  v-model="formData.creditLimit"
                  class="form-input flex w-full rounded-xl text-[#1c1c13] dark:text-[#e2e8f0] border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] focus:border-primary focus:ring-1 focus:ring-primary h-12 pl-10 pr-4 text-base font-normal font-mono tabular-nums placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] transition-all"
                  placeholder="0"
                  type="number"
                  inputmode="decimal"
                />
                <div
                  class="absolute right-4 top-1/2 -translate-y-1/2 text-[#6e7977] dark:text-[#94a3b8] pointer-events-none"
                >
                  <Banknote :size="20" />
                </div>
              </div>
              <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] ml-1">Límite de crédito permitido para fiar.</p>
            </div>

            <div
              v-if="errorMessage"
              role="alert"
              class="p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-red-900/30 border border-[#ba1a1a]/30 dark:border-red-800 text-xs sm:text-sm text-[#ba1a1a] dark:text-red-200 font-medium"
            >
              {{ errorMessage }}
            </div>

            <div class="h-2"></div>
          </div>

          <!-- Footer / Action Bar -->
          <div
            class="flex-none px-6 py-4 bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#29303a]"
          >
            <div class="flex justify-end gap-2.5">
              <button
                @click="close"
                class="px-4 h-11 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-white dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#e2e8f0] font-semibold text-sm hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors focus:outline-none"
              >
                Cancelar
              </button>
              <button
                @click="save"
                :disabled="!isValid || isSubmitting"
                class="px-5 h-11 rounded-xl bg-primary hover:bg-primary-dark text-white font-semibold text-sm shadow-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <div v-if="isSubmitting" class="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>
                <Save v-else :size="18" />
                {{ isSubmitting ? 'Guardando...' : 'Guardar Cliente' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.3s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.animate-slide-up {
  animation: slideUp 0.3s ease-out;
}

@keyframes slideUp {
  from {
    transform: translateY(100%);
  }
  to {
    transform: translateY(0);
  }
}
</style>
