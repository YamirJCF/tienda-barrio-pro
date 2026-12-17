import { Decimal } from 'decimal.js';
import type { Database } from './supabase';

export type MeasurementUnit = 'un' | 'kg' | 'lb' | 'g';

// WO-001: UUID Refactoring - All IDs changed from number to string
// Maps to: Database['public']['Tables']['products']['Row']
export interface Product {
    id: string; // UUID
    name: string;
    price: Decimal;
    stock: Decimal;
    measurementUnit: MeasurementUnit;
    category?: string;
    brand?: string;
    minStock: number;
    cost?: Decimal;
    plu?: string;
    isWeighable?: boolean;
    createdAt?: string;
    updatedAt?: string;
    notifiedLowStock?: boolean;
    isActive?: boolean;
    storeId: string; // REQUIRED - RLS compliance (was optional, caused 401 errors)
    supplierId?: string; // Smart Supply (FRD-008 Fase 2)
}

export interface CartItem {
    id: string; // UUID - references Product.id
    name: string;
    price: Decimal;
    quantity: number | Decimal;
    measurementUnit: MeasurementUnit;
    isWeighable?: boolean;
    subtotal?: Decimal;
    // Optional metadata from product if needed
    plu?: string;
    brand?: string;
    category?: string;
}

export interface SaleItem {
    productId: string; // UUID - references Product.id
    productName: string;
    quantity: number;
    price: Decimal;
    subtotal: Decimal;
}

// Maps to: Database['public']['Tables']['sales']['Row']
export interface Sale {
    id: string; // UUID
    ticketNumber: number; // Sequential number for UI display (SPEC-012)
    date: string; // YYYY-MM-DD
    timestamp: string; // ISO Full
    items: SaleItem[];
    total: Decimal;
    paymentMethod: string; // Dynamic from DB
    payments?: PaymentTransaction[]; // WO-PHASE3-001: For mixed payments
    roundingDifference?: Decimal;
    effectiveTotal: Decimal;
    amountReceived?: Decimal;
    change?: Decimal;
    clientId?: string; // UUID - references Client.id
    employeeId?: string; // UUID - references Employee.id
    beneficiaryEmployeeId?: string; // UUID - references Employee.id (consumo_personal)
    storeId?: string; // UUID - references Store.id
    syncStatus?: 'synced' | 'pending' | 'failed'; // SPEC-012: Sync Protocol
}

// WO-002: DTO for Sale Creation (Repository Pattern)
export interface SalePayload {
    items: {
        productId: string;
        productName: string;
        quantity: number;
        price: any; // Decimal or number
        subtotal: any; // Decimal or number
    }[];
    total: any; // Decimal or number
    paymentMethod: string; // Dynamic
    payments?: { method: string, amount: number, reference?: string }[];
    amountReceived?: any; // Decimal or number
    clientId?: string | null;
    employeeId?: string | null;
    originSessionId?: string | null;
    beneficiaryEmployeeId?: string | null;
    forceOffline?: boolean;
}

export interface SaleResponse {
    success: boolean;
    id?: string;
    ticketNumber?: number;
    total?: number;
    roundingDifference?: number;
    changeGiven?: number;
    error?: string;
    code?: string;
}

// WO-PHASE3-001: Mixed Payments Transaction
export interface PaymentTransaction {
    method: string; // Dynamic from DB
    amount: Decimal;
    reference?: string; // For Nequi/Transfer
}

// Maps to: Database['public']['Tables']['clients']['Row']
export interface Client {
    id: string; // UUID
    name: string;
    cc: string;
    phone?: string;
    email?: string;
    totalDebt: Decimal;
    notes?: string;
    creditLimit?: Decimal;
    createdAt?: string;
    updatedAt?: string;
    storeId: string; // REQUIRED - RLS compliance (Fase 1 Blindaje)
}

// Maps to: Database['public']['Tables']['client_transactions']['Row']
export interface ClientTransaction {
    id: string; // UUID
    clientId: string; // UUID - references Client.id
    type: 'purchase' | 'payment';
    amount: Decimal | number;
    description: string;
    date: string;
    saleId?: string; // UUID - references Sale.id
}

// WO-001: New interface for employees (consolidating from auth.ts)
// Maps to: Database['public']['Tables']['employees']['Row']
export interface Employee {
    id: string; // UUID
    name: string;
    username: string;
    pin: string; // Added for persistence/creation
    storeId: string; // UUID - references Store.id
    permissions: EmployeePermissions;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface EmployeePermissions {
    canManageInventory: boolean;
    canFiar: boolean;
    canOpenCloseCash: boolean;
    canManageRefunds: boolean;
}

// WO-001: Helper type for generating UUIDs
export type UUID = string;

// WO-004: Cash Register Types
export interface CashTransaction {
    id: string;
    type: 'income' | 'expense';
    movementType?: 'ingreso' | 'gasto' | 'pago_proveedor' | 'reembolso' | string;
    amount: Decimal;
    description: string;
    timestamp: string;
    category?: string;
    relatedSaleId?: string; // Optional link to a sale
    paymentMethod?: string; // Multichannel ('efectivo' | 'nequi' | 'llave_bre')
    voucherRef?: string | null;
    actorName?: string | null;
    actorRole?: string | null;
}

// Maps to: Database['public']['Tables']['cash_sessions']['Row']
export interface CashSession {
    id: string;
    storeId: string; // Required for RLS - Tienda asociada
    employeeId: string; // ID of user who opened the register
    openedByName?: string;
    openedByRole?: string;
    status: 'open' | 'closed';
    openingTime: string;
    closingTime?: string;
    openingBalance: Decimal;
    closingBalance?: Decimal; // Physical count at closing
    calculatedBalance?: Decimal; // System calculated balance at closing
    discrepancy?: Decimal; // Difference
    closingAttempts?: number;
    isExpired24h?: boolean;
    lifecycleState?: 'open' | 'Expirado/Bloqueado' | 'closed';
    transactions: CashTransaction[];
    notes?: string;
}

// =============================================
// SHARED SESSION & DOMAIN TYPES (frontera unidireccional: capa base)
// PLAN_DECISION_3: fuente única de verdad para tipos antes declarados en stores/,
// composables/ y utils/. Re-exportados por sus módulos de origen por compatibilidad.
// =============================================

export type UserType = 'admin' | 'employee';

export interface StoreAccount {
    id: string;
    storeName: string;
    ownerName: string;
    email: string;
    password: string;
    // SPEC-006: PIN movido a Supabase (owner_pin_hash en tabla stores)
    createdAt: string;
}

export interface CurrentUser {
    id: string;
    name: string;
    email: string;
    type: UserType;
    storeId: string;
    // For employees
    employeeId?: string; // UUID (migrated from number)
    permissions?: EmployeePermissions;
}

// Maps to: public.inventory_batches (FIFO) — estado operativo de lotes
export interface InventoryBatch {
    id: string;
    product_id: string;
    quantity_initial: number;
    quantity_remaining: number;
    cost_unit: number;
    sale_price: number;
    is_active: boolean;
    created_at: string;
    expiration_date?: string | null;
}

export type HistoryType = 'sales' | 'cash' | 'audit' | 'inventory' | 'expenses' | 'prices' | 'credits';

export type DatePreset = 'today' | 'yesterday' | 'week' | 'month' | 'custom';

