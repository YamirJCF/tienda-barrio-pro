# Matriz de persistencia — Tienda Barrio Pro

> GENERADO por `docs/architecture/scripts/gen-persistence-md.mjs` — no editar a mano.
> Generated: 2026-12-12T14:31:13-05:00 · Fuentes: `write-path-matrix.json` (schema v2) + `persistence-matrix.json` + `nodes.json`.
> Regeneración: `node docs/architecture/scripts/gen-persistence-md.mjs` (aserciones de reconciliación integradas: si un dato no cuadra, el script no escribe).

## 1. Tabla por entidad

Leyenda de columnas:
- **Supabase directo (write/read)**: `.from()` directo y adapter CRUD curados en `write-path-matrix.json` (W=write, R=read).
- **Repositorio**: archivos de producción con referencias estáticas a la entidad (`persistence-matrix.json`: `.from` / `TABLE_NAME` / adapter); incluye acceso directo desde stores cuando existe (F-005).
- **RPC atómico**: RPCs de escritura invocadas desde frontend (`rpc_directa`, operación write).
- **IndexedDB / localStorage**: derivados de los mecanismos `lectura_offline` / `cache_write_through` / `escritura_solo_local` de la matriz.
- **syncQueue**: operación encolada y productor real en producción.
- **Offline (L/E)**: L = lectura offline (`alcance`), E = escritura offline (`syncQueue(OP)` | `solo-local` | `no`).

| Entidad | Supabase directo (write/read) | Repositorio | RPC atómico | IndexedDB | syncQueue | localStorage | Offline (L/E) | Evidencia |
|---|---|---|---|---|---|---|---|---|
| admin_profiles | .from: W0/R3 | data/repositories/authRepository.ts<br>services/syncInterceptor.ts | — | — | — | — | L:no · E:no | data/repositories/authRepository.ts:248 |
| audit_seguridad / audit_precios | .from: W0/R2 | data/repositories/auditRepository.ts | rpc_log_security_event, rpc_marcar_auditoria_revisada (2) | — | — | — | L:no · E:no | data/repositories/auditRepository.ts:154 |
| cash_movements | .from: W1/R3 · adapter: W1/R0 | data/repositories/cashRepository.ts<br>data/repositories/expenseRepository.ts | rpc_registrar_gasto_v2 (1) | — | — | sí | L:parcial · E:no | data/repositories/expenseRepository.ts:198 |
| cash_sessions | — | data/repositories/authRepository.ts | abrir_caja, cerrar_caja, rpc_check_and_force_close_shifts, rpc_reconciliar_cierre_forzado (4) | — | — | — | L:no · E:no | data/repositories/cashRepository.ts:364 |
| client_ledger / client_transactions | — | — (sin acceso directo desde frontend) | rpc_registrar_abono (1) | — | — | — | L:no · E:no | stores/clients.ts:253 |
| clients | adapter: W1/R0 | data/repositories/clientRepository.ts | rpc_actualizar_cliente, rpc_actualizar_cupo_credito_global, rpc_crear_cliente_fiado, rpc_eliminar_cliente, rpc_registrar_abono (5) | no (store existe, sin uso) | — | sí | L:parcial · E:no | data/repositories/clientRepository.ts:379 |
| daily_passes | .from: W0/R2 | data/repositories/authRepository.ts | request_employee_access, rpc_gestionar_dispositivo, solicitar_pase_diario (3) | — | — | — | L:no · E:no | data/repositories/authRepository.ts:611 |
| employees | .from: W0/R1 · adapter: W1/R0 | data/repositories/employeeRepository.ts<br>services/syncInterceptor.ts | actualizar_pin_empleado, crear_empleado, rpc_actualizar_permisos_empleado, toggle_empleado_activo (4) | — | — | sí | L:parcial · E:no | data/repositories/employeeRepository.ts:180 |
| inventory_batches | .from: W0/R1 | data/repositories/productRepository.ts<br>stores/batches.ts | rpc_actualizar_precio_lote, rpc_aplicar_inventariado_fisico, rpc_registrar_contra_movimiento, rpc_registrar_entrada, rpc_registrar_entrada_masiva, rpc_registrar_movimiento_inventario, rpc_registrar_salida_logistica (7) | — | — | — | L:no · E:no | data/repositories/productRepository.ts:778 |
| inventory_movements | — | — (sin acceso directo desde frontend) | — | — | — | — | L:no · E:no | services/schemaValidator.ts:351 |
| legal_document_versions | .from: W0/R1 | data/repositories/legalRepository.ts | rpc_aceptar_version_legal_tienda, rpc_publicar_version_legal (2) | — | — | sí | L:no · E:no | data/repositories/legalRepository.ts:223 |
| notifications | .from: W3/R0 | stores/notificationsStore.ts | request_employee_access (1) | — | — | sí (solo-local alcanzable) | L:parcial · E:solo-local | stores/notificationsStore.ts:345 |
| products | adapter: W1/R0 | data/repositories/productRepository.ts | rpc_actualizar_producto_catalogo, rpc_soft_delete_product (2) | sí | — | sí | L:total · E:no | data/repositories/productRepository.ts:480 |
| sales | .from: W0/R2 · adapter: W1/R0 | data/repositories/saleRepository.ts | rpc_anular_venta, rpc_force_sale, rpc_procesar_reembolso_item, rpc_procesar_venta_v3 (4) | no (store existe, sin uso) | CREATE_SALE ← data/repositories/saleRepository.ts:454 | sí | L:parcial · E:syncQueue(CREATE_SALE) | data/repositories/saleRepository.ts:343 |
| stores | .from: W1/R2 | data/repositories/clientRepository.ts<br>data/supabaseClient.ts<br>stores/auth.ts | — | — | — | — | L:no · E:no | stores/auth.ts:459-460 |
| suppliers / supplier_invoices / supplier_payments | .from: W3/R0 | stores/suppliers.ts | rpc_asignar_proveedor_masivo, rpc_crear_factura_proveedor, rpc_pay_supplier_invoice (3) | — | — | sí | L:no · E:no | stores/suppliers.ts:201 |
| system_parameters | — | — (sin acceso directo desde frontend) | — | — | — | — | L:no · E:no | stores/config.ts:87 |

Total: 17 entidades (misma lista que `write-path-matrix.json`).

## 2. Rutas verificadas

### 2.a Ventas offline

**Pregunta:** ¿Se puede vender offline hoy, y con qué datos de catálogo y clientes?

**Respuesta verificada:** SÍ para ventas normales (encoladas y reproducidas al reconectar); NO para fuerza de venta, gastos ni caja.

- **Mecanismo:** processSale comprueba navigator.onLine && isSupabaseConfigured(); si no hay conexión encola addToSyncQueue('CREATE_SALE', enrichedPayload)
- **Límites:** máximo 50 ítems en cola (syncQueue.ts:29); backoff [2000, 6000, 15000] ms (syncQueue.ts:31); cuarentena en dead_letter_queue/corrupted_items (syncQueue.ts:461)
- **Evidencia:**
  - `frontend/src/data/repositories/saleRepository.ts:282`
  - `frontend/src/data/repositories/saleRepository.ts:454`
  - `frontend/src/data/syncQueue.ts:574,621 (flush → rpc_procesar_venta_v3)`

- **Catálogo offline:** caché IndexedDB 'products' (tienda-cache-db) poblada durante lecturas online. Frescura: stock/precios quedan como del último sync online (stale); productos nunca sincronizados no están disponibles
  - `frontend/src/data/repositories/productRepository.ts:25`
  - `frontend/src/data/repositories/productRepository.ts:342`
  - `frontend/src/data/repositories/productRepository.ts:354-360`
  - `frontend/src/data/repositories/productRepository.ts:410-415`
- **Clientes offline:** localStorage 'tienda-clients-db-cache' poblado durante paginación online. Límite: solo contiene clientes ya paginados online (5 por página en getPaginated); no se pueden crear clientes offline (ensureOnlineForClientRpc lanza OFFLINE, clientRepository.ts:105-120,366)
  - `frontend/src/data/repositories/clientRepository.ts:18`
  - `frontend/src/data/repositories/clientRepository.ts:299-313`
  - `frontend/src/data/repositories/clientRepository.ts:329-332`
- **Bloqueados offline:**
  - forceSale: online-only (saleRepository.ts:478-484)
  - createExpense: lanza sin conexión (expenseRepository.ts:169-172)
  - abrir/cerrar caja: bloqueo explícito (cashRepository.ts:340-346)
  - rpc_actualizar_precio_lote / updateBatchPrice: OFFLINE_NOT_ALLOWED (productRepository.ts:1041-1042)

**Cierre forzado de turno:** Se procesan igualmente al reconectar (late sync), no se pierden ni se rechazan por turno cerrado. Mecanismo: syncQueue.ts:613-614 envía p_is_offline_sync=true y p_origin_session_id a rpc_procesar_venta_v3. En backend, si p_origin_session_id (o la última sesión de la tienda) tiene status=closed, el RPC marca v_is_late_sync=true y continúa la venta; el límite de 24h (SHIFT_EXPIRED_24H) tiene guarda IF NOT p_is_offline_sync y tampoco bloquea.
  - `frontend/src/data/syncQueue.ts:613-614`
  - `supabase/migrations/20261119220000_ola4_pos_retiro_clientes_canfiar_cxp.sql:310-318`
  - `supabase/migrations/20261119220000_ola4_pos_retiro_clientes_canfiar_cxp.sql:328-337`
  - `supabase/migrations/20261119220000_ola4_pos_retiro_clientes_canfiar_cxp.sql:344-346`

**Límite de 50 ítems:** Se rechaza la nueva venta sin sobreescribir ni desalojar ítems previos. Mecanismo: MAX_QUEUE_SIZE=50 (syncQueue.ts:29). addToSyncQueue cuenta ítems por store_id; si storeCount >= 50 loguea error y retorna false (:331-339). saleRepository.ts:454-460 devuelve { success: false, error: "Queue full or storage error" }.
  - `frontend/src/data/syncQueue.ts:29`
  - `frontend/src/data/syncQueue.ts:331-339`
  - `frontend/src/data/repositories/saleRepository.ts:454-460`

### 2.b Caja offline (cash_sessions / cash_movements)

**Declaración (caja (cash_sessions y cash_movements)):** La caja NO tiene camino de escritura offline. El código lo confirma en tres puntos independientes.

1. **cashRepository bloquea explícitamente la operación sin conexión** — evidencia: `frontend/src/data/repositories/cashRepository.ts:340-346 ('Abrir o cerrar caja requiere conexión a internet')`
2. **CASH_EVENT y CREATE_EXPENSE no forman parte de la unión TransactionType de syncQueue** — evidencia: `frontend/src/data/syncQueue.ts:226 vs frontend/src/services/schemaValidator.ts:352-353`
3. **expenseRepository lanza error cuando está sin conexión antes de invocar rpc_registrar_gasto_v2** — evidencia: `frontend/src/data/repositories/expenseRepository.ts:169-172 (guarda navigator.onLine), RPC en :198`

### 2.c Productores reales de syncQueue vs tipos huérfanos

- **Unión aceptada (TransactionType):** `CREATE_SALE, CREATE_CLIENT, CREATE_MOVEMENT` — evidencia: `frontend/src/data/syncQueue.ts:226 (export type TransactionType)`
- **Mapeo de validadores:** `CREATE_SALE`→sales, `UPDATE_STOCK`→products, `CREATE_CLIENT`→clients, `UPDATE_DEBT`→clients, `CREATE_MOVEMENT`→inventory_movements, `CREATE_EXPENSE`→cash_movements, `CASH_EVENT`→cash_sessions — evidencia: `frontend/src/services/schemaValidator.ts:346-354`
  - Discrepancia documentada: 4 de 7 tipos mapeados (UPDATE_STOCK, UPDATE_DEBT, CREATE_EXPENSE, CASH_EVENT) están fuera de la unión TransactionType; addToSyncQueue los rechazaría en compilación TS
- **Productores en producción:**
  - `CREATE_SALE` — frontend/src/data/repositories/saleRepository.ts:454
- **Tipos huérfanos (sin productor en producción):**
  - CREATE_CLIENT: sin productor en producción (syncInterceptor.executeSync puede encolarlo, pero executeSync no tiene llamadores — syncInterceptor.ts:238 definido, grep de executeSync( sin coincidencias en frontend/src)
  - CREATE_MOVEMENT: sin productor en producción (mismo motivo)
- **Flush por operación:**
  - `CREATE_SALE`: procesa vía rpc_procesar_venta_v3 — syncQueue.ts:574,621
  - `CREATE_CLIENT`: DESCARTA con warning RN-OFF-01 (creación de clientes online-only) — syncQueue.ts:650-653
  - `CREATE_MOVEMENT`: DESCARTA con warning FRD-012 (movimientos online-only; drena ítems legacy) — syncQueue.ts:656-660
  - `default`: lanza error 'Unsupported offline transaction' — syncQueue.ts:663-666
- **Infraestructura syncQueue:** IndexedDB `tienda-sync-db` con stores [sync_queue, dead_letter_queue, corrupted_items] (frontend/src/data/syncQueue.ts:26-28); MAX_QUEUE_SIZE=50 (frontend/src/data/syncQueue.ts:29); backoff [2000, 6000, 15000] ms (frontend/src/data/syncQueue.ts:31); db_version=2 (frontend/src/data/syncQueue.ts:25).

### 2.d Rutas solo-local alcanzables (notifications)

**Respuesta verificada:** SÍ: notifications (notificationsStore.ts). Todas las demás entidades con caché local son cache_write_through o encolan en syncQueue.

- **notifications** — alcanzable por usuario: `true`
  - Mecanismo: addNotification (:249) guarda notificaciones en localStorage sin envío a Supabase (invocado en flujos de usuario: useSaleProcessor:288, useSessionGuard:73, inventory:124,526, sales:365, devices:52); además markAsRead/markAllAsRead offline o ante fallo DB (:346-348,:370-372) dejan el estado leído solo en localStorage sin cola de reintento
  - Nota: removeNotification (:384-388) sí propaga el error del delete DB
  - `frontend/src/stores/notificationsStore.ts:249`
  - `frontend/src/stores/notificationsStore.ts:340-349`
  - `frontend/src/stores/notificationsStore.ts:361-373`
  - `frontend/src/composables/useSaleProcessor.ts:288`

- **Evidencia cruzada (offline_sales.ruta_alcanzable_solo_local):**
  - `frontend/src/stores/notificationsStore.ts:249 (addNotification solo localStorage, llamado desde useSaleProcessor.ts:288, useSessionGuard.ts:73, inventory.ts:124,526, sales.ts:365, devices.ts:52)`
  - `frontend/src/stores/notificationsStore.ts:340-349 (markAsRead offline/catch solo local)`
  - `frontend/src/stores/notificationsStore.ts:361-373 (markAllAsRead offline/catch solo local)`

## 3. Reconciliación

Aserciones ejecutadas contra las fuentes: **13, todas OK** (gate del script: cualquier fallo impide escribir este archivo).

Conteos citados y verificados:
- Entidades: 17 (write-path-matrix.json).
- Productores syncQueue en producción: 1 (CREATE_SALE). Huérfanos: 2 (CREATE_CLIENT, CREATE_MOVEMENT).
- Rutas solo-local alcanzables: 1 (notifications).
- Confirmaciones independientes de la declaración de caja offline: 3.
