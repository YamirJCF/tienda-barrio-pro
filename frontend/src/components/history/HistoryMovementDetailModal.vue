<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import type { HistoryItem, HistoryType } from '../../composables/useHistory';
import { useCurrencyFormat } from '../../composables/useCurrencyFormat';
import BaseModal from '../ui/BaseModal.vue';

const props = defineProps<{
  modelValue: boolean;
  item: HistoryItem | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const router = useRouter();
const { formatWithSign, formatQuantity } = useCurrencyFormat();

const meta = computed<Record<string, unknown>>(() => (props.item?.metadata ?? {}) as Record<string, unknown>);

const domainBadgeLabel = computed(() => {
  const map: Record<HistoryType, string> = {
    sales: 'Ventas',
    cash: 'Caja',
    inventory: 'Compras',
    expenses: 'Gastos',
    credits: 'Fiado',
    prices: 'Precios',
    audit: 'Seguridad',
  };
  return props.item ? map[props.item.type] : '';
});

const sheetTitle = computed(() => {
  if (!props.item) return 'Detalle';
  if (props.item.type === 'inventory') return 'Entrada de mercancía';
  if (props.item.type === 'expenses') return 'Gasto registrado';
  if (props.item.type === 'credits') {
    const tx = String(meta.value.transaction_type || '');
    if (tx === 'abono') return 'Abono a fiado';
    if (tx === 'anulacion_fiado') return 'Anulación de fiado';
    return 'Venta fiado';
  }
  if (props.item.type === 'prices') return 'Cambio de precio';
  if (props.item.type === 'audit') return 'Evento de seguridad';
  return props.item.title;
});

const formattedDateTime = computed(() => {
  if (!props.item?.date) return '';
  const d = new Date(props.item.date);
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(d);
});

const paymentLabel = (raw: unknown): string => {
  const val = String(raw || '').toLowerCase();
  if (val === 'efectivo' || val === 'cash') return 'Efectivo';
  if (val === 'nequi') return 'Nequi';
  if (val === 'llave_bre') return 'Llave Bre-B';
  if (val === 'fiado' || val === 'credit' || val === 'credito') return 'Crédito';
  if (val === 'contado') return 'Contado';
  return raw ? String(raw) : '—';
};

interface DetailRow {
  label: string;
  value: string;
  mono?: boolean;
  accent?: 'primary' | 'danger' | 'default';
}

const detailRows = computed<DetailRow[]>(() => {
  if (!props.item) return [];
  const m = meta.value;

  if (props.item.type === 'inventory') {
    const unit = String(m.measurement_unit || 'und');
    const qty = Number(m.quantity ?? 0);
    return [
      { label: 'Producto', value: String(m.product_name || props.item.title) },
      { label: 'Cantidad', value: `+${formatQuantity(qty, unit)}`, mono: true, accent: 'primary' },
      ...(m.supplier_name ? [{ label: 'Proveedor', value: String(m.supplier_name) }] : []),
      ...(m.invoice_reference ? [{ label: 'Factura', value: String(m.invoice_reference), mono: true }] : []),
      { label: 'Pago', value: paymentLabel(m.payment_type) },
    ];
  }

  if (props.item.type === 'expenses') {
    return [
      { label: 'Concepto', value: props.item.title },
      { label: 'Monto', value: formatWithSign(Number(props.item.amount ?? m.amount ?? 0)), mono: true, accent: 'danger' },
      ...(m.category ? [{ label: 'Categoría', value: String(m.category) }] : []),
      { label: 'Medio de pago', value: paymentLabel(m.payment_method) },
      ...(m.voucher_ref ? [{ label: 'Referencia', value: String(m.voucher_ref), mono: true }] : []),
    ];
  }

  if (props.item.type === 'credits') {
    return [
      { label: 'Cliente', value: String(m.client_name || props.item.title) },
      {
        label: 'Monto',
        value: formatWithSign(Number(m.amount ?? props.item.amount ?? 0)),
        mono: true,
        accent: String(m.transaction_type) === 'abono' ? 'primary' : 'default',
      },
      ...(m.previous_balance !== undefined
        ? [{ label: 'Saldo anterior', value: formatWithSign(Number(m.previous_balance)), mono: true }]
        : []),
      ...(m.new_balance !== undefined
        ? [{ label: 'Saldo nuevo', value: formatWithSign(Number(m.new_balance)), mono: true }]
        : []),
      { label: 'Medio', value: paymentLabel(m.payment_method) },
    ];
  }

  if (props.item.type === 'prices') {
    return [
      { label: 'Producto', value: String(m.product_name || props.item.title) },
      ...(m.old_price !== undefined
        ? [{ label: 'Precio anterior', value: formatWithSign(Number(m.old_price)), mono: true }]
        : []),
      ...(m.new_price !== undefined
        ? [{ label: 'Precio nuevo', value: formatWithSign(Number(m.new_price)), mono: true, accent: 'primary' as const }]
        : []),
    ];
  }

  // audit / Seguridad
  return [
    { label: 'Evento', value: props.item.title },
    ...(m.domain ? [{ label: 'Dominio', value: String(m.domain) }] : []),
    ...(m.severity ? [{ label: 'Severidad', value: String(m.severity) }] : []),
    ...(m.resource_id ? [{ label: 'Referencia', value: String(m.resource_id).slice(0, 12), mono: true }] : []),
  ];
});

const noteText = computed(() => {
  const m = meta.value;
  const raw = m.notes || m.reason || m.description || m.review_notes;
  return raw ? String(raw).trim() : '';
});

const contextAction = computed(
  (): { label: string; to: { path: string; query?: Record<string, string> } } | null => {
  if (!props.item) return null;
  const m = meta.value;

  const productId = m.product_id ? String(m.product_id) : null;
  if (productId) {
    return { label: 'Ver producto', to: { path: '/inventory', query: { productId } } };
  }

  const clientId = m.client_id ? String(m.client_id) : null;
  if (clientId) {
    return { label: 'Ver cliente', to: { path: `/clients/${clientId}` } };
  }

  const supplierId = m.supplier_id ? String(m.supplier_id) : null;
  if (supplierId) {
    return { label: 'Ver proveedor', to: { path: '/suppliers', query: { supplier: supplierId } } };
  }

  if (props.item.type === 'audit' && m.resource_id) {
    const domain = String(m.domain || '').toLowerCase();
    if (domain === 'inventory') {
      return { label: 'Ver producto', to: { path: '/inventory', query: { productId: String(m.resource_id) } } };
    }
    if (domain === 'clients') {
      return { label: 'Ver cliente', to: { path: `/clients/${String(m.resource_id)}` } };
    }
  }

  return null;
});

const close = () => emit('update:modelValue', false);

const executeContextAction = () => {
  if (!contextAction.value) {
    close();
    return;
  }
  const target = contextAction.value.to;
  close();
  router.push(target);
};
</script>

<template>
  <BaseModal
    :modelValue="modelValue"
    @update:modelValue="emit('update:modelValue', $event)"
    variant="sheet"
    showCloseButton
    data-testid="history-movement-detail-modal"
  >
    <template #header>
      <div class="flex items-center gap-2.5 flex-wrap">
        <h2 class="text-lg font-bold text-[#1c1c13] dark:text-slate-100">
          {{ sheetTitle }}
        </h2>
        <span
          v-if="domainBadgeLabel"
          class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#e6f4f2] dark:bg-teal-950/60 text-[#0f766e] dark:text-[#14b8a6] text-xs font-bold"
        >
          {{ domainBadgeLabel }}
        </span>
      </div>
    </template>

    <div v-if="item" class="px-4 pb-4 space-y-4">
      <p class="text-xs text-[#525c5a] dark:text-slate-400">
        {{ formattedDateTime }} · Registró: {{ item.user || 'Administrador' }}
      </p>

      <div class="bg-white dark:bg-[#1e232a] border border-[#e6e3d3] dark:border-[#333c48] rounded-xl divide-y divide-[#e6e3d3] dark:divide-[#333c48]">
        <div
          v-for="row in detailRows"
          :key="row.label"
          class="flex items-center justify-between px-4 py-3.5 gap-4"
        >
          <span class="text-sm text-[#525c5a] dark:text-slate-400">{{ row.label }}</span>
          <span
            class="text-sm text-right"
            :class="[
              row.mono ? 'font-mono tabular-nums font-bold' : 'font-semibold',
              row.accent === 'primary'
                ? 'text-[#0f766e] dark:text-[#14b8a6]'
                : row.accent === 'danger'
                  ? 'text-[#ba1a1a] dark:text-rose-400'
                  : 'text-[#1c1c13] dark:text-slate-100',
            ]"
          >
            {{ row.value }}
          </span>
        </div>
      </div>

      <div v-if="noteText" class="px-2 py-1">
        <p class="text-xs text-[#1c1c13] dark:text-slate-300">
          Nota: {{ noteText }}
        </p>
      </div>
    </div>

    <template #footer>
      <div class="p-4 border-t border-[#e6e3d3] dark:border-[#333c48] bg-[#fdf9e9] dark:bg-[#12161a]">
        <button
          v-if="contextAction"
          type="button"
          data-testid="movement-detail-action-btn"
          @click="executeContextAction"
          class="w-full min-h-[48px] px-4 bg-[#0f766e] text-white text-sm font-bold rounded-xl flex items-center justify-center active:scale-[0.99] transition-transform"
        >
          {{ contextAction.label }}
        </button>
        <button
          v-else
          type="button"
          @click="close"
          class="w-full min-h-[48px] px-4 bg-[#0f766e] text-white text-sm font-bold rounded-xl flex items-center justify-center active:scale-[0.99] transition-transform"
        >
          Cerrar
        </button>
      </div>
    </template>
  </BaseModal>
</template>
