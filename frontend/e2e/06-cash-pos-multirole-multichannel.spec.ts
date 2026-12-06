import { test, expect } from './fixtures/walls';
import { loginAsEmployee } from './fixtures/auth';
import { resetE2ETransactionalState } from '../../scripts/e2e/seed-e2e-local.mjs';

async function addProductBySearch(
  page: import('@playwright/test').Page,
  query: string,
): Promise<void> {
  const searchInput = page.getByPlaceholder(/Buscar por nombre/i);
  if (!(await searchInput.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: /Buscar/i }).click();
  }
  await searchInput.fill(query);
  const productCard = page.getByTestId('pos-product-card').first();
  await expect(productCard).toBeVisible();
  await productCard.click();
}

test.describe('Delta 06 — Caja y POS Multi-Rol y Multicanal', () => {
  test.beforeEach(async () => {
    await resetE2ETransactionalState();
  });

  test.afterAll(async () => {
    await resetE2ETransactionalState();
  });

  test('Caso 1: empleado e2e_cash abre turno, procesa ventas multicanal (Nequi, Llave Bre-B, Efectivo) sin Fiado y cierra con arqueo ciego', async ({
    page,
    walls,
  }) => {
    await loginAsEmployee(page, 'e2e_cash', '1234');
    await walls.assertRealSupabaseSession();

    // 1. Abrir turno de caja con $50.000
    await page.goto('/#/cash-control');
    await expect(page).toHaveURL(/#\/cash-control$/);
    await expect(page.getByTestId('cash-opening-panel')).toBeVisible();

    const openInput = page.getByTestId('cash-opening-amount-input').locator('input').first();
    await openInput.fill('50000');
    await page.getByTestId('cash-open-submit-btn').click();

    await expect(page.getByTestId('cash-closing-panel')).toBeVisible();
    await walls.assertMobileLayoutAndTheme();

    // 2. Ir al POS y procesar 3 ventas en los 3 canales activos (Nequi, Llave Bre-B, Efectivo)
    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);

    // Venta 1: Nequi (+ verificar que Fiado no aparece para e2e_cash)
    await addProductBySearch(page, 'Arroz E2E');
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(1);
    await page.getByRole('button', { name: /COBRAR/i }).click();

    await expect(page.getByRole('button', { name: /Fiado/i })).toHaveCount(0);
    await page.getByRole('button', { name: 'Nequi', exact: true }).click();
    await walls.assertMobileLayoutAndTheme({ modalSelector: '[data-testid="checkout-confirm-btn"]' });
    await page.getByTestId('checkout-confirm-btn').click();
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(0);

    // Venta 2: Llave Bre-B
    await addProductBySearch(page, 'Aceite E2E');
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(1);
    await page.getByRole('button', { name: /COBRAR/i }).click();

    await page.getByRole('button', { name: 'Llave Bre-B', exact: true }).click();
    await page.getByTestId('checkout-confirm-btn').click();
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(0);

    // Venta 3: Efectivo
    await addProductBySearch(page, 'Arroz E2E');
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(1);
    await page.getByRole('button', { name: /COBRAR/i }).click();

    await page.getByRole('button', { name: 'Efectivo', exact: true }).click();
    await page.getByRole('button', { name: /Usar monto exacto/i }).last().click();
    await page.getByTestId('checkout-confirm-btn').click();
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(0);

    // 3. Cierre de caja con arqueo ciego (admin-expected-summary ausente del DOM)
    await page.goto('/#/cash-control');
    await expect(page).toHaveURL(/#\/cash-control$/);
    await expect(page.getByTestId('cash-closing-panel')).toBeVisible();
    await expect(page.locator('[data-test="admin-expected-summary"]')).toHaveCount(0);

    const closeInput = page.getByTestId('cash-closing-amount-input').locator('input').first();
    await closeInput.fill('54500');
    await page.getByTestId('cash-close-submit-btn').click();

    const closeModal = page.getByTestId('cash-close-modal');
    await expect(closeModal).toBeVisible();
    await walls.assertMobileLayoutAndTheme({ modalSelector: '[data-testid="cash-close-modal"]' });
    await page.getByTestId('cash-close-confirm-btn').click();

    await expect(page.getByTestId('cash-opening-panel')).toBeVisible();
  });

  test('Caso 2: empleado e2e_basic sin canOpenCloseCash ve solo Mis Movimientos del Turno sin barra de pestañas ni controles de caja', async ({
    page,
    walls,
  }) => {
    await loginAsEmployee(page, 'e2e_basic', '1234');
    await walls.assertRealSupabaseSession();

    await page.goto('/#/cash-control');
    await expect(page).toHaveURL(/#\/cash-control$/);

    await expect(page.getByText('Mis Movimientos del Turno')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Turno', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Mis Movimientos', exact: true })).toHaveCount(0);

    await expect(page.getByTestId('cash-opening-panel')).toHaveCount(0);
    await expect(page.getByTestId('cash-closing-panel')).toHaveCount(0);
    await expect(page.getByTestId('cash-open-submit-btn')).toHaveCount(0);
    await expect(page.getByTestId('cash-close-submit-btn')).toHaveCount(0);

    await walls.assertMobileLayoutAndTheme();
  });
});
