import { test, expect } from './fixtures/walls';
import { E2E_CONFIG } from '../../scripts/e2e/seed-e2e-local.mjs';

test.describe('Piloto 02 — Ciclo Completo Caja → Venta POS → Cierre', () => {
  test('abre caja, realiza venta en efectivo en POS y cierra caja con esperado actualizado', async ({
    page,
    walls,
  }) => {
    // 1. Login real como Admin
    await page.goto('/#/login');
    await page.getByPlaceholder('ej. admin@mitienda.com').fill(E2E_CONFIG.adminEmail);
    await page.getByRole('button', { name: /Continuar/i }).click();
    await page.getByPlaceholder('Ingresa tu contraseña').fill(E2E_CONFIG.adminPassword);
    await page.getByRole('button', { name: /^Ingresar$/i }).click();
    await expect(page).toHaveURL(/#\/$/);
    await walls.assertRealSupabaseSession();

    // 2. Ir a /cash-control y abrir caja con $50.000
    await page.goto('/#/cash-control');
    await expect(page).toHaveURL(/#\/cash-control$/);
    await expect(page.getByTestId('cash-opening-panel')).toBeVisible();

    const openInput = page.getByTestId('cash-opening-amount-input').locator('input').first();
    await openInput.fill('50000');
    await page.getByTestId('cash-open-submit-btn').click();

    await expect(page.getByTestId('cash-closing-panel')).toBeVisible();
    await walls.assertMobileLayoutAndTheme();

    // 3. Ir a /pos, buscar producto del seed y completar venta en efectivo
    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/pos$/);

    await page.getByRole('button', { name: /Buscar/i }).click();
    await page.getByPlaceholder(/Buscar por nombre/i).fill('Arroz E2E');

    const productCard = page.getByTestId('pos-product-card').first();
    await expect(productCard).toBeVisible();
    await productCard.click();

    await expect(page.getByTestId('pos-cart-item')).toHaveCount(1);
    await expect(page.getByTestId('pos-total-bar')).toContainText('4.500');

    // Cobrar venta en Efectivo (seleccionar método Efectivo y monto exacto en móvil)
    await page.getByRole('button', { name: /COBRAR/i }).click();
    await page.getByRole('button', { name: 'Efectivo', exact: true }).click();
    await page.getByRole('button', { name: /Usar monto exacto/i }).last().click();
    await walls.assertMobileLayoutAndTheme({ modalSelector: '[data-testid="checkout-confirm-btn"]' });
    await page.getByTestId('checkout-confirm-btn').click();

    // Verificar carrito limpio tras venta exitosa
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(0);

    // 4. Volver a /cash-control, validar esperado ($54.500) y cerrar caja
    await page.goto('/#/cash-control');
    await expect(page.getByTestId('cash-closing-panel')).toBeVisible();
    await expect(page.locator('[data-test="admin-expected-summary"]')).toContainText('54.500');

    const closeInput = page.getByTestId('cash-closing-amount-input').locator('input').first();
    await closeInput.fill('54500');
    await page.getByTestId('cash-close-submit-btn').click();

    const closeModal = page.getByTestId('cash-close-modal');
    await expect(closeModal).toBeVisible();
    await walls.assertMobileLayoutAndTheme({ modalSelector: '[data-testid="cash-close-modal"]' });
    await page.getByTestId('cash-close-confirm-btn').click();

    await expect(page.getByTestId('cash-opening-panel')).toBeVisible();
  });
});
