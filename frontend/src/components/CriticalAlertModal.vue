<script setup lang="ts">
/**
 * SPEC-008: Modal de Alerta Crítica Bloqueante
 * Modal que bloquea la UI hasta que el usuario tome acción
 * Casos de uso: PIN fallidos múltiples, stock crítico, errores de sincronización
 */
import { computed } from 'vue';
import { AlertCircle, AlertTriangle, Shield, Info } from 'lucide-vue-next';

interface Props {
  isVisible: boolean;
  type?: 'error' | 'warning' | 'security' | 'info';
  title: string;
  message: string;
  primaryAction?: string;
  secondaryAction?: string;
  showDismiss?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  type: 'warning',
  primaryAction: 'Entendido',
  secondaryAction: undefined,
  showDismiss: true,
});

const emit = defineEmits<{
  (e: 'primary'): void;
  (e: 'secondary'): void;
  (e: 'dismiss'): void;
}>();

const iconConfig = computed(() => {
  const configs = {
    error: {
      component: AlertCircle,
      bgColor: 'bg-red-100 dark:bg-red-900/30',
      textColor: 'text-red-500',
      borderColor: 'border-red-500',
    },
    warning: {
      component: AlertTriangle,
      bgColor: 'bg-amber-100 dark:bg-amber-900/30',
      textColor: 'text-amber-500',
      borderColor: 'border-amber-500',
    },
    security: {
      component: Shield,
      bgColor: 'bg-red-100 dark:bg-red-900/30',
      textColor: 'text-red-600',
      borderColor: 'border-red-600',
    },
    info: {
      component: Info,
      bgColor: 'bg-[#e6f4f2] dark:bg-[#0f766e]/25',
      textColor: 'text-[#0f766e] dark:text-[#14b8a6]',
      borderColor: 'border-[#0f766e]',
    },
  };
  return configs[props.type];
});

const primaryButtonClass = computed(() => {
  if (props.type === 'error' || props.type === 'security') {
    return 'bg-[#ba1a1a] hover:bg-[#93000a] text-white';
  }
  if (props.type === 'warning') {
    return 'bg-amber-500 hover:bg-amber-600 text-white';
  }
  return 'bg-primary hover:bg-primary-dark text-white';
});
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="isVisible" class="fixed inset-0 z-[300] flex items-center justify-center p-4">
        <!-- Overlay - NO permite cerrar al hacer click -->
        <div class="absolute inset-0 bg-black/65 backdrop-blur-[2px]"></div>

        <!-- Modal Content -->
        <div
          class="relative w-full max-w-[340px] mx-auto bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-3xl shadow-2xl overflow-hidden animate-scale-in"
        >
          <!-- Content -->
          <div class="p-6 flex flex-col items-center text-center gap-4">
            <!-- Icon -->
            <div
              class="flex h-14 w-14 items-center justify-center rounded-2xl"
              :class="iconConfig.bgColor"
            >
              <component
                :is="iconConfig.component"
                class="w-8 h-8"
                :class="iconConfig.textColor"
                :stroke-width="1.75"
              />
            </div>

            <!-- Title -->
            <h2 class="text-lg font-bold text-[#1c1c13] dark:text-[#e2e8f0]">
              {{ title }}
            </h2>

            <!-- Message -->
            <p class="text-sm text-[#6e7977] dark:text-[#94a3b8] leading-relaxed">
              {{ message }}
            </p>

            <!-- Actions -->
            <div class="flex flex-col gap-2.5 w-full mt-1">
              <button
                @click="emit('primary')"
                class="w-full h-11 rounded-xl font-semibold transition-colors shadow-sm"
                :class="primaryButtonClass"
              >
                {{ primaryAction }}
              </button>

              <button
                v-if="secondaryAction"
                @click="emit('secondary')"
                class="w-full h-11 rounded-xl border border-[#e6e3d3] dark:border-[#333c48] text-[#1c1c13] dark:text-[#e2e8f0] font-semibold hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors"
              >
                {{ secondaryAction }}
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

.animate-scale-in {
  animation: scaleIn 0.3s ease-out;
}

@keyframes scaleIn {
  from {
    opacity: 0;
    transform: scale(0.9);
  }

  to {
    opacity: 1;
    transform: scale(1);
  }
}
</style>
