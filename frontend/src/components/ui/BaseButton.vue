<script setup lang="ts">
import { computed } from 'vue';
import { Loader2 } from 'lucide-vue-next';

interface Props {
    variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline' | 'success' | 'dark';
    size?: 'sm' | 'md' | 'lg' | 'icon';
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    loading?: boolean;
    icon?: any; // Changed from string to any to support Component
}

const props = withDefaults(defineProps<Props>(), {
    variant: 'primary',
    size: 'md',
    type: 'button',
    disabled: false,
    loading: false,
});

const emit = defineEmits<{
    (e: 'click', event: MouseEvent): void;
}>();

const baseClasses = 'inline-flex items-center justify-center font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg active:scale-95 transition-transform';

const variantClasses = computed(() => {
    const variants = {
        primary: 'bg-primary text-white hover:bg-primary-dark focus:ring-primary-light border-transparent dark:bg-[#14b8a6] dark:text-[#0f172a] dark:hover:bg-[#0f766e] dark:hover:text-white',
        secondary: 'bg-[#f2eede] text-[#1c1c13] hover:bg-[#e6e3d3] focus:ring-primary-light border-transparent dark:bg-[#29303a] dark:text-[#e2e8f0] dark:hover:bg-[#333c48]',
        danger: 'bg-[#ba1a1a] text-white hover:bg-[#991b1b] focus:ring-red-500 border-transparent',
        success: 'bg-emerald-600 text-white hover:bg-emerald-700 focus:ring-emerald-500 border-transparent',
        dark: 'bg-[#1c1c13] text-white hover:bg-black focus:ring-[#6e7977] border-transparent shadow-lg dark:bg-[#29303a] dark:hover:bg-[#333c48]',
        ghost: 'bg-transparent text-[#1c1c13] hover:bg-[#f2eede] focus:ring-primary-light dark:text-[#e2e8f0] dark:hover:bg-[#29303a]',
        outline: 'bg-transparent border border-[#e6e3d3] text-[#1c1c13] hover:bg-[#f2eede]/70 focus:ring-primary-light dark:border-[#333c48] dark:text-[#e2e8f0] dark:hover:bg-[#29303a]',
    };
    return variants[props.variant];
});

const sizeClasses = computed(() => {
    const sizes = {
        sm: 'text-xs px-2.5 py-1.5 gap-1.5',
        md: 'text-sm px-4 py-2 gap-2',
        lg: 'text-base px-6 py-3 gap-2.5',
        icon: 'p-2',
    };
    return sizes[props.size];
});

const handleClick = (event: MouseEvent) => {
    if (!props.disabled && !props.loading) {
        emit('click', event);
    }
};
</script>

<template>
    <button :type="type" :class="[baseClasses, variantClasses, sizeClasses]" :disabled="disabled || loading"
        @click="handleClick">
        <Loader2 v-if="loading" class="animate-spin text-lg" :size="size === 'lg' ? 24 : 20" />
        <component :is="icon" v-if="icon && !loading" class="text-lg" :size="size === 'lg' ? 24 : 20" />
        <slot />
    </button>
</template>
