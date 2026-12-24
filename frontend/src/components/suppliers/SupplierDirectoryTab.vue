<template>
  <div class="space-y-6">
    <!-- Smart Sticky Search Bar -->
    <div
      class="transition-all duration-300 ease-in-out overflow-hidden"
      :class="controlsCollapsed ? 'max-h-0 opacity-0 pointer-events-none !mt-0' : 'max-h-20 opacity-100'"
    >
      <div class="relative">
        <label class="sr-only" for="search-provider">Buscar proveedor</label>
        <Search
          :size="18"
          :stroke-width="2"
          aria-hidden="true"
          class="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6e7977] dark:text-[#94a3b8] pointer-events-none"
        />
        <input
          id="search-provider"
          v-model="searchQuery"
          type="search"
          aria-label="Buscar proveedor por nombre"
          placeholder="Buscar proveedor..."
          class="w-full h-12 min-h-[44px] pl-11 pr-4 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-base text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all"
        />
      </div>
    </div>

    <!-- Error State N3 Persistente (Regla 3) -->
    <div
      v-if="suppliersStore.error"
      role="alert"
      data-testid="suppliers-error-banner"
      class="p-4 rounded-2xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 space-y-2"
    >
      <p class="text-sm font-semibold text-[#93000a] dark:text-red-300">{{ suppliersStore.error }}</p>
      <BaseButton size="sm" variant="danger" data-testid="suppliers-retry-btn" @click="emit('retry')">
        Reintentar
      </BaseButton>
    </div>

    <!-- Loading State -->
    <BaseListSkeleton v-else-if="suppliersStore.isLoading" :count="4" type="simple" />

    <!-- Flat Supplier List (Stitch 502ea112) -->
    <section v-else-if="filteredSuppliers.length > 0" aria-label="Directorio de proveedores">
      <ul class="space-y-8" role="list">
        <li
          v-for="supplier in filteredSuppliers"
          :key="supplier.id"
          :data-testid="`supplier-card-${supplier.id}`"
          class="space-y-1.5"
        >
          <div class="flex items-start gap-3">
            <div class="flex-1 min-w-0">
              <div class="flex items-center flex-wrap gap-2">
                <h2 class="text-base font-semibold text-[#1c1c13] dark:text-[#f5f1e1] truncate">
                  {{ supplier.name }}
                </h2>
                <span
                  v-if="supplier.is_default"
                  class="bg-[#9cf2e8] dark:bg-[#0f766e]/30 text-[#00201d] dark:text-[#9cf2e8] text-[11px] font-semibold uppercase tracking-wide px-2.5 py-0.5 rounded-full"
                >
                  Por defecto
                </span>
              </div>

              <p class="text-sm text-[#57534e] dark:text-[#94a3b8] mt-0.5">
                Frecuencia: {{ supplier.frequency_days }} días · Entrega: {{ supplier.lead_time_days }} {{ supplier.lead_time_days === 1 ? 'día' : 'días' }}
                <span v-if="supplier.delivery_day"> · {{ getDayName(supplier.delivery_day) }}</span>
              </p>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 pt-0.5">
            <div>
              <p class="text-[11px] font-semibold uppercase tracking-wide text-[#57534e] dark:text-[#94a3b8]">
                Por pagar
              </p>
              <p class="text-base font-bold font-mono tabular-nums mt-0.5">
                <span
                  :class="Number(supplier.pending_debt ?? 0) > 0
                    ? 'text-[#ba1a1a] dark:text-red-400'
                    : 'text-[#1c1c13] dark:text-[#f5f1e1]'"
                >
                  {{ formatCurrency(Number(supplier.pending_debt ?? 0)) }}
                </span>
                <span class="text-xs font-sans font-normal text-[#57534e] dark:text-[#94a3b8] ml-1">
                  ({{ supplier.open_invoices_count ?? 0 }} {{ (supplier.open_invoices_count ?? 0) === 1 ? 'abierta' : 'abiertas' }})
                </span>
              </p>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                :aria-label="`Facturas de ${supplier.name}`"
                :data-testid="`supplier-view-cxp-${supplier.id}`"
                @click="emit('view-payables', supplier.id)"
                class="min-h-[44px] min-w-[44px] w-11 h-11 rounded-lg bg-[#f8f4e4] dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#e2e8f0] flex items-center justify-center hover:bg-[#ece8d9] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer"
              >
                <Receipt :size="20" :stroke-width="1.75" />
              </button>

              <button
                v-if="canManageSuppliers"
                type="button"
                :aria-label="`Editar ${supplier.name}`"
                :data-testid="`edit-supplier-btn-${supplier.id}`"
                @click="openEditSupplier(supplier)"
                class="min-h-[44px] min-w-[44px] w-11 h-11 rounded-lg border border-[#e6e3d3] dark:border-[#333c48] text-[#3e4947] dark:text-[#94a3b8] flex items-center justify-center hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer"
              >
                <Pencil :size="18" :stroke-width="1.75" />
              </button>

              <button
                v-if="canManageSuppliers && !supplier.is_default"
                type="button"
                :aria-label="`Eliminar ${supplier.name}`"
                :data-testid="`delete-supplier-btn-${supplier.id}`"
                @click="openDeleteModal(supplier)"
                class="min-h-[44px] min-w-[44px] w-11 h-11 rounded-lg border border-[#ba1a1a]/30 dark:border-red-500/40 text-[#ba1a1a] dark:text-red-400 flex items-center justify-center hover:bg-[#ffdad6]/40 dark:hover:bg-red-950/30 active:scale-95 transition-all cursor-pointer"
              >
                <Trash2 :size="18" :stroke-width="1.75" />
              </button>
            </div>
          </div>
        </li>
      </ul>
    </section>

    <!-- Empty State -->
    <div v-else class="flex flex-col items-center justify-center py-12 px-4 text-center">
      <Truck :size="56" :stroke-width="1.25" class="text-[#6e7977] dark:text-[#64748b] mb-3" />
      <h3 class="text-base font-bold text-[#1c1c13] dark:text-[#f5f1e1] mb-1">
        {{ searchQuery ? 'No se encontraron proveedores' : 'Sin proveedores' }}
      </h3>
      <p class="text-sm text-[#57534e] dark:text-[#94a3b8] max-w-xs">
        {{
          searchQuery
            ? 'Intenta con otro término de búsqueda.'
            : 'Agrega tu primer proveedor para gestionar compras y cuentas por pagar.'
        }}
      </p>
      <button
        v-if="!searchQuery && canManageSuppliers"
        type="button"
        @click="openNewSupplier"
        class="mt-5 h-12 px-5 rounded-full bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
      >
        <Plus :size="18" />
        <span>Agregar Proveedor</span>
      </button>
    </div>

    <!-- Create / Edit Supplier Modal (Sheet — Stitch 5d714d76) -->
    <BaseModal
      v-model="showSupplierModal"
      variant="sheet"
      :title="editingSupplierId ? 'Editar Proveedor' : 'Nuevo Proveedor'"
      :showCloseButton="true"
      maxHeight="90vh"
    >
      <template #title-icon>
        <Truck :size="20" class="text-[#0f766e] dark:text-[#14b8a6]" />
      </template>

      <div class="p-4 space-y-4">
        <div
          v-if="formError"
          role="alert"
          data-testid="supplier-form-error"
          class="p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 text-xs font-semibold text-[#93000a] dark:text-red-300"
        >
          {{ formError }}
        </div>

        <!-- Field 1: Nombre del Proveedor -->
        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-[#57534e] dark:text-[#94a3b8]" for="provider-name">
            Nombre del Proveedor
          </label>
          <input
            id="provider-name"
            v-model="supplierForm.name"
            data-testid="supplier-name-input"
            type="text"
            placeholder="Ej: Distribuidora Central"
            :disabled="isSaving"
            class="w-full h-12 px-3.5 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl text-base text-[#1c1c13] dark:text-[#f5f1e1] placeholder:text-[#6e7977] dark:placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all disabled:opacity-60"
          />
        </div>

        <!-- Row 2: Frecuencia & Entrega -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <label class="block text-xs font-semibold text-[#57534e] dark:text-[#94a3b8]" for="frequency-days">
              Frecuencia (días)
            </label>
            <input
              id="frequency-days"
              v-model.number="supplierForm.frequencyDays"
              data-testid="supplier-frequency-input"
              type="number"
              inputmode="numeric"
              min="1"
              :disabled="isSaving"
              class="w-full h-12 px-3.5 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl font-mono tabular-nums text-base font-semibold text-[#1c1c13] dark:text-[#f5f1e1] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all disabled:opacity-60"
            />
          </div>
          <div class="space-y-1.5">
            <label class="block text-xs font-semibold text-[#57534e] dark:text-[#94a3b8]" for="delivery-days">
              Entrega (días)
            </label>
            <input
              id="delivery-days"
              v-model.number="supplierForm.leadTimeDays"
              data-testid="supplier-leadtime-input"
              type="number"
              inputmode="numeric"
              min="1"
              :disabled="isSaving"
              class="w-full h-12 px-3.5 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl font-mono tabular-nums text-base font-semibold text-[#1c1c13] dark:text-[#f5f1e1] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition-all disabled:opacity-60"
            />
          </div>
        </div>

        <!-- Field 4: Día de entrega (opcional) — 7 pills (1=Dom .. 7=Sáb) -->
        <div class="space-y-1.5">
          <span class="block text-xs font-semibold text-[#57534e] dark:text-[#94a3b8]">
            Día de entrega (opcional)
          </span>
          <div class="grid grid-cols-7 gap-1.5" role="group" aria-label="Día de entrega">
            <button
              v-for="day in deliveryDayOptions"
              :key="day.value"
              type="button"
              :aria-pressed="supplierForm.deliveryDay === day.value"
              :data-testid="`supplier-day-pill-${day.value}`"
              :disabled="isSaving"
              @click="toggleDeliveryDay(day.value)"
              class="h-11 min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center transition-all active:scale-95 cursor-pointer disabled:opacity-60"
              :class="supplierForm.deliveryDay === day.value
                ? 'bg-[#0f766e] border-[#0f766e] text-white'
                : 'bg-white dark:bg-[#1e232a] border-[#e6e3d3] dark:border-[#333c48] text-[#57534e] dark:text-[#94a3b8] hover:border-[#0f766e]/50'"
            >
              {{ day.label }}
            </button>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="p-4 border-t border-[#e6e3d3] dark:border-[#333c48] grid grid-cols-2 gap-3 bg-[#fdf9e9] dark:bg-[#12161a]">
          <button
            type="button"
            :disabled="isSaving"
            @click="showSupplierModal = false"
            class="h-12 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] text-sm font-semibold rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="submit-supplier-btn"
            :disabled="isSaving"
            @click="handleSave"
            class="h-12 bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-bold rounded-xl active:scale-95 transition-all cursor-pointer disabled:opacity-60"
          >
            {{ isSaving ? 'Guardando...' : (editingSupplierId ? 'Actualizar' : 'Guardar') }}
          </button>
        </div>
      </template>
    </BaseModal>

    <!-- Delete Confirmation Modal (Dialog N5, cero confirm() nativo) -->
    <BaseModal
      v-model="showDeleteModal"
      variant="dialog"
      title="Eliminar Proveedor"
      :showCloseButton="true"
    >
      <div class="p-4 space-y-3">
        <div class="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 flex items-start gap-2.5">
          <AlertTriangle :size="18" class="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div class="text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p>
              ¿Eliminar a <strong>{{ supplierToDelete?.name }}</strong>? No se puede deshacer.
            </p>
            <p v-if="Number(supplierToDelete?.pending_debt ?? 0) > 0" class="font-semibold text-[#ba1a1a] dark:text-red-300">
              Tiene {{ formatCurrency(Number(supplierToDelete?.pending_debt ?? 0)) }} pendientes por pagar.
            </p>
          </div>
        </div>

        <div
          v-if="deleteError"
          role="alert"
          data-testid="supplier-delete-error"
          class="p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800 text-xs font-semibold text-[#93000a] dark:text-red-300"
        >
          {{ deleteError }}
        </div>
      </div>

      <template #footer>
        <div class="p-4 pt-2 border-t border-[#e6e3d3] dark:border-[#333c48] grid grid-cols-2 gap-3">
          <button
            type="button"
            :disabled="isDeleting"
            @click="showDeleteModal = false"
            class="h-11 bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#f5f1e1] text-sm font-semibold rounded-xl hover:bg-[#f2eede] dark:hover:bg-[#29303a] cursor-pointer disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="confirm-delete-supplier-btn"
            :disabled="isDeleting"
            @click="confirmDelete"
            class="h-11 bg-[#ba1a1a] hover:bg-[#93000a] text-white text-sm font-bold rounded-xl cursor-pointer disabled:opacity-60"
          >
            {{ isDeleting ? 'Eliminando...' : 'Eliminar' }}
          </button>
        </div>
      </template>
    </BaseModal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { useSuppliersStore, type Supplier } from '@/stores/suppliers';
import { useAuthStore } from '@/stores/auth';
import { useCurrencyFormat } from '@/composables/useCurrencyFormat';
import { useNotifications } from '@/composables/useNotifications';
import BaseButton from '@/components/ui/BaseButton.vue';
import BaseModal from '@/components/ui/BaseModal.vue';
import BaseListSkeleton from '@/components/ui/BaseListSkeleton.vue';
import { Search, Truck, Plus, Pencil, Trash2, Receipt, AlertTriangle } from 'lucide-vue-next';

withDefaults(defineProps<{
  controlsCollapsed?: boolean;
}>(), {
  controlsCollapsed: false,
});

const emit = defineEmits<{
  (e: 'view-payables', supplierId: string): void;
  (e: 'retry'): void;
  (e: 'suppliers-mutated'): void;
}>();

const deliveryDayOptions = [
  { value: 1, label: 'Dom' },
  { value: 2, label: 'Lun' },
  { value: 3, label: 'Mar' },
  { value: 4, label: 'Mié' },
  { value: 5, label: 'Jue' },
  { value: 6, label: 'Vie' },
  { value: 7, label: 'Sáb' },
];

const suppliersStore = useSuppliersStore();
const authStore = useAuthStore();
const { formatCurrency } = useCurrencyFormat();
const { showSuccess } = useNotifications();

const searchQuery = ref('');
const showSupplierModal = ref(false);
const editingSupplierId = ref<string | undefined>(undefined);
const isSaving = ref(false);
const formError = ref<string | null>(null);

const showDeleteModal = ref(false);
const supplierToDelete = ref<Supplier | null>(null);
const isDeleting = ref(false);
const deleteError = ref<string | null>(null);

const supplierForm = ref({
  name: '',
  deliveryDay: undefined as number | undefined,
  frequencyDays: 7,
  leadTimeDays: 1,
});

const canManageSuppliers = computed(() => authStore.isAdmin);
const storeId = computed(() => authStore.currentUser?.storeId || authStore.currentStore?.id || '');

const filteredSuppliers = computed(() => {
  if (!searchQuery.value) return suppliersStore.suppliers;
  const query = searchQuery.value.toLowerCase();
  return suppliersStore.suppliers.filter((s) => s.name.toLowerCase().includes(query));
});

const getDayName = (day?: number | null) => {
  if (!day) return 'No especificado';
  const match = deliveryDayOptions.find((d) => d.value === day);
  return match?.label || 'N/A';
};

const toggleDeliveryDay = (day: number) => {
  supplierForm.value.deliveryDay = supplierForm.value.deliveryDay === day ? undefined : day;
};

const openNewSupplier = () => {
  formError.value = null;
  editingSupplierId.value = undefined;
  supplierForm.value = {
    name: '',
    deliveryDay: undefined,
    frequencyDays: 7,
    leadTimeDays: 1,
  };
  showSupplierModal.value = true;
};

const openEditSupplier = (supplier: Supplier) => {
  formError.value = null;
  editingSupplierId.value = supplier.id;
  supplierForm.value = {
    name: supplier.name,
    deliveryDay: supplier.delivery_day ?? undefined,
    frequencyDays: supplier.frequency_days,
    leadTimeDays: supplier.lead_time_days,
  };
  showSupplierModal.value = true;
};

const handleSave = async () => {
  if (isSaving.value) return;
  const trimmedName = supplierForm.value.name.trim();
  if (trimmedName.length < 2) {
    formError.value = 'El nombre del proveedor debe tener al menos 2 caracteres.';
    return;
  }

  const freq = Number(supplierForm.value.frequencyDays);
  const lead = Number(supplierForm.value.leadTimeDays);
  if (!Number.isFinite(freq) || freq < 1 || !Number.isFinite(lead) || lead < 1) {
    formError.value = 'La frecuencia y el tiempo de entrega deben ser al menos 1 día.';
    return;
  }

  const deliveryDayRaw = supplierForm.value.deliveryDay;
  const deliveryDayNormalized =
    deliveryDayRaw !== undefined && deliveryDayRaw !== null && String(deliveryDayRaw) !== ''
      ? Number(deliveryDayRaw)
      : null;

  if (deliveryDayNormalized !== null && (deliveryDayNormalized < 1 || deliveryDayNormalized > 7)) {
    formError.value = 'El día de entrega debe estar entre 1 (Dom) y 7 (Sáb).';
    return;
  }

  isSaving.value = true;
  formError.value = null;

  if (editingSupplierId.value) {
    const res = await suppliersStore.updateSupplier(editingSupplierId.value, {
      name: trimmedName,
      delivery_day: deliveryDayNormalized,
      frequency_days: freq,
      lead_time_days: lead,
    });
    isSaving.value = false;

    if (!res.success) {
      formError.value = res.error || 'Error al actualizar proveedor.';
      return;
    }

    showSuccess('Proveedor actualizado');
    showSupplierModal.value = false;
    emit('suppliers-mutated');
    return;
  }

  if (!storeId.value) {
    isSaving.value = false;
    formError.value = 'No hay tienda activa.';
    return;
  }

  const res = await suppliersStore.createSupplier({
    store_id: storeId.value,
    name: trimmedName,
    delivery_day: deliveryDayNormalized,
    frequency_days: freq,
    lead_time_days: lead,
    is_default: false,
  });

  isSaving.value = false;
  if (!res.success) {
    formError.value = res.error || 'Error al crear proveedor.';
    return;
  }

  showSuccess('Proveedor creado correctamente');
  showSupplierModal.value = false;
  emit('suppliers-mutated');
};

const openDeleteModal = (supplier: Supplier) => {
  deleteError.value = null;
  supplierToDelete.value = supplier;
  showDeleteModal.value = true;
};

const confirmDelete = async () => {
  if (!supplierToDelete.value || isDeleting.value) return;
  isDeleting.value = true;
  deleteError.value = null;

  const res = await suppliersStore.deleteSupplier(supplierToDelete.value.id);
  isDeleting.value = false;

  if (!res.success) {
    deleteError.value = res.error || 'No se pudo eliminar el proveedor.';
    return;
  }

  showSuccess('Proveedor eliminado');
  showDeleteModal.value = false;
  supplierToDelete.value = null;
  emit('suppliers-mutated');
};

defineExpose({
  openNewSupplier,
});
</script>
