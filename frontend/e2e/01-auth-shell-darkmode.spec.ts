import { test, expect } from './fixtures/walls';
import { E2E_CONFIG } from '../../scripts/e2e/seed-e2e-local.mjs';

test.describe('Piloto 01 — Auth, Shell y Dark Mode', () => {
  test('redirige a /login, rechaza clave inválida (1 HTTP 400), inicia sesión Admin y activa .dark sin overflow móvil', async ({
    page,
    walls,
  }) => {
    // 1. Ruta protegida sin sesión debe redirigir a /login
    await page.goto('/#/pos');
    await expect(page).toHaveURL(/#\/login$/);
    await walls.assertMobileLayoutAndTheme({ expectDark: false });

    // 2. Paso 1 del LoginView: ingresar correo Admin y continuar
    const emailInput = page.getByPlaceholder('ej. admin@mitienda.com');
    await emailInput.fill(E2E_CONFIG.adminEmail);
    await page.getByRole('button', { name: /Continuar/i }).click();

    // 3. Paso 2: intentar con clave inválida -> exactamente 1 HTTP 400 esperado en GoTrue
    const passwordInput = page.getByPlaceholder('Ingresa tu contraseña');
    await expect(passwordInput).toBeVisible();

    walls.expectHttpError(400, 1);
    walls.expectConsoleError('400', 1);
    walls.expectConsoleError('[AuthRepository] Login Error', 1);

    await passwordInput.fill('ClaveIncorrecta999!');
    await page.getByRole('button', { name: /^Ingresar$/i }).click();

    await expect(page.getByText(/Correo o contraseña incorrectos/i)).toBeVisible();
    await expect(page).toHaveURL(/#\/login$/);

    // 4. Login real con credenciales del seed local
    await passwordInput.fill(E2E_CONFIG.adminPassword);
    await page.getByRole('button', { name: /^Ingresar$/i }).click();

    await expect(page).toHaveURL(/#\/$/);
    await walls.assertRealSupabaseSession();
    await walls.assertMobileLayoutAndTheme({ expectDark: false });

    // 5. Abrir sidebar de perfil en Dashboard y activar Modo Oscuro
    const avatarBtn = page.getByRole('button', { name: 'Abrir perfil' });
    await avatarBtn.click();

    const darkSwitch = page.getByRole('switch', { name: 'Modo Oscuro' }).first();
    await expect(darkSwitch).toBeAttached();
    // El input tiene class="sr-only peer" dentro de un <label> clickeable
    await darkSwitch.locator('..').click();

    await walls.assertMobileLayoutAndTheme({ expectDark: true });
  });
});
