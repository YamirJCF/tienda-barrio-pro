<script setup lang="ts">
/**
 * BaseModal - Reusable modal wrapper component.
 * Encapsulates: Teleport, Transition, overlay, drag handle, and animations.
 */
import { X } from 'lucide-vue-next';

defineOptions({
  inheritAttrs: false
});

interface Props {
  modelValue: boolean;
  title?: string;
  maxHeight?: string;
  showDragHandle?: boolean;
  showCloseButton?: boolean;
  contentClass?: string;
  variant?: 'sheet' | 'dialog';
  dialogSize?: 'sm' | 'md';
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'sheet',
  dialogSize: 'sm',
});
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const close = () => {
  emit('update:modelValue', false);
};
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-bind="$attrs"
        v-if="modelValue"
        class="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]"
        :class="variant === 'dialog' ? 'flex items-center justify-center p-4' : 'flex flex-col justify-end'"
        @click.self="close"
      >
        <!-- Modal Container -->
        <div
          class="relative w-full mx-auto shadow-2xl flex flex-col overflow-hidden"
          :class="variant === 'dialog'
            ? `${dialogSize === 'md' ? 'max-w-md' : 'max-w-[340px]'} bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-3xl animate-fade-in`
            : 'max-w-md bg-[#fdf9e9] dark:bg-[#12161a] border-t border-x border-[#e6e3d3] dark:border-[#333c48] rounded-t-3xl animate-slide-up'"
          :style="variant === 'dialog' ? { maxHeight: maxHeight || '90dvh' } : { maxHeight: maxHeight || '85vh' }"
        >
          <!-- Drag Handle -->
          <div
            v-if="variant !== 'dialog' && showDragHandle !== false"
            class="flex justify-center pt-3 pb-2 cursor-pointer shrink-0"
            @click="close"
          >
            <div class="h-1 w-10 rounded-full bg-[#dedacb] dark:bg-[#333c48]"></div>
          </div>

          <!-- Header (optional) -->
          <header
            v-if="title || showCloseButton || $slots.header"
            class="flex items-center justify-between px-4 pb-3 shrink-0"
            :class="variant === 'dialog' || showDragHandle === false ? 'pt-4' : ''"
          >
            <slot name="header">
              <h2 v-if="title" class="text-lg font-bold text-[#1c1c13] dark:text-[#e2e8f0]">
                {{ title }}
              </h2>
            </slot>
            <button
              v-if="showCloseButton"
              class="p-2 -mr-2 rounded-full text-[#6e7977] dark:text-[#94a3b8] hover:bg-[#f2eede] dark:hover:bg-[#29303a] transition-colors"
              @click="close"
            >
              <X :size="24" />
            </button>
          </header>

          <!-- Content Slot -->
          <div class="flex-1" :class="contentClass ?? 'overflow-y-auto'">
            <slot></slot>
          </div>

          <!-- Footer Slot -->
          <div v-if="$slots.footer" class="shrink-0">
            <slot name="footer"></slot>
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

.modal-enter-active .animate-slide-up {
  animation: slideUp 0.3s ease-out;
}

.modal-leave-active .animate-slide-up {
  animation: slideDown 0.3s ease-in;
}

@keyframes slideUp {
  from {
    transform: translateY(100%);
  }
  to {
    transform: translateY(0);
  }
}

@keyframes slideDown {
  from {
    transform: translateY(0);
  }
  to {
    transform: translateY(100%);
  }
}
</style>
