<template>
  <div v-if="isOpen" class="modal-overlay" @click.self="handleCancel">
    <div class="modal-card">
      <!-- Header -->
      <div class="modal-header">
        <h2 class="flex items-center gap-2">
          <AlertTriangle :size="20" class="shrink-0" />
          <span>Stock Insuficiente</span>
        </h2>
        <button class="close-btn" @click="handleCancel" aria-label="Cerrar">
          <X :size="20" />
        </button>
      </div>

      <!-- Body -->
      <div class="modal-body">
        <div class="warning-banner">
          <p>Faltan <strong>{{ totalDeficit }}</strong> unidades en sistema.</p>
        </div>

        <div class="affected-items">
          <ul>
            <li v-for="item in items" :key="item.productId">
              <strong>{{ item.name }}</strong>
              — Pedidos: {{ item.requested }} {{ item.unit }}
              | Stock: {{ item.available }} {{ item.unit }}
              | Faltan: <strong>{{ item.deficit }}</strong>
            </li>
          </ul>
        </div>

        <div class="justification-section">
          <label for="justification">Motivo (mín. 10 caracteres)</label>
          <textarea
            id="justification"
            v-model="justification"
            placeholder="Ej: Mercancía recién llegada sin ingresar..."
            rows="2"
            :class="{ 'invalid': showError }"
          ></textarea>
          <p v-if="showError" class="error-text">Escribe al menos 10 caracteres.</p>
        </div>
      </div>

      <!-- Footer -->
      <div class="modal-footer">
        <button class="btn-cancel" @click="handleCancel">Cancelar</button>
        <button 
          class="btn-force" 
          @click="handleConfirm"
          :disabled="isProcessing || justification.length < 10"
        >
          {{ isProcessing ? 'Procesando...' : 'Forzar Venta' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { AlertTriangle, X } from 'lucide-vue-next'
import type { ForceSaleItemInfo } from '../composables/useSaleProcessor'

interface Props {
  isOpen: boolean
  items: ForceSaleItemInfo[]
}

const props = defineProps<Props>()
const emit = defineEmits<{
  confirm: [justification: string]
  cancel: []
}>()

const justification = ref('')
const isProcessing = ref(false)
const showError = ref(false)

const totalDeficit = computed(() => {
  return props.items.reduce((sum, item) => sum + item.deficit, 0)
})

const handleConfirm = () => {
  if (justification.value.length < 10) {
    showError.value = true
    return
  }
  showError.value = false
  isProcessing.value = true
  emit('confirm', justification.value)
}

const handleCancel = () => {
  justification.value = ''
  showError.value = false
  isProcessing.value = false
  emit('cancel')
}
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  z-index: 1000;
}

.modal-card {
  background: #ffffff;
  border: 1px solid #e6e3d3;
  border-radius: 24px;
  max-width: 380px;
  width: 100%;
  margin: 0 auto;
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.25);
  animation: slideIn 0.2s ease-out;
  overflow: hidden;
}

@keyframes slideIn {
  from {
    opacity: 0;
    transform: translateY(-20px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 1.5rem;
  border-bottom: 1px solid #e5e7eb;
}

.modal-header h2 {
  margin: 0;
  font-size: 1.25rem;
  color: #dc2626;
}

.close-btn {
  background: none;
  border: none;
  font-size: 2rem;
  color: #6b7280;
  cursor: pointer;
  line-height: 1;
  padding: 0;
  width: 32px;
  height: 32px;
}

.close-btn:hover {
  color: #111827;
}

.modal-body {
  padding: 1.5rem;
  max-height: 60vh;
  overflow-y: auto;
}

.warning-banner {
  background: #fef3c7;
  border: 1px solid #fcd34d;
  padding: 0.75rem 1rem;
  margin-bottom: 1rem;
  border-radius: 8px;
}

.warning-banner p {
  margin: 0.25rem 0;
  color: #92400e;
}

.affected-items {
  margin-bottom: 1.5rem;
}

.affected-items h3 {
  font-size: 0.95rem;
  margin-bottom: 0.5rem;
  color: #374151;
}

.affected-items ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.affected-items li {
  padding: 0.5rem;
  background: #f9fafb;
  border-radius: 4px;
  margin-bottom: 0.5rem;
  color: #6b7280;
}

.justification-section {
  margin-bottom: 1rem;
}

.justification-section label {
  display: block;
  font-weight: 500;
  margin-bottom: 0.5rem;
  color: #374151;
}

.justification-section textarea {
  width: 100%;
  padding: 0.75rem;
  border: 1px solid #d1d5db;
  border-radius: 6px;
  font-family: inherit;
  font-size: 0.95rem;
  resize: vertical;
  transition: border-color 0.2s;
}

.justification-section textarea:focus {
  outline: none;
  border-color: #0f766e;
}

.justification-section textarea.invalid {
  border-color: #ba1a1a;
}

.error-text {
  color: #ba1a1a;
  font-size: 0.85rem;
  margin-top: 0.25rem;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.625rem;
  padding: 1rem 1.25rem;
  border-top: 1px solid #e6e3d3;
}

.btn-cancel,
.btn-force {
  padding: 0.625rem 1.125rem;
  border-radius: 12px;
  font-weight: 600;
  font-size: 0.875rem;
  cursor: pointer;
  transition: all 0.2s;
  border: none;
}

.btn-cancel {
  background: #f2eede;
  color: #1c1c13;
  border: 1px solid #e6e3d3;
}

.btn-cancel:hover {
  background: #e6e3d3;
}

.btn-force {
  background: #ba1a1a;
  color: white;
}

.btn-force:hover:not(:disabled) {
  background: #93000a;
}

.btn-force:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

:global(.dark) .modal-card {
  background: #1e232a;
  border-color: #333c48;
  color: #e2e8f0;
}

:global(.dark) .modal-header,
:global(.dark) .modal-footer {
  border-color: #333c48;
}

:global(.dark) .affected-items li,
:global(.dark) .justification-section textarea {
  background: #12161a;
  border-color: #333c48;
  color: #e2e8f0;
}

:global(.dark) .justification-section label {
  color: #e2e8f0;
}

:global(.dark) .btn-cancel {
  background: #29303a;
  border-color: #333c48;
  color: #e2e8f0;
}
</style>
