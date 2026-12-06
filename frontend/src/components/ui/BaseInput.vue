<script setup lang="ts">
import { computed, ref, nextTick, useSlots } from 'vue';

defineOptions({
  inheritAttrs: false // Evita que atributos como maxlength se apliquen al div contenedor
});

interface Props {
    modelValue: string | number;
    label?: string;
    type?: string;
    placeholder?: string;
    error?: string;
    disabled?: boolean;
    required?: boolean;
    icon?: any; // Changed from string to any
    id?: string;
    list?: string;
    autocomplete?: string;
}

const props = withDefaults(defineProps<Props>(), {
    type: 'text',
    modelValue: '',
    disabled: false,
    required: false,
    id: () => `input-${Math.random().toString(36).substr(2, 9)}`,
    autocomplete: 'off', // Default to off to prevent browser dirty suggestions
});

const emit = defineEmits<{
    (e: 'update:modelValue', value: string | number): void;
    (e: 'blur', event: FocusEvent): void;
    (e: 'focus', event: FocusEvent): void;
}>();

const slots = useSlots();

const inputClasses = computed(() => {
    const base = 'block w-full border rounded-xl shadow-sm sm:text-sm transition-colors focus:outline-none bg-white text-[#1c1c13] placeholder-[#6e7977] disabled:bg-[#f2eede] disabled:text-[#6e7977] dark:disabled:bg-[#29303a] dark:disabled:text-[#94a3b8] dark:bg-[#1e232a] dark:text-[#e2e8f0] dark:placeholder-[#94a3b8]';
    const state = props.error
        ? 'border-[#ba1a1a]/60 text-[#ba1a1a] placeholder-[#ba1a1a]/50 focus:border-[#ba1a1a] focus:ring-[#ba1a1a] dark:border-red-500 dark:text-red-300'
        : 'border-[#e6e3d3] focus:border-[#0f766e] focus:ring-[#0f766e] dark:border-[#333c48] dark:focus:border-[#14b8a6] dark:focus:ring-[#14b8a6]';

    return [base, state, (props.icon || slots.prefix) ? 'pl-10' : 'pl-3'].join(' ');
});

const inputRef = ref<HTMLInputElement | null>(null);

const handleInput = (event: Event) => {
    const target = event.target as HTMLInputElement;
    emit('update:modelValue', target.value);

    // FIX: Forzar actualización del DOM si el padre sanitiza el valor (y por tanto el prop no cambia)
    nextTick(() => {
        if (inputRef.value && inputRef.value.value !== String(props.modelValue)) {
            inputRef.value.value = String(props.modelValue);
        }
    });
};

defineExpose({
    focus: () => inputRef.value?.focus(),
});
</script>

<template>
    <div class="space-y-1">
        <label v-if="label" :for="id" class="block text-sm font-medium text-[#1c1c13] dark:text-[#e2e8f0]">
            {{ label }} <span v-if="required" class="text-[#ba1a1a] dark:text-red-400">*</span>
        </label>

        <div class="relative rounded-md shadow-sm">
            <div v-if="icon || $slots.prefix" class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                <slot name="prefix">
                    <component :is="icon" v-if="icon" class="text-[#6e7977] dark:text-[#94a3b8]" :size="20" />
                </slot>
            </div>

            <input 
                ref="inputRef" 
                v-bind="$attrs"
                :id="id" 
                :type="type" 
                :value="modelValue" 
                :disabled="disabled" 
                :placeholder="placeholder" 
                :list="list"
                :autocomplete="autocomplete"
                :aria-invalid="!!error" 
                :aria-describedby="error ? `${id}-error` : undefined" 
                :class="inputClasses"
                class="py-2.5 pr-3" 
                @input="handleInput" 
                @blur="emit('blur', $event)" 
                @focus="emit('focus', $event)" 
            />
        </div>

        <p v-if="error" :id="`${id}-error`" class="mt-1 text-sm text-red-600 dark:text-red-400">
            {{ error }}
        </p>
    </div>
</template>
