# Changelog

All notable changes to this project will be documented in this file.

## [2.0.0] - 2026-12-27

### Added
- **Rediseño Integral `Mostrador Cálido` (Claro + Oscuro `.dark`, `UX-ADR-010` a `UX-ADR-013`, PR #95):**
  - **C6 Reportes e Historiales (`UX-ADR-010`):** rediseño en 4 pestañas hermanas (`FinancialDashboardTab`, `ProductPerformanceTab`, `ShoppingListTab`, `AuditHistoryTab`), modales `HistoryMovementDetailModal` y `ShiftForensicDetailModal`, y RPCs SQL (`20261221220000_c6_reports_redesign_rpcs.sql`).
  - **Shell, Dashboard, BottomNav 4 Destinos, AdminHub y POS (`UX-ADR-011`):** consolidación de `BottomNav` a 4 destinos, rediseño editorial de `DashboardView`, `AdminHubView`, `POSView`, `POSNumpad`, `CheckoutModal`, `WeightCalculatorModal`, `PersonalWithdrawalModal` y `RefundModal` en acordeón con píldoras de motivo y stepper.
  - **Privacidad de Caja y Modernización Transversal (`UX-ADR-012`):** privacidad de caja y detalle forense condicional, rediseño completo de `CashControlView` (y pestañas de turno/gastos), `ClientListView`, `ClientDetailView`, `ClientFormModal`, `SuppliersView` (directorio, CxP y `PayInvoiceModal`), `EmployeeManagerView`, `EmployeeFormModal` y ecosistema de Notificaciones (`NotificationCenterView`, `NotificationSecurityWidget`, `GlobalAccessRequestModal`).
  - **C7 Administrar Cuenta (`/account`, `UX-ADR-013`):** nueva vista `AccountSettingsView` accesible desde `UserProfileSidebar`, respaldada por `accountRepository`, bitácora `store_account_change_logs` y RPCs `rpc_obtener_cuenta_tienda` / `rpc_actualizar_cuenta_tienda` con cuota de servidor de 3 cambios cada 30 días (`20261224203000_account_management.sql`).
- **Guard de Autoridad en Reembolsos Pesables (`20261218195200_guard_weighable_full_refund.sql`):** validación en servidor sobre `rpc_procesar_reembolso_item` exigiendo devolución total del remanente para productos Valor/Peso (`is_weighable = true`) y cantidades enteras para productos por unidad.
- **Principios Cognitivos y Leyes UX:** incorporación de 15 principios cognitivos en `DESIGN.md`.

### Changed
- **Endurecimiento de Arquitectura y Seguridad (PRs #82–#94):** aislamiento de `pin_hash` en esquema `private`, eliminación de ciclos de importación en frontend, unificación de capas de caché (`SDD-028`), encapsulación de Supabase en repositorios, eliminación de `any` en capa de datos, paridad `0-diff` de `database.types.ts` y Guardián de Docs de Agentes (`agent-docs-fitness.spec.ts`).
- **Selectores E2E y Contrato SQL:** actualización de 4 specs Playwright (`01`, `05`, `07`, `09`) al nuevo sistema de diseño y alineación de `get_smart_supply_report.test.sql` a la firma de 3 argumentos.

### Verification
- `vue-tsc --noEmit`: 0 errores en archivos de producción.
- `npm run test`: 52 archivos / 387 tests Vitest pasando.
- `npm run build`: exitoso con PWA precache (`1442.52 KiB`).
- CI en GitHub Actions (`c9df48c`): `architecture-guard` ✅ (Aduana, Fitness, UX-Gov, Code-Walls, Contratos SQL y paridad `database.types.ts`), `e2e-browser-guard` (16/16 Playwright) ✅ y `Vercel` ✅.
- Producción Supabase (`ihtjocmhzuliwwvdzfnz`): migraciones `c6_reports_redesign_rpcs`, `guard_weighable_full_refund` y `account_management` aplicadas y verificadas.

## [1.9.0] - 2026-11-25

### Added
- **Ola 2 UX — Consolidación por Contextos C1–C7 (`UX-ADR-002` a `UX-ADR-009`):**
  - **C1 Mostrador POS:** guardias de crédito/offline en Checkout, Retiro Personal extraído, y Read Model FIFO en Reembolsos (`rpc_buscar_ventas_para_reembolso` con `fifo_batches`); bloqueo de turnos `+24h`.
  - **C2 Caja y Gastos:** gastos OPEX exclusivos del Admin (`rpc_registrar_gasto_v2`) y Read Model `rpc_obtener_gastos_turno`.
  - **C3 Inventario:** entrada masiva atómica (`rpc_registrar_entrada_masiva`), salidas logísticas con lote explícito (`p_batch_id`), `inventory_batches.expiration_date`, e inventariado físico con caja cerrada (`rpc_obtener_lotes_activos_tienda`, `rpc_aplicar_inventariado_fisico`).
  - **C4 Cartera:** resumen global de cartera en SQL (`rpc_admin_get_clients`) y política de cupo global (`rpc_actualizar_cupo_credito_global`).
  - **C5 Proveedores y CxP:** workspace consolidado en `SuppliersView` con Read Model (`rpc_obtener_cuentas_por_pagar`, `rpc_obtener_proveedores_con_cxp`, `rpc_crear_factura_proveedor`).
  - **C6 Centro de Inteligencia:** `/reports` como hub único (`ReportsHubView`) y `get_sale_detail` exclusivo Admin con `client_id`/`product_id`.
  - **C7 Shell Global (`UX-ADR-009`):** árbitro de overlays N5 en `App.vue`, enrutador N4 de notificaciones y deuda `baselineDebt` reducida fuera de C8.
- **Migraciones SQL de la Ola 2 (`20261124180000` a `20261125100000`):** `20261124180000_ola2_c2_...`, `20261124200000_ola2_c3_...`, `20261125003000_ola2_c3_...`, `20261125020000_ola2_c5_...`, `20261125060000_ola2_c4_...`, `20261125080000_ola2_c1_...`, `20261125100000_ola2_c6_...`.

### Changed
- Vistas retiradas y absorbidas por rutas canónicas: `PayablesView` (alias `/payables` → `/suppliers`), `FinancialDashboardView` e `HistoryView` (aliases → `/reports`). `ExpensesView` ya no existe como vista independiente.
- `PRODUCT.md` actualizado a la superficie operativa vigente.

### Fixed
- **Condición de carrera en `useCriticalAlerts.ts`:** el temporizador de 300 ms de `dismissAlert()` ya no borra una alerta crítica nueva (PR #15).

### Verification
- `npm run test`: 41 archivos / 276 tests pasando; `npm run build` en verde sobre `master` (`18236cb`).

## [1.8.0] - 2026-11-19

### Added
- **FASE 3 — Matriz de Permisos Cerrada (4 Llaves), Caja Multicanal, Auditoría Admin-Only, Clientes/CxP, Salidas `$0`, Reembolsos `"merma"` y P&L de 4 Pilares (Olas 1–5, `CHK-101` a `CHK-512`):**
  - **Ola 1 — Cimientos Transversales y RBAC (`20261119160000`):** Esquema cerrado de 4 permisos (`canManageInventory`, `canFiar`, `canOpenCloseCash`, `canManageRefunds`), helpers centralizados (`is_store_admin`, `assert_store_admin`, `assert_employee_permission`, `resolve_actor_snapshot`), snapshot histórico inmutable (`actor_name`/`actor_role`), continuidad operativa `<24h` en pases diarios y unificación de canales (`efectivo`, `nequi`, `llave_bre`) erradicando `daviplata` y `bre`.
  - **Ola 2 — Caja Dedicada POS y Cierre Asistido (`20261119173000`):** Propiedad estricta del turno (`cerrar_caja`), Cierre Asistido de 3 intentos sin fuga de esperados (`Arqueo Ciego`), protocolo de turno expirado `+24h` (`rpc_check_and_force_close_shifts`, `rpc_reconciliar_cierre_forzado`), gastos OPEX en 5 categorías (`Servicios`, `Nomina`, `Transporte`, `Mantenimiento`, `Insumos`) e integración persistente de alertas en `notifications`.
  - **Ola 3 — Reportes, Auditoría Admin-Only y Turno Actual (`20261119183000`):** Blindaje `assert_store_admin` y RLS sobre historial, auditoría y Evidence Hub; detalle forense multicanal de turno (`rpc_get_comprehensive_shift_report`, `ShiftForensicDetailModal.vue`) y vista operativa `MyShiftMovementsView.vue` (`rpc_obtener_mis_movimientos_turno`).
  - **Ola 4 — POS, Retiro Personal `$0`, Clientes `canFiar` y CxP Admin-Only (`20261119220000`):** Modalidad `consumo_personal` (`$0` en caja con trazabilidad de costo FIFO y referencia retail), cupo de crédito global por defecto para clientes nuevos (`rpc_actualizar_cupo_credito_global`), blindaje `canFiar` y bloqueo de anulación fiada con saldo abonado, y facturas CxP 100% Admin-only (`rpc_pay_supplier_invoice` con canal `externo`).
  - **Ola 5 — Inventario Completo, Salidas `$0`, Reembolsos `"merma"` y P&L 4 Pilares (`20261120000000`):** Desacoplamiento total entre Inventario y `supplier_invoices`; flujo de Salidas Logísticas `$0` (`StockOutputsView.vue`, `rpc_registrar_salida_logistica`) y contra-movimientos en Kardex (`rpc_registrar_contra_movimiento`, `KardexModal.vue`); endurecimiento de `canManageInventory` en catálogo, lotes y entradas; gestor de reembolsos en POS (`RefundModal.vue`, `rpc_procesar_reembolso_item`) con switch único `"merma"` operando incluso con `stock = 0` y guardia `SALE_HAS_PARTIAL_REFUNDS`; reporte `rpc_get_comprehensive_financial_report` sin doble conteo entre reembolsos y OPEX y módulo Admin de Consumos Personales consolidado y por perfil.
  - **Verificación (`56/56 ✅`):** Suites SQL transaccionales (`test_ola1_sql.sql`..`test_ola5_sql.sql`), 29 archivos / 205 tests Vitest pasando, `vue-tsc` con 0 errores en producción y build de producción en verde.

## [1.7.1] - 2026-10-31

### Fixed
- **Seguridad y Criptografía de Personal (`crear_empleado`, `actualizar_pin_empleado`, `request_employee_access`):**
  - **Resolución de Esquema `pgcrypto`:** Se corrigió el error `42883 gen_salt(unknown) does not exist` y `crypt(text, text) does not exist` incorporando `SET search_path = public, extensions` y calificando explícitamente `extensions.crypt(...)` y `extensions.gen_salt('bf')` en todos los RPCs de gestión de credenciales de empleados.
  - **Resiliencia ante Hashes Inválidos o Vacíos:** Protección defensiva en `request_employee_access` que captura excepciones `22023 invalid salt` ante registros legados sin PIN configurado (`pin_hash = ""`), respondiendo formalmente con código de rechazo `INVALID_CREDENTIALS` en lugar de quebrar el motor de base de datos.
  - **Sanitización de Auditoría Forense:** Resolución desacoplada de `actor_id` en inserciones a `audit_logs` mediante `(SELECT id FROM public.employees WHERE id = auth.uid())`, eliminando el riesgo de Foreign Key Violation en operaciones administrativas ejecutadas por dueños/admins.
  - **Especificaciones Actualizadas:** Sincronización de deudas técnicas `D-4` y `D-5` en `SDD_003_GESTION_EMPLEADOS.md` (v2.1) y `D-6` en `SDD_001_SEGURIDAD_DIARIA.md`.
  - **Migración Certificada en Producción:** `20261031140000_fix_employee_pgcrypto_search_path.sql` aplicada y verificada con pruebas reales en vivo.

## [1.7.0] - 2026-10-24

### Added
- **Integridad de la Tríada (Offline, Sesiones y Ciclo Contable de Caja):**
  - **Normativa & Políticas (`FRD-012-01`, `FRD-013`, `FRD-017`):**
    - Especificación formal de límites offline: cola máxima de 50 transacciones (`RN-OFF-01`), congelación de precios históricos (`RN-OFF-04`), restricción de fiados y clientes nuevos offline (`RN-OFF-02`), e imputación de venta a sesión activa al momento del registro (`RN-OFF-07`).
    - Ciclo de vida de pase diario y concurrencia: validez hasta las 23:59:59 con extensión para turnos nocturnos de caja activa que cruzan medianoche (`RN-013-01`), concurrencia máxima de 6 terminales por tienda (`RN-013-02`), y reactividad del estado de caja en presencia (`RN-013-04`).
    - Ciclo contable de caja: límite de turno de 24 horas continuas (`RN-017-01`), cierre forzado automático con compuerta de reconciliación ciega obligatoria que bloquea apertura de nuevos turnos (`RN-017-02`, `RN-017-03`), y saneamiento de deudas contables `D-1`, `D-2`, `D-6` y `D-7`.
  - **Especificaciones de Diseño & Auditorías PAC (v3.0.0):**
    - Redacción desde cero bajo PAC-SDD v2.0 de `SDD_012_SINCRONIZACION_OFFLINE.md`, `SDD_013_GESTION_SESIONES.md` y `SDD_017_CICLO_CONTABLE_Y_SESIONES.md`.
    - Archivo y derogación formal de versiones obsoletas en `documentation/01_requirements/archive/`.
    - Reportes de auditoría de interfaz `PAC_UXD_SDD_012.md`, `PAC_UXD_SDD_013.md`, `PAC_UXD_SDD_017.md` y reporte técnico consolidado `auditoria_comparativa_sdd_fase2.md`.
    - Sincronización del Catálogo Maestro (v2.1), Mapa de Lógica Global (v3.2) y Registro Vivo de Contratos (RVC).
  - **Base de Datos & Seguridad (Supabase Migration `20261024170000`):**
    - Eliminación de restricción foránea `fk_audit_user` en `audit_logs` permitiendo trazabilidad de auditoría para cajeros anónimos y empleados (Deuda D-1).
    - Inclusión de columna indexada `actor_id UUID REFERENCES employees(id)` en `cash_movements` (Deuda D-2).
    - Ajuste en `get_current_store_id()` y `get_employee_id_from_session()` para admitir pases del día anterior en turnos nocturnos continuos menores a 24 horas (`RN-017-01`).
    - Refuerzo en `abrir_caja` para abortar con código `RECONCILIATION_REQUIRED` ante turnos forzados no reconciliados y aislamiento de seguridad `assert_store_access` (Deuda D-7).
    - Saneamiento de `rpc_reconciliar_cierre_forzado` desacoplándolo de cuentas `auth.users`.
    - Extensión de firma en `rpc_procesar_venta_v3` (10 parámetros) para registrar `origin_session_id` y `sold_by`, permitiendo imputación contable a sesión cerrada con actualización de saldo esperado y registro de auditoría `LATE_SYNC_UPDATE` (Deuda D-6).
  - **Frontend & Capa de Sincronización (Vue 3 / Pinia / TypeScript):**
    - `syncQueue.ts`: preservación del precio unitario histórico en el payload sincronizado y envío de trazabilidad de sesión y empleado.
    - `presence.ts`: vinculación reactiva al estado del `cashRegisterStore` para reflejar con precisión si la caja se encuentra abierta.
    - `LoginView.vue`: precarga automática del alias recordado para solicitud de pase diario con 1 toque tras expirar a medianoche.
    - Regeneración íntegra de tipos de base de datos (`database.types.ts`).
    - Cobertura de pruebas unitarias (`triad_integrity.spec.ts`) con 100% de tests exitosos (14 suites / 79 tests).

## [1.6.0] - 2026-10-17

### Added
- **Architecture & Documentation (PAC-SDD v2.0 & PAC-UXD):**
  - Rectificación integral de los 36 SDDs al estándar PAC-SDD v2.0 (`SDD_001` a `SDD_027`) y archivo formal de especificaciones obsoletas (`SDD_010`, `SDD_016`) en `_deprecated/`.
  - Auditoría estructural de la interfaz mediante el protocolo `/pac-uxd` generando 21 reportes de discrepancia (`PAC_UXD_001` a `PAC_UXD_027`) y sincronizando el Registro Vivo de Contratos (`RVC_registro_vivo_contratos.md`).
- **Database & Backend Authority (Supabase Waves 1–6):**
  - **Multicanalidad y Arqueo Ciego (`cash_sessions`, `cash_movements`):** Nuevas columnas `category`, `payment_method`, `voucher_ref`, `expected_balances`, `actual_balances` y `discrepancies`. RPCs `rpc_get_pending_Yesterday_sessions`, `rpc_close_expired_session`, `rpc_get_cash_control_summary` y `rpc_register_cash_movement` actualizados para inicializar canales digitales en \$0 y preservar el arqueo ciego sin filtrar saldos esperados antes del conteo.
  - **Ventas, Anulaciones e Idempotencia Offline (`rpc_procesar_venta_v3`, `rpc_anular_venta`, `rpc_procesar_devolucion`):** Creación de `rpc_procesar_venta_v3` con soporte para `p_idempotency_key` y resolución de duplicados (`DUPLICATE_RESOLVED`). Anulación de ventas atada a turno abierto y canal original (`voided_at`, `void_session_id`). Devoluciones multicanal con validación de fondos por canal y registro tipificado como `Reembolso`.
  - **Inventario, Lotes FIFO y Paginación (`rpc_get_products_paginated`, `rpc_get_kardex_history`, `rpc_assign_supplier_bulk`):** Paginación progresiva en servidor (20 ítems), historial Kardex filtrable por fechas/tipo/empleado, asignación masiva de proveedores y alerta de demanda reprimida/umbral de silencio en `get_smart_supply_report`.
  - **Cuentas por Pagar, Clientes y Empleados (`rpc_get_supplier_invoices_paginated`, `rpc_pay_supplier_invoice`, `rpc_get_clients_filtered`, `rpc_get_client_ledger_paginated`):** Normalización Title Case de proveedores (`trg_normalize_supplier_name`), pago multicanal de facturas con opción de registro en caja, filtros de cartera y paginación del libro mayor de clientes.
  - **Seguridad Diaria, Sesiones y Dispositivos (`rpc_gestionar_dispositivo`, `expire_daily_passes`):** Corrección de `expire_daily_passes()` para que el cierre de turno de caja no revoque el pase diario (Decisión `D-03`), consolidación del límite de 3 reintentos (`RN-7`) y revocación remota inmediata de sesiones concurrentes (`H15`).
- **Frontend & UX Alignment (Vue 3 / Pinia Waves 1–6):**
  - **Arqueo Ciego y Caja Multicanal (`CashControlView.vue`, `ForcedCloseAuditModal.vue`, `ExpensesModal.vue`, `CashHistoryCard.vue`):** Eliminada toda exposición prematura del saldo esperado del sistema antes de confirmar el conteo físico; soporte para selección de categoría OPEX obligatoria y filtro histórico de turnos por rango de fechas.
  - **POS, Ventas y Cola Offline (`POSView.vue`, `SaleDetailModal.vue`, `ReturnProductModal.vue`, `syncQueue.ts`, `SyncStatusModal.vue`):** Conectada la anulación de ventas y devoluciones multicanal al backend; indicador permanente de capacidad de cola offline (`X/50`), alerta al 80% y bloqueo al 100%; migración de sincronización offline a `rpc_procesar_venta_v3` con llave de idempotencia y bloqueo de creación offline de clientes (`RN-OFF-01`).
  - **Inventario, Clientes, Finanzas y Seguridad (`InventoryView.vue`, `ProductFormModal.vue`, `KardexModal.vue`, `ClientsView.vue`, `ClientDetailView.vue`, `AccountsPayableView.vue`, `BusinessHealthView.vue`, `UpdatePasswordView.vue`):** Paginación progresiva ("Cargar más"), selector de lotes FIFO en POS y mermas, filtro por empleado en salud del negocio (Pilar 4) y política de contraseñas `POL-SEC-03` con cierre de sesiones remotas (`scope: 'others'`).

## [1.5.8] - 2026-10-09

### Added
- **Requirements (FRD Cross-Analysis Amendments - Últimos Hallazgos):**
  - **FRD-007 (Sales & Voiding - Hallazgos 9, A, B):** Especificación de filtros en historial de ventas por turno (Nº ticket, canal, estado). Definición estricta de "Anulación de Ventas": reversión contable atada al canal de pago original, protección de inmutabilidad en turnos cerrados (exigencia de turno abierto para la operación), y reversión logística del inventario.
  - **FRD-006 (Inventory - Hallazgo 11):** Navegación y filtrado en el Historial Kardex. Se exigen filtros combinables por rango de fechas (7 días por defecto), tipo de movimiento y empleado responsable para facilitar la auditoría operativa.
  - **FRD-026 / FRD-004 (Expenses - Hallazgo 12):** Categorización OPEX obligatoria. El registro de gastos ahora exige seleccionar una categoría predefinida (Servicios, Nómina, Transporte, Mantenimiento, Insumos, Reembolso) además del motivo en texto libre, garantizando la compatibilidad con el agrupamiento matemático del reporte financiero (FRD-018).

## [1.5.7] - 2026-10-09

### Added
- **Requirements (FRD Cross-Analysis Amendments - Hallazgo 8):**
  - **FRD-005 (Audit & Traceability - Evidence Hub):** Especificación del filtro temporal en el Evidence Hub centralizado. Selección de rango de fechas desde–hasta (extremos inclusivos, días completos) sobre el timestamp de los eventos, atajos rápidos (Hoy, Ayer, Últimos 7 días, Últimos 30 días), rango por defecto de los últimos 7 días consistente con reportes de caja, combinación con filtros de dominio y tipo de evento, respuesta contextual ante consultas vacías, integración con paginación progresiva de FRD-006 y homologación para consultas de historiales contextuales (ej. perfil de cliente).

## [1.5.6] - 2026-10-04

### Added
- **Requirements (FRD Cross-Analysis Amendments - Hallazgo 7):**
  - **FRD-006-02 (Refunds Manager):** Multicanalidad y trazabilidad integral en devoluciones de clientes. Selección obligatoria de canal de egreso con Efectivo preseleccionado por defecto, registro obligatorio del canal de venta original mediante lista desplegable, validación de fondos por canal en el turno activo sin sobregiros ni compensaciones ficticias, tipificación del egreso como Reembolso para el cálculo de Ingresos Netos (FRD-018), y vinculación atómica bidireccional entre el egreso de caja y el incremento de inventario.

## [1.5.5] - 2026-10-02

### Added
- **Requirements (FRD Cross-Analysis Amendments - Hallazgo 6):**
  - **FRD-004 / FRD-020 (Cash Control & Multichannel):** Especificación de base de apertura de caja multicanal. El fondo de cambio declarado en la apertura se asigna exclusivamente al canal EFECTIVO, mientras que los canales digitales (Nequi, Llave BRE) se inicializan automáticamente con base $0 cada turno. Se conectó formalmente con el arqueo desglosado de cierre garantizando el cálculo íntegro del saldo esperado por canal.

## [1.5.4] - 2026-09-24

### Added
- **Requirements (FRD Cross-Analysis Amendments - Medium Severity 13-20):**
  - **FRD-006 (Inventory):** Estrategia transversal de paginación con carga progresiva de 20 en 20 bajo demanda e indicador de totales para listados de alta cardinalidad (Hallazgo 13).
  - **FRD-003 (Employees):** Navegación del listado de empleados con filtro por estado activo/inactivo y búsqueda por nombre/alias (Hallazgo 14).
  - **FRD-013 (Sessions):** Regla RN-013-07 y Caso E para liberación remota de sesión individual por el Administrador a través de revocación de dispositivos (Hallazgo 15).
  - **FRD-014 (Forced Sale):** Regla RN-014-06 ratificando que la venta forzada pasa por el checkout multicanal estándar del POS (Hallazgo 16).
  - **FRD-018 (Operational Control):** Filtro opcional por empleado en la consulta consolidada para aislar métricas del Pilar 4 (Hallazgo 17).
  - **FRD-019 / FRD-006-01-01 (Accounts Payable & Inventory Entries):** Normalización automática del nombre de proveedor (trim + título) y autocompletado en facturas y movimientos de entrada (Hallazgo 18).
  - **FRD-009 (Clients):** Paginación progresiva para el historial de transacciones en el perfil de cliente individual (Hallazgo 19).
  - **FRD-012-01 / FRD-011 (Offline System & Error Handling):** Indicador visual permanente del estado de la cola offline ("X/Y ventas pendientes"), alerta al 80% y bloqueo crítico al 100% (Hallazgo 20).

## [1.5.3] - 2026-09-24

### Added
- **Requirements (FRD Cross-Analysis Amendments):**
  - **FRD-009 (Clients):** Especificación de filtros por estado de deuda (Todos, Con Deuda, Al Día), ordenamiento por nombre o monto de deuda, y opción (exclusiva para Admin) de visualizar clientes con borrado lógico (soft delete). Se añadieron los Casos de Uso E y F.
  - **FRD-007 / FRD-006-03 (Sales):** Especificación de búsqueda inteligente en POS con campo unificado. Detección automática entre PLU (búsqueda exacta) y nombre (búsqueda parcial). Carga progresiva de resultados desplegables priorizando la fluidez de la interfaz. Se añadió el Caso de Uso D y extensión de trazabilidad.

## [1.5.2] - 2026-09-20

### Added
- **Requirements (FRD Cross-Analysis Amendments):**
  - **FRD-006 / FRD-006-03 (Inventory):** Especificación de búsqueda parcial por nombre (≥2 caracteres), filtros por estado activo/inactivo, stock bajo, categorías y ordenamiento múltiple. Cierre de referencia para búsqueda por nombre en POS.
  - **FRD-027-01 / FRD-021 (Cash & Audit):** Navegación temporal en reportes de caja ratificando el turno como unidad atómica, listado cronológico de turnos y filtros por rango de fechas combinables con canales multicanal.
  - **FRD-019 (Accounts Payable):** Búsqueda parcial por proveedor, filtro por estado dinámico (Todas/Pendientes/Vencidas/Pagadas), filtro por fechas de creación, orden por defecto descendente por fecha de creación con alternancia descendente/ascendente.
  - **Analysis Artifact:** Documentación de análisis cruzado de 20 huecos lógicos entre FRDs (`ANALISIS_CRUZADO_HUECOS_LOGICOS_FRD.md`).

## [1.5.1] - 2026-07-24

### Fixed
- **Inventory (Stock Inicial al Crear Producto):**
  - **RPC `rpc_registrar_entrada`:** Soporte para usuarios administradores (`admin_profiles`) y validación de `quantity > 0` con códigos de error estandarizados.
  - **Frontend (`inventory.ts`):** Sustituida la llamada a `registerMovement()` por `registerEntry()` al crear productos con stock inicial. Eliminado el silenciado de errores, haciendo que cualquier fallo de stock inicial sea tratado como error bloqueante e informativo.

## [1.5.0] - 2026-07-23

### Added
- **Inventory (FIFO & Batches - Phase 4/5):**
  - **Batch Price Editing:** Edición directa de precios de costo y venta de lotes activos desde la interfaz (`BatchHistoryModal.vue`).
  - **Dynamic FIFO Sales:** Descuento y valuación de ventas basándose en el precio de venta real de cada lote consumido (RPC `rpc_procesar_venta_v2`).
  - **Batch Price RPC:** RPC `rpc_actualizar_precio_lote` para actualización segura de precios por lote.
  - **Architecture Doc:** FRD documentando la interacción `inventory_movements` -> `inventory_batches` -> `products`.

### Fixed
- **Database:** Eliminación de trigger obsoleto `trg_sales_to_cash` que causaba violaciones de constraint `cash_movements_amount_check` al insertar ventas iniciales en $0.
- **Database:** Corrección de nombres de columnas (`quantity_consumed`, `unit_cost`, `unit_price`) en `sale_item_batches` dentro de `rpc_procesar_venta_v2`.
- **Database:** Corrección de cálculo de `v_deficit` en `rpc_force_sale` al agrupar por `product_id`.

## [1.4.0] - 2026-07-18

### Added
- **Audit UI:** Filtro dinámico de sub-tipos de evento (`eventTypeFilter`) en el Historial para segmentar (ej: Ventas -> Anulaciones, Auditoría -> Login Fallido).
- **Audit UI:** Nueva pestaña "Créditos" en el Historial conectada al RPC `get_history_creditos`.
- **Client Detail:** Filtros por período (Hoy, Semana, Mes) implementados en el Historial de Transacciones del Cliente.

### Fixed
- **Security:** Ocultada la pestaña "Auditoría" en el Historial para perfiles de Cajero (exclusivo para Admins).
- **DB (Audit):** Implementada migración para tablas inmutables (append-only) de auditoría (Precios, Ventas, Seguridad, Caja).
- **DB (Audit):** Implementados triggers en BD para registro automático de eventos de auditoría, eliminando la delegación de esta responsabilidad al Frontend.


## [1.3.0] - 2026-07-17

### Added
- **Clients:** Historial de movimientos visible en la pantalla de detalle de cliente — compras fiadas y abonos aparecen en "Movimientos Recientes".
- **Clients:** Botón "Editar Cliente" en el menú de opciones del detalle de cliente (visible solo para Admins).

### Fixed
- **DB:** `client_transactions` convertida de TABLE a VIEW sobre `client_ledger` (`security_invoker=true`) — elimina la duplicidad de modelos y el historial vacío.
- **DB:** RPC `registrar_abono` ahora escribe en `client_ledger` en lugar de `client_transactions` — consistencia total del libro mayor.
- **DB:** Migración con backfill aplicada en producción para preservar historial existente.
- **Frontend:** `registerPayment` redirigido al RPC `registrar_abono` — elimina el doble cargo de deuda en ventas online.
- **Frontend:** `updateDebt` y `addTransaction` en `clientRepository` convertidos en no-ops cuando hay conexión — escrituras directas eliminadas.
- **Frontend:** Bug en `ClientFormModal` donde `cedula` no coincidía con la clave `cc` del dominio al editar.
- **Frontend:** Inyección de `storeId` en `updateClient` para cumplir validación RLS del adaptador.
- **Frontend:** `supabaseAdapter.update` ahora usa Supabase como fuente de verdad (no localStorage) antes del merge, evitando datos desactualizados con `store_id` vacío.

## [1.2.1] - 2026-07-11


### Fixed
- **Auth:** Corregir redirección del enlace de recuperación de contraseña que enviaba erróneamente al Login en lugar de a la vista de restablecer contraseña (`update-password`).

## [1.2.0] - 2026-02-22

### Added
- **Reports (Phase 5):**
  - **Intelligence Hub (`ReportsHubView`):** New peer-to-peer navigation architecture separating "Dashboard" and "History" into equal-weight tabs.
  - **Organic Widgets:** `InventoryHealthWidget` and `ClientLedgerWidget` for the Financial Dashboard with interactive deep-linking.
  - **Time-Series vs Snapshot Data:** Decoupled static DB payloads (Inventory, Clients) from dynamic date-filtered payloads (Sales, Top Products) in `financial.ts`.
  - **Backend RPCs:** `get_inventory_health`, `get_client_ledger_summary`, and `get_top_products_by_units`.

### Changed
- **UX:** Removed redundant Reports tab and "Historial Financiero" card from the Administration view to reduce cognitive load.
- **Store Architecture:** `financial.ts` strictly acts as a payload receiver mapping directly to Backend RPC structures without performing frontend math.

## [1.1.0] - 2026-02-15
### Added
- **History (Phase 4):**
  - Global search by ticket, client, product, or employee.
  - Custom date range selector with native date inputs.
  - Sale Detail Modal with line items, tax breakdown, and void status.
  - Enhanced summary bar with filtered totals.
  - New RPC `get_sale_detail` with strict store access control.
- **Financial Module (Phase 1):**
  - Initial database structure for cost tracking (`product_costs`, `supplier_orders`).
  - Financial RPCs for P&L and cost analysis.
  - `FinancialDashboardView` with real-time metrics (Sales, Costs, Gross Margin).
  - Comprehensive project documentation (FRD, Architecture, DB Alignment).

### Fixed
- **Security:** Critical vulnerability in `assert_store_access` fixed (referenced non-existent `admin_id` and `user_id` columns).
- **UX:** Fixed search query desynchronization on tab change in History view.
- **Performance:** Added proper cleanup for debounce timeouts.

### Changed
- **Documentation:** Added `documentation/` folder with full project specs.
- **Database:** Strengthened RLS policies for `stores` and `employees`.
