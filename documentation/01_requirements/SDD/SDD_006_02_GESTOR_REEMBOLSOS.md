# SDD-006-02: Gestor de Reembolsos y Devoluciones de Ítems de Venta

> **Asociado a:** [FRD-006-02](../FRD/FRD_006_02_GESTOR_REEMBOLSOS.md) | [SDD-003-01](SDD_003_01_MATRIZ_PERMISOS_EMPLEADOS.md)  
> **Módulo Primario:** [SDD-006: Núcleo de Inventario y Catálogo Padre](SDD_006_NUCLEO_INVENTARIO_PADRE.md)  
> **Fase del Plan Maestro:** Ola 2 — Inventario, Lotes y Proveedores (Alineación `ARQ-002` v1.4)  
> **Estado:** 🟠 Aprobado con Deuda Técnica Documentada (Alineado a `SDD-003-01` v1.0, pendiente migración SQL/Frontend Fase 3)  
> **Última Actualización:** 2026-11-19  

---

## 0. Contexto y Restricciones Aplicables

### 0.1 Políticas Globales Activadas (`ARQ-002` v1.4)

| Política ID | Dominio | Mandato Arquitectónico e Impacto en este SDD |
|-------------|---------|-----------------------------------------------|
| **POL-AUTH-01 / POL-SEG-03** | Seguridad / Acceso | **Botón en POS y Permiso `canManageRefunds`:** El acceso se ubica directamente en la pantalla del **POS, al lado del buscador**, habilitado únicamente para Administrador (`is_store_admin`) o empleado con `"canManageRefunds": true` (`assert_employee_permission(v_store_id, 'canManageRefunds')`), independiente de `canManageInventory`. |
| **POL-LOG-02** | Logística | **Acción Única Atómica con Etiqueta `"merma"`:** El operador marca opcionalmente la etiqueta única **`"merma"`** si el producto devuelto viene dañado o vencido. Si **NO** tiene etiqueta `"merma"`, reingresa al stock vendible (`+cantidad`, nueva capa FIFO). Si **SÍ** tiene etiqueta `"merma"`, **NO pasa por el inventario vendible** (no suma ni resta `current_stock`, ejecutándose sin bloqueo incluso si `current_stock = 0`) y asienta directamente su salida/pérdida como merma al costo de adquisición en `SDD_018`. |
| **POL-FIN-01 / POL-FIN-02** | Financiero | **Caja Dedicada POS Abierta y Validación por Canal (`efectivo`, `nequi`, `llave_bre`):** Exige turno abierto y vigente (`status = 'open'`, `<24h`) y saldo suficiente exclusivamente en el canal de salida seleccionado (Efectivo preseleccionado, Nequi o Llave BRE). Cero sobregiro ni compensación entre canales (`INSUFFICIENT_FUNDS_IN_CHANNEL`). |
| **POL-FIN-04** | Financiero / P&L | **Separación Contable en P&L:** Todo reembolso descuenta de Ventas Brutas en `SDD_018` ($\text{Ingresos Netos} = \text{Ventas Brutas} - \text{Devoluciones}$) sin contaminar el OPEX monetario de gastos menores. Únicamente cuando lleva la etiqueta `"merma"`, su **costo de adquisición** alimenta el rubro de Mermas en el Pilar 1 de `SDD_018`. |
| **POL-AUD-01 / POL-AUD-02** | Auditoría | **Inmutabilidad y Snapshot de Firma:** El egreso de caja y el registro logístico en `inventory_movements` quedan vinculados atómicamente con `session_id`, canal de egreso, canal de venta original, etiqueta `"merma"`, `created_by` y fotografía histórica inmutable (`actor_name`, `actor_role`). Toda corrección posterior se realiza por contra-movimiento. |
| **POL-AUD-03** | Alertas | Todo reembolso con etiqueta `"merma"` genera notificación informativa/auditoría para el Administrador (`notifications`). |
| **SPEC-010 / SPEC-011** | Moneda y Formato | Monto calculado exclusivamente en servidor (`unit_price * p_quantity`) en pesos COP enteros; prohibida su edición manual en cliente. |

---

### 0.2 Contratos Vecinos que Limitan el Diseño

| SDD Vecino | Interfaces / Operaciones Involucradas | Restricción Inyectada en Reembolsos |
|------------|---------------------------------------|-------------------------------------|
| **SDD_006 (Inventario Padre)** | `products.current_stock`, `products.plu`, `products.price` | **Invariante de Stock No Negativo:** El reingreso físico de mercancía suma unidades a `current_stock` tras asentar el movimiento inmutable en `inventory_movements` con `movement_type = 'devolucion'`. |
| **SDD_007 / SDD_007_01 (Ventas y POS Engine)** | `sales`, `sale_items`, `rpc_anular_venta` | **Límite Funcional y Precio Congelado:** El gestor de reembolsos opera por ítem específico (`sale_item_id`). El valor monetario a devolver se calcula con base en `sale_items.unit_price`. Si el ticket fue anulado previamente (`sales.is_voided = true`), se rechaza con `SALE_ALREADY_VOIDED`. En sentido inverso, `rpc_anular_venta` rechaza la anulación completa si existen reembolsos parciales (`SALE_HAS_PARTIAL_REFUNDS`). |
| **SDD_004 / SDD_020 (Caja y Multicanal)** | `cash_sessions`, `cerrar_caja`, `cash_session_balances` | **Dependencia de Turno Abierto:** Exigencia mandatoria de sesión activa (`status = 'open'`). Validación atómica de liquidez en el canal de salida sin compensación cruzada. |
| **SDD_022 / SDD_026 (Gastos Multicanal)** | `cash_movements`, `cash_movements_movement_type_check` | **Tipificación Operativa en Gasto:** Al estar restringido `movement_type` en BD a `['ingreso', 'gasto', 'pago_proveedor']`, el egreso se registra como `gasto` utilizando el formato estructurado `[REEMBOLSO] [CANAL:<egreso>] [ORIGEN:<original>] [ITEM:<id>] Motivo` en `description`. |
| **SDD_010_016 (Valoración FIFO)** | `inventory_batches`, `consume_stock_fifo`, `bridge_movement_to_batch` | **Reincorporación de Capa FIFO:** La mercancía devuelta de clientes genera una nueva capa de lote en `inventory_batches` vinculada al movimiento (`source_movement_id`). Requiere distinción explícita en triggers entre devolución a proveedores (salida) y de clientes (reingreso). |
| **SDD_018 (Control Operacional)** | `rpc_get_comprehensive_financial_report` | **Aislamiento Contable en P&L:** En el Estado de Resultados, los reembolsos se restan de Ventas Brutas para calcular Ingresos Netos ($\text{Ingresos Netos} = \text{Ventas Brutas} - \text{Devoluciones}$), debiendo aislarse de los gastos operativos (OPEX). |
| **SDD_005 (Auditoría y Trazabilidad)** | `inventory_movements`, `cash_movements`, `audit_logs` | **Inviolabilidad Append-Only:** Prohibición absoluta de mutar o eliminar asientos de devolución en el Kardex o en caja. |

---

### 0.3 Auditoría de Base de Datos Real y Deuda Técnica Declarada (Regla 7)

La verificación empírica directa ejecutada en Supabase Producción (`ihtjocmhzuliwwvdzfnz`) arrojó las siguientes evidencias de esquema:

- **Tabla `products` (17 columnas físicas):** `id`, `store_id`, `name`, `plu`, `price`, `cost_price`, `current_stock`, `min_stock`, `category`, `measurement_unit`, `is_weighable`, `low_stock_alerted`, `created_at`, `updated_at`, `supplier_id`, `brand`, `is_active`.
- **Tabla `inventory_movements` (12 columnas físicas):** `id`, `product_id`, `movement_type`, `quantity`, `reason`, `created_by`, `created_at`, `supplier_id`, `invoice_reference`, `payment_type`, `reference_invoice_id`, `unit_cost`.
  - Constraint `inventory_movements_movement_type_check`: CHECK admite `'entrada'`, `'salida'`, `'devolucion'`, `'merma'`, `'ajuste'`, `'CORRECCION_SISTEMA'`, `'venta'`.
- **Tabla `inventory_batches` (10 columnas físicas):** `id`, `product_id`, `quantity_initial`, `quantity_remaining`, `cost_unit`, `is_active`, `created_at`, `created_by`, `sale_price`, `source_movement_id`.
- **Tabla `cash_sessions` (12 columnas físicas):** `id`, `store_id`, `opened_by`, `closed_by`, `opening_balance`, `expected_balance`, `actual_balance`, `difference`, `status`, `opened_at`, `closed_at`, `forced_close`.
- **Tabla `cash_movements` (7 columnas físicas):** `id`, `session_id`, `movement_type`, `amount`, `description`, `sale_id`, `created_at`.
  - Constraint `cash_movements_movement_type_check`: CHECK admite exclusivamente `'ingreso'`, `'gasto'`, `'pago_proveedor'`. No existe el tipo `'reembolso'`.
- **Triggers y Procedimientos en `pg_proc`:**
  - `bridge_movement_to_batch`: **✅ Aplicado en BD (`20261120000000_ola5_inventario_salidas_reembolsos_pnl.sql`):** `'devolucion'` crea capa FIFO en `inventory_batches` y suma existencias, mientras que `'merma'` con prefijo `[REEMBOLSO-MERMA]%` no altera el stock.
  - `cerrar_caja`: Suma todos los registros de tipo `'gasto'` para calcular el efectivo esperado en gaveta, sin discriminar el canal monetario de egreso.
  - `rpc_procesar_reembolso_item`: **✅ Aplicado en BD (`20261120000000_ola5_inventario_salidas_reembolsos_pnl.sql`)** y privilegios endurecidos en `20261203145835_revoke_internal_and_anon_rpc_privileges.sql` (`REVOKE ALL FROM PUBLIC, anon`; `GRANT EXECUTE` exclusivo a `authenticated` y `service_role`).

Con base en esta verificación, se formalizan las siguientes 7 deudas técnicas bajo los tres elementos obligatorios de la Regla 7:

| # | Deuda Técnica / Conflicto Real | Qué se Decidió | Por Qué (Trade-off Concreto) | Condición de Revisión Futura |
|---|--------------------------------|----------------|------------------------------|------------------------------|
| **1** | **Constraint en `cash_movements` sin `'reembolso'`**: No existe el tipo ontológico `'reembolso'` en producción. | Insertar el egreso monetario con `movement_type = 'gasto'` y `description` canónico estructurado: `[REEMBOLSO] [CANAL:<egreso>] [ORIGEN:<original>] [ITEM:<sale_item_id>] Motivo`. | Modificar el CHECK constraint compartido de `cash_movements` en caliente en la Ola 2 arriesga inconsistencias en módulos concurrentes; se preserva compatibilidad inmediata con trazabilidad textual. | Adición formal de columnas `category` y `payment_method` en la migración multicanal de la Ola 4. |
| **2** | **Gate DDL sobre `bridge_movement_to_batch`**: El trigger previo redirigía `'devolucion'` a `consume_stock_fifo` (decremento de existencias para proveedores). | Adaptar `bridge_movement_to_batch` para que `'devolucion'` cree un lote FIFO en `inventory_batches` y sume existencias, y `'merma'` con `[REEMBOLSO-MERMA]%` no altere el stock. | Impide la corrupción del inventario por consumo erróneo de existencias en devoluciones de clientes. | ✅ Aplicado en BD (`20261120000000_ola5_inventario_salidas_reembolsos_pnl.sql`). |
| **3** | **Descuadre en `cerrar_caja` monolítico por egresos digitales**: `cerrar_caja` resta todos los `gasto` del efectivo esperado. Si el reembolso se hace por Nequi o Llave BRE, causará un falso sobrante físico en el arqueo de gaveta. | Registrar la convivencia transitoria: el frontend advertirá al cajero que el arqueo de gaveta en `cerrar_caja` debe reconciliarse si hubo reembolsos digitales, mientras el tag estructurado en `description` permite a la futura versión multicanal segregar el egreso. | Permite reembolsos digitales inmediatos sin frenar la operación a la espera del rediseño integral de cierre de caja multicanal. | Activación plena de `rpc_cerrar_caja_multicanal` con `cash_session_balances` en la Ola 4. |
| **4** | **Salvaguarda bidireccional contra doble restitución con `rpc_anular_venta`**: `rpc_anular_venta` en producción no verifica si hubo devoluciones previas en los ítems del ticket. | `rpc_procesar_reembolso_item` valida que `sales.is_voided = false`. En sentido inverso, se estipula que `rpc_anular_venta` debe rechazar la anulación con `SALE_HAS_PARTIAL_REFUNDS` si hay reembolsos parciales previos. | Requiere gestión manual individual ítem por ítem en comprobantes con devoluciones parciales, pero blinda la integridad financiera contra doble devolución de fondos y stock. | Refactorización de ventas y anulación de comprobantes en la Ola 3. |
| **5** | **Trazabilidad de cantidades devueltas sin columna física en `sale_items`**: `sale_items` no posee la columna `refunded_quantity`. | El backend computará dinámicamente la cantidad ya reembolsada agregando registros en `inventory_movements` vinculados al ítem mediante la etiqueta `[ITEM:<sale_item_id>]`. Si la suma devuelta más la nueva cantidad excede `sale_items.quantity`, se aborta con `QUANTITY_EXCEEDED`. | Evita alterar mediante DDL la tabla central transaccional `sale_items` en la Ola 2, asumiendo una sobrecarga de lectura agregada en el RPC. | Incorporación de la columna escalar `quantity_refunded` en la migración de Ventas V3 en la Ola 3. |
| **6** | **Dualidad de entrada manual por PLU sin ticket vs trazabilidad con `sale_item_id`**: El FRD-006-02 contempla devolución digitando PLU libre de catálogo, mientras que POS y el RVC exigen el ticket de compra original congelado. | El contrato normativo del RPC soporta de forma prioritaria `p_sale_item_id` (garantizando el precio real de venta congelado) y contempla que la interfaz POS/Admin filtre tickets recientes por PLU para enlazar la devolución con el ítem original. | Otorga flexibilidad operativa al tendero de barrio sin abrir brechas de fraude por precios mutados en catálogo. | Alineación formal de la política de devoluciones sin ticket en la Ola 3. |
| **7** | **Extensión de claim RBAC `canManageRefunds` en `employees.permissions` (JSONB)**: `employees.permissions` almacena permisos en formato semi-estructurado. | Documentar que la columna semi-estructurada `employees.permissions` admite la inyección de la claim booleana `canManageRefunds` sin alterar el DDL de la tabla física `employees`. | Cero impacto de esquema en BD, extensible por aplicación y validable de forma estricta en backend. | Registro formal de la claim en el catálogo maestro de permisos en la Ola 2. |

---

## 1. Mandato del Negocio (Traducción del FRD)

El documento [FRD-006-02](../FRD/FRD_006_02_GESTOR_REEMBOLSOS.md) establece las directrices funcionales y contables obligatorias para las devoluciones de ítems y reembolsos de dinero al cliente:

### 1.1 Reglas de Negocio (Citas Textuales)

1. **Regla 1: Control de Acceso Basado en Perfil:**
   > *"No se requieren PINs temporales. El acceso a esta herramienta está gobernado estrictamente por el sistema de permisos. Un empleado solo podrá visualizar y ejecutar esta función si el Administrador le ha otorgado explícitamente dicho permiso en su perfil de usuario."*

2. **Regla 2: Entrada Manual por PLU:**
   > *"El registro del producto a devolver se realiza digitando manualmente su código identificador interno (PLU), prescindiendo del uso del escáner de código de barras."*

3. **Regla 3: Cálculo de Monto Estricto e Inmutable:**
   > *"Una vez ingresado el PLU y la cantidad de unidades, el sistema calcula automáticamente el valor monetario a devolver (basado en el precio de venta del sistema). Este monto total desglosado es exacto e inalterable por el usuario. El sistema y el cajero asumen este valor como la única verdad contable para el reembolso."*

4. **Regla 4: Transacción Atómica Bidireccional:**
   > *"Al confirmar el reembolso, el sistema ejecuta una única transacción en la base de datos que dispara dos eventos simultáneos:*  
   > *- Evento Logístico: Incrementa el inventario del PLU en la cantidad especificada.*  
   > *- Evento Financiero: Registra un 'Egreso' (salida de efectivo) en la sesión de caja activa por el monto exacto calculado."*

5. **Regla 5: Dependencia de Turno Activo:**
   > *"Para poder entregar dinero al cliente, el sistema exige que el usuario tenga un Turno de Caja (Sesión) abierto y vigente. El egreso queda amarrado al session_id actual, asegurando que el arqueo de caja al final del día refleje el dinero entregado por la devolución."*

6. **Regla 6: Selección de Canal y Validación de Fondos por Canal:**
   > *- "Todo reembolso DEBE especificar el canal por el cual sale el dinero: EFECTIVO, NEQUI o LLAVE BRE (los tres canales fijos de FRD-004 Caja Estricta Multicanal). La interfaz DEBE preseleccionar EFECTIVO por defecto, permitiendo al usuario modificarlo a cualquiera de los otros canales permitidos."*  
   > *- "Para garantizar total transparencia y trazabilidad contable, el formulario DEBE incluir una lista desplegable para registrar el Canal de Venta Original (Efectivo, Nequi, Llave BRE) por el cual el cliente pagó la compra inicial."*  
   > *- "El canal de egreso seleccionado DEBE ser el origen real del dinero entregado al cliente (mismo principio de FRD-026). El saldo de cada canal se evalúa de forma aislada por turno (FRD-027, Regla 2)."*  
   > *- "El servidor DEBE validar los fondos disponibles exclusivamente en el canal de egreso seleccionado (FRD-027, Regla 3). Si los fondos no alcanzan, el servidor DEBE rechazar la operación completa: no se ingresa stock ni se registra egreso. No se compensa con saldo de otro canal ni se permite sobregiro."*  
   > *- "La pantalla de reembolsos NO DEBE ofrecer ni requerir ingresos manuales ficticios para habilitar un reembolso."*  
   > *- "Cuando el canal de egreso difiere del canal de venta original, el sistema registra ambos canales de forma transparente para auditoría sin realizar transferencias automáticas entre canales: cada canal concilia su realidad contable independientemente."*

7. **Regla 7: Trazabilidad Contable del Reembolso (POL-AUD-02):**
   > *- "El Egreso generado DEBE clasificarse con el tipo o subtipo Reembolso, diferenciado claramente de los gastos operativos estándar, para que los reportes de caja (FRD-027-01) y el análisis financiero (FRD-018, fórmula: Ingresos Netos = Ventas Brutas - Devoluciones) puedan identificarlo, aislarlo y descontarlo correctamente."*  
   > *- "El Egreso de caja y el Ingreso de inventario de una misma operación DEBEN quedar vinculados entre sí con un identificador común de operación, almacenando: session_id, usuario responsable, PLU, cantidad, monto total reembolsado, canal de egreso y canal de venta original."*  
   > *- "Ambos registros son inmutables. Cualquier error en el proceso se corrige mediante contra-movimiento auditable (FRD-004 Control de Caja, Regla 5)."*

---

### 1.2 Casos de Uso del Negocio

#### Caso A: Reembolso por Producto Devuelto
- **Actor:** Administrador o Empleado con permiso explícito de Reembolso (`canManageRefunds`).
- **Precondición:** El cliente devuelve mercancía en buen estado. El actor tiene un turno de caja activo.
- **Flujo Principal:**
  1. El actor navega a la pantalla de "Administración", bajo la sección "Equipo", y abre la herramienta de Reembolsos.
  2. Digita manualmente el código PLU del producto (o selecciona el ítem del comprobante original).
  3. Ingresa la cantidad de productos a devolver.
  4. El sistema calcula y muestra en pantalla el total exacto a reembolsar al cliente.
  5. El actor selecciona en la lista desplegable el Canal de Venta Original (Efectivo, Nequi o Llave BRE) por el que pagó el cliente.
  6. El actor verifica el Canal de Reembolso (Efectivo preseleccionado por defecto) y lo modifica si entregará el dinero por un canal digital.
  7. El actor confirma la operación.
  8. El sistema valida fondos en el canal de egreso, extrae el dinero contablemente de dicho canal en la sesión de caja, registra el canal original para trazabilidad y suma el stock al inventario de forma atómica.
- **Flujo Alternativo (Sin Permiso):** Si un cajero sin autorización intenta acceder a la ruta, el sistema le deniega el acceso visual o funcional.
- **Flujo Alternativo (Sin Turno):** Si el actor tiene permisos pero su caja está cerrada, el sistema aborta la operación advirtiendo que no hay caja de dónde sacar el dinero (`NO_OPEN_CASH_SESSION`).
- **Flujo Alternativo (Fondos Insuficientes en el Canal):** Si el canal de reembolso seleccionado no posee saldo suficiente en el turno activo, el sistema aborta la operación completa y muestra: *"Fondos insuficientes en [canal]. Saldo actual: $X. Selecciona el canal por el que realmente entregarás el dinero."* El formulario conserva el PLU, la cantidad y el canal original para que el actor ajuste el canal de entrega y reintente sin perder los datos ingresados. No se modifica inventario ni caja.
- **Postcondición:** El inventario aumenta, el flujo de caja del turno actual registra un egreso tipificado como Reembolso en el canal de salida, el canal original queda registrado para auditoría y el arqueo de cada canal cuadra con la realidad física y digital.

---

### 1.3 Criterios de Aceptación (Citas Textuales)

- **CA-FRD-006-02-01:** *"La herramienta de devoluciones DEBE estar protegida por la matriz de roles y permisos existente, denegando el renderizado o ejecución a usuarios sin autorización."*
- **CA-FRD-006-02-02:** *"La interfaz DEBE requerir la digitación del PLU y PROHIBIR la edición manual del campo 'Monto a Reembolsar', el cual debe ser un cálculo inyectado por el sistema."*
- **CA-FRD-006-02-03:** *"El backend DEBE abortar (rollback) la operación si la inserción del ingreso de inventario falla, o si la inserción del egreso de caja falla, garantizando consistencia."*
- **CA-FRD-006-02-04:** *"La función backend DEBE exigir un session_id activo para procesar el egreso de dinero."*
- **CA-FRD-006-02-05:** *"La interfaz muestra el canal de egreso con Efectivo preseleccionado por defecto, permitiendo cambiarlo a Nequi o Llave BRE."*
- **CA-FRD-006-02-06:** *"La interfaz incluye una lista desplegable obligatoria para registrar el canal de venta original (Efectivo, Nequi, Llave BRE) y el sistema lo persiste junto a la transacción."*
- **CA-FRD-006-02-07:** *"El backend DEBE rechazar el reembolso completo (sin ingresar stock ni registrar egreso) si el canal de salida no tiene fondos suficientes en el turno, sin compensar con otros canales."*
- **CA-FRD-006-02-08:** *"El egreso generado queda tipificado como Reembolso (diferenciado de gastos operativos) para asegurar el cálculo de Ingresos Netos según FRD-018."*
- **CA-FRD-006-02-09:** *"El egreso de caja y el ingreso de inventario quedan vinculados atómicamente con trazabilidad completa (turno, usuario, PLU, cantidad, monto, canal de salida y canal original)."*

---

## 2. Arquitectura del Flujo y Estado

### 2.1 Flujo Transaccional Atómico Bidireccional (Mermaid)

```mermaid
sequenceDiagram
    autonumber
    actor Operador as Administrador / Empleado Autorizado
    participant UI as RefundsView (Frontend)
    participant RPC as rpc_procesar_reembolso_item (Backend)
    participant SEC as assert_store_access (Seguridad)
    participant CS as cash_sessions (BD)
    participant SI as sale_items (BD)
    participant S as sales (BD)
    participant P as products (BD)
    participant IM as inventory_movements (BD)
    participant TB as bridge_movement_to_batch (Trigger)
    participant IB as inventory_batches (BD)
    participant CM as cash_movements (BD)

    Operador->>UI: Digita PLU / Selecciona ítem, cantidad, canal egreso y canal origen
    UI->>RPC: POST rpc_procesar_reembolso_item(p_sale_item_id, p_quantity, p_refund_channel, p_original_channel, p_reason, p_is_merma)

    rect rgb(240, 245, 255)
        Note over RPC, SEC: FASE 1: Seguridad y Validación de Turno
        RPC->>SEC: assert_store_access(v_store_id)
        RPC->>CS: SELECT id, status FROM cash_sessions WHERE store_id = v_store_id AND status = 'open' FOR UPDATE
        opt Si no hay turno abierto
            RPC-->>UI: ERROR NO_OPEN_CASH_SESSION
        end
    end

    rect rgb(245, 255, 245)
        Note over RPC, SI: FASE 2: Inmutabilidad de Venta y Cantidades
        RPC->>SI: SELECT product_id, unit_price, quantity, sale_id FROM sale_items WHERE id = p_sale_item_id
        RPC->>S: SELECT is_voided FROM sales WHERE id = v_sale_id
        opt Si sales.is_voided = true
            RPC-->>UI: ERROR SALE_ALREADY_VOIDED
        end
        RPC->>IM: SELECT COALESCE(SUM(quantity), 0) FROM inventory_movements WHERE reason ILIKE '%[ITEM:' || p_sale_item_id || ']%'
        opt Si sum_refunded + p_quantity > sale_items.quantity
            RPC-->>UI: ERROR QUANTITY_EXCEEDED
        end
        Note over RPC: Monto Inmutable = sale_items.unit_price * p_quantity
    end

    rect rgb(255, 245, 240)
        Note over RPC, CM: FASE 3: Validación de Liquidez por Canal
        RPC->>CM: Calcula saldo disponible en p_refund_channel para la sesión activa
        opt Si saldo disponible < Monto Inmutable
            RPC-->>UI: ERROR INSUFFICIENT_FUNDS_IN_CHANNEL (saldo actual expuesto)
        end
    end

    rect rgb(240, 255, 240)
        Note over RPC, CM: FASE 4: Ejecución Atómica Bidireccional
        RPC->>IM: INSERT INTO inventory_movements (movement_type = 'devolucion', quantity = p_quantity, reason = '[REEMBOLSO] [ITEM:id] Motivo')
        IM->>TB: Trigger crea lote en inventory_batches y actualiza stock en products
        TB->>IB: INSERT INTO inventory_batches (quantity_initial = p_quantity, cost_unit = original_cost)
        TB->>P: UPDATE products SET current_stock = current_stock + p_quantity
        RPC->>CM: INSERT INTO cash_movements (session_id, movement_type = 'gasto', amount = Monto, description = '[REEMBOLSO] [CANAL:egreso] [ORIGEN:origen] [ITEM:id] Motivo')
    end

    RPC-->>UI: HTTP 200 { success: true, data: { movement_id, cash_movement_id, amount_refunded, new_stock } }
    UI-->>Operador: Notificación de éxito y actualización de existencias
```

---

### 2.2 Diagrama de Estados del Reembolso

```mermaid
stateDiagram-v2
    [*] --> FormularioReembolso: Acceso con permiso canManageRefunds
    FormularioReembolso --> ValidandoTurno: Envío de solicitud
    ValidandoTurno --> RechazoSinTurno: status != 'open' (NO_OPEN_CASH_SESSION)
    ValidandoTurno --> ValidandoTicket: Turno activo confirmado
    ValidandoTicket --> RechazoVentaAnulada: sales.is_voided = true (SALE_ALREADY_VOIDED)
    ValidandoTicket --> RechazoCantidadExcedida: cantidad > disponible (QUANTITY_EXCEEDED)
    ValidandoTicket --> ValidandoLiquidezCanal: Ticket e ítem validados
    ValidandoLiquidezCanal --> RechazoSinFondos: saldo_canal < monto (INSUFFICIENT_FUNDS_IN_CHANNEL)
    ValidandoLiquidezCanal --> AsientoTransaccional: Fondos suficientes verificados
    AsientoTransaccional --> ReembolsoExitoso: Stock sumado y egreso asentado
    ReembolsoExitoso --> [*]
```

---

### 2.3 Regla de Cero Cálculos en Frontend (Flujo Unidireccional)

1. **El Frontend NO Calcula:** El cliente tiene estrictamente prohibido multiplicar precio por unidades, restar devoluciones de totales o inferir saldos de canales. La interfaz solo presenta el valor computado por el backend.
2. **El Frontend Solo Pide:** Envía la intención `{ p_sale_item_id, p_quantity, p_refund_channel, p_original_channel, p_reason }`.
3. **El Servidor es la Autoridad:** El backend recalcula el importe con base en el precio histórico inmutable congelado en `sale_items.unit_price`, verifica fondos disponibles en el canal seleccionado y ejecuta el doble asiento.

---

## 3. Seguridad y Multi-Tenant

### 3.1 Aislamiento Multi-Tenant y Validación de Tienda (Regla 4)

- **Instrucción #1 Mandatoria:** Todo RPC o mutación que procese un reembolso debe ejecutar como primera sentencia de aislamiento:
  `PERFORM assert_store_access(v_sale.store_id);`
  donde `v_sale.store_id` se resuelve de la venta asociada al ítem (`sale_items` -> `sales`). Si el usuario no tiene acceso a dicha tienda, el motor lanza la excepción `STORE_ACCESS_DENIED`. El actor se resuelve mediante `resolve_actor_snapshot(v_sale.store_id)` (y `get_employee_id_from_session()` para el FK `actor_id`).
- **Políticas RLS en Tablas Afectadas:**
  - `products`: Protegida por `products_select_store` y `products_update_store` con filtro `store_id = get_current_store_id()`.
  - `inventory_movements`: Protegida por `movements_select_store` vinculando con `products.store_id = get_current_store_id()`.
  - `cash_sessions`: Protegida por `cash_sessions_policy` con filtro `store_id = get_current_store_id()`.
  - `cash_movements`: Protegida por `cash_movements_select_store` vinculando con `cash_sessions.store_id = get_current_store_id()`.
- **Resolución de Autoría:** La autoría del movimiento de inventario y de caja se resuelve autoritativamente mediante `get_employee_id_from_session()`, asociando el ID del empleado que opera la sesión.

---

### 3.2 Matriz de Control de Acceso Basada en Perfil (RBAC)

De acuerdo con la Regla 1 del FRD-006-02, se erradican los PINs temporales. El acceso se gobierna exclusivamente por la matriz de roles y permisos:

| Rol de Usuario | Permiso en `employees.permissions` | Visualización de Pantalla | Ejecución de Reembolso | Restricciones Operativas |
|----------------|------------------------------------|:-------------------------:|:----------------------:|--------------------------|
| **Administrador** | N/A (Rol jerárquico supremo) | SÍ | SÍ | Acceso total en todas las tiendas de su propiedad. |
| **Empleado con Permiso** | `"canManageRefunds": true` | SÍ | SÍ | Requiere pase diario aprobado y sesión de caja abierta vigente (`status = 'open'`, `< 24h`) en la tienda (sin exigir `opened_by = actor_id`). |
| **Cajero Estándar** | `"canManageRefunds": false` | NO | NO | Acceso denegado en UI y aborto transaccional en backend. |

---

## 4. Casos Límite y Concurrencia (Regla 5 de AGENTS.md)

| ID | Escenario de Caso Límite | Comportamiento del Motor / Backend | Código de Error | Respuesta Visual en UI |
|---|---------------------------|-------------------------------------|-----------------|------------------------|
| **CL-01** | **Fondos Insuficientes en Canal de Salida** | Evalúa el saldo del canal (`p_refund_channel`) en la sesión. Si el monto excede el saldo, ejecuta rollback total sin alterar stock ni caja. | `INSUFFICIENT_FUNDS_IN_CHANNEL` | Mensaje: *"Fondos insuficientes en [Canal]. Saldo disponible: $X. Selecciona otro canal."* Formulario retiene datos para reintento. |
| **CL-02** | **Caja Cerrada o Inexistente** | Verifica `cash_sessions.status = 'open'`. Si no hay sesión o ya fue cerrada, aborta inmediatamente. | `NO_OPEN_CASH_SESSION` | Mensaje: *"Se requiere un turno de caja abierto para entregar dinero al cliente."* |
| **CL-03** | **Turno Expirado (> 24 Horas)** | Si la sesión tiene más de 24 horas abierta sin cerrar, el sistema prohíbe nuevos egresos por expiración. | `SHIFT_EXPIRED_24H` | Mensaje: *"El turno de caja actual ha expirado. Realiza el cierre de turno antes de continuar."* |
| **CL-04** | **Intento de Doble Reembolso (Cantidad Excedida)** | Calcula `SUM(quantity)` devueltas previamente para `p_sale_item_id`. Si nueva cantidad + previas > cantidad vendida en ticket, rechaza. | `QUANTITY_EXCEEDED` | Mensaje: *"La cantidad a devolver (X) supera el remanente disponible en el ticket (Y)."* |
| **CL-05** | **Venta Previamente Anulada** | Verifica `sales.is_voided = true`. Si el comprobante completo fue anulado, prohíbe devoluciones individuales de ítems. | `SALE_ALREADY_VOIDED` | Mensaje: *"Esta venta ya fue anulada en su totalidad. No admite reembolsos por ítem."* |
| **CL-06** | **Anulación Concurrente de Ticket con Reembolsos Parciales** | `rpc_anular_venta` detecta que el ticket tiene reembolsos parciales previos registrados en `inventory_movements` o `cash_movements`. | `SALE_HAS_PARTIAL_REFUNDS` | Mensaje: *"No se puede anular la venta completa porque contiene ítems reembolsados. Gestiona los ítems restantes individualmente."* |
| **CL-07** | **Reembolso Cruzado Multicanal (Diferente Canal de Origen y Egreso)** | El backend valida liquidez en canal de egreso, asienta el egreso en dicho canal y persiste ambos canales en `description` sin compensaciones ficticias. | N/A (Operación Válida) | La UI muestra confirmación del canal real de desembolso y el canal original para efectos de auditoría. |
| **CL-08** | **Concurrencia y Condición de Carrera en Desembolso** | La función aplica bloqueo pesimista `SELECT ... FOR UPDATE` sobre la sesión de caja y sobre el producto, serializando peticiones simultáneas. | N/A (Garantía de Consistencia) | Spinner de carga bloqueante en UI; previene doble click y sobregiro concurrente. |

---

## 5. Contratos de Interfaz

### 5.1 Operación: `rpc_procesar_reembolso_item` (Acción - WRITE)

Procesa de forma atómica y bidireccional la devolución física (o merma) de un ítem vendido y el egreso monetario de la caja activa.

- **Firma SQL:** `public.rpc_procesar_reembolso_item(p_sale_item_id uuid, p_quantity numeric, p_refund_channel text, p_original_channel text, p_reason text, p_is_merma boolean DEFAULT false) RETURNS jsonb`
- **Seguridad y Privilegios de Ejecución:** `SECURITY DEFINER` con `SET search_path = public, pg_temp`. Ejecución (`GRANT EXECUTE`) exclusiva para `authenticated` y `service_role`, con `REVOKE ALL FROM PUBLIC, anon` (`20261203145835_revoke_internal_and_anon_rpc_privileges.sql`, `SQLSTATE 42501`).

#### Payload de Entrada (JSON Schema Formal)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "ProcesarReembolsoItemRequest",
  "type": "object",
  "required": [
    "p_sale_item_id",
    "p_quantity",
    "p_refund_channel",
    "p_original_channel",
    "p_reason"
  ],
  "properties": {
    "p_sale_item_id": {
      "type": "string",
      "format": "uuid",
      "description": "Identificador único inmutable del ítem específico vendido en el ticket."
    },
    "p_quantity": {
      "type": "number",
      "minimum": 0.01,
      "description": "Cantidad física a devolver. Para artículos pesables admite hasta 2 decimales; para unidades enteras números enteros."
    },
    "p_refund_channel": {
      "type": "string",
      "enum": ["efectivo", "nequi", "llave_bre"],
      "description": "Canal monetario real por el cual se desembolsa el dinero al cliente."
    },
    "p_original_channel": {
      "type": "string",
      "enum": ["efectivo", "nequi", "llave_bre", "fiado", "transferencia"],
      "description": "Canal monetario original por el cual el cliente pagó la compra inicial."
    },
    "p_reason": {
      "type": "string",
      "minLength": 5,
      "maxLength": 255,
      "description": "Motivo justificado de la devolución para trazabilidad forense (LENGTH(TRIM(p_reason)) >= 5)."
    },
    "p_is_merma": {
      "type": "boolean",
      "default": false,
      "description": "Indica si el producto devuelto está dañado y debe asentarse como merma sin reingresar a inventario (DEFAULT false)."
    }
  },
  "additionalProperties": false
}
```

#### Payload de Respuesta Exitosa (`ActionResponse`)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "ProcesarReembolsoItemResponse",
  "type": "object",
  "required": ["success", "data"],
  "properties": {
    "success": {
      "type": "boolean",
      "enum": [true]
    },
    "data": {
      "type": "object",
      "required": [
        "cash_movement_id",
        "inventory_movement_id",
        "sale_id",
        "sale_item_id",
        "ticket_number",
        "amount_refunded",
        "quantity_refunded",
        "refund_channel",
        "original_channel",
        "is_merma",
        "new_stock",
        "actor_name",
        "actor_role"
      ],
      "properties": {
        "cash_movement_id": {
          "type": "string",
          "format": "uuid",
          "description": "Identificador del egreso monetario generado en cash_movements."
        },
        "inventory_movement_id": {
          "type": "string",
          "format": "uuid",
          "description": "Identificador del registro generado en inventory_movements ('devolucion' o 'merma')."
        },
        "sale_id": {
          "type": "string",
          "format": "uuid",
          "description": "Identificador de la venta original."
        },
        "sale_item_id": {
          "type": "string",
          "format": "uuid",
          "description": "Identificador del ítem reembolsado."
        },
        "ticket_number": {
          "type": ["string", "integer", "null"],
          "description": "Número de ticket de la venta original."
        },
        "amount_refunded": {
          "type": "number",
          "minimum": 0,
          "description": "Monto total monetario devuelto al cliente calculado en servidor."
        },
        "quantity_refunded": {
          "type": "number",
          "minimum": 0.01,
          "description": "Cantidad física reembolsada en esta operación."
        },
        "refund_channel": {
          "type": "string",
          "enum": ["efectivo", "nequi", "llave_bre"],
          "description": "Canal de salida real del dinero."
        },
        "original_channel": {
          "type": "string",
          "enum": ["efectivo", "nequi", "llave_bre", "fiado", "transferencia"],
          "description": "Canal original de compra registrado para auditoría."
        },
        "is_merma": {
          "type": "boolean",
          "description": "Indica si la devolución se asentó como merma (true) o reingreso vendible (false)."
        },
        "new_stock": {
          "type": "number",
          "description": "Existencias actualizadas del producto en el catálogo tras la operación."
        },
        "actor_name": {
          "type": "string",
          "description": "Nombre del actor resuelto por resolve_actor_snapshot."
        },
        "actor_role": {
          "type": "string",
          "description": "Rol del actor resuelto por resolve_actor_snapshot."
        }
      },
      "additionalProperties": false
    }
  },
  "additionalProperties": false
}
```

#### Invariantes Contables y Transaccionales
- **Bifurcación `p_is_merma`:**
  - `p_is_merma = false`: Inserta `inventory_movements` con `movement_type = 'devolucion'`, el trigger `bridge_movement_to_batch` crea una nueva capa FIFO en `inventory_batches`, `products.current_stock` incrementa en `+p_quantity` y se generan `0` notificaciones.
  - `p_is_merma = true`: Inserta `inventory_movements` con `movement_type = 'merma'` y prefijo `[REEMBOLSO-MERMA]`, crea `0` lotes nuevos en `inventory_batches`, `products.current_stock` permanece intacto y se crea `+1` notificación admin `REFUND_MERMA` en `notifications`.
- **Tablas intactas (variación `0`):** `sales.total`, `sales.is_voided`, `cash_sessions.opening_balance`, `clients.balance` y `client_ledger`.
- **Rollback atómico limpio:** `EXCEPTION WHEN OTHERS THEN RAISE` garantiza `0` filas nuevas en `cash_movements`, `inventory_movements`, `inventory_batches` y `notifications`, y `0` cambios en `sale_items` y `products` ante cualquier rechazo.

#### Catálogo Exhaustivo de Códigos de Error

| Código de Error | Causa Raíz en Motor | Mensaje Técnico Propagado | Acción Correctiva Sugerida en UI |
|-----------------|---------------------|---------------------------|----------------------------------|
| `INVALID_ITEM` | `p_sale_item_id` es `NULL` (`SQLSTATE 22023`) | El ítem de venta es obligatorio | Validar selección del ítem antes de enviar. |
| `INVALID_QUANTITY` | `p_quantity` es `NULL` o `<= 0` (`SQLSTATE 22023`) | La cantidad a reembolsar debe ser mayor a cero | Solicitar cantidad positiva mayor a cero. |
| `INVALID_REFUND_CHANNEL` | `p_refund_channel` nulo o distinto de `'efectivo'`, `'nequi'`, `'llave_bre'` (`SQLSTATE 22023`) | Canal de reembolso no válido | Seleccionar un canal de egreso válido. |
| `INVALID_ORIGINAL_CHANNEL` | `p_original_channel` nulo o fuera de `('efectivo', 'nequi', 'llave_bre', 'fiado', 'transferencia')` (`SQLSTATE 22023`) | Canal original no válido | Seleccionar un canal original válido. |
| `EMPTY_REASON` | `p_reason` nulo o con menos de 5 caracteres tras `TRIM` (`SQLSTATE 22023`) | El motivo del reembolso debe tener al menos 5 caracteres | Exigir motivo descriptivo de mínimo 5 caracteres. |
| `SALE_ITEM_NOT_FOUND` | `sale_items.id` no existe (`SQLSTATE P0002`) | El ítem de venta especificado no fue encontrado | Verificar el comprobante original ingresado. |
| `STORE_ACCESS_DENIED` | Falla en `assert_store_access` (`SQLSTATE 42501`) | Permiso denegado para operar en esta tienda | Redirigir al login o selector de tienda autorizada. |
| `PERMISSION_DENIED` | Usuario sin `canManageRefunds` ni rol admin (`SQLSTATE 42501`) | El empleado no cuenta con permisos para devoluciones | Bloquear el botón y notificar requerimiento de autorización de administrador. |
| `SALE_ALREADY_VOIDED` | `sales.is_voided = true` (`SQLSTATE P0001`) | La venta original se encuentra totalmente anulada | Informar al operador que no se admiten reembolsos en comprobantes anulados. |
| `CONSUMO_PERSONAL_NO_REFUND` | `sales.payment_method = 'consumo_personal'` (`SQLSTATE P0001`) | No se permiten reembolsos sobre ventas de consumo personal | Bloquear reembolso para tickets de consumo personal. |
| `QUANTITY_EXCEEDED` | `p_quantity > (quantity - COALESCE(refunded_quantity, 0))` (`SQLSTATE P0001`) | La cantidad solicitada excede el remanente reembolsable del ítem | Ajustar la cantidad a un valor menor o igual al remanente. |
| `INVALID_REFUND_AMOUNT` | Monto calculado en servidor inválido (`<= 0`) (`SQLSTATE P0001`) | El monto calculado del reembolso no es válido | Verificar el precio/cantidad del ítem original. |
| `NO_OPEN_CASH_SESSION` | `cash_sessions` no tiene fila `open` en la tienda (`SQLSTATE P0001`) | No existe un turno de caja abierto en la tienda | Mostrar modal para realizar apertura de caja. |
| `SHIFT_EXPIRED_24H` | Turno abierto con antigüedad > 24h (`SQLSTATE P0001`) | La sesión de caja activa ha superado las 24 horas | Forzar flujo de arqueo y cierre de caja. |
| `INSUFFICIENT_FUNDS_IN_CHANNEL` | Saldo en canal < Monto calculado (`SQLSTATE P0001`) | Fondos insuficientes en el canal seleccionado | Mostrar saldo actual del canal y permitir seleccionar otro canal de egreso. |

---

## 6. Matriz de Trazabilidad e Impacto

| Requisito FRD / Política | Sección SDD | Elemento en Esquema BD | Impacto en Flujo de Datos y Garantía de Consistencia |
|--------------------------|-------------|------------------------|------------------------------------------------------|
| **FRD-006-02 Regla 1 (RBAC)** | §3.2 | `employees.permissions` (JSONB) | La clave `canManageRefunds` valida la autorización en cliente y servidor sin usar PINs. |
| **FRD-006-02 Regla 3 (Inmutabilidad)** | §2.3, §5.1 | `sale_items.unit_price` | El monto devuelto es inalterable y proviene del registro histórico congelado en BD. |
| **FRD-006-02 Regla 4 (Atomicidad)** | §2.1, §5.1 | `inventory_movements` + `cash_movements` | Asiento coordinado en una sola transacción: reingreso de stock y egreso monetario inseparables. |
| **FRD-006-02 Regla 5 (Turno Activo)** | §0.1, §4 | `cash_sessions.status` | Exige turno `open`, garantizando que el arqueo de cierre refleje el dinero extraído. |
| **FRD-006-02 Regla 6 (Multicanal)** | §0.1, §5.1 | `cash_movements.description` | Segrega saldos por canal, evita sobregiros y persiste canal de egreso y canal original. |
| **FRD-006-02 Regla 7 (POL-AUD-02)** | §0.1, §5.1 | `inventory_movements.reason` / `cash_movements.description` | Etiqueta canónica `[REEMBOLSO] [ITEM:<id>]` que vincula ambos asientos forenses. |
| **POL-FIN-01 / POL-FIN-02** | §0.1, §4 | Validación de saldos en canal | Previene saldos negativos y bloquea compensaciones ficticias entre gaveta física y digital. |
| **POL-AUTH-01** | §3.1 | `assert_store_access()` | Blindaje multi-tenant hermético en la primera línea de ejecución del RPC. |
| **Regla 7 AGENTS.md (Deuda D-2)** | §0.3 | Trigger `bridge_movement_to_batch` | Gate DDL obligatorio: precondición de adaptar el trigger para sumar existencias a clientes. |
| **Regla 7 AGENTS.md (Deuda D-4)** | §0.3, §4 | `rpc_anular_venta` | Salvaguarda bidireccional: rechaza anulación completa si existen reembolsos parciales. |

---

## 7. Verificación de Esquema Real

Introspección directa de columnas, tipos, constraints y privilegios verificada en Supabase Producción (`ihtjocmhzuliwwvdzfnz`):

### 7.1 Catálogo Físico de Columnas Involucradas

| Tabla | Columna | Tipo de Dato | Nullable | Rol en Reembolsos |
|-------|---------|--------------|:--------:|-------------------|
| `products` | `id` | `uuid` | NO | Clave primaria del artículo. |
| `products` | `store_id` | `uuid` | NO | Clave foránea multi-tenant. |
| `products` | `current_stock` | `numeric` | YES | Existencias reactivas actualizadas por el trigger de lotes. |
| `products` | `plu` | `text` | YES | Código identificador digitado por el comerciante. |
| `products` | `price` | `numeric` | NO | Precio de lista vigente (usado en devoluciones sin ticket según Caso A). |
| `products` | `is_active` | `boolean` | NO | Estado del producto en catálogo. |
| `sale_items` | `id` | `uuid` | NO | Identificador único del ítem vendido. |
| `sale_items` | `sale_id` | `uuid` | NO | Clave foránea del ticket original. |
| `sale_items` | `product_id` | `uuid` | NO | Clave foránea del producto vendido. |
| `sale_items` | `quantity` | `numeric` | NO | Cantidad original vendida en el ticket. |
| `sale_items` | `unit_price` | `numeric` | NO | Precio unitario inmutable congelado al momento de la venta. |
| `sales` | `id` | `uuid` | NO | Clave primaria del ticket. |
| `sales` | `is_voided` | `boolean` | NO | Bandera de anulación integral del ticket. |
| `inventory_movements` | `id` | `uuid` | NO | Clave primaria del movimiento de Kardex. |
| `inventory_movements` | `product_id` | `uuid` | NO | Clave foránea del producto devuelto. |
| `inventory_movements` | `movement_type` | `text` | NO | Fijo `'devolucion'` para reingreso a inventario. |
| `inventory_movements` | `quantity` | `numeric` | NO | Cantidad devuelta (positiva). |
| `inventory_movements` | `reason` | `text` | YES | Almacena tag `[REEMBOLSO] [ITEM:<id>]` y motivo. |
| `inventory_movements` | `created_by` | `uuid` | YES | Empleado responsable resuelto por sesión. |
| `inventory_batches` | `id` | `uuid` | NO | Clave primaria del lote de reingreso FIFO. |
| `inventory_batches` | `quantity_initial` | `numeric` | NO | Cantidad devuelta creada como nueva capa. |
| `inventory_batches` | `quantity_remaining` | `numeric` | NO | Saldo disponible de la capa devuelta. |
| `inventory_batches` | `cost_unit` | `numeric` | NO | Costo unitario original restaurado. |
| `inventory_batches` | `source_movement_id` | `uuid` | YES | Vínculo con el registro en `inventory_movements`. |
| `cash_sessions` | `id` | `uuid` | NO | Clave primaria de la sesión de caja activa. |
| `cash_sessions` | `store_id` | `uuid` | NO | Tienda propietaria de la sesión. |
| `cash_sessions` | `status` | `text` | NO | Estado del turno (debe ser `'open'`). |
| `cash_movements` | `id` | `uuid` | NO | Clave primaria del egreso monetario. |
| `cash_movements` | `session_id` | `uuid` | NO | Vínculo con el turno activo. |
| `cash_movements` | `movement_type` | `text` | NO | Fijo `'gasto'` por constraint de BD. |
| `cash_movements` | `amount` | `numeric` | NO | Monto exacto devuelto al cliente. |
| `cash_movements` | `description` | `text` | YES | Tag canónico estructurado con canales e ítem. |

---

### 7.2 Constraints y Privilegios Base Verificados (Regla 8)

- **Constraints de Integridad Física:**
  - `inventory_movements_movement_type_check`: CHECK `(movement_type = ANY (ARRAY['entrada', 'salida', 'devolucion', 'merma', 'ajuste', 'CORRECCION_SISTEMA', 'venta']))`.
  - `cash_movements_movement_type_check`: CHECK `(movement_type = ANY (ARRAY['ingreso', 'gasto', 'pago_proveedor']))`.
  - `cash_sessions_status_check`: CHECK `(status = ANY (ARRAY['open', 'closed']))`.
- **Privilegios Base (`GRANT ALL` según Regla 8):**
  - Verificado en `information_schema.role_table_grants` que las tablas `products`, `sale_items`, `sales`, `inventory_movements`, `inventory_batches`, `cash_sessions` y `cash_movements` tienen otorgados los privilegios `SELECT, INSERT, UPDATE, DELETE` a los roles `anon`, `authenticated` y `service_role`.
