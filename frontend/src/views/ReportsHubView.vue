<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft } from 'lucide-vue-next';
import FinancialDashboardTab from '../components/reports/FinancialDashboardTab.vue';
import ProductPerformanceTab from '../components/reports/ProductPerformanceTab.vue';
import ShoppingListTab from '../components/reports/ShoppingListTab.vue';
import AuditHistoryTab from '../components/reports/AuditHistoryTab.vue';
import BottomNav from '../components/BottomNav.vue';

export type ReportTab = 'summary' | 'products' | 'buy' | 'history';

const route = useRoute();
const router = useRouter();

const tabs: Array<{ id: ReportTab; label: string }> = [
  { id: 'summary', label: 'Resumen' },
  { id: 'products', label: 'Productos' },
  { id: 'buy', label: 'Comprar' },
  { id: 'history', label: 'Historial' },
];

const resolveTabFromRoute = (): ReportTab => {
  if (route.path === '/history') return 'history';
  if (route.path === '/admin/financial-dashboard') return 'summary';

  const qTab = typeof route.query.tab === 'string' ? route.query.tab : '';
  if (qTab === 'summary' || qTab === 'dashboard') return 'summary';
  if (qTab === 'products') return 'products';
  if (qTab === 'buy') return 'buy';
  if (qTab === 'history') return 'history';

  if (route.query.saleId || route.query.sessionId || route.query.domain) {
    return 'history';
  }
  return 'summary';
};

const activeTab = ref<ReportTab>(resolveTabFromRoute());

const headerTime = computed(() =>
  new Intl.DateTimeFormat('es-CO', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(new Date())
);

const initialHistoryDomain = computed(() =>
  typeof route.query.domain === 'string' ? route.query.domain : undefined
);
const initialSaleId = computed(() =>
  typeof route.query.saleId === 'string' ? route.query.saleId : null
);
const initialSessionId = computed(() =>
  typeof route.query.sessionId === 'string' ? route.query.sessionId : null
);

const normalizeAliasIfNeeded = () => {
  if (route.path === '/admin/financial-dashboard') {
    activeTab.value = 'summary';
    router.replace({ path: '/reports', query: { ...route.query, tab: 'summary' } });
    return true;
  }
  if (route.path === '/history') {
    activeTab.value = 'history';
    router.replace({ path: '/reports', query: { ...route.query, tab: 'history' } });
    return true;
  }
  if (route.query.tab === 'dashboard') {
    activeTab.value = 'summary';
    router.replace({ path: '/reports', query: { ...route.query, tab: 'summary' } });
    return true;
  }
  return false;
};

const switchTab = (tab: ReportTab) => {
  activeTab.value = tab;
  router.replace({ path: '/reports', query: { ...route.query, tab } });
};

const goBack = () => {
  if (route.query.from === 'admin') {
    router.push('/admin');
    return;
  }
  router.push('/');
};

watch(
  () => [route.path, route.query.tab, route.query.saleId, route.query.sessionId, route.query.domain],
  () => {
    if (!normalizeAliasIfNeeded()) {
      activeTab.value = resolveTabFromRoute();
    }
  }
);

onMounted(() => {
  normalizeAliasIfNeeded();
});
</script>

<template>
  <div class="min-h-screen bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-slate-100 flex flex-col pb-20">
    <!-- Cabecera limpia + Barra fija de 4 pestañas hermanas -->
    <header class="sticky top-0 z-40 bg-[#fdf9e9]/95 dark:bg-[#12161a]/95 backdrop-blur-sm">
      <div class="max-w-md mx-auto w-full flex items-center justify-between px-2 pt-1.5 pb-1">
        <div class="flex items-center gap-1">
          <button
            type="button"
            data-testid="reports-back-btn"
            aria-label="Volver"
            @click="goBack"
            class="w-12 h-12 min-w-[48px] min-h-[48px] flex items-center justify-center rounded-full text-[#1c1c13] dark:text-slate-100 hover:bg-[#f2eede] dark:hover:bg-[#1e232a] active:scale-95 transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          >
            <ArrowLeft :size="22" :stroke-width="2" />
          </button>
          <h1 class="text-lg font-bold tracking-tight text-[#1c1c13] dark:text-slate-100">
            Reportes
          </h1>
        </div>
        <span class="pr-3 text-xs font-medium font-mono tabular-nums text-[#525c5a] dark:text-slate-400">
          {{ headerTime }}
        </span>
      </div>

      <nav
        aria-label="Secciones de reportes"
        role="tablist"
        class="max-w-md mx-auto w-full grid grid-cols-4 px-4 border-b border-[#e6e3d3] dark:border-[#333c48]"
      >
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTab === tab.id"
          :data-testid="`reports-tab-${tab.id}`"
          @click="switchTab(tab.id)"
          class="min-h-[48px] flex items-center justify-center text-sm transition-colors active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
          :class="
            activeTab === tab.id
              ? 'font-bold text-[#0f766e] dark:text-[#14b8a6] border-b-2 border-[#0f766e] dark:border-[#14b8a6]'
              : 'font-medium text-[#525c5a] dark:text-slate-400 hover:text-[#1c1c13] dark:hover:text-slate-200'
          "
        >
          {{ tab.label }}
        </button>
      </nav>
    </header>

    <!-- Montaje lazy por pestaña -->
    <main class="flex-1 max-w-md mx-auto w-full">
      <FinancialDashboardTab
        v-if="activeTab === 'summary'"
        @go-buy="switchTab('buy')"
      />
      <ProductPerformanceTab v-else-if="activeTab === 'products'" />
      <ShoppingListTab v-else-if="activeTab === 'buy'" />
      <AuditHistoryTab
        v-else
        :initial-domain="initialHistoryDomain"
        :initial-sale-id="initialSaleId"
        :initial-session-id="initialSessionId"
      />
    </main>

    <BottomNav />
  </div>
</template>
