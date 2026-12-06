<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useInventoryStore } from '../stores/inventory';
import { useAuthStore } from '../stores/auth';
import { useCashRegisterStore } from '../stores/cashRegister';
import { useInventoryFilter } from '../composables/useInventoryFilter';
import ProductFormModal, { type ProductFichaTab } from '../components/ProductFormModal.vue';
import BottomNav from '../components/BottomNav.vue';
import NoPermissionOverlay from '../components/ui/NoPermissionOverlay.vue';
import { useCurrencyFormat } from '../composables/useCurrencyFormat';
import { useQuantityFormat } from '../composables/useQuantityFormat';
import { useNotifications } from '../composables/useNotifications';
import BaseListSkeleton from '../components/ui/BaseListSkeleton.vue';
import BaseEmptyState from '../components/ui/BaseEmptyState.vue';
import BaseDropdown, { type DropdownOption } from '../components/ui/BaseDropdown.vue';
import BaseModal from '../components/ui/BaseModal.vue';
import BaseButton from '../components/ui/BaseButton.vue';
import InventorySearchBar from '../components/inventory/InventorySearchBar.vue';
import {
  ArrowLeft,
  Package,
  Plus,
  PlusCircle,
  PackagePlus,
  ChevronDown,
  EyeOff,
  ClipboardCheck,
  History,
  Layers,
  Trash2,
} from 'lucide-vue-next';

const router = useRouter();
const route = useRoute();
const inventoryStore = useInventoryStore();
const authStore = useAuthStore();
const cashRegisterStore = useCashRegisterStore();
const { formatWithSign } = useCurrencyFormat();
const { formatStock } = useQuantityFormat();
const { showInfo, showSuccess } = useNotifications();

const canManageInventory = computed(() => authStore.canManageInventory);
const isAdmin = computed(() => authStore.isAdmin);
const isCashOpen = computed(() => cashRegisterStore.isOpen);

const {
  searchQuery,
  selectedCategory,
  includeInactive,
  sortBy,
  activeFiltersCount,
  resetFilters,
  applyShortcutString,
  onCategoryRemoved,
  categories,
  filteredProducts,
  getCategoryLabel,
} = useInventoryFilter();

const categoryOptions = computed<DropdownOption[]>(() => {
  return categories.value.map((cat) => ({
    value: cat,
    label: getCategoryLabel(cat),
  }));
});

const sortOptions: DropdownOption[] = [
  { value: 'created_desc', label: 'Más recientes' },
  { value: 'urgency_asc', label: 'Más urgentes (Reponer)' },
  { value: 'name_asc', label: 'Nombre (A → Z)' },
  { value: 'name_desc', label: 'Nombre (Z → A)' },
  { value: 'stock_asc', label: 'Stock (Menor a Mayor)' },
  { value: 'stock_desc', label: 'Stock (Mayor a Menor)' },
  { value: 'price_asc', label: 'Precio (Menor a Mayor)' },
  { value: 'price_desc', label: 'Precio (Mayor a Menor)' },
];

const shortcutErrors = ref<string[]>([]);
const shortcutWarnings = ref<string[]>([]);

const handleShortcutSubmit = (rawInput: string) => {
  shortcutErrors.value = [];
  shortcutWarnings.value = [];
  const res = applyShortcutString(rawInput, isAdmin.value);
  shortcutErrors.value = res.errors;
  shortcutWarnings.value = res.warnings;
};

const handleSearchClear = () => {
  shortcutErrors.value = [];
  shortcutWarnings.value = [];
  searchQuery.value = '';
};

// Menú desplegable "+ Acciones" (Cero FABs sobre tarjetas)
const showActionsMenu = ref(false);
const actionsMenuRef = ref<HTMLElement | null>(null);

const toggleActionsMenu = () => {
  showActionsMenu.value = !showActionsMenu.value;
};

const closeActionsMenu = () => {
  showActionsMenu.value = false;
};

const handleClickOutsideMenu = (e: MouseEvent) => {
  if (actionsMenuRef.value && !actionsMenuRef.value.contains(e.target as Node)) {
    showActionsMenu.value = false;
  }
};

const handleEscapeKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && showActionsMenu.value) {
    showActionsMenu.value = false;
  }
};

// State Smart Sticky Header (oculta buscador+filtros al bajar, reaparece al subir)
const isHeaderCollapsed = ref(false);
const lastScrollTop = ref(0);
const scrollerEl = ref<HTMLElement | null>(null);

const handleListScroll = (event: Event) => {
  const target = event.target as HTMLElement | null;
  if (!target) return;
  const currentTop = target.scrollTop;
  const delta = currentTop - lastScrollTop.value;

  if (currentTop <= 16) {
    isHeaderCollapsed.value = false;
  } else if (delta > 6 && currentTop > 28) {
    isHeaderCollapsed.value = true;
  } else if (delta < -4) {
    isHeaderCollapsed.value = false;
  }

  lastScrollTop.value = currentTop;
};

// State Ficha Unificada
const showProductModal = ref(false);
const editingProductId = ref<string | undefined>(undefined);
const initialFichaTab = ref<ProductFichaTab>('data');
const newlyCreatedId = ref<string | null>(null);

// State Diálogo Centrado de Eliminación (Directo sobre la lista)
const showDeleteConfirm = ref(false);
const deletingProductId = ref<string | null>(null);
const isDeletingProduct = ref(false);
const deleteProductError = ref<string | null>(null);

const deletingProduct = computed(() =>
  deletingProductId.value ? inventoryStore.getProductById(deletingProductId.value) : undefined
);

const resolveValidTab = (raw: unknown): ProductFichaTab => {
  if (raw === 'batches' || raw === 'kardex' || raw === 'data') return raw;
  return 'data';
};

const applyDeepLink = () => {
  const productParam =
    typeof route.query.product === 'string'
      ? route.query.product
      : typeof route.query.productId === 'string'
        ? route.query.productId
        : '';
  if (!productParam || !canManageInventory.value) return;
  const exists = inventoryStore.getProductById(productParam);
  if (!exists) return;
  editingProductId.value = productParam;
  initialFichaTab.value = resolveValidTab(route.query.tab);
  showProductModal.value = true;
};

onMounted(async () => {
  document.addEventListener('click', handleClickOutsideMenu);
  document.addEventListener('keydown', handleEscapeKey);
  await inventoryStore.initialize();
  applyDeepLink();
  onCategoryRemoved((cat) => {
    showInfo(`La categoría '${cat}' ya no tiene productos asociados.`);
  });
});

onUnmounted(() => {
  document.removeEventListener('click', handleClickOutsideMenu);
  document.removeEventListener('keydown', handleEscapeKey);
});

watch(
  () => [route.query.product, route.query.productId, route.query.tab, inventoryStore.products.length],
  () => {
    applyDeepLink();
  }
);

watch(showProductModal, (isOpen) => {
  if (
    !isOpen &&
    (route.query.product !== undefined || route.query.productId !== undefined || route.query.tab !== undefined)
  ) {
    router.replace({
      query: {
        ...route.query,
        product: undefined,
        productId: undefined,
        tab: undefined,
      },
    });
  }
});

const goToDashboard = () => {
  router.push('/');
};

const openNewProduct = () => {
  closeActionsMenu();
  editingProductId.value = undefined;
  initialFichaTab.value = 'data';
  showProductModal.value = true;
};

const goToStockEntry = () => {
  closeActionsMenu();
  router.push('/stock-entry');
};

const goToInventoryCount = () => {
  closeActionsMenu();
  router.push('/inventory-count');
};

const openProductFicha = (id: string, tab: ProductFichaTab = 'data') => {
  editingProductId.value = id;
  initialFichaTab.value = tab;
  showProductModal.value = true;
};

const openDeleteFromCard = (id: string) => {
  deletingProductId.value = id;
  deleteProductError.value = null;
  showDeleteConfirm.value = true;
};

const confirmDeleteFromCard = async () => {
  if (!deletingProductId.value) return;
  isDeletingProduct.value = true;
  deleteProductError.value = null;
  try {
    const ok = await inventoryStore.deleteProduct(deletingProductId.value);
    if (ok) {
      showDeleteConfirm.value = false;
      deletingProductId.value = null;
      showSuccess('Producto eliminado correctamente');
    } else {
      deleteProductError.value = 'No se pudo eliminar el producto.';
    }
  } catch (e: any) {
    deleteProductError.value = e?.message || 'Error al eliminar el producto.';
  } finally {
    isDeletingProduct.value = false;
  }
};

const handleProductSaved = (product: { id: string }, action: 'create' | 'update') => {
  showProductModal.value = false;
  if (action === 'create') {
    newlyCreatedId.value = product.id;
    setTimeout(() => {
      if (newlyCreatedId.value === product.id) {
        newlyCreatedId.value = null;
      }
    }, 3000);
  }
};

const getStockState = (product: { stock: any; minStock: number }) => {
  const current = product.stock?.toNumber ? product.stock.toNumber() : Number(product.stock || 0);
  if (current <= 0) return 'empty';
  if (current <= product.minStock) return 'low';
  return 'ok';
};
</script>

<template>
  <div class="flex flex-col h-[100dvh] bg-[#fdf9e9] dark:bg-[#12161a] text-[#1c1c13] dark:text-[#e2e8f0] overflow-hidden relative">
    <NoPermissionOverlay
      v-if="!canManageInventory"
      message="No tienes permiso para ver el inventario. Contacta a tu administrador si necesitas acceso."
      @go-back="goToDashboard"
    />

    <!-- Header Smart Sticky (Mostrador Cálido + Modo Oscuro) -->
    <header class="sticky top-0 z-30 shrink-0 bg-[#fdf9e9]/95 dark:bg-[#12161a]/95 backdrop-blur-sm border-b border-[#e6e3d3] dark:border-[#29303a] shadow-sm">
      <!-- Fila 1: Barra mínima siempre fija (← Inventario + Acciones ▾) -->
      <div class="px-4 pt-3 pb-2 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <button
            type="button"
            @click="goToDashboard"
            aria-label="Volver al Inicio"
            class="flex items-center justify-center size-10 -ml-1.5 rounded-full text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede] dark:hover:bg-[#1e232a] transition-colors cursor-pointer"
          >
            <ArrowLeft :size="22" :stroke-width="1.75" />
          </button>
          <h1 class="text-lg font-bold tracking-tight text-[#1c1c13] dark:text-white truncate">
            Inventario
          </h1>
        </div>

        <!-- Botón desplegable "+ Acciones ▾" -->
        <div v-if="canManageInventory" ref="actionsMenuRef" class="relative shrink-0">
          <button
            type="button"
            @click="toggleActionsMenu"
            :aria-expanded="showActionsMenu"
            aria-haspopup="menu"
            data-testid="inventory-actions-btn"
            class="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-full bg-[#0f766e] hover:bg-[#005c55] text-white text-xs font-bold shadow-sm transition-all active:scale-95 cursor-pointer"
          >
            <Plus :size="15" :stroke-width="2.5" />
            <span>Acciones</span>
            <ChevronDown
              :size="14"
              class="transition-transform duration-150"
              :class="{ 'rotate-180': showActionsMenu }"
            />
          </button>

          <Transition
            enter-active-class="transition duration-120 ease-out"
            enter-from-class="transform scale-95 opacity-0 -translate-y-1"
            enter-to-class="transform scale-100 opacity-100 translate-y-0"
            leave-active-class="transition duration-75 ease-in"
            leave-from-class="transform scale-100 opacity-100"
            leave-to-class="transform scale-95 opacity-0"
          >
            <div
              v-if="showActionsMenu"
              role="menu"
              aria-label="Acciones de inventario"
              class="absolute right-0 top-full mt-2 w-60 rounded-2xl bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] shadow-xl py-1.5 z-50 overflow-hidden"
            >
              <button
                type="button"
                role="menuitem"
                data-testid="menu-add-product-btn"
                @click="openNewProduct"
                class="w-full px-4 py-3 flex items-center gap-3 text-left text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a] transition-colors cursor-pointer"
              >
                <PlusCircle :size="18" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
                <span>Agregar producto</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-stock-entry-btn"
                @click="goToStockEntry"
                class="w-full px-4 py-3 flex items-center gap-3 text-left text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#f2eede]/70 dark:hover:bg-[#29303a] transition-colors cursor-pointer"
              >
                <PackagePlus :size="18" class="text-[#0f766e] dark:text-[#14b8a6] shrink-0" />
                <span>Registrar entrada</span>
              </button>

              <div class="my-1 border-t border-[#f2eede] dark:border-[#29303a]"></div>

              <button
                type="button"
                role="menuitem"
                data-testid="inventory-count-link-btn"
                @click="goToInventoryCount"
                class="w-full px-4 py-3 flex items-center justify-between gap-2 text-left text-sm font-semibold text-[#1c1c13] dark:text-[#e2e8f0] hover:bg-[#ffedd5]/50 dark:hover:bg-[#29303a] transition-colors cursor-pointer"
              >
                <span class="flex items-center gap-3 min-w-0">
                  <ClipboardCheck :size="18" class="text-[#9d4300] dark:text-amber-400 shrink-0" />
                  <span>Inventariado</span>
                </span>
                <span
                  v-if="isCashOpen"
                  class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#ffedd5] dark:bg-amber-950/60 text-[#9d4300] dark:text-amber-300 shrink-0"
                >
                  Caja cerrada
                </span>
              </button>
            </div>
          </Transition>
        </div>
      </div>

      <!-- Bloque Smart Sticky Colapsable (Fila 2 Buscador + Fila 3 Filtros) -->
      <div
        data-testid="inventory-smart-sticky-collapsible"
        :data-collapsed="isHeaderCollapsed ? 'true' : 'false'"
        class="transition-all duration-200 ease-out"
        :class="isHeaderCollapsed
          ? 'max-h-0 opacity-0 pointer-events-none overflow-hidden'
          : 'max-h-[160px] opacity-100 overflow-visible'"
      >
        <!-- Fila 2: Buscador -->
        <div class="px-4 pb-2">
          <InventorySearchBar
            v-model="searchQuery"
            :errors="shortcutErrors"
            :warnings="shortcutWarnings"
            @submit-shortcuts="handleShortcutSubmit"
            @clear="handleSearchClear"
          />
        </div>

        <!-- Fila 3: Filtros compactos -->
        <div class="px-4 pb-3 pt-1 flex items-center justify-between gap-2 border-t border-[#f2eede]/80 dark:border-[#29303a]/70">
          <div class="flex items-center gap-2 flex-wrap">
            <BaseDropdown
              v-model="selectedCategory"
              :options="categoryOptions"
              prefix-label="Categoría"
            />

            <BaseDropdown
              v-model="sortBy"
              :options="sortOptions"
              prefix-label="Orden"
            />
          </div>

          <button
            v-if="isAdmin"
            type="button"
            @click="includeInactive = !includeInactive"
            :title="includeInactive ? 'Ocultar inactivos' : 'Ver productos inactivos'"
            aria-label="Ver inactivos"
            class="flex items-center justify-center size-9 rounded-xl border transition-all cursor-pointer active:scale-95 shrink-0"
            :class="includeInactive
              ? 'bg-[#0f766e] text-white border-[#0f766e] shadow-sm'
              : 'bg-white dark:bg-[#1e232a] text-[#6e7977] dark:text-[#94a3b8] border-[#e6e3d3] dark:border-[#333c48] hover:text-[#ba1a1a]'"
          >
            <EyeOff :size="16" />
          </button>
        </div>
      </div>
    </header>

    <main
      class="flex-1 min-h-0 px-4 pt-3 pb-16 flex flex-col gap-2.5 overflow-hidden"
    >
      <div class="flex justify-between items-center px-1 shrink-0">
        <span class="text-xs font-bold text-[#6e7977] dark:text-[#94a3b8] uppercase tracking-wider font-mono tabular-nums">
          Productos ({{ filteredProducts.length }})
        </span>

        <button
          v-if="activeFiltersCount > 0 || searchQuery"
          type="button"
          @click="resetFilters"
          class="text-xs font-semibold text-[#0f766e] dark:text-[#14b8a6] hover:underline cursor-pointer"
        >
          Limpiar filtros
        </button>
      </div>

      <BaseListSkeleton v-if="inventoryStore.isLoading" :count="6" type="card" class="px-1" />

      <BaseEmptyState
        v-else-if="filteredProducts.length === 0"
        :title="activeFiltersCount > 0 || searchQuery ? 'Sin resultados' : 'Sin productos aún'"
        :description="activeFiltersCount > 0 || searchQuery ? 'Ajusta la búsqueda o limpia los filtros.' : 'Agrega tu primer producto desde Acciones.'"
        :icon="Package"
        :action-label="activeFiltersCount > 0 || searchQuery ? 'Limpiar filtros' : 'Agregar producto'"
        @action="activeFiltersCount > 0 || searchQuery ? resetFilters() : openNewProduct()"
      />

      <RecycleScroller
        v-else
        ref="scrollerEl"
        data-testid="inventory-scroller"
        class="flex-1 min-h-0 no-scrollbar pb-2"
        :items="filteredProducts"
        :item-size="136"
        key-field="id"
        @scroll.passive="handleListScroll"
        v-slot="{ item: product }"
      >
        <article
          :data-testid="`inventory-card-${product.id}`"
          class="bg-white dark:bg-[#1e232a] rounded-xl px-4 py-3 shadow-sm border border-[#e6e3d3] dark:border-[#333c48] flex flex-col transition-all duration-150 mb-3 h-[124px] overflow-hidden"
          :class="{
            'active:scale-[0.99] cursor-pointer hover:border-[#0f766e]/40': canManageInventory,
            'cursor-default': !canManageInventory,
            'highlight-new': product.id === newlyCreatedId
          }"
          @click="canManageInventory ? openProductFicha(product.id, 'data') : null"
        >
          <div class="flex justify-between items-start gap-3 min-h-0">
            <div class="flex-1 min-w-0">
              <h3 class="text-[#1c1c13] dark:text-white text-sm font-bold leading-tight truncate">
                {{ product.name }}
              </h3>
              <div class="flex items-center gap-1.5 mt-1 text-xs text-[#6e7977] dark:text-[#94a3b8] flex-wrap">
                <span v-if="product.brand" class="font-medium truncate max-w-[100px]">
                  {{ product.brand }}
                </span>
                <span v-if="product.brand && product.plu" class="text-[#bdc9c6] dark:text-[#475569]">|</span>
                <span v-if="product.plu" class="font-mono tabular-nums tracking-tight">
                  {{ product.plu }}
                </span>
                <span v-if="(product.brand || product.plu) && product.category" class="text-[#bdc9c6] dark:text-[#475569]">|</span>
                <span
                  v-if="product.category"
                  class="uppercase font-semibold text-[11px] text-[#0f766e] dark:text-[#14b8a6]"
                >
                  {{ product.category }}
                </span>
              </div>
            </div>
            <div class="shrink-0">
              <span class="text-[#0f766e] dark:text-[#14b8a6] font-mono tabular-nums font-bold text-sm bg-[#e6f4f2] dark:bg-[#0f766e]/20 px-2.5 py-1 rounded-lg block border border-[#0f766e]/20 dark:border-[#14b8a6]/30">
                {{ formatWithSign(product.price) }}
              </span>
            </div>
          </div>

          <div class="flex items-center justify-between pt-2 mt-auto border-t border-[#f2eede] dark:border-[#29303a]">
            <div class="inline-flex items-center gap-1.5">
              <span
                class="px-2.5 py-1 rounded-md text-xs font-mono tabular-nums font-bold border"
                :class="getStockState(product) === 'empty'
                  ? 'bg-[#ffdad6]/60 dark:bg-red-950/50 text-[#ba1a1a] dark:text-red-300 border-[#ba1a1a]/20'
                  : getStockState(product) === 'low'
                    ? 'bg-[#ffedd5] dark:bg-amber-950/50 text-[#9d4300] dark:text-amber-300 border-[#f97316]/25'
                    : 'bg-[#e6f4f2] dark:bg-[#0f766e]/20 text-[#0f766e] dark:text-[#14b8a6] border-[#0f766e]/15'"
              >
                {{ formatStock(product.stock, product.measurementUnit) }} {{ (product.measurementUnit || 'un').toUpperCase() }}
              </span>
              <span
                class="text-[11px] font-medium"
                :class="getStockState(product) === 'empty'
                  ? 'text-[#ba1a1a] dark:text-red-400'
                  : getStockState(product) === 'low'
                    ? 'text-[#9d4300] dark:text-amber-400'
                    : 'text-[#6e7977] dark:text-[#94a3b8]'"
              >
                {{ getStockState(product) === 'empty' ? 'Agotado' : getStockState(product) === 'low' ? 'Stock bajo' : 'Disponible' }}
              </span>
            </div>

            <!-- 3 atajos directos al Modal Unificado (1 toque) -->
            <div v-if="canManageInventory" class="flex items-center gap-1">
              <button
                type="button"
                :data-testid="`card-btn-kardex-${product.id}`"
                title="Historial"
                aria-label="Ver historial"
                @click.stop="openProductFicha(product.id, 'kardex')"
                class="size-8 flex items-center justify-center rounded-lg text-[#6e7977] dark:text-[#94a3b8] hover:text-[#0f766e] dark:hover:text-[#14b8a6] hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors cursor-pointer"
              >
                <History :size="16" :stroke-width="1.75" />
              </button>
              <button
                type="button"
                :data-testid="`card-btn-batches-${product.id}`"
                title="Lotes"
                aria-label="Ver lotes"
                @click.stop="openProductFicha(product.id, 'batches')"
                class="size-8 flex items-center justify-center rounded-lg text-[#6e7977] dark:text-[#94a3b8] hover:text-[#0f766e] dark:hover:text-[#14b8a6] hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors cursor-pointer"
              >
                <Layers :size="16" :stroke-width="1.75" />
              </button>
              <button
                type="button"
                :data-testid="`card-btn-delete-${product.id}`"
                title="Eliminar"
                aria-label="Eliminar producto"
                @click.stop="openDeleteFromCard(product.id)"
                class="size-8 flex items-center justify-center rounded-lg text-[#6e7977] dark:text-[#94a3b8] hover:text-[#ba1a1a] dark:hover:text-red-400 hover:bg-[#ffdad6]/50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
              >
                <Trash2 :size="16" :stroke-width="1.75" />
              </button>
            </div>
          </div>
        </article>
      </RecycleScroller>
    </main>

    <BottomNav />

    <!-- Ficha Unificada de Producto (3 pestañas en edición: Datos | Lotes | Historial) -->
    <ProductFormModal
      v-model="showProductModal"
      :product-id="editingProductId"
      :initial-tab="initialFichaTab"
      @saved="handleProductSaved"
    />

    <!-- Diálogo Centrado de Eliminación (Directo sobre la lista, sin abrir Datos detrás) -->
    <BaseModal
      v-model="showDeleteConfirm"
      variant="dialog"
      :show-drag-handle="false"
      data-testid="delete-product-dialog"
    >
      <div class="p-6 text-center space-y-4">
        <div class="flex size-12 items-center justify-center rounded-2xl bg-[#ffdad6] dark:bg-red-950/50 text-[#ba1a1a] dark:text-red-400 mx-auto">
          <Trash2 :size="22" :stroke-width="1.75" />
        </div>
        <div class="space-y-1.5">
          <h3 class="text-base font-bold text-[#1c1c13] dark:text-[#e2e8f0]">
            ¿Eliminar producto?
          </h3>
          <p class="text-xs text-[#6e7977] dark:text-[#94a3b8] leading-relaxed">
            Esta acción no se puede deshacer. Se archivará
            <span class="font-bold text-[#1c1c13] dark:text-white">{{ deletingProduct?.name }}</span>
            (requiere stock en 0).
          </p>
        </div>
        <div
          v-if="deleteProductError"
          class="rounded-xl p-2.5 bg-[#ffdad6]/60 dark:bg-red-950/40 border border-[#ba1a1a]/30 text-xs text-[#ba1a1a] dark:text-red-300 text-left"
        >
          {{ deleteProductError }}
        </div>
        <div class="flex items-center gap-2.5 pt-1">
          <BaseButton
            type="button"
            variant="secondary"
            class="flex-1 !rounded-xl !bg-white dark:!bg-[#29303a] !text-[#1c1c13] dark:!text-[#e2e8f0] border border-[#e6e3d3] dark:border-[#333c48]"
            :disabled="isDeletingProduct"
            @click="showDeleteConfirm = false"
          >
            Cancelar
          </BaseButton>
          <BaseButton
            type="button"
            variant="danger"
            class="flex-1 !rounded-xl !bg-[#ba1a1a] hover:!bg-[#93000a]"
            :disabled="isDeletingProduct"
            :loading="isDeletingProduct"
            data-testid="confirm-delete-product-btn"
            @click="confirmDeleteFromCard"
          >
            Eliminar
          </BaseButton>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
