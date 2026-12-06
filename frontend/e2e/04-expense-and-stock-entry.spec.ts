import { test, expect } from './fixtures/walls';
import { E2E_CONFIG } from '../../scripts/e2e/seed-e2e-local.mjs';

test.describe('P1 04 — Gasto Operativo en Caja y Entrada de Stock', () => {
  test('registra gasto OPEX en caja abierta, verifica impacto y registra entrada de stock en StockEntryView', async ({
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

    // 2. Abrir caja con $30.000 (al abrir redirige al Dashboard /#/)
    await page.goto('/#/cash-control');
    await expect(page.getByTestId('cash-opening-panel')).toBeVisible();
    await page.getByTestId('cash-opening-amount-input').locator('input').first().fill('30000');
    await page.getByTestId('cash-open-submit-btn').click();
    await expect(page).toHaveURL(/#\/$/);

    // 3. Volver a /#/cash-control y registrar gasto operativo de $5.000 en pestaña Gastos
    await page.goto('/#/cash-control');
    await expect(page.getByTestId('cash-closing-panel')).toBeVisible();
    await page.locator('[data-test="tab-expenses"]').click();
    await page.locator('[data-test="btn-register-expense"]').click();
    const expenseModal = page.locator('[data-test="expense-create-modal"]');
    await expect(expenseModal).toBeVisible();

    await expenseModal.locator('input').first().fill('5000');
    await page.locator('#expense-description').fill('Compra bolsas E2E');
    await page.locator('[data-test="btn-confirm-expense"]').click();

    await expect(page.locator('[data-test="total-opex-expenses"]')).toContainText('5.000');

    // 4. Volver a Turno, verificar esperado ($25.000 = $30.000 - $5.000) y cerrar caja
    await page.locator('[data-test="tab-shift"]').click();
    await expect(page.locator('[data-test="admin-expected-summary"]')).toContainText('25.000');
    await page.getByTestId('cash-closing-amount-input').locator('input').first().fill('25000');
    await page.getByTestId('cash-close-submit-btn').click();
    await expect(page.getByTestId('cash-close-modal')).toBeVisible();
    await page.getByTestId('cash-close-confirm-btn').click();
    await expect(page.getByTestId('cash-opening-panel')).toBeVisible();

    // 5. Registrar entrada de stock (+5 unidades) en StockEntryView para Aceite E2E 1L (stock inicial 15 -> 20)
    const aceiteId = E2E_CONFIG.products[1].id;
    await page.goto('/#/stock-entry');
    await expect(page).toHaveURL(/#\/stock-entry$/);

    await page.getByPlaceholder('Buscar producto...').fill('Aceite E2E');
    const resultRow = page.getByTestId(`stock-entry-search-result-${aceiteId}`);
    await expect(resultRow).toBeVisible();
    await resultRow.click();

    const numberInputs = page.locator('input[type="number"]');
    await numberInputs.nth(0).fill('5');
    await numberInputs.nth(1).fill('6500');

    await page.getByRole('button', { name: /GUARDAR ENTRADA/i }).click();
    await expect(page.getByTestId('bulk-entry-confirmed-banner')).toBeVisible();

    // 6. Verificar stock actualizado (20) en InventoryView
    await page.goto('/#/inventory');
    await expect(page).toHaveURL(/#\/inventory$/);
    const aceiteCard = page.getByTestId(`inventory-card-${aceiteId}`);
    await expect(aceiteCard).toBeVisible();
    await expect(aceiteCard).toContainText('20');
    await walls.assertMobileLayoutAndTheme();
  });
});
