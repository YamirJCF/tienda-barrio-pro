import crypto from 'node:crypto';
import { test, expect } from './fixtures/walls';
import { loginAsEmployee } from './fixtures/auth';
import { E2E_CONFIG, resetE2ETransactionalState } from '../../scripts/e2e/seed-e2e-local.mjs';

async function setupOpenShiftAndCashSale() {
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
  const headers = {
    apikey: E2E_CONFIG.anonKey,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const profileRes = await fetch(
    `${E2E_CONFIG.supabaseUrl}/rest/v1/admin_profiles?id=eq.${user.id}&select=store_id`,
    { headers }
  );
  if (!profileRes.ok) {
    throw new Error(`Admin profile lookup failed (${profileRes.status}): ${await profileRes.text()}`);
  }
  const profiles = await profileRes.json();
  const storeId = profiles[0]?.store_id;
  if (!storeId) {
    throw new Error('Admin store_id not found');
  }

  const openRes = await fetch(`${E2E_CONFIG.supabaseUrl}/rest/v1/rpc/abrir_caja`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      p_store_id: storeId,
      p_employee_id: user.id,
      p_opening_balance: 50000,
    }),
  });
  if (!openRes.ok) {
    throw new Error(`abrir_caja failed (${openRes.status}): ${await openRes.text()}`);
  }

  const arroz = E2E_CONFIG.products[0];
  const saleRes = await fetch(`${E2E_CONFIG.supabaseUrl}/rest/v1/rpc/rpc_procesar_venta_v3`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      p_store_id: storeId,
      p_client_id: null,
      p_payment_method: 'efectivo',
      p_amount_received: arroz.price,
      p_items: [{ product_id: arroz.id, quantity: 1 }],
      p_idempotency_key: crypto.randomUUID(),
      p_local_id: crypto.randomUUID(),
      p_is_offline_sync: false,
      p_origin_session_id: null,
      p_sold_by: null,
      p_beneficiary_employee_id: null,
    }),
  });
  if (!saleRes.ok) {
    throw new Error(`rpc_procesar_venta_v3 failed (${saleRes.status}): ${await saleRes.text()}`);
  }

  return { productName: arroz.name };
}

test.describe('09 - Reembolsos, Reportes Financieros e Historiales RBAC', () => {
  test.beforeEach(async () => {
    await resetE2ETransactionalState();
  });

  test.afterAll(async () => {
    await resetE2ETransactionalState();
  });

  test('Caso 1: e2e_refund busca venta, procesa reembolso de ítem y es bloqueado en reportes/historiales Admin-only', async ({
    page,
    walls,
  }) => {
    const { productName } = await setupOpenShiftAndCashSale();

    await loginAsEmployee(page, 'e2e_refund', '1234');

    // Navegar a POS y abrir modal de Reembolsos
    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);

    const refundsBtn = page.locator('[data-testid="pos-refunds-btn"]');
    await expect(refundsBtn).toBeVisible({ timeout: 10000 });
    await refundsBtn.click();

    // Buscar la venta de Arroz E2E 1kg y seleccionar Reembolsar
    const searchInput = page.getByPlaceholder('Ticket #, producto o código...');
    await expect(searchInput).toBeVisible({ timeout: 10000 });
    await searchInput.fill('Arroz');
    await searchInput.press('Enter');

    await expect(page.getByText(productName).first()).toBeVisible({ timeout: 10000 });
    const itemRefundBtn = page.getByRole('button', { name: 'Reembolsar', exact: true }).first();
    await expect(itemRefundBtn).toBeVisible();
    await itemRefundBtn.click();

    // Confirmar reembolso con motivo válido (>= 5 caracteres)
    const reasonInput = page.getByPlaceholder('Ej: Empaque abierto, cambio de referencia...');
    await expect(reasonInput).toBeVisible();
    await reasonInput.fill('Devolución E2E empaque');

    const confirmBtn = page.locator('[data-testid="refund-confirm-btn"]');
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();

    // Confirmación visual en toast y cierre automático del modal
    await expect(page.getByText(/Reembolso aprobado por/)).toBeVisible({ timeout: 10000 });
    await expect(confirmBtn).toHaveCount(0);

    // Reabrir modal y verificar estado actualizado del ítem (Reembolsado / deshabilitado)
    await refundsBtn.click();
    await expect(searchInput).toBeVisible({ timeout: 10000 });
    await searchInput.fill('Arroz');
    await searchInput.press('Enter');
    const refundedBadgeBtn = page.getByRole('button', { name: 'Reembolsado', exact: true }).first();
    await expect(refundedBadgeBtn).toBeVisible({ timeout: 10000 });
    await expect(refundedBadgeBtn).toBeDisabled();

    // Cerrar modal con Escape antes de navegar a rutas restringidas
    await page.keyboard.press('Escape');

    // Frontera Admin-only: reportes financieros, historial y admin hub redirigen limpiamente a /#/
    for (const adminRoute of ['/#/reports', '/#/admin/financial-dashboard', '/#/history', '/#/admin']) {
      await page.goto(adminRoute);
      await expect(page).toHaveURL(/#\/$/, { timeout: 10000 });
    }

    await walls.assertMobileLayoutAndTheme();
  });

  test('Caso 2: e2e_basic tiene bloqueados reembolsos, reportes financieros e historiales Admin-only', async ({
    page,
    walls,
  }) => {
    await loginAsEmployee(page, 'e2e_basic', '1234');

    // No deben existir enlaces visibles hacia reportes, historiales o admin hub
    await expect(
      page.locator(
        'a[href*="/reports"], a[href*="/admin/financial-dashboard"], a[href*="/history"], a[href*="/admin"]'
      )
    ).toHaveCount(0);

    // Acceso directo a rutas Admin-only redirige limpiamente a /#/
    for (const adminRoute of ['/#/reports', '/#/admin/financial-dashboard', '/#/history', '/#/admin']) {
      await page.goto(adminRoute);
      await expect(page).toHaveURL(/#\/$/, { timeout: 10000 });
    }

    // En POS (aún con caja cerrada o abierta), el botón de Reembolsos no debe existir para e2e_basic
    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);
    await expect(page.locator('[data-testid="pos-refunds-btn"]')).toHaveCount(0);

    await walls.assertMobileLayoutAndTheme();
  });
});
