# SDD-017: Alineación del Ciclo Contable de Caja y Ciclo de Vida de Sesiones

> **Módulo:** Contabilidad / Control de Caja / Autenticación  
> **Versión Documental:** 4.0.0 (Alineación `ARQ-002` v1.4 y Contrato Marco `SDD-003-01`)  
> **Estado:** 🟢 ESPECIFICACIÓN ALINEADA (Pendiente migración Fase 3)  
> **FRD Fuente:** [`documentation/01_requirements/FRD/FRD_017_CICLO_CONTABLE_Y_SESIONES.md`](file:///c:/Users/Windows%2011/OneDrive/Desktop/prueba/documentation/01_requirements/FRD/FRD_017_CICLO_CONTABLE_Y_SESIONES.md) y [`FRD_027_02_LIMITE_24_HORAS_CAJA.md`](file:///c:/Users/Windows%2011/OneDrive/Desktop/prueba/documentation/01_requirements/FRD/FRD_027_02_LIMITE_24_HORAS_CAJA.md)  
> **SDDs Vecinos Vinculados:** [`SDD_003_01_MATRIZ_PERMISOS_EMPLEADOS.md`](./SDD_003_01_MATRIZ_PERMISOS_EMPLEADOS.md), [`SDD_004_CONTROL_DE_CAJA.md`](./SDD_004_CONTROL_DE_CAJA.md), [`SDD_007_01_NUCLEO_POS.md`](./SDD_007_01_NUCLEO_POS.md), [`SDD_012_SINCRONIZACION_OFFLINE.md`](./SDD_012_SINCRONIZACION_OFFLINE.md), [`SDD_013_GESTION_SESIONES.md`](./SDD_013_GESTION_SESIONES.md), [`SDD_020_CAJA_MULTICANAL.md`](./SDD_020_CAJA_MULTICANAL.md), [`SDD_027_02_LIMITE_24_HORAS.md`](./SDD_027_02_LIMITE_24_HORAS.md)

---

## 0. Evidencia Contextual del Protocolo PAC-SDD

1. **Esquema Real Verificado y Brechas (`SDD-003-01 §0.3`):**
   - `cash_movements` ya incorpora `actor_id`, `payment_method`, `category` y `voucher_ref`, pero `cash_sessions` carece de `closing_attempts`, `forced_close_without_count` y columnas de fotografía histórica (`opened_by_name`/`opened_by_role`, `closed_by_name`/`closed_by_role`), y `cash_movements`/`sales`/`audit_logs` carecen de `actor_name`/`actor_role`.
   - `get_employee_id_from_session()` ya admite continuidad nocturna `<24h` (`20261111173000` L706–749), pero `request_employee_access` y `toggle_empleado_activo` requieren alineación para `pass_date IN (v_today, v_today - 1)` con turno abierto `<24h`.
2. **Seguridad Centralizada (`SDD-003-01 §3.1`):**
   - Toda operación reutiliza `assert_store_access`, `is_store_admin`, `assert_store_admin`, `assert_employee_permission` y `resolve_actor_snapshot` (Regla 4 `AGENTS.md`).
   - Erradicación de guardias silenciosas `IF EXISTS (... information_schema.tables ...)` en `rpc_check_and_force_close_shifts` (Regla 3 `AGENTS.md`).

---

## 1. Glosario Técnico

- **Hecho Económico Continuo:** Turno operativo que puede cruzar la medianoche (`00:00:00`) manteniendo vigente el Pase Diario del personal mientras la antigüedad sea `< 24h`.
- **Techo Temporal (`P_MAX_HORAS_TURNO`):** Límite estricto de 24 horas tras el cual el turno transiciona a estado **`Expirado/Bloqueado`**.
- **Propiedad Estricta del Turno en Caducidad:** Un turno `+24h` solo puede ser cerrado por el **abridor original** (mediante Cierre Asistido de hasta 3 intentos) o por el **Administrador** mediante Cierre Forzoso.
- **Cierre Forzoso Administrativo (`rpc_reconciliar_cierre_forzado`):** Clausura ejecutada exclusivamente por el Administrador cuando el abridor original no está disponible. **Declarar conteo físico no siempre es obligatorio** (`p_actual_balance` opcional): si se omite, el servidor asume `expected_balance`, fija `difference = 0`, marca `forced_close_without_count = true` y emite alerta crítica de fondos desconocidos.
- **Imputación Tardía (`LATE_SYNC_UPDATE`):** Registro retrospectivo de una venta offline arribada tras cerrar su turno de origen, recalculando `expected_balance` del turno original y atribuido inmutablemente a la **firma individual de quien vendió offline** (`p_sold_by`, `actor_name`, `actor_role`).

---

## 2. Arquitectura y Flujos del Ciclo Contable

### 2.1 Diagrama de Secuencia: Ciclo Contable de 24 Horas y Reconciliación

```mermaid
sequenceDiagram
    autonumber
    actor C as Colaborador / Cajero
    actor A as Administrador / Dueño
    participant CRON as Sistema / Cron Batch
    participant RPC as PostgreSQL (RPCs Contables)
    participant CS as cash_sessions (DB)
    participant CM as cash_movements (DB)
    participant AUD as audit_logs (DB)
    participant NOTIF as notifications (DB)

    Note over C, CS: FASE 1: Operación Diurna y Cruce de Medianoche (RN-017-01)
    C->>RPC: POST abrir_caja(store_id, employee_id, opening_balance)
    RPC->>RPC: assert_store_access(p_store_id)
    RPC->>CS: Valida que no existan sesiones abiertas ni forzadas pendientes (Deuda D-7)
    RPC->>CS: INSERT INTO cash_sessions (status = 'open', forced_close = false)
    Note over C, CM: Jornada cruza las 00:00:00. Caja sigue abierta (< 24h)
    C->>RPC: Ventas y movimientos asentados con trazabilidad individual

    Note over CRON, CS: FASE 2: Cierre Forzado a las 24 Horas (RN-017-02)
    CRON->>RPC: POST rpc_check_and_force_close_shifts()
    RPC->>CS: SELECT WHERE status = 'open' AND opened_at < NOW() - INTERVAL '24h'
    RPC->>CM: Calcula v_expected = opening_balance + ingresos - egresos
    RPC->>CS: UPDATE status = 'closed', forced_close = true, actual_balance = NULL
    RPC->>AUD: INSERT evento 'FORCED_CLOSE_24H' (warning)
    RPC->>NOTIF: INSERT alerta prioritaria para Administrador

    Note over A, CS: FASE 3: Alerta Bloqueante y Reconciliación (RN-017-03)
    A->>RPC: Intenta abrir_caja para nuevo día
    RPC-->>A: ERROR RECONCILIATION_REQUIRED (Bloqueo activo por turno forzado)
    A->>RPC: POST rpc_reconciliar_cierre_forzado(session_id, employee_id, actual_balance)
    RPC->>RPC: assert_store_access(v_session.store_id)
    RPC->>RPC: Valida permiso canOpenCloseCash y rol admin
    RPC->>CS: Calcula difference = actual_balance - expected_balance
    RPC->>CS: UPDATE actual_balance = p_actual_balance, difference = v_difference, closed_by = p_employee_id
    RPC->>AUD: INSERT evento 'FORCED_CLOSE_RECONCILED'
    RPC-->>A: HTTP 200 { success: true, difference: v_difference }
    Note over A, CS: Tienda desbloqueada; autorizada la apertura del nuevo turno
```

### 2.2 Diagrama de Estados: Ciclo de Vida del Turno Contable

```mermaid
stateDiagram-v2
    [*] --> Cerrada: Estado inicial / Tienda sin turno
    
    Cerrada --> Abierta: abrir_caja (Base Efectivo > 0, Canales Digitales $0)
    
    state Abierta {
        [*] --> OperandoDia: Ventas POS / Gastos / Abonos (< 24h)
        OperandoDia --> OperandoNoche: Cruce de 00:00:00 sin corte (Turno continuo)
        OperandoNoche --> OperandoDia: Continuidad operativa mientras < 24h
    }
    
    Abierta --> Cerrada: cerrar_caja (Arqueo ciego regular por operador)
    Abierta --> CaducadaForzada: Antigüedad >= 24h (rpc_check_and_force_close_shifts)
    
    state CaducadaForzada {
        [*] --> BloqueoMonetario: Operaciones POS, gastos y abonos bloqueados
        BloqueoMonetario --> BloqueoMonetario: Tareas no monetarias permitidas (Inventario)
    }
    
    CaducadaForzada --> Cerrada: rpc_reconciliar_cierre_forzado (Admin) o cerrar_caja tardío (abridor original vía Cierre Asistido / Admin cuando actual_balance IS NULL)
```

---

## 3. Especificación de Reglas de Negocio (Trazabilidad FRD-017)

### 3.1 RN-017-01: Continuidad del Turno en Cruce de Medianoche
1. Un turno de caja activo puede cruzar la medianoche (00:00:00) sin corte artificial de transacciones.
2. Los pases diarios de los colaboradores aprobados en el día calendario anterior conservan plena vigencia operativa después de las 00:00 mientras el turno de caja de la tienda continúe abierto y no haya superado `P_MAX_HORAS_TURNO`.
3. El frontend y backend tienen terminantemente prohibido cerrar turnos o desautenticar cajeros a las 00:00 si existe un turno nocturno abierto.

### 3.2 RN-017-02: Cierre Forzado por Techo Temporal (`P_MAX_HORAS_TURNO`)
1. Todo turno con antigüedad exactamente igual o superior a 24 horas (`opened_at < NOW() - INTERVAL '24 hours'`) es transicionado automáticamente por el servidor al estado `closed` fijando `forced_close = true`.
2. El saldo esperado se sella con la sumatoria matemática de las transacciones registradas hasta ese instante.
3. El saldo real (`actual_balance`) y la diferencia (`difference`) quedan obligatoriamente en `NULL`. Queda prohibido asumir cuadres en cero ($0).
4. Todas las operaciones monetarias quedan bloqueadas en la tienda; los colaboradores amparados en el pase del día anterior ven expirada su autorización monetaria, pero quienes posean pase del día corriente conservan acceso pleno a labores no monetarias.

### 3.3 RN-017-03: Auditoría y Desbloqueo mediante Reconciliación
1. El cierre forzado genera automáticamente un registro inmutable en `audit_logs` con `event_type = 'FORCED_CLOSE_24H'` y severidad `warning`.
2. Se genera una alerta prioritaria en `notifications` dirigida a la audiencia `'admin'`.
3. **Compuerta Bloqueante de Reapertura (Deuda D-7) y Cierre Tardío:** Queda prohibido abrir un nuevo turno de caja en la tienda mientras exista una sesión con `forced_close = true AND actual_balance IS NULL`. Además de `rpc_reconciliar_cierre_forzado` (exclusivo Admin), `cerrar_caja` también permite al abridor original (vía Cierre Asistido) o al Admin completar el conteo tardío de una sesión cerrada forzosamente con `actual_balance IS NULL` (`POL-SEG-02` en `SDD_004`).
4. El desbloqueo exige que el Administrador o colaborador con permiso `canOpenCloseCash` ejecute `rpc_reconciliar_cierre_forzado`, declarando el dinero físico en mano.

### 3.4 RN-017-04: Inmutabilidad Contable y Trazabilidad Multi-Actor
1. Toda transacción monetaria queda irrevocablemente vinculada a la sesión en que se originó.
2. Cada movimiento de tesorería debe registrar individualmente el colaborador que ejecutó la operación (`POL-AUD-02`).
3. **Sincronización Tardía de Ventas Offline (Deuda D-6):** Cuando ventas offline con `origin_session_id` arriban a un turno cerrado:
   - Se imputan al turno histórico original.
   - El servidor recalcula el balance esperado (`expected_balance`) de ese turno.
   - Se estampa en `audit_logs` el evento `LATE_SYNC_UPDATE`.
   - Queda prohibido imputar ventas offline desfasadas al turno contemporáneo activo de otro cajero.

### 3.5 RN-017-05: Independencia de Labores No Monetarias
1. El estado de la caja rige de forma exclusiva sobre operaciones con flujo de dinero.
2. Los módulos de Inventario, Proveedores, Cuentas por Pagar y Reportes operan con total independencia del estado de la caja (*POL-LOG-01*).
3. El sistema prohíbe bloquear o forzar la redirección a la pantalla de caja a colaboradores que ejecutan toma física de inventario o que carecen de permisos de arqueo.

---

## 4. Casos Límite y Manejo de Contingencias

| Caso Límite | Condición del Sistema | Comportamiento Técnico | Código de Retorno | Acción en UI |
|---|---|---|---|---|
| **CL-017-01** | Cruce de 00:00 con caja abierta | Turno abierto a las 22:00 del viernes; venta POS procesada a las 00:15 del sábado. | Transacción Aceptada | Venta procesada con normalidad e imputada a la sesión del viernes. |
| **CL-017-02** | Turno supera las 24 horas | Cron detecta turno con más de 24h sin cierre manual. | `FORCED_CLOSE_APPLIED` | Caja transicionada a `closed` con `forced_close = true`; alerta emitida. |
| **CL-017-03** | Intento de cobro en turno caducado | Cajero intenta registrar venta en turno abierto con > 24h antes del cron. | `SHIFT_EXPIRED_24H` | Toast rojo bloqueante: "Turno superó 24 horas. Debe reconciliar caja." |
| **CL-017-04** | Intento de apertura con forzado pendiente | Admin intenta abrir caja existiendo sesión caducada sin reconciliar. | `RECONCILIATION_REQUIRED` | Redirección forzosa al modal de Reconciliación de Arqueo. |
| **CL-017-05** | Reconciliación con faltante o sobrante | Arqueo físico difiere del saldo esperado (`actual <> expected`). | `FORCED_CLOSE_RECONCILED` | Cierre liquidado con diferencia; registro en auditoría con severidad `warning`. |
| **CL-017-06** | Venta offline arriba a turno cerrado | Cola offline transmite venta generada durante un turno ya cerrado forzosamente. | `LATE_SYNC_UPDATE` | Imputación al turno histórico original; recálculo de saldo esperado. |

---

## 5. Contrato de Interfaz

### 5.1 Operación: `rpc_check_and_force_close_shifts` (Cierre Forzado Batch)

- **Tipo:** RPC PostgreSQL (`SECURITY DEFINER`, `SET search_path = public, pg_temp`) / Tarea Batch de Mantenimiento
- **Invocador:** Tarea Cron de Sistema, `service_role` o sesión autenticada (`authenticated`; acceso `anon` revocado con SQLSTATE `42501`).
- **Firma de Entrada:** Ninguna (`void`).
- **Respuesta Exitosa (HTTP 200):**
  ```json
  {
    "success": true,
    "closed_count": 2
  }
  ```
- **Comportamiento en Base de Datos:**
  - Actualiza en `cash_sessions` (sesiones con `status = 'open'` y `opened_at < NOW() - INTERVAL '24 hours'`): `status = 'closed'`, `forced_close = true`, `expected_balance = v_expected_efectivo` (exclusivo en efectivo), `actual_balance = NULL`, `difference = NULL`, `closed_at = NOW()`.
  - Inserta en `audit_logs`: `event_type = 'FORCED_CLOSE_24H'`, severidad `'warning'`, asociando en `metadata` los totales esperados en efectivo.
  - Inserta en `notifications`: Alerta prioritaria (`type = 'finance'`, `audience = 'admin'`).

---

### 5.2 Operación: `rpc_reconciliar_cierre_forzado` (Reconciliación y Desbloqueo)

- **Tipo:** RPC PostgreSQL (`SECURITY DEFINER`, `SET search_path = public, pg_temp`, exclusivo Administrador `assert_store_access` + `assert_store_admin`) / Acción Administrativa (WRITE)
- **Firma Canónica de Entrada (Verificada en BD):**
  ```json
  {
    "p_session_id": "UUID (Obligatorio, identificador de la sesión forzada)",
    "p_employee_id": "UUID (Opcional, DEFAULT NULL; el actor se resuelve desde JWT)",
    "p_actual_balance": "NUMERIC >= 0 (Obligatorio en ejecución, DEFAULT NULL; monto físico real en efectivo)",
    "p_notes": "TEXT (Opcional, DEFAULT NULL; obligatorio >= 5 caracteres si el turno fue abierto por otro usuario)"
  }
  ```
- **Respuesta Exitosa (HTTP 200):**
  ```json
  {
    "success": true,
    "session_id": "UUID",
    "expected_efectivo": 350000,
    "actual_efectivo": 348000,
    "difference": -2000
  }
  ```
- **Errores como Excepciones (Regla 3 `AGENTS.md`):**
  - `INVALID_BALANCE (22023)`: El balance real es `NULL` o menor que cero.
  - `SESSION_NOT_FOUND (P0002)`: La sesión de caja no existe.
  - `STORE_ACCESS_DENIED` / `ADMIN_ONLY (42501)`: El usuario no tiene acceso a la tienda o no es Administrador (`anon` también rechazado con `42501`).
  - `SESSION_NOT_RECONCILABLE (P0001)`: La sesión no está cerrada, no fue `forced_close = true` o ya tiene `actual_balance` declarado.
  - `OBSERVATION_REQUIRED (22023)`: El turno fue abierto por otro usuario y `p_notes` tiene menos de 5 caracteres tras `TRIM`.

---

### 5.3 Operaciones de Apertura y Cierre Ternarias (Conforme a Postgres Real)

#### `abrir_caja` (Apertura con Compuerta Anti-Negligencia D-7)
- **Firma de Entrada:**
  ```json
  {
    "p_store_id": "UUID (Obligatorio)",
    "p_employee_id": "UUID (Requerido en firma sin DEFAULT NULL; su valor es ignorado en ejecución por seguridad en favor de resolve_actor_snapshot(p_store_id) / auth.uid())",
    "p_opening_balance": "NUMERIC >= 0 (Obligatorio, base en efectivo)"
  }
  ```
- **Validaciones Mandatorias en Servidor:**
  1. `PERFORM public.assert_store_access(p_store_id);`
  2. **Compuerta D-7 (Aislada por `store_id`):** `IF EXISTS (SELECT 1 FROM public.cash_sessions WHERE store_id = p_store_id AND forced_close = true AND actual_balance IS NULL) THEN RAISE EXCEPTION 'RECONCILIATION_REQUIRED';` — Solo evalúa la tienda solicitada (otra tienda no bloquea) y no bloquea cuando `actual_balance IS NOT NULL` (sesión forzada ya reconciliada).
  3. Comprueba que no exista turno en `status = 'open'`.

#### `cerrar_caja` (Cierre Ordinario con Arqueo Ciego y Cierre Tardío de `forced_close`)
- **Nota de Cierre Tardío (`POL-SEG-02` en `SDD_004`):** Además de `rpc_reconciliar_cierre_forzado` (exclusivo Admin), `cerrar_caja` también permite al abridor original (vía Cierre Asistido) o al Admin completar el conteo tardío cuando la sesión tiene `forced_close = true AND actual_balance IS NULL`.
- **Firma de Entrada:**
  ```json
  {
    "p_session_id": "UUID (Obligatorio)",
    "p_employee_id": "UUID (Obligatorio, actor del cierre)",
    "p_actual_balance": "NUMERIC >= 0 (Monto real contado)"
  }
  ```

---

## 6. Seguridad y Permisos

1. **Aislamiento Multi-Tenant (Regla 4 `AGENTS.md`):**
   - Invocación obligatoria de `public.assert_store_access(v_session.store_id)` en toda operación de apertura, cierre y reconciliación.
2. **Control Pesimista de Concurrencia:**
   - `rpc_reconciliar_cierre_forzado` ejecuta `SELECT * FROM public.cash_sessions WHERE id = p_session_id FOR UPDATE;` para impedir dobles liquidaciones simultáneas del mismo turno caducado.
3. **Auditoría Dual y Mitigación de Llave Foránea (Deuda D-1):**
   - Para no colisionar con el constraint `fk_audit_user` en eventos batch de cierre forzado disparados por empleados sin cuenta Auth, la autoría se preserva de forma canónica en `metadata: jsonb`:
     ```json
     {
       "reason": "Shift exceeded 24 hours without manual closure",
       "opened_by_employee": "3d120d1b-...",
       "expected_balance": 250000
     }
     ```

---

## 7. Modelo de Datos Físico (Catálogo Real PostgreSQL)

El diseño opera estrictamente sobre las 6 tablas físicas verificadas en el Bloque 2:

1. **`cash_sessions` (12 columnas):**
   `id` (uuid, PK), `store_id` (uuid, FK), `opened_by` (uuid), `closed_by` (uuid), `opening_balance` (numeric), `expected_balance` (numeric), `actual_balance` (numeric), `difference` (numeric), `status` (text), `opened_at` (timestamptz), `closed_at` (timestamptz), `forced_close` (boolean).
2. **`cash_movements` (10 columnas):**
   `id` (uuid, PK), `session_id` (uuid, FK), `movement_type` (text), `amount` (numeric), `description` (text), `sale_id` (uuid), `created_at` (timestamptz), `payment_method` (text), `category` (text), `voucher_ref` (text).
3. **`daily_passes` (14 columnas):**
   `id` (uuid, PK), `employee_id` (uuid), `pass_date` (date), `status` (text), `device_fingerprint` (text), `retry_count` (integer), `requested_at` (timestamptz), `resolved_at` (timestamptz), `resolved_by` (uuid), `store_id` (uuid), `auth_user_id` (uuid), `approved_at` (timestamptz), `approved_by` (uuid), `updated_at` (timestamptz).
4. **`sales` (19 columnas):**
   `id` (uuid, PK), `store_id` (uuid), `ticket_number` (integer), `employee_id` (uuid), `client_id` (uuid), `total` (numeric), `rounding_difference` (numeric), `payment_method` (text), `amount_received` (numeric), `change_given` (numeric), `sync_status` (text), `local_id` (text), `is_voided` (boolean), `voided_by` (uuid), `void_reason` (text), `created_at` (timestamptz), `idempotency_key` (uuid), `void_session_id` (uuid), `voided_at` (timestamptz).
5. **`audit_logs` (12 columnas):**
   `id` (uuid, PK), `actor_id` (uuid), `event_type` (text), `resource_id` (text), `metadata` (jsonb), `created_at` (timestamptz), `store_id` (uuid), `severity` (text), `ip_address` (text), `reviewed_by` (uuid), `reviewed_at` (timestamptz), `review_notes` (text).
6. **`notifications` (9 columnas):**
   `id` (uuid, PK), `store_id` (uuid), `type` (text), `title` (text), `message` (text), `audience` (text), `is_read` (boolean), `created_at` (timestamptz), `metadata` (jsonb).

---

## 8. Registro de Deuda Técnica Documentada

En cumplimiento de la Regla 7 de `AGENTS.md`, se registran formalmente las simplificaciones y dependencias de base de datos diferidas:

| ID | Hallazgo / Requerimiento | Justificación / Trade-off | Condición de Revisión |
|---|---|---|---|
| **D-17-01 (D-1)** | Doble FK restrictiva en `audit_logs.actor_id` | Colisión entre `employees` y `auth.users`. Se canaliza `opened_by` dentro de `metadata` en el cierre batch para no violar `fk_audit_user`. | Consolidación del esquema de auditoría en Ola 6. |
| **D-17-02 (D-2)** | Columna física `actor_id` en `cash_movements` | La tabla posee 10 columnas en producción. La autoría se deduce de la venta (`sales.employee_id`) o sesión. | Migración DDL de trazabilidad granular en Fase 3. |
| **D-17-03 (D-6)** | Extensión de firma en `rpc_procesar_venta_v3` (`p_origin_session_id`, `p_sold_by`) | Se mantiene la versión de 8 parámetros en producción; la imputación tardía a turnos cerrados se registra transitoriamente en el cliente. | Despliegue de migración de sincronización offline en Ola 6. |
| **D-17-04 (D-7)** | Compuerta de reconciliación forzada en `abrir_caja` | Bloqueo de apertura ante sesiones con `forced_close = true AND actual_balance IS NULL` (`RECONCILIATION_REQUIRED`, `P0001`). | ✅ Resuelto y aplicado en Ola 2 (`20261119173000`). |
