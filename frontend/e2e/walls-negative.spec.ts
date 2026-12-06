import { test, expect } from './fixtures/walls';

test.describe('Muros Negativos — Verificación de Captura Real en Rojo', () => {
  test('UI-0: bloquea y falla ante request a host externo', async ({ page }) => {
    await page.goto('/#/login');
    await page.evaluate(async () => {
      try {
        await fetch('https://example.com/should-be-blocked');
      } catch {
        // El abort de UI-0 registra la violación en el fixture aunque el fetch sea capturado
      }
    });
  });

  test('UI-1: falla ante console.error inesperado inyectado', async ({ page }) => {
    await page.goto('/#/login');
    await page.evaluate(() => {
      console.error('UI-1_SIMULATED_CONSOLE_ERROR');
    });
  });

  test('UI-2: falla ante overflow horizontal móvil forzado (scrollWidth > innerWidth)', async ({
    page,
    walls,
  }) => {
    await page.goto('/#/login');
    await page.evaluate(() => {
      const div = document.createElement('div');
      div.style.width = '1200px';
      div.style.height = '20px';
      div.textContent = 'OVERFLOW_SIMULATION';
      document.body.appendChild(div);
    });
    await walls.assertMobileLayoutAndTheme();
  });

  test('UI-3: falla cuando VITE_SUPABASE_ENABLED=false', async ({ page, walls }) => {
    await page.goto('/#/login');
    await walls.assertRealSupabaseSession();
  });
});
