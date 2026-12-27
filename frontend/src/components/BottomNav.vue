<script setup lang="ts">
import { useRouter, useRoute } from 'vue-router';
import { 
  Home,
  Calculator, 
  Package, 
  BarChart3 
} from 'lucide-vue-next';
import { useAuthStore } from '../stores/auth';
import { computed } from 'vue';

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();

const isActive = (name: string) => route.name === name;

const isAdmin = computed(() => authStore.isAdmin);
const showInventory = computed(() => authStore.canManageInventory);

const gridColsClass = computed(() => {
  const count =
    2 + // Inicio (/) + Vender (/pos)
    (showInventory.value ? 1 : 0) +
    (isAdmin.value ? 1 : 0); // Reportes (100% Admin-only)
  const map: Record<number, string> = {
    2: 'grid-cols-2',
    3: 'grid-cols-3',
    4: 'grid-cols-4',
  };
  return map[count] || 'grid-cols-2';
});
</script>

<template>
  <nav
    class="fixed bottom-0 left-0 w-full bg-white dark:bg-[#1e232a] shadow-[0_-4px_16px_rgba(28,28,19,0.06)] dark:shadow-none dark:border-t dark:border-[#29303a] z-40 pb-safe"
  >
    <div
      class="grid h-16 max-w-lg mx-auto"
      :class="gridColsClass"
    >
      <!-- Item: Inicio -->
      <button
        type="button"
        data-testid="bottom-nav-home"
        @click="router.push('/')"
        class="flex flex-col items-center justify-center gap-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
        :class="isActive('dashboard') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#525e5c] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <Home :size="22" :stroke-width="isActive('dashboard') ? 2.2 : 1.6" />
        <span class="text-[10px] tracking-wide" :class="isActive('dashboard') ? 'font-bold' : 'font-medium'">Inicio</span>
      </button>

      <!-- Item: Vender -->
      <button
        @click="router.push('/pos')"
        class="flex flex-col items-center justify-center gap-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
        :class="isActive('pos') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#525e5c] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <Calculator :size="22" :stroke-width="isActive('pos') ? 2.2 : 1.6" />
        <span class="text-[10px] tracking-wide" :class="isActive('pos') ? 'font-bold' : 'font-medium'">Vender</span>
      </button>

      <!-- Item: Productos (Inventario completo) -->
      <button
        v-if="showInventory"
        @click="router.push('/inventory')"
        class="flex flex-col items-center justify-center gap-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
        :class="isActive('inventory') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#525e5c] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <Package :size="22" :stroke-width="isActive('inventory') ? 2.2 : 1.6" />
        <span class="text-[10px] tracking-wide" :class="isActive('inventory') ? 'font-bold' : 'font-medium'">Productos</span>
      </button>

      <!-- Item: Reportes (100% Admin-only) -->
      <button
        v-if="isAdmin"
        @click="router.push('/reports')"
        class="flex flex-col items-center justify-center gap-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
        :class="isActive('reports') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#525e5c] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <BarChart3 :size="22" :stroke-width="isActive('reports') ? 2.2 : 1.6" />
        <span class="text-[10px] tracking-wide" :class="isActive('reports') ? 'font-bold' : 'font-medium'">Reportes</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.pb-safe {
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
</style>
