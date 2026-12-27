import { test, expect } from './fixtures/walls';
import { E2E_CONFIG } from '../../scripts/e2e/seed-e2e-local.mjs';

test.describe('P1 05 — Factura de Proveedor Nuevo y Pago CxP', () => {
  test('crea factura con proveedor nuevo, verifica en directorio y registra pago total', async ({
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

    // 2. Ir a /#/suppliers -> Cuentas por Pagar
    await page.goto('/#/suppliers');
    await expect(page).toHaveURL(/#\/suppliers$/);
    await page.getByTestId('tab-payables').click();

    // 3. Crear factura con proveedor nuevo por nombre
    await page.getByTestId('open-create-invoice-btn').click();
    const newSupplierInput = page.getByTestId('create-invoice-supplier-input');
    if (!(await newSupplierInput.isVisible())) {
      await page.getByTestId('toggle-new-supplier-mode').click();
    }
    await newSupplierInput.fill('Distribuidora E2E');

    const amountInput = page.getByTestId('create-invoice-amount-input');
    const amountField = (await amountInput.locator('input').count())
      ? amountInput.locator('input').first()
      : amountInput;
    await amountField.fill('45000');

    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await page.getByTestId('create-invoice-duedate-input').fill(tomorrow);
    await page.getByTestId('create-invoice-ref-input').fill('FAC-E2E-001');
    await page.getByTestId('submit-create-invoice-btn').click();

    const invoiceCard = page
      .locator('[data-testid^="invoice-card-"]', { hasText: 'Distribuidora E2E' })
      .first();
    await expect(invoiceCard).toBeVisible();
    await expect(invoiceCard).toContainText('45.000');

    // 4. Verificar creación automática del proveedor en Directorio
    await page.getByTestId('tab-suppliers').click();
    const supplierCard = page
      .locator('[data-testid^="supplier-card-"]', { hasText: 'Distribuidora E2E' })
      .first();
    await expect(supplierCard).toBeVisible();
    await walls.assertMobileLayoutAndTheme();

    // 5. Volver a CxP y registrar pago total Fuera de caja (no requiere turno abierto)
    await page.getByTestId('tab-payables').click();
    await expect(invoiceCard).toBeVisible();
    await invoiceCard.locator('[data-testid^="pay-invoice-btn-"]').click();

    await page.getByTestId('pay-method-externo').click();
    await page.getByRole('button', { name: 'Pagar todo', exact: true }).click();
    await page.getByRole('button', { name: /Confirmar Abono/i }).click();

    // 6. Confirmar estado Pagada en filtro Pagadas
    await page.getByTestId('payables-status-filter').click();
    await page.getByTestId('filter-status-pagada').click();
    const paidCard = page
      .locator('[data-testid^="invoice-card-"]', { hasText: 'Distribuidora E2E' })
      .first();
    await expect(paidCard).toBeVisible();
    await expect(paidCard).toContainText(/pagada/i);
    await walls.assertMobileLayoutAndTheme();
  });
});
