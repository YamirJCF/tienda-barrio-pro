<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import { useClientsStore } from '../stores/clients';
import { type Client } from '../types';
import { Decimal } from 'decimal.js';
import { 
  User, 
  CreditCard, 
  Phone, 
  UserPlus,
  Loader2
} from 'lucide-vue-next';
import BaseModal from './ui/BaseModal.vue';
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
const modalTitle = computed(() => (isEdit.value ? 'Editar Cliente' : 'Nuevo Cliente'));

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
          creditLimit: (client.creditLimit ?? 0).toString(),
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
  <BaseModal
    :model-value="modelValue"
    variant="sheet"
    :title="modalTitle"
    :show-close-button="true"
    @update:model-value="(val) => !val && close()"
  >
    <template #title-icon>
      <UserPlus v-if="!isEdit" :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
    </template>

    <form class="px-4 py-4 space-y-5" @submit.prevent="save">
      <!-- Field 1: Nombre Completo -->
      <div class="space-y-1.5">
        <label class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]" for="client-name">
          Nombre Completo
        </label>
        <div class="flex items-center gap-3">
          <User :size="20" class="text-[#6e7977] dark:text-[#94a3b8] w-6 shrink-0" />
          <input
            id="client-name"
            v-model="formData.name"
            type="text"
            placeholder="Ej. María Pérez"
            class="flex-1 min-w-0 h-12 px-4 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-base text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#57534e] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all"
          />
        </div>
      </div>

      <!-- Field 2: Cédula -->
      <div class="space-y-1.5">
        <div class="flex items-center justify-between">
          <label class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]" for="client-id">
            Cédula
          </label>
          <span class="px-2 py-0.5 rounded-md bg-[#0f766e]/10 dark:bg-[#14b8a6]/20 text-[#0f766e] dark:text-[#14b8a6] text-[11px] font-semibold">
            Requerido
          </span>
        </div>
        <div class="flex items-center gap-3">
          <CreditCard :size="20" class="text-[#0f766e] dark:text-[#14b8a6] w-6 shrink-0" />
          <input
            id="client-id"
            v-model="formData.cc"
            type="tel"
            inputmode="numeric"
            pattern="[0-9]*"
            placeholder="Ej. 1020304050"
            class="flex-1 min-w-0 h-[52px] px-4 bg-white dark:bg-[#1e232a] border border-[#0f766e]/40 dark:border-[#14b8a6]/40 rounded-xl text-base font-mono tabular-nums font-medium text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#57534e] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all"
          />
        </div>
      </div>

      <!-- Field 3: Teléfono (opcional) -->
      <div class="space-y-1.5">
        <label class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]" for="client-phone">
          Teléfono (opcional)
        </label>
        <div class="flex items-center gap-3">
          <Phone :size="20" class="text-[#6e7977] dark:text-[#94a3b8] w-6 shrink-0" />
          <input
            id="client-phone"
            v-model="formData.phone"
            type="tel"
            inputmode="tel"
            placeholder="300 123 4567"
            class="flex-1 min-w-0 h-12 px-4 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-base font-mono tabular-nums font-medium text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#57534e] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all"
          />
        </div>
      </div>

      <!-- Field 4: Cupo Máximo -->
      <div class="space-y-1.5">
        <label class="block text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]" for="client-credit-limit">
          Cupo Máximo
        </label>
        <div class="flex items-center gap-3">
          <span class="text-[#0f766e] dark:text-[#14b8a6] font-mono font-semibold text-base w-6 text-center shrink-0" aria-hidden="true">$</span>
          <input
            id="client-credit-limit"
            v-model="formData.creditLimit"
            type="number"
            inputmode="decimal"
            placeholder="0"
            class="flex-1 min-w-0 h-12 px-4 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-base font-mono tabular-nums font-medium text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#57534e] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all"
          />
        </div>
      </div>

      <div
        v-if="errorMessage"
        role="alert"
        class="p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-rose-900/30 border border-[#ba1a1a]/30 dark:border-rose-800 text-xs sm:text-sm text-[#ba1a1a] dark:text-rose-200 font-medium"
      >
        {{ errorMessage }}
      </div>
    </form>

    <template #footer>
      <div class="border-t border-[#e6e3d3] dark:border-[#333c48] p-4 bg-[#fdf9e9] dark:bg-[#12161a] flex items-center gap-3 w-full">
        <button
          type="button"
          @click="close"
          class="h-12 min-h-[44px] px-5 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] text-sm font-semibold rounded-xl active:scale-95 transition-all flex-1 flex items-center justify-center cursor-pointer"
        >
          Cancelar
        </button>
        <button
          type="button"
          @click="save"
          :disabled="!isValid || isSubmitting"
          class="h-12 min-h-[44px] px-6 bg-primary hover:bg-primary-dark text-white text-sm font-bold rounded-xl active:scale-95 transition-all flex-1 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          <Loader2 v-if="isSubmitting" :size="16" class="animate-spin" />
          <span>{{ isSubmitting ? 'Guardando...' : 'Guardar Cliente' }}</span>
        </button>
      </div>
    </template>
  </BaseModal>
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
