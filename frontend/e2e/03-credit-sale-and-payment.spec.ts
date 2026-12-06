import { test, expect } from './fixtures/walls';
import { E2E_CONFIG } from '../../scripts/e2e/seed-e2e-local.mjs';

test.describe('P1 03 — Cliente Fiado, Venta a Crédito y Abono', () => {
  test('crea cliente fiado, vende a crédito en POS, registra abono parcial y cierra caja', async ({
    page,
    walls,
  }) => {
    // 1. Login Admin
    await page.goto('/#/login');
    await page.getByPlaceholder('ej. admin@mitienda.com').fill(E2E_CONFIG.adminEmail);
    await page.getByRole('button', { name: /Continuar/i }).click();
    await page.getByPlaceholder('Ingresa tu contraseña').fill(E2E_CONFIG.adminPassword);
    await page.getByRole('button', { name: /^Ingresar$/i }).click();
    await expect(page).toHaveURL(/#\/$/);
    await walls.assertRealSupabaseSession();

    // 2. Abrir caja con $20.000 para garantizar turno activo e independencia del spec
    await page.goto('/#/cash-control');
    await expect(page.getByTestId('cash-opening-panel')).toBeVisible();
    await page.getByTestId('cash-opening-amount-input').locator('input').first().fill('20000');
    await page.getByTestId('cash-open-submit-btn').click();
    await expect(page.getByTestId('cash-closing-panel')).toBeVisible();

    // 3. Crear cliente fiado en /#/clients
    await page.goto('/#/clients');
    await expect(page).toHaveURL(/#\/clients$/);
    await page.getByRole('button', { name: 'Nuevo cliente' }).click();

    await page.getByPlaceholder('Ej. María Pérez').fill('Cliente Fiado E2E');
    await page.getByPlaceholder('Ej. 1020304050').fill('1099887766');
    await page.getByPlaceholder('300 123 4567').fill('3009988776');
    await page.getByRole('button', { name: /Guardar Cliente/i }).click();

    const clientCard = page.locator('[data-testid^="client-card-"]', { hasText: 'Cliente Fiado E2E' }).first();
    await expect(clientCard).toBeVisible();
    await walls.assertMobileLayoutAndTheme();

    // 4. Venta a crédito en /#/pos ($4.500)
    await page.goto('/#/pos');
    await page.getByRole('button', { name: /Buscar/i }).click();
    await page.getByPlaceholder(/Buscar por nombre/i).fill('Arroz E2E');
    await page.getByTestId('pos-product-card').first().click();

    await expect(page.getByTestId('pos-cart-item')).toHaveCount(1);
    await page.getByRole('button', { name: /COBRAR/i }).click();
    await page.getByRole('button', { name: /Fiado \/ Crédito/i }).click();

    await page.getByPlaceholder(/Buscar por nombre, CC o teléfono/i).fill('Cliente Fiado E2E');
    await page.getByTestId('fiado-client-card').first().click();
    await page.getByTestId('checkout-confirm-btn').click();
    await expect(page.getByTestId('pos-cart-item')).toHaveCount(0);

    // 5. Ir a detalle del cliente, verificar deuda $4.500 y registrar abono parcial de $2.000
    await page.goto('/#/clients');
    await clientCard.click();
    await expect(page).toHaveURL(/#\/clients\/.+/);
    await expect(page.getByTestId('client-detail-hero')).toContainText('4.500');

    await page.getByTestId('register-payment-btn').click();
    await page.getByLabel('Monto del abono').fill('2000');
    await page.getByTestId('confirm-payment-btn').click();

    // Verificar deuda actualizada ($2.500)
    await expect(page.getByTestId('client-detail-hero')).toContainText('2.500');
    await walls.assertMobileLayoutAndTheme();

    // 6. Cerrar caja ($20.000 base + $2.000 abono en efectivo = $22.000) para dejar estado limpio
    await page.goto('/#/cash-control');
    await expect(page.locator('[data-test="admin-expected-summary"]')).toContainText('22.000');
    await page.getByTestId('cash-closing-amount-input').locator('input').first().fill('22000');
    await page.getByTestId('cash-close-submit-btn').click();
    await expect(page.getByTestId('cash-close-modal')).toBeVisible();
    await page.getByTestId('cash-close-confirm-btn').click();
    await expect(page.getByTestId('cash-opening-panel')).toBeVisible();
  });
});
