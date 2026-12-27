import { test, expect } from './fixtures/walls';
import { loginAsEmployee } from './fixtures/auth';
import { E2E_CONFIG, resetE2ETransactionalState } from '../../scripts/e2e/seed-e2e-local.mjs';

async function getAdminAuthContext(): Promise<{ accessToken: string; storeId: string }> {
  const { supabaseUrl, anonKey, adminEmail, adminPassword } = E2E_CONFIG;
  const tokenRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  if (!tokenRes.ok) {
    throw new Error(`HTTP ${tokenRes.status} en login Admin helper: ${await tokenRes.text()}`);
  }
  const tokenData = await tokenRes.json();
  const accessToken = tokenData.access_token as string;
  const userId = tokenData.user?.id as string;

  const profileRes = await fetch(
    `${supabaseUrl}/rest/v1/admin_profiles?id=eq.${userId}&select=store_id&limit=1`,
    {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  if (!profileRes.ok) {
    throw new Error(`HTTP ${profileRes.status} leyendo admin_profiles: ${await profileRes.text()}`);
  }
  const profiles = await profileRes.json();
  const storeId = profiles?.[0]?.store_id as string;
  if (!storeId) {
    throw new Error('No se encontró store_id para Admin E2E.');
  }
  return { accessToken, storeId };
}

async function openCashShiftAsAdmin(openingBalance = 20000): Promise<{ accessToken: string; storeId: string }> {
  const { supabaseUrl, anonKey } = E2E_CONFIG;
  const { accessToken, storeId } = await getAdminAuthContext();

  const openRes = await fetch(`${supabaseUrl}/rest/v1/rpc/abrir_caja`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_store_id: storeId,
      p_employee_id: null,
      p_opening_balance: openingBalance,
    }),
  });
  if (!openRes.ok) {
    throw new Error(`HTTP ${openRes.status} en abrir_caja helper: ${await openRes.text()}`);
  }
  return { accessToken, storeId };
}

async function createClientAsAdmin(
  accessToken: string,
  storeId: string,
  client: { name: string; id_number: string; phone: string },
): Promise<void> {
  const { supabaseUrl, anonKey } = E2E_CONFIG;
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/rpc_crear_cliente_fiado`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_store_id: storeId,
      p_name: client.name,
      p_id_number: client.id_number,
      p_phone: client.phone,
      p_credit_limit: 100000,
    }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} en rpc_crear_cliente_fiado helper: ${await res.text()}`);
  }
}

test.describe('Delta 07 — Fiados RBAC y Liquidación Total ($0)', () => {
  test.beforeEach(async () => {
    await resetE2ETransactionalState();
  });

  test.afterAll(async () => {
    await resetE2ETransactionalState();
  });

  test('Caso 1: empleado e2e_fiar procesa venta fiada, verifica deuda y liquida 100% hasta saldo $0', async ({
    page,
    walls,
  }) => {
    const { accessToken, storeId } = await openCashShiftAsAdmin(20000);
    await createClientAsAdmin(accessToken, storeId, {
      name: 'Cliente Fiado RBAC E2E',
      id_number: '1088776655',
      phone: '3008877665',
    });

    await loginAsEmployee(page, 'e2e_fiar', '1234');
    await walls.assertRealSupabaseSession();

    // 1. Venta a crédito en POS ($4.500)
    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);

    await page.getByRole('button', { name: /Buscar/i }).click();
    await page.getByPlaceholder(/Buscar por nombre/i).fill('Arroz E2E');
    await page.getByTestId('pos-product-card').first().click();

    await expect(page.getByTestId('pos-cart-item')).toHaveCount(1);
    await page.getByRole('button', { name: /COBRAR/i }).click();
    await page.getByRole('button', { name: /Fiado \/ Crédito/i }).click();

    await page.getByPlaceholder(/Buscar por nombre, CC o teléfono/i).fill('Cliente Fiado RBAC E2E');
    await page.getByTestId('fiado-client-card').first().click();
    await walls.assertMobileLayoutAndTheme({ modalSelector: '[data-testid="checkout-confirm-btn"]' });
    await page.getByTestId('checkout-confirm-btn').click();
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(0);

    // 2. Verificar saldo pendiente ($4.500) en /#/clients y liquidar el 100%
    await page.goto('/#/clients');
    await expect(page).toHaveURL(/#\/clients$/);

    const clientCard = page
      .locator('[data-testid^="client-card-"]', { hasText: 'Cliente Fiado RBAC E2E' })
      .first();
    await expect(clientCard).toBeVisible();
    await expect(clientCard).toContainText('4.500');
    await clientCard.click();

    await expect(page).toHaveURL(/#\/clients\/.+/);
    const hero = page.getByTestId('client-detail-hero');
    await expect(hero).toContainText('4.500');

    await page.getByTestId('register-payment-btn').click();
    await page.getByTestId('payment-full-balance-btn').click();
    await page.getByTestId('confirm-payment-btn').click();

    // 3. Verificar liquidación total: saldo 0 y estado visual saldado (teal #0f766e)
    await expect(hero.locator('div.font-mono').first()).toHaveText(/^\$?\s*0$/);
    await expect(hero.getByText('SALDO PENDIENTE')).toHaveClass(/text-\[#0f766e\]/);
    await expect(hero.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    await walls.assertMobileLayoutAndTheme();
  });

  test('Caso 2: empleado e2e_basic sin canFiar es bloqueado en /#/clients y no ve Fiado en CheckoutModal', async ({
    page,
    walls,
  }) => {
    await openCashShiftAsAdmin(20000);

    await loginAsEmployee(page, 'e2e_basic', '1234');
    await walls.assertRealSupabaseSession();

    // 1. Acceso directo a /#/clients redirige limpiamente a /#/ (dashboard)
    await page.goto('/#/clients');
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.locator('a[href="#/clients"]')).toHaveCount(0);

    // 2. En POS -> CheckoutModal, la opción Fiado no existe en el DOM
    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);

    await page.getByRole('button', { name: /Buscar/i }).click();
    await page.getByPlaceholder(/Buscar por nombre/i).fill('Arroz E2E');
    await page.getByTestId('pos-product-card').first().click();

    await expect(page.getByTestId('pos-cart-item')).toHaveCount(1);
    await page.getByRole('button', { name: /COBRAR/i }).click();
    await expect(page.getByRole('button', { name: /Fiado/i })).toHaveCount(0);

    await walls.assertMobileLayoutAndTheme({ modalSelector: '[data-testid="checkout-confirm-btn"]' });
  });
});
