# Informe de Hallazgos — Mapa de Arquitectura

> Generado: 2026-12-12 · Rama: `architecture-map` · Base: `ec2a781`
> Metodología: extracción programática (`scripts/extract-nodes.mjs`, `scripts/extract-edges.mjs`, `scripts/extract-persistence.mjs`) + verificación manual con lectura de fuente. Toda afirmación lleva evidencia `archivo:línea`. Las afirmaciones no verificadas se marcan explícitamente.

---

## Resumen ejecutivo

N = 28 hallazgos (F-001 … F-028), enumerados uno a uno:
F-001 (10 ciclos según detector), F-002 (ciclo runtime más largo según detector: 6 nodos; corrección v2: 8 nodos por enumeración completa, ver F-027), F-003 (7 aristas inversas), F-004 (27 accesos fuera de stores→repositorios: 25 UI [12 vistas, 9 componentes, 4 aristas de composables] + 2 utilidades [capa transversal, no UI]; 21 static + 6 type-only), F-005 (doble vía al cliente Supabase: 13 stores + 10 consumidores fuera de stores), F-006 (5 tablas ausentes en tipos generados), F-007 (12 RPCs invocados sin tipos), F-008 (19 RPCs en tipos sin contrato), F-009 (1 contrato backend-only), F-010 (18 tablas sin referencia directa), F-011 (dispatch RPC dinámico), F-012 (cierre de auditoría `verify-code-walls.mjs` vs 23 puntos F-005: 15 en baseline, 4 puntos ciegos AST, 4 fuera de directorios vigilados, 1 legado), F-013 (tests sin acceso directo), F-014 (verificación 30/30 + defectos corregidos; estado final 1311 aristas), F-015 (306 nodos, 0 sin clasificar), F-016 (operaciones críticas vía RPC atómico), F-017 (65 aristas dinámicas; 25/25 vistas alcanzables, 24 de 25 en producción), F-018 (defecto de imports multi-línea corregido; cobertura 100%), F-019 (executeSync sin llamadores; CREATE_CLIENT/CREATE_MOVEMENT sin productor), F-020 (mapping del validador: 7 tipos vs 3 en la unión), F-021 (la caja no tiene camino offline, triple confirmación; aclaración v2 de cash_movements), F-022 (syncQueue usa imports dinámicos; excluidos de la base de ciclos), F-023 (16 referencias de la matriz v1 reclasificadas de escritura a lectura; matriz v2 con 73 referencias tipadas: 53 write + 20 read y columnas cache_write_through / escritura_solo_local), F-024 (venta offline verificada: encola CREATE_SALE; catálogo IDB; clientes localStorage; cierre forzado=late sync; límite 50=rechazo; ruta solo-local alcanzable=notifications), F-025 (request_employee_access asignada a daily_passes + notifications; authRepository.ts:457), F-026 (diagrams_1.md ausente del repositorio; ausencia verificada), F-027 (ciclos por SCC Tarjan: 180 SCCs, 2 no triviales [18 nodos/28 ciclos + 2 nodos/1 ciclo], ablación auth.ts -28/29 y F-003 -18/29), F-028 (segunda extracción independiente con `@vue/compiler-sfc` + `ts-morph`: 1308 aristas, 0 internas sin resolver).

---

## A. Grafos de dependencias y ciclos

### F-001 · 10 ciclos en el grafo interno; 9 de 10 pasan por `stores/auth.ts`

`docs/architecture/edges.json` (`summary.cycles_detected = 10`, sección `cycles`). El store de autenticación actúa como hub: los ciclos 1–9 lo incluyen; el ciclo 10 es aislado (`composables/useHistory.ts` ↔ `utils/historyShortcutParser.ts`).

### F-002 · Ciclo runtime más largo: 6 nodos distintos

`stores/auth.ts → stores/sales.ts → data/repositories/saleRepository.ts → data/repositories/supabaseAdapter.ts → services/syncInterceptor.ts → data/syncQueue.ts → stores/auth.ts`. Son **6 nodos distintos** (`auth`, `sales`, `saleRepository`, `supabaseAdapter`, `syncInterceptor`, `syncQueue`); `auth` se repite solo para cerrar el ciclo. A diferencia de los ciclos type-only, esta cadena son dependencias de valor en tiempo de ejecución: `syncQueue.ts:19` importa `useAuthStore` (verificado: `import { useAuthStore } from '../stores/auth';`).

Cada arista verificada individualmente contra `edges.json`:

| Arista | Evidencia | Kind |
|---|---|---|
| `auth → sales` | `stores/auth.ts:13` | static |
| `sales → saleRepository` | `stores/sales.ts:14` | static |
| `saleRepository → supabaseAdapter` | `data/repositories/saleRepository.ts:15` | static |
| `supabaseAdapter → syncInterceptor` | `data/repositories/supabaseAdapter.ts:15` | static |
| `syncInterceptor → syncQueue` | `services/syncInterceptor.ts:13` | static |
| `syncQueue → auth` | `data/syncQueue.ts:19` | static |

**Nota de precisión sobre la herramienta:** este ciclo NO figura en el array `cycles` de `edges.json`. El detector (`scripts/extract-edges.mjs:250-286`, DFS con conjunto `visited` global) no enumera todos los ciclos elementales: al marcar un nodo visitado descarta re-explorarlo desde otras rutas. El ciclo más largo que sí detecta es la variante paralela `auth → inventory → productRepository → supabaseAdapter → syncInterceptor → syncQueue → auth` (también 6 nodos distintos, misma cola). Ambas variantes comparten el tramo crítico `supabaseAdapter → syncInterceptor → syncQueue → auth`.

**Corrección v2 (enumeración completa):** la afirmación "ciclo runtime más largo: 6 nodos distintos" queda reemplazada. La enumeración completa de ciclos elementales (`docs/architecture/cycles-by-component.json`, generado por `scripts/cycles-by-component.mjs`, ver F-027) encuentra un ciclo runtime de **8 nodos distintos**: `clientRepository → supabaseAdapter → syncInterceptor → syncQueue → auth → sales → saleRepository → clients` (→ vuelve a `clientRepository`). Las 8 aristas son `static` (evidencias: `clientRepository.ts:12`, `supabaseAdapter.ts:15`, `syncInterceptor.ts:13`, `syncQueue.ts:19`, `auth.ts:13`, `sales.ts:14`, `saleRepository.ts:20`, `clients.ts:5`). Existe una variante paralela de 8 nodos vía `productRepository`/`inventory` (`productRepository → supabaseAdapter → syncInterceptor → syncQueue → auth → sales → saleRepository → inventory`). Los 10 ciclos del detector son subconjunto estricto de los 29 enumerados (10/10 contenidos, ver F-027).

### F-003 · 7 aristas inversas capa de datos/servicios → capa UI

Verificadas leyendo la línea de cada arista:

| Arista | Tipo | Evidencia |
|---|---|---|
| `data/repositories/authRepository.ts → stores/auth.ts` | `import type` (solo compilación) | `authRepository.ts:3` |
| `data/repositories/productRepository.ts → stores/batches.ts` | `import type` (solo compilación) | `productRepository.ts:22` |
| `data/repositories/saleRepository.ts → stores/inventory.ts` | runtime | `saleRepository.ts:19` |
| `data/repositories/saleRepository.ts → stores/clients.ts` | runtime | `saleRepository.ts:20` |
| `data/repositories/saleRepository.ts → composables/useQuantityFormat.ts` | runtime | `saleRepository.ts:21` |
| `data/syncQueue.ts → stores/auth.ts` | runtime | `syncQueue.ts:19` |
| `data/syncQueue.ts → composables/useNotifications.ts` | runtime | `syncQueue.ts:22` |

Solo 2 de los 10 ciclos enumerados contienen una arista inversa: el ciclo 1 (type-only, vía `authRepository→auth`) y el ciclo 3 (runtime, vía `syncQueue→auth`). Las 3 aristas inversas de `saleRepository` no aparecen en ningún ciclo enumerado (la enumeración del detector es incompleta — F-002). Un repositorio/cola de datos que importa stores invierte la dirección esperada (stores → repositorios → datos) independientemente de que cierre o no un ciclo.

### F-004 · 27 accesos fuera de stores→repositorios (25 UI + 2 utilidades)

Verificado en `edges.json` (transición capas `view`/`domain_component`/`composable`/`utility` → capa `repository`, ambos extremos presentes en `nodes.json`). La cifra previa de 8 vistas quedó obsoleta al regenerar `edges.json` con el parser multi-línea (F-018): el conteo verificado completo es **27 aristas = 25 accesos desde capa UI (12 vistas + 9 componentes de dominio + 4 aristas de composables en 2 archivos) + 2 accesos desde utilidades (capa transversal `utility`, no UI)**. La marca `(t)` indica arista `type-only` (solo compilación; el resto es `static`).

**Vistas (12):**

| Origen | Repositorio | Evidencia | Kind |
|---|---|---|---|
| `views/auth/WaitingRoomView.vue` | `authRepository` | :116 | static |
| `views/CheckEmailView.vue` | `authRepository` | :10 | static |
| `views/ClientDetailView.vue` | `clientRepository` | :8 | type-only |
| `views/ClientListView.vue` | `clientRepository` | :7 | type-only |
| `views/GatekeeperPending.vue` | `authRepository` | :18 | static |
| `views/InventoryCountView.vue` | `productRepository` | :466 | static |
| `views/LoginView.vue` | `authRepository` | :6 | static |
| `views/PlatformLegalAdminView.vue` | `legalRepository` | :5 | static |
| `views/POSView.vue` | `clientRepository` | :11 | static |
| `views/PrivacyPolicyView.vue` | `legalRepository` | :5 | static |
| `views/RegisterStoreView.vue` | `legalRepository` | :9 | static |
| `views/StockEntryView.vue` | `productRepository` | :323 | type-only |

**Componentes de dominio (9):**

| Origen | Repositorio | Evidencia | Kind |
|---|---|---|---|
| `components/cash/OwnShiftMovementsTab.vue` | `cashRepository` | :5 | static |
| `components/cash/ShiftExpensesTab.vue` | `cashRepository` | :5 | static |
| `components/history/SaleDetailModal.vue` | `saleRepository` | :14 | static |
| `components/history/ShiftForensicDetailModal.vue` | `cashRepository` | :3 | static |
| `components/inventory/ProductKardexTab.vue` | `productRepository` | :174 | static |
| `components/legal/LegalComplianceGate.vue` | `legalRepository` | :17 | type-only |
| `components/PinChallengeModal.vue` | `authRepository` | :37 | static |
| `components/reports/AuditHistoryTab.vue` | `auditRepository` | :9 | type-only |
| `components/sales/RefundModal.vue` | `saleRepository` | :284 | static |

**Composables (4 aristas, 2 archivos):** `composables/useHistory.ts:3` → `auditRepository`, `:4` → `expenseRepository`; `composables/useSessionGuard.ts:15` → `auditRepository`, `:17` → `authRepository` (t).

**Utilidades (2 — capa transversal `utility`, no UI):** `utils/audit.ts:2` → `localStorageAdapter` (clasificado en capa `repository` en `nodes.json`); `utils/authTokenInterceptor.ts:15` → `authRepository`.

Consecuencia de layering: la dirección esperada es UI → stores → repositorios → datos. Estas 27 aristas cortan la capa de stores; en 6 casos la arista es type-only (sin acoplamiento en runtime), en 21 es de valor (static).

### F-005 · Doble vía de importación del cliente Supabase (stores y UI)

Dos rutas de importación coexisten y convergen en un mismo singleton:

1. **9 stores** importan `data/supabaseClient` directamente: `auth.ts:25`, `batches.ts:3`, `cashRegister.ts:6`, `clients.ts:15`, `config.ts:3`, `financial.ts:3`, `inventory.ts:15`, `notificationsStore.ts:8`, `reports.ts:3`.
2. **4 stores** importan el proxy `lib/supabase`: `suppliers.ts:3`, `devices.ts:7`, `payables.ts:3`, `presence.ts:5`.

`lib/supabase.ts:12-18` define un `Proxy` lazy que redirige a `requireSupabase()` de `data/supabaseClient` — por tanto no hay dos instancias de cliente (riesgo "Multiple GoTrueClient" mitigado por diseño), pero la topología de imports está fragmentada y cualquier auditoría debe seguir ambas rutas.

**Ampliación — el acceso al cliente no se limita a stores.** Verificado en `edges.json` (aristas hacia `data/supabaseClient.ts` o `lib/supabase.ts`). Fuera de alcance por acceso esperable o no-productivo: los repositorios (capa de datos), la plomería de sync (`sync_queue`, `service`), el propio proxy `lib/supabase.ts` (es el puente) y los tests (7 aristas):

- **Vistas/router vía proxy `lib/supabase`:** `views/auth/WaitingRoomView.vue:115`, `views/auth/AuthCallbackView.vue:26`, `views/auth/UpdatePasswordView.vue:71`, `router/index.ts:7`.
- **Acceso directo a `data/supabaseClient` fuera de stores:** `components/common/GlobalNetworkHandler.vue:10`, `composables/useDataSource.ts:14`, `composables/useHistory.ts:5`, `utils/audit.ts:1`, `utils/authTokenInterceptor.ts:14`, `utils/storage.ts:1`.

Total de consumidores no-repositorio del cliente: 13 stores + 3 vistas + 1 router + 1 componente + 2 composables + 3 utilidades = 23 puntos de importación.

---

## B. Persistencia y deriva de contratos

Fuentes cruzadas por `scripts/extract-persistence.mjs` → `docs/architecture/persistence-matrix.json` (117 referencias de producción, 68 discrepancias clasificadas).

### F-006 · `database.types.ts` está desactualizado: 5 tablas de migraciones aplicadas no están en los tipos generados

| Tabla | Migración (evidencia) |
|---|---|
| `legal_document_versions` | `supabase/migrations/20261111172500_sdd_029_legal_consent_versioning.sql:15` |
| `store_legal_acceptances` | misma migración, línea 34 |
| `client_registration_confirmations` | misma migración, línea 55 |
| `client_lifecycle_audit` | `supabase/migrations/20261111173000_sdd_030_client_lifecycle_and_hardening.sql:14` |
| `system_parameters` | `supabase/migrations/20261126231500_arq005_cash_physical_close_and_margin.sql:10` |

Conteo verificado: 33 tablas en migraciones aplicadas vs 28 en `database.types.ts` (33 − 28 = 5). Adicionalmente, `cash_session_balances` existe solo en `supabase/migrations/_archived_unapplied/20260727000000_multichannel_schema.sql:22` (archivada, no aplicada).

### F-007 · 12 RPCs invocados en producción no existen en `database.types.ts` Functions

Los 12 tienen contrato en `contracts/rpc/` pero faltan en los tipos generados. Corroborio directo: el código usa casts `(supabase as any)` exactamente en estas llamadas.

- `legalRepository.ts:138` (`rpc_obtener_documentos_legales_vigentes`), `:158` (`rpc_verificar_estado_legal_tienda`), `:181` (`rpc_aceptar_version_legal_tienda`), `:223` (`rpc_publicar_version_legal`)
- `clientRepository.ts:379` (`rpc_crear_cliente_fiado`), `:436` (`rpc_actualizar_cliente`), `:485` (`rpc_eliminar_cliente`)
- `cashRepository.ts:483` (`rpc_obtener_gastos_turno`), `:589` (`rpc_obtener_turnos_forzados_pendientes`)
- `productRepository.ts:919` (`rpc_obtener_lotes_activos_tienda`), `:969` (`rpc_aplicar_inventariado_fisico`)
- `stores/suppliers.ts:47` (`rpc_obtener_proveedores_con_cxp`)

Consecuencia: pierden tipeo y autocompletado; un rename del RPC en backend no se detecta en compilación.

### F-008 · 19 RPCs en `database.types.ts` sin contrato en `contracts/rpc/`

Clasificación (verificada por ausencia de referencia en código de producción, `persistence-matrix.json`):

- **Helpers internos de backend (esperable sin contrato):** `assert_store_access`, `assert_store_admin`, `assert_employee_permission`, `get_current_store_id`, `get_employee_id_from_session`, `is_authorized_employee`, `is_store_admin`, `resolve_actor_snapshot`, `slugify`.
- **Presentes en tipos, sin contrato y sin referencia de producción:** `procesar_venta`, `rpc_procesar_venta_v2`, `validar_pin_empleado`, `toggle_employee_status`, `aprobar_pase_diario`, `registrar_abono`, `get_financial_summary`, `get_top_selling_products`, `rpc_bulk_assign_supplier`, `rpc_verify_store_pin`.

Nota: el código invoca variantes con prefijo `rpc_` (`rpc_registrar_abono` en `stores/clients.ts:253`); las versiones sin prefijo aparecen obsoletas, pero esa caracterización es inferencia — lo verificado es que no tienen referencia de producción ni contrato.

### F-009 · 1 contrato sin referencia en código de producción: `consume_stock_fifo` (backend-only)

Clasificación verificada: es invocado por triggers/funciones del backend, no por el frontend. Evidencia: `supabase/migrations/20260726192000_cuentas_por_pagar.sql:116` y `:129` (`PERFORM public.consume_stock_fifo(...)`), también `20260722000000_fifo_inventory_batches.sql:171,188`. No es código muerto.

### F-010 · 18 de 33 tablas aplicadas sin referencia directa en código de producción

Informativo (`persistence-matrix.json`, tipo `table_not_referenced_in_code`). Estas tablas se acceden a través de RPCs/triggers (p. ej. `sale_items`, `inventory_movements`, `client_ledger`), lo cual es consistente con el patrón "lógica de negocio en la capa de datos/servidor".

### F-011 · Dispatch RPC dinámico en `cashRepository`

`cashRepository.ts:386` ejecuta `supabase.rpc(rpcName as any, rpcArgs)` donde `rpcName` se asigna a `'abrir_caja'` (`:364`) o `'cerrar_caja'` (`:371`). Único sitio de dispatch dinámico en producción (verificado: grep `\.rpc\(\s*[a-zA-Z_$]` solo retorna este sitio y una descripción de test). Consistente con `contracts/baseline-walls.json` → `dynamicRpcSites`, que ya registra exactamente estos dos RPCs.

### F-012 · Cierre: auditoría de `verify-code-walls.mjs` contra los 23 puntos de F-005 y `baseline-walls.json`

`node scripts/verify-code-walls.mjs --check-all` aprueba con 0 violaciones sobre `contracts/baseline-walls.json`. Auditando el detector AST (`scripts/verify-code-walls.mjs:113-121,298-315`) contra los 23 puntos de F-005 se explica exactamente la diferencia entre 11 entradas en `directSupabaseStoresComposablesFiles` y 23 consumidores en el grafo:

1. **15 de 23 cubiertos en `contracts/baseline-walls.json`:** 10 stores (`auth.ts`, `batches.ts`, `cashRegister.ts`, `clients.ts`, `config.ts`, `financial.ts`, `notificationsStore.ts`, `reports.ts`, `suppliers.ts`, `payables.ts`), 1 composable (`useHistory.ts`), 3 vistas (`WaitingRoomView.vue`, `AuthCallbackView.vue`, `UpdatePasswordView.vue`) y 1 componente (`GlobalNetworkHandler.vue`).
2. **4 puntos ciegos del patrón AST (`verify-code-walls.mjs:113-121` solo busca `supabase.(from|rpc|auth)` literal):** `stores/inventory.ts:15`, `stores/devices.ts:7`, `stores/presence.ts:5` y `composables/useDataSource.ts:14` importan el cliente/proxy pero no invocan `supabase.from|rpc|auth` literal (`directSupabaseCalls.length === 0`).
3. **4 fuera de los directorios vigilados por Muro 2 (`verify-code-walls.mjs:298-315` solo revisa `views/`, `components/`, `stores/`, `composables/`):** `router/index.ts:7` (1 llamada `supabase.auth` detectada por AST pero ignorada por directorio), `utils/authTokenInterceptor.ts:14` (1 llamada `supabase.auth` ignorada por directorio), `utils/audit.ts:1` (0 llamadas) y `utils/storage.ts:1` (0 llamadas).
4. **1 entrada legada en `baseline-walls.json:16`:** `components/security/ChangePasswordModal.vue` sigue listado en `directSupabaseViewsComponentsFiles` pero hoy tiene 0 llamadas e imports al cliente.

Conclusión: F-012 queda cerrado; la discrepancia no es un error de extracción sino una cobertura parcial por diseño en `verify-code-walls.mjs`.

---

## C. Verificación y calidad

### F-013 · Tests sin acceso directo a Supabase

Verificado: grep de `.from(`/`.rpc(` en `frontend/src/__tests__/` solo retorna `Array.from` (JS nativo) y textos de casos de test. Las 47 pruebas unitarias mockean la capa de datos; no hay referencias reales a tablas/RPCs en tests.

### F-014 · Muestra de verificación de aristas: 30/30 OK, tras corregir 2 defectos de la herramienta

`scripts/verify-edge-sample.mjs` → `docs/architecture/edge-verification.json`: 20 aristas internas + 10 externas (muestreo determinista por stride). La primera pasada falló 3/30; diagnóstico y Correcciones:

1. **Defecto de resolución (44 aristas afectadas):** importaciones de directorio (`../types`, `../router`, `../data/serializers`) se resolvían a la carpeta porque `fs.existsSync` acepta directorios y la extensión `''` se probaba primero. Corrección: verificación `isFile()` en `scripts/extract-edges.mjs`. Resultado: resuelven a `index.ts` (archivos verificados existentes y presentes en `nodes.json`).
2. **Sufijo `?worker` de Vite:** `composables/useHeartbeat.ts:4` importa `../workers/heartbeat.worker?worker`; el resolvedor no eliminaba el query string. Corrección: `cleanSpecifier = moduleSpecifier.split('?')[0]`. Resultado: 804/804 aristas internas resueltas, `unresolved.json = []`.
3. **Artefacto del verificador:** `import type { X }` producía símbolo concateneado (`typeProduct`). Corrección: normalización probando el símbolo sin prefijo `type`.

Estado final de `edges.json` (tras F-018): **1311 aristas** (884 internas resueltas, 414 externas, 13 sin clasificar de módulo; `by_kind`: 1193 static, 53 type_only, 65 dynamic). La enumeración completa de ciclos (F-027) reemplaza la cifra parcial de 10 ciclos del detector.

### F-015 · Clasificación de capas completa

`docs/architecture/nodes.json` + `layer-classification.json`: 306 nodos, 23 capas, 0 archivos sin clasificar (`unclassified_files: []`).

### F-016 · Operaciones críticas de negocio pasan por RPCs atómicos (verificado)

- **Ventas:** `rpc_procesar_venta_v3` en `saleRepository.ts:343` y en el flush offline `syncQueue.ts:621`; fuerza de venta `rpc_force_sale` (`saleRepository.ts:513`); anulación `rpc_anular_venta` (`:545`); reembolso `rpc_procesar_reembolso_item` (`:716`).
- **Caja:** `abrir_caja`/`cerrar_caja` vía dispatch dinámico (`cashRepository.ts:364,371,386`); reconciliación de cierre forzado `rpc_reconciliar_cierre_forzado` (`:621`); chequeo automático `rpc_check_and_force_close_shifts` (`stores/cashRegister.ts:140`).
- **Crédito de clientes:** `rpc_registrar_abono` (`stores/clients.ts:253`), `rpc_crear_cliente_fiado` (`clientRepository.ts:379`).
- **Auditoría/seguridad:** `rpc_log_security_event` (`auditRepository.ts:154`, también `cashRepository.ts:395`).

Ruta offline verificada: `saleRepository.ts:454` encola `addToSyncQueue('CREATE_SALE', ...)` cuando no hay conexión; `syncQueue.ts` persiste en IndexedDB con stores `sync_queue`, `dead_letter_queue`, `corrupted_items` (`:26-28`), límite `MAX_QUEUE_SIZE = 50` (`:29`) y backoff `[2000, 6000, 15000]` ms (`:31`). `legalRepository` no tiene fallback offline (guard `isSupabaseConfigured()` en `:119`, sin `localStorage`).

---

## D. Aristas dinámicas, cobertura y caminos de escritura

### F-017 · 65 aristas dinámicas; 25/25 vistas alcanzables (24 de 25 en producción)

`edges.json` (`summary.by_kind.dynamic = 65`): 14 en producción + 51 en tests.

- **Producción (14):** 10 lazy-loads del router (`router/index.ts:43,49,55,62,68,74,81,88,171,185`; el de `:185` es `SystemAuditView`, condicionado a `import.meta.env.DEV` en `:181`), 3 en `syncQueue.ts:193-195` (refresh de stores post-sync) y 1 en `main.ts:31` (`authTokenInterceptor`, solo si el hash contiene `access_token`).
- **Tests (51):** imports de views/componentes en specs bajo `frontend/src/__tests__/`.

Alcanzabilidad: BFS sobre todas las aristas internas (cualquier `kind`) desde los puntos de entrada reales `{router/index.ts, main.ts, App.vue}` → **25/25 vistas alcanzables en el repositorio (0 huérfanas); en build de producción (`import.meta.env.DEV === false`) son alcanzables 24 de 25 vistas** (excluyendo `SystemAuditView.vue`, `router/index.ts:181-188`). Las 10 vistas lazy del router tienen arista `dynamic@router/index.ts`; `GatekeeperPending.vue` se alcanza estáticamente desde `LoginView.vue:12`. No existe `defineAsyncComponent` en `frontend/src` (grep: 0 coincidencias).

### F-018 · Defecto de imports multi-línea corregido; cobertura de muestreo 100%

La primera versión de `scripts/extract-edges.mjs` solo capturaba imports de una línea. El chequeo de cobertura independiente (`scripts/measure-coverage.mjs`, parser global de `from '...'` + `import(...)` con aislamiento de bloques `<script>` en `.vue`, semilla determinista `20261211`) detectó el defecto en 2 casos de la muestra: `stores/clients.ts → clientRepository` y `DashboardView.vue → lucide-vue-next`. Corrección: parseo por regiones que captura imports multi-línea. Resultado en `docs/architecture/coverage-check.json`: muestra de 10 archivos, 57 imports extraídos, **0 ausentes en `edges.json` (cobertura 1.0)**; barrido completo de los 204 archivos procesados sin ausencias. Efecto neto en el grafo: 1204 → **1311 aristas** (+65 dinámicas, +42 estáticas multi-línea).

### F-019 · `executeSync` sin llamadores; `CREATE_CLIENT`/`CREATE_MOVEMENT` sin productor

- `executeSync` está definido en `services/syncInterceptor.ts:238` y exportado en `:410`, pero grep de `executeSync` en `frontend/src` (incluidos tests) solo retorna esas 2 coincidencias dentro del mismo archivo: **cero llamadores**. Es código muerto con superficie pública.
- En `write-path-matrix.json` (`sync_queue.producers_in_production`), la única operación con productor real es `CREATE_SALE` (`saleRepository.ts:454`). `CREATE_CLIENT` y `CREATE_MOVEMENT` existen en la unión `TransactionType` (`syncQueue.ts:226`) pero no tienen productor en producción, y además se descartan en el flush con warnings `RN-OFF-01` (`syncQueue.ts:650-653`) y `FRD-012` (`syncQueue.ts:656-660`).

### F-020 · El validador mapea 7 tipos de transacción; la unión solo admite 3

`services/schemaValidator.ts:346-354` (`getTableFromTransactionType`) mapea 7 tipos: `CREATE_SALE`, `UPDATE_STOCK`, `CREATE_CLIENT`, `UPDATE_DEBT`, `CREATE_MOVEMENT`, `CREATE_EXPENSE`, `CASH_EVENT`. La unión `TransactionType` de `syncQueue.ts:226` solo admite `CREATE_SALE | CREATE_MOVEMENT | CREATE_CLIENT`. Los 4 tipos restantes del validador (`UPDATE_STOCK`, `UPDATE_DEBT`, `CREATE_EXPENSE`, `CASH_EVENT`) están fuera de la unión: `addToSyncQueue` los rechazaría en compilación TS, de modo que el mapeo del validador es superficie muerta (o bien la unión quedó corta frente a la intención del validador; la dirección causal no es determinable sin historial).

### F-021 · La caja no tiene camino de escritura offline (triple confirmación)

Declaración explícita en `write-path-matrix.json` → `offline_declaration`, confirmada en código en tres puntos independientes:

1. `cashRepository.ts:340-346`: bloqueo explícito sin conexión (`'Abrir o cerrar caja requiere conexión a internet'`).
2. `CASH_EVENT` y `CREATE_EXPENSE` no forman parte de la unión `TransactionType` (`syncQueue.ts:226` vs `schemaValidator.ts:352-353`): no pueden encolarse offline.
3. `expenseRepository.ts:169-172`: lanza error cuando `navigator.onLine` es falso antes de invocar `rpc_registrar_gasto_v2` (`:198`).

Guardas online-only relacionadas: `legalRepository.ts:119`, `RN-OFF-01` (`syncQueue.ts:650-653`), `FRD-012` (`syncQueue.ts:656-660`), forceSale online-only (`saleRepository.ts:478-484`).

**Aclaración v2 — comportamiento offline de `cash_movements` (lectura vs escritura), verificada línea a línea:**
- **Lectura parcial offline:** `getTodayExpenses` tiene fallback offline: `baseRepository.getAll` → localStorage del adaptador, filtrando por día Bogotá (`expenseRepository.ts:117-124`; `supabaseAdapter.ts:90-98`). En cambio `getExpensesByDateRange` LANZA sin conexión (`expenseRepository.ts:135-137`) y `getSessionTransactions` no tiene ruta offline (`cashRepository.ts:449-460`).
- **Escritura inexistente offline:** `createExpense` lanza sin conexión (`expenseRepository.ts:169-172`) antes de `rpc_registrar_gasto_v2` (`:198`); `CREATE_EXPENSE` está fuera de la unión `TransactionType` (`syncQueue.ts:226`), por lo que tampoco puede encolarse. No existe escritura de gasto offline ni encolada.
- Registro estructurado en `write-path-matrix.json` → `offline_declaration.cash_movements_offline_clarification` y en las columnas `lectura_offline`/`escritura_local_sin_sync` de la entidad `cash_movements`.

### F-022 · `syncQueue` usa imports dinámicos para refrescar stores (excluidos de la base de ciclos)

`syncQueue.ts:192-196` carga `stores/sales`, `stores/inventory` y `stores/cashRegister` mediante `await import(...)` (aristas `dynamic` en `edges.json`, evidencias `:193,:194,:195`) tras el sync exitoso. Al ser dinámicas, quedan fuera de la base de detección de ciclos (`cycles_basis`: static + type-only) y no agregan aristas estáticas syncQueue→stores. El arco estático restante de syncQueue hacia UI es `useNotifications` (`syncQueue.ts:22`, F-003) y hacia `auth` (`syncQueue.ts:19`, parte del ciclo de F-002).

---

## E. Matriz de caminos de escritura v2 y ciclos por componente

### F-023 · 16 referencias de la matriz v1 estaban clasificadas como escrituras y son lecturas

La v1 de `write-path-matrix.json` listaba bajo `from_directo` (definido como escrituras) cualquier llamada `.from('tabla')`, sin distinguir operación. Verificando línea a línea, 16 referencias son `.select()` (lecturas). Corrección registrada en `corrections_v2` (16 entradas) de la v2; cada referencia ahora lleva `operation` estructurado (`read`|`write`), total verificado por `scripts/build-write-path-matrix.mjs --verify`: **73 referencias = 53 write + 20 read** en 17 entidades.

| Referencia | Entidad | v1 | v2 (verificado) |
|---|---|---|---|
| `frontend/src/services/syncInterceptor.ts:115` | admin_profiles | from_directo (escritura) | read — `.from('admin_profiles').select('store_id')` |
| `frontend/src/services/syncInterceptor.ts:125` | employees | from_directo (escritura) | read — `.from('employees').select('store_id')` |
| `frontend/src/data/repositories/saleRepository.ts:583` | sales | from_directo (escritura) | read — getSalesBreakdown `.select` |
| `frontend/src/data/repositories/saleRepository.ts:646` | sales | from_directo (escritura) | read — getLastTicketNumber `.select('ticket_number')` |
| `frontend/src/data/repositories/authRepository.ts:248` | admin_profiles | from_directo (escritura) | read — loginStore `.select('store_id, role, stores(...)')` |
| `frontend/src/data/repositories/authRepository.ts:313` | admin_profiles | from_directo (escritura) | read — getAdminProfile `.select` |
| `frontend/src/data/repositories/authRepository.ts:493` | daily_passes | from_directo (escritura) | read — getPendingAccessRequests `.select` |
| `frontend/src/data/repositories/authRepository.ts:537` | daily_passes | from_directo (escritura) | read — getAuthorizedDevices `.select` |
| `frontend/src/data/repositories/expenseRepository.ts:98` | cash_movements | from_directo (escritura) | read — getTodayExpenses `.select` |
| `frontend/src/data/repositories/expenseRepository.ts:145` | cash_movements | from_directo (escritura) | read — getExpensesByDateRange `.select` |
| `frontend/src/data/repositories/cashRepository.ts:452` | cash_movements | from_directo (escritura) | read — getSessionTransactions `.select('*')` |
| `frontend/src/data/repositories/auditRepository.ts:219` | audit_seguridad | from_directo (escritura) | read — getLogs `.select` |
| `frontend/src/data/repositories/auditRepository.ts:254` | audit_precios | from_directo (escritura) | read — getPriceChangeLogs `.select` |
| `frontend/src/data/repositories/legalRepository.ts:203` | legal_document_versions | from_directo (escritura) | read — listAllVersions `.select` |
| `frontend/src/data/repositories/productRepository.ts:1050` | inventory_batches | from_directo (escritura) | read — updateBatchPrice `.select('cost_unit')` |
| `frontend/src/stores/auth.ts:441` | stores | from_directo agrupado con :459-460 | read — `.select('crypto_salt')`; la escritura es solo `:459-460` (`.update({ crypto_salt })`) |

Consecuencia: tras la corrección, `admin_profiles`, `inventory_batches` y `legal_document_versions` no tienen ninguna escritura directa desde frontend (solo RPC); `sales` tampoco (sus escrituras van por adaptador/RPC).

### F-024 · Venta offline verificada: encola CREATE_SALE; catálogo desde IndexedDB; clientes desde localStorage

Respuesta a "¿se puede vender offline hoy, y con qué datos de catálogo y clientes?", verificada línea a línea y registrada en `write-path-matrix.json` → `offline_sales`:

- **Venta normal: SÍ.** `processSale` comprueba `navigator.onLine && isSupabaseConfigured()` (`saleRepository.ts:282`); sin conexión encola `addToSyncQueue('CREATE_SALE', enrichedPayload)` (`saleRepository.ts:454`). El flush reproduce vía `rpc_procesar_venta_v3` (`syncQueue.ts:574,621`). Límites: 50 ítems (`syncQueue.ts:29`), backoff [2000, 6000, 15000] ms (`syncQueue.ts:31`), cuarentena en `dead_letter_queue`/`corrupted_items` (`syncQueue.ts:461`).
- **Catálogo offline: IndexedDB `products`** (`tienda-cache-db`), poblada durante lecturas online vía `saveBulk` (`productRepository.ts:25,342`). Rutas offline: `getAll` (`:354-360`), `getPaginatedPOS` (`:410-415`), `getById` (`:506`), `getByPlu` (`:518`). Frescura: stock/precios quedan como del último sync online; productos nunca sincronizados no están disponibles.
- **Clientes offline: localStorage `tienda-clients-db-cache`** (`clientRepository.ts:18`), poblado en paginación online vía `upsertCachedClientRow` (`:299-313,122-131`); fallback de lectura `:329-332`. Solo contiene clientes ya paginados online (5 por página). No se pueden crear clientes offline: `ensureOnlineForClientRpc` lanza OFFLINE (`:105-120`, llamada en `:366`).
- **Bloqueados offline:** forceSale (`saleRepository.ts:478-484`), createExpense (`expenseRepository.ts:169-172`), abrir/cerrar caja (`cashRepository.ts:340-346`), actualización de precios de lote (`productRepository.ts:1041-1042`).
- **Cierre forzado de turno antes de reconectar:** las ventas encoladas **sí se procesan** (`late sync`). `syncQueue.ts:613-614` envía `p_is_offline_sync: true` y `p_origin_session_id` a `rpc_procesar_venta_v3`; en backend (`20261119220000_ola4_pos_retiro_clientes_canfiar_cxp.sql:310-337`), si la sesión de origen (o la última sesión) tiene `status = 'closed'`, marca `v_is_late_sync := true` y continúa la venta, y la guarda `IF NOT p_is_offline_sync` (`:344-346`) evita el bloqueo `SHIFT_EXPIRED_24H`.
- **Al llegar a 50 ítems en cola (`MAX_QUEUE_SIZE = 50`, `syncQueue.ts:29`):** `addToSyncQueue` (`:331-339`) cuenta ítems por `store_id`; si `storeCount >= 50` loguea error y retorna `false` sin insertar ni desalojar ítems previos, y `saleRepository.ts:454-460` devuelve `{ success: false, error: 'Queue full or storage error' }`.
- **División `cache_write_through` vs `escritura_solo_local` y ruta alcanzable por el usuario:** `products`, `clients` y `employees` operan como `cache_write_through` (caché acompañada de lectura/escritura online o rollback). **Sí existe una ruta alcanzable por el usuario donde un dato queda solo local:** `notifications` (`notificationsStore.ts:249` `addNotification` escribe únicamente en `localStorage`, invocado desde `useSaleProcessor.ts:288`, `useSessionGuard.ts:73`, `stores/inventory.ts:124,526`, `stores/sales.ts:365`, `stores/devices.ts:52`; además `markAsRead` `:340-349` y `markAllAsRead` `:361-373` dejan la marca de lectura solo local si está offline o falla el `try/catch`).

### F-025 · `request_employee_access` asignada a daily_passes (+ notifications)

Asignación pendiente resuelta. Llamada frontend: `authRepository.ts:457` (`supabase.rpc('request_employee_access', ...)` dentro de `requestEmployeeAccess`, `:448-461`). Definición backend más reciente aplicada: `supabase/migrations/20261205223500_harden_p2_lote4_iam_passes_session_rpcs.sql:13-203`. Escrituras del RPC: `daily_passes` UPDATE (`:121-124`) e INSERT (`:148-169`), e INSERT en `notifications` (`:171-186`). Lecturas: `employees` (`:32-36`), `daily_passes` (`:77-94`), `cash_sessions` (`:86-90`). Registrada en la matriz v2: entidad `daily_passes` → `rpc_directa` (operation=write, evidencia frontend + 3 evidencias de migración) y entidad `notifications` → `rpc_directa` (escritura de servidor, `:171`).

### F-026 · `diagrams_1.md` no existe en el repositorio (ausencia verificada)

Búsqueda de `diagrams_1` en todo el repositorio (grep recursivo): **0 coincidencias**. El archivo nunca existió en la rama ni en el historial de `docs/architecture/` (directorio untracked, sin referencias en `manifest.json`, `findings.md` ni `diagrams.md`). No hay nada que eliminar ni regenerar; el set de diagramas vigente es `docs/architecture/diagrams.md` + `docs/architecture/diagrams/*.mmd|*.svg` (24 pares `.mmd`/`.svg` generados desde datos: 7 transversales — `cycles`, `layers`, `persistence`, `persistence-rpcs`, `view-reachability`, `violations`, `write-paths` — + `L0-context` + `L1-layers` + 12 `L2-<dominio>` + 3 `L3-<flujo>`; conteo verificable contra `manifest.json` y `verify-architecture-map.mjs`). Decisión: documentar la ausencia en lugar de inventar un artefacto sin origen.

### F-027 · Detección de ciclos por SCC (Tarjan): 180 SCCs (2 no triviales), 29 ciclos elementales y ablación

`scripts/cycles-by-component.mjs` → `docs/architecture/cycles-by-component.json`. Basis: aristas internas `static`+`type-only` (819 = 768 static + 51 type-only; `dynamic` excluidas, mismo criterio que `cycles_basis` de `edges.json`). Método: Componentes Fuertemente Conectados (algoritmo de Tarjan) sobre aristas dirigidas + enumeración DFS de ciclos elementales dirigidos dentro de cada SCC no trivial (topes: 12 nodos/ciclo, 200 ciclos/componente — ninguno alcanzado, `truncated_components: 0`).

- **Componentes Fuertemente Conectados:** 180 SCCs totales (178 triviales de 1 nodo sin auto-bucle + **2 SCCs no triviales**):
  - **SCC #1 (18 nodos, 39 aristas, 28 ciclos):** `authRepository.ts`, `clientRepository.ts`, `employeeRepository.ts`, `productRepository.ts`, `saleRepository.ts`, `supabaseAdapter.ts`, `syncQueue.ts`, `syncInterceptor.ts`, `stores/auth.ts`, `cart.ts`, `cashRegister.ts`, `clients.ts`, `employees.ts`, `financial.ts`, `inventory.ts`, `payables.ts`, `sales.ts`, `suppliers.ts`.
  - **SCC #2 (2 nodos, 2 aristas, 1 ciclo):** `composables/useHistory.ts` ↔ `utils/historyShortcutParser.ts`.
- **Distribución de los 29 ciclos:** 2 nodos ×10, 3 ×4, 4 ×3, 5 ×2, 6 ×5, 7 ×3, 8 ×2. Ciclo más largo: 8 nodos (dos variantes `static`, corrección de F-002).
- **Ablación sobre el SCC de 18 nodos:**
  - Al quitar las **11 aristas salientes de `stores/auth.ts` dentro del SCC-18** (de 20 salientes totales de `auth.ts`), desaparecen **28 de 29 ciclos** (queda solo 1: `useHistory ↔ historyShortcutParser`).
  - Al quitar las **7 aristas inversas de F-003**, desaparecen **18 de 29 ciclos** (quedan 11: 10 ciclos store↔store vía `auth.ts` + 1 en SCC #2).
  - Al quitar ambas (11 salientes de `auth.ts` + 7 inversas F-003), desaparecen **28 de 29 ciclos** (queda 1).
- **Reconciliación con el detector:** los 10 ciclos de `edges.json` son subconjunto estricto (10/10 contenidos); la enumeración completa agrega 19 ciclos nuevos. En `manifest.json` se reporta una sola cifra canónica: `cycles_elementary_total: 29`.

### F-028 · Segunda extracción independiente (`@vue/compiler-sfc` + `ts-morph`)

`scripts/extract-edges-secondary.mjs` → `docs/architecture/edges-secondary-check.json`. Usa el compilador SFC de Vue y el AST de `ts-morph` sobre los 204 archivos de `frontend/src` (1308 aristas totales, 0 internas sin resolver). Comparación de aristas internas únicas `(source, resolved, kind)` contra `edges.json`: 858 en secundaria vs 860 en primaria:

- **`only_in_primary` (7):** llamadas `vi.importActual(...)` en 7 specs bajo `frontend/src/__tests__/` que el regex de `extract-edges.mjs` clasifica como `dynamic` y `ts-morph` no incluye como `import()`.
- **`only_in_secondary` (5):** re-exports `export * from './...'` en `frontend/src/data/serializers/index.ts` que `ts-morph` (`getExportDeclarations`) sí extrae y el regex de `extract-edges.mjs` omite.
- En todas las sentencias `import` de producción hay coincidencia exacta.

---

## Artefactos generados

| Artefacto | Contenido |
|---|---|
| `docs/architecture/nodes.json` | 306 nodos clasificados |
| `docs/architecture/edges.json` | 1311 aristas con evidencia y `kind` (post-correcciones F-014/F-018) |
| `docs/architecture/edges-secondary-check.json` | segunda extracción `@vue/compiler-sfc` + `ts-morph` y contraste contra `edges.json` |
| `docs/architecture/layer-classification.json` | distribución por 23 capas |
| `docs/architecture/persistence-matrix.json` | matriz frontend→backend + 68 discrepancias |
| `docs/architecture/write-path-matrix.json` | matriz entidad × camino de escritura v2 (73 referencias con `operation`, `lectura_offline`/`cache_write_through`/`escritura_solo_local`, 16 correcciones v1→v2, cierre forzado y límite 50) |
| `docs/architecture/cycles-by-component.json` | detección de ciclos por SCC (180 SCCs, 2 no triviales, 29 ciclos elementales, ablación `auth.ts`/F-003) |
| `docs/architecture/coverage-check.json` | cobertura de muestreo (10 archivos, 0 ausentes) |
| `docs/architecture/edge-verification.json` | muestra 30 aristas verificadas |
| `docs/architecture/unresolved.json` | `[]` (0 pendientes) |
| `docs/architecture/findings.md` | este informe (N=28) |
| `docs/architecture/diagrams.md` | diagramas L0–L3 (Mermaid) y trazabilidad |
| `docs/architecture/diagrams/*.mmd` + `*.svg` | 7 diagramas: `layers`, `violations`, `view-reachability`, `persistence`, `persistence-rpcs`, `write-paths`, `cycles` |
| `docs/architecture/manifest.json` | checksums SHA-256, SHA de `origin/master`, cifra única de ciclos (29) y resultados de verificación |