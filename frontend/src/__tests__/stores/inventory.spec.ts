/**
 * Tests para Inventory Store
 * WO-005: Setup Testing
 *
 * Cubre:
 * - addProduct: genera ID único
 * - updateStock: rechaza stock negativo (T-001)
 * - getProductByPLU: encuentra producto
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useInventoryStore } from '../../stores/inventory';
import { useAuthStore } from '../../stores/auth';
import { systemCacheManager } from '../../services/systemCacheManager';
import { Decimal } from 'decimal.js';

let mockIdCounter = 1;
vi.mock('../../data/repositories/productRepository', () => ({
  productRepository: {
    create: vi.fn(async (data) => ({
      ...data,
      id: `prod-${mockIdCounter++}`,
      createdAt: data.createdAt || new Date().toISOString(),
      updatedAt: data.updatedAt || new Date().toISOString(),
    })),
    registerEntry: vi.fn(async () => true),
    registerExit: vi.fn(async () => true),
    getAll: vi.fn(async () => []),
    updateCatalog: vi.fn(async (params) => ({
      success: true,
      data: {
        product_id: params.id,
        name: params.name,
        price: params.price,
      }
    })),
  },
  productMapper: {
    toDomain: vi.fn((r) => r),
    toPersistence: vi.fn((r) => r),
  },
  // PLAN_DECISION_3: export requerido por stores/inventory (registro de lookup local)
  registerLocalProductLookup: vi.fn(),
}));

describe('Inventory Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockIdCounter = 1;
    const authStore = useAuthStore();
    authStore.currentUser = {
      id: 'usr-1',
      storeId: '11111111-1111-4111-8111-111111111111',
      name: 'Admin',
      type: 'admin',
      permissions: { canManageInventory: true }
    } as any;
  });

  describe('addProduct', () => {
    it('genera ID único', async () => {
      const store = useInventoryStore();

      const product1 = await store.addProduct({
        storeId: 'store-1',
        name: 'Arroz',
        price: new Decimal(3500),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(100),
        minStock: 10,
      });

      const product2 = await store.addProduct({
        storeId: 'store-1',
        name: 'Azúcar',
        price: new Decimal(2500),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(50),
        minStock: 5,
      });

      expect(product1?.id).toBeDefined();
      expect(product2?.id).toBeDefined();
      expect(product1?.id).not.toBe(product2?.id);
    });

    it('aplica redondeo híbrido 50 al precio', async () => {
      const store = useInventoryStore();

      // 3523 debería redondearse a 3500 (resto 23 <= 25)
      const product = await store.addProduct({
        storeId: 'store-1',
        name: 'Papa',
        price: new Decimal(3523),
        isWeighable: true,
        measurementUnit: 'kg',
        stock: new Decimal(50),
        minStock: 10,
      });

      expect(product?.price.toNumber()).toBe(3500);
    });

    it('asigna timestamps createdAt y updatedAt', async () => {
      const store = useInventoryStore();

      const product = await store.addProduct({
        storeId: 'store-1',
        name: 'Leche',
        price: new Decimal(5000),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(20),
        minStock: 5,
      });

      expect(product?.createdAt).toBeDefined();
      expect(product?.updatedAt).toBeDefined();
      expect(product?.createdAt).toBe(product?.updatedAt);
    });
  });

  describe('updateStock (T-001)', () => {
    it('permite reducir stock mientras sea positivo', async () => {
      const store = useInventoryStore();

      const product = await store.addProduct({
        storeId: 'store-1',
        name: 'Aceite',
        price: new Decimal(10000),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(10),
        minStock: 2,
      });

      const result = store.updateStock(product!.id, -5);

      expect(result.success).toBe(true);
      expect(result.product?.stock.toNumber()).toBe(5);
    });

    it('RECHAZA stock negativo (T-001 Critical)', async () => {
      const store = useInventoryStore();

      const product = await store.addProduct({
        storeId: 'store-1',
        name: 'Huevos',
        price: new Decimal(15000),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(5),
        minStock: 2,
      });

      // Intentar reducir más de lo disponible
      const result = store.updateStock(product!.id, -10);

      expect(result.success).toBe(false);
      expect(result.error).toContain('Stock insuficiente');
      // Stock original no debe cambiar
      expect(store.getProductById(product!.id)?.stock.toNumber()).toBe(5);
    });

    it('permite incrementar stock sin límite', async () => {
      const store = useInventoryStore();

      const product = await store.addProduct({
        storeId: 'store-1',
        name: 'Pan',
        price: new Decimal(3000),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(10),
        minStock: 5,
      });

      const result = store.updateStock(product!.id, 1000);

      expect(result.success).toBe(true);
      expect(result.product?.stock.toNumber()).toBe(1010);
    });

    it('retorna error si producto no existe', () => {
      const store = useInventoryStore();

      const result = store.updateStock('non-existent', 10);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Producto no encontrado');
    });
  });

  describe('getProductByPLU', () => {
    it('encuentra producto por PLU exacto', async () => {
      const store = useInventoryStore();

      await store.addProduct({
        storeId: 'store-1',
        name: 'Coca Cola',
        plu: '7702004001',
        price: new Decimal(3500),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(50),
        minStock: 10,
      });

      const found = store.getProductByPLU('7702004001');

      expect(found).toBeDefined();
      expect(found?.name).toBe('Coca Cola');
    });

    it('retorna undefined si PLU no existe', () => {
      const store = useInventoryStore();

      const found = store.getProductByPLU('9999999999');

      expect(found).toBeUndefined();
    });

    it('busca solo por PLU, no parcial', async () => {
      const store = useInventoryStore();

      await store.addProduct({
        storeId: 'store-1',
        name: 'Producto Test',
        plu: '12345',
        price: new Decimal(1000),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(10),
        minStock: 1,
      });

      // Búsqueda parcial NO debe encontrar
      const found = store.getProductByPLU('123');

      expect(found).toBeUndefined();
    });
  });

  describe('updateProduct (Escudos 1 y 2 - SDD-028 v2.0.0)', () => {
    it('desacopla el vector de catálogo y no muta current_stock (Deuda D-7)', async () => {
      const store = useInventoryStore();
      const created = await store.addProduct({
        name: 'Arroz Diana',
        price: new Decimal(3500),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(50),
        minStock: 5,
        storeId: '11111111-1111-4111-8111-111111111111'
      });

      const updated = await store.updateProduct(
        created!.id,
        { name: 'Arroz Diana Especial', brand: 'Diana Premium', price: new Decimal(4000) },
        { expectedOldPrice: 3500, expectedName: 'Arroz Diana' }
      );

      expect(updated?.name).toBe('Arroz Diana Especial');
      expect(updated?.brand).toBe('Diana Premium');
      expect(updated?.price.toNumber()).toBe(4000);
      expect(updated?.stock.toNumber()).toBe(50); // Stock intacto
    });

    it('lanza error y purga memoria cuando el backend bloquea por concurrencia (Escudo 2)', async () => {
      const { productRepository } = await import('../../data/repositories/productRepository');
      (productRepository.updateCatalog as any).mockResolvedValueOnce({
        success: false,
        code: 'CONCURRENT_MUTATION_BLOCKED',
        error: 'Operación bloqueada. Modificado concurrentemente.'
      });

      const store = useInventoryStore();
      const created = await store.addProduct({
        name: 'Aceite',
        price: new Decimal(8000),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(10),
        minStock: 2,
        storeId: '11111111-1111-4111-8111-111111111111'
      });

      await expect(
        store.updateProduct(
          created!.id,
          { price: new Decimal(8500) },
          { expectedOldPrice: 7000, expectedName: 'Aceite' }
        )
      ).rejects.toThrow('Operación bloqueada. Modificado concurrentemente.');
    });

    it('lanza error cuando el backend bloquea por cooldown (Escudo 1)', async () => {
      const { productRepository } = await import('../../data/repositories/productRepository');
      (productRepository.updateCatalog as any).mockResolvedValueOnce({
        success: false,
        code: 'MUTATION_COOLDOWN_ACTIVE',
        error: 'Operación bloqueada temporalmente por cooldown.'
      });

      const store = useInventoryStore();
      const created = await store.addProduct({
        name: 'Leche',
        price: new Decimal(3000),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(20),
        minStock: 5,
        storeId: '11111111-1111-4111-8111-111111111111'
      });

      await expect(
        store.updateProduct(
          created!.id,
          { price: new Decimal(3200) },
          { expectedOldPrice: 3000, expectedName: 'Leche' }
        )
      ).rejects.toThrow('Operación bloqueada temporalmente por cooldown.');
    });

    it('propaga code e invalida caché cuando updateCatalog lanza excepción CONCURRENT_MUTATION_BLOCKED', async () => {
      const { productRepository } = await import('../../data/repositories/productRepository');
      const { systemCacheManager } = await import('../../services/systemCacheManager');
      const invalidateSpy = vi.spyOn(systemCacheManager, 'invalidate');
      const thrown: any = new Error('CONCURRENT_MUTATION_BLOCKED: Operación bloqueada.');
      thrown.code = 'CONCURRENT_MUTATION_BLOCKED';
      (productRepository.updateCatalog as any).mockRejectedValueOnce(thrown);

      const store = useInventoryStore();
      const created = await store.addProduct({
        name: 'Arroz',
        price: new Decimal(4000),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(10),
        minStock: 2,
        storeId: '11111111-1111-4111-8111-111111111111'
      });

      await expect(
        store.updateProduct(
          created!.id,
          { price: new Decimal(4500) },
          { expectedOldPrice: 3800, expectedName: 'Arroz' }
        )
      ).rejects.toMatchObject({
        code: 'CONCURRENT_MUTATION_BLOCKED',
        message: 'CONCURRENT_MUTATION_BLOCKED: Operación bloqueada.'
      });
      expect(invalidateSpy).toHaveBeenCalledWith(`product:${created!.id}`);
    });

    it('propaga code e invalida caché cuando updateCatalog lanza excepción MUTATION_COOLDOWN_ACTIVE', async () => {
      const { productRepository } = await import('../../data/repositories/productRepository');
      const { systemCacheManager } = await import('../../services/systemCacheManager');
      const invalidateSpy = vi.spyOn(systemCacheManager, 'invalidate');
      const thrown: any = new Error('MUTATION_COOLDOWN_ACTIVE: Cooldown activo.');
      thrown.code = 'MUTATION_COOLDOWN_ACTIVE';
      (productRepository.updateCatalog as any).mockRejectedValueOnce(thrown);

      const store = useInventoryStore();
      const created = await store.addProduct({
        name: 'Azúcar',
        price: new Decimal(3500),
        isWeighable: false,
        measurementUnit: 'un',
        stock: new Decimal(15),
        minStock: 3,
        storeId: '11111111-1111-4111-8111-111111111111'
      });

      await expect(
        store.updateProduct(
          created!.id,
          { price: new Decimal(3700) },
          { expectedOldPrice: 3500, expectedName: 'Azúcar' }
        )
      ).rejects.toMatchObject({
        code: 'MUTATION_COOLDOWN_ACTIVE',
        message: 'MUTATION_COOLDOWN_ACTIVE: Cooldown activo.'
      });
      expect(invalidateSpy).toHaveBeenCalledWith(`product:${created!.id}`);
    });
  });

  describe('fetchProducts cache revalidation', () => {
    it('debe forzar forceFresh: true en systemCacheManager.fetchSWR al revalidar inventario', async () => {
      const store = useInventoryStore();
      const swrSpy = vi.spyOn(systemCacheManager, 'fetchSWR');

      await store.fetchProducts('11111111-1111-4111-8111-111111111111');

      expect(swrSpy).toHaveBeenCalledWith(
        'products:11111111-1111-4111-8111-111111111111',
        expect.any(Function),
        expect.objectContaining({ forceFresh: true })
      );
      swrSpy.mockRestore();
    });
  });
});
