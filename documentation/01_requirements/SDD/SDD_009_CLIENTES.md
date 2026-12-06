# SDD-009: Gestión de Clientes y Cartera (Módulo Secundario)

> **Asociado a:** [FRD-009](../FRD/FRD_009_CLIENTES.md)  
> **Módulo:** Clientes, Cartera y Fiados  
> **Fase del Plan:** Ola 3 (Ítem 5)  
> **Estado:** 🟠 Alineado a `SDD-003-01` / `FRD-030` / `ARQ-002` v1.4 (Pendiente implementación en Fase 3)  
> **Contrato Marco:** [SDD-003-01](./SDD_003_01_MATRIZ_PERMISOS_EMPLEADOS.md)  
> **Última Actualización:** 2026-11-19  
> **Políticas Aplicables:** ARQ-002 v1.4 (POL-SEG-03, POL-PRIV-01/02, POL-AUD-01/02, POL-FIN-01/02/03, SPEC-010, SPEC-011)

---

## 0. Contexto y Restricciones Aplicables

### 0.1 Políticas Globales Activadas (ARQ-002 v1.4)

| Política ID | Dominio | Impacto Concreto en este SDD |
| :--- | :--- | :--- |
| **POL-SEG-03 / Regla 4** | Seguridad | Aislamiento multi-tenant mediante `assert_store_access(p_store_id)` y `get_current_store_id()`. Ver lista/detalle/estado de cuenta y cobrar abonos exige `assert_employee_permission(p_store_id, 'canFiar')` (o Administrador). |
| **POL-PRIV-01 / POL-PRIV-02** | Privacidad | Crear, reactivar, editar, cambiar cupos (individuales o `stores.default_credit_limit`) y eliminar clientes es **100% exclusivo del Administrador**. Sin filtro "Mostrar eliminados" (`FRD-030`). |
| **POL-FIN-01** | Financiero | Fidelidad de caja: las ventas fiadas impactan `$0` en Caja Dedicada POS; los abonos exigen turno abierto (`<24h`) e ingresan a `cash_movements` por `'efectivo'`, `'nequi'` o `'llave_bre'`. |
| **POL-FIN-03** | Financiero | Invariante `clients.balance >= 0`, cupo `balance + total <= credit_limit`, y `stores.default_credit_limit` aplicado **únicamente a clientes nuevos** sin sobrescribir existentes. |
| **POL-AUD-01 / 02** | Auditoría | `client_ledger` append-only con snapshot `actor_name`, `actor_role`; eliminación delegada en `rpc_eliminar_cliente` (`FRD-030`) bloqueada si `balance > 0`. |

### 0.2 Contratos Vecinos que Limitan el Diseño

| SDD Vecino | Restricción que Impone |
| :--- | :--- |
| **SDD_003_01 (Contrato Marco RBAC)** | Exige `assert_employee_permission(store, 'canFiar')` en consulta/estado de cuenta/abonos y `assert_store_admin(store)` en CRUD y cupos; exige snapshot `actor_name`/`actor_role`. |
| **SDD_004 / SDD_020 (Caja Dedicada POS)** | `rpc_registrar_abono` exige sesión `open` (`<24h`) e inserta `'ingreso'` en `cash_movements` con `payment_method IN ('efectivo', 'nequi', 'llave_bre')`. |
| **SDD_007 / SDD_007_01 (Ventas y POS)** | `rpc_procesar_venta_v3` exige `canFiar`, filtra `COALESCE(is_deleted, false) = false` y bloquea por cupo bajo `FOR UPDATE`. |
| **SDD_024 y SDD_030 (Fiados y Archivo Contable)** | Armonizan `rpc_registrar_abono`, `rpc_crear_cliente_fiado`, `rpc_actualizar_cliente`, `rpc_eliminar_cliente` (sin `p_include_deleted`) y `rpc_obtener_estado_cuenta_cliente` (con `canFiar`). |

### 0.3 Auditoría de BD contra Realidad (Deuda Técnica Formalizada)

En cumplimiento de las Reglas 2 y 7 de `AGENTS.md`, se declaran las **N=7 deudas técnicas** verificadas contra producción (`ihtjocmhzuliwwvdzfnz`), cuyo desglose completo también se referencia en la Sección 7:
- **D-1:** Transición de `registrar_abono(p_client_id, p_amount)` a `rpc_registrar_abono(p_client_id, p_amount, p_payment_method)` con validación de sesión de caja abierta e inserción en `cash_movements` (Hallazgo H10).
- **D-2:** Adopción estricta de nombres físicos reales en `clients` (`id_number`, `is_deleted`, `deleted_at`).
- **D-3:** Prohibición de insertar en la columna generada `client_ledger.new_balance` (`GENERATED ALWAYS AS (previous_balance + amount)`).
- **D-4:** Adecuación de `rpc_admin_get_clients` con filtros de deuda (`Todos`/`Con Deuda`/`Al Día`), búsqueda parcial, ordenamiento y paginación `{ data, count }`, **retirando `p_include_deleted`, `is_deleted` y `deleted_at`** en estricto cumplimiento de `FRD-009` / `FRD-030` (`POL-PRIV-02`).
- **D-5:** Remediación de `get_history_creditos` para eliminar la referencia a la columna inexistente `cl.description`.
- **D-6:** Inclusión obligatoria de `PERFORM public.assert_store_access(p_store_id);` como instrucción #1 en `get_client_ledger_summary`.
- **D-7:** Incorporación de validación servidor `canFiar` (consulta/abonos), exclusividad Admin en CRUD/cupos, `stores.default_credit_limit` exclusivo para altas nuevas (`rpc_actualizar_cupo_credito_global(p_store_id, p_default_credit_limit)` — `SECURITY DEFINER`, `SET search_path = public, pg_temp`, sin `anon`, exige `assert_store_access` + `assert_store_admin`, rechaza `NULL` o `< 0` con `INVALID_CREDIT_LIMIT` `22023`, retorna `{"success": true, "data": {"store_id", "default_credit_limit"}}`) y columnas de snapshot `actor_name`/`actor_role` en `client_ledger` (`SDD-003-01`).

---

## 1. Resumen Ejecutivo y Alcance

El presente documento define la arquitectura transaccional, invariantes de persistencia y contratos de interfaz del **Módulo de Gestión de Clientes y Cartera**.

En el comercio minorista de barrio, el crédito informal de confianza ("fiado") representa un pilar comercial esencial. Para controlar el riesgo crediticio sin distorsionar la contabilidad de la tienda, este módulo implementa un libro mayor de clientes desacoplado pero estrechamente coordinado con los módulos de Ventas (POS) y Caja Diaria bajo las siguientes premisas fundamentales:

1. **Invariante Crítica de Saldo No Negativo (POL-FIN-03):** El saldo deudor de un cliente (`clients.balance`) representa el dinero vivo que adeuda a la tienda. Por diseño y restricción física de PostgreSQL (`clients_balance_check: CHECK (balance >= 0)`), el saldo **NUNCA puede ser menor a cero**. Cualquier intento de abono que exceda la deuda actual es rechazado de forma atómica en el backend con la excepción `AMOUNT_EXCEEDS_DEBT` (`P0001`), y si `balance <= 0` se rechaza con `NO_OUTSTANDING_DEBT` (`P0001`).
2. **Fidelidad de Caja y Desacoplamiento Monetario (POL-FIN-01):**
   - **Venta Fiada:** El POS autoriza la salida física del inventario vía FIFO, incrementa `clients.balance` e inserta un asiento en `client_ledger` (`transaction_type = 'venta_fiado'`). **Queda terminantemente prohibido generar ingresos monetarios en caja.** El impacto en el flujo diario de caja es exactamente **$0**.
   - **Abono a Cartera:** Todo abono representa un recaudo real de liquidez. Exige obligatoriamente seleccionar un canal monetario válido (`'efectivo'`, `'nequi'`, `'llave_bre'`) y comprobar la existencia de una sesión de caja activa (`status = 'open'`) con antigüedad menor a 24 horas. El backend decrementa la deuda e inyecta de forma indivisible un movimiento de entrada en `cash_movements` (`movement_type = 'ingreso'`).
3. **Inviolabilidad Append-Only y Trazabilidad Histórica (POL-AUD-01 / POL-AUD-02):** La tabla `client_ledger` es estrictamente append-only. No expone permisos de `UPDATE` ni `DELETE` a clientes de API (Default-Deny en RLS). La columna `new_balance` es calculada por el motor como columna generada almacenada (`ALWAYS GENERATED AS (previous_balance + amount)`).
4. **Política de Borrado Lógico (Soft Delete):** La eliminación de clientes se restringe exclusivamente al Administrador y está bloqueada si el cliente registra deuda pendiente (`balance > 0`). El borrado marca `is_deleted = true` y sella `deleted_at = now()`, preservando la integridad referencial de comprobantes de venta y auditorías tributarias.

---

## 2. Diagrama de Secuencia y Arquitectura

```mermaid
sequenceDiagram
    autonumber
    actor User as Cajero / Administrador
    participant UI as Terminal POS / Vista Clientes
    participant RPC as rpc_registrar_abono (Backend)
    participant DB_Client as Tabla clients
    participant DB_Ledger as client_ledger
    participant DB_Cash as cash_movements & cash_sessions

    User->>UI: Ingresa monto de abono y selecciona canal de pago
    UI->>RPC: POST rpc_registrar_abono(client_id, amount, payment_method)

    Note over RPC: 1. Seguridad Centralizada (Regla 4)
    RPC->>DB_Client: SELECT store_id, balance FROM clients WHERE id = client_id FOR UPDATE
    RPC->>RPC: assert_store_access(store_id)

    Note over RPC: 2. Validaciones de Negocio y Precondición de Caja
    alt Monto <= 0
        RPC-->>UI: RAISE EXCEPTION 'INVALID_AMOUNT'
    else Monto > balance
        RPC-->>UI: RAISE EXCEPTION 'AMOUNT_EXCEEDS_DEBT'
    end

    RPC->>DB_Cash: SELECT id FROM cash_sessions WHERE store_id = store_id AND status = 'open' AND opened_at >= (now() - interval '24 hours')
    alt No hay turno de caja abierto o está vencido
        RPC-->>UI: RAISE EXCEPTION 'NO_OPEN_CASH_SESSION'
    end

    Note over RPC, DB_Client: 3. Amortización Atómica de Cartera
    RPC->>DB_Client: UPDATE clients SET balance = balance - amount, updated_at = now()

    Note over RPC, DB_Ledger: 4. Asiento en Libro Mayor (Append-Only)
    RPC->>DB_Ledger: INSERT client_ledger (client_id, store_id, amount = -amount, previous_balance = balance, transaction_type = 'abono', created_by = employee_id)
    Note over DB_Ledger: new_balance generado automáticamente: (previous_balance + amount)

    Note over RPC, DB_Cash: 5. Asiento de Liquidez en Caja Diaria
    RPC->>DB_Cash: INSERT cash_movements (session_id, movement_type = 'ingreso', amount = amount, description = 'Abono cliente')

    RPC-->>UI: HTTP 200 { success: true, data: { new_balance, amount_paid, session_id } }
    UI-->>User: Muestra comprobante de abono y actualiza saldo en pantalla
```

### 2.2 Diagrama de Estados de Interfaz y Cartera (stateDiagram-v2)

```mermaid
stateDiagram-v2
    [*] --> IdleList: Carga de ClientListView
    
    state "Directorio de Clientes (ClientListView)" as ListView {
        [*] --> LoadingClients: Consulta rpc_admin_get_clients (Skeleton activo)
        LoadingClients --> DisplayingClients: Datos cargados { data, count }
        LoadingClients --> ListError: Fallo de red / RLS
        ListError --> DisplayingClients: Banner visible de error (anti-$0)
        DisplayingClients --> SearchingClient: Filtro por nombre o cédula
        SearchingClient --> DisplayingClients: Lista filtrada reactivamente
    }

    state "Detalle y Abonos (ClientDetailView)" as DetailView {
        [*] --> LoadingDetail: Carga de ledger y saldo
        LoadingDetail --> DisplayingProfile: Saldo oficial y cupo disponible
        DisplayingProfile --> SubmittingPayment: Modal de abono (Botón disabled + Spinner)
        SubmittingPayment --> PaymentSuccess: rpc_registrar_abono exitoso
        SubmittingPayment --> PaymentError: Error (NO_OPEN_CASH_SESSION, AMOUNT_EXCEEDS_DEBT)
        PaymentError --> DisplayingProfile: Alerta visible de error (sin alterar saldo en cliente)
        PaymentSuccess --> DisplayingProfile: Saldo refrescado desde el servidor
    }

    DisplayingClients --> DetailView: Selección de cliente en lista
```

---

## 3. Reglas de Negocio e Invariantes Técnicos

| Identificador | Regla / Invariante Técnico | Severidad | Módulo / Componente Afectado |
| :--- | :--- | :--- | :--- |
| **RN-009-01** | **Invariante Crítica de Saldo No Negativo:** El campo `clients.balance` jamás puede ser menor a cero (`balance >= 0`). Si el cliente no tiene deuda viva (`balance <= 0`), se rechaza con `NO_OUTSTANDING_DEBT` (`P0001`); si un abono intenta reducir el balance por debajo de $0, la operación es abortada atómicamente por el motor de base de datos con `AMOUNT_EXCEEDS_DEBT` (`P0001`) y respaldada por la constraint física `clients_balance_check`. | Inviolable | `clients` / `rpc_registrar_abono` |
| **RN-009-02** | **Bloqueo por Cupo Excedido:** Al intentar procesar una venta "Fiado" desde el POS, el sistema evalúa `total_venta <= (credit_limit - balance)` bajo bloqueo pesimista `FOR UPDATE`. Si el total supera el cupo disponible, la venta se bloquea con `CREDIT_LIMIT_EXCEEDED` impidiendo el checkout. | Bloqueante | POS Frontend / `rpc_procesar_venta_v3` |
| **RN-009-03** | **Canalización Monetaria de Abonos:** Todo abono a cartera debe asociarse a un método de pago válido (`'efectivo'`, `'nequi'`, `'llave_bre'`). Requiere de forma obligatoria que la tienda posea una sesión de caja activa (`status = 'open'`) con antigüedad menor a 24 horas e inyecta un movimiento de tipo `'ingreso'` en `cash_movements`. | Bloqueante | `cash_movements` / `cash_sessions` |
| **RN-009-04** | **Fidelidad de Caja en Ventas Fiadas ($0 Efectivo):** Toda transacción de venta donde el pago sea 'fiado' tiene prohibido registrar entradas de dinero en `cash_movements` (`POL-FIN-01`). El ingreso en caja es exactamente $0. | Inviolable | POS / `cash_movements` |
| **RN-009-05** | **Precondición Estricta de Soft Delete:** Un cliente solo puede ser eliminado lógicamente (`is_deleted = true`, `deleted_at = now()`) si su saldo actual es estrictamente cero (`balance = 0`). Si posee deuda viva (`balance > 0`), el botón de la interfaz permanece deshabilitado y cualquier intento directo a la API aborta con `CLIENT_HAS_DEBT`. | Bloqueante | UI Clientes / `rpc_soft_delete_client` |
| **RN-009-06** | **Matriz de Permisos RBAC:** Los empleados operativos requieren permiso delegable `canFiar` (`assert_employee_permission(v_store_id, 'canFiar')`, abortando con `PERMISSION_DENIED` `42501` si carecen de él) y pase diario aprobado para consultar clientes y registrar abonos en caja abierta; crear clientes, editar datos, modificar cupos de crédito (individual o por defecto) y ejecutar borrado lógico son facultades exclusivas del Administrador (`role IN ('admin', 'owner')`). | Seguridad | `admin_profiles` / API PostgREST |
| **RN-009-07** | **Inviolabilidad Append-Only de Transacciones:** Toda mutación de saldo genera un asiento en `client_ledger`. Queda terminantemente prohibido modificar o eliminar filas de `client_ledger`. Las compras a crédito registran `amount > 0`; los abonos y anulaciones registran `amount < 0`. La columna `new_balance` se calcula de forma automática por PostgreSQL. | Inviolable | `client_ledger` / `SDD_005` |
| **RN-009-08** | **Paginación Progresiva del Historial:** La consulta del historial de transacciones de un cliente individual implementa paginación progresiva en bloques de 20 registros ordenados cronológicamente de forma descendente (`created_at DESC`), retornando la estructura `{ data, count }`. | Rendimiento | UI Detalle Cliente / `client_ledger` |

---

## 4. Esquema de Datos y Modelado

Las entidades físicas de Supabase Producción que sustentan la gestión de clientes y cartera son las siguientes:

### 4.1 Tabla `clients` (Esquema Físico Verificado)
Tabla maestra de cartera y clientes de la tienda:

| Columna | Tipo de Dato | Nulable | Descripción y Restricciones Físicas |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | No | Clave primaria generada por servidor (`gen_random_uuid()`). |
| `store_id` | `uuid` | No | Clave foránea hacia `stores(id) ON DELETE CASCADE`. |
| `name` | `text` | No | Nombre completo del cliente. Constraint `clients_name_check: CHECK (length(name) >= 3)`. |
| `id_number` | `text` | No | Número de cédula o identificación oficial. Constraint `clients_store_id_id_number_key: UNIQUE (store_id, id_number)`. |
| `phone` | `text` | Sí | Teléfono de contacto para notificaciones y búsqueda. |
| `credit_limit` | `numeric` | No | Límite máximo de crédito asignado (default `100000`). Entero COP sin decimales. |
| `balance` | `numeric` | Sí | Saldo deudor actual (default `0`). Constraint `clients_balance_check: CHECK (balance >= 0)`. |
| `is_deleted` | `boolean` | Sí | Bandera de borrado lógico (default `false`). |
| `deleted_at` | `timestamptz` | Sí | Timestamp de borrado lógico (nulo mientras esté activo). |
| `created_at` | `timestamptz` | No | Fecha de creación del registro (`now()`). |
| `updated_at` | `timestamptz` | No | Fecha de última actualización de saldo o datos (`now()`). |

### 4.2 Tabla `client_ledger` (Esquema Físico Verificado)
Libro mayor inmutable (append-only) de cartera de clientes:

| Columna | Tipo de Dato | Nulable | Descripción y Restricciones Físicas |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | No | Clave primaria inmutable (`gen_random_uuid()`). |
| `client_id` | `uuid` | No | Clave foránea hacia `clients(id)`. |
| `store_id` | `uuid` | No | Clave foránea hacia `stores(id)`. |
| `amount` | `numeric` | No | Impacto aritmético en la deuda (+deuda para compras, -deuda para abonos/anulaciones). |
| `previous_balance` | `numeric` | No | Saldo del cliente inmediatamente anterior a la transacción (default `0`). |
| `new_balance` | `numeric` | No | Saldo resultante. **Columna GENERATED ALWAYS AS (previous_balance + amount) STORED.** Prohibido incluir en `INSERT`. |
| `reference_id` | `uuid` | Sí | Identificador foráneo a la transacción originadora (`sales.id` para ventas/anulaciones). |
| `transaction_type` | `text` | No | Constraint `client_ledger_transaction_type_check: CHECK (transaction_type = ANY (ARRAY['venta_fiado', 'abono', 'anulacion_fiado']))`. |
| `created_at` | `timestamptz` | Sí | Timestamp del asiento (`now()`). |
| `created_by` | `uuid` | Sí | Clave foránea hacia `employees(id)` resolviendo autoría con `get_employee_id_from_session()`. |

---

## 5. Contratos de Interfaz (Payloads)

### 5.1 Procedimiento Almacenado Canónico: `rpc_registrar_abono`
- **Firma SQL:** `public.rpc_registrar_abono(p_client_id uuid, p_amount numeric, p_payment_method text, p_notes text DEFAULT NULL::text) RETURNS jsonb`
- **Seguridad y Privilegios de Ejecución:** `SECURITY DEFINER` con `SET search_path = public`. Ejecución (`GRANT EXECUTE`) exclusiva para `authenticated` y `service_role`, con `REVOKE ALL FROM PUBLIC, anon` (`20261203145835_revoke_internal_and_anon_rpc_privileges.sql`, `SQLSTATE 42501`).

#### 5.1.1 Payload de Solicitud (Request)
Invocado por el cajero (con `canFiar` y pase diario aprobado) o administrador al recibir un pago de deuda de cliente:

```json
{
  "p_client_id": "c1f7a244-1234-4567-89ab-cdef01234567",
  "p_amount": 25000,
  "p_payment_method": "efectivo",
  "p_notes": "Abono parcial en efectivo (opcional, DEFAULT NULL)"
}
```

#### 5.1.2 Payload de Respuesta Exitosa (Response Success)
Retornado tras reducir el balance, generar el asiento en `client_ledger` y asentar el ingreso en caja:

```json
{
  "success": true,
  "data": {
    "client_id": "c1f7a244-1234-4567-89ab-cdef01234567",
    "previous_balance": 45000,
    "amount_paid": 25000,
    "new_balance": 20000,
    "payment_method": "efectivo",
    "cash_movement_id": "d4e5f6a7-8901-2345-bcde-fa1234567890",
    "session_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "ledger_id": "e5f6a7b8-9012-3456-cdef-ab1234567890",
    "actor_name": "Laura Cajera",
    "actor_role": "employee",
    "created_at": "2026-10-15T02:15:00.000Z"
  }
}
```

- **Invariantes Contables y Transaccionales:**
  - `clients.balance` disminuye exactamente en `p_amount`.
  - Inserta `+1` fila en `client_ledger` (`transaction_type = 'abono'`, `amount = -p_amount`, `previous_balance` y snapshot del actor).
  - Inserta `+1` fila en `cash_movements` (`movement_type = 'ingreso'`, `category = 'abono_cliente'`, `payment_method = p_payment_method`, `amount = p_amount`); el saldo del canal usado sube `+p_amount` y los otros 2 canales permanecen intactos.
  - **Tablas y campos intactos (variación `0`):** `cash_sessions.opening_balance`, `clients.credit_limit`, `sales`, `products` e `inventory_batches`.
  - **Rollback atómico limpio:** Ante cualquier error o rechazo de permisos, `0` filas nuevas en `client_ledger` y `cash_movements`, y `0` cambios en `clients.balance`.

### 5.2 Consulta Administrativa de Clientes con Filtros: `rpc_admin_get_clients`

#### 5.2.1 Payload de Solicitud (Request)
Permite al administrador consultar clientes activos o eliminados lógicamente, filtrando por estado de deuda:

```json
{
  "p_store_id": "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
  "p_filter_debt": "con_deuda",
  "p_include_deleted": false,
  "p_search_query": "Garcia",
  "p_order_by": "balance_desc",
  "p_limit": 20,
  "p_offset": 0
}
```

#### 5.2.2 Payload de Respuesta Exitosa (Response Success)
Retorna la lista de clientes junto con el conteo total para paginación:

```json
{
  "success": true,
  "data": [
    {
      "id": "c1f7a244-1234-4567-89ab-cdef01234567",
      "name": "Maria Garcia",
      "id_number": "1098765432",
      "phone": "3109876543",
      "credit_limit": 100000,
      "balance": 20000,
      "credit_available": 80000,
      "credit_usage_pct": 20,
      "is_deleted": false,
      "deleted_at": null,
      "created_at": "2026-03-29T10:00:00.000Z"
    }
  ],
  "count": 1
}
```

### 5.3 Consulta de Historial Paginado de Transacciones de Cliente

#### 5.3.1 Solicitud PostgREST sobre `client_ledger` (Headers y Parámetros)
```http
GET /rest/v1/client_ledger?client_id=eq.c1f7a244-1234-4567-89ab-cdef01234567&select=id,amount,previous_balance,new_balance,transaction_type,reference_id,created_at&order=created_at.desc&limit=20&offset=0
Prefer: count=exact
```

#### 5.3.2 Payload de Respuesta (JSON)
```json
{
  "data": [
    {
      "id": "e5f6a7b8-9012-3456-cdef-ab1234567890",
      "amount": -25000,
      "previous_balance": 45000,
      "new_balance": 20000,
      "transaction_type": "abono",
      "reference_id": null,
      "created_at": "2026-10-15T02:15:00.000Z"
    },
    {
      "id": "f6a7b8c9-0123-4567-defa-bc2345678901",
      "amount": 45000,
      "previous_balance": 0,
      "new_balance": 45000,
      "transaction_type": "venta_fiado",
      "reference_id": "b2c3d4e5-f6a7-8901-bcde-f12345678901",
      "created_at": "2026-10-14T18:30:00.000Z"
    }
  ],
  "count": 2
}
```

---

## 6. Manejo de Errores y Casos Límite

| Código de Error / Excepción | Condición de Activación | Comportamiento del Sistema y Acción de Recuperación |
| :--- | :--- | :--- |
| `STORE_ACCESS_DENIED` | El usuario intenta operar sobre un cliente de una tienda ajena a su sesión (`assert_store_access`, `SQLSTATE 42501`). | Aborta inmediatamente con `RAISE EXCEPTION`. Retorna HTTP 403 al cliente. |
| `PERMISSION_DENIED` | El empleado operativo carece del permiso delegable `canFiar` (`assert_employee_permission(v_store_id, 'canFiar')`, `SQLSTATE 42501`). | Aborta con `RAISE EXCEPTION`. Bloquear acción en UI y solicitar habilitación de permiso al Administrador. |
| `CLIENT_NOT_FOUND` | El `p_client_id` no existe en la tienda activa, pertenece a otra tienda o fue archivado (`is_deleted = true`) (`SQLSTATE P0002`). | Aborta con `RAISE EXCEPTION`. La interfaz debe refrescar la lista de clientes. |
| `INVALID_AMOUNT` | El monto del abono es `NULL` o menor o igual a cero (`p_amount <= 0`, `SQLSTATE P0001`). | Aborta con `RAISE EXCEPTION`. El frontend debe validar positividad antes de enviar. |
| `NO_OUTSTANDING_DEBT` | El cliente no registra deuda viva pendiente (`clients.balance <= 0`, `SQLSTATE P0001`). | Aborta con `RAISE EXCEPTION`. Informa que el cliente está a paz y salvo. |
| `AMOUNT_EXCEEDS_DEBT` | El monto del abono supera la deuda viva actual del cliente (`p_amount > v_client.balance`, `SQLSTATE P0001`). | Aborta con `RAISE EXCEPTION`. Muestra al usuario: "El abono ($X) supera la deuda actual ($Y)". |
| `NO_OPEN_CASH_SESSION` | Intento de registrar un abono monetario sin turno de caja abierto (`status = 'open'`) en la tienda (`SQLSTATE P0001`). | Aborta con `RAISE EXCEPTION`. El cajero debe realizar la apertura de turno de caja antes de recibir dinero. |
| `SHIFT_EXPIRED_24H` | La sesión de caja abierta supera las 24 horas desde `opened_at` (`SQLSTATE P0001`). | Aborta con `RAISE EXCEPTION`. Exige arqueo y cierre de la sesión caducada antes de operar. |
| `INVALID_PAYMENT_METHOD` | El canal de pago no corresponde a `'efectivo'`, `'nequi'` o `'llave_bre'` (`SQLSTATE P0001`). | Aborta con `RAISE EXCEPTION`. El frontend restringe los canales mediante combo cerrado. |
| `CREDIT_LIMIT_EXCEEDED` | En checkout POS, el total de la venta fiada supera el cupo disponible (`balance + total > credit_limit`). | Aborta con `RAISE EXCEPTION`. El cajero debe solicitar aumento de cupo al Administrador o cambiar a contado. |
| `CLIENT_HAS_DEBT` | El Administrador intenta eliminar lógicamente un cliente con `balance > 0`. | Aborta con `RAISE EXCEPTION`. El cliente debe saldar su deuda en su totalidad antes de ser eliminado. |
| `DUPLICATE_ID_NUMBER` | Intento de registrar o actualizar un cliente con una cédula ya existente en la tienda (`clients_store_id_id_number_key`). | Aborta con violación de unicidad PostgreSQL `23505`. La interfaz alerta duplicidad. |

---

## 7. Trazabilidad y Deuda Técnica Formalizada (Regla 7)

A continuación se formalizan con rigor las **N=6 deudas técnicas y trade-offs** identificados y auditados durante el análisis de este módulo:

| ID Deuda | Dimensión Afectada | 1. Qué se Decidió | 2. Por qué (Trade-off Concreto) | 3. Condición de Revisión Futura |
| :--- | :--- | :--- | :--- | :--- |
| **D-1** | Transición de Contrato de Abonos (`registrar_abono`) | Normar en SDD-009 el contrato canónico `rpc_registrar_abono(p_client_id, p_amount, p_payment_method)` exigiendo turno de caja activo e inyección a `cash_movements`, manteniendo transitoriamente la función legacy en producción. | **Trade-off:** Preservar la compatibilidad operativa del frontend actual (el módulo de cartera del cliente) sin forzar caídas en caliente mientras se despliega la suite multicanal. | Despliegue de la migración de caja multicanal de la Ola 3/4. |
| **D-2** | Sinceramiento de Esquema Físico en `clients` | Adoptar de forma estricta los nombres físicos reales de PostgreSQL (`id_number`, `is_deleted`, `deleted_at`) en lugar de los nombres conceptuales del FRD (`cedula`, `deleted`, `deletedAt`). | **Trade-off:** Erradicar alucinaciones de nombres y prevenir errores de columna inexistente (`42703`) sin requerir alteraciones destructivas de DDL en producción. | Permanente / Invariante estructural. |
| **D-3** | Invariante de Columna Generada en `client_ledger` | Prohibir categóricamente suministrar `new_balance` en los `INSERT` sobre `client_ledger`, adoptando la convención de signos (`amount > 0` para fiados, `amount < 0` para abonos y anulaciones). | **Trade-off:** Respetar la arquitectura física de base de datos (`ALWAYS GENERATED`), evitando el error fatal PostgreSQL `428C9`. | Permanente / Invariante estructural. |
| **D-4** | Filtro Administrativo de Clientes Eliminados | Especificar la operación administrativa `rpc_admin_get_clients` (`SECURITY DEFINER`) con validación de `admin_profiles` y `assert_store_access` para consultar eliminados. | **Trade-off:** Satisfacer el requerimiento de auditoría de FRD-009 sin debilitar la política RLS pública `clients_select_store` que protege la privacidad de registros inactivos. | Migración de funciones administrativas de Ola 3/5. |
| **D-5** | Corrección de Bug Latente en `get_history_creditos` | Documentar y normar la corrección de `get_history_creditos` para erradicar la referencia a la columna inexistente `cl.description`. | **Trade-off:** Prevenir el fallo de runtime `42703 (column cl.description does not exist)` al ejecutar consultas históricas de crédito. | Migración de remediación de analítica en Ola 3. |
| **D-6** | Seguridad Multi-Tenant en Resumen de Cartera | Normar la inclusión mandatoria de `PERFORM public.assert_store_access(p_store_id);` como instrucción #1 en `get_client_ledger_summary`. | **Trade-off:** Blindar la función `SECURITY DEFINER` contra ataques de enumeración e IDOR inter-tienda sin alterar el payload de salida. | Próxima migración de seguridad en Ola 3/4. |
