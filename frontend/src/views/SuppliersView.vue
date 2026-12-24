<template>
  <div class="flex flex-col min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#f5f1e1] pb-24">
    <!-- TopAppBar (Mostrador Cálido) -->
    <header
      class="sticky top-0 z-40 w-full bg-white dark:bg-[#1e232a] border-b border-[#e6e3d3]/70 dark:border-[#333c48]"
    >
      <div class="max-w-md mx-auto flex items-center justify-between px-4 py-3 gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <button
            type="button"
            @click="goBack"
            aria-label="Volver al Panel"
            class="w-11 h-11 min-w-[44px] min-h-[44px] -ml-1.5 rounded-full flex items-center justify-center text-[#1c1c13] dark:text-[#f5f1e1] hover:bg-[#f2eede] dark:hover:bg-[#29303a] active:scale-95 transition-all cursor-pointer"
          >
            <ArrowLeft :size="22" :stroke-width="2" />
          </button>
          <h1 class="text-xl font-bold tracking-tight text-[#1c1c13] dark:text-[#f5f1e1] truncate">
            Proveedores
          </h1>
        </div>

        <button
          v-if="activeTab === 'suppliers' && canManageSuppliers"
          type="button"
          data-testid="open-create-supplier-btn"
          @click="directoryTabRef?.openNewSupplier()"
          class="bg-[#0f766e] hover:bg-[#005c55] text-white text-sm font-semibold px-4 py-2 rounded-full flex items-center gap-1 min-h-[44px] active:scale-95 transition-all cursor-pointer shrink-0"
        >
          <Plus :size="16" :stroke-width="2.5" />
          <span>Nuevo</span>
        </button>
        <div v-else class="w-11 h-11 shrink-0" aria-hidden="true" />
      </div>

      <!-- Smart Sticky Collapsible Segmented Tabs -->
      <div
        class="max-w-md mx-auto px-4 transition-all duration-300 ease-in-out overflow-hidden"
        :class="isControlsCollapsed ? 'max-h-0 opacity-0 pb-0 pointer-events-none' : 'max-h-24 opacity-100 pb-3'"
      >
        <div
          class="grid grid-cols-2 p-1 rounded-full bg-[#f8f4e4] dark:bg-[#12161a] border border-[#e6e3d3] dark:border-[#333c48]"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'suppliers'"
            data-testid="tab-suppliers"
            @click="switchTab('suppliers')"
            class="py-2 px-3 rounded-full text-sm font-semibold text-center transition-all duration-200 min-h-[44px] cursor-pointer"
            :class="activeTab === 'suppliers'
              ? 'bg-[#0f766e] text-white shadow-sm'
              : 'text-[#3e4947] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#f5f1e1]'"
          >
            Proveedores
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'payables'"
            data-testid="tab-payables"
            @click="switchTab('payables')"
            class="py-2 px-3 rounded-full text-sm font-semibold text-center transition-all duration-200 min-h-[44px] cursor-pointer"
            :class="activeTab === 'payables'
              ? 'bg-[#0f766e] text-white shadow-sm'
              : 'text-[#3e4947] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#f5f1e1]'"
          >
            Cuentas por Pagar
          </button>
        </div>
      </div>
    </header>

    <main class="flex-1 px-4 pt-3 max-w-md w-full mx-auto">
      <SupplierDirectoryTab
        v-if="activeTab === 'suppliers'"
        ref="directoryTabRef"
        :controls-collapsed="isControlsCollapsed"
        @view-payables="handleViewSupplierPayables"
        @retry="loadSuppliersForStore"
        @suppliers-mutated="loadSuppliersForStore"
      />

      <SupplierPayablesTab
        v-else
        :initialSupplierId="selectedSupplierFilter"
        :highlightedInvoiceId="highlightedInvoiceId"
        :controls-collapsed="isControlsCollapsed"
        @supplier-filter-change="handleSupplierFilterChange"
        @invoices-mutated="loadSuppliersForStore"
      />
    </main>

    <BottomNav />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSuppliersStore } from '@/stores/suppliers';
import { useAuthStore } from '@/stores/auth';
import BottomNav from '@/components/BottomNav.vue';
import SupplierDirectoryTab from '@/components/suppliers/SupplierDirectoryTab.vue';
import SupplierPayablesTab from '@/components/suppliers/SupplierPayablesTab.vue';
import { ArrowLeft, Plus } from 'lucide-vue-next';

type SuppliersTab = 'suppliers' | 'payables';

const route = useRoute();
const router = useRouter();
const suppliersStore = useSuppliersStore();
const authStore = useAuthStore();

const directoryTabRef = ref<InstanceType<typeof SupplierDirectoryTab> | null>(null);
const storeId = computed(() => authStore.currentUser?.storeId || authStore.currentStore?.id || '');
const canManageSuppliers = computed(() => authStore.isAdmin);

const isControlsCollapsed = ref(false);
let lastScrollY = 0;

const handleWindowScroll = () => {
  const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
  if (scrollTop > 20 && scrollTop > lastScrollY) {
    isControlsCollapsed.value = true;
  } else if (scrollTop <= 10 || scrollTop < lastScrollY) {
    isControlsCollapsed.value = false;
  }
  lastScrollY = Math.max(0, scrollTop);
};

const resolveTabFromRoute = (): SuppliersTab => {
  if (route.path === '/payables' || route.query.tab === 'payables') {
    return 'payables';
  }
  return 'suppliers';
};

const activeTab = ref<SuppliersTab>(resolveTabFromRoute());
const selectedSupplierFilter = ref<string>(typeof route.query.supplier === 'string' ? route.query.supplier : '');
const highlightedInvoiceId = ref<string>(typeof route.query.invoice === 'string' ? route.query.invoice : '');

const normalizeAliasRoute = async () => {
  if (route.path === '/payables') {
    activeTab.value = 'payables';
    await router.replace({
      path: '/suppliers',
      query: { ...route.query, tab: 'payables' },
    });
  }
};

const loadSuppliersForStore = async () => {
  if (!storeId.value) return;
  await suppliersStore.fetchSuppliersWithPayables(storeId.value);
};

onMounted(async () => {
  window.addEventListener('scroll', handleWindowScroll, { passive: true });
  await normalizeAliasRoute();
  await loadSuppliersForStore();
});

onUnmounted(() => {
  window.removeEventListener('scroll', handleWindowScroll);
});

watch(
  () => [route.path, route.query.tab, route.query.supplier, route.query.invoice],
  async ([newPath, newTab, newSup, newInv]) => {
    if (newPath === '/payables') {
      await normalizeAliasRoute();
      return;
    }
    activeTab.value = newTab === 'payables' ? 'payables' : 'suppliers';
    selectedSupplierFilter.value = typeof newSup === 'string' ? newSup : '';
    highlightedInvoiceId.value = typeof newInv === 'string' ? newInv : '';
  }
);

watch(storeId, async (newId) => {
  if (newId) {
    await loadSuppliersForStore();
  }
});

const switchTab = async (tab: SuppliersTab) => {
  activeTab.value = tab;
  isControlsCollapsed.value = false;
  const nextQuery: Record<string, any> = { ...route.query, tab };
  if (tab === 'suppliers') {
    delete nextQuery.invoice;
  }
  await router.replace({ path: '/suppliers', query: nextQuery });
};

const handleViewSupplierPayables = async (supplierId: string) => {
  selectedSupplierFilter.value = supplierId;
  activeTab.value = 'payables';
  isControlsCollapsed.value = false;
  await router.replace({
    path: '/suppliers',
    query: { tab: 'payables', supplier: supplierId },
  });
};

const handleSupplierFilterChange = async (supplierId: string) => {
  selectedSupplierFilter.value = supplierId;
  if (activeTab.value !== 'payables') return;
  const nextQuery: Record<string, any> = { ...route.query, tab: 'payables' };
  if (supplierId) {
    nextQuery.supplier = supplierId;
  } else {
    delete nextQuery.supplier;
  }
  await router.replace({ path: '/suppliers', query: nextQuery });
};

const goBack = () => {
  router.push('/');
};
</script>
