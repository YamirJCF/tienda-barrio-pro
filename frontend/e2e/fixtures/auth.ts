import { expect, type Page } from '@playwright/test';
import { approvePendingDailyPass } from '../../../scripts/e2e/seed-e2e-local.mjs';

/**
 * Autentica un empleado E2E usando el flujo real de LoginView.vue + GatekeeperPending.vue:
 * 1) Ingresa alias + PIN (4 dígitos en PinKeypad -> signInAnonymously + request_employee_access)
 * 2) Espera el daily_pass 'pending' generado por el cliente y lo aprueba como Admin vía RPC
 * 3) Dispara 'Verificar Ahora' en GatekeeperPending.vue y valida aterrizaje en /#/
 */
export async function loginAsEmployee(page: Page, alias: string, pin = '1234'): Promise<void> {
  await page.goto('/#/login');

  const aliasInput = page.getByPlaceholder('ej. admin@mitienda.com');
  await expect(aliasInput).toBeVisible();
  await aliasInput.fill(alias);
  await aliasInput.press('Enter');

  // PinKeypad con botones 0..9 (autoSubmit al 4to dígito)
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }

  // Coordinar aprobación del pase diario pendiente en paralelo mientras GatekeeperPending renderiza
  await approvePendingDailyPass(alias);

  const verifyBtn = page.getByRole('button', { name: /Verificar Ahora/i });
  if (await verifyBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    await verifyBtn.click();
  }

  await expect(page).toHaveURL(/#\/$/, { timeout: 10000 });
}
