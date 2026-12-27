/**
 * useSaleProcessor — Sale Processing Composable
 * 
 * Extracted from POSView.vue to maximize maintainability and SRP.
 * Handles:
 *  - Building sale items from cart (DRY helper)
 *  - Normal sale processing (completeSale)
 *  - Force Sale processing (handleForceSale)
 *  - Force Sale detection & recovery flow
 * 
 * @module composables/useSaleProcessor
 */

import { ref, computed } from 'vue';
import { Decimal } from 'decimal.js';
import { useCartStore } from '../stores/cart';
import { useSalesStore } from '../stores/sales';
import { useCashRegisterStore } from '../stores/cashRegister';
import { useAuthStore } from '../stores/auth';
import { useInventoryStore } from '../stores/inventory';
import { useNotificationsStore } from '../stores/notificationsStore';
import { useNotifications } from './useNotifications';
import { useAsyncAction } from './useAsyncAction';
import { getOfflineCheckoutLockReason } from '../utils/offlineGuards';
import type { PaymentTransaction } from '../types';

// ============================================
// PUBLIC TYPES
// ============================================

/** Info about a forced item for the ForceSaleModal */
export interface ForceSaleItemInfo {
    productId: string;
    name: string;
    requested: number;
    available: number;
    deficit: number;
    unit: string;
}

/** Pending sale data cached for Force Sale retry */
interface PendingSaleData {
    payments: PaymentTransaction[];
    totalPaid: Decimal;
    clientId?: string;
}

// ============================================
// CONFIG
// ============================================

interface UseSaleProcessorConfig {
    /** Callback to get current ticket string for notifications */
    getTicketLabel: () => string;
    /** Callback to clear POS input after successful sale */
    clearInput: () => void;
    /** Ref to close checkout modal */
    closeCheckout: () => void;
}

export function useSaleProcessor(config: UseSaleProcessorConfig) {
    // === Store Dependencies ===
    const cartStore = useCartStore();
    const salesStore = useSalesStore();
    const cashRegisterStore = useCashRegisterStore();
    const authStore = useAuthStore();
    const inventoryStore = useInventoryStore();
    const notifStore = useNotificationsStore();
    const { showSaleSuccess } = useNotifications();
    const { execute: executeSale, isLoading: isProcessing } = useAsyncAction();

    // === Reactive State ===
    const isSuccess = ref(false);
    const showForceSaleModal = ref(false);
    const forceSaleItems = ref<ForceSaleItemInfo[]>([]);
    const pendingSaleData = ref<PendingSaleData | null>(null);

    // ============================================
    // DRY HELPER: Build sale items from cart
    // ============================================
    const buildSaleItems = () => {
        return cartStore.items.map((item) => {
            const qty =
                typeof item.quantity === 'object' && 'toNumber' in item.quantity
                    ? (item.quantity as Decimal).toNumber()
                    : Number(item.quantity);

            return {
                productId: item.id,
                productName: item.name,
                quantity: qty,
                price: item.price,
                subtotal: item.subtotal || item.price.times(item.quantity),
            };
        });
    };

    const derivePrimaryMethod = (payments: PaymentTransaction[]): string => {
        if (payments.length === 0) return 'cash';
        const uniqueMethods = new Set(payments.map(p => p.method));
        if (uniqueMethods.size > 1) {
            throw new Error('Los pagos mixtos no están permitidos en este terminal POS. Seleccione un único método de pago.');
        }
        return payments[0].method;
    };

    // ============================================
    // HELPER: Build force sale item list for modal
    // ============================================
    const buildForceSaleItems = (): ForceSaleItemInfo[] => {
        const grouped = new Map<string, ForceSaleItemInfo>();

        for (const item of cartStore.items) {
            if (!cartStore.isForcedItem(item.id)) continue;

            const product = inventoryStore.products.find(p => p.id === item.id);
            const available = product?.stock instanceof Decimal
                ? product.stock.toNumber()
                : Number(product?.stock || 0);
            const lineQty = item.quantity instanceof Decimal
                ? item.quantity.toNumber()
                : Number(item.quantity);

            const existing = grouped.get(item.id);
            if (existing) {
                existing.requested += lineQty;
                existing.deficit = Math.max(0, existing.requested - existing.available);
            } else {
                grouped.set(item.id, {
                    productId: item.id,
                    name: item.name,
                    requested: lineQty,
                    available,
                    deficit: Math.max(0, lineQty - available),
                    unit: item.measurementUnit || 'un',
                });
            }
        }

        return Array.from(grouped.values());
    };

    // ============================================
    // MAIN: completeSale
    // ============================================
    const completeSale = async (
        payments: PaymentTransaction[],
        totalPaid: Decimal,
        clientId?: string,
        beneficiaryEmployeeId?: string
    ) => {
        // OPTIMISTIC UI: Close modal immediately to show feedback on main screen
        config.closeCheckout();

        const currentTicket = config.getTicketLabel();
        const primaryMethod = derivePrimaryMethod(payments);
        const isPersonalWithdrawal = primaryMethod === 'consumo_personal';
        // CHK-403 / RN-16: Sanitizar client_id fuera de ventas fiadas
        const effectiveClientId = primaryMethod === 'fiado' ? clientId : undefined;
        const effectiveBeneficiaryId = isPersonalWithdrawal ? beneficiaryEmployeeId : undefined;

        // Calculate total cash received for change calculation
        const cashPayment = payments.find(p => p.method === 'cash' || p.method === 'efectivo');
        const amountReceived = isPersonalWithdrawal ? new Decimal(0) : (cashPayment ? cashPayment.amount : undefined);

        const success = await executeSale(async () => {
            // SAFEGUARD: Check Register Status (JIT)
            if (!cashRegisterStore.isOpen) {
                throw new Error('La caja está cerrada. No se puede procesar la venta.');
            }
            // FRD-012-01 RN-OFF-08 & SDD-013 RN-013-01/11: Candados offline tras F5
            const offlineLock = getOfflineCheckoutLockReason({
                isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
                isAdmin: authStore.isAdmin,
                isCashOpen: cashRegisterStore.isOpen,
                isStaleSession: cashRegisterStore.isStaleSession,
                lastApprovedAt: authStore.dailyAccessState?.lastApprovedAt ?? null,
            });
            if (offlineLock) {
                throw new Error(offlineLock);
            }

            const saleItems = buildSaleItems();

            // Register Sale Record (Source of Truth for Inventory & Business Logic)
            await salesStore.addSale({
                items: saleItems,
                total: isPersonalWithdrawal ? new Decimal(0) : cartStore.total,
                roundingDifference: new Decimal(0),
                effectiveTotal: isPersonalWithdrawal ? new Decimal(0) : cartStore.total,
                paymentMethod: primaryMethod,
                payments: payments,
                amountReceived,
                change: undefined,
                clientId: effectiveClientId,
                employeeId: authStore.currentUser?.employeeId || authStore.currentUser?.id,
                originSessionId: cashRegisterStore.currentSession?.id ?? undefined,
                beneficiaryEmployeeId: effectiveBeneficiaryId ?? undefined,
            });

            return true;
        }, {
            successMessage: undefined,  // Disable default toast, we use morphic button
            checkConnectivity: false,   // Offline-first
        });

        if (success) {
            // MORPHIC FEEDBACK: Show Success State
            isSuccess.value = true;
            setTimeout(() => {
                isSuccess.value = false;
                cartStore.clearCart();
                config.clearInput();
                showSaleSuccess(currentTicket);
            }, 1500);
        } else {
            // ============================================
            // FORCE SALE DETECTION (Capa 3 Recovery)
            // ============================================
            if (cartStore.hasForcedItems && authStore.isAdmin && navigator.onLine) {
                forceSaleItems.value = buildForceSaleItems();
                pendingSaleData.value = { payments, totalPaid, clientId: effectiveClientId };
                showForceSaleModal.value = true;
                return; // Don't clear cart — user decides via ForceSaleModal
            }
            // If not Force Sale applicable, error was already shown by useAsyncAction
        }
    };

    // ============================================
    // FORCE SALE: handleForceSale
    // ============================================
    const handleForceSale = async (justification: string) => {
        if (!pendingSaleData.value) return;

        const { payments, clientId } = pendingSaleData.value;
        const currentTicket = config.getTicketLabel();
        let saleId: string | null = null;

        const success = await executeSale(async () => {
            if (!cashRegisterStore.isOpen) {
                throw new Error('La caja está cerrada. No se puede procesar la venta.');
            }

            const saleItems = buildSaleItems();

            const cashPayment = payments.find(p => p.method === 'cash');

            // Call the Force Sale repository method
            const result = await salesStore.forceSale({
                items: saleItems,
                total: cartStore.total,
                paymentMethod: derivePrimaryMethod(payments),
                amountReceived: cashPayment?.amount,
                clientId,
            }, authStore.currentStore!.id, justification);

            if (!result.success) {
                throw new Error(result.error || 'Force sale failed');
            }

            // Update cash register for cash payments
            if (cashPayment) {
                cashRegisterStore.addIncome(cashPayment.amount, `Venta Forzada ${currentTicket}`, result.id);
            }

            // Refresh inventory from server to reflect emergency batches and authoritative stock
            await inventoryStore.fetchProducts();

            saleId = result.id ?? null;
            return true;
        }, {
            checkConnectivity: false,
            errorMessage: 'Error al procesar la venta forzada.',
            showSuccessToast: false,
        });

        if (success) {
            cartStore.clearCart();
            config.closeCheckout();
            showForceSaleModal.value = false;
            pendingSaleData.value = null;
            forceSaleItems.value = [];
            showSaleSuccess(currentTicket);

            // NOTIFICATION INTEGRATION (Level 2: Force Sale Audit)
            if (saleId) {
                notifStore.addNotification({
                    type: 'finance',
                    audience: 'admin',
                    title: 'Venta Forzada',
                    message: `Venta forzada autorizada. Justificación: ${justification}`,
                    icon: 'alert-triangle',
                    isRead: false,
                    metadata: { saleId: saleId },
                });
            }
        }
    };

    // ============================================
    // FORCE SALE: Cancel
    // ============================================
    const handleForceSaleCancel = () => {
        showForceSaleModal.value = false;
        pendingSaleData.value = null;
        forceSaleItems.value = [];
    };

    return {
        // State
        isSuccess,
        isProcessing,
        showForceSaleModal,
        forceSaleItems,
        // Actions
        completeSale,
        handleForceSale,
        handleForceSaleCancel,
    };
}
