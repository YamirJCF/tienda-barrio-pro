import { test as base, expect, type Page } from '@playwright/test';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

interface ExpectedCount {
  matcher: string | number | RegExp;
  expectedCount: number;
  actualCount: number;
}

export interface WallsController {
  expectHttpError: (statusOrSubstring: number | string, count?: number) => void;
  expectConsoleError: (pattern: string | RegExp, count?: number) => void;
  assertMobileLayoutAndTheme: (options?: { expectDark?: boolean; modalSelector?: string }) => Promise<void>;
  assertRealSupabaseSession: () => Promise<void>;
  getLocalSupabaseCalls: () => number;
}

export const test = base.extend<{ walls: WallsController }>({
  walls: [async ({ page }, use, testInfo) => {
    // UI-3: Exigir VITE_SUPABASE_ENABLED=true en el entorno de ejecución
    if (process.env.VITE_SUPABASE_ENABLED === 'false') {
      throw new Error('UI-3 VIOLATION: VITE_SUPABASE_ENABLED=false. Prohibido correr E2E en modo localStorage/offline.');
    }

    const ui0Violations: string[] = [];
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const httpErrors: Array<{ status: number; url: string }> = [];
    const expectedHttp: ExpectedCount[] = [];
    const expectedConsole: ExpectedCount[] = [];
    let localSupabaseRequests = 0;

    // UI-0: Bloqueo estricto de red externa (solo 127.0.0.1 / localhost)
    await page.route('**/*', async (route) => {
      const urlStr = route.request().url();
      if (urlStr.startsWith('data:') || urlStr.startsWith('blob:') || urlStr.startsWith('about:')) {
        await route.continue();
        return;
      }

      let parsed: URL;
      try {
        parsed = new URL(urlStr);
      } catch {
        ui0Violations.push(`URL inválida bloqueada: ${urlStr}`);
        await route.abort('blockedbyclient');
        return;
      }

      if (!LOCAL_HOSTS.has(parsed.hostname)) {
        // Bloquear red externa de fuentes estáticas con respuesta vacía local para evitar ruido de consola
        if (parsed.hostname === 'fonts.googleapis.com' || parsed.hostname === 'fonts.gstatic.com') {
          await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
          return;
        }
        ui0Violations.push(`Host externo bloqueado por UI-0: ${urlStr}`);
        await route.abort('blockedbyclient');
        return;
      }

      if (parsed.port === '54321') {
        localSupabaseRequests += 1;
      }

      await route.continue();
    });

    // UI-1: Observabilidad estricta de errores runtime y HTTP >= 400
    page.on('pageerror', (err) => {
      pageErrors.push(err.message || String(err));
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    page.on('response', (res) => {
      if (res.status() >= 400) {
        httpErrors.push({ status: res.status(), url: res.url() });
      }
    });

    const controller: WallsController = {
      expectHttpError(statusOrSubstring, count = 1) {
        expectedHttp.push({ matcher: statusOrSubstring, expectedCount: count, actualCount: 0 });
      },
      expectConsoleError(pattern, count = 1) {
        expectedConsole.push({ matcher: pattern, expectedCount: count, actualCount: 0 });
      },
      async assertMobileLayoutAndTheme(options = {}) {
        const result = await page.evaluate(
          ({ modalSelector }) => {
            const scrollWidth = document.documentElement.scrollWidth;
            const innerWidth = window.innerWidth;
            const isDark = document.documentElement.classList.contains('dark');

            let modalBounds: { left: number; right: number; width: number } | null = null;
            if (modalSelector) {
              const el = document.querySelector(modalSelector);
              if (el) {
                const rect = el.getBoundingClientRect();
                modalBounds = { left: rect.left, right: rect.right, width: rect.width };
              }
            }

            return { scrollWidth, innerWidth, isDark, modalBounds };
          },
          { modalSelector: options.modalSelector || null }
        );

        expect(
          result.scrollWidth,
          `UI-2 VIOLATION: Overflow horizontal detectado (scrollWidth=${result.scrollWidth} > innerWidth=${result.innerWidth})`
        ).toBeLessThanOrEqual(result.innerWidth);

        if (typeof options.expectDark === 'boolean') {
          expect(
            result.isDark,
            `UI-2 VIOLATION: Se esperaba clase .dark=${options.expectDark} en <html>`
          ).toBe(options.expectDark);
        }

        if (result.modalBounds) {
          expect(
            result.modalBounds.right,
            `UI-2 VIOLATION: Modal excede el viewport derecho (${result.modalBounds.right} > ${result.innerWidth})`
          ).toBeLessThanOrEqual(result.innerWidth);
          expect(
            result.modalBounds.left,
            `UI-2 VIOLATION: Modal excede el viewport izquierdo (${result.modalBounds.left} < 0)`
          ).toBeGreaterThanOrEqual(0);
        }
      },
      async assertRealSupabaseSession() {
        const hasToken = await page.evaluate(() => {
          return Object.keys(window.localStorage).some(
            (k) => k.startsWith('sb-') && k.endsWith('-auth-token') && Boolean(window.localStorage.getItem(k))
          );
        });
        expect(
          hasToken && localSupabaseRequests > 0,
          `UI-3 VIOLATION: No se verificó sesión real contra Supabase local (hasToken=${hasToken}, localRequests=${localSupabaseRequests})`
        ).toBe(true);
      },
      getLocalSupabaseCalls() {
        return localSupabaseRequests;
      },
    };

    await use(controller);

    // Solo validar UI-0 / UI-1 al cierre si el test no falló antes por otra razón
    if (ui0Violations.length > 0) {
      throw new Error(`UI-0 VIOLATION: ${ui0Violations.join(' | ')}`);
    }

    if (pageErrors.length > 0) {
      throw new Error(`UI-1 VIOLATION (pageerror): ${pageErrors.join(' | ')}`);
    }

    // Reconciliación por conteo exacto de console.error
    const unexpectedConsole: string[] = [];
    for (const text of consoleErrors) {
      const match = expectedConsole.find((exp) =>
        exp.matcher instanceof RegExp ? exp.matcher.test(text) : text.includes(String(exp.matcher))
      );
      if (match) {
        match.actualCount += 1;
      } else {
        unexpectedConsole.push(text);
      }
    }
    if (unexpectedConsole.length > 0) {
      throw new Error(`UI-1 VIOLATION (console.error inesperado): ${unexpectedConsole.join(' | ')}`);
    }
    for (const exp of expectedConsole) {
      if (exp.actualCount !== exp.expectedCount) {
        throw new Error(
          `UI-1 VIOLATION (conteo console.error): esperado=${exp.expectedCount} real=${exp.actualCount} para "${exp.matcher}"`
        );
      }
    }

    // Reconciliación por conteo exacto de HTTP >= 400
    const unexpectedHttp: string[] = [];
    for (const err of httpErrors) {
      const match = expectedHttp.find((exp) =>
        typeof exp.matcher === 'number'
          ? err.status === exp.matcher
          : err.url.includes(String(exp.matcher))
      );
      if (match) {
        match.actualCount += 1;
      } else {
        unexpectedHttp.push(`${err.status} ${err.url}`);
      }
    }
    if (unexpectedHttp.length > 0 && testInfo.status === 'passed') {
      throw new Error(`UI-1 VIOLATION (HTTP >= 400 inesperado): ${unexpectedHttp.join(' | ')}`);
    }
    for (const exp of expectedHttp) {
      if (exp.actualCount !== exp.expectedCount && testInfo.status === 'passed') {
        throw new Error(
          `UI-1 VIOLATION (conteo HTTP >= 400): esperado=${exp.expectedCount} real=${exp.actualCount} para "${exp.matcher}"`
        );
      }
    }
  }, { auto: true }],
});

export { expect };
