<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowLeft, ChevronRight, AlertTriangle } from 'lucide-vue-next';
import BaseListSkeleton from '../components/ui/BaseListSkeleton.vue';
import { useAuthStore } from '../stores/auth';
import { useDataSource } from '../composables/useDataSource';
import { useNotifications } from '../composables/useNotifications';
import {
  accountRepository,
  type StoreAccountProfile,
} from '../data/repositories/accountRepository';

const router = useRouter();
const authStore = useAuthStore();
const { isOnline } = useDataSource();
const { showSuccess } = useNotifications();

const accountData = ref<StoreAccountProfile | null>(null);
const isLoading = ref(true);
const isSaving = ref(false);
const loadError = ref<string | null>(null);
const saveError = ref<string | null>(null);

const form = reactive({
  ownerName: '',
  storeName: '',
  storeNit: '',
  storePhone: '',
  storeAddress: '',
});

const syncFormFromAccount = (data: StoreAccountProfile) => {
  form.ownerName = data.owner_name || '';
  form.storeName = data.store_name || '';
  form.storeNit = data.store_nit || '';
  form.storePhone = data.store_phone || '';
  form.storeAddress = data.store_address || '';
};

const formatDateShort = (iso: string | null): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Bogota',
  }).format(date);
};

const formatLegalMeta = (version: string | null, acceptedAt: string | null): string => {
  if (!version && !acceptedAt) return 'Pendiente';
  const ver = version || 'Vigente';
  const dateStr = formatDateShort(acceptedAt);
  return dateStr ? `${ver} · ${dateStr}` : ver;
};

const mapErrorMessage = (err: unknown, fallback: string): string => {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (raw.includes('OFFLINE_NOT_ALLOWED')) {
    return 'Sin conexión. Conéctate a internet para continuar.';
  }
  if (raw.includes('ACCOUNT_CHANGE_LIMIT_REACHED')) {
    const clean = raw.replace(/^ACCOUNT_CHANGE_LIMIT_REACHED:\s*/i, '').trim();
    return clean || 'Alcanzaste el límite de 3 cambios en 30 días.';
  }
  if (raw.includes('INVALID_OWNER_NAME')) {
    return 'El nombre del dueño debe tener entre 2 y 80 caracteres.';
  }
  if (raw.includes('INVALID_STORE_NAME')) {
    return 'El nombre de la tienda debe tener entre 2 y 80 caracteres.';
  }
  if (raw.includes('INVALID_STORE_NIT')) {
    return 'El NIT o cédula no puede superar 30 caracteres.';
  }
  if (raw.includes('INVALID_STORE_PHONE')) {
    return 'El teléfono no puede superar 30 caracteres.';
  }
  if (raw.includes('INVALID_STORE_ADDRESS')) {
    return 'La dirección no puede superar 140 caracteres.';
  }
  if (raw.includes('ADMIN_ONLY_ACTION') || raw.includes('STORE_ACCESS_DENIED')) {
    return 'Solo el administrador de esta tienda puede realizar esta acción.';
  }
  return raw || fallback;
};

const isQuotaExhausted = computed(() => {
  return Boolean(accountData.value && accountData.value.changes_remaining <= 0);
});

const nextAllowedDateLabel = computed(() => {
  return formatDateShort(accountData.value?.next_allowed_at ?? null);
});

const isDirty = computed(() => {
  if (!accountData.value) return false;
  return (
    form.ownerName.trim() !== (accountData.value.owner_name || '').trim() ||
    form.storeName.trim() !== (accountData.value.store_name || '').trim() ||
    form.storeNit.trim() !== (accountData.value.store_nit || '').trim() ||
    form.storePhone.trim() !== (accountData.value.store_phone || '').trim() ||
    form.storeAddress.trim() !== (accountData.value.store_address || '').trim()
  );
});

const isFormDisabled = computed(() => {
  return isSaving.value || !isOnline.value || isQuotaExhausted.value;
});

const canSubmit = computed(() => {
  return (
    Boolean(accountData.value) &&
    isDirty.value &&
    !isSaving.value &&
    isOnline.value &&
    !isQuotaExhausted.value
  );
});

const loadAccount = async () => {
  const storeId = authStore.currentUser?.storeId;
  if (!storeId) {
    isLoading.value = false;
    loadError.value = 'No se encontró una tienda activa en la sesión.';
    return;
  }

  isLoading.value = true;
  loadError.value = null;
  saveError.value = null;

  try {
    const data = await accountRepository.getStoreAccount(storeId);
    accountData.value = data;
    syncFormFromAccount(data);
  } catch (err) {
    loadError.value = mapErrorMessage(err, 'No se pudo cargar tu cuenta.');
  } finally {
    isLoading.value = false;
  }
};

const handleSave = async () => {
  if (!canSubmit.value || !accountData.value) return;
  saveError.value = null;

  const ownerName = form.ownerName.trim();
  const storeName = form.storeName.trim();

  if (ownerName.length < 2) {
    saveError.value = 'El nombre del dueño debe tener al menos 2 caracteres.';
    return;
  }
  if (storeName.length < 2) {
    saveError.value = 'El nombre de la tienda debe tener al menos 2 caracteres.';
    return;
  }

  isSaving.value = true;
  try {
    const updated = await accountRepository.updateStoreAccount({
      storeId: accountData.value.store_id,
      ownerName,
      storeName,
      nit: form.storeNit.trim(),
      phone: form.storePhone.trim(),
      address: form.storeAddress.trim(),
    });

    accountData.value = updated;
    syncFormFromAccount(updated);
    authStore.applyAccountProfileUpdate({
      ownerName: updated.owner_name,
      storeName: updated.store_name,
    });
    showSuccess('Cambios guardados correctamente.');
  } catch (err) {
    saveError.value = mapErrorMessage(err, 'No se pudieron guardar los cambios.');
  } finally {
    isSaving.value = false;
  }
};

const handleBack = () => {
  if (window.history.length > 1) {
    router.back();
  } else {
    router.push('/');
  }
};

const openLegalDoc = (doc: 'terms' | 'privacy') => {
  router.push(`/legal/privacy?doc=${doc}`);
};

onMounted(() => {
  loadAccount();
});
</script>

<template>
  <div class="min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#f5f1e1] antialiased flex justify-center">
    <div class="w-full max-w-md mx-auto min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] flex flex-col">
      <!-- TopAppBar -->
      <header class="sticky top-0 w-full z-40 bg-[#fdf9e9] dark:bg-[#12161a] border-b border-[#e6e3d3] dark:border-[#333c48] shrink-0">
        <div class="flex items-center justify-between w-full px-4 h-14">
          <div class="flex items-center gap-2">
            <button
              type="button"
              aria-label="Volver"
              data-testid="account-back-btn"
              @click="handleBack"
              class="w-11 h-11 -ml-2 flex items-center justify-center rounded-xl text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-transform duration-150 min-w-[44px] min-h-[44px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e] cursor-pointer"
            >
              <ArrowLeft :size="20" :stroke-width="1.75" />
            </button>
            <h1 class="text-[20px] leading-[28px] font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
              Administrar Cuenta
            </h1>
          </div>
        </div>
      </header>

      <!-- Main Content -->
      <main class="flex-1 px-4 space-y-5 min-h-0 overflow-y-auto pt-3 pb-6">
        <!-- Banner N3 persistente: Offline -->
        <div
          v-if="!isOnline"
          role="alert"
          data-testid="account-offline-banner"
          class="p-3.5 rounded-xl bg-[#ffdad6]/70 dark:bg-red-950/35 border border-[#ba1a1a]/30 dark:border-red-800/60 flex items-center justify-between gap-3"
        >
          <div class="flex items-start gap-2.5 min-w-0">
            <AlertTriangle :size="18" class="shrink-0 mt-0.5 text-[#ba1a1a] dark:text-red-400" />
            <p class="text-xs font-medium text-[#93000a] dark:text-red-200">
              Sin conexión. Conéctate para editar tu cuenta.
            </p>
          </div>
          <button
            type="button"
            data-testid="account-offline-retry-btn"
            @click="loadAccount"
            class="shrink-0 px-3 min-h-[36px] rounded-lg bg-white dark:bg-[#1e232a] border border-[#ba1a1a]/30 dark:border-red-800 text-xs font-semibold text-[#93000a] dark:text-red-200 cursor-pointer"
          >
            Reintentar
          </button>
        </div>

        <!-- Banner N3 persistente: Error de carga -->
        <div
          v-else-if="loadError"
          role="alert"
          data-testid="account-error-banner"
          class="p-3.5 rounded-xl bg-[#ffdad6]/70 dark:bg-red-950/35 border border-[#ba1a1a]/30 dark:border-red-800/60 flex items-center justify-between gap-3"
        >
          <div class="flex items-start gap-2.5 min-w-0">
            <AlertTriangle :size="18" class="shrink-0 mt-0.5 text-[#ba1a1a] dark:text-red-400" />
            <p class="text-xs font-medium text-[#93000a] dark:text-red-200">
              {{ loadError }}
            </p>
          </div>
          <button
            type="button"
            data-testid="account-retry-btn"
            @click="loadAccount"
            class="shrink-0 px-3 min-h-[36px] rounded-lg bg-white dark:bg-[#1e232a] border border-[#ba1a1a]/30 dark:border-red-800 text-xs font-semibold text-[#93000a] dark:text-red-200 cursor-pointer"
          >
            Reintentar
          </button>
        </div>

        <!-- Skeleton de carga inicial -->
        <BaseListSkeleton v-if="isLoading" :count="4" type="simple" />

        <!-- Formulario principal (paridad 1:1 Stitch 8967ed7f) -->
        <template v-else-if="accountData">
          <!-- Sección MI PERFIL -->
          <section aria-labelledby="section-perfil">
            <p
              id="section-perfil"
              class="text-[11px] leading-[14px] font-semibold uppercase tracking-wider px-1 mb-2 text-[#57534e] dark:text-[#94a3b8]"
            >
              MI PERFIL
            </p>
            <div class="space-y-3.5">
              <div class="flex items-center justify-between">
                <h2 class="text-[16px] leading-[22px] font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
                  Mi Perfil
                </h2>
                <span
                  id="perfil-changes-count"
                  data-testid="account-changes-badge"
                  class="font-mono tabular-nums text-[11px] leading-[14px] font-semibold px-2.5 py-1 rounded-full"
                  :class="isQuotaExhausted
                    ? 'bg-[#ffdad6] dark:bg-red-950/50 text-[#93000a] dark:text-red-300'
                    : 'bg-[#f2eede] dark:bg-[#29303a] text-[#57534e] dark:text-[#cbd5e1]'"
                >
                  {{ accountData.changes_remaining }}/{{ accountData.changes_limit }} cambios
                </span>
              </div>

              <!-- Aviso N1 inline si cuota 0/3 -->
              <div
                v-if="isQuotaExhausted"
                role="alert"
                data-testid="account-quota-exhausted-alert"
                class="p-3 rounded-xl bg-[#ffdad6]/60 dark:bg-red-950/30 border border-[#ba1a1a]/30 dark:border-red-800/60 flex items-start gap-2 text-xs font-medium text-[#93000a] dark:text-red-300"
              >
                <AlertTriangle :size="15" class="shrink-0 mt-0.5 text-[#ba1a1a] dark:text-red-400" />
                <span>
                  Límite de cambios alcanzado.
                  <template v-if="nextAllowedDateLabel">
                    Disponible el {{ nextAllowedDateLabel }}.
                  </template>
                </span>
              </div>

              <div class="space-y-1.5">
                <label
                  for="owner-name"
                  class="block text-xs font-semibold text-[#3e4947] dark:text-[#cbd5e1]"
                >
                  Nombre del dueño
                </label>
                <input
                  id="owner-name"
                  v-model="form.ownerName"
                  type="text"
                  maxlength="80"
                  autocomplete="name"
                  aria-describedby="perfil-changes-count"
                  :disabled="isFormDisabled"
                  class="w-full h-11 px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-[#fdf9e9] dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#f5f1e1] text-sm focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>

              <div class="space-y-1.5">
                <span class="block text-xs font-semibold text-[#3e4947] dark:text-[#cbd5e1]">
                  Correo electrónico
                </span>
                <div
                  data-testid="account-email-readonly"
                  class="w-full min-h-11 px-3 py-2 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-[#f8f4e4] dark:bg-[#1a1f26] flex items-center justify-between gap-2"
                >
                  <span class="text-sm text-[#3e4947] dark:text-[#cbd5e1] truncate">
                    {{ accountData.owner_email }}
                  </span>
                  <span
                    v-if="accountData.email_verified"
                    class="shrink-0 bg-[#9cf2e8] dark:bg-[#0f766e]/30 text-[11px] leading-[14px] font-semibold px-2.5 py-0.5 rounded-full text-[#115e59] dark:text-[#5eead4]"
                  >
                    Verificado
                  </span>
                </div>
              </div>
            </div>
          </section>

          <!-- Sección MI TIENDA -->
          <section aria-labelledby="section-tienda">
            <p
              id="section-tienda"
              class="text-[11px] leading-[14px] font-semibold uppercase tracking-wider px-1 mb-2 text-[#57534e] dark:text-[#94a3b8]"
            >
              MI TIENDA
            </p>
            <div class="space-y-3.5">
              <div class="flex items-center justify-between">
                <h2 class="text-[16px] leading-[22px] font-bold text-[#1c1c13] dark:text-[#f5f1e1]">
                  Mi Tienda
                </h2>
              </div>

              <div class="space-y-1.5">
                <label
                  for="store-name"
                  class="block text-xs font-semibold text-[#3e4947] dark:text-[#cbd5e1]"
                >
                  Nombre de la tienda
                </label>
                <input
                  id="store-name"
                  v-model="form.storeName"
                  type="text"
                  maxlength="80"
                  autocomplete="organization"
                  aria-describedby="perfil-changes-count"
                  :disabled="isFormDisabled"
                  class="w-full h-11 px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-[#fdf9e9] dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#f5f1e1] text-sm focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>

              <div class="space-y-1.5">
                <label
                  for="store-nit"
                  class="block text-xs font-semibold text-[#3e4947] dark:text-[#cbd5e1]"
                >
                  NIT o Cédula
                </label>
                <input
                  id="store-nit"
                  v-model="form.storeNit"
                  type="text"
                  maxlength="30"
                  aria-describedby="perfil-changes-count"
                  :disabled="isFormDisabled"
                  class="w-full h-11 px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-[#fdf9e9] dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#f5f1e1] font-mono tabular-nums text-sm focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>

              <div class="space-y-1.5">
                <label
                  for="store-phone"
                  class="block text-xs font-semibold text-[#3e4947] dark:text-[#cbd5e1]"
                >
                  Teléfono
                </label>
                <input
                  id="store-phone"
                  v-model="form.storePhone"
                  type="tel"
                  maxlength="30"
                  autocomplete="tel"
                  inputmode="tel"
                  aria-describedby="perfil-changes-count"
                  :disabled="isFormDisabled"
                  class="w-full h-11 px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-[#fdf9e9] dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#f5f1e1] font-mono tabular-nums text-sm focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>

              <div class="space-y-1.5">
                <label
                  for="store-address"
                  class="block text-xs font-semibold text-[#3e4947] dark:text-[#cbd5e1]"
                >
                  Dirección / Barrio
                </label>
                <input
                  id="store-address"
                  v-model="form.storeAddress"
                  type="text"
                  maxlength="140"
                  autocomplete="street-address"
                  aria-describedby="perfil-changes-count"
                  :disabled="isFormDisabled"
                  class="w-full h-11 px-3 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] bg-[#fdf9e9] dark:bg-[#1e232a] text-[#1c1c13] dark:text-[#f5f1e1] text-sm focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>
            </div>
          </section>

          <!-- Sección LEGAL -->
          <section aria-labelledby="section-legal" class="pb-2">
            <h2
              id="section-legal"
              class="text-[11px] leading-[14px] font-semibold uppercase tracking-wider px-1 mb-2 text-[#57534e] dark:text-[#94a3b8]"
            >
              LEGAL
            </h2>
            <div class="divide-y divide-[#e6e3d3] dark:divide-[#333c48]">
              <button
                type="button"
                data-testid="account-terms-btn"
                @click="openLegalDoc('terms')"
                class="w-full flex items-center justify-between min-h-[56px] hover:bg-[#f8f4e4] dark:hover:bg-[#1e232a] transition-colors duration-150 py-2 px-1 rounded-xl cursor-pointer"
              >
                <span class="text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">
                  Términos y Condiciones
                </span>
                <div class="flex items-center gap-1.5">
                  <span class="font-mono tabular-nums text-xs font-semibold text-[#57534e] dark:text-[#94a3b8]">
                    {{ formatLegalMeta(accountData.terms_version, accountData.terms_accepted_at) }}
                  </span>
                  <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" aria-hidden="true" />
                </div>
              </button>

              <button
                type="button"
                data-testid="account-privacy-btn"
                @click="openLegalDoc('privacy')"
                class="w-full flex items-center justify-between min-h-[56px] hover:bg-[#f8f4e4] dark:hover:bg-[#1e232a] transition-colors duration-150 py-2 px-1 rounded-xl cursor-pointer"
              >
                <span class="text-sm font-semibold text-[#1c1c13] dark:text-[#f5f1e1]">
                  Política de Datos
                </span>
                <div class="flex items-center gap-1.5">
                  <span class="font-mono tabular-nums text-xs font-semibold text-[#57534e] dark:text-[#94a3b8]">
                    {{ formatLegalMeta(accountData.privacy_version, accountData.privacy_accepted_at) }}
                  </span>
                  <ChevronRight :size="18" class="text-[#6e7977] dark:text-[#94a3b8]" aria-hidden="true" />
                </div>
              </button>
            </div>
          </section>

          <!-- Alerta N1 inline para errores de guardado -->
          <div
            v-if="saveError"
            role="alert"
            data-testid="account-save-error"
            class="p-3 rounded-xl bg-[#ffdad6]/70 dark:bg-red-950/35 border border-[#ba1a1a]/30 dark:border-red-800/60 flex items-start gap-2 text-xs font-medium text-[#93000a] dark:text-red-300"
          >
            <AlertTriangle :size="15" class="shrink-0 mt-0.5 text-[#ba1a1a] dark:text-red-400" />
            <span>{{ saveError }}</span>
          </div>
        </template>
      </main>

      <!-- Footer fijo -->
      <footer class="sticky bottom-0 shrink-0 px-4 py-3 bg-[#fdf9e9] dark:bg-[#12161a] border-t border-[#e6e3d3] dark:border-[#333c48]">
        <button
          type="button"
          data-testid="account-save-btn"
          :disabled="!canSubmit"
          @click="handleSave"
          class="w-full min-h-[48px] bg-[#0f766e] hover:bg-[#0d655e] dark:bg-[#0f766e] dark:hover:bg-[#14b8a6] text-white font-semibold rounded-xl text-sm active:scale-[0.98] transition-all duration-150 flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
        >
          {{ isSaving ? 'Guardando...' : 'Guardar cambios' }}
        </button>
      </footer>
    </div>
  </div>
</template>
