# SDD-019: Cuentas por Pagar y Política de Pago a Proveedores

> **Asociado a:** [FRD-019](../FRD/FRD_019_CUENTAS_POR_PAGAR.md)  
> **Fase del Plan:** Ola 4: Reportes, Auditoría y Cuentas por Pagar (Ítem 4)  
> **Estado:** 🟢 Implementado y consolidado en Ola 2 (`WO-OLA2-C5-001` / `UX-ADR-005`)  
> **Contrato Marco:** [SDD-003-01](./SDD_003_01_MATRIZ_PERMISOS_EMPLEADOS.md)  
> **Última Actualización:** 2026-11-25  

---

## 0. Alcance y Restricciones Aplicables (PEA-N)

### 0.1 Políticas Globales Activadas (ARQ-002 v1.4)

| Política ID | Dominio | Mandato Arquitectónico e Impacto Concreto en este SDD |
| :--- | :--- | :--- |
| **POL-AUTH-01** | Multi-tenant | Aislamiento multi-tenant obligatorio. Invocación mandatoria de `assert_store_access(p_store_id)` + `assert_store_admin(p_store_id)` en todos los RPCs del módulo (`rpc_crear_factura_proveedor`, `rpc_pay_supplier_invoice`, `rpc_obtener_cuentas_por_pagar`). |
| **POL-FIN-01 / POL-FIN-02** | Financiero | Solidez de Caja Dedicada POS y Segregación de Canales. Todo pago interno a proveedor exige fondos suficientes en el canal seleccionado (`EFECTIVO`, `NEQUI`, `LLAVE BRE` / código `'llave_bre'`; se elimina `'daviplata'`). Prohibido el sobregiro (`INSUFFICIENT_CHANNEL_BALANCE`) o préstamo entre canales. Todo desembolso fuera de la Caja Dedicada POS se registra como **"pago externo / fuera de caja"** (`$0` movimiento de caja, no requiere turno abierto). |
| **POL-LOG-01 / POL-LOG-03** | Logística | Independencia Logística-Contable Total. La entrada física de mercancía incrementa existencias sin crear deudas automáticamente. Las **devoluciones físicas a proveedor (`SDD-006-01-02`)** solo descuentan inventario (`$0` en caja) y **tienen prohibido reducir o ajustar automáticamente saldos en Cuentas por Pagar (`supplier_invoices`)**. La referencia `inventory_movements.reference_invoice_id` es opcional y puramente documental. |
| **POL-AUD-01 / POL-AUD-02** | Auditoría | Inviolabilidad Contable e Inmutabilidad de Pagos con Fotografía de Firma (`actor_name`, `actor_role`). Prohibido `DELETE` o `UPDATE` directo sobre facturas liquidadas, pagos externos o egresos en caja; correcciones solo vía contra-movimiento auditable (`CA-FRD-005-03`). |
| **POL-SEG-03 / Regla 4** | Seguridad | **Exclusividad 100% del Administrador:** Toda gestión de proveedores y Cuentas por Pagar (consultar, crear facturas, registrar **"pago externo / fuera de caja"** y ejecutar pagos internos desde Caja POS) es facultad exclusiva de `admin_profiles` (`role IN ('owner', 'manager')`) validada con `assert_store_admin(store_id)`. Se retiran permisos delegables (`gestion_cuentas_por_pagar`, `pago_fondos_sistema`); la eventual delegación de pago contra entrega en mostrador queda como **alcance diferido (`FRD-003-01` D-3 / Regla 7)**. |
| **SPEC-010 / SPEC-011** | Estándar Financiero | Moneda legal entera COP sin decimales. Cero operaciones matemáticas o totalizaciones financieras en el cliente frontend. Backend Authority absoluto en cómputo de saldos pendientes, estados dinámicos y validación de liquidez. |

---

### 0.2 Contratos Vecinos que Limitan el Diseño

| SDD Vecino | Interfaces / Restricciones Involucradas | Impacto Técnico en Cuentas por Pagar |
| :--- | :--- | :--- |
| **SDD_004 / SDD_020 (Caja Multicanal)** | `cash_sessions`, `cash_movements`, `status = 'open'`, turno `< 24h`. | Todo pago interno exige sesión de caja abierta y vigente. Registra un egreso en `cash_movements` con `movement_type = 'pago_proveedor'`, deduciendo el saldo esperado del turno: `expected_balance = opening_balance + SUM(ingresos) - SUM(gastos + pagos_proveedor)`. |
| **SDD_022 / SDD_026 (Gastos y Políticas)** | Segregación de canales (`[Efectivo]`, `[Nequi]`, `[Daviplata]`) y catálogo OPEX. | Subsanación del desfase histórico de SDD-019. Los pagos internos a proveedores liquidan pasivos con dinero del negocio y se asientan como egresos en caja. Se diferencian contablemente de los gastos OPEX (`movement_type = 'gasto'`) para no duplicar costos en el Estado de Resultados. |
| **SDD_027_01 (Reportes de Caja)** | Reporte forense atómico `rpc_get_comprehensive_shift_report`. | El reporte de cierre desglosa de forma independiente `total_supplier_payments`, preservando la ceguera operativa para cajeros y la auditoría forense para propietarios. |
| **SDD_006_01_01 / SDD_006 (Inventario)** | `inventory_movements.reference_invoice_id` hacia `supplier_invoices.id`. | Desacoplamiento estricto: las recepciones de mercancía a crédito no crean deudas automáticas. La asociación es opcional, manual y meramente documental. Desactivación formal de la Fase 2 del trigger `bridge_movement_to_batch`. |
| **SDD_005 (Auditoría y Trazabilidad)** | Inviolabilidad append-only y trazabilidad forense en `audit_logs`. | Los abonos externos y pagos internos son irreversibles por mutación directa. Toda corrección exige un contra-movimiento compensatorio que vincule la referencia original. |
| **SDD_018 (Control Operacional)** | Balance General (Pasivo Corriente) y P&L devengado. | Las cuentas por pagar constituyen pasivos comerciales. Un abono externo reduce el pasivo contra fondos externos; un pago interno reduce el pasivo contra la tesorería de caja, sin impactar el P&L operacional para no duplicar con el Costo de Mercancía Vendida (COGS FIFO). |

---

### 0.3 Auditoría de Base de Datos contra Realidad (Reglas 2, 4 y 8)

1. **Esquema Físico Real de `supplier_invoices` (Regla 2 Anti-Alucinación):**
   - Verificado mediante consulta directa a `information_schema.columns` en Supabase Producción (`ihtjocmhzuliwwvdzfnz`).
   - La tabla física `supplier_invoices` contiene exactamente **8 columnas**:
     * `id` (uuid, Primary Key, default `gen_random_uuid()`)
     * `store_id` (uuid, Not Null, Foreign Key a `stores.id` ON DELETE CASCADE)
     * `supplier_id` (uuid, Not Null, Foreign Key a `suppliers.id` ON DELETE RESTRICT)
     * `total_amount` (numeric, Not Null, Check `total_amount >= 0`)
     * `amount_paid` (numeric, Not Null, default `0`, Check `amount_paid >= 0`, Check `amount_paid <= total_amount`)
     * `due_date` (date, Not Null, sin valor por defecto en base de datos física)
     * `created_at` (timestamptz, Not Null, default `now()`)
     * `invoice_number` (character varying, Nullable)
   - **Hallazgos Anti-Alucinación Clave:**
     * **Cero columna `status` física:** En la base de datos real no existe la columna `status`. El estado de la factura (`PENDIENTE`, `VENCIDA`, `PAGADA`) se calcula dinámicamente en tiempo de ejecución conforme a la Regla 15 y CA-62 de FRD-019.
     * **Persistencia Relacional de Proveedores:** No existe la columna de texto libre `supplier_name` en `supplier_invoices`. La base de datos almacena obligatoriamente `supplier_id UUID FK suppliers.id`.
     * **Discrepancia de Nulabilidad en `due_date`:** En la base física de producción, `due_date` tiene restricción `is_nullable = 'NO'`. En contraste, el FRD-019 (Regla 16 y CA-03) estipula que la fecha de vencimiento es opcional. Se formaliza esta divergencia bajo la Regla 7 como la Deuda Técnica D-1.

2. **Esquema Físico Real de `suppliers` (9 columnas):**
   - `id` (uuid PK), `store_id` (uuid Not Null), `name` (text Not Null), `delivery_day` (integer nullable), `frequency_days` (integer Not Null default 7), `lead_time_days` (integer Not Null default 1), `is_default` (boolean Not Null default false), `created_at` (timestamptz), `updated_at` (timestamptz).

3. **Esquema Físico Real de `cash_movements` (7 columnas):**
   - `id`, `session_id`, `movement_type`, `amount`, `description`, `sale_id`, `created_at`.
   - Constraint verificado: `cash_movements_movement_type_check (CHECK (movement_type IN ('ingreso', 'gasto', 'pago_proveedor')))`.
   - Se confirma que `pago_proveedor` es un valor nativo, formal y permitido en el motor de base de datos.

4. **Esquema Físico Real de `inventory_movements` (12 columnas):**
   - Contiene `reference_invoice_id UUID FK supplier_invoices(id) ON DELETE RESTRICT` y `supplier_id UUID FK suppliers(id) ON DELETE SET NULL`.
   - La relación es inversa: `supplier_invoices` no contiene columnas de inventario, blindando la independencia logística-contable (`POL-LOG-02`).

5. **Remediación y Cumplimiento de Privilegios Base (Regla 8):**
   - Durante la auditoría de seguridad se constató que `service_role` carecía de permisos directos sobre `suppliers` y que `anon` carecía de permisos `SELECT` sobre `supplier_invoices`.
   - Se ejecutó formalmente en producción la remediación DDL:
     `GRANT ALL ON TABLE public.suppliers TO service_role;` y `GRANT SELECT ON TABLE public.supplier_invoices TO anon;`.
   - Se confirmó mediante `has_table_privilege`: `anon_invoices = true`, `auth_invoices = true`, `serv_invoices = true`, `anon_suppliers = true`, `auth_suppliers = true`, `serv_suppliers = true`, erradicando errores 42501 (Permission Denied).

6. **Reutilización de Funciones Centralizadas de Seguridad (Regla 4):**
   - Todos los RPCs del módulo ejecutan como primera instrucción incondicional `PERFORM public.assert_store_access(p_store_id);`.
   - Las políticas RLS de `supplier_invoices` y `suppliers` reutilizan de forma centralizada `get_current_store_id()`.

---

## 1. Glosario Local

- **Factura por Pagar (`supplier_invoices`):** Registro de una obligación financiera con un proveedor comercial que nace por acción humana explícita del tendero.
- **Abono Externo:** Reducción de deuda financiada con fondos externos al control del turno de caja del sistema (ej. transferencias de cuentas personales del dueño no registradas en caja o efectivo privado). No genera movimientos de caja, no afecta canales monetarios y no requiere turno abierto.
- **Pago Interno:** Reducción de deuda financiada con fondos declarados dentro del sistema comercial. Exige turno de caja abierto y vigente (`< 24h`), genera un egreso en `cash_movements` con `movement_type = 'pago_proveedor'`, valida disponibilidad de saldo por canal y afecta el arqueo de caja.
- **Canal Monetario Estricto:** Medio transaccional autorizado para la extracción de fondos en pagos internos: `EFECTIVO`, `NEQUI` y `LLAVE BRE` (Daviplata).
- **Sobregiro Contable:** Estado prohibido en el cual un desembolso monetario supera la liquidez disponible en el canal seleccionado, arriesgando faltantes de dinero físico o descuadres en extractos digitales.
- **Estado Dinámico:** Condición de exigibilidad de la factura calculada en tiempo de consulta:
  * `PAGADA`: El monto acumulado abonado o pagado cubre la totalidad del monto registrado (`amount_paid >= total_amount`).
  * `VENCIDA`: Posee fecha de vencimiento registrada que ya pasó (`due_date < CURRENT_DATE`) y su saldo pendiente es mayor a cero.
  * `PENDIENTE`: Saldo pendiente mayor a cero y su fecha de vencimiento no ha caducado o no fue registrada.
- **Normalización de Proveedor:** Transformación automática aplicada al nombre del proveedor al persistir (eliminación de espacios iniciales y finales, y conversión a formato título con mayúscula inicial por palabra).
- **Independencia Logística-Contable (`POL-LOG-02`):** Principio rector que prohíbe la creación o modificación automática de deudas financieras como consecuencia de recepciones de inventario, devoluciones o mermas.

---

## 2. Diagramas de Secuencia

### 2.1 Flujo de Registro Manual de Factura por Pagar

```mermaid
sequenceDiagram
    participant UI as 📱 UI Cuentas por Pagar
    participant Store as 📦 Pinia Store
    participant Engine as 🔒 Supabase Engine
    participant Sec as 🛡️ assert_store_access
    participant DB as 🗄️ Base de Datos (suppliers / supplier_invoices)

    UI->>Store: Registrar Factura (store_id, proveedor, total_amount, due_date, invoice_num, ref_inventario)
    Store->>Engine: rpc_crear_factura_proveedor(p_params)
    Note over Engine: Instrucción #1 Mandatoria
    Engine->>Sec: assert_store_access(p_store_id)
    Sec-->>Engine: Tenant verificado
    
    Note over Engine: Validación RBAC en Servidor (RN-18 / RN-19)
    Engine->>Engine: Validar Admin o permiso 'gestion_cuentas_por_pagar'
    
    Note over Engine: Normalización de Proveedor (RN-22)
    Engine->>Engine: Aplicar trim + Formato Título al nombre
    Engine->>DB: SELECT id FROM suppliers WHERE store_id = p_store_id AND name ILIKE proveedor
    alt Proveedor no existe
        Engine->>DB: INSERT INTO suppliers (store_id, name) VALUES (...)
    end
    
    Note over Engine: Validación de Fecha de Vencimiento (Deuda D-1)
    alt due_date no suministrado
        Engine->>Engine: Fallback: CURRENT_DATE + 30 días
    end

    Note over Engine: Independencia Logística (POL-LOG-02)
    Engine->>DB: INSERT INTO supplier_invoices (store_id, supplier_id, total_amount, due_date, invoice_number)
    Note right of DB: $0 Movimiento en Caja / $0 Impacto en Inventario
    DB-->>Engine: Factura persistida (ID generado)
    
    Engine-->>Store: ActionResponse { success: true, data: { invoice_id, status: 'PENDIENTE' } }
    Store-->>UI: Factura registrada exitosamente en libreta digital
```

---

### 2.2 Flujo de Ejecución de Pago Interno (Caja Multicanal)

```mermaid
sequenceDiagram
    participant UI as 📱 UI Cuentas por Pagar
    participant Store as 📦 Pinia Store
    participant Engine as 🔒 Supabase Engine
    participant Sec as 🛡️ assert_store_access
    participant Caja as 💵 Caja & Sesiones
    participant DB as 🗄️ supplier_invoices & cash_movements

    UI->>Store: Ejecutar Pago Interno (invoice_id, amount, payment_method, description)
    Store->>Engine: rpc_pay_supplier_invoice(p_invoice_id, p_amount, p_payment_method, p_description)
    
    Engine->>DB: SELECT * FROM supplier_invoices WHERE id = p_invoice_id FOR UPDATE
    Engine->>Sec: assert_store_access(v_invoice.store_id)
    
    Note over Engine: Validación RBAC en Servidor (RN-18 / RN-19)
    Engine->>Engine: Validar Admin o permiso 'pago_fondos_sistema'
    
    Note over Engine: Validación de Límites (RN-17)
    Engine->>Engine: Validar amount > 0 Y amount <= (total_amount - amount_paid)
    
    Note over Engine: Validación de Turno Abierto < 24h (RN-10)
    Engine->>Caja: SELECT id FROM cash_sessions WHERE store_id = store AND status = 'open' AND opened_at >= NOW() - 24h
    alt No hay turno abierto o está expirado
        Engine-->>Store: Error 422 (NO_OPEN_CASH_SESSION / SHIFT_EXPIRED)
        Store-->>UI: Rechazo: Pago interno requiere turno de caja activo
    end
    
    Note over Engine: Prevención de Sobregiro por Canal (RN-8 / RN-9)
    Engine->>Caja: Validar saldo disponible en canal seleccionado (EFECTIVO, NEQUI, LLAVE BRE)
    alt Saldo insuficiente en el canal
        Engine-->>Store: Error (INSUFFICIENT_CHANNEL_BALANCE, P0001)
        Store-->>UI: Rechazo: Fondos insuficientes en el canal seleccionado
    end
    
    Note over Engine: Asiento Inmutable en Caja (RN-11 / RN-12)
    Engine->>DB: INSERT INTO cash_movements (session_id, movement_type='pago_proveedor', amount, description)
    Engine->>DB: UPDATE supplier_invoices SET amount_paid = amount_paid + amount
    Note right of DB: Saldo de factura actualizado / Egreso sellado en caja
    
    Engine-->>Store: ActionResponse { success: true, data: { invoice_id, amount_paid, remaining_balance } }
    Store-->>UI: Pago asentado con deducción en caja y amortización de pasivo
```

---

### 2.3 Flujo de Registro de Abono Externo (Sin Caja)

```mermaid
sequenceDiagram
    participant UI as 📱 UI Cuentas por Pagar
    participant Store as 📦 Pinia Store
    participant Engine as 🔒 Supabase Engine
    participant Sec as 🛡️ assert_store_access
    participant DB as 🗄️ supplier_invoices

    UI->>Store: Registrar Abono Externo (invoice_id, amount, note)
    Store->>Engine: rpc_pay_supplier_invoice(invoice_id, amount, payment_method='externo', description=note)
    
    Engine->>DB: SELECT * FROM supplier_invoices WHERE id = p_invoice_id FOR UPDATE
    Engine->>Sec: assert_store_access(v_invoice.store_id)
    
    Note over Engine: Validación RBAC en Servidor (RN-18 / RN-19)
    Engine->>Engine: Validar Admin o permiso 'gestion_cuentas_por_pagar'
    
    Note over Engine: Validación de Límites (RN-17)
    Engine->>Engine: Validar amount > 0 Y amount <= (total_amount - amount_paid)
    
    Note over Engine: Aislamiento Total de Caja (RN-5 / POL-FIN-02)
    Note over Engine: NO valida turno abierto / NO genera cash_movements / NO toca canales
    
    Engine->>DB: UPDATE supplier_invoices SET amount_paid = amount_paid + amount
    Note right of DB: Saldo de deuda reducido / Cero movimientos en caja
    
    Engine-->>Store: ActionResponse { success: true, data: { invoice_id, amount_paid, remaining_balance } }
    Store-->>UI: Abono externo registrado exitosamente como apunte de control
```

---

## 3. Diagramas de Estado

### 3.1 Ciclo de Vida del Estado Calculado Dinámicamente de la Factura

```mermaid
stateDiagram-v2
    [*] --> PENDIENTE : Creación manual exitosa (amount_paid = 0)
    
    state PENDIENTE {
        [*] --> SaldoTotalPendiente
        SaldoTotalPendiente --> SaldoParcialmenteAbonado : Abono externo o Pago interno parcial
        SaldoParcialmenteAbonado --> SaldoParcialmenteAbonado : Abonos sucesivos < total_amount
    }
    
    PENDIENTE --> VENCIDA : due_date < CURRENT_DATE Y amount_paid < total_amount
    VENCIDA --> VENCIDA : Abonos parciales con fecha ya caducada
    
    PENDIENTE --> PAGADA : amount_paid >= total_amount
    VENCIDA --> PAGADA : Abono o pago liquida saldo restante
    
    state PAGADA {
        [*] --> SaldoCeroInmutable : Bloqueo total de nuevos abonos o pagos
    }
    
    note right of PAGADA
        Invariante RN-15 / RN-17:
        - Estado calculado dinámicamente
        - Cero columna física status en BD
        - Prohibido recibir pagos si amount_paid >= total_amount
    end note
```

---

### 3.2 Ciclo de Decisión de Reducción de Deuda (Externo vs Interno)

```mermaid
stateDiagram-v2
    [*] --> SeleccionarModalidad : Tendero decide abonar a factura
    
    state SeleccionarModalidad {
        [*] --> EvaluarOrigen
        EvaluarOrigen --> ModalidadExterna : Fondos Fuera del Sistema
        EvaluarOrigen --> ModalidadInterna : Fondos de Caja / Negocio
    }
    
    state ModalidadExterna {
        [*] --> ValidarPermisoGestion : Permiso 'gestion_cuentas_por_pagar'
        ValidarPermisoGestion --> ReducirDeudaDirecta : amount_paid += amount
        ReducirDeudaDirecta --> FinExterno : $0 Caja / Cero Turno Requerido
    }
    
    state ModalidadInterna {
        [*] --> ValidarPermisoPago : Permiso 'pago_fondos_sistema'
        ValidarPermisoPago --> ValidarTurno : cash_sessions.status = 'open' (< 24h)
        ValidarTurno --> ValidarFondosCanal : Fondos en EFECTIVO / NEQUI / LLAVE BRE
        ValidarFondosCanal --> RechazoSobregiro : Saldo insuficiente (INSUFFICIENT_CHANNEL_BALANCE)
        ValidarFondosCanal --> AsentarEgreso : Inyectar pago_proveedor en cash_movements
        AsentarEgreso --> ReducirDeudaInterna : amount_paid += amount
    }
    
    FinExterno --> [*]
    ReducirDeudaInterna --> [*]
    RechazoSobregiro --> [*] : Abortar operación sin mutaciones
```

---

## 4. Especificación Detallada de Casos de Uso

### Caso A: Registro Manual de Factura por Pagar
- **Actor:** Administrador o empleado con permiso de gestión de cuentas por pagar.
- **Precondiciones:** Existe una obligación financiera con un proveedor comercial.
- **Flujo Principal:**
  1. El usuario accede al módulo de Cuentas por Pagar.
  2. El usuario selecciona la acción de registrar factura.
  3. El usuario ingresa el nombre del proveedor. El frontend presenta sugerencias de autocompletado basadas en proveedores previos de la tienda.
  4. El usuario ingresa el monto total de la obligación (`total_amount`).
  5. El usuario ingresa el número o referencia de la factura si lo conoce (opcional).
  6. El usuario ingresa la fecha de vencimiento si la conoce (opcional).
  7. El usuario asocia la factura a una entrada de inventario existente si desea trazabilidad logística (opcional).
  8. El usuario confirma la operación.
  9. El servidor ejecuta `assert_store_access(p_store_id)` y corrobora permisos en la base de datos.
  10. El servidor normaliza el nombre del proveedor (eliminación de espacios y formato título), resolviendo o creando el registro en `suppliers`.
  11. Si la fecha de vencimiento no fue suministrada, el servidor asigna un valor por defecto calculado (`CURRENT_DATE + 30 días`) para satisfacer la restricción física de base de datos (Deuda Técnica D-1).
  12. El servidor valida que el monto total sea estrictamente mayor a cero y persiste la factura con `amount_paid = 0`.
- **Flujo Alternativo:**
  - Si el usuario carece de permiso, el servidor aborta con excepción `UNAUTHORIZED_ROLE`.
  - Si el monto total es menor o igual a cero, el servidor rechaza la operación con `INVALID_AMOUNT`.
  - Si la referencia de inventario no existe o pertenece a otra tienda, el servidor rechaza con `INVALID_INVENTORY_REFERENCE`.
- **Postcondiciones (Éxito):** Factura registrada en estado PENDIENTE. Cero movimientos en caja física o digital. Cero modificaciones en stock de inventario o lotes FIFO.

---

### Caso B: Registro de Abono Externo
- **Actor:** Administrador o empleado con permiso de gestión de cuentas por pagar.
- **Precondiciones:** Existe una factura pendiente y el desembolso se realizó con fondos externos al control del turno de caja del local.
- **Flujo Principal:**
  1. El usuario accede a la lista de cuentas por pagar y selecciona la factura.
  2. El usuario selecciona la acción de "Abono Externo".
  3. El usuario ingresa el monto abonado y una nota descriptiva opcional.
  4. El usuario confirma la operación.
  5. El servidor valida `assert_store_access(v_invoice.store_id)` y corrobora permisos.
  6. El servidor ejecuta bloqueo pesimista `FOR UPDATE` sobre la factura y valida que el monto no exceda el saldo pendiente (`total_amount - amount_paid`).
  7. El servidor incrementa `amount_paid` en `supplier_invoices`.
- **Flujo Alternativo:**
  - Si el monto excede el saldo pendiente, el servidor rechaza con `PAYMENT_EXCEEDS_BALANCE`.
  - Si el monto es menor o igual a cero, el servidor rechaza con `INVALID_AMOUNT`.
  - Si la factura ya se encuentra pagada, el servidor rechaza con `INVOICE_ALREADY_PAID`.
- **Postcondiciones (Éxito):** La deuda se reduce. No se requiere turno de caja abierto. No se genera ningún movimiento en `cash_movements`. No se alteran los saldos esperados ni arqueos de ningún canal monetario.

---

### Caso C: Pago Interno con Fondos Suficientes
- **Actor:** Administrador o empleado con permiso de pago con fondos del sistema.
- **Precondiciones:** Existe una factura pendiente y hay un turno de caja abierto con antigüedad menor a 24 horas.
- **Flujo Principal:**
  1. El usuario accede al módulo de Cuentas por Pagar y selecciona la factura.
  2. El usuario selecciona la acción de "Pago Interno con Fondos del Sistema".
  3. El usuario ingresa el monto a pagar.
  4. El usuario selecciona obligatoriamente uno de los tres canales monetarios válidos: `EFECTIVO`, `NEQUI` o `LLAVE BRE / Daviplata`.
  5. El usuario ingresa una descripción obligatoria para el movimiento de caja.
  6. El usuario confirma la operación.
  7. El servidor ejecuta `assert_store_access(v_invoice.store_id)` y verifica en base de datos el permiso `pago_fondos_sistema`.
  8. El servidor verifica la existencia de un turno abierto en `cash_sessions` (`status = 'open'` y `opened_at >= NOW() - INTERVAL '24 hours'`).
  9. El servidor verifica que el canal seleccionado cuente con liquidez suficiente para cubrir el monto del pago.
  10. El servidor asienta el egreso en `cash_movements` con `movement_type = 'pago_proveedor'`, vinculando la sesión activa y estructurando el canal en la descripción.
  11. El servidor incrementa `amount_paid` en `supplier_invoices`.
- **Flujo Alternativo:**
  - Si el canal seleccionado carece de liquidez suficiente, el servidor rechaza de forma inmediata con `INSUFFICIENT_CHANNEL_BALANCE` sin alterar la caja ni la factura.
  - Si no existe turno de caja abierto o el turno supera las 24 horas, el servidor rechaza con `NO_OPEN_CASH_SESSION` o `SHIFT_EXPIRED`, advirtiendo que solo se autorizan abonos externos.
  - Si el monto excede el saldo pendiente, el servidor rechaza con `PAYMENT_EXCEEDS_BALANCE`.
- **Postcondiciones (Éxito):** La deuda se reduce o liquida en su totalidad. Se genera un movimiento inmutable en `cash_movements` clasificado como `pago_proveedor`. Si el canal fue `EFECTIVO`, se reduce el saldo físico esperado del turno. Si fue canal digital, se reduce el saldo digital manteniendo intacto el cajón de efectivo.

---

### Caso D: Pago Interno Rechazado por Fondos Insuficientes
- **Actor:** Administrador o empleado con permiso de pago con fondos del sistema.
- **Precondiciones:** El canal seleccionado no posee saldo suficiente para cubrir el monto solicitado.
- **Flujo Principal:**
  1. El usuario intenta abonar a una factura mediante pago interno seleccionando un canal monetario (ej. Nequi).
  2. El servidor evalúa la liquidez disponible en dicho canal y detecta insuficiencia de fondos.
  3. El servidor aborta la transacción y devuelve el error formal `INSUFFICIENT_CHANNEL_BALANCE`.
  4. El sistema informa con claridad la insuficiencia de fondos sin permitir préstamos entre canales ni sobregiros.
- **Postcondiciones (Éxito):** Cero mutaciones en `supplier_invoices`. Cero registros en `cash_movements`. La caja y la deuda permanecen intactas.

---

### Caso E: Pago Interno Rechazado por Ausencia de Turno Abierto
- **Actor:** Administrador o empleado con permiso de pago con fondos del sistema.
- **Precondiciones:** La tienda no posee ninguna sesión de caja abierta o el turno activo superó las 24 horas.
- **Flujo Principal:**
  1. El usuario intenta registrar un pago interno con fondos del sistema.
  2. El servidor detecta la ausencia de sesión en estado `open` o valida que `opened_at < NOW() - INTERVAL '24 hours'`.
  3. El servidor aborta la operación y retorna `NO_OPEN_CASH_SESSION` o `SHIFT_EXPIRED`.
  4. La interfaz notifica al usuario que no es posible desembolsar dinero del sistema sin turno activo y orienta al registro de un abono externo si los fondos fueron propios.
- **Postcondiciones (Éxito):** Cero egresos en caja. Cero reducciones de deuda por vía de pago interno.

---

### Caso F: Navegación y Filtrado del Listado de Facturas
- **Actor:** Administrador o empleado con permiso de gestión de cuentas por pagar.
- **Precondiciones:** Existen facturas registradas en la tienda.
- **Flujo Principal:**
  1. El usuario ingresa a la vista principal de Cuentas por Pagar.
  2. La vista inicializa en su estado por defecto: muestra todas las facturas no pagadas ordenadas por fecha de creación en dirección descendente (más recientes primero).
  3. El usuario puede aplicar búsqueda parcial por nombre de proveedor (insensible a mayúsculas/minúsculas).
  4. El usuario puede alternar el filtro por estado dinámico: "Todas", solo "Pendientes", solo "Vencidas" o solo "Pagadas".
  5. El usuario puede acotar la consulta mediante un filtro por rango de fechas de creación (`p_start_date` a `p_end_date`).
  6. El usuario puede ordenar por fecha de creación, monto total, nombre de proveedor o fecha de vencimiento, alternando la dirección entre ascendente y descendente.
  7. El servidor procesa la consulta paginada y entrega la respuesta canónica `{ data: [...], count: N }`.
- **Postcondiciones (Éxito):** Localización inmediata de facturas para priorización de pagos o conciliación de pasivos.

---

## 5. Contratos de Interfaz (RPC y JSON Schemas)

### 5.1 Especificación: `rpc_crear_factura_proveedor`

Función transaccional (`SECURITY DEFINER`) encargada del registro consciente y manual de obligaciones comerciales con proveedores.

#### Parámetros de Entrada:
- `p_store_id` (UUID, Not Null): Identificador de la tienda activa.
- `p_supplier_name` (TEXT, Not Null): Nombre del proveedor comercial (texto libre sujeto a normalización automática).
- `p_total_amount` (NUMERIC, Not Null): Monto total de la factura (estrictamente `> 0`).
- `p_due_date` (DATE, Nullable): Fecha de vencimiento opcional. Si se omite, se asigna `CURRENT_DATE + 30 días` como fallback de base de datos (Deuda Técnica D-1).
- `p_invoice_number` (TEXT, Nullable): Número o referencia física del comprobante.
- `p_reference_inventory_id` (UUID, Nullable): Identificador referencial opcional de una entrada de inventario (`inventory_movements.id`).

---

#### 5.1.1 Request JSON Schema (`rpc_crear_factura_proveedor`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "RpcCrearFacturaProveedorRequest",
  "type": "object",
  "required": ["p_store_id", "p_supplier_name", "p_total_amount"],
  "properties": {
    "p_store_id": {
      "type": "string",
      "format": "uuid",
      "description": "Identificador de la tienda para validación de tenant."
    },
    "p_supplier_name": {
      "type": "string",
      "minLength": 2,
      "description": "Nombre del proveedor comercial. Se normaliza automáticamente (trim + formato título)."
    },
    "p_total_amount": {
      "type": "number",
      "exclusiveMinimum": 0,
      "description": "Monto total de la obligación en moneda legal entera COP."
    },
    "p_due_date": {
      "type": ["string", "null"],
      "format": "date",
      "description": "Fecha límite de pago opcional (YYYY-MM-DD)."
    },
    "p_invoice_number": {
      "type": ["string", "null"],
      "description": "Número de factura o comprobante físico de compra."
    },
    "p_reference_inventory_id": {
      "type": ["string", "null"],
      "format": "uuid",
      "description": "UUID opcional de un movimiento de entrada de inventario existente para trazabilidad documental."
    }
  },
  "additionalProperties": false
}
```

---

#### 5.1.2 Success JSON Schema (`rpc_crear_factura_proveedor`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "RpcCrearFacturaProveedorSuccessResponse",
  "type": "object",
  "required": ["success", "data"],
  "properties": {
    "success": {
      "type": "boolean",
      "const": true
    },
    "data": {
      "type": "object",
      "required": [
        "id",
        "store_id",
        "supplier_id",
        "supplier_name",
        "total_amount",
        "amount_paid",
        "remaining_balance",
        "due_date",
        "status",
        "created_at"
      ],
      "properties": {
        "id": {
          "type": "string",
          "format": "uuid"
        },
        "store_id": {
          "type": "string",
          "format": "uuid"
        },
        "supplier_id": {
          "type": "string",
          "format": "uuid"
        },
        "supplier_name": {
          "type": "string"
        },
        "total_amount": {
          "type": "number"
        },
        "amount_paid": {
          "type": "number",
          "const": 0
        },
        "remaining_balance": {
          "type": "number"
        },
        "due_date": {
          "type": ["string", "null"],
          "format": "date"
        },
        "invoice_number": {
          "type": ["string", "null"]
        },
        "status": {
          "type": "string",
          "const": "PENDIENTE"
        },
        "created_at": {
          "type": "string",
          "format": "date-time"
        }
      },
      "additionalProperties": false
    }
  },
  "additionalProperties": false
}
```

---

### 5.2 Especificación: `rpc_pay_supplier_invoice`

- **Firma SQL:** `public.rpc_pay_supplier_invoice(p_invoice_id uuid, p_amount numeric, p_payment_method text, p_description text DEFAULT NULL::text) RETURNS jsonb`
- **Seguridad y Privilegios de Ejecución:** `SECURITY DEFINER` con `SET search_path = public, pg_temp`. Ejecución (`GRANT EXECUTE`) exclusiva para `authenticated` y `service_role`, con `REVOKE ALL FROM PUBLIC, anon` (`20261203145835_revoke_internal_and_anon_rpc_privileges.sql`, `SQLSTATE 42501`). Exige `assert_store_access` y `assert_store_admin` (`ADMIN_ONLY_ACTION` / `STORE_ACCESS_DENIED`).

#### Parámetros de Entrada:
- `p_invoice_id` (UUID, Not Null): Identificador de la factura en `supplier_invoices` perteneciente a la tienda.
- `p_amount` (NUMERIC, Not Null): Monto del pago (estrictamente `> 0` y `<= total_amount - amount_paid`).
- `p_payment_method` (TEXT, Not Null): Modalidad de pago (`'efectivo'`, `'nequi'`, `'llave_bre'` o `'externo'`).
- `p_description` (TEXT, DEFAULT NULL): Descripción obligatoria tras `TRIM` para pagos internos; opcional (`DEFAULT NULL`) para pago `'externo'`.

---

#### 5.2.1 Request JSON Schema (`rpc_pay_supplier_invoice`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "RpcPaySupplierInvoiceRequest",
  "type": "object",
  "required": ["p_invoice_id", "p_amount", "p_payment_method"],
  "properties": {
    "p_invoice_id": {
      "type": "string",
      "format": "uuid",
      "description": "Identificador de la factura comercial por pagar."
    },
    "p_amount": {
      "type": "number",
      "exclusiveMinimum": 0,
      "description": "Monto a abonar o liquidar en pesos enteros COP."
    },
    "p_payment_method": {
      "type": "string",
      "enum": ["externo", "efectivo", "nequi", "llave_bre"],
      "description": "Modalidad de pago. 'externo' para fondos fuera de caja; los demás debitan el canal monetario correspondiente."
    },
    "p_description": {
      "type": ["string", "null"],
      "default": null,
      "description": "Descripción explicativa del desembolso (mandatoria tras TRIM para pagos internos; opcional en 'externo')."
    }
  },
  "additionalProperties": false
}
```

---

#### 5.2.2 Success JSON Schema (`rpc_pay_supplier_invoice`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "RpcPaySupplierInvoiceSuccessResponse",
  "type": "object",
  "required": ["success", "data"],
  "properties": {
    "success": {
      "type": "boolean",
      "const": true
    },
    "data": {
      "type": "object",
      "required": [
        "payment_id",
        "invoice_id",
        "amount_paid",
        "new_amount_paid",
        "remaining_balance",
        "payment_method",
        "origin_type",
        "cash_movement_id",
        "actor_name",
        "actor_role"
      ],
      "properties": {
        "payment_id": { "type": "string", "format": "uuid" },
        "invoice_id": { "type": "string", "format": "uuid" },
        "amount_paid": { "type": "number" },
        "new_amount_paid": { "type": "number" },
        "remaining_balance": { "type": "number" },
        "payment_method": { "type": "string", "enum": ["externo", "efectivo", "nequi", "llave_bre"] },
        "origin_type": { "type": "string", "enum": ["EXTERNO", "INTERNO"] },
        "cash_movement_id": { "type": ["string", "null"], "format": "uuid" },
        "actor_name": { "type": "string" },
        "actor_role": { "type": "string" }
      },
      "additionalProperties": false
    }
  },
  "additionalProperties": false
}
```

#### 5.2.3 Invariantes Contables y Catálogo de Errores (`rpc_pay_supplier_invoice`)
- **Invariante `INTERNO` (`'efectivo'`, `'nequi'`, `'llave_bre'`):** `supplier_invoices.amount_paid` sube `+p_amount`, inserta `+1` fila en `supplier_payments` (`origin_type = 'INTERNO'`, `cash_movement_id` no nulo) y `+1` fila en `cash_movements` (`movement_type = 'pago_proveedor'`, `category = 'proveedores'`), reduciendo el canal usado en `p_amount` y dejando los otros canales intactos.
- **Invariante `EXTERNO` (`'externo'`):** Incluso con `p_description = NULL` y sin caja abierta, `supplier_invoices.amount_paid` sube `+p_amount`, inserta `+1` fila en `supplier_payments` (`origin_type = 'EXTERNO'`, `cash_movement_id IS NULL`) y genera `0` filas en `cash_movements`.
- **Tablas intactas (variación `0`):** `cash_sessions.opening_balance`, `inventory_batches`, `products`, `sales` y `clients`.
- **Rollback atómico limpio:** Ante cualquier error o rechazo de permisos, `0` filas nuevas en `supplier_payments` y `cash_movements`, y `0` cambios en `supplier_invoices.amount_paid`.

| Código de Error | Causa | SQLSTATE |
|-----------------|-------|----------|
| `STORE_ACCESS_DENIED` | Usuario no pertenece a la tienda | `42501` |
| `ADMIN_ONLY_ACTION` | Usuario no es Administrador/Dueño | `42501` |
| `INVALID_AMOUNT` | `p_amount` es `NULL` o `<= 0` | `P0001` |
| `INVALID_PAYMENT_METHOD` | `p_payment_method` es `NULL` o distinto de `'efectivo'`, `'nequi'`, `'llave_bre'` o `'externo'` | `P0001` |
| `INVOICE_NOT_FOUND` | `p_invoice_id` no existe en la tienda | `P0002` |
| `AMOUNT_EXCEEDS_PENDING` | `p_amount` supera `(total_amount - amount_paid)` | `P0001` |
| `DESCRIPTION_REQUIRED` | En pago interno, `p_description` es `NULL` o vacío tras `TRIM` | `P0001` |
| `NO_OPEN_CASH_SESSION` | En pago interno, no existe sesión con `status = 'open'` en la tienda | `P0001` |
| `SHIFT_EXPIRED_24H` | En pago interno, la sesión abierta supera 24 horas desde `opened_at` | `P0001` |
| `INSUFFICIENT_CHANNEL_BALANCE` | En pago interno, `p_amount` supera el saldo disponible del canal | `P0001` |

---

### 5.3 Especificación: `rpc_obtener_cuentas_por_pagar`

Función transaccional de solo lectura (READ-ONLY) encargada de listar facturas con estado calculado dinámico, búsqueda parcial de proveedor, filtros de estado y rango temporal, y paginación canónica `{ data, count }`.

#### Parámetros de Entrada:
- `p_store_id` (UUID, Not Null): Identificador de la tienda activa.
- `p_status_filter` (TEXT, Nullable, Default `'todas_activas'`): Filtro de estado (`'todas'`, `'todas_activas'`, `'pendientes'`, `'vencidas'`, `'pagadas'`).
- `p_search_provider` (TEXT, Nullable): Subcadena de búsqueda parcial en el nombre del proveedor.
- `p_start_date` (DATE, Nullable): Límite temporal inferior de fecha de creación.
- `p_end_date` (DATE, Nullable): Límite temporal superior de fecha de creación.
- `p_order_by` (TEXT, Nullable, Default `'created_at'`): Criterio de orden (`'created_at'`, `'total_amount'`, `'supplier_name'`, `'due_date'`).
- `p_order_direction` (TEXT, Nullable, Default `'desc'`): Dirección (`'asc'`, `'desc'`).
- `p_limit` (INTEGER, Nullable, Default `50`): Registros por página (máximo `100`).
- `p_offset` (INTEGER, Nullable, Default `0`): Desplazamiento de paginación.

---

#### 5.3.1 Success JSON Schema (`rpc_obtener_cuentas_por_pagar` Canónico `{ data, count }`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "RpcObtenerCuentasPorPagarSuccessResponse",
  "type": "object",
  "required": ["data", "count"],
  "properties": {
    "data": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "supplier_id",
          "supplier_name",
          "total_amount",
          "amount_paid",
          "remaining_balance",
          "status",
          "created_at"
        ],
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid"
          },
          "supplier_id": {
            "type": "string",
            "format": "uuid"
          },
          "supplier_name": {
            "type": "string"
          },
          "invoice_number": {
            "type": ["string", "null"]
          },
          "total_amount": {
            "type": "number"
          },
          "amount_paid": {
            "type": "number"
          },
          "remaining_balance": {
            "type": "number"
          },
          "due_date": {
            "type": ["string", "null"],
            "format": "date"
          },
          "status": {
            "type": "string",
            "enum": ["PENDIENTE", "VENCIDA", "PAGADA"]
          },
          "reference_inventory_id": {
            "type": ["string", "null"],
            "format": "uuid"
          },
          "created_at": {
            "type": "string",
            "format": "date-time"
          }
        },
        "additionalProperties": false
      }
    },
    "count": {
      "type": "integer",
      "minimum": 0,
      "description": "Total de registros que coinciden con los criterios de filtrado para paginación server-side."
    }
  },
  "additionalProperties": false
}
```

---

#### 5.3.2 Catálogo Exhaustivo de Errores Técnicos

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "PayablesErrorResponse",
  "type": "object",
  "required": ["code", "message"],
  "properties": {
    "code": {
      "type": "string",
      "enum": [
        "STORE_ACCESS_DENIED",
        "ADMIN_ONLY_ACTION",
        "INSUFFICIENT_CHANNEL_BALANCE",
        "NO_OPEN_CASH_SESSION",
        "SHIFT_EXPIRED_24H",
        "AMOUNT_EXCEEDS_PENDING",
        "DESCRIPTION_REQUIRED",
        "INVALID_AMOUNT",
        "INVOICE_NOT_FOUND",
        "INVALID_PAYMENT_METHOD",
        "INVALID_INVENTORY_REFERENCE"
      ],
      "description": "Código de error técnico tipificado de la operación."
    },
    "message": {
      "type": "string",
      "description": "Descripción amigable del motivo de rechazo para el tendero."
    },
    "details": {
      "type": ["object", "string", "null"],
      "description": "Información complementaria de trazabilidad de la excepción."
    }
  },
  "additionalProperties": false
}
```

---

## 6. Análisis de Seguridad, RLS y Resiliencia

### 6.1 Multi-tenancy y Gobernanza RLS (POL-AUTH-01)
- **Aislamiento por Tienda:** Las tablas físicas `supplier_invoices` y `suppliers` cuentan con Row Level Security activado (`rowsecurity = true`). La política de lectura exige incondicionalmente `store_id = get_current_store_id()`.
- **Blindaje en RPCs:** Cada función transaccional ejecuta en su primera línea `PERFORM public.assert_store_access(p_store_id);`, impidiendo que peticiones forjadas accedan o liquiden obligaciones de otros comercios.

### 6.2 Inviolabilidad Contable y Default-Deny (POL-AUD-01)
- **Prohibición de Borrado Físico:** En `supplier_invoices`, las mutaciones directas de borrado (`DELETE`) están restringidas por RLS. No se permite eliminar facturas con movimientos vinculados o saldos amortizados.
- **Inmutabilidad de Egresos:** Los registros insertados en `cash_movements` con `movement_type = 'pago_proveedor'` son estrictamente `append-only`. Cualquier equivocación exige el registro de un contra-movimiento de compensación auditado en `audit_logs` con `reference_id` al ID de la transacción original (`CA-FRD-005-03`).

### 6.3 Seguridad RBAC y Verificación Estricta en Servidor (POL-SEC-01 / FRD-002)
- **Administrador:** Acceso irrestricto verificado contra `admin_profiles`.
- **Empleados:** Validación obligatoria en servidor del array `permissions` en la tabla `employees`:
  * Permiso `gestion_cuentas_por_pagar`: Habilita la creación manual de facturas y el registro de abonos externos.
  * Permiso `pago_fondos_sistema`: Habilita la ejecución de pagos internos con desembolso de fondos del local.
- **Prohibición de Banderas de Cliente:** El servidor ignora cualquier rol o bandera enviada en el payload HTTP, consultando directamente la autoría mediante `auth.uid()` y las tablas físicas de perfiles en PostgreSQL.

### 6.4 Auditoría de Privilegios Base (Regla 8)
- Se verificó en tiempo real mediante `has_table_privilege` la concesión de permisos `SELECT` a `anon` en `supplier_invoices` y `ALL` a `service_role` en `suppliers`, garantizando que ningún componente del sistema o worker de fondo sufra errores 42501 (Permission Denied).

### 6.5 Prevención de Fallos Silenciosos (Regla 3)
- Toda excepción de negocio (fondos insuficientes, turno cerrado, monto excedido) relanza de inmediato un error formal (`RAISE EXCEPTION`) propagando el código tipificado hacia el cliente. Queda prohibido devolver respuestas simuladas con saldo $0 o payloads falsamente exitosos.

---

## 7. Modelo de Datos Lógico y Deuda Técnica Formalizada (Regla 7)

### 7.1 ERD Mermaid (Arquitectura Física Real de Cuentas por Pagar)

```mermaid
erDiagram
    STORES ||--o{ SUPPLIER_INVOICES : registra
    SUPPLIERS ||--o{ SUPPLIER_INVOICES : emite
    STORES ||--o{ SUPPLIERS : gestiona
    
    CASH_SESSIONS ||--o{ CASH_MOVEMENTS : agrupa
    SUPPLIER_INVOICES ||--o{ CASH_MOVEMENTS : "pago_proveedor (opcional)"
    
    SUPPLIER_INVOICES ||--o{ INVENTORY_MOVEMENTS : "referencia_logistica (opcional)"
    SUPPLIERS ||--o{ INVENTORY_MOVEMENTS : despacha

    SUPPLIER_INVOICES {
        uuid id PK
        uuid store_id FK
        uuid supplier_id FK
        numeric total_amount
        numeric amount_paid
        date due_date
        varchar invoice_number
        timestamptz created_at
    }

    SUPPLIERS {
        uuid id PK
        uuid store_id FK
        text name
        integer delivery_day
        integer frequency_days
        integer lead_time_days
        boolean is_default
        timestamptz created_at
        timestamptz updated_at
    }

    CASH_MOVEMENTS {
        uuid id PK
        uuid session_id FK
        text movement_type
        numeric amount
        text description
        uuid sale_id FK
        timestamptz created_at
    }

    CASH_SESSIONS {
        uuid id PK
        uuid store_id FK
        uuid opened_by FK
        uuid closed_by FK
        numeric opening_balance
        numeric expected_balance
        numeric actual_balance
        numeric difference
        text status
        timestamptz opened_at
        timestamptz closed_at
        boolean forced_close
    }

    INVENTORY_MOVEMENTS {
        uuid id PK
        uuid product_id FK
        text movement_type
        numeric quantity
        text reason
        uuid created_by FK
        timestamptz created_at
        uuid supplier_id FK
        text invoice_reference
        text payment_type
        uuid reference_invoice_id FK
        numeric unit_cost
    }
```

---

### 7.2 Diccionario de Datos Físico Real (Esquema de Producción)

#### 1. Tabla `supplier_invoices` (Facturas por Pagar a Proveedores)
- `id` (uuid, PK, default `gen_random_uuid()`): Identificador único de la factura.
- `store_id` (uuid, NOT NULL, FK `stores.id` ON DELETE CASCADE): Tienda titular de la deuda.
- `supplier_id` (uuid, NOT NULL, FK `suppliers.id` ON DELETE RESTRICT): Proveedor acreedor de la obligación.
- `total_amount` (numeric, NOT NULL, CHECK `total_amount >= 0`): Monto total facturado en moneda entera COP.
- `amount_paid` (numeric, NOT NULL, default `0`, CHECK `amount_paid >= 0`, CHECK `amount_paid <= total_amount`): Monto acumulado liquidado mediante abonos externos o pagos internos.
- `due_date` (date, NOT NULL en BD física): Fecha límite de pago registrada (sujeta a Deuda Técnica D-1).
- `invoice_number` (varchar, NULLABLE): Número o referencia física del comprobante.
- `created_at` (timestamptz, NOT NULL, default `now()`): Marca de tiempo oficial de creación.

#### 2. Tabla `suppliers` (Catálogo de Proveedores)
- `id` (uuid, PK, default `gen_random_uuid()`): Identificador único del proveedor.
- `store_id` (uuid, NOT NULL, FK `stores.id`): Tienda asociada al proveedor.
- `name` (text, NOT NULL): Nombre comercial del proveedor (normalizado con trim + formato título).
- `delivery_day` (integer, NULLABLE): Día habitual de entrega (1=Lunes, 7=Domingo).
- `frequency_days` (integer, NOT NULL, default `7`): Frecuencia de visita o reposición en días.
- `lead_time_days` (integer, NOT NULL, default `1`): Tiempo de entrega en días.
- `is_default` (boolean, NOT NULL, default `false`): Bandera de proveedor comodín o principal.
- `created_at` (timestamptz, default `now()`): Timestamp de registro.
- `updated_at` (timestamptz, default `now()`): Timestamp de última actualización.

#### 3. Tabla `cash_movements` (Egresos Multicanal por Pago a Proveedor)
- `id` (uuid, PK): Identificador único del movimiento.
- `session_id` (uuid, NOT NULL, FK `cash_sessions.id`): Sesión de caja activa donde se debitó el pago.
- `movement_type` (text, NOT NULL, CHECK `movement_type IN ('ingreso', 'gasto', 'pago_proveedor')`): Para pagos a proveedores toma el valor nativo `'pago_proveedor'`.
- `amount` (numeric, NOT NULL, CHECK `amount > 0`): Monto desembolsado en pesos enteros COP.
- `description` (text, NOT NULL): Descripción explicativa estructurada con el canal debitado (ej. `[PAGO_PROVEEDOR] [CANAL:efectivo] Factura #F-102`).
- `sale_id` (uuid, NULLABLE): Nulo en pagos a proveedores (reservado para ventas POS).
- `created_at` (timestamptz, NOT NULL, default `now()`): Timestamp del egreso.

#### 4. Tabla `cash_sessions` (Turnos de Caja de Control)
- `id` (uuid, PK): Identificador único del turno.
- `store_id` (uuid, NOT NULL, FK `stores.id`): Tienda titular de la caja.
- `status` (text, NOT NULL, CHECK `status IN ('open', 'closed')`): Estado de la sesión (solo sesiones `open` admiten pagos internos).
- `opened_at` (timestamptz, NOT NULL): Fecha y hora de apertura (exige antigüedad `< 24h`).
- `expected_balance` (numeric, NULLABLE): Saldo esperado del turno computando egresos por `pago_proveedor`.

#### 5. Tabla `inventory_movements` (Trazabilidad Referencial Inversa)
- `reference_invoice_id` (uuid, NULLABLE, FK `supplier_invoices.id` ON DELETE RESTRICT): Clave foránea opcional que enlaza una entrada de inventario a la factura correspondiente sin acoplamiento automático contable (`POL-LOG-02`).

---

### 7.3 Formalización de Deudas Técnicas y Trade-offs (Regla 7)

A continuación se registran formalmente las seis deudas técnicas y trade-offs identificados y consensuados durante el Protocolo PAC-SDD, estructurados bajo los tres elementos obligatorios de la Regla 7:

#### Deuda Técnica D-1 (H-1): Discrepancia de Nulabilidad en `due_date` (`NOT NULL` en BD vs Opcional en FRD-019)
- **Qué se decidió:** En la función `rpc_crear_factura_proveedor`, si el usuario omite la fecha de vencimiento (`p_due_date IS NULL`), el backend asignará un valor por defecto calculado (`CURRENT_DATE + 30 días` o según el `frequency_days` del proveedor).
- **Por qué (Trade-off):** Previene errores de violación de restricción `NOT NULL` (código 23502) en la base de datos física existente de producción sin imponer un campo obligatorio innecesario en la interfaz del tendero (respetando RN-16 y CA-03).
- **Condición de revisión futura:** Despliegue de migración DDL en la Ola 4 que ejecute: `ALTER TABLE public.supplier_invoices ALTER COLUMN due_date DROP NOT NULL;`.

#### Deuda Técnica D-2 (H-2): Desacoplamiento de Deudas Automáticas en Trigger `bridge_movement_to_batch` (Fase 2)
- **Qué se decidió:** Desacoplar formalmente la Fase 2 del trigger `bridge_movement_to_batch` en la arquitectura de Cuentas por Pagar, consagrando que ninguna entrada de inventario o devolución debe mutar automáticamente las deudas con proveedores según `POL-LOG-02` y FRD-019 Reglas 1 y 2.
- **Por qué (Trade-off):** Elimina la creación no consciente de pasivos financieros y amortizaciones erróneas por mermas o devoluciones logísticas, garantizando el principio de libreta digital bajo control humano del comerciante.
- **Condición de revisión futura:** Despliegue de la migración DDL de limpieza de triggers de inventario en la Ola 4 que erradique la Fase 2 del código PL/pgSQL.

#### Deuda Técnica D-3 (H-3): Reconciliación Nominal de Canales Digitales (`LLAVE BRE` vs `'daviplata'`)
- **Qué se decidió:** Estandarizar la interfaz técnica de Cuentas por Pagar aceptando el identificador canónico multicanal `'llave_bre'` y admitir `'daviplata'` como alias transparente y bidireccional en el backend.
- **Por qué (Trade-off):** Asegura consistencia con las restricciones CHECK de `cash_movements` y balances de `SDD_020` y `SDD_022`, evitando errores de validación sintáctica entre la terminología del FRD y los enums de base de datos.
- **Condición de revisión futura:** Consolidación definitiva del catálogo de métodos de pago en la suite multicanal de la Ola 4.

#### Deuda Técnica D-4 (H-4): Prevención de Sobregiro por Canal en `rpc_pay_supplier_invoice` (`INSUFFICIENT_CHANNEL_BALANCE`) — ✅ Aplicado en BD
- **Qué se decidió:** Refactorizar la función `rpc_pay_supplier_invoice` para validar la disponibilidad real de liquidez en el canal seleccionado (`efectivo`, `nequi`, `llave_bre`) antes de asentar el pago, abortando con `INSUFFICIENT_CHANNEL_BALANCE` (`P0001`) ante fondos insuficientes.
- **Por qué (Trade-off):** Protege la caja diaria y las cuentas electrónicas contra saldos negativos y faltantes ficticios en el arqueo de cierre, subsanando la omisión del procedimiento legacy conforme a las Reglas 8 y 9 de FRD-019.
- **Estado:** ✅ Aplicado en BD (`20261120000000_ola5_inventario_salidas_reembolsos_pnl.sql` y privilegios endurecidos en `20261203145835_revoke_internal_and_anon_rpc_privileges.sql`).

#### Deuda Técnica D-5 (H-5): Integración del Catálogo de Proveedores (`suppliers` vs Texto Libre en RN-22)
- **Qué se decidió:** En el endpoint de creación de facturas, el backend normalizará automáticamente el texto libre suministrado (eliminación de espacios y formato título). Si el nombre ya existe en `suppliers` para esa tienda, reutilizará su UUID; si no existe, insertará automáticamente la nueva fila en `suppliers` y vinculará su ID en `supplier_invoices.supplier_id`.
- **Por qué (Trade-off):** Cumple con la agilidad y libertad de captura requerida por el tendero en FRD-019 RN-22 sin violentar la clave foránea relacional estricta `supplier_invoices_supplier_id_fkey` de la base de datos de producción.
- **Condición de revisión futura:** Incorporación de herramientas administrativas de fusión y desduplicación de proveedores en la fase de reportería avanzada.

#### Deuda Técnica D-6 (H-6): Estandarización de Contrato de Consulta `{ data, count }` (`rpc_obtener_cuentas_por_pagar`)
- **Qué se decidió:** Normar que la consulta del listado de obligaciones retorne taxativamente la estructura canónica `{ data: [...], count: N }` con soporte para paginación server-side (`p_limit`, `p_offset`), búsqueda parcial por proveedor y filtros combinables de estado dinámico y rango temporal.
- **Por qué (Trade-off):** Cumple con la Regla Global 4.1 del Contrato de Interfaz y previene sobrecargas de red o congelamiento del cliente Vue ante comercios con cientos de facturas acumuladas en el historial.
- **Condición de revisión futura:** Permanente. Invariante arquitectural transversal para todos los endpoints de consulta de la plataforma.

---

## 8. Enmienda Ola 2 (`WO-OLA2-C5-001` / `UX-ADR-005`, 2026-11-25)

1. **Read Model Autoritativo en `rpc_obtener_cuentas_por_pagar`:**
   - Además de `{ success, data, count }` y `pending_balance` por factura, retorna el objeto raíz `summary: { total_debt, total_overdue, pending_count, overdue_count }` calculado en SQL sobre todas las facturas de la tienda (`America/Bogota`) sin truncamiento por `p_limit`, `p_offset` ni `p_status` (filtrable únicamente por `p_supplier_id`). Erradica cualquier `.reduce()` o resta en cliente.
2. **Clave Foránea Relacional Prioritaria en `rpc_crear_factura_proveedor`:**
   - Firma canónica `(p_store_id, p_supplier_id DEFAULT NULL, p_supplier_name DEFAULT NULL, p_total_amount, p_due_date DEFAULT NULL, p_invoice_number DEFAULT NULL)`. Si recibe `p_supplier_id`, valida existencia dentro de `p_store_id` o aborta con `SUPPLIER_NOT_FOUND` (`P0002`); el alta por `p_supplier_name` queda acotada a creación explícita de nuevo proveedor.
3. **Directorio de Proveedores con Deuda en SQL (`rpc_obtener_proveedores_con_cxp`):**
   - Retorna el catálogo de `public.suppliers` enriquecido con `pending_debt` y `open_invoices_count` bajo `assert_store_access` + `assert_store_admin`.
4. **Consolidación UI (`UX-ADR-005`):**
   - `/suppliers?tab=suppliers|payables` absorbe `/payables` (mantenido como alias compatible); `PayablesView.vue` es retirada y `PayInvoiceModal.vue` migra a `BaseModal`, `useNotifications()` y sincronización fresca de caja al abrir.
