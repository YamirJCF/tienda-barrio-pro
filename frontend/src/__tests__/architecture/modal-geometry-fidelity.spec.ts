import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const FRONTEND_SRC = path.join(REPO_ROOT, 'frontend', 'src');

function walkVueFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkVueFiles(full));
    } else if (entry.name.endsWith('.vue')) {
      results.push(full);
    }
  }
  return results;
}

function toRel(absPath: string): string {
  return path.relative(REPO_ROOT, absPath).replace(/\\/g, '/');
}

describe('Modal Geometry & Stitch 1:1 Fidelity Guardrails', () => {
  const allVueFiles = walkVueFiles(FRONTEND_SRC);

  it('1. BaseModal.vue impone geometría contenida (max-w-md en sheet, max-w-[340px]/max-w-md en dialog, mx-auto y backdrop-blur)', () => {
    const baseModalPath = path.join(FRONTEND_SRC, 'components', 'ui', 'BaseModal.vue');
    const content = fs.readFileSync(baseModalPath, 'utf8');

    expect(content).toContain("variant?: 'sheet' | 'dialog'");
    expect(content).toContain('mx-auto');
    expect(content).toContain('max-w-md');
    expect(content).toContain('max-w-[340px]');
    expect(content).toContain('backdrop-blur');
    expect(content).toContain('rounded-t-3xl');
    expect(content).toContain('rounded-3xl');
  });

  it('2. Ningún modal custom en frontend/src supera el chasis móvil (prohibido max-w-lg/xl/2xl/3xl/4xl o w-full sin max-w acotado)', () => {
    const forbiddenWideClasses = /\bmax-w-(?:lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|screen)\b/;
    const protectedC8 = new Set([
      'frontend/src/views/LoginView.vue',
      'frontend/src/views/RegisterStoreView.vue',
      'frontend/src/views/ForgotPasswordView.vue',
      'frontend/src/views/CheckEmailView.vue',
      'frontend/src/views/GatekeeperPending.vue',
    ]);

    const violations: string[] = [];

    for (const absPath of allVueFiles) {
      const rel = toRel(absPath);
      if (protectedC8.has(rel) || rel.includes('/views/auth/')) continue;
      if (rel === 'frontend/src/components/BottomNav.vue') continue; // BottomNav usa max-w-lg para su barra inferior fija, no es un modal

      const content = fs.readFileSync(absPath, 'utf8');
      const isModalComponent =
        path.basename(absPath).includes('Modal') ||
        rel.endsWith('ConflictResolver.vue') ||
        rel.endsWith('LegalComplianceGate.vue');

      if (!isModalComponent) continue;

      if (forbiddenWideClasses.test(content)) {
        violations.push(`${rel}: usa clase de ancho excesivo prohibida en modales (${content.match(forbiddenWideClasses)?.[0]})`);
      }

      // Si no delega en BaseModal, debe declarar explícitamente un max-w contenido (max-w-md, max-w-sm, max-w-[340px] o max-width: 340px/380px)
      const usesBaseModal = content.includes('BaseModal');
      const hasContainedMaxWidth =
        /(?:^|\s|["'`])max-w-(?:xs|sm|md|\[\d+px\])(?=\s|["'`]|$)/.test(content) ||
        /max-width:\s*(?:3[0-9]{2}|4[0-4][0-9])px/.test(content);

      if (!usesBaseModal && !hasContainedMaxWidth) {
        violations.push(`${rel}: modal custom sin restricción de ancho contenida (max-w-md / max-w-[340px])`);
      }
    }

    expect(violations, `Modales fuera de la geometría estándar:\n${violations.join('\n')}`).toEqual([]);
  });

  it('3. Cero @media (prefers-color-scheme: dark) en componentes .vue (todo modo oscuro obedece a la clase global .dark)', () => {
    const violations: string[] = [];

    for (const absPath of allVueFiles) {
      const rel = toRel(absPath);
      const content = fs.readFileSync(absPath, 'utf8');
      if (/prefers-color-scheme\s*:\s*dark/i.test(content)) {
        violations.push(rel);
      }
    }

    expect(
      violations,
      `Componentes que ignoran el motor global .dark usando @media (prefers-color-scheme: dark): ${violations.join(', ')}`
    ).toEqual([]);
  });

  it('4. Paridad 1:1 C3 (Stitch): cero <select> nativos en vistas/modales de Inventario y cero botón Eliminar duplicado en ProductFormModal', () => {
    const c3Files = [
      'frontend/src/views/InventoryView.vue',
      'frontend/src/views/StockEntryView.vue',
      'frontend/src/views/InventoryCountView.vue',
      'frontend/src/components/ProductFormModal.vue',
      'frontend/src/components/inventory/ProductBatchesTab.vue',
      'frontend/src/components/inventory/ProductKardexTab.vue',
    ];

    const selectViolations: string[] = [];
    for (const rel of c3Files) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      const template = content.match(/<template[^>]*>([\s\S]*?)<\/template>/i)?.[1] ?? '';
      const cleanTemplate = template.replace(/<!--[\s\S]*?-->/g, '');
      if (/<select\b/i.test(cleanTemplate)) {
        selectViolations.push(rel);
      }
    }

    expect(selectViolations, `<select> nativo prohibido en superficies C3 validadas en Stitch: ${selectViolations.join(', ')}`).toEqual([]);

    const productModalContent = fs.readFileSync(
      path.join(REPO_ROOT, 'frontend/src/components/ProductFormModal.vue'),
      'utf8'
    );
    expect(productModalContent).not.toContain('ficha-delete-product-btn');
    expect(productModalContent).not.toContain('Archivar producto');
  });
});
