<script setup lang="ts">
import { useRouter, useRoute } from 'vue-router';
import { 
  Home,
  Calculator, 
  Package, 
  Users, 
  LayoutDashboard, 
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
const showClients = computed(() => authStore.canFiar);

const gridColsClass = computed(() => {
  const count =
    2 + // Inicio (/) + Vender (/pos)
    (showInventory.value ? 1 : 0) +
    (isAdmin.value ? 1 : 0) + // Reportes (100% Admin-only)
    (showClients.value ? 1 : 0) +
    (isAdmin.value ? 1 : 0); // Admin
  const map: Record<number, string> = {
    1: 'grid-cols-1',
    2: 'grid-cols-2',
    3: 'grid-cols-3',
    4: 'grid-cols-4',
    5: 'grid-cols-5',
    6: 'grid-cols-6',
  };
  return map[count] || 'grid-cols-3';
});
</script>

<template>
  <nav
    class="fixed bottom-0 left-0 w-full bg-white dark:bg-[#1e232a] border-t border-[#e6e3d3] dark:border-[#29303a] z-40 pb-safe"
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
        class="flex flex-col items-center justify-center gap-1 transition-colors"
        :class="isActive('dashboard') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <Home :size="24" :stroke-width="isActive('dashboard') ? 2 : 1.5" />
        <span class="text-[10px] font-medium tracking-wide">Inicio</span>
      </button>

      <!-- Item: Vender -->
      <button
        @click="router.push('/pos')"
        class="flex flex-col items-center justify-center gap-1 transition-colors"
        :class="isActive('pos') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <Calculator :size="24" :stroke-width="isActive('pos') ? 2 : 1.5" />
        <span class="text-[10px] font-medium tracking-wide">Vender</span>
      </button>

      <!-- Item: Productos (Inventario completo) -->
      <button
        v-if="showInventory"
        @click="router.push('/inventory')"
        class="flex flex-col items-center justify-center gap-1 transition-colors"
        :class="isActive('inventory') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <Package :size="24" :stroke-width="isActive('inventory') ? 2 : 1.5" />
        <span class="text-[10px] font-medium tracking-wide">Productos</span>
      </button>

      <!-- Item: Reportes (100% Admin-only) -->
      <button
        v-if="isAdmin"
        @click="router.push('/reports')"
        class="flex flex-col items-center justify-center gap-1 transition-colors"
        :class="isActive('reports') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <BarChart3 :size="24" :stroke-width="isActive('reports') ? 2 : 1.5" />
        <span class="text-[10px] font-medium tracking-wide">Reportes</span>
      </button>

      <!-- Item: Clientes -->
      <button
        v-if="showClients"
        @click="router.push('/clients')"
        class="flex flex-col items-center justify-center gap-1 transition-colors"
        :class="isActive('clients') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <Users :size="24" :stroke-width="isActive('clients') ? 2 : 1.5" />
        <span class="text-[10px] font-medium tracking-wide">Clientes</span>
      </button>

      <!-- Item: Admin -->
      <button
        v-if="isAdmin"
        @click="router.push('/admin')"
        class="flex flex-col items-center justify-center gap-1 transition-colors"
        :class="isActive('admin') ? 'text-[#0f766e] dark:text-[#14b8a6]' : 'text-[#6e7977] dark:text-[#94a3b8] hover:text-[#1c1c13] dark:hover:text-[#e2e8f0]'"
      >
        <LayoutDashboard :size="24" :stroke-width="isActive('admin') ? 2 : 1.5" />
        <span class="text-[10px] font-medium tracking-wide">Admin</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.pb-safe {
  padding-bottom: env(safe-area-inset-bottom, 20px);
}
</style>
