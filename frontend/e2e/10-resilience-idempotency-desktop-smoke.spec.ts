import { test, expect } from './fixtures/walls';
import { E2E_CONFIG, resetE2ETransactionalState } from '../../scripts/e2e/seed-e2e-local.mjs';

async function adminContextAndOpenShift(openingBalance = 50000) {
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
      p_opening_balance: openingBalance,
    }),
  });
  if (!openRes.ok) {
    throw new Error(`abrir_caja failed (${openRes.status}): ${await openRes.text()}`);
  }

  return { storeId, headers };
}

async function loginAsAdminUI(page: import('@playwright/test').Page) {
  await page.goto('/#/login');
  await page.getByPlaceholder('ej. admin@mitienda.com').fill(E2E_CONFIG.adminEmail);
  await page.getByRole('button', { name: /Continuar/i }).click();
  await page.getByPlaceholder('Ingresa tu contraseña').fill(E2E_CONFIG.adminPassword);
  await page.getByRole('button', { name: /^Ingresar$/i }).click();
  await expect(page).toHaveURL(/#\/$/, { timeout: 15000 });
}

async function addArrozToPosCart(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /Buscar/i }).click();
  await page.getByPlaceholder(/Buscar por nombre/i).fill('Arroz E2E');
  const productCard = page.getByTestId('pos-product-card').first();
  await expect(productCard).toBeVisible();
  await productCard.click();
  await expect(page.getByTestId('pos-cart-item')).toHaveCount(1);
}

test.describe('10 - Resiliencia, Idempotencia UI, Errores de Negocio y Smoke Desktop', () => {
  test.beforeEach(async () => {
    await resetE2ETransactionalState();
  });

  test.afterAll(async () => {
    await resetE2ETransactionalState();
  });

  test('Caso 1: doble clic inmediato en checkout-confirm-btn registra exactamente 1 venta (0 duplicados)', async ({
    page,
    walls,
  }) => {
    const { storeId, headers } = await adminContextAndOpenShift(50000);
    await loginAsAdminUI(page);

    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);

    await addArrozToPosCart(page);
    const cobrarBtn = page.getByRole('button', { name: /COBRAR/i });
    await expect(cobrarBtn).toBeEnabled();
    await cobrarBtn.click();

    const confirmBtn = page.locator('[data-testid="checkout-confirm-btn"]');
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.dblclick();

    await expect(confirmBtn).toHaveCount(0, { timeout: 10000 });
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(0, { timeout: 10000 });

    const salesRes = await fetch(
      `${E2E_CONFIG.supabaseUrl}/rest/v1/sales?store_id=eq.${storeId}&select=id,total`,
      { headers }
    );
    expect(salesRes.ok).toBe(true);
    const sales = await salesRes.json();
    expect(sales).toHaveLength(1);

    await walls.assertMobileLayoutAndTheme();
  });

  test('Caso 2: error de negocio controlado en español y recuperación tras caída breve de red', async ({
    page,
    context,
    walls,
  }) => {
    const { storeId, headers } = await adminContextAndOpenShift(10000);
    await loginAsAdminUI(page);

    // 1. Error de negocio controlado (gasto superior al efectivo en caja -> HTTP 400 P0001 en español)
    await page.goto('/#/cash-control');
    await expect(page).toHaveURL(/#\/cash-control$/);

    await page.locator('[data-test="tab-expenses"]').click();
    await page.locator('[data-test="btn-register-expense"]').click();

    const expenseModal = page.locator('[data-test="expense-create-modal"]');
    await expect(expenseModal).toBeVisible();
    await expenseModal.locator('input').first().fill('99999');
    await page.locator('#expense-description').fill('Gasto excedido E2E');

    walls.expectHttpError(400, 1);
    walls.expectConsoleError(/400 \(Bad Request\)/i, 1);
    walls.expectConsoleError(/INSUFFICIENT_CHANNEL_FUNDS/i, 1);
    await page.locator('[data-test="btn-confirm-expense"]').click();

    const submitError = page.locator('[data-test="expense-submit-error"]');
    await expect(submitError).toBeVisible({ timeout: 10000 });
    await expect(submitError).toContainText(/insuficiente|saldo|efectivo|caja|mayor/i);

    // Cerrar modal y pasar a POS
    await page.keyboard.press('Escape');
    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);

    await addArrozToPosCart(page);

    // 2. Caída breve de red y recuperación sin recargar
    await context.setOffline(true);
    await expect(page.locator('[data-testid="offline-banner"]')).toBeVisible({ timeout: 5000 });

    await context.setOffline(false);
    await expect(page.locator('[data-testid="offline-banner"]')).toHaveCount(0, { timeout: 5000 });

    // Completar venta normal tras recuperar conectividad
    const cobrarBtn = page.getByRole('button', { name: /COBRAR/i });
    await expect(cobrarBtn).toBeEnabled();
    await cobrarBtn.click();

    const confirmBtn = page.locator('[data-testid="checkout-confirm-btn"]');
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.click();

    await expect(confirmBtn).toHaveCount(0, { timeout: 10000 });
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(0, { timeout: 10000 });

    const salesRes = await fetch(
      `${E2E_CONFIG.supabaseUrl}/rest/v1/sales?store_id=eq.${storeId}&select=id`,
      { headers }
    );
    expect(salesRes.ok).toBe(true);
    const sales = await salesRes.json();
    expect(sales).toHaveLength(1);

    await walls.assertMobileLayoutAndTheme();
  });

  test('Caso 3: smoke desktop (1280x800) en POS y Control de Caja sin overflow horizontal', async ({
    page,
    walls,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await adminContextAndOpenShift(50000);
    await loginAsAdminUI(page);

    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);
    await expect(page.getByRole('button', { name: /Buscar/i })).toBeVisible({ timeout: 10000 });
    await walls.assertMobileLayoutAndTheme();

    await page.goto('/#/cash-control');
    await expect(page).toHaveURL(/#\/cash-control$/);
    await expect(page.locator('[data-testid="cash-closing-panel"]')).toBeVisible({ timeout: 10000 });
    await walls.assertMobileLayoutAndTheme();
  });
});
