# Bitácora de Decisiones de Arquitectura UX (`UX-ADR-LOG`)

> **Regla del Protocolo de 2 Commits Separados (Local y CI):**  
> Todo cambio en la Zona de Gobernanza UX (`ux-manifest.json`, `UX_ARQUITECTURA_SISTEMA.md` o `UX_ADR_LOG.md`) debe registrarse primero aquí como una nueva entrada `## UX-ADR-XXX: ...` con las **4 secciones obligatorias del Gate UX-0** y guardarse en un commit arquitectónico exclusivo con el marcador `[UX-ARCH-APPROVED]` en el mensaje del commit **antes** de implementar código en vistas, router o componentes globales.  
> **Regla operativa en CI (`architecture-guard`):** En cambios estructurales futuros, **Commit 1 (`arch(ux)`)** y **Commit 2 (`feat/refactor`)** deben viajar como **2 commits separados dentro del mismo PR** hacia `master`, de modo que `ux-fitness.spec.ts` valide la paridad 1:1 en verde al evaluar el `HEAD` del PR en GitHub Actions mientras `verify-ux-governance.mjs --ci` verifica la separación por commit.  
> Los encabezados históricos `## UX-ADR-XXX` son inmutables (prohibido borrarlos) y las rutas del contexto `C8` (`blindada`, incluyendo `GatekeeperPending.vue`) permanecen protegidas por la **Regla 11** de [`.agent/AGENTS.md`](../../.agent/AGENTS.md) sin alterarse salvo autorización explícita del usuario.

---

## Plantilla Obligatoria (`UX-ADR-XXX`)

```markdown
## UX-ADR-XXX: [Título breve de la decisión]
- **Fecha:** YYYY-MM-DD
- **Estado:** Propuesto | Aprobado | Supersedido
- **Contexto(s) / Rutas afectadas:** [C1..C8, paths exactos]

### 1. Contexto y Objeto (ORCA)
[A qué Contexto (C1–C8 o C9+) y Objeto pertenece, y por qué no vive en su hogar canónico existente.]

### 2. Verdad Contable (Read Model / Invariante)
[Qué Read Model del servidor ve el usuario antes de confirmar y qué invariante SQL/RPC respalda la operación.]

### 3. Arquetipo, Señalización y Top Tasks
[Qué Arquetipo (A–F o Hub) y niveles de señalización (N1–N5) instancia, y su impacto en toques sobre las 5 Top Tasks.]

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
[Qué ruta duplicada, modal redundante, deuda de baselineDebt o botón huérfano se consolida o retira.]
```

---

## UX-ADR-000: Adopción de Gobernanza UX en 5 Capas y Blindaje en 5 Anillos
- **Fecha:** 2026-11-21
- **Estado:** Aprobado (`[UX-ARCH-APPROVED]` `[LOCKFILE-APPROVED]`)
- **Alcance inicial verificado:** 29 rutas de `frontend/src/router/index.ts` (28 permanentes + `/sys-audit` `DEV`-only) + 1 subvista embebida (`frontend/src/views/GatekeeperPending.vue` dentro de `LoginView.vue`) + 6 overlays globales en `frontend/src/App.vue` + deuda base congelada (`baselineDebt`).

### 1. Contexto y Objeto (ORCA)
Se establece la cartografía fundacional completa de **Tienda Barrio Pro** dividida en **8 Contextos Delimitados (`C1–C8`)**, más el lanzador `Shell` (`DashboardView.vue`) y `Dev` (`SystemAuditView.vue`). Toda entidad operativa (`Producto`, `Turno de Caja`, `Cliente`, `Proveedor`, `Factura CxP`, `Empleado`, `Venta`) queda anclada a un Hogar Canónico en [`ux-manifest.json`](./ux-manifest.json), evitando que nuevos FRDs sigan generando rutas o modales huérfanos. Las rutas de `C8` (y `GatekeeperPending.vue`) quedan registradas únicamente a nivel cartográfico bajo blindaje estricto de la **Regla 11**.

### 2. Verdad Contable (Read Model / Invariante)
Se formaliza el vínculo entre *Backend Authority* (`SPEC_001`) y UX mediante el **Event Storming de Integridad** (obligatorio en todo Arquetipo `D` y en cualquier flujo que toque dinero, fiado, CxP o stock FIFO): antes de confirmar una mutación, la UI debe presentar el *Read Model* real del servidor (capas FIFO, saldo de factura, estado de turno, límite de crédito) e impedir cálculos locales o mutaciones destructivas de historia contable.

### 3. Arquetipo, Señalización y Top Tasks
Se adopta el catálogo cerrado de **6 Arquetipos (`A–F`) + `Hub`**, la protección de las **5 Top Tasks** de mostrador contra fricción adicional, y la **Matriz de Señalización `N1–N5`** con jerarquía única de arbitraje en `App.vue` para los 6 overlays globales (`GlobalNetworkHandler`, `OfflineBanner`, `LegalComplianceGate`, `GlobalAccessRequestModal`, `PinUnlockModal`, `ToastNotification`).

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
En **Ola 0** no se modifica código productivo Vue/SQL/Auth; en su lugar se **congela la deuda preexistente** en `baselineDebt` dentro de `ux-manifest.json` (3 archivos con `alert`/`confirm`, 8 archivos con `vue-toastification` y 2 archivos con `material-icons`), se marcan las rutas candidatas a consolidación o retiro (`/my-shift-movements`, `/expenses`, `/stock-outputs`, `/payables`, `/admin/financial-dashboard`, `/history`) para **Ola 1 y Ola 2**, y se instala el blindaje mecánico (`ux-fitness.spec.ts` + `.githooks/` + `verify-ux-governance.mjs` + GitHub Actions) para bloquear al 100% cualquier violación nueva desde el día 1.

---

## UX-ADR-001: Endurecimiento de Guardarraíles UX de Ola 0
- **Fecha:** 2026-11-21
- **Estado:** Aprobado (`[UX-ARCH-APPROVED]` `[LOCKFILE-APPROVED]`)
- **Alcance:** `documentation/03_ui_ux_design/ux-manifest.json`, `documentation/03_ui_ux_design/UX_ADR_LOG.md`, `frontend/src/__tests__/architecture/ux-fitness.spec.ts`, `scripts/verify-ux-governance.mjs` (cero cambios en código productivo ni en `C8`/Regla 11).

### 1. Contexto y Objeto (ORCA)
Se incorpora el arreglo explícito `bottomNavRoutes` (`["/pos", "/inventory", "/reports", "/clients", "/admin"]`) en `ux-manifest.json` para anclar la barra de navegación global (`Shell` / `BottomNav.vue`) al contrato ejecutable, se incluye `UX_ADR_LOG.md` dentro de la zona protegida de Gobernanza UX y se valida en `ux-fitness.spec.ts` la correspondencia real entre los permisos declarados en el manifiesto y los bloqueos en `router.beforeEach`.

### 2. Verdad Contable (Read Model / Invariante)
Se refuerza la verificación AST de las guardias de permiso (`isAdmin`, `canManageInventory`, `canFiar`, `canOpenCloseCash`) sobre `router.beforeEach` de `frontend/src/router/index.ts` alineadas a `SDD-003-01` y se protege la integridad histórica de `UX_ADR_LOG.md` impidiendo la eliminación de decisiones previas, sin tocar lógica contable, SQL ni rutas blindadas (`C8` / Regla 11).

### 3. Arquetipo, Señalización y Top Tasks
Se protegen los 5 accesos directos de `BottomNav.vue` (Top Tasks de mostrador) exigiendo paridad 1:1 contra `bottomNavRoutes` y rutas canónicas registradas; además se acota el chequeo de overlays globales `N5` en `App.vue` exclusivamente a hijos directos del contenedor raíz importados desde `frontend/src/components/` para evitar falsos positivos con íconos Lucide o `BaseButton` dentro de `errorDetected`.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Se cierran 4 vectores de bypass detectados tras el despliegue inicial de Ola 0: reutilizar un `adrVersion` obsoleto en `ux-manifest.json`, dejar secciones vacías en nuevos `UX-ADR-XXX`, reducir silenciosamente bloques `it(` en `ux-fitness.spec.ts` y eliminar encabezados `## UX-ADR-XXX` históricos en `UX_ADR_LOG.md`, manteniendo congelado el `baselineDebt` sin agregar deuda nueva.

---

## UX-ADR-002: Consolidación de Contexto C2 en Workspace /cash-control y Gastos OPEX Exclusivos Admin
- **Fecha:** 2026-11-24
- **Estado:** Aprobado (`[UX-ARCH-APPROVED]` `[LOCKFILE-APPROVED]`)
- **Contexto(s) / Rutas afectadas:** `C2` (`/cash-control`; retiro de `/expenses` y `/my-shift-movements`)

### 1. Contexto y Objeto (ORCA)
Unifica el objeto `Turno de Caja` y sus relaciones `1:N` (`Gasto OPEX`, `Movimiento Propio del Turno`) en un solo Hogar Canónico `/cash-control` (`?tab=shift|expenses|movements`). Define acceso `requiresAuth` en router con pestañas segregadas por rol: `Turno` (`Admin` o `canOpenCloseCash`), `Gastos` (estrictamente `Admin`), `Mis Movimientos` (todos los autenticados).

### 2. Verdad Contable (Read Model / Invariante)
Blindaje en servidor con `assert_store_admin` en `rpc_registrar_gasto_v2` y nuevo RPC de lectura `rpc_obtener_gastos_turno` que devuelve la lista OPEX limpia (`movement_type = 'gasto'`) y `total_opex_expenses` calculado por PostgreSQL (cero `.reduce()` en cliente). Corrección del mapeo de `source === 'refund'` en `cashRegister.ts`, conectividad online obligatoria (`checkConnectivity: true`) y error inicial `N3` fail-closed.

### 3. Arquetipo, Señalización y Top Tasks
Mantiene Arquetipo `B/D` (Workspace + Hoja Transaccional `BaseModal` para gasto OPEX + Arquetipo `E` en tab `Mis Movimientos` + Compuerta `F` prioritaria en `+24h`/forzados). Validaciones de campo pasan a `N1` inline; éxito a `N2` (`ToastNotification.vue`); errores de sincronización/propiedad/intentos a `N3` persistente; cero fricción adicional a la Top Task #2 (abrir/cerrar caja).

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Se retiran 2 rutas y 2 vistas redundantes: `/expenses` (`ExpensesView.vue`, `LF-003`) y `/my-shift-movements` (`MyShiftMovementsView.vue`). Se eliminan violaciones de `DESIGN.md` en `C2` (emoji `⚠️`, `bg-gray-50`, `border-2`, modal custom, spinner genérico) sin aumentar `baselineDebt`.

---

## UX-ADR-003: Consolidación de Ficha de Producto C3, Entrada Masiva Atómica y Retiro de vue-toastification
- **Fecha:** 2026-11-24
- **Estado:** Aprobado (`[UX-ARCH-APPROVED]` `[LOCKFILE-APPROVED]`)
- **Contexto(s) / Rutas afectadas:** `C3` (`/inventory`, `/stock-entry`; retiro de modales huérfanos `BatchHistoryModal.vue` y `KardexModal.vue`)

### 1. Contexto y Objeto (ORCA)
Unifica el objeto `Producto` en `/inventory` mediante Ficha con 3 pestañas (`Datos | Lotes | Historial`) para edición de catálogo, gestión de lotes FIFO, bajas/mermas `$0` contextuales y Kardex; alinea todo el Contexto C3 al permiso único `canManageInventory` (o `Admin`), manteniendo `/stock-outputs` intacto hasta Parte 2 (`PR 2.1B-2`).

### 2. Verdad Contable (Read Model / Invariante)
Agrega `inventory_batches.expiration_date DATE`, amplía `rpc_registrar_salida_logistica(..., p_batch_id UUID DEFAULT NULL)` con selección explícita de lote o FIFO + permiso único `canManageInventory` + protección anti-doble-consumo en `bridge_movement_to_batch` (`LF-009`), y eleva `rpc_registrar_entrada_masiva` a operación atómica todo-o-nada con totales calculados exclusivamente en PostgreSQL (`total_entry_cost`, cero `qty * cost` o `.reduce()` en cliente).

### 3. Arquetipo, Señalización y Top Tasks
Mantiene Arquetipo `B` en `/inventory` con Ficha unificada + Hoja Transaccional `D` (`BaseModal`) para Merma/Salida por lote y Arquetipo `C` en `/stock-entry` con paleta dual `DESIGN.md` y `font-mono tabular-nums`; validaciones inline `N1`, confirmaciones unificadas `N2` vía `useNotifications()` (`ToastNotification.vue`), `BaseListSkeleton` en Kardex y cero fricción sobre Top Tasks.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Se eliminan 2 modales redundantes (`BatchHistoryModal.vue` y `KardexModal.vue`), el bloque duplicado de lotes al final de `ProductFormModal.vue`, los 3 mini-botones en tarjetas de `InventoryView.vue` y 3 archivos de `baselineDebt.legacyToastImportsAllowed` (bajando de 8 a 5: retiro de `ProductFormModal.vue`, `KardexModal.vue` e `InventoryView.vue`).

---

## UX-ADR-004: Creación de Ruta Canónica /inventory-count con Compuerta de Caja Cerrada y Retiro de /stock-outputs
- **Fecha:** 2026-11-25
- **Estado:** Aprobado (`[UX-ARCH-APPROVED]` `[LOCKFILE-APPROVED]`)
- **Contexto(s) / Rutas afectadas:** `C3` (alta de `/inventory-count` con `InventoryCountView.vue`; retiro de `/stock-outputs` y `StockOutputsView.vue`)

### 1. Contexto y Objeto (ORCA)
Establece `/inventory-count` (`InventoryCountView.vue`, Arquetipo `C`) como superficie masiva dedicada al conteo físico de estantería dentro de `C3` bajo guardia `canManageInventory`, y retira `/stock-outputs` (`StockOutputsView.vue`) dado que las mermas y salidas puntuales ya viven en la Ficha de Producto (`/inventory`).

### 2. Verdad Contable (Read Model / Invariante)
Introduce `rpc_obtener_lotes_activos_tienda` (1 sola consulta sin N+1 + verificación en servidor de caja cerrada) y `rpc_aplicar_inventariado_fisico` atómico todo-o-nada que exige caja cerrada (`CASH_REGISTER_MUST_BE_CLOSED`), calcula `delta = contado - current_stock` en PostgreSQL con bloqueo `FOR UPDATE` ordenado por UUID, impacta `$0` en caja/CxP y emite 1 sola notificación resumen al Admin.

### 3. Arquetipo, Señalización y Top Tasks
Instancia Arquetipo `C` precedido por Compuerta `F` (`N5`: bloquea si la caja está abierta o si existen operaciones pendientes en `syncQueue`), guía rápida colapsable de 3 pasos, botón `✓ Igual` de 1 toque, `BatchShelfSelector` solo cuando hay 2+ lotes activos, borrador local y errores `N3` fail-closed; cero toques añadidos a las 5 Top Tasks.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Elimina la ruta `/stock-outputs` y `StockOutputsView.vue` (que tenía `bg-gray-900` fijo y carecía de lotes FIFO), retira el acceso de mermas para empleados sin `canManageInventory` en `DashboardView.vue` y mantiene `baselineDebt` sin incremento.

---

## UX-ADR-005 — Consolidación de Proveedores y Cuentas por Pagar en /suppliers
- **Fecha:** 2026-11-25
- **Estado:** Aprobado
- **Contexto(s) / Rutas afectadas:** `C5` (`/suppliers?tab=suppliers|payables`, alias `/payables`; retiro de ruta paralela `/payables` -> `PayablesView.vue`)
- **Aprobación:** `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (`WO-OLA2-C5-001`)

### 1. Contexto y Objeto (ORCA)
Unifica los objetos canónicos `Proveedor` y `Factura CxP` (`1:N`) dentro del hogar único `/suppliers` mediante pestañas `?tab=suppliers|payables` y deep-links `?supplier=<uuid>&invoice=<uuid>`, eliminando la fragmentación histórica entre `/suppliers` y `/payables` y manteniendo `/payables` únicamente como alias compatible redirigido a `/suppliers?tab=payables`.

### 2. Verdad Contable (Read Model / Invariante)
Los KPIs globales `summary` (`total_debt`, `total_overdue`, `pending_count`, `overdue_count`) y `pending_balance` por factura se calculan exclusivamente en PostgreSQL dentro de `rpc_obtener_cuentas_por_pagar` sobre toda la tienda (sin truncamiento por `p_limit`, `p_offset` ni filtro de estado), y la deuda agregada por proveedor proviene de `rpc_obtener_proveedores_con_cxp`. El alta de facturas en `rpc_crear_factura_proveedor` prioriza la FK relacional `p_supplier_id` validada por tienda, con `assert_store_access` y `assert_store_admin` obligatorios. `PayInvoiceModal` sincroniza liquidez real de caja al abrirse y nunca calcula restas en cliente.

### 3. Arquetipo, Señalización y Top Tasks
Instancia el Arquetipo `B/D` (Workspace de Objeto `Proveedores | Cuentas por Pagar` + Hoja Transaccional `PayInvoiceModal` sobre `BaseModal` con Read Model de liquidez por canal `C2`). Aplica señalización `N1` inline para validaciones y sobregiro de canal, `N2` unificado mediante `useNotifications()` / `ToastNotification.vue`, `N3` persistente fail-closed con Reintentar ante error o caja cerrada/`+24h` (sin `border-l-4` ni emojis), y `N5` en `BaseModal` para confirmación destructiva de eliminación; cero toques añadidos a las 5 Top Tasks.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Elimina la ruta paralela `/payables` y el archivo `PayablesView.vue` (bajando de 27 a 26 rutas totales: 25 permanentes + 1 `DEV`-only) y reduce `baselineDebt` en `ux-manifest.json`: `nativeDialogsAllowed` pasa de `3 → 2` (se retira `SuppliersView.vue`) y `legacyToastImportsAllowed` pasa de `5 → 4` (se retira `PayInvoiceModal.vue`).

---

## UX-ADR-006 — Consolidación de Deuda Global de Cartera, Política de Cupo e Hidratación en C4
- **Fecha:** 2026-11-25
- **Estado:** Aprobado
- **Contexto(s) / Rutas afectadas:** `C4` (`/clients`, `/clients/:id`) y `C7` (`/admin` — retiro de formulario transaccional de cupo)
- **Aprobación:** `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (`WO-OLA2-C4-001`)

### 1. Contexto y Objeto (ORCA)
Consolida la jerarquía `Política de Cupo Global -> Cliente (1:N) Movimiento de Cartera` dentro del Contexto `C4` (`/clients` y `/clients/:id`). Reubica la configuración de `globalCreditLimit` desde `AdminHubView.vue` (`C7`) hacia `/clients` (modal exclusivo `isAdmin`), dejando a `AdminHubView` como lanzador puro (`Hub`).

### 2. Verdad Contable (Read Model / Invariante)
`rpc_admin_get_clients` calcula `total_portfolio_debt` y `debtors_count` en PostgreSQL sobre el 100% de los clientes activos (`is_deleted = false`) sin truncarse por paginación, búsqueda ni filtro, manteniendo acceso tanto a `Admin` como a empleados con `canFiar`. `ClientDetailView.vue` hidrata `client` y `creditAvailable` directamente desde `rpc_obtener_estado_cuenta_cliente`; el modal de abono sincroniza caja fail-closed (`throwOnError: true`) y `clientsStore.registerPayment` exige conexión online obligatoria sin escritura local optimista offline.

### 3. Arquetipo, Señalización y Top Tasks
Formaliza el Arquetipo `B/D` en `/clients/:id` (`ClientDetailView.vue`), migra validaciones de sobre-abono y errores de RPC o cupo global a alertas `N1` inline sin `showWarning` ni doble toast, añade banners `N3` fail-closed con **Reintentar** ante fallos de red o carga, y alinea Hero y tarjetas a tokens duales `DESIGN.md` + `font-mono tabular-nums`; cero toques extra añadidos a Top Task #3.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Retira el formulario transaccional de cupo global incrustado en `AdminHubView.vue`, elimina `.reduce()` parcial sobre `pagedClients` en `ClientListView.vue`, retira `bg-slate-800` fijo, patrón radial inline, gradientes (`bg-gradient-to-r`) y `border-l-[6px]`, y mantiene `baselineDebt` intacto sin incremento.

---

## UX-ADR-007 — Consolidación de Cobro Comercial, Retiro Personal ($0), Resiliencia de Catálogo y Reembolso FIFO en C1
- **Fecha:** 2026-11-25
- **Estado:** Aprobado
- **Contexto(s) / Rutas afectadas:** `C1` (`/pos` — `POSView.vue`, `CheckoutModal.vue`, `PersonalWithdrawalModal.vue`, `RefundModal.vue`)
- **Aprobación:** `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (`WO-OLA2-C1-001`)

### 1. Contexto y Objeto (ORCA)
Consolida en `C1` la jerarquía `Venta/Ticket 1:N Línea -> Cobro Comercial | Retiro Personal ($0) | Reembolso FIFO` dentro del hogar único `/pos` (única ruta Arquetipo `A` sin `BottomNav` para preservar el teclado táctil de mostrador). Extrae `consumo_personal` (`Retiro Personal $0`) hacia el subcomponente interno `PersonalWithdrawalModal.vue` (`BaseModal` Arquetipo `D`), separándolo de los medios comerciales de `CheckoutModal.vue` sin crear rutas nuevas.

### 2. Verdad Contable (Read Model / Invariante)
En `CheckoutModal.vue`, la ecuación de cupo en Fiado evalúa `isCreditLimitExceeded` contra `amountToCredit = remainingBalance > 0 ? remainingBalance : total` (`currentDebt + amountToCredit > creditLimit`) con bloqueo duro en `canComplete`, Read Model explícito (`Cupo total | Deuda actual | Monto a fiar | Nuevo saldo previsto`) y rechazo estricto offline (`OFFLINE_NOT_ALLOWED`) en `saleRepository.processSale` para `fiado` y `consumo_personal` (manteniendo `syncQueue` exclusivo para ventas comerciales offline permitidas según `PRODUCT.md`). `cartStore` mantiene `item.subtotal` calculado en el store evitando aritmética ad-hoc en `<template>`. En PostgreSQL, `rpc_buscar_ventas_para_reembolso` (`assert_store_access` + `canManageRefunds`) expone las capas originales `fifo_batches` desde `sale_item_batches` + `inventory_batches` para mostrar el Read Model de reingreso vendible o asiento de merma antes de confirmar en `RefundModal.vue`.

### 3. Arquetipo, Señalización y Top Tasks
Mantiene Arquetipo `A` en `/pos` conservando `< 3` toques en Top Task #1 (`Cobrar venta en POS`) y modales transaccionales Arquetipo `D` (`CheckoutModal`, `PersonalWithdrawalModal`, `RefundModal`). Aplica alertas `N1` inline en `CheckoutModal`, `PersonalWithdrawalModal` y `RefundModal` eliminando `showWarning`/`showError` efímeros para errores accionables; barra `N2` `Undo` temporal (6s) con **Deshacer** tras vaciar ticket (`Clear Ticket`); y banner `N3` persistente con **Reintentar** ante fallos de carga de inventario (`pos-inventory-error-banner`) o búsqueda de reembolsos (`refund-search-error`) sin disfrazar errores de red como estados vacíos.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Extrae `consumo_personal` fuera de `activeMethods` en `CheckoutModal.vue` hacia `PersonalWithdrawalModal.vue`, elimina el bug `:disabled="!canComplete && !isFiado"`, retira el falso bloqueo `"Sin Inventario"` ante errores de red o carga inicial en `POSView.vue`, suprime la multiplicación en plantilla de filas de ticket y mantiene `baselineDebt` en `ux-manifest.json` intacto con cero incremento.

---

## UX-ADR-008 — Consolidación de Rutas Duplicadas de Inteligencia y Auditoría en /reports
- **Fecha:** 2026-11-25
- **Estado:** Aprobado
- **Contexto(s) / Rutas afectadas:** `C6` (`/reports?tab=dashboard|history`, aliases `/admin/financial-dashboard` y `/history`; retiro de rutas paralelas `financial-dashboard` e `history`)
- **Aprobación:** `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (`WO-OLA2-C6-001`)

### 1. Contexto y Objeto (ORCA)
Consolida en `C6` los objetos de solo lectura `Resumen Financiero P&L` y `Registro Histórico 7 Dominios` dentro del Hogar Canónico único `/reports?tab=dashboard|history` (`ReportsHubView.vue`), manteniendo `/admin/financial-dashboard` y `/history` exclusivamente como aliases compatibles redirigidos a `/reports` y habilitando drill-down heterárquico hacia `C3` (`/inventory?productId=:id`) y `C4` (`/clients/:id` o `/clients?debt=with_debt`).

### 2. Verdad Contable (Read Model / Invariante)
Contexto de solo lectura sin mutaciones directas (salvo acción compensatoria auditada exclusiva Admin en `SaleDetailModal.vue`). Los rangos de fechas en `financial.ts` (`getDateRange`) se calculan en zona horaria `America/Bogota` evitando desfase UTC después de las 19:00 locales; se elimina el `.reduce()` residual `totalStagnantValue` en cliente (`user_global` §2.1 / `RVC` L56); `get_sale_detail` ejecuta `assert_store_access` sobre la tienda de la venta y expone `client_id` en la raíz e `items[].product_id`; y `financial.ts` / `AuditHistoryTab.vue` fallan cerrados ante modo offline con alerta `N3` explícita (Regla 3).

### 3. Arquetipo, Señalización y Top Tasks
Instancia Arquetipo `E` (`Inteligencia y Auditoría`) en `/reports` con montaje lazy `v-if` / `v-else` por pestaña para evitar la doble ráfaga simultánea de RPCs al montar `ReportsHubView.vue`. Migra las validaciones y errores de anulación en `SaleDetailModal.vue` a alertas `N1` inline (`voidError`) sin `showWarning` ni doble toast `showError`; aplica banners `N3` persistentes con botón **Reintentar** ante fallos de red o modo offline; retira emojis de KPIs, filtros y etiquetas de pago manteniendo íconos Lucide y `font-mono tabular-nums`; cero impacto en toques sobre las 5 Top Tasks.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Elimina las 2 rutas duplicadas `financial-dashboard` (`/admin/financial-dashboard`) e `history` (`/history`), reduciendo el total de `26 → 24` rutas (23 permanentes + 1 `DEV`-only) y dejando `0` rutas en estado `duplicada` o `consolidar` en todo [`ux-manifest.json`](./ux-manifest.json). Reubica `FinancialDashboardView.vue` → `frontend/src/components/reports/FinancialDashboardTab.vue` y `HistoryView.vue` → `frontend/src/components/reports/AuditHistoryTab.vue` sin vistas huérfanas y retirando cabeceras `!isEmbedded` muertas.

---

## UX-ADR-009: Consolidación de C7, Árbitro N5 en App.vue, Enrutador N4, Retorno a Inicio en BottomNav y Deuda Cero fuera de C8
- **Fecha:** 2026-11-25
- **Estado:** Aprobado
- **Contexto(s) / Rutas afectadas:** `Shell` (`/`, `App.vue`, `BottomNav.vue`), `N4` (`/notifications`), `C7` (`/admin`, `/employees`, `/daily-waiting-room`), componentes transversales (`ToastNotification.vue`, `PinUnlockModal.vue`, `OfflineBanner.vue`, `ConflictResolver.vue`, `useSessionGuard.ts`, `employees.ts`, `devices.ts`, `notificationsStore.ts`)
- **Aprobación:** `[UX-ARCH-APPROVED] [LOCKFILE-APPROVED]` (`WO-OLA2-C7-SHELL-001`)

### 1. Contexto y Objeto (ORCA)
Consolida el **Shell Global** (`App.vue`, `BottomNav.vue`, `DashboardView.vue`), el **Enrutador de Objetos N4** (`NotificationCenterView.vue` + `notificationsStore.ts`) y el contexto **C7 Gobierno de Tienda** (`AdminHubView.vue`, `EmployeeManagerView.vue`, `DailyWaitingRoom.vue`). Restaurar `Inicio` (`/`) como primer acceso en `BottomNav.vue` cierra la navegación global de los 6 hogares principales (`["/", "/pos", "/inventory", "/reports", "/clients", "/admin"]`). `AdminHubView.vue` queda como `Hub` puro separando `Abastecimiento` (`/suppliers`), `Inventario` (`/inventory`) y `Reportes e Inteligencia` (`/reports?from=admin`). `NotificationCenterView.vue` conecta cada alerta con `metadata` (`productId`, `clientId`, `saleId`, `sessionId`, `supplierId`, `invoiceId`) hacia el hogar canónico del objeto respetando los permisos del actor (`SDD-003-01`).

### 2. Verdad Contable (Read Model / Invariante)
Cero lógica de dominio en vistas ni fallos silenciosos: (a) `DailyWaitingRoom.vue` elimina su import directo de `supabase` delegando la suscripción Realtime de `daily_passes` en `useDevicesStore` (`subscribeToEmployeePass` / `unsubscribeFromEmployeePass`); (b) `useEmployeesStore.initialize` limpia error previo y falla cerrado ante `!navigator.onLine`, mientras `updateEmployee` evalúa el tope real de 5 empleados sobre `activeOperationalEmployees.value.length >= 5`; (c) `AdminHubView.vue` reemplaza formateo manual de moneda por `useCurrencyFormat().formatWithSign` con `font-mono tabular-nums`; y (d) `notificationsStore.ts` normaliza `metadata` en camelCase/snake_case preservando trazabilidad de entidades sin recalcular estados en cliente.

### 3. Arquetipo, Señalización y Top Tasks
Implementa el **Árbitro Único de Prioridad N5** (`activeN5Overlay`) en `App.vue` con jerarquía exclusiva: `1. 'fatal'` → `2. 'legal'` → `3. 'pin'` → `4. 'access_request'` → `5. 'critical_alert'` (`CriticalAlertModal` finalmente montado inmediatamente antes de `ToastNotification` completando los 7 overlays globales). Unifica el motor `N2` en `ToastNotification.vue` reparando `getIcon(notification)` con componentes reales de `lucide-vue-next` y migrando `useSessionGuard.ts` fuera de `vue-toastification`. Eleva errores de `ConflictResolver.vue` a banner `N1` persistente (montando `ForceSaleModal` dentro de `<template>`), corrige `OfflineBanner.vue` (`!isOnline && !dismissed`), y añade `BaseListSkeleton` + banner `N3` con **Reintentar** + aviso `N1` `5/5` en `EmployeeManagerView.vue`. Protege las 5 Top Tasks evitando colisiones simultáneas de modales `N5` y manteniendo el flujo directo del mostrador.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Elimina por completo la deuda fuera de `C8` en [`ux-manifest.json`](./ux-manifest.json): `nativeDialogsAllowed` (`2 → 0`, erradicando los `alert()` de `App.vue` y `ConflictResolver.vue`), `materialIconsAllowed` (`2 → 0`, migrando `OfflineBanner.vue` y `ConflictResolver.vue` a `lucide-vue-next`) y `legacyToastImportsAllowed` (`4 → 3`, retirando `useSessionGuard.ts`). Retira `useSalesStore` sin uso de `AdminHubView.vue`, emojis residuales en Shell/C7 y `border-l-4` en `NotificationCenterView.vue`.

> **Trade-off documentado (Regla 7 — `main.ts` y vistas `C8`):** Se mantiene `app.use(Toast)` en `frontend/src/main.ts` junto con los 2 imports restantes de `vue-toastification` en `CheckEmailView.vue` y `auth/WaitingRoomView.vue` (`legacyToastImportsAllowed = 3`, **0 fuera de `C8`**). **Razón:** Ambas vistas pertenecen al Contexto `C8` blindado por **Regla 11** de `.agent/AGENTS.md` y dependen de `app.use(Toast)` en tiempo de ejecución. **Condición de revisión:** Cuando se autorice explícitamente intervenir `C8`, migrar `CheckEmailView.vue` y `auth/WaitingRoomView.vue` a `ToastNotification.vue` (`useNotifications`) y retirar `app.use(Toast)` de `main.ts` junto con la dependencia `vue-toastification` dejando `legacyToastImportsAllowed: []`.

---

## UX-ADR-010: Rediseño del Contexto C6 en 4 Pestañas Hermanas y Modales Contenidos (Stitch 1:1)
- **Fecha:** 2026-12-21
- **Estado:** Aprobado
- **Contexto(s) / Rutas afectadas:** `C6` (`/reports?tab=summary|products|buy|history`, aliases `/admin/financial-dashboard` y `/history` conservados; alias de compatibilidad `tab=dashboard → summary`)
- **Aprobación:** `[UX-ARCH-APPROVED]`

### 1. Contexto y Objeto (ORCA)
Evoluciona el Hogar Canónico único `/reports` (`ReportsHubView.vue`) del Contexto `C6` (Inteligencia y Auditoría, exclusivo `Admin`) desde 2 pestañas (`dashboard|history`) hacia **4 pestañas hermanas de 1 palabra** (`Resumen` `summary`, `Productos` `products`, `Comprar` `buy`, `Historial` `history`) con montaje lazy `v-if`/`v-else-if`. Conserva intactos los aliases `/admin/financial-dashboard` y `/history`, sin crear rutas nuevas ni tocar `BottomNav.vue` ni `App.vue`, manteniendo enlaces heterárquicos hacia `C3` (`/inventory?productId=:id` y `/inventory?productId=:id&tab=batches`) y `C4` (`/clients/:id` y `/clients?debt=with_debt`).

### 2. Verdad Contable (Read Model / Invariante)
Cero aritmética financiera o clasificación de productos en cliente: (a) `rpc_get_comprehensive_financial_report` expone `calculated_at`, `previous_revenue` y `revenue_delta` del período equivalente anterior y soporta rango personalizado (`setCustomDateRange`); (b) `rpc_get_product_performance` (`assert_store_access` + `assert_store_admin`) clasifica en servidor las bandas `rinde_bien`, `normal`, `rinde_poco`, `band_share_pct` y lista de `excluded` (`agotado`, `nuevo`, `sin_ventas`); (c) `get_smart_supply_report(p_store_id, p_coverage_days, p_supplier_id)` entrega `suggested_qty` numérico (decimales para `kg`/`lb`) y filtra `suggested_qty <= 0` en PostgreSQL; y (d) `get_history_compras`, `get_history_creditos` y `get_history_caja` exponen IDs de salto (`product_id`, `supplier_id`, `client_id`) y canales del turno (`transfer_total`, `credit_total`).

### 3. Arquetipo, Señalización y Top Tasks
Instancia Arquetipo `E` (`Centro de Inteligencia y Auditoría`) alineado 1:1 a las 7 pantallas aprobadas en Stitch (`Mostrador Cálido`, `.dark` global, controles `>= 48px`, tipografía `>= 12px`, `Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 })`). Todas las hojas de detalle (`Detalle de Gastos`, `Productos excluidos`, `Filtros de Comprar`, `+ Agregar`, `Seleccionar período`, `Filtrar historial`, `HistoryMovementDetailModal` y `ShiftForensicDetailModal`) usan `BaseModal variant="sheet"` contenido en `max-w-md`. Mantiene `N1` inline para fechas inválidas, `N2` con barra `Deshacer` y `ToastNotification.vue`, `N3` persistente con **Reintentar** ante error u offline, y `N5` en anulación de venta (`SaleDetailModal.vue`), sin añadir toques a las 5 Top Tasks.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Consolida en las 4 pestañas de `/reports` las métricas que antes vivían apiladas en un reporte largo de `FinancialDashboardTab.vue`, reemplaza el expediente saturado de `ShiftForensicDetailModal.vue` por el formato escalonado con divulgación progresiva (`Ver desglose completo`), introduce `HistoryMovementDetailModal.vue` para eliminar huecos de detalle en `Compras`, `Gastos`, `Fiado`, `Precios` y `Seguridad`, y mantiene congelado `baselineDebt` en `ux-manifest.json` sin deuda nueva.

---

## UX-ADR-011 — Rediseño Editorial de Inicio (`DashboardView.vue`) y Consolidación de `BottomNav.vue` a 4 Destinos
- **Fecha:** 2026-12-21 *(renumerado desde `UX-ADR-010` en `fix/offline-sync-remediation` al integrarse sobre C6)*
- **Estado:** Aprobado
- **Contexto(s) / Rutas afectadas:** `Shell` (`/`, `DashboardView.vue`, `BottomNav.vue`)
- **Aprobación:** `[UX-ARCH-APPROVED]` (Contrato Stitch `73b6312173ad42d082cf01e932561eb1`)

### 1. Contexto y Objeto (ORCA)
Consolida la navegación global de `BottomNav.vue` en los **4 destinos operativos diarios** (`/` Inicio, `/pos` Vender, `/inventory` Productos, `/reports` Reportes), trasladando los accesos directos a **`Clientes`** (`/clients`) y **`Admin`** (`/admin`) hacia una tira plana dentro de `DashboardView.vue` junto con el acceso a **`Proveedores y Facturas`** (`/suppliers`).

### 2. Verdad Contable (Read Model / Invariante)
En `DashboardView.vue` (solo `isAdmin`), el pulso financiero `VENTAS HOY` (total, conteo, semáforo y desglose proporcional Efectivo / Digital / Fiado) proviene exclusivamente de `get_daily_summary` (`reportsStore.summary`), el bloque de `PROVEEDORES Y FACTURAS` muestra únicamente el conteo real de facturas pendientes y vencidas desde `rpc_obtener_cuentas_por_pagar` (`payablesStore.summary`, sin montos ni cálculos en cliente), y `ATENCIÓN INMEDIATA` refleja solicitudes reales de dispositivos (`devicesStore.pendingRequests`) y alertas de stock crítico (`reportsStore.summary.alerts`). Los colaboradores (`isEmployee`) mantienen su vista operativa acotada sin exposición a KPIs financieros ni Proveedores (`SDD-008 CHK-307`).

### 3. Arquetipo, Señalización y Top Tasks
Mantiene `DashboardView.vue` como `Hub` editorial plano (`Mostrador Cálido`) sin tarjetas redundantes debajo del bloque sólido de Caja (`#0f766e`), evitando duplicar accesos con el `BottomNav` de 4 columnas (`Inicio`, `Vender`, `Productos`, `Reportes`). Conserva alertas `N1`/`N3` explícitas con acción **Reintentar** ante fallos de servidor y estado calmo `"Todo al día"` cuando no hay alertas.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Elimina la cuadrícula de 4 `StatCard` redundantes en `DashboardView.vue`, retira 2 pestañas de `BottomNav.vue` (`/clients` y `/admin`, pasando de 6 a 4 rutas en `bottomNavRoutes`), elimina tarjetas anidadas debajo de Caja y mantiene `baselineDebt` en [`ux-manifest.json`](./ux-manifest.json) sin incremento.

---

## UX-ADR-012: Privacidad de Saldo de Caja en Inicio y Detalle Forense Condicional del Turno
- **Fecha:** 2026-12-24
- **Estado:** Aprobado (`[UX-ARCH-APPROVED]` `[LOCKFILE-APPROVED]`)
- **Contexto(s) / Rutas afectadas:** `Shell` (`/`, `frontend/src/views/DashboardView.vue`) y `C6` (`/reports?tab=history`, `frontend/src/components/history/ShiftForensicDetailModal.vue`)

### 1. Contexto y Objeto (ORCA)
Refina dos superficies ya existentes sin crear rutas ni modales nuevos: en `frontend/src/views/DashboardView.vue` restringe el encabezado con el monto de caja (`Caja: ...`) exclusivamente a `Admin`, mostrando al empleado únicamente el estado de la tienda (`Tienda Abierta` / `Tienda Cerrada`); y en `frontend/src/components/history/ShiftForensicDetailModal.vue` expone dentro del desglose los bloques forenses del turno únicamente cuando existen datos reales.

### 2. Verdad Contable (Read Model / Invariante)
Conserva el backend como única fuente de verdad (`rpc_get_comprehensive_shift_report` y `cashRegisterStore.currentBalance`). El empleado no visualiza el monto de caja en Inicio, y el detalle del turno presenta `Pagos a proveedores` solo cuando `total_supplier_payments > 0`, `Intentos de conteo (N/3)` solo cuando `closing_attempts > 1`, `Novedades del turno` solo cuando existen `voided_sales` o `security_alerts`, y usa `total_credit_sales` como respaldo de `Fiado` cuando no llega `sessionSummary`.

### 3. Arquetipo, Señalización y Top Tasks
Mantiene intactos el arquetipo editorial de Inicio y la divulgación progresiva (`Ver desglose completo`) en `ShiftForensicDetailModal.vue`, sin restaurar filtros por canal dentro del modal ni alterar las 5 Top Tasks ni la matriz `N1`–`N5`.

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Evita mostrar bloques vacíos en turnos sin incidencias o sin pagos a proveedores, cierra la fuga visual del saldo de caja hacia empleados en Inicio, corrige la ruta de componentes citada en `UX-ADR-001`, y mantiene congelado `baselineDebt` en [`ux-manifest.json`](./ux-manifest.json).

---

## UX-ADR-013: Nueva Vista Canónica Administrar Cuenta (`/account`, Contexto C7)
- **Fecha:** 2026-12-24
- **Estado:** Aprobado (`[UX-ARCH-APPROVED]`)
- **Contexto(s) / Rutas afectadas:** `C7` (`/account` → `AccountSettingsView.vue`)

### 1. Contexto y Objeto (ORCA)
Incorpora la vista canónica `/account` (`AccountSettingsView.vue`) dentro del Contexto `C7` (`Gobierno de Tienda`) para el objeto `Cuenta y Tienda`, con Arquetipo `B`, guardia estricta `isAdmin` en `router.beforeEach` y acceso directo desde `UserProfileSidebar.vue` (`Administrar Cuenta`). No se incrusta en `/admin` para mantener `AdminHubView.vue` como `Hub` puro.

### 2. Verdad Contable (Read Model / Invariante)
Lectura y escritura gobernadas exclusivamente en PostgreSQL mediante `rpc_obtener_cuenta_tienda(p_store_id)` y `rpc_actualizar_cuenta_tienda(p_store_id, p_owner_name, p_store_name, p_nit, p_phone, p_address)` (`SECURITY DEFINER`, `assert_store_access` + `assert_store_admin`, cero fallos silenciosos). La cuota de **3 guardados con cambios reales cada 30 días** (sobre el formulario completo) y la fecha del próximo cambio permitido se calculan y validan atómicamente en servidor (`store_account_change_logs`). El correo electrónico es estrictamente solo lectura con indicador `Verificado` (Regla 11, cero intervención en `C8`/`auth.users`).

### 3. Arquetipo, Señalización y Top Tasks
Instancia Arquetipo `B` alineado 1:1 al contrato Stitch `8967ed7f002344599db7793ed706fcb7` (`Mostrador Cálido` Claro + `.dark`, `lucide-vue-next`, chasis `max-w-md`). Aplica `N1` inline para errores de validación o cuota agotada (`0/3`), `N2` vía `ToastNotification.vue` (`useNotifications().showSuccess`) al guardar, y `N3` fail-closed con botón **Reintentar** ante fallo de carga o modo offline (`OFFLINE_NOT_ALLOWED`). Impacto sobre las 5 Top Tasks: `0` toques añadidos (`BottomNav.vue` intacto).

### 4. Higiene de Crecimiento (Qué se consolida o elimina)
Consolida en una única pantalla canónica el perfil editable del titular, los datos comerciales de la tienda (`Nombre`, `NIT o Cédula`, `Teléfono`, `Dirección / Barrio`) y la evidencia de versiones legales aceptadas (`Términos y Condiciones` y `Política de Datos`), conectando el enlace `Administrar Cuenta` de `UserProfileSidebar.vue` y manteniendo `baselineDebt` en [`ux-manifest.json`](./ux-manifest.json) sin incremento.
