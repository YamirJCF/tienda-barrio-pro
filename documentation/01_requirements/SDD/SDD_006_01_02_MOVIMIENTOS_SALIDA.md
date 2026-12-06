# SDD-006-01-02: Movimientos de Salida Logística ($0 POS), Consumos y Ajustes por Conteo Físico

> **Asociado a:** [FRD-006-01-02](../FRD/FRD_006_01_02_MOVIMIENTOS_SALIDA_INVENTARIO.md) | [SDD-003-01](SDD_003_01_MATRIZ_PERMISOS_EMPLEADOS.md)  
> **Módulo Primario:** [SDD-006: Núcleo de Inventario y Catálogo Padre](SDD_006_NUCLEO_INVENTARIO_PADRE.md)  
> **Fase del Plan Maestro:** Ola 2 — Inventario, Lotes y Proveedores (`ARQ-002` v1.4 + Enmienda `WO-OLA2-C3-001` / `UX-ADR-003` + Enmienda `WO-OLA2-C3-002` / `UX-ADR-004`)  
> **Estado:** 🟢 CONSOLIDADO (`WO-OLA2-C3-001` + `WO-OLA2-C3-002` — Salidas por Lote, Entrada Masiva Atómica e Inventariado Físico Masivo con Caja Cerrada)  
> **Última Actualización:** 2026-11-25  

---

## 0. Contexto y Restricciones Aplicables

### 0.1 Políticas Globales Activadas (`ARQ-002` v1.4)

| Política ID | Dominio | Mandato Arquitectónico e Impacto en este SDD |
| :--- | :--- | :--- |
| **POL-LOG-03** | Logística | **Salidas Logísticas `$0` en Caja Dedicada POS:** Mermas, Consumo del Negocio, Ajustes por Conteo Físico (`+/-`) y Devolución Física a Proveedor operan directamente sobre `inventory_movements` con impacto **`$0` en la Caja Dedicada POS** (no exigen caja abierta ni generan movimientos en `cash_movements`), y la devolución física a proveedor **no altera automáticamente** Cuentas por Pagar (`supplier_invoices`). |
| **POL-FIN-05** | Financiero | **Separación Consumo del Negocio vs. Consumo/Retiro Personal:** El **Consumo del Negocio** (insumos usados para operar la tienda) se registra aquí con `$0` en POS; el **Consumo/Retiro Personal** se opera literalmente como una venta en el carrito del POS (`SDD_007_01`, `$0` en caja, auto-asignado al perfil propio o elegido por Admin) y ambos se valorizan al costo de adquisición en `SDD_018`. |
| **POL-SEG-03** | Seguridad | **Permiso Único `canManageInventory` en Contexto C3 (Enmienda `UX-ADR-003`):** Los 4 tipos de salida/ajuste (**Merma**, **Consumo del Negocio**, **Ajustes por Conteo Físico `+/-`** y **Devolución Física a Proveedor `$0` POS**) exigen **`canManageInventory`** o rol **Admin** (sin requerir caja abierta; ver §8.1). |
| **POL-LOG-04 / POL-AUD-01** | Auditoría | **Inmutabilidad por Contra-Movimiento y Snapshot de Firma:** Todo movimiento es append-only; ninguna salida o ajuste se edita ni se elimina. Toda corrección se ejecuta mediante un **contra-movimiento** (`reversed_movement_id`) con motivo obligatorio y fotografía histórica inmutable (`actor_name`, `actor_role`). |
| **POL-AUD-03** | Alertas | Todo **Ajuste por Conteo Físico (`+/-`)** emite alerta automática en `notifications` (`audience = 'admin'`, `type = 'INVENTORY_COUNT_ADJUSTMENT'`). |

### 0.2 Contratos Vecinos que Limitan el Diseño
- **`SDD_003_01` (Contrato Marco RBAC):** Define `assert_store_access`, `assert_employee_permission(..., 'canManageInventory')` y `resolve_actor_snapshot()`.
- **`SDD_006` / `SDD_006_01_01`:** `SDD_006_01_01` se restringe a `Compra / Reposición de Proveedor`; este SDD absorbe los **Ajustes Positivos y Negativos por Conteo Físico** (`ajuste_conteo`).
- **`SDD_007_01` (POS):** Ejecuta **Consumo/Retiro Personal** desde el carrito POS generando el movimiento complementario `consumo_personal` en `inventory_movements`.
- **`SDD_019` (Cuentas por Pagar):** Desacople absoluto: `devolucion_proveedor` jamás descuenta ni altera `supplier_invoices`.
- **`SDD_018` (P&L):** Contabiliza al costo de adquisición (`quantity * unit_cost`, neto de contra-movimientos) `merma`, `consumo_negocio` y `consumo_personal`.

### 0.3 Auditoría de BD contra Realidad (`SDD-003-01 §0.3`)
- En producción actual, `inventory_movements_movement_type_check` solo permite `('entrada', 'salida', 'devolucion', 'merma', 'ajuste', 'CORRECCION_SISTEMA', 'venta')` y `bridge_movement_to_batch` acopla `'devolucion'` con `supplier_invoices`.
- **Remediación Fase 3 (`B-09`):** Ampliar `movement_type` con `'consumo_negocio'`, `'consumo_personal'`, `'devolucion_proveedor'`, `'ajuste_conteo'`; agregar columnas `actor_name`, `actor_role`, `session_id`, `reversed_movement_id`, `beneficiary_employee_id`, `reference_sale_price`; desacoplar completamente CxP del trigger FIFO; y corregir el bug de `stores/inventory.ts` (L407–415) donde `'ajuste'` siempre sumaba.

---

## 1. Glosario Local
- **Merma (`merma`):** Mercancía dañada, rota o vencida retirada del stock vendible (`canManageInventory` o Admin, `$0` POS, valorada al costo FIFO en P&L).
- **Consumo del Negocio (`consumo_negocio`):** Producto tomado del inventario para uso operativo de la tienda (ej. aseo, bolsas) (`canManageInventory` o Admin, `$0` POS, valorado al costo FIFO en P&L).
- **Ajuste por Conteo Físico (`ajuste_conteo`):** Corrección positiva (`+cantidad`) o negativa (`-cantidad`) derivada de inventario físico (`canManageInventory` o Admin, motivo obligatorio, alerta automática al Admin).
- **Devolución Física a Proveedor (`devolucion_proveedor`):** Salida física de mercancía devuelta al proveedor (`canManageInventory` o Admin, `$0` en Caja POS, **sin** modificar `supplier_invoices`).
- **Contra-Movimiento (`reversed_movement_id`):** Registro inmutable de signo contrario que anula o corrige el efecto de un movimiento previo erróneo sin editar ni borrar la fila original.

---

## 2. Diagrama de Secuencia (Salidas Logísticas `$0`, Ajustes y Contra-Movimiento)

```mermaid
sequenceDiagram
    autonumber
    actor Op as Operador (Usuario Activo / canManageInventory / Admin)
    participant UI as Vista Salidas / Inventario
    participant RPC as rpc_registrar_salida_logistica / rpc_registrar_contra_movimiento
    participant SEC as assert_store_access + RBAC + resolve_actor_snapshot
    participant DB as inventory_movements + inventory_batches + products + notifications

    Op->>UI: Selecciona tipo (merma | consumo_negocio | ajuste_conteo | devolucion_proveedor) + cantidad + motivo
    UI->>RPC: POST intención (sin calcular costos en cliente)
    RPC->>SEC: assert_store_access(v_store_id) + resolve_actor_snapshot()
    RPC->>SEC: assert_employee_permission(v_store_id, 'canManageInventory') para los 4 tipos
    alt Salida de stock o ajuste negativo
        RPC->>DB: consume_stock_fifo(product_id, qty) FOR UPDATE (aborta si STOCK_INSUFFICIENT)
    else Ajuste positivo por conteo físico
        RPC->>DB: Crea lote FIFO al último cost_price conocido (+qty)
    end
    RPC->>DB: INSERT inventory_movements (movement_type, quantity, unit_cost, reason, created_by, actor_name, actor_role, session_id_opcional)
    opt tipo = 'ajuste_conteo'
        RPC->>DB: INSERT notifications (audience='admin', type='INVENTORY_COUNT_ADJUSTMENT')
    end
    RPC-->>UI: { success: true, data: { movement_id, new_stock, unit_cost: (solo si Admin o canManageInventory), actor_name, actor_role } }
```

---

## 3. Reglas de Negocio y Matriz RBAC

| Operación | Usuario Activo (Base) | `canManageInventory` | Admin | Impacto Caja POS | Impacto CxP | ¿Exige Caja Abierta? | ¿Muestra Costo en UI? |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **Merma (`merma`)** | ❌ | ✅ | ✅ | `$0` | Ninguno | NO | Sí |
| **Consumo del Negocio (`consumo_negocio`)** | ❌ | ✅ | ✅ | `$0` | Ninguno | NO | Sí |
| **Ajuste Conteo Físico `+/-` (`ajuste_conteo`)** | ❌ | ✅ *(alerta Admin)* | ✅ | `$0` | Ninguno | NO | Sí |
| **Devolución Física a Proveedor (`devolucion_proveedor`)** | ❌ | ✅ | ✅ | `$0` | **Ninguno** | NO | Sí |
| **Contra-Movimiento de Corrección** | ❌ | ✅ *(alerta Admin)* | ✅ | `$0` | Ninguno | NO | Sí |

---

## 4. Casos de Uso Técnicos
1. **Caso A — Usuario con `canManageInventory` o Admin registra Merma o Consumo del Negocio:** Sin exigir caja abierta y previa validación de `canManageInventory`, registra la salida sobre un lote puntual (`p_batch_id`) o por FIFO automático con motivo obligatorio (`>= 3` chars). El servidor descuenta stock, graba `unit_cost` para `SDD_018` y estampa `actor_name`/`actor_role`.
2. **Caso B — Ajuste por Conteo Físico Positivo o Negativo:** Usuario con `canManageInventory` (o Admin) corrige sobrante (`p_direction = 'positive'`) o faltante (`p_direction = 'negative'`). El servidor ajusta FIFO/stock, registra motivo obligatorio, estampa snapshot y envía alerta `INVENTORY_COUNT_ADJUSTMENT` al Admin.
3. **Caso C — Devolución Física a Proveedor (`$0` POS, sin CxP):** Usuario con `canManageInventory` (o Admin) registra la salida de mercancía devuelta al proveedor; descuenta FIFO con `$0` en caja y sin alterar `supplier_invoices`.
4. **Caso D — Corrección por Contra-Movimiento:** Ante un error de captura, se invoca `rpc_registrar_contra_movimiento(p_original_movement_id, p_reason)` (`SECURITY DEFINER`, `SET search_path = public, pg_temp`, sin `anon`, requiere `assert_store_access` y `canManageInventory`) creando un nuevo registro `'ajuste_conteo'` enlazado con `reversed_movement_id` sin mutar la fila original y notificando al Admin (`INVENTORY_COUNTER_MOVEMENT`). Retorna `{"success": true, "data": {"counter_movement_id", "original_movement_id", "product_id", "quantity", "new_stock", "actor_name", "actor_role"}}` y rechaza con `INVALID_MOVEMENT_ID`/`EMPTY_REASON` (`22023`), `MOVEMENT_NOT_FOUND` (`P0002`), `UNREVERSIBLE_MOVEMENT_TYPE`, `UNREVERSIBLE_REFUND_MERMA` y `DOUBLE_REVERSAL_BLOCKED` (`P0001`).

---

## 5. Contrato de Interfaz (`rpc_registrar_salida_logistica`)
- **Entrada:** `{ "p_product_id": "UUID", "p_movement_type": "merma | consumo_negocio | ajuste_conteo | devolucion_proveedor", "p_quantity": "NUMERIC > 0", "p_direction": "negative | positive (solo ajuste_conteo)", "p_reason": "TEXT >= 3 chars", "p_supplier_id": "UUID opcional (devolucion_proveedor)" }`
- **Salida Exitosa:** `{ "success": true, "data": { "movement_id": "UUID", "movement_type": "...", "new_stock": 12, "unit_cost": "NUMBER | null (omitido si !canManageInventory && !isAdmin)", "actor_name": "Texto", "actor_role": "owner|manager|employee" } }`
- **Errores:** `STORE_ACCESS_DENIED`, `PERMISSION_DENIED`, `DAILY_PASS_REQUIRED`, `STOCK_INSUFFICIENT`, `REASON_REQUIRED`, `INVALID_MOVEMENT_TYPE`, `PRODUCT_NOT_FOUND`.

---

## 6. Seguridad y RLS
- Centralización obligatoria (`AGENTS.md` Regla 4): `assert_store_access`, `assert_employee_permission(v_store_id, 'canManageInventory')`, `resolve_actor_snapshot`.
- Cero `UPDATE`/`DELETE` en `inventory_movements` (append-only estricto).
- Ceguera de costos (`POL-SEC-01`): `unit_cost` se redacta a `null` en respuestas dirigidas a usuarios sin `canManageInventory` ni rol Admin.

---

## 7. Modelo de Datos e Impacto Fase 3
Consolida sobre `inventory_movements` (`SDD_003_01 §7`) ampliando `movement_type` y añadiendo `actor_name`, `actor_role`, `session_id`, `reversed_movement_id`, `beneficiary_employee_id` y `reference_sale_price`.

---

## 8. Enmienda `WO-OLA2-C3-001` (`UX-ADR-003` — 2026-11-24)

### 8.1 Unificación del Permiso en Contexto C3 (`canManageInventory`) y Trade-off (Regla 7)
Todas las operaciones de salida/merma/ajuste (`merma`, `consumo_negocio`, `devolucion_proveedor`, `ajuste_conteo`) en `rpc_registrar_salida_logistica` exigen `assert_store_access(v_store_id)` seguido incondicionalmente de `assert_employee_permission(v_store_id, 'canManageInventory')` (que autoriza automáticamente a `Admin` y exige pase diario `<24h` + `canManageInventory = true` al empleado).

- **Qué se decidió (Simplificación / Trade-off Regla 7):** Restringir `merma` y `consumo_negocio` al permiso único `canManageInventory` (o `Admin`), retirando el acceso libre previo para empleados sin dicho permiso.
- **Por qué:** Alinear 100% la autoridad del servidor con la matriz de permisos del Contexto C3 (`SDD-003-01` y `C3_INVENTARIO_Y_FIFO.md`), evitando brechas cuando las mermas se invoquen desde la Ficha de Producto (`/inventory`, protegida por `canManageInventory`) y simplificando el modelo mental del tendero: quien administra el inventario puede dar de baja unidades y visualizar el costo FIFO del lote.
- **Condición futura de revisión:** Si una tienda con operación multi-caja requiere que un cajero sin acceso al catálogo ni a costos reporte mermas rápidas desde mostrador, se deberá crear un permiso granular dedicado (`canReportShrinkage`) con flujo restringido en C1/POS que redacte `unit_cost = NULL`.

### 8.2 Soporte Explícito de Lote (`p_batch_id`) en `rpc_registrar_salida_logistica`
Nueva firma canónica única:
`rpc_registrar_salida_logistica(p_product_id UUID, p_movement_type TEXT, p_quantity NUMERIC, p_reason TEXT, p_direction TEXT DEFAULT 'negative', p_supplier_id UUID DEFAULT NULL, p_batch_id UUID DEFAULT NULL)`

1. **Salida negativa con `p_batch_id IS NOT NULL`:** Bloquea la fila del lote con `FOR UPDATE` verificando pertenencia al producto (`BATCH_NOT_FOUND`, `P0002`) y saldo (`BATCH_STOCK_INSUFFICIENT`, `P0001`). Descuenta exactamente ese lote en `inventory_batches`, activa `app.skip_bridge_movement_to_batch = 'true'` local a la transacción para impedir doble consumo en `bridge_movement_to_batch()`, asienta `inventory_movements` con el `cost_unit` y `sale_price` reales de ese lote, y registra el enlace explícito en `inventory_movement_batches`.
2. **Salida negativa con `p_batch_id IS NULL`:** Delega al comportamiento FIFO automático (`bridge_movement_to_batch()` → `consume_stock_fifo()`).
3. **Ajuste positivo por sobrante (`ajuste_conteo` + `p_direction = 'positive'`):**
   - Con `p_batch_id`: suma `+p_quantity` a `quantity_remaining` y `quantity_initial` de ese lote con skip de trigger.
   - Sin `p_batch_id`: si existe al menos un lote activo (`quantity_remaining > 0`), suma `+p_quantity` al lote activo más reciente; si el stock actual es `0` (sin lotes activos), crea una nueva capa FIFO valorizada al último `cost_price` y `price` conocido en `products`.

### 8.3 Entrada Masiva Atómica (`rpc_registrar_entrada_masiva`) y `expiration_date`
- Se agrega `inventory_batches.expiration_date DATE` para persistir vencimientos de forma estructurada (prohibido concatenar `[Vence: ...]` dentro de `reason`).
- Firma canónica única: `rpc_registrar_entrada_masiva(p_store_id UUID, p_items JSONB, p_reason TEXT DEFAULT 'Compra masiva', p_supplier_id UUID DEFAULT NULL, p_invoice_ref TEXT DEFAULT NULL) RETURNS JSONB`.
- **Seguridad y privilegios post-Pista B:** `SECURITY DEFINER` con `SET search_path = public, pg_temp`, `REVOKE ALL FROM PUBLIC, anon` y `GRANT EXECUTE` exclusivo a `authenticated` y `service_role` (`20261203145835`). Exige `assert_store_access(p_store_id)` y `assert_employee_permission(p_store_id, 'canManageInventory')` (`PERMISSION_DENIED` `42501`).
- Opera todo-o-nada dentro de una única transacción con bloqueo `FOR UPDATE` por producto y rollback atómico (`EXCEPTION WHEN OTHERS THEN RAISE`), genera un único lote por ítem vía trigger `bridge_movement_to_batch` asignándole su `expiration_date`, actualiza precios e historial inmutable, mantiene **ceguera financiera** (`$0` / `0` filas en `cash_movements`, `supplier_invoices` y `supplier_payments`, operando incluso sin caja abierta) y devuelve el total monetario calculado en PostgreSQL (`total_entry_cost`, `total_units`, `items_processed`, `processed_count`, `created_batch_ids`, `actor_name`, `timestamp`).

---

## 9. Enmienda `WO-OLA2-C3-002` (`UX-ADR-004` — 2026-11-25): Inventariado Físico Masivo con Caja Cerrada (`/inventory-count`)

### 9.1 `rpc_obtener_lotes_activos_tienda(p_store_id UUID)`
- Valida `assert_store_access(p_store_id)` y `assert_employee_permission(p_store_id, 'canManageInventory')`.
- Verifica en el servidor `has_open_cash_session := EXISTS (SELECT 1 FROM public.cash_sessions WHERE store_id = p_store_id AND status = 'open')`.
- Retorna en una sola consulta todos los lotes activos (`quantity_remaining > 0`) de productos activos de la tienda ordenados por `product_id, created_at ASC`, eliminando lecturas N+1 desde la vista `/inventory-count`.

### 9.2 `rpc_aplicar_inventariado_fisico(p_store_id UUID, p_items JSONB, p_notes TEXT DEFAULT NULL)`
- **Seguridad:** `assert_store_access(p_store_id)` + `assert_employee_permission(p_store_id, 'canManageInventory')`.
- **Candado estricto de Caja Cerrada:** Aborta con `CASH_REGISTER_MUST_BE_CLOSED` (`P0001`) si existe una sesión en `public.cash_sessions` con `status = 'open'` para `p_store_id`.
- **Anti-deadlock:** Valida ausencia de duplicados en `p_items` y bloquea productos ordenados por `product_id::uuid ASC` (`FOR UPDATE`).
- **Cálculo autoritativo del delta en PostgreSQL (`v_delta := counted_quantity - current_stock`):**
  - `v_delta = 0`: suma a `unchanged_count` sin crear registros redundantes en `inventory_movements`.
  - `v_delta < 0` (faltante): si recibe `batch_id`, descuenta hasta `LEAST(abs_delta, batch.quantity_remaining)` de ese lote usando `app.skip_bridge_movement_to_batch = 'true'` y enlaza `inventory_movement_batches`, consumiendo cualquier remanente por `consume_stock_fifo`; si `batch_id` es `NULL`, consume FIFO estándar. Asienta `movement_type = 'ajuste_conteo'` con `$0` impacto en caja y CxP.
  - `v_delta > 0` (sobrante): si recibe `batch_id`, suma al lote indicado; si no, suma al lote activo más reciente; si el stock era `0` (sin lotes activos), crea una nueva capa FIFO con el último `cost_price` y `price` conocido del producto. Asienta `movement_type = 'ajuste_conteo'` con `$0` impacto en caja y CxP.
- **Notificación resumen única:** Cuando `adjusted_count > 0`, inserta **1 sola notificación** para `audience = 'admin'` (`metadata.event_type = 'INVENTORY_COUNT_SUMMARY'`).
- **Salida:** `{ success: true, data: { verified_total, unchanged_count, adjusted_count, shortages_count, surpluses_count, timestamp } }`.
