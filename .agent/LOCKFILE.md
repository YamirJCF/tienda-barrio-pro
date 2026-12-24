# 🔒 LOCKFILE: Funcionalidades Protegidas

**Versión:** 1.1  
**Fecha:** 2026-11-21  
**Autoridad:** Solo el USUARIO puede aprobar cambios a estas funcionalidades

---

## ⚠️ AVISO OBLIGATORIO

Antes de modificar **cualquier** función, archivo o componente listado en este documento, el agente **DEBE**:

1. **Detenerse** inmediatamente
2. **Notificar al usuario** con el mensaje exacto:
   > "⚠️ LOCKFILE: Estás proponiendo un cambio en una funcionalidad protegida: [NOMBRE]. ¿Apruebas este cambio?"
3. **Esperar aprobación explícita** del usuario
4. Documentar la aprobación en el commit con: `[LOCKFILE-APPROVED]`

---

## 🛡️ Funcionalidades Bloqueadas

### A. Core Financiero (CRÍTICO)

| ID | Funcionalidad | Archivo(s) | Razón |
|----|---------------|------------|-------|
| LF-001 | Procesamiento de Ventas | `procesar_venta()` en schema.sql | Integridad financiera |
| LF-002 | Cálculo de Totales | `salesStore.ts` → computed totals | Precisión decimal |
| LF-003 | Registro de Gastos | `expenses.ts`, `ShiftExpensesTab.vue`, `rpc_registrar_gasto_v2`, `rpc_obtener_gastos_turno` | Auditoría contable |
| LF-004 | Control de Caja RPCs | `validar_pin_admin`, `registrar_evento_caja` | Seguridad |

### B. Autenticación y Seguridad

| ID | Funcionalidad | Archivo(s) | Razón |
|----|---------------|------------|-------|
| LF-005 | Login de Empleados | `login_empleado_unificado()` | Seguridad IAM |
| LF-006 | Hash de PIN | `establecer_pin_admin()` (bcrypt) | Criptografía |
| LF-007 | Rate Limiting | Lógica de `pin_locked_until` | Anti brute-force |
| LF-008 | Permisos de Empleados | `EmployeePermissions` interface | Control de acceso |

### C. Integridad de Datos

| ID | Funcionalidad | Archivo(s) | Razón |
|----|---------------|------------|-------|
| LF-009 | Triggers de Inventario | `trigger_stock_*` en schema.sql | Consistencia |
| LF-010 | RLS Policies | Todas las policies en schema.sql | Seguridad multi-tenant |
| LF-011 | Serializers Decimal | `serializers.ts` | Precisión numérica |

### D. Cuenta Demo

| ID | Funcionalidad | Archivo(s) | Razón |
|----|---------------|------------|-------|
| LF-012 | DEMO_ACCOUNT constante | `auth.ts` → DEMO_ACCOUNT | Testing estable |

### E. Arquitectura UX y Guardarraíles

| ID | Funcionalidad | Archivo(s) | Razón |
|----|---------------|------------|-------|
| LF-013 | Mapa y Manifiesto UX | `documentation/03_ui_ux_design/UX_ARQUITECTURA_SISTEMA.md`, `ux-manifest.json`, `UX_ADR_LOG.md` | Fuente única de flujos, 8 contextos (`C1–C8`), señalización (`N1–N5`) y `baselineDebt` congelado |
| LF-014 | Shell, Router y Navegación Global | `frontend/src/router/index.ts`, `frontend/src/App.vue`, `frontend/src/components/BottomNav.vue`, altas/bajas en `frontend/src/views/**` | Evitar rutas huérfanas, overlays sin arbitraje o ruptura de Top Tasks *(requiere `UX-ADR-XXX` previo y `[UX-ARCH-APPROVED]`)* |
| LF-015 | Tests Estructurales de Arquitectura UX | `frontend/src/__tests__/architecture/ux-fitness.spec.ts` | Fitness functions anti-deriva (paridad router, cero vistas huérfanas, higiene `N1–N5`) |
| LF-016 | Hooks, Verificadores, CI y Contratos | `.githooks/**`, `scripts/verify-*.mjs`, `scripts/render-contract-summary.mjs`, `scripts/run-blind-verifier.mjs`, `scripts/run-contract-sql-tests.mjs`, `scripts/audit/run-readonly-db-audit.mjs`, `scripts/e2e/seed-e2e-local.mjs`, `contracts/baseline-walls.json`, `contracts/approved-contracts.json`, `supabase/tests/fixtures/shared_test_tenants.sql`, `frontend/src/__tests__/architecture/code-walls-fitness.spec.ts`, `frontend/src/__tests__/architecture/contract-harness-fitness.spec.ts`, `frontend/src/__tests__/architecture/agent-docs-fitness.spec.ts`, `frontend/playwright.config.ts`, `frontend/e2e/fixtures/walls.ts`, `.github/workflows/architecture-guard.yml`, `.github/workflows/e2e-browser-guard.yml`, `.github/CODEOWNERS`, `.agent/AGENTS.md`, `.agent/LOCKFILE.md` | Blindaje mecánico anti-bypass local y remoto |

---

## 📋 Registro de Aprobaciones

| Fecha | LF-ID | Cambio Propuesto | Aprobado Por | Commit |
|-------|-------|------------------|--------------|--------|
| 2026-11-19 | LF-008, LF-010 | Fase 3 Ola 1: Esquema cerrado de 4 permisos en `EmployeePermissions` (eliminando `canViewReports`/`canViewInventory`) + políticas RLS/helpers centralizados (`is_store_admin`, `assert_store_admin`, `assert_employee_permission`) y continuidad `<24h` | Usuario (Sesión Fase 3 Ola 1) | `[LOCKFILE-APPROVED]` (rama `feat/fase3-ola1-cimientos-rbac-canales`) |
| 2026-11-21 | LF-013..LF-016 | WO-UX-GOV-000 (Ola 0): Blindaje UX en 5 anillos, actualización de `LOCKFILE.md` y Regla 12 en `AGENTS.md` | Usuario (Aprobación explícita Ola 0) | `[LOCKFILE-APPROVED] [UX-ARCH-APPROVED]` (rama `chore/ux-governance-ola0`) |
| 2026-11-24 | LF-003, LF-004, LF-013, LF-014 | WO-OLA2-C2-001 (UX-ADR-002): Consolidación de C2 en `/cash-control`, gastos OPEX exclusivos Admin (`assert_store_admin`) y cierre de C2-H1..C2-H4 | Usuario (Aprobación explícita WO-OLA2-C2-001) | `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (rama `feat/ola2-c2-caja-turnos-gastos`) |
| 2026-11-24 | LF-009, LF-013 | WO-OLA2-C3-001 (UX-ADR-003): Guardia transaccional en `bridge_movement_to_batch` para soporte `p_batch_id` en `rpc_registrar_salida_logistica`, entrada masiva atómica y reducción de `baselineDebt` (`vue-toastification` 8→5) | Usuario (Aprobación explícita WO-OLA2-C3-001) | `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (rama `feat/ola2-c3-ficha-fifo-entrada-atomica`) |
| 2026-11-25 | LF-013, LF-014 | WO-OLA2-C3-002 (UX-ADR-004): Alta de ruta canónica `/inventory-count` (`InventoryCountView.vue`) con compuerta de caja cerrada y retiro definitivo de `/stock-outputs` (`StockOutputsView.vue`) | Usuario (Aprobación explícita WO-OLA2-C3-002) | `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (rama `feat/ola2-c3-inventariado-fisico`) |
| 2026-11-25 | LF-013, LF-014 | WO-OLA2-C5-001 (UX-ADR-005): Consolidación de C5 en `/suppliers` (alias `/payables`), retiro de `PayablesView.vue` y reducción de `baselineDebt` (`nativeDialogsAllowed` 3→2, `legacyToastImportsAllowed` 5→4) | Usuario (Aprobación explícita WO-OLA2-C5-001) | `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (rama `feat/ola2-c5-proveedores-cxp`) |
| 2026-11-25 | LF-013 | WO-OLA2-C4-001 (UX-ADR-006): Deuda global de cartera en SQL (`rpc_admin_get_clients`), reubicación de política de cupo global desde `AdminHubView` hacia `/clients`, Arquetipo `B/D` en `/clients/:id` y cierre de `C4-H1..C4-H4` | Usuario (Aprobación explícita WO-OLA2-C4-001) | `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (rama `feat/ola2-c4-clientes-fiado`) |
| 2026-11-25 | LF-013 | WO-OLA2-C1-001 (UX-ADR-007): Endurecimiento de cupo/offline en Fiado y Retiro Personal ($0), extracción de `PersonalWithdrawalModal`, resiliencia de catálogo y Read Model FIFO en `RefundModal` (`C1-H1..C1-H4`) | Usuario (Aprobación explícita WO-OLA2-C1-001) | `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (rama `feat/ola2-c1-mostrador-pos`) |
| 2026-11-25 | LF-013, LF-014 | WO-OLA2-C6-001 (UX-ADR-008): Consolidación de C6 en `/reports` (aliases `/admin/financial-dashboard` y `/history`), retiro de `FinancialDashboardView.vue` e `HistoryView.vue` hacia subcomponentes lazy `v-if` y cierre de `C6-H1..C6-H3` | Usuario (Aprobación explícita WO-OLA2-C6-001) | `[UX-ARCH-APPROVED]` `[LOCKFILE-APPROVED]` (rama `feat/ola2-c6-centro-inteligencia`) |
| 2026-11-25 | LF-013, LF-014 | WO-OLA2-C7-SHELL-001 (UX-ADR-009): Árbitro `N5` en `App.vue` (7 overlays con `CriticalAlertModal`), retorno a `/` en `BottomNav.vue`, Enrutador `N4` en `NotificationCenterView.vue`, resiliencia `C7` y cero deuda `baselineDebt` fuera de `C8` | Usuario (Aprobación explícita WO-OLA2-C7-SHELL-001) | `[UX-ARCH-APPROVED]` `[LOCKFILE-APPROVED]` (rama `feat/ola2-c7-shell-cierre`) |
| 2026-11-27 | LF-015, LF-016 | Regla 12.3 de Economía Verbal (Estándar POS) en `AGENTS.md` / `ARQ-005` y Fitness Function #8 en `ux-fitness.spec.ts` (bloqueo de jerga/narración de servidor y tope de 25 palabras por `<p>` operativo) | Usuario (Aprobación explícita en sesión) | `[LOCKFILE-APPROVED]` (rama `draft/arq-005-barrera-logica-y-arqueo`) |
| 2026-11-28 | LF-015, LF-016 | Regla 13 de Fidelidad Estricta 1:1 Stitch → Vue y Geometría Contenida de Modales en `AGENTS.md` y Fitness Function #9 en `ux-fitness.spec.ts` (bloqueo en `pre-commit` y CI contra modales sin `max-w-md`/`max-w-[340px]`, `@media (prefers-color-scheme: dark)` local, `<select>` nativos en vistas Stitch y controles duplicados) | Usuario (Aprobación explícita en sesión) | `[LOCKFILE-APPROVED]` |
| 2026-12-03 | LF-016 | Fase 1 Arnés de Verificación Determinista (Pista A): 11 archivos (`.githooks/pre-commit`, `architecture-guard.yml`, `verify-ux-governance.mjs`, `LOCKFILE.md`, `supabase/config.toml` `auto_expose_new_tables = false`, `verify-code-walls.mjs`, `verify-db-parity.mjs`, `verify-cross-tenant-rpcs.mjs`, `scripts/audit/run-readonly-db-audit.mjs`, `contracts/baseline-walls.json`, `code-walls-fitness.spec.ts`) | Usuario (Aprobación explícita Decisión A) | `[LOCKFILE-APPROVED]` |
| 2026-12-04 | LF-016 | Fase 2 Arnés de Verificación Determinista — Infraestructura Capa 2 / Caja Negra (Pista A): `contracts/approved-contracts.json`, `render-contract-summary.mjs`, `verify-contract-governance.mjs`, `verify-contract-coverage.mjs`, `run-blind-verifier.mjs`, `run-contract-sql-tests.mjs`, `verify-deploy-ci-gate.mjs`, `shared_test_tenants.sql`, `contract-harness-fitness.spec.ts`, hooks, `verify-ux-governance.mjs`, `architecture-guard.yml` y Plan B en `deploy/SKILL.md` | Usuario (Aprobación explícita Opción B Fase 2) | `[LOCKFILE-APPROVED]` |
| 2026-12-06 | LF-016 | Fase 3.0B Blindaje Arnés E2E: `.github/workflows/e2e-browser-guard.yml`, `frontend/playwright.config.ts`, `frontend/e2e/fixtures/walls.ts`, `scripts/e2e/seed-e2e-local.mjs` en `GUARDRAIL_EXACT_FILES` y `LOCKFILE.md` | Usuario (Aprobación explícita Fase 3.0B) | `[LOCKFILE-APPROVED]` (rama `feat/fase3-0b-e2e-employees-and-lock`) |
| 2026-12-24 | LF-016 | Guardián Mínimo de Docs de Agentes: `frontend/src/__tests__/architecture/agent-docs-fitness.spec.ts` (Fase B del plan de saneamiento de memoria/`AGENTS.md`, v2 con Ajustes 1 y 2) y alta del guardián en `GUARDRAIL_EXACT_FILES` vía PR #1 | Usuario (Aprobación explícita del plan v2) | `[LOCKFILE-APPROVED]` (rama `chore/agent-docs-cleanup-and-guardian`) |

---

## 🚨 Violaciones

Si un agente modifica una funcionalidad protegida SIN aprobación:

1. El cambio debe ser **revertido inmediatamente**
2. Se debe documentar en `01_REQUIREMENTS/discussions/lockfile-violations.md`
3. El agente debe explicar por qué no siguió el protocolo

---

## ✅ Funcionalidades NO Protegidas (Libre Modificación)

Aplica **únicamente a cambios internos dentro de vistas ya registradas en `ux-manifest.json`** (sin alterar rutas, `App.vue`, `BottomNav.vue`, `baselineDebt` ni crear vistas nuevas):

- Estilos CSS y animaciones dentro de vistas existentes
- Textos y labels de UI sujetos a la **Regla 12.3 (Economía Verbal — Estándar POS)** y `ux-fitness.spec.ts` #8 (sin introducir `alert()`, `confirm()`, `prompt()`, `vue-toastification`, `material-icons`, jerga interna ni párrafos operativos `> 25` palabras)
- Orden de elementos visuales internos que no afecten `App.vue`, `BottomNav.vue` ni las Top Tasks
- Subcomponentes internos nuevos dentro de un Contexto existente que no alteren los elementos protegidos (`LF-001` a `LF-016`)
- Documentación fuera de `LF-013` y `.agent/`
- Tests unitarios y de integración fuera de `LF-015`
