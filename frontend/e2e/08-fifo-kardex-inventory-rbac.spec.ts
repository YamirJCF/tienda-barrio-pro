import crypto from 'node:crypto';
import { test, expect } from './fixtures/walls';
import { loginAsEmployee } from './fixtures/auth';
import { E2E_CONFIG, resetE2ETransactionalState } from '../../scripts/e2e/seed-e2e-local.mjs';

async function adminHeaders() {
  const loginRes = await fetch(`${E2E_CONFIG.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: E2E_CONFIG.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: E2E_CONFIG.adminEmail,
      password: E2E_CONFIG.adminPassword,
    }),
  });
  if (!loginRes.ok) {
    throw new Error(`Admin login failed (${loginRes.status}): ${await loginRes.text()}`);
  }
  const { access_token: token, user } = await loginRes.json();
  const profileRes = await fetch(
    `${E2E_CONFIG.supabaseUrl}/rest/v1/admin_profiles?id=eq.${user.id}&select=store_id`,
    {
      headers: {
        apikey: E2E_CONFIG.anonKey,
        Authorization: `Bearer ${token}`,
      },
    }
  );
  if (!profileRes.ok) {
    throw new Error(`Admin profile lookup failed (${profileRes.status}): ${await profileRes.text()}`);
  }
  const profiles = await profileRes.json();
  const storeId = profiles[0]?.store_id;
  if (!storeId) {
    throw new Error('Admin store_id not found');
  }
  return {
    storeId,
    adminUserId: user.id as string,
    headers: {
      apikey: E2E_CONFIG.anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
}

async function callAdminRpc(
  headers: Record<string, string>,
  rpcName: string,
  payload: Record<string, unknown>
) {
  const res = await fetch(`${E2E_CONFIG.supabaseUrl}/rest/v1/rpc/${rpcName}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`RPC ${rpcName} failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

async function setupFifoMultiBatchScenario() {
  const { storeId, adminUserId, headers } = await adminHeaders();
  const arroz = E2E_CONFIG.products[0];
  const arrozId = arroz.id;
  const deductQty = arroz.current_stock - 2;

  // 1. Reducir Lote 1 (sembrado con 20 uds a costo 3.200) a exactamente 2 unidades
  await callAdminRpc(headers, 'rpc_registrar_salida_logistica', {
    p_product_id: arrozId,
    p_movement_type: 'merma',
    p_quantity: deductQty,
    p_reason: 'Ajuste E2E Lote 1 a 2 unidades',
    p_direction: 'negative',
    p_supplier_id: null,
    p_batch_id: null,
  });

  // 2. Ingresar Lote 2 más reciente (5 unidades a costo diferenciado 3.800)
  await callAdminRpc(headers, 'rpc_registrar_entrada', {
    p_product_id: arrozId,
    p_quantity: 5,
    p_purchase_price: 3800,
    p_sale_price: arroz.price,
    p_reason: 'Entrada Lote 2 E2E',
    p_supplier_id: null,
    p_payment_type: null,
    p_invoice_reference: null,
    p_reference_invoice_id: null,
  });

  // 3. Abrir turno de caja y ejecutar venta FIFO de 3 unidades (agota Lote 1 [2] y toma 1 de Lote 2 [5 -> 4])
  await callAdminRpc(headers, 'abrir_caja', {
    p_store_id: storeId,
    p_employee_id: adminUserId,
    p_opening_balance: 50000,
  });

  await callAdminRpc(headers, 'rpc_procesar_venta_v3', {
    p_store_id: storeId,
    p_client_id: null,
    p_payment_method: 'efectivo',
    p_amount_received: arroz.price * 3,
    p_items: [{ product_id: arrozId, quantity: 3 }],
    p_idempotency_key: crypto.randomUUID(),
    p_local_id: crypto.randomUUID(),
    p_is_offline_sync: false,
    p_origin_session_id: null,
    p_sold_by: null,
    p_beneficiary_employee_id: null,
  });

  return { arrozId, initialQty: arroz.current_stock };
}

test.describe('08 - FIFO Multi-Lote, Kardex y RBAC Inventario/CxP', () => {
  test.beforeEach(async () => {
    await resetE2ETransactionalState();
  });

  test.afterAll(async () => {
    await resetE2ETransactionalState();
  });

  test('Caso 1: e2e_inv verifica FIFO multi-lote en Lotes/Kardex y es bloqueado en Proveedores/CxP', async ({
    page,
    walls,
  }) => {
    const { arrozId, initialQty } = await setupFifoMultiBatchScenario();

    await loginAsEmployee(page, 'e2e_inv', '1234');

    // Navegar a Inventario y abrir pestaña Lotes de Arroz E2E 1kg
    await page.goto('/#/inventory');
    await expect(page).toHaveURL(/#\/inventory$/);

    const batchesBtn = page.locator(`[data-testid="card-btn-batches-${arrozId}"]`);
    await expect(batchesBtn).toBeVisible({ timeout: 10000 });
    await batchesBtn.click();

    await expect(page.locator('[data-testid="ficha-tab-batches"]')).toHaveAttribute(
      'aria-selected',
      'true'
    );

    // En vista "Todos" deben verse Lote 2 (4 / 5 a costo $ 3.800) y Lote 1 agotado (0 / 20 a costo $ 3.200)
    const exhaustedBatchRegex = new RegExp(`0\\s*\\/\\s*${initialQty}`);
    await expect(page.getByText(/4\s*\/\s*5/)).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/3[.,]800/).first()).toBeVisible();
    await expect(page.getByText(exhaustedBatchRegex)).toBeVisible();
    await expect(page.getByText(/3[.,]200/)).toBeVisible();

    // Validar filtros Activos vs Agotados
    await page.getByRole('button', { name: 'Activos', exact: true }).click();
    await expect(page.getByText(/4\s*\/\s*5/)).toBeVisible();
    await expect(page.getByText(exhaustedBatchRegex)).toHaveCount(0);

    await page.getByRole('button', { name: 'Agotados', exact: true }).click();
    await expect(page.getByText(exhaustedBatchRegex)).toBeVisible();
    await expect(page.getByText(/4\s*\/\s*5/)).toHaveCount(0);

    // Cambiar a pestaña Historial (Kardex) y verificar salida de venta (-3) y entrada (+5)
    await page.locator('[data-testid="ficha-tab-kardex"]').click();
    await expect(page.locator('[data-testid="ficha-tab-kardex"]')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(page.getByText('Venta POS').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('-3', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Entrada de Mercancía').first()).toBeVisible();
    await expect(page.getByText('+5', { exact: true }).first()).toBeVisible();

    // Frontera RBAC: e2e_inv no es Admin -> /#/suppliers y /#/payables redirigen limpiamente a /#/
    for (const restrictedRoute of ['/#/suppliers', '/#/payables']) {
      await page.goto(restrictedRoute);
      await expect(page).toHaveURL(/#\/$/, { timeout: 10000 });
    }

    await walls.assertMobileLayoutAndTheme();
  });

  test('Caso 2: e2e_basic tiene bloqueados Inventario, Stock, Conteo y Proveedores/CxP', async ({
    page,
    walls,
  }) => {
    await loginAsEmployee(page, 'e2e_basic', '1234');

    // No debe haber enlaces visibles hacia módulos restringidos
    await expect(
      page.locator(
        'a[href*="/inventory"], a[href*="/stock-entry"], a[href*="/inventory-count"], a[href*="/suppliers"], a[href*="/payables"]'
      )
    ).toHaveCount(0);

    // Acceso directo por URL a Inventario, Stock, Conteo y CxP redirige limpiamente a /#/
    for (const restrictedRoute of [
      '/#/inventory',
      '/#/stock-entry',
      '/#/inventory-count',
      '/#/suppliers',
      '/#/payables',
    ]) {
      await page.goto(restrictedRoute);
      await expect(page).toHaveURL(/#\/$/, { timeout: 10000 });
    }

    await walls.assertMobileLayoutAndTheme();
  });
});
