import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../../stores/auth';
import { getOfflineCheckoutLockReason } from '../../utils/offlineGuards';

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const PROD_1 = '33333333-3333-4333-8333-333333333333';
const SALE_UUID_1 = '44444444-4444-4444-8444-444444444444';
const SALE_UUID_2 = '55555555-5555-4555-8555-555555555555';

const {
  storesState,
  mockRpc,
  mockGetSession,
  mockRefreshSession,
  mockInvalidateAll,
  mockSalesInit,
  mockInventoryInit,
  mockCashSync,
  mockShowSuccess,
} = vi.hoisted(() => ({
  storesState: {
    sync_queue: new Map<string, any>(),
    dead_letter_queue: new Map<string, any>(),
    corrupted_items: new Map<string, any>(),
  },
  mockRpc: vi.fn(),
  mockGetSession: vi.fn(),
  mockRefreshSession: vi.fn(),
  mockInvalidateAll: vi.fn(),
  mockSalesInit: vi.fn().mockResolvedValue(undefined),
  mockInventoryInit: vi.fn().mockResolvedValue(undefined),
  mockCashSync: vi.fn().mockResolvedValue(undefined),
  mockShowSuccess: vi.fn(),
}));

vi.mock('idb', () => ({
  openDB: vi.fn().mockImplementation(async () => {
    const makeStoreApi = (name: keyof typeof storesState) => ({
      put: async (val: any) => {
        storesState[name].set(val.id, val);
      },
      delete: async (id: string) => {
        storesState[name].delete(id);
      },
      get: async (id: string) => storesState[name].get(id),
      getAll: async () => Array.from(storesState[name].values()),
      count: async () => storesState[name].size,
      index: () => ({
        openCursor: async () => {
          const items = Array.from(storesState[name].values()).sort(
            (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
          );
          let idx = 0;
          const makeCursor = (): any => {
            if (idx >= items.length) return null;
            return {
              value: items[idx],
              continue: async () => {
                idx++;
                return makeCursor();
              },
            };
          };
          return makeCursor();
        },
      }),
    });

    return {
      put: async (name: keyof typeof storesState, val: any) => storesState[name].set(val.id, val),
      delete: async (name: keyof typeof storesState, id: string) => storesState[name].delete(id),
      getAll: async (name: keyof typeof storesState) => Array.from(storesState[name].values()),
      count: async (name: keyof typeof storesState) => storesState[name].size,
      transaction: (_names: any, _mode: any) => ({
        objectStore: (name: keyof typeof storesState) => makeStoreApi(name),
        done: Promise.resolve(),
      }),
    };
  }),
}));

vi.mock('../../data/supabaseClient', () => ({
  isAuditMode: () => false,
  isSupabaseConfigured: () => true,
  getSupabaseClient: () => ({
    auth: {
      getSession: mockGetSession,
      refreshSession: mockRefreshSession,
    },
    rpc: mockRpc,
  }),
}));

vi.mock('../../services/systemCacheManager', () => ({
  systemCacheManager: {
    invalidateAll: mockInvalidateAll,
    reset: vi.fn(),
  },
}));

vi.mock('../../composables/useNotifications', () => ({
  useNotifications: () => ({
    showSuccess: mockShowSuccess,
    showWarning: vi.fn(),
    showError: vi.fn(),
  }),
}));

vi.mock('../../stores/sales', () => ({
  useSalesStore: () => ({ initialize: mockSalesInit }),
}));

vi.mock('../../stores/inventory', () => ({
  useInventoryStore: () => ({ initialize: mockInventoryInit }),
}));

vi.mock('../../stores/cashRegister', () => ({
  useCashRegisterStore: () => ({ syncFromBackend: mockCashSync }),
}));

import {
  addToSyncQueue,
  processSyncQueue,
  getQueueSize,
  getPendingSales,
  getPendingMovements,
  sanitizeUuidValue,
  type TransactionType,
} from '../../data/syncQueue';

function makeValidSalePayload(storeId: string, overrides: Record<string, any> = {}) {
  return {
    id: SALE_UUID_1,
    local_id: SALE_UUID_1,
    store_id: storeId,
    payment_method: 'efectivo',
    total: 5000,
    amount_received: 5000,
    items: [
      {
        product_id: PROD_1,
        product_name: 'Arroz 1kg',
        quantity: 1,
        unit_price: 5000,
        subtotal: 5000,
      },
    ],
    ...overrides,
  };
}

describe('syncQueue & Offline F5 Guards (SDD-012 v3.1.0 / SDD-028)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    storesState.sync_queue.clear();
    storesState.dead_letter_queue.clear();
    storesState.corrupted_items.clear();
    vi.clearAllMocks();

    (globalThis as any).indexedDB = {};
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });

    const authStore = useAuthStore();
    authStore.currentUser = {
      id: 'user-1',
      name: 'Admin',
      type: 'admin',
      storeId: STORE_A,
    } as any;

    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'valid-token' } },
      error: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sanea p_idempotency_key legado con prefijo offline-<uuid> a UUID puro al sincronizar', async () => {
    expect(sanitizeUuidValue(`offline-${SALE_UUID_1}`)).toBe(SALE_UUID_1);

    storesState.sync_queue.set('q-legacy-1', {
      id: 'q-legacy-1',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A, {
        local_id: `offline-${SALE_UUID_1}`,
        idempotency_key: `offline-${SALE_UUID_1}`,
      }),
      timestamp: 1000,
      retryCount: 0,
    });

    mockRpc.mockResolvedValueOnce({
      data: { success: true, data: { sale_id: 'srv-1', ticket_number: 10 } },
      error: null,
    });

    await processSyncQueue();

    expect(mockRpc).toHaveBeenCalledTimes(1);
    const [, rpcPayload] = mockRpc.mock.calls[0];
    expect(rpcPayload.p_idempotency_key).toBe(SALE_UUID_1);
    expect(rpcPayload.p_local_id).toBe(SALE_UUID_1);
    expect(storesState.sync_queue.size).toBe(0);
  });

  it('cuarentena ítems { __encrypted: true } legados en corrupted_items sin bloquear getPendingSales, getPendingMovements ni processSyncQueue', async () => {
    storesState.sync_queue.set('q-enc-legacy', {
      id: 'q-enc-legacy',
      type: 'CREATE_SALE',
      payload: { __encrypted: true, cipherText: [1, 2, 3], iv: [4, 5, 6] },
      timestamp: 900,
      retryCount: 0,
    });
    storesState.sync_queue.set('q-valid', {
      id: 'q-valid',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A),
      timestamp: 1000,
      retryCount: 0,
    });

    const pending = await getPendingSales();
    expect(pending).toHaveLength(1);
    expect(storesState.corrupted_items.get('q-enc-legacy')?.reason).toBe('UNREADABLE_LEGACY_ENCRYPTED_ITEM');

    // Re-insertar cifrado para probar getPendingMovements y processSyncQueue
    storesState.corrupted_items.clear();
    storesState.sync_queue.set('q-enc-legacy', {
      id: 'q-enc-legacy',
      type: 'CREATE_SALE',
      payload: { __encrypted: true, cipherText: [1, 2, 3], iv: [4, 5, 6] },
      timestamp: 900,
      retryCount: 0,
    });

    const movements = await getPendingMovements();
    expect(movements).toHaveLength(1);
    expect(storesState.corrupted_items.get('q-enc-legacy')?.reason).toBe('UNREADABLE_LEGACY_ENCRYPTED_ITEM');

    storesState.corrupted_items.clear();
    storesState.sync_queue.set('q-enc-legacy', {
      id: 'q-enc-legacy',
      type: 'CREATE_SALE',
      payload: { __encrypted: true, cipherText: [1, 2, 3], iv: [4, 5, 6] },
      timestamp: 900,
      retryCount: 0,
    });

    mockRpc.mockResolvedValueOnce({
      data: { success: true, data: { sale_id: 'srv-2', ticket_number: 11 } },
      error: null,
    });

    await processSyncQueue();
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(storesState.corrupted_items.get('q-enc-legacy')?.reason).toBe('UNREADABLE_LEGACY_ENCRYPTED_ITEM');
    expect(storesState.sync_queue.size).toBe(0);
  });

  it('aísla estrictamente lectura, conteo y drenado por store_id (POL-AUTH-01)', async () => {
    storesState.sync_queue.set('q-store-a', {
      id: 'q-store-a',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A),
      timestamp: 1000,
      retryCount: 0,
    });
    storesState.sync_queue.set('q-store-b', {
      id: 'q-store-b',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_B, { id: SALE_UUID_2, local_id: SALE_UUID_2 }),
      timestamp: 1001,
      retryCount: 0,
    });

    expect(await getQueueSize()).toBe(1);
    expect(await getPendingSales()).toHaveLength(1);

    mockRpc.mockResolvedValueOnce({
      data: { success: true, data: { sale_id: 'srv-a', ticket_number: 12 } },
      error: null,
    });

    await processSyncQueue();
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(storesState.sync_queue.has('q-store-a')).toBe(false);
    expect(storesState.sync_queue.has('q-store-b')).toBe(true);
  });

  it('no cifra con sessionCryptoKey y sobrevive sin llave en RAM', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const added = await addToSyncQueue('CREATE_SALE', makeValidSalePayload(STORE_A));
    expect(added).toBe(true);
    const stored = Array.from(storesState.sync_queue.values())[0];
    expect(stored.payload.__encrypted).toBeUndefined();
    expect(stored.payload.store_id).toBe(STORE_A);
  });

  it('aplica candado single-flight y secuencia post-sync (drenado -> invalidateAll -> stores -> toast)', async () => {
    const callOrder: string[] = [];
    mockInvalidateAll.mockImplementation(() => callOrder.push('invalidateAll'));
    mockSalesInit.mockImplementation(async () => {
      callOrder.push('salesInit');
    });
    mockShowSuccess.mockImplementation(() => callOrder.push('toast'));

    storesState.sync_queue.set('q-1', {
      id: 'q-1',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A),
      timestamp: 1000,
      retryCount: 0,
    });

    let resolveRpc!: (val: any) => void;
    mockRpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRpc = resolve;
        })
    );

    const p1 = processSyncQueue();
    const p2 = processSyncQueue();

    await vi.waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(1));
    resolveRpc({ data: { success: true, data: { sale_id: 'srv-sf', ticket_number: 1 } }, error: null });
    await Promise.all([p1, p2]);

    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(callOrder[0]).toBe('invalidateAll');
    expect(callOrder).toContain('salesInit');
    expect(callOrder[callOrder.length - 1]).toBe('toast');
    expect(mockShowSuccess).toHaveBeenCalledWith('1 venta sincronizada');
  });

  it('programa backoff exponencial (2s -> 6s -> 15s) ante error de transporte', async () => {
    vi.useFakeTimers();

    storesState.sync_queue.set('q-backoff', {
      id: 'q-backoff',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A),
      timestamp: 1000,
      retryCount: 0,
    });

    mockRpc
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ data: { success: true, data: { sale_id: 'srv-ok' } }, error: null });

    await processSyncQueue();
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(storesState.sync_queue.get('q-backoff')?.retryCount).toBe(1);

    await vi.advanceTimersByTimeAsync(2000);
    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(storesState.sync_queue.get('q-backoff')?.retryCount).toBe(2);

    await vi.advanceTimersByTimeAsync(6000);
    expect(mockRpc).toHaveBeenCalledTimes(3);
    expect(storesState.sync_queue.size).toBe(0);
  });

  it('transiciona a PausadaPorAuth ante 401/JWT expired y ante pase expirado (403/42501/STORE_ACCESS_DENIED/PASS_EXPIRED_CALENDAR/AUTH_EXPIRED) sin incrementar retryCount ni mover a DLQ', async () => {
    const authEventSpy = vi.fn();
    window.addEventListener('sync:auth_required', authEventSpy);

    const authCases = [
      { message: 'JWT expired', code: 'PGRST301', status: 401 },
      { message: 'PASS_EXPIRED_CALENDAR', code: '42501', status: 403 },
      { message: 'STORE_ACCESS_DENIED', code: 'STORE_ACCESS_DENIED', status: 403 },
      { message: 'AUTH_EXPIRED', code: 'AUTH_EXPIRED', status: 401 },
    ];

    for (const authCase of authCases) {
      storesState.sync_queue.clear();
      storesState.dead_letter_queue.clear();
      storesState.sync_queue.set('q-auth', {
        id: 'q-auth',
        type: 'CREATE_SALE',
        payload: makeValidSalePayload(STORE_A),
        timestamp: 1000,
        retryCount: 0,
      });

      mockRpc.mockResolvedValueOnce({ data: null, error: authCase });
      await processSyncQueue();

      expect(storesState.sync_queue.get('q-auth')?.retryCount).toBe(0);
      expect(storesState.dead_letter_queue.size).toBe(0);
    }

    expect(authEventSpy).toHaveBeenCalledTimes(authCases.length);
    window.removeEventListener('sync:auth_required', authEventSpy);
  });

  it('mueve INSUFFICIENT_STOCK (4xx negocio) a DLQ inmediato sin gastar reintentos y continúa con la cola', async () => {
    storesState.sync_queue.set('q-stock-fail', {
      id: 'q-stock-fail',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A),
      timestamp: 1000,
      retryCount: 0,
    });
    storesState.sync_queue.set('q-next-ok', {
      id: 'q-next-ok',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A, { id: SALE_UUID_2, local_id: SALE_UUID_2 }),
      timestamp: 1001,
      retryCount: 0,
    });

    mockRpc
      .mockResolvedValueOnce({
        data: { success: false, code: 'INSUFFICIENT_STOCK', error: 'Stock insuficiente' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { success: true, data: { sale_id: 'srv-next' } },
        error: null,
      });

    await processSyncQueue();

    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(storesState.dead_letter_queue.has('q-stock-fail')).toBe(true);
    expect(storesState.sync_queue.size).toBe(0);
  });

  it('aplica candados tras F5 offline (turno > 24h y cambio de día sin turno nocturno)', () => {
    expect(
      getOfflineCheckoutLockReason({
        isOnline: false,
        isAdmin: false,
        isCashOpen: true,
        isStaleSession: true,
        lastApprovedAt: '2026-12-07T14:00:00.000Z',
        now: new Date('2026-12-07T16:00:00.000Z'),
      })
    ).toContain('caducado');

    // Cambio de día sin caja abierta -> bloqueado
    expect(
      getOfflineCheckoutLockReason({
        isOnline: false,
        isAdmin: false,
        isCashOpen: false,
        isStaleSession: false,
        lastApprovedAt: '2026-12-06T20:00:00.000Z',
        now: new Date('2026-12-07T15:00:00.000Z'),
      })
    ).toContain('cambió de fecha');

    // Cambio de día con turno nocturno abierto < 24h -> permitido
    expect(
      getOfflineCheckoutLockReason({
        isOnline: false,
        isAdmin: false,
        isCashOpen: true,
        isStaleSession: false,
        lastApprovedAt: '2026-12-07T02:00:00.000Z', // 2026-12-06 21:00 Bogota
        now: new Date('2026-12-07T06:00:00.000Z'), // 2026-12-07 01:00 Bogota
      })
    ).toBeNull();
  });

  it('rechaza tipos offline no soportados y sella idempotency_key/local_id una sola vez al encolar', async () => {
    // Modo offline: evita disparar processSyncQueue (fire-and-forget) tras encolar
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });

    const rejected = await addToSyncQueue('CREATE_CLIENT' as unknown as TransactionType, makeValidSalePayload(STORE_A));
    expect(rejected).toBe(false);
    expect(storesState.sync_queue.size).toBe(0);

    const added = await addToSyncQueue('CREATE_SALE', makeValidSalePayload(STORE_A));
    expect(added).toBe(true);
    expect(storesState.sync_queue.size).toBe(1);

    const stored = Array.from(storesState.sync_queue.values())[0];
    expect(sanitizeUuidValue(stored.payload.idempotency_key)).toBe(SALE_UUID_1);
    expect(stored.payload.local_id).toBe(SALE_UUID_1);
    expect(sanitizeUuidValue(stored.id)).not.toBeNull();
  });

  it('cuarentena en corrupted_items los tipos legacy distintos de CREATE_SALE sin llamar al RPC ni mostrar toast', async () => {
    storesState.sync_queue.set('q-legacy-client', {
      id: 'q-legacy-client',
      type: 'CREATE_CLIENT',
      payload: makeValidSalePayload(STORE_A),
      timestamp: 950,
      retryCount: 0,
    });
    storesState.sync_queue.set('q-legacy-movement', {
      id: 'q-legacy-movement',
      type: 'CREATE_MOVEMENT',
      payload: makeValidSalePayload(STORE_A),
      timestamp: 960,
      retryCount: 0,
    });

    await processSyncQueue();

    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockShowSuccess).not.toHaveBeenCalled();
    expect(storesState.sync_queue.size).toBe(0);
    expect(storesState.corrupted_items.get('q-legacy-client')?.reason).toBe('Unsupported offline transaction type');
    expect(storesState.corrupted_items.get('q-legacy-movement')?.reason).toBe('Unsupported offline transaction type');
  });

  it('mantiene p_idempotency_key/p_local_id idénticos en reintentos y mueve a DLQ un ítem sin UUID determinista', async () => {
    storesState.sync_queue.set('q-retry', {
      id: 'q-retry',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A),
      timestamp: 1000,
      retryCount: 0,
    });

    mockRpc
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ data: { success: true, data: { sale_id: 'srv-retry' } }, error: null });

    await processSyncQueue();
    await processSyncQueue();
    await processSyncQueue();

    expect(mockRpc).toHaveBeenCalledTimes(3);
    const [, firstPayload] = mockRpc.mock.calls[0];
    const [, secondPayload] = mockRpc.mock.calls[1];
    const [, thirdPayload] = mockRpc.mock.calls[2];
    expect(secondPayload.p_idempotency_key).toBe(firstPayload.p_idempotency_key);
    expect(thirdPayload.p_idempotency_key).toBe(firstPayload.p_idempotency_key);
    expect(secondPayload.p_local_id).toBe(firstPayload.p_local_id);
    expect(thirdPayload.p_local_id).toBe(firstPayload.p_local_id);
    expect(storesState.sync_queue.size).toBe(0);

    // Ítem legacy sin UUID válido ni en payload ni en item.id -> DLQ inmediato sin invocar el RPC
    mockRpc.mockClear();
    storesState.sync_queue.clear();
    storesState.dead_letter_queue.clear();
    // La clave del Map replica el keyPath 'id' del store real (IndexedDB keyPath: 'id')
    storesState.sync_queue.set('legacy-non-uuid', {
      id: 'legacy-non-uuid',
      type: 'CREATE_SALE',
      payload: makeValidSalePayload(STORE_A, { id: 'bad-payload-id', local_id: 'bad-id' }),
      timestamp: 1000,
      retryCount: 0,
    });

    await processSyncQueue();

    expect(mockRpc).not.toHaveBeenCalled();
    expect(storesState.dead_letter_queue.get('legacy-non-uuid')?.error).toContain('INVALID_OFFLINE_IDEMPOTENCY_KEY');
    expect(storesState.sync_queue.size).toBe(0);
  });
});
