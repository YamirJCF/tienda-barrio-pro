/**
 * cache-unification.spec.ts
 * PLAN_DECISION_4 (Decisión #4 / Ítem #11) — Unificación de las 4 capas de caché
 * del frontend (SDD-028 / SDD-012).
 *
 * Verifica con pruebas ejecutables reales los 8 invariantes:
 *   H1  Suscripción SWR en background (inventory/clients + contrato subscribe)
 *   H2  Evento 'online' marca stale sin destruir la caché antes del drenado
 *   H3  Stores sin colecciones masivas en localStorage; cashRegister solo cabecera
 *   H4  Sin colisión destructiva en 'tienda-employees'
 *   H5  supabaseAdapter online-only: propaga errores reales, cero éxito falso
 *   H6  updateDebt/getTodayExpenses offline fail-closed; sin updateStock (D-7)
 *   H7  IndexedDBDataSource: upsertBulk sin clear, replaceByStore aislado,
 *       hidratación de Decimal anidados en sales
 *   H8  useDataIntegrity purga claves legacy y preserva escalares vigentes
 *   +   Invariante estático: localStorageAdapter erradicado de frontend/src
 *
 * @module __tests__/architecture/cache-unification.spec
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate';
import { flushPromises } from '@vue/test-utils';
import { Decimal } from 'decimal.js';
import fs from 'node:fs';
import path from 'node:path';

// ============================================
// MOCKS DE SUPABASE (cliente configurable por test)
// ============================================

const mockRpc = vi.fn();
const mockFrom = vi.fn();
let mockSupabaseConfigured = true;

vi.mock('../../data/supabaseClient', () => ({
    getSupabaseClient: () => ({
        rpc: (...args: unknown[]) => mockRpc(...args),
        from: (...args: unknown[]) => mockFrom(...args),
        channel: () => ({
            on: () => ({
                subscribe: () => undefined,
            }),
        }),
    }),
    requireSupabase: () => ({
        rpc: (...args: unknown[]) => mockRpc(...args),
        from: (...args: unknown[]) => mockFrom(...args),
    }),
    isSupabaseConfigured: () => mockSupabaseConfigured,
    isAuditMode: () => false,
    forceOffline: vi.fn(),
    checkSupabaseConnection: vi.fn().mockResolvedValue(true),
    getActiveDataSource: vi.fn().mockReturnValue('supabase'),
}));

vi.mock('@/lib/supabase', () => ({
    supabase: {
        rpc: (...args: unknown[]) => mockRpc(...args),
        from: (...args: unknown[]) => mockFrom(...args),
        auth: {
            getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
            signOut: vi.fn().mockResolvedValue({ error: null }),
        },
    },
}));

// Resultados configurables de la cadena PostgREST
let queryResult: { data: unknown; error: unknown } = { data: [], error: null };
let singleResult: { data: unknown; error: unknown } = { data: null, error: null };

function installPostgrestMock(): void {
    mockFrom.mockImplementation(() => {
        const chain: Record<string, unknown> = {};
        chain.select = () => chain;
        chain.insert = () => chain;
        chain.update = () => chain;
        chain.upsert = () => chain;
        chain.delete = () => chain;
        chain.eq = () => chain;
        chain.neq = () => chain;
        chain.in = () => chain;
        chain.gt = () => chain;
        chain.gte = () => chain;
        chain.lt = () => chain;
        chain.lte = () => chain;
        chain.order = () => chain;
        chain.limit = () => chain;
        chain.range = () => chain;
        chain.single = () => Promise.resolve(singleResult);
        chain.maybeSingle = () => Promise.resolve(singleResult);
        chain.then = (resolve: (value: unknown) => void) => resolve(queryResult);
        return chain;
    });
}

function setOnline(value: boolean): void {
    Object.defineProperty(navigator, 'onLine', { value, configurable: true });
}

function freshPinia() {
    const pinia = createPinia();
    pinia.use(piniaPluginPersistedstate);
    // pinia.use() sin app montado queda en toBeInstalled hasta app.use(pinia)
    // (igual que main.ts en producción). Sin este flush el plugin no se aplica.
    const app = createApp({});
    app.use(pinia);
    setActivePinia(pinia);
    return pinia;
}

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

// ============================================
// FIXTURES
// ============================================

function makeProductRow(id: string, name: string, storeId: string) {
    return {
        id,
        name,
        plu: `PLU-${id}`,
        price: 100,
        current_stock: 10,
        measurement_unit: 'unidad',
        category: 'General',
        brand: null,
        min_stock: 5,
        cost_price: 50,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        store_id: storeId,
        low_stock_alerted: false,
        is_active: true,
    };
}

function makeClientRow(id: string, name: string, storeId: string) {
    return {
        id,
        name,
        id_number: `CC-${id}`,
        phone: '3001234567',
        balance: 1000,
        credit_limit: 5000,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        store_id: storeId,
        is_deleted: false,
        deleted_at: null,
    };
}

// ============================================
// SUITE
// ============================================

describe('PLAN_DECISION_4 — Unificación de capas de caché (SDD-028)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        installPostgrestMock();
        queryResult = { data: [], error: null };
        singleResult = { data: null, error: null };
        mockSupabaseConfigured = true;
        setOnline(true);
        localStorage.clear();
    });

    // ========================================
    // H1 — Suscripción SWR en background
    // ========================================
    describe('H1 — Revalidación SWR en background conectada a Pinia', () => {
        it('contrato: subscribe() recibe la revalidación en background de una entrada stale', async () => {
            const { systemCacheManager, CacheLevel } = await import('../../services/systemCacheManager');

            const received: unknown[] = [];
            const unsubscribe = systemCacheManager.subscribe('h1a-contract-key', (data: unknown) => {
                received.push(data);
            });

            // Primer fetch: primes la caché como fresca
            await systemCacheManager.fetchSWR(
                'h1a-contract-key',
                async () => ['v1'],
                { level: CacheLevel.LEVEL_2_CATALOG }
            );

            // Marcar stale y re-acceder: responde stale + revalida en background
            systemCacheManager.markAllAsStale();
            const swr2 = await systemCacheManager.fetchSWR(
                'h1a-contract-key',
                async () => ['v2'],
                { level: CacheLevel.LEVEL_2_CATALOG }
            );

            expect(swr2.isStale).toBe(true);
            expect(swr2.fromCache).toBe(true);

            // Esperar la revalidación en background → set() notifica suscriptores
            await wait();
            expect(received.length).toBeGreaterThan(0);
            expect(received[received.length - 1]).toEqual(['v2']);

            unsubscribe();
        });

        it('inventoryStore.initialize() se actualiza vía subscribe cuando la entrada se revalida en background', async () => {
            const { systemCacheManager } = await import('../../services/systemCacheManager');
            const { useInventoryStore } = await import('../../stores/inventory');

            const storeId = 'inv-h1b';
            queryResult = { data: [makeProductRow('p1', 'Producto Uno', storeId)], error: null };

            freshPinia();
            const store = useInventoryStore();
            await store.initialize(storeId);
            expect(store.products.map((p) => p.name)).toContain('Producto Uno');

            // Segundo lote: marcar stale y re-inicializar → revalidación en background
            queryResult = { data: [makeProductRow('p1', 'Producto Dos', storeId)], error: null };
            systemCacheManager.markAllAsStale();
            await store.initialize(storeId);
            await wait();

            expect(store.products.map((p) => p.name)).toContain('Producto Dos');
        });

        it('clientsStore.initialize() se actualiza vía subscribe cuando la entrada se revalida en background', async () => {
            const { systemCacheManager } = await import('../../services/systemCacheManager');
            const { useClientsStore } = await import('../../stores/clients');

            const storeId = 'cli-h1c';
            queryResult = { data: [makeClientRow('c1', 'Cliente Uno', storeId)], error: null };

            freshPinia();
            const store = useClientsStore();
            await store.initialize(storeId);
            expect(store.clients.map((c) => c.name)).toContain('Cliente Uno');

            queryResult = { data: [makeClientRow('c1', 'Cliente Dos', storeId)], error: null };
            systemCacheManager.markAllAsStale();
            await store.initialize(storeId);
            await wait();

            expect(store.clients.map((c) => c.name)).toContain('Cliente Dos');
        });
    });

    // ========================================
    // H2 — Evento online marca stale sin destruir
    // ========================================
    describe('H2 — Reconexión marca stale sin invalidación prematura (RN-CACHE-06.3)', () => {
        it('window "online" marca entradas stale y las conserva en RAM', async () => {
            const { systemCacheManager, CacheLevel } = await import('../../services/systemCacheManager');

            systemCacheManager.set('h2-key', { v: 1 }, { level: CacheLevel.LEVEL_2_CATALOG });

            window.dispatchEvent(new Event('online'));

            // La caché NO fue vaciada con invalidateAll(): la entrada sigue viva
            expect(systemCacheManager.get('h2-key')).toEqual({ v: 1 });

            // Y quedó marcada stale: el próximo fetchSWR sirve stale + revalida
            const res = await systemCacheManager.fetchSWR(
                'h2-key',
                async () => ({ v: 2 }),
                { level: CacheLevel.LEVEL_2_CATALOG }
            );
            expect(res.fromCache).toBe(true);
            expect(res.isStale).toBe(true);
            expect(res.data).toEqual({ v: 1 });
        });
    });

    // ========================================
    // H3 / H4 — Stores sin colecciones en localStorage
    // ========================================
    describe('H3/H4 — Persistencia acotada a escalares (RN-CACHE-01)', () => {
        it('inventoryStore NO persiste la colección de productos en localStorage', async () => {
            const { useInventoryStore } = await import('../../stores/inventory');
            freshPinia();

            const store = useInventoryStore();
            store.products.push({
                id: 'p-h3',
                name: 'Prod H3',
                price: new Decimal(100),
                stock: new Decimal(5),
                minStock: 1,
                storeId: 'st1',
                isActive: true,
            } as never);
            await flushPromises();

            expect(localStorage.getItem('tienda-inventory')).toBeNull();
        });

        it('clientsStore NO persiste la colección de clientes en localStorage', async () => {
            const { useClientsStore } = await import('../../stores/clients');
            freshPinia();

            const store = useClientsStore();
            store.clients.push({
                id: 'c-h3',
                name: 'Cli H3',
                cc: '123',
                totalDebt: new Decimal(0),
                creditLimit: new Decimal(0),
                storeId: 'st1',
            } as never);
            await flushPromises();

            expect(localStorage.getItem('tienda-clients')).toBeNull();
        });

        it('salesStore NO persiste ventas en localStorage (ni variante audit-)', async () => {
            const { useSalesStore } = await import('../../stores/sales');
            freshPinia();

            const store = useSalesStore();
            store.sales.push({
                id: 's-h3',
                ticketNumber: 1,
                date: new Date().toISOString().split('T')[0],
                timestamp: new Date().toISOString(),
                items: [],
                total: new Decimal(100),
                paymentMethod: 'cash',
                effectiveTotal: new Decimal(100),
                storeId: 'st1',
                syncStatus: 'synced',
            } as never);
            await flushPromises();

            expect(localStorage.getItem('tienda-sales')).toBeNull();
            expect(localStorage.getItem('audit-tienda-sales')).toBeNull();
        });

        it('employeesStore NO persiste empleados en localStorage (sin colisión H4)', async () => {
            const { useEmployeesStore } = await import('../../stores/employees');
            freshPinia();

            const store = useEmployeesStore();
            store.employees.push({
                id: 'e-h4',
                storeId: 'st1',
                name: 'Emp H4',
                username: '1001',
                permissions: { canManageInventory: false, canFiar: false, canOpenCloseCash: false, canManageRefunds: false },
                isActive: true,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z',
            } as never);
            await flushPromises();

            expect(localStorage.getItem('tienda-employees')).toBeNull();
        });

        it('cashRegister persiste SOLO la cabecera escalar del turno abierto', async () => {
            const { useCashRegisterStore } = await import('../../stores/cashRegister');
            freshPinia();

            const store = useCashRegisterStore();
            store.currentSession = {
                id: 'sess-h3',
                storeId: 'st1',
                employeeId: 'emp-1',
                openedByName: 'Laura',
                openedByRole: 'owner',
                status: 'open',
                openingTime: '2026-01-01T08:00:00Z',
                openingBalance: new Decimal(50000),
                closingAttempts: 0,
                isExpired24h: false,
                lifecycleState: 'open',
                transactions: [
                    {
                        id: 'tx-h3',
                        type: 'income',
                        amount: new Decimal(1000),
                        description: 'Venta',
                        timestamp: '2026-01-01T08:05:00Z',
                    },
                ],
                notes: '',
            } as never;
            await flushPromises();

            const raw = localStorage.getItem('tienda-cash-register');
            expect(raw).not.toBeNull();
            const parsed = JSON.parse(raw as string);

            // Cabecera escalar presente
            expect(parsed.currentSession).toBeDefined();
            expect(parsed.currentSession.id).toBe('sess-h3');
            expect(parsed.currentSession.storeId).toBe('st1');
            expect(parsed.currentSession.openingBalance).toBe('50000');

            // PROHIBIDO: transacciones, historial y resumen esperado del admin
            expect(parsed.currentSession.transactions).toBeUndefined();
            expect(parsed.sessionHistory).toBeUndefined();
            expect(parsed.adminExpectedSummary).toBeUndefined();
            expect(parsed.pendingForcedSessionInfo).toBeUndefined();
            expect(parsed.lastSyncError).toBeUndefined();
            expect(raw).not.toContain('tx-h3');
        });
    });

    // ========================================
    // H5 — supabaseAdapter online-only fail-closed
    // ========================================
    describe('H5 — supabaseAdapter propaga errores reales (cero éxito falso)', () => {
        it('create() propaga el rechazo real de PostgreSQL (nunca retorna entidad falsa)', async () => {
            const { createSupabaseRepository } = await import('../../data/repositories/supabaseAdapter');
            const repo = createSupabaseRepository<{ id: string; name: string }>('test_widgets');

            singleResult = { data: null, error: { message: 'duplicate key value violates unique constraint', code: '23505' } };

            await expect(repo.create({ name: 'x' } as { name: string })).rejects.toThrow(/Error al crear test_widgets/);
        });

        it('create() rechaza con OFFLINE_NOT_ALLOWED cuando !navigator.onLine', async () => {
            const { createSupabaseRepository } = await import('../../data/repositories/supabaseAdapter');
            const repo = createSupabaseRepository<{ id: string; name: string }>('test_widgets');

            setOnline(false);
            await expect(repo.create({ name: 'x' } as { name: string })).rejects.toThrow(/OFFLINE_NOT_ALLOWED/);
        });

        it('create() retorna SOLO la fila autoritativa confirmada por PostgreSQL', async () => {
            const { createSupabaseRepository } = await import('../../data/repositories/supabaseAdapter');
            const repo = createSupabaseRepository<{ id: string; name: string }>('test_widgets');

            singleResult = { data: { id: 'srv-1', name: 'server-authoritative' }, error: null };

            const created = await repo.create({ name: 'x' } as { name: string });
            expect(created).not.toBeNull();
            expect(created!.id).toBe('srv-1');
        });

        it('getAll() propaga el error online de Supabase sin caer a localStorage', async () => {
            const { createSupabaseRepository } = await import('../../data/repositories/supabaseAdapter');
            const repo = createSupabaseRepository<{ id: string; name: string }>('test_widgets');

            queryResult = { data: null, error: { message: 'permission denied for table test_widgets', code: '42501' } };
            const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

            await expect(repo.getAll()).rejects.toThrow(/Error al obtener test_widgets/);
            expect(setItemSpy).not.toHaveBeenCalled();
            setItemSpy.mockRestore();
        });

        it('update() y delete() propagan errores reales sin rollback local', async () => {
            const { createSupabaseRepository } = await import('../../data/repositories/supabaseAdapter');
            const repo = createSupabaseRepository<{ id: string; name: string }>('test_widgets');

            // getById (dentro de update) resuelve a registro inexistente → null sin mutar nada
            singleResult = { data: null, error: null };
            const missing = await repo.update('nope', { name: 'y' });
            expect(missing).toBeNull();

            // delete con error de BD → propaga
            queryResult = { data: null, error: { message: 'row-level security violation', code: '42501' } };
            await expect(repo.delete('x1')).rejects.toThrow(/Error al eliminar en test_widgets/);
        });
    });

    // ========================================
    // H6 — Fail-closed offline y blindaje D-7
    // ========================================
    describe('H6 — Mutaciones offline rechazadas y D-7 blindado', () => {
        it('clientRepository.updateDebt rechaza offline con código OFFLINE', async () => {
            const { clientRepository } = await import('../../data/repositories/clientRepository');

            setOnline(false);
            await expect(clientRepository.updateDebt('c1', 100)).rejects.toMatchObject({ code: 'OFFLINE' });
        });

        it('expenseRepository.getTodayExpenses rechaza offline fail-closed', async () => {
            const { expenseRepository } = await import('../../data/repositories/expenseRepository');

            setOnline(false);
            await expect(expenseRepository.getTodayExpenses('st1')).rejects.toThrow(/Sin conexión/);
        });

        it('productRepository NO expone updateStock (SDD-028 D-7)', async () => {
            const { productRepository } = await import('../../data/repositories/productRepository');

            expect('updateStock' in productRepository).toBe(false);
            expect((productRepository as unknown as Record<string, unknown>).updateStock).toBeUndefined();
        });

        it('employeeRepository.getAll rechaza offline sin fallback silencioso', async () => {
            const { employeeRepository } = await import('../../data/repositories/employeeRepository');

            setOnline(false);
            await expect(employeeRepository.getAll('st1')).rejects.toThrow(/OFFLINE_NOT_ALLOWED/);
        });
    });

    // ========================================
    // H7 — IndexedDBDataSource endurecido
    // ========================================
    describe('H7 — IndexedDB: upsertBulk, replaceByStore y Decimal anidados', () => {
        interface SalesRecord {
            id: string;
            storeId: string;
            total: Decimal;
            items: { price: Decimal; subtotal: Decimal }[];
            payments?: { amount: Decimal }[];
        }

        async function makeSalesCache() {
            const { createIndexedDBDataSource } = await import('../../data/sources/IndexedDBDataSource');
            return createIndexedDBDataSource<SalesRecord>('sales');
        }

        function makeSale(id: string, storeId: string): SalesRecord {
            return {
                id,
                storeId,
                total: new Decimal(100),
                items: [{ price: new Decimal(50), subtotal: new Decimal(100) }],
            };
        }

        it('upsertBulk conserva páginas previas (sin store.clear global)', async () => {
            const cache = await makeSalesCache();
            await cache.clear();

            await cache.upsertBulk([makeSale('s-a', 'st1'), makeSale('s-b', 'st1')]);
            await cache.upsertBulk([makeSale('s-c', 'st1')]);

            const all = await cache.getAll();
            const ids = all.map((s) => s.id);
            expect(ids).toContain('s-a');
            expect(ids).toContain('s-b');
            expect(ids).toContain('s-c');
        });

        it('replaceByStore aísla el storeId: reemplaza solo el tenant destino', async () => {
            const cache = await makeSalesCache();
            await cache.clear();

            await cache.upsertBulk([
                makeSale('s-old-1', 'st1'),
                makeSale('s-old-2', 'st2'),
            ]);

            await cache.replaceByStore('st1', [makeSale('s-new-1', 'st1')]);

            const st1 = await cache.getByIndex('by_store', 'st1');
            const st2 = await cache.getByIndex('by_store', 'st2');

            expect(st1.map((s) => s.id)).toEqual(['s-new-1']);
            expect(st2.map((s) => s.id)).toEqual(['s-old-2']);
        });

        it('hidrata Decimal anidados en sales.items[].price/subtotal y payments[].amount', async () => {
            const cache = await makeSalesCache();
            await cache.clear();

            const sale: SalesRecord = {
                id: 's-dec',
                storeId: 'st1',
                total: new Decimal(300),
                items: [{ price: new Decimal(100), subtotal: new Decimal(200) }],
                payments: [{ amount: new Decimal(300) }],
            };

            await cache.upsertBulk([sale]);
            const restored = await cache.getById('s-dec');

            expect(restored).not.toBeNull();
            expect(restored!.total).toBeInstanceOf(Decimal);
            expect(restored!.items[0].price).toBeInstanceOf(Decimal);
            expect(restored!.items[0].price.equals(100)).toBe(true);
            expect(restored!.items[0].subtotal).toBeInstanceOf(Decimal);
            expect(restored!.items[0].subtotal.equals(200)).toBe(true);
            expect(restored!.payments![0].amount).toBeInstanceOf(Decimal);
            expect(restored!.payments![0].amount.equals(300)).toBe(true);

            // Regresión de pureza: la serialización NO mutó los objetos del llamador
            expect(sale.items[0].price).toBeInstanceOf(Decimal);
        });
    });

    // ========================================
    // H8 — Purga de claves legacy
    // ========================================
    describe('H8 — checkDataIntegrity purga legacy y preserva escalares', () => {
        it('purga colecciones legacy y conserva las 5 claves escalares vigentes', async () => {
            const { checkDataIntegrity } = await import('../../composables/useDataIntegrity');

            // Legacy (deben purgarse)
            localStorage.setItem('tienda-inventory', JSON.stringify({ products: [] }));
            localStorage.setItem('tienda-products-db-cache', '[]');
            localStorage.setItem('tienda-clients', JSON.stringify({ clients: [] }));
            localStorage.setItem('tienda-clients-db-cache', '[]');
            localStorage.setItem('tienda-sales', '[]');
            localStorage.setItem('tienda-sales-db-cache', '[]');
            localStorage.setItem('tienda-employees', JSON.stringify({ employees: [] }));
            localStorage.setItem('tienda-expenses', JSON.stringify({ expenses: [] }));
            localStorage.setItem('tienda-store-status', '{}');
            localStorage.setItem('audit-batches', '[]');
            localStorage.setItem('config', '{}');

            // Vigentes (deben conservarse)
            localStorage.setItem('tienda-auth', JSON.stringify({ stores: [] }));
            localStorage.setItem('tienda-cart', JSON.stringify({ items: [] }));
            localStorage.setItem('tienda-preferences', JSON.stringify({ theme: 'light' }));
            localStorage.setItem('tienda-config', JSON.stringify({ paymentMethods: [] }));
            localStorage.setItem(
                'tienda-cash-register',
                JSON.stringify({ currentSession: { id: 's1', storeId: 'st1', openingBalance: '500' } })
            );

            const result = checkDataIntegrity();

            expect(result.wasCorrupted).toBe(true);
            expect(localStorage.getItem('tienda-inventory')).toBeNull();
            expect(localStorage.getItem('tienda-products-db-cache')).toBeNull();
            expect(localStorage.getItem('tienda-clients')).toBeNull();
            expect(localStorage.getItem('tienda-clients-db-cache')).toBeNull();
            expect(localStorage.getItem('tienda-sales')).toBeNull();
            expect(localStorage.getItem('tienda-sales-db-cache')).toBeNull();
            expect(localStorage.getItem('tienda-employees')).toBeNull();
            expect(localStorage.getItem('tienda-expenses')).toBeNull();
            expect(localStorage.getItem('tienda-store-status')).toBeNull();
            expect(localStorage.getItem('audit-batches')).toBeNull();
            expect(localStorage.getItem('config')).toBeNull();

            expect(localStorage.getItem('tienda-auth')).not.toBeNull();
            expect(localStorage.getItem('tienda-cart')).not.toBeNull();
            expect(localStorage.getItem('tienda-preferences')).not.toBeNull();
            expect(localStorage.getItem('tienda-config')).not.toBeNull();
            expect(localStorage.getItem('tienda-cash-register')).not.toBeNull();
        });

        it('purga una cabecera de caja que filtre adminExpectedSummary (POL-SEC-01)', async () => {
            const { checkDataIntegrity } = await import('../../composables/useDataIntegrity');

            localStorage.setItem(
                'tienda-cash-register',
                JSON.stringify({ adminExpectedSummary: { efectivo: 1, nequi: 2, llave_bre: 3 } })
            );

            checkDataIntegrity();
            expect(localStorage.getItem('tienda-cash-register')).toBeNull();
        });
    });

    // ========================================
    // Invariante estático de imports
    // ========================================
    describe('Invariante estático — Capa 3 erradicada', () => {
        it('localStorageAdapter.ts y types.ts no existen ni son importados en frontend/src', () => {
            // Vitest ejecuta con cwd = frontend/ (raíz del paquete)
            const srcDir = path.resolve(process.cwd(), 'src');
            const selfFile = path.resolve(process.cwd(), 'src/__tests__/architecture/cache-unification.spec.ts');

            expect(fs.existsSync(path.join(srcDir, 'data', 'repositories', 'localStorageAdapter.ts'))).toBe(false);
            expect(fs.existsSync(path.join(srcDir, 'data', 'repositories', 'types.ts'))).toBe(false);

            const walk = (dir: string): string[] =>
                fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
                    entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]
                );

            const offenders = walk(srcDir).filter((file) => {
                if (file === selfFile) return false;
                if (!/\.(ts|vue)$/.test(file)) return false;
                return /from\s+['"][^'"]*localStorageAdapter['"]/.test(fs.readFileSync(file, 'utf-8'));
            });

            expect(offenders).toEqual([]);
        });
    });
});