/**
 * Suite de verificación arquitectónica — PLAN_DECISION_3
 *
 * Prueba 1: grafo estático de imports de frontend/src → 0 SCCs cíclicos y
 *           fronteras unidireccionales (data ↛ stores, utils ↛ composables/stores,
 *           stores/auth ↛ otros stores).
 * Prueba 2: autodestrucción en RAM vía sessionLifecycle — destroyAllLocalData()
 *           resetea los 9 stores operativos; runSessionCartDiscard() vacía el carrito.
 * Prueba 3: puente inverso stores → data — resolveOfflineProductForSale() resuelve
 *           desde memoria del store y saleRepository.processSale() rechaza por
 *           'Stock insuficiente' sin importar stores/ desde data/.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { parse as parseVueSfc } from '@vue/compiler-sfc';
import { Decimal } from 'decimal.js';

import { runSessionCartDiscard } from '../../services/sessionLifecycle';
import { useAuthStore, destroyAllLocalData } from '../../stores/auth';
import { useInventoryStore } from '../../stores/inventory';
import { useSalesStore } from '../../stores/sales';
import { useClientsStore } from '../../stores/clients';
import { useCashRegisterStore } from '../../stores/cashRegister';
import { useSuppliersStore } from '../../stores/suppliers';
import type { Supplier } from '../../stores/suppliers';
import { useEmployeesStore } from '../../stores/employees';
import { useFinancialStore } from '../../stores/financial';
import type {
    FinancialReportPayload,
    InventoryHealth,
    ClientLedgerSummary,
    StagnantProduct,
    TopProductUnit,
} from '../../stores/financial';
import { usePayablesStore } from '../../stores/payables';
import type { SupplierInvoice } from '../../stores/payables';
import { useCartStore } from '../../stores/cart';
import { resolveOfflineProductForSale } from '../../data/repositories/productRepository';
import { saleRepository } from '../../data/repositories/saleRepository';
import type {
    Product,
    Sale,
    Client,
    ClientTransaction,
    CartItem,
    CashSession,
    Employee,
    SalePayload,
} from '../../types';

// =============================================
// Constantes de fixture
// =============================================
const STORE_ID = 'b63adadd-8679-4abc-af6c-d72ac3aa49e1';
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SALE_ID = '44444444-4444-4444-8444-444444444444';
const CLIENT_ID = '55555555-5555-4555-8555-555555555555';
const TX_ID = '66666666-6666-4666-8666-666666666666';
const CASH_SESSION_ID = '77777777-7777-4777-8777-777777777777';
const SUPPLIER_ID = '88888888-8888-4888-8888-888888888888';
const EMPLOYEE_ID = '99999999-9999-4999-8999-999999999999';
const INVOICE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const makeProduct = (): Product => ({
    id: PRODUCT_ID,
    name: 'Arroz 1kg',
    price: new Decimal(5000),
    stock: new Decimal(10),
    measurementUnit: 'un',
    minStock: 0,
    storeId: STORE_ID,
});

const makeCartItem = (): CartItem => ({
    id: PRODUCT_ID,
    name: 'Arroz 1kg',
    price: new Decimal(5000),
    quantity: 2,
    measurementUnit: 'un',
    subtotal: new Decimal(10000),
});

const makeSale = (): Sale => ({
    id: SALE_ID,
    ticketNumber: 7,
    date: '2026-12-17',
    timestamp: '2026-12-17T12:00:00.000Z',
    items: [
        {
            productId: PRODUCT_ID,
            productName: 'Arroz 1kg',
            quantity: 1,
            price: new Decimal(5000),
            subtotal: new Decimal(5000),
        },
    ],
    total: new Decimal(5000),
    paymentMethod: 'efectivo',
    effectiveTotal: new Decimal(5000),
    storeId: STORE_ID,
});

const makeClient = (): Client => ({
    id: CLIENT_ID,
    name: 'Cliente Prueba',
    cc: '1234567890',
    totalDebt: new Decimal(0),
    storeId: STORE_ID,
});

const makeClientTransaction = (): ClientTransaction => ({
    id: TX_ID,
    clientId: CLIENT_ID,
    type: 'payment',
    amount: new Decimal(1000),
    description: 'Abono de prueba',
    date: '2026-12-17',
});

const makeCashSession = (): CashSession => ({
    id: CASH_SESSION_ID,
    storeId: STORE_ID,
    employeeId: EMPLOYEE_ID,
    status: 'open',
    openingTime: '2026-12-17T08:00:00.000Z',
    openingBalance: new Decimal(50000),
    transactions: [],
});

const makeSupplier = (): Supplier => ({
    id: SUPPLIER_ID,
    name: 'Proveedor Prueba',
    store_id: STORE_ID,
    frequency_days: 7,
    lead_time_days: 2,
    is_default: false,
    delivery_day: null,
    created_at: null,
    updated_at: null,
});

const makeEmployee = (): Employee => ({
    id: EMPLOYEE_ID,
    name: 'Empleado Prueba',
    username: 'empleado.prueba',
    pin: '1234',
    storeId: STORE_ID,
    permissions: {
        canManageInventory: false,
        canFiar: false,
        canOpenCloseCash: false,
        canManageRefunds: false,
    },
    isActive: true,
    createdAt: '2026-12-17T08:00:00.000Z',
    updatedAt: '2026-12-17T08:00:00.000Z',
});

const makeFinancialReportPayload = (): FinancialReportPayload => ({
    period: { start: '2026-12-01', end: '2026-12-17' },
    revenue: 100000,
    cogs: 60000,
    gross_profit: 40000,
    gross_margin: 40,
    operational_expenses: 10000,
    net_profit: 30000,
    inventory_value: 25000,
    payment_breakdown: { cash: 60000, transfer: 30000, credit: 10000 },
    fiado_pendiente: 10000,
    traffic_light: { status: 'green', message: 'Operación saludable' },
});

const makeInventoryHealth = (): InventoryHealth => ({
    valor_total: 25000,
    dias_inventario: 15,
    estado: 'optimo',
    distribucion_rotacion: {
        rapida: { count: 5, valor: 10000, porcentaje: 40 },
        normal: { count: 3, valor: 10000, porcentaje: 40 },
        lenta: { count: 2, valor: 5000, porcentaje: 20 },
    },
});

const makeClientLedgerSummary = (): ClientLedgerSummary => ({
    cartera_total: 10000,
    cartera_vencida: 2000,
    clientes_con_deuda: 4,
    clientes_morosos: 1,
    top_deudores: [],
});

const makeStagnantProduct = (): StagnantProduct => ({
    product_id: PRODUCT_ID,
    product_name: 'Arroz 1kg',
    last_sale_date: null,
    days_stagnant: 90,
    stock_value: 5000,
});

const makeTopProductUnit = (): TopProductUnit => ({
    product_id: PRODUCT_ID,
    product_name: 'Arroz 1kg',
    units_sold: 12,
    dias_rotacion: 3,
    stock_actual: 10,
});

const makeSupplierInvoice = (): SupplierInvoice => ({
    id: INVOICE_ID,
    store_id: STORE_ID,
    supplier_id: SUPPLIER_ID,
    invoice_number: 'FV-001',
    total_amount: 8000,
    amount_paid: 3000,
    pending_balance: 5000,
    status: 'pendiente',
});

// =============================================
// Grafo estático de imports (parser TypeScript + SFC)
// =============================================
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const SRC_DIR = path.join(REPO_ROOT, 'frontend', 'src');

const toRel = (absolutePath: string): string =>
    path.relative(REPO_ROOT, absolutePath).split(path.sep).join('/');

function collectSourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (['node_modules', 'dist', '.git'].includes(entry.name)) return [];
        if (entry.isDirectory()) return collectSourceFiles(full);
        return /\.(ts|tsx|js|jsx|mjs|vue)$/i.test(entry.name) ? [full] : [];
    });
}

function resolveSpecifier(fromFile: string, spec: string, fileSet: Set<string>): string | null {
    const base = spec.startsWith('@/')
        ? path.join(SRC_DIR, spec.slice(2))
        : (spec.startsWith('./') || spec.startsWith('../'))
          ? path.resolve(path.dirname(fromFile), spec)
          : null;
    if (!base) return null;
    for (const ext of ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '/index.ts', '/index.js', '/index.vue']) {
        if (fileSet.has(base + ext)) return base + ext;
    }
    return null;
}

function buildStaticImportGraph(): { edges: Array<[string, string]> } {
    const files = collectSourceFiles(SRC_DIR);
    const fileSet = new Set(files);
    const edges: Array<[string, string]> = [];
    for (const file of files) {
        const raw = fs.readFileSync(file, 'utf8');
        const blocks: string[] = [];
        if (file.endsWith('.vue')) {
            const descriptor = parseVueSfc(raw, { filename: file }).descriptor;
            if (descriptor.script?.content) blocks.push(descriptor.script.content);
            if (descriptor.scriptSetup?.content) blocks.push(descriptor.scriptSetup.content);
        } else {
            blocks.push(raw);
        }
        for (const code of blocks) {
            const sourceFile = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
            ts.forEachChild(sourceFile, (node) => {
                if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
                    const target = resolveSpecifier(file, node.moduleSpecifier.text, fileSet);
                    if (target && target !== file) edges.push([file, target]);
                }
            });
        }
    }
    return { edges };
}

function findCyclicSccs(files: string[], edges: Array<[string, string]>): string[][] {
    const adj = new Map<string, Set<string>>(files.map((f) => [f, new Set<string>()]));
    for (const [from, to] of edges) adj.get(from)?.add(to);

    let idx = 0;
    const indices = new Map<string, number>();
    const low = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const sccs: string[][] = [];

    const visit = (v: string): void => {
        indices.set(v, idx);
        low.set(v, idx);
        idx += 1;
        stack.push(v);
        onStack.add(v);
        for (const w of adj.get(v) ?? []) {
            if (!indices.has(w)) {
                visit(w);
                low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
            } else if (onStack.has(w)) {
                low.set(v, Math.min(low.get(v) ?? 0, indices.get(w) ?? 0));
            }
        }
        if (low.get(v) === indices.get(v)) {
            const scc: string[] = [];
            let w: string;
            do {
                w = stack.pop() as string;
                onStack.delete(w);
                scc.push(w);
            } while (w !== v);
            if (scc.length > 1) sccs.push(scc);
        }
    };

    for (const v of files) {
        if (!indices.has(v)) visit(v);
    }
    return sccs;
}

describe('PLAN_DECISION_3 — Desacoplamiento de ciclos de importación', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    it('grafo estático de frontend/src: 0 SCCs cíclicos y fronteras unidireccionales', () => {
        const files = collectSourceFiles(SRC_DIR);
        const { edges } = buildStaticImportGraph();
        const sccs = findCyclicSccs(files, edges);

        expect(sccs.map((scc) => scc.map(toRel).sort())).toEqual([]);

        const dataToStores = edges
            .filter(([from, to]) => toRel(from).startsWith('frontend/src/data/') && toRel(to).startsWith('frontend/src/stores/'))
            .map(([from, to]) => `${toRel(from)} -> ${toRel(to)}`);
        expect(dataToStores).toEqual([]);

        const utilsUpward = edges
            .filter(
                ([from, to]) =>
                    toRel(from).startsWith('frontend/src/utils/') &&
                    (toRel(to).startsWith('frontend/src/composables/') || toRel(to).startsWith('frontend/src/stores/'))
            )
            .map(([from, to]) => `${toRel(from)} -> ${toRel(to)}`);
        expect(utilsUpward).toEqual([]);

        const authToStores = edges
            .filter(
                ([from, to]) =>
                    toRel(from) === 'frontend/src/stores/auth.ts' && toRel(to).startsWith('frontend/src/stores/')
            )
            .map(([from, to]) => `${toRel(from)} -> ${toRel(to)}`);
        expect(authToStores).toEqual([]);
    });

    it('autodestrucción en RAM: destroyAllLocalData resetea los 9 stores y runSessionCartDiscard vacía el carrito', async () => {
        const invStore = useInventoryStore();
        invStore.products = [makeProduct()];
        invStore.initialized = true;
        invStore.loadedStoreId = STORE_ID;

        const salesStore = useSalesStore();
        salesStore.sales = [makeSale()];
        salesStore.nextTicketNumber = 7;
        salesStore.loadedStoreId = STORE_ID;

        const clientsStore = useClientsStore();
        clientsStore.clients = [makeClient()];
        clientsStore.transactions = [makeClientTransaction()];

        const cashStore = useCashRegisterStore();
        cashStore.currentSession = makeCashSession();
        cashStore.sessionHistory = [makeCashSession()];

        const suppliersStore = useSuppliersStore();
        suppliersStore.suppliers = [makeSupplier()];

        const employeesStore = useEmployeesStore();
        employeesStore.employees = [makeEmployee()];

        const finStore = useFinancialStore();
        finStore.summary = makeFinancialReportPayload();
        finStore.inventoryHealth = makeInventoryHealth();
        finStore.clientLedger = makeClientLedgerSummary();
        finStore.stagnantProducts = [makeStagnantProduct()];
        finStore.topProductsByUnits = [makeTopProductUnit()];

        const payablesStore = usePayablesStore();
        payablesStore.invoices = [makeSupplierInvoice()];

        const cartStore = useCartStore();
        cartStore.items = [makeCartItem()];

        // Precondición: estado no vacío en los 9 stores
        expect(invStore.products).toHaveLength(1);
        expect(salesStore.sales).toHaveLength(1);
        expect(clientsStore.clients).toHaveLength(1);
        expect(cashStore.currentSession).not.toBeNull();
        expect(suppliersStore.suppliers).toHaveLength(1);
        expect(employeesStore.employees).toHaveLength(1);
        expect(finStore.summary).not.toBeNull();
        expect(payablesStore.invoices).toHaveLength(1);
        expect(cartStore.items).toHaveLength(1);

        await destroyAllLocalData();

        expect(invStore.products).toEqual([]);
        expect(invStore.initialized).toBe(false);
        expect(invStore.loadedStoreId).toBeNull();
        expect(salesStore.sales).toEqual([]);
        expect(salesStore.nextTicketNumber).toBe(1);
        expect(salesStore.loadedStoreId).toBeNull();
        expect(clientsStore.clients).toEqual([]);
        expect(clientsStore.transactions).toEqual([]);
        expect(cashStore.currentSession).toBeNull();
        expect(cashStore.sessionHistory).toEqual([]);
        expect(suppliersStore.suppliers).toEqual([]);
        expect(employeesStore.employees).toEqual([]);
        expect(finStore.summary).toBeNull();
        expect(finStore.inventoryHealth).toBeNull();
        expect(finStore.clientLedger).toBeNull();
        expect(finStore.stagnantProducts).toEqual([]);
        expect(finStore.topProductsByUnits).toEqual([]);
        expect(payablesStore.invoices).toEqual([]);
        expect(cartStore.items).toEqual([]);

        // Nuevo descarte de carrito en curso vía sessionLifecycle (RN-013-12)
        cartStore.items = [makeCartItem()];
        expect(cartStore.items).toHaveLength(1);
        runSessionCartDiscard();
        expect(cartStore.items).toEqual([]);
    });

    it('puente inverso stores → data: lookup en memoria y rechazo offline por stock insuficiente', async () => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });

        const authStore = useAuthStore();
        authStore.currentUser = {
            id: USER_ID,
            name: 'Admin Prueba',
            email: 'admin.prueba@test.local',
            type: 'admin',
            storeId: STORE_ID,
        };

        const invStore = useInventoryStore();
        invStore.products = [makeProduct()];

        const resolved = await resolveOfflineProductForSale(PRODUCT_ID);
        expect(resolved?.id).toBe(PRODUCT_ID);
        expect(resolved?.stock.toNumber()).toBe(10);

        const payload: SalePayload = {
            items: [
                {
                    productId: PRODUCT_ID,
                    productName: 'Arroz 1kg',
                    quantity: 11,
                    price: new Decimal(5000),
                    subtotal: new Decimal(55000),
                },
            ],
            total: new Decimal(55000),
            paymentMethod: 'efectivo',
        };
        const res = await saleRepository.processSale(payload, STORE_ID);
        expect(res.success).toBe(false);
        expect(res.error).toContain('Stock insuficiente');
    });
});