# SDD-004: Control Operativo de Caja (Sesiones Multicanal)

> **Asociado a:** [FRD-004](../FRD/FRD_004_CONTROL_DE_CAJA.md), [FRD-027-02](../FRD/FRD_027_02_LIMITE_24_HORAS_CAJA.md) y Contrato Marco [SDD-003-01](./SDD_003_01_MATRIZ_PERMISOS_EMPLEADOS.md)  
> **Fase del Plan:** Ola 1 — Cimientos de Caja y Gastos (Alineación `ARQ-002` v1.4)  
> **Estado:** 🟢 Alineado a Contrato Marco `SDD-003-01` (Pendiente implementación SQL/Frontend Fase 3)  
> **Última Actualización:** 2026-11-19  

---

## 0. Contexto y Restricciones Aplicables

### 0.1 Políticas Globales Activadas (`ARQ-002` v1.4)
| Política ID | Dominio | Impacto Concreto en este SDD |
|-------------|---------|------------------------------|
| **POL-FIN-01** | Financiero | **Caja Dedicada POS y Liquidez Real:** La única caja operativa es la Caja Dedicada POS (`Saldo Esperado = Base + Ingresos - Gastos Menores - Reembolsos - Pagos Internos`). Todo pago externo se etiqueta **"pago externo / fuera de caja"** (100% Admin-only) con impacto `$0` en POS, al igual que mermas y consumos internos (`$0` en caja). |
| **POL-FIN-02** | Financiero | **Segregación de Canales (`efectivo`, `nequi`, `llave_bre`):** Se elimina `'daviplata'` y el alias legacy `'bre'`. La base inicial se asigna 100% a `efectivo`; `nequi` y `llave_bre` inician en `$0`. Prohibido compensar faltantes físicos con sobrantes digitales. |
| **POL-SEG-01** | Seguridad | **Arqueo Ciego con Cierre Asistido (3 Intentos):** Nunca se revela `expected_balance` ni `difference` antes o durante el cierre. Si hay descuadre, el servidor solo avisa que no coincide dando hasta **3 intentos**; al 3.er intento sella la sesión y emite alerta inmediata al Administrador (`notifications`). |
| **POL-SEG-02** | Seguridad | **Caducidad `+24h` y Continuidad Nocturna:** Turnos `< 24h` conservan vigencia de Pase Diario tras medianoche (`FRD-017`). Al cruzar 24h pasan a `Expirado/Bloqueado`, resolubles solo por el abridor original (Cierre Asistido) o por el Administrador vía Cierre Forzoso (sin requerir conteo físico siempre obligatorio). |
| **POL-SEG-03** | Seguridad | **Propiedad Estricta del Turno y Permisos:** Abrir exige Admin o `canOpenCloseCash`. **Cerrar está estrictamente bloqueado para cualquier empleado distinto al que abrió el turno** (`opened_by = actor_id OR is_store_admin`). Gastos menores POS están abiertos a todo usuario activo con turno abierto. |
| **POL-AUD-01 / 02 / 03** | Auditoría | **Inmutabilidad, Snapshot de Firma y Alertas:** Movimientos append-only con fotografía histórica inmutable (`actor_name`, `actor_role`; `opened_by_name`/`role`, `closed_by_name`/`role`). Descuadres al 3.er intento e intentos bloqueados de cierre ajeno generan registro en `audit_logs` y alerta en `notifications` (`audience = 'admin'`). |
| **SPEC-010 / 011** | Financiero | **Conservación Numérica y Moneda Entera:** Montos enteros COP en `NUMERIC` sin coma flotante. |

### 0.2 Contratos Vecinos que Limitan el Diseño
| SDD Origen | Restricción Inyectada | Impacto en el Control de Caja |
|------------|-----------------------|-------------------------------|
| **SDD_003_01 (Contrato Marco)** | `is_store_admin`, `assert_employee_permission`, `resolve_actor_snapshot`, Propiedad Estricta y Cierre Asistido. | Gobierna la validación centralizada de permisos, snapshot inmutable y flujo de 3 intentos en `cerrar_caja`. |
| **SDD_001 / SDD_013 / SDD_017** | Desacople Pase Diario/Caja y continuidad nocturna `< 24h`. | El cierre de caja no revoca pases diarios vigentes. Turnos `< 24h` continúan tras 00:00; al `>= 24h` pasan a `Expirado/Bloqueado`. |
| **SDD_020 (Caja Multicanal)** | Canales unificados `efectivo`, `nequi`, `llave_bre`. | Se erradica `'daviplata'` y `'bre'`; `cerrar_caja` y `rpc_cerrar_caja_multicanal` comparten semántica de Cierre Asistido. |
| **SDD_007 / 007_01 (Ventas y POS)** | Turno `open` `< 24h` y Consumo Personal `$0`. | Ventas de contado (`efectivo`, `nequi`, `llave_bre`) inyectan `'ingreso'` en `cash_movements` con firma; `fiado` y `consumo_personal` registran `$0` en caja. |
| **SDD_022 / 026 (Gastos OPEX)** | Gastos menores abiertos a todo usuario activo; 5 categorías OPEX sin `'Reembolso'`. | Cualquier empleado activo en turno abierto `< 24h` registra gastos en `Servicios`, `Nomina`, `Transporte`, `Mantenimiento` o `Insumos` con firma y sin sobregiro. |
| **SDD_006_02 (Reembolsos POS)** | Reembolso separado de OPEX, con permiso `canManageRefunds`. | Los reembolsos a clientes se ejecutan desde el POS (`rpc_procesar_reembolso_item`), validan fondos del canal y no usan la categoría OPEX `'Reembolso'`. |
| **SDD_019 (Cuentas por Pagar)** | Exclusividad Admin y `"pago externo / fuera de caja"`. | Solo el Administrador paga facturas de proveedores; si es interno debita canal de caja, si es externo registra `$0` en POS. |

### 0.3 Auditoría de BD contra Realidad (Deuda Técnica Declarada bajo Regla 7)
*Evidencia de esquema obtenida de Supabase Producción (`ihtjocmhzuliwwvdzfnz`) mediante consultas a `information_schema` y `pg_proc`:*

- **Tabla `cash_sessions`**: Verificada físicamente con las columnas `id` (uuid), `store_id` (uuid), `opened_by` (uuid), `closed_by` (uuid), `opening_balance` (numeric), `expected_balance` (numeric), `actual_balance` (numeric), `difference` (numeric), `status` (text), `opened_at` (timestamptz), `closed_at` (timestamptz) y `forced_close` (boolean).
- **Tabla `cash_movements`**: Verificada físicamente con las columnas `id` (uuid), `session_id` (uuid), `movement_type` (text), `amount` (numeric), `description` (text, NOT NULL), `sale_id` (uuid) y `created_at` (timestamptz).
- **Restricciones en `cash_movements`**: Verificadas restricciones CHECK físicas para `movement_type IN ('ingreso', 'gasto', 'pago_proveedor')` y `amount > 0`.

| # | Hallazgo / Componente | Brecha Real Detectada | Solución Normativa y Trade-off (Regla 7) | Condición de Revisión Futura |
|---|-----------------------|-----------------------|------------------------------------------|------------------------------|
| **H-1** | 🔴 **Ausencia de tabla `cash_session_balances`** | En producción no existe la tabla `cash_session_balances` ni la columna `payment_method` en `cash_movements`. La base almacena balances monolíticos. | **Decisión:** Mantener la compatibilidad con el esquema físico actual mediante las funciones escalares `abrir_caja` y `cerrar_caja`, proyectando el estándar multicanal de `SDD_020` como modelo destino. | Despliegue formal de la migración `20260727000000_multichannel_schema.sql` en producción. |
| **H-2** | 🔴 **Trigger anacrónico de revocación de pases** | Existe activado en BD el trigger `trg_expire_passes_on_cash_close` que ejecuta `expire_daily_passes()`, expirando pases en `daily_passes` al cerrar caja. | **Decisión:** Desacoplar normativamente el cierre de caja de los pases según FRD-001 v3. Registrar la eliminación del trigger como deuda técnica crítica de base de datos. | Ejecución de migración DDL: `DROP TRIGGER IF EXISTS trg_expire_passes_on_cash_close ON public.cash_sessions;`. |
| **H-3** | 🔴 **Columnas `payment_method` y `category` ausentes** | `cash_movements` no posee columnas para canal ni categoría OPEX en la base física. Solo dispone de `description (text NOT NULL)`. | **Decisión:** Parche transitorio: los RPCs exigen `p_category` obligatorio y lo concatenan en `description` como `[CATEGORIA] Motivo`. Los canales de venta se auditan vía join con `sales.payment_method`. | Migración DDL agregando `payment_method TEXT` y `category TEXT` a `cash_movements`. |
| **H-4** | 🟡 **Nulabilidad estricta de `description`** | En BD real, `cash_movements.description` tiene restricción `is_nullable = 'NO'`. En borradores preliminares figuraba como opcional. | **Decisión:** Rectificar el contrato y diccionario de datos: `description` es estrictamente obligatoria (longitud mínima 3 caracteres). | Resuelto en esta especificación. |
| **H-5** | 🔴 **Omisión de `pago_proveedor` en egresos legacy** | Las funciones legacy `cerrar_caja` y `get_history_caja` en BD calculan egresos filtrando únicamente `movement_type = 'gasto'`, ignorando `'pago_proveedor'`. | **Decisión:** Armonizar la especificación del cálculo de saldo esperado a: `opening_balance + ingresos - (gastos + pagos_proveedor)` para evitar falsos sobrantes al cerrar. | Despliegue del parche SQL que actualice `cerrar_caja` y `get_history_caja` en producción. |
| **H-6** | 🔴 **Seguridad ausente en RPCs legacy de BD** | Las funciones `abrir_caja` y `cerrar_caja` existentes en producción no ejecutan `assert_store_access`. | **Decisión:** Este SDD prescribe la incorporación obligatoria de `assert_store_access(p_store_id)` como instrucción #1. | Despliegue de las nuevas versiones securizadas de RPCs. |
| **H-7** | 🟡 **Fórmula invertida en legacy** | La función `cerrar_caja` en producción calcula `difference := expected - actual`. | **Decisión:** Estandarizar al criterio contable universal `difference := actual - expected` (positivo = sobrante, negativo = faltante). | Despliegue de la refactorización de `cerrar_caja`. |

---

## 1. Glosario Local

- **Sesión de Caja (`cash_sessions`):** Intervalo de tiempo transaccional delimitado entre una apertura y un cierre para una tienda específica.
- **Turno Activo:** Sesión en estado `open` con antigüedad menor a 24 horas.
- **Arqueo Ciego:** Mecanismo de control donde el usuario reporta el dinero real contado en mano sin conocer previamente el cálculo del saldo esperado generado por el servidor.
- **Base de Apertura (Fondo de Cambio):** Monto inicial en efectivo físico colocado en la gaveta. Se asigna exclusivamente al canal Efectivo.
- **Categoría OPEX:** Clasificación contable del gasto operativo (`Servicios`, `Nomina`, `Transporte`, `Mantenimiento`, `Insumos` — excluyendo `'Reembolso'`).
- **Bitácora Forense de Caja (`audit_caja`):** Registro inmutable generado automáticamente por triggers (`fn_audit_cash_opened`, `fn_audit_cash_closed`) que asienta marcas forenses de apertura y cierre con metadatos de saldos.
- **Turno Olvidado / Caducado:** Sesión de caja abierta cuya antigüedad supera las 24 horas (`opened_at < NOW() - INTERVAL '24 hours'`), requiriendo cierre forzado antes de permitir nuevas ventas.

---

## 2. Diagramas de Secuencia

### 2.1 Flujo de Apertura de Turno Regular
```mermaid
sequenceDiagram
    participant U as Empleado / Admin
    participant S as Servidor / RPC (abrir_caja)
    participant SEC as Seguridad Centralizada
    participant DB as Base de Datos (cash_sessions)
    participant AUD as Trigger (audit_caja)

    U->>S: Solicita apertura (p_store_id, p_employee_id, p_opening_balance)
    S->>SEC: assert_store_access(p_store_id)
    SEC-->>S: Acceso Válido
    S->>SEC: assert_employee_permission(p_store_id, 'canOpenCloseCash')
    SEC-->>S: Permiso Válido (o PERMISSION_DENIED 42501)
    S->>SEC: resolve_actor_snapshot(p_store_id)
    SEC-->>S: v_actor_id, v_actor_name, v_actor_role (ignora p_employee_id)
    S->>DB: SELECT id FROM cash_sessions WHERE store_id = p_store_id AND forced_close = true AND actual_balance IS NULL
    alt Existe sesión forzada sin conciliar (actual_balance IS NULL)
        S-->>U: Error: RECONCILIATION_REQUIRED (P0001)
    else Sin bloqueo D-7
        S->>DB: SELECT id FROM cash_sessions WHERE store_id = p_store_id AND status = 'open' FOR UPDATE
        alt Ya existe sesión abierta
            S-->>U: Error: CASH_ALREADY_OPEN (P0001)
        else No existe sesión abierta
            S->>DB: INSERT INTO cash_sessions (store_id, opened_by, opening_balance, status='open', opened_by_name, opened_by_role, closing_attempts=0, forced_close=false, forced_close_without_count=false)
            DB->>AUD: trg_audit_cash_opened -> fn_audit_cash_opened()
            AUD->>AUD: INSERT INTO audit_caja (APERTURA, metadata.initial_amount)
            DB-->>S: session_id
            S-->>U: Éxito: { success, session_id, status: 'open', opening_balance, opened_by, opened_by_name, opened_by_role, opened_at }
        end
    end
```

### 2.2 Flujo de Cierre de Turno y Arqueo Ciego
```mermaid
sequenceDiagram
    participant U as Empleado / Admin
    participant S as Servidor / RPC (cerrar_caja)
    participant SEC as Seguridad Centralizada
    participant DB as Base de Datos
    participant AUD as Trigger (audit_caja)

    U->>S: Envía conteo real físico en mano (p_session_id, p_actual_balance)
    S->>DB: SELECT * FROM cash_sessions WHERE id = p_session_id FOR UPDATE
    alt Sesión no existe
        S-->>U: Error: SESSION_NOT_FOUND
    else Sesión ya cerrada
        S-->>U: Error: ALREADY_CLOSED
    else Sesión válida en estado 'open'
        S->>SEC: assert_store_access(v_session.store_id)
        S->>SEC: assert_employee_permission(v_session.store_id, 'canOpenCloseCash')
        S->>SEC: resolve_actor_snapshot(v_session.store_id)
        SEC-->>S: v_actor_id, v_is_admin
        alt NOT v_is_admin AND v_session.opened_by IS DISTINCT FROM v_actor_id
            S-->>U: Error: SHIFT_OWNERSHIP_VIOLATION (42501)
        end
        Note over S,DB: Propiedad estricta (POL-SEG-03): solo el abridor (opened_by = actor_id) o un Admin (is_store_admin) puede cerrar el turno
        S->>DB: SUM(amount) WHERE movement_type = 'ingreso' -> v_ingresos
        S->>DB: SUM(amount) WHERE movement_type IN ('gasto', 'pago_proveedor', 'reembolso') -> v_egresos
        S->>S: v_expected := opening_balance + v_ingresos - v_egresos
        S->>S: v_difference := p_actual_balance - v_expected
        S->>DB: UPDATE cash_sessions SET closed_by = v_closing_employee_id, expected_balance = v_expected, actual_balance = p_actual_balance, difference = v_difference, status = 'closed', closed_at = NOW()
        DB->>AUD: trg_audit_cash_closed -> fn_audit_cash_closed()
        AUD->>AUD: INSERT INTO audit_caja (CIERRE, final_amount, difference)
        Note over S,DB: Pases diarios (daily_passes) PERMANECEN ACTIVOS (Desacople FRD-001 v3)
        alt v_is_admin
            S-->>U: Éxito (Admin): { session_id, status: 'closed', sealed_with_alert, closing_attempts, closed_at, closed_by_name, closed_by_role, expected_efectivo, actual_efectivo, difference, digital_summary }
        else Empleado (Ciego)
            S-->>U: Éxito (Cajero): { session_id, status: 'closed', sealed_with_alert, closing_attempts, closed_at, closed_by_name, closed_by_role }
        end
    end
```

### 2.3 Flujo de Registro de Gasto OPEX Inmediato
```mermaid
sequenceDiagram
    participant U as Administrador / Dueño
    participant S as Servidor / RPC (rpc_registrar_gasto_v2)
    participant SEC as Seguridad Centralizada
    participant DB as Base de Datos (cash_movements)

    U->>S: POST (p_session_id, p_amount, p_payment_method, p_category, p_description, p_voucher_ref?)
    S->>S: Valida parámetros (22023: INVALID_AMOUNT, INVALID_PAYMENT_METHOD, INVALID_OPEX_CATEGORY, EMPTY_DESCRIPTION)
    S->>DB: SELECT * FROM cash_sessions WHERE id = p_session_id FOR UPDATE
    alt Sesión no existe
        S-->>U: Error: NO_OPEN_SESSION (P0002)
    else Sesión existe
        S->>SEC: assert_store_access(v_session.store_id)
        S->>SEC: assert_store_admin(v_session.store_id) [o ADMIN_ONLY_ACTION 42501]
        alt Sesión cerrada (status <> 'open')
            S-->>U: Error: NO_OPEN_SESSION (P0001)
        else Antigüedad > 24 horas
            S-->>U: Error: SHIFT_EXPIRED_24H (P0001)
        else Sesión válida abierta
            S->>S: Valida fondos suficientes en canal (efectivo incluye opening_balance; digitales solo ingresos - egresos)
            alt Saldo disponible < p_amount
                S-->>U: Error: INSUFFICIENT_CHANNEL_FUNDS (P0001)
            else Fondos suficientes
                S->>SEC: resolve_actor_snapshot(v_session.store_id)
                S->>DB: INSERT INTO cash_movements (..., description = TRIM(p_description), voucher_ref = NULLIF(TRIM(p_voucher_ref), ''), actor_id, actor_name, actor_role)
                DB-->>S: movement_id
                S-->>U: Éxito: { movement_id, session_id, amount, payment_method, category, description, voucher_ref, movement_type, remaining_channel_balance, actor_name, actor_role, created_at }
            end
        end
    end
```

### 2.4 Flujo de Caducidad y Reconciliación Forzada (> 24 Horas)
```mermaid
sequenceDiagram
    participant Cron as Tarea de Sistema / Cron
    participant Admin as Administrador
    participant S as Servidor / RPCs
    participant DB as cash_sessions

    Cron->>S: rpc_check_and_force_close_shifts()
    S->>DB: SELECT id FROM cash_sessions WHERE status = 'open' AND opened_at < NOW() - INTERVAL '24h'
    S->>DB: UPDATE cash_sessions SET status = 'closed', forced_close = true, closed_at = NOW()
    Note over S,DB: Bloqueo de POS activado para la tienda
    Admin->>S: Inicia jornada y detecta alerta de turno caducado
    Admin->>S: rpc_reconciliar_cierre_forzado(p_session_id, p_actual_balance)
    S->>S: assert_store_access(store_id)
    S->>DB: UPDATE cash_sessions SET actual_balance = p_actual_balance, difference = p_actual_balance - expected_balance
    S-->>Admin: Turno regularizado; habilitada la apertura de un nuevo turno
```

---

## 3. Diagramas de Estado

```mermaid
stateDiagram-v2
    [*] --> Cerrada : Estado inicial del sistema
    Cerrada --> Abierta : abrir_caja / rpc_abrir_caja_multicanal (Base en Efectivo, Digitales $0)
    Abierta --> Abierta : Ventas (+) / Gastos OPEX (-) / Pagos Proveedor (-)
    Abierta --> Cerrada : cerrar_caja / rpc_cerrar_caja_multicanal (Arqueo Ciego Regular)
    Abierta --> Caducada_Forzada : Antigüedad > 24 horas (rpc_check_and_force_close_shifts)
    Caducada_Forzada --> Cerrada : rpc_reconciliar_cierre_forzado (Conteo real y auditoría)
    Cerrada --> [*]
```

---

## 4. Especificación Detallada de Casos de Uso (Conforme a FRD-004)

### Caso A: Apertura de Turno Regular
- **Actor:** Administrador o empleado con permiso para abrir y cerrar caja (`permissions->>'canOpenCloseCash' = 'true'`).
- **Precondición:** Caja cerrada para la tienda, pase diario aprobado (`daily_passes.status = 'approved'`).
- **Flujo Principal:**
  1. El usuario ingresa al módulo de control de caja.
  2. El sistema verifica permisos y confirma que no existe otra sesión abierta para la tienda.
  3. Muestra la interfaz de "Apertura de Turno".
  4. El usuario ingresa el monto base de efectivo (fondo de cambio físico en gaveta). Este monto se asigna al canal EFECTIVO. Los canales digitales (Nequi, Llave BRE) inician automáticamente con base $0.
  5. El usuario confirma la apertura.
  6. El sistema crea la sesión con estado `open`, registra marca forense en `audit_caja` y habilita el terminal POS.
- **Flujo Alternativo:** Si ya existe un turno abierto, el sistema rechaza la operación con código `CASH_ALREADY_OPEN`.
- **Postcondición:** Turno activo registrado; operaciones de venta habilitadas.

### Caso B: Cierre de Turno y Arqueo Ciego
- **Actor:** Administrador (`is_store_admin`) o empleado con permiso `canOpenCloseCash` (`assert_employee_permission(v_session.store_id, 'canOpenCloseCash')`). Si el actor no es administrador, **solo quien abrió el turno** (`opened_by = actor_id`) puede cerrarlo; de lo contrario se rechaza con `SHIFT_OWNERSHIP_VIOLATION` (`42501`).
- **Precondición:** Turno de caja en estado `open`.
- **Flujo Principal:**
  1. El usuario selecciona la acción "Cerrar Turno".
  2. El sistema solicita el conteo de dinero físico (Arqueo Ciego), sin revelar el saldo esperado.
  3. El usuario realiza el conteo físico e ingresa el dinero real que tiene en mano.
  4. El usuario pulsa "Confirmar Cierre".
  5. El sistema cierra la sesión, calcula el saldo esperado (`Base + Ingresos - Egresos`), calcula la diferencia (`actual - expected`) y sella la sesión con estado `closed`.
  6. El sistema genera el registro forense en `audit_caja`.
- **Flujo Alternativo:** Si la sesión ya fue cerrada previamente, el sistema rechaza con código `ALREADY_CLOSED`.
- **Postcondición:** Caja cerrada, operaciones monetarias y POS bloqueados. Los pases diarios del personal permanecen vigentes sin alteración de expiración según FRD-001 v3.

### Caso C: Registro de Gasto OPEX Inmediato
- **Actor:** Empleado con sesión activa en el sistema.
- **Precondición:** Turno de caja en estado `open` con antigüedad menor a 24 horas.
- **Flujo Principal:**
  1. El usuario desembolsa dinero de la gaveta o canal digital para cubrir una necesidad operativa.
  2. Ingresa a la interfaz de gastos operativos.
  3. Digita el monto, selecciona el canal de egreso, selecciona la categoría OPEX y añade una descripción descriptiva obligatoria (>= 3 caracteres).
  4. El sistema valida fondos suficientes en el canal para evitar sobregiro, registra el egreso en `cash_movements` con tipo `'gasto'` y reduce el saldo esperado inmediatamente.
- **Flujo Alternativo:** Fondos insuficientes en el canal seleccionado. El servidor aborta con código `INSUFFICIENT_CHANNEL_FUNDS`.
- **Postcondición:** Movimiento inmutable registrado; saldo esperado actualizado en tiempo real.

### Caso D: Recuperación de Turno Olvidado (> 24 Horas)
- **Actor:** Administrador o empleado al iniciar jornada laboral.
- **Precondición:** Existe un turno abierto con antigüedad superior a 24 horas (`opened_at < NOW() - INTERVAL '24 hours'`).
- **Flujo Principal:**
  1. El usuario inicia sesión en la tienda.
  2. El sistema detecta que el turno anterior no fue cerrado y superó el límite de 24 horas.
  3. Muestra una alerta bloqueante: "Turno anterior no cerrado".
  4. El sistema redirige forzosamente a la pantalla de Cierre de Caja y bloquea el POS.
  5. El usuario realiza el conteo del dinero actual (real).
  6. El usuario confirma el cierre forzado mediante `rpc_reconciliar_cierre_forzado`.
  7. El sistema cierra y regulariza el turno caducado registrando `forced_close = true`.
  8. El sistema libera el bloqueo y permite la apertura de un nuevo turno para el día corriente.
- **Flujo Alternativo:** Ninguno.
- **Postcondición:** Turno caducado archivado; sistema listo para operar normalmente.

---

## 5. Contrato de Interfaz

### 5.1 Operación Escalar: `abrir_caja` (Capa de Compatibilidad Física)
- **Tipo:** RPC Postgres / Acción (WRITE)
- **Firma SQL:** `public.abrir_caja(p_store_id uuid, p_employee_id uuid, p_opening_balance numeric) RETURNS json`
- **Seguridad y Privilegios de Ejecución:** `SECURITY DEFINER` con `SET search_path TO 'public', 'pg_temp'`. Ejecución (`GRANT EXECUTE`) exclusiva para `authenticated` y `service_role`, con `PUBLIC` y `anon` revocados (`SQLSTATE 42501`).
- **Entradas:**
  ```json
  {
    "p_store_id": "UUID (Obligatorio)",
    "p_employee_id": "UUID (Requerido en firma SQL sin DEFAULT NULL; su valor es ignorado en ejecución por seguridad contra suplantación, resolviendo siempre al actor desde resolve_actor_snapshot(p_store_id) / auth.uid())",
    "p_opening_balance": "NUMERIC >= 0 (Obligatorio, asignado a Efectivo; 0 es válido)"
  }
  ```
- **Salida Exitosa:**
  ```json
  {
    "success": true,
    "session_id": "UUID",
    "status": "open",
    "opening_balance": 50000.00,
    "opened_by": "UUID",
    "opened_by_name": "Laura Cajera",
    "opened_by_role": "employee",
    "opened_at": "2026-10-17T08:00:00Z"
  }
  ```
  - **Estado inicial en `cash_sessions` y `audit_caja`:** Inserta en `cash_sessions` con `closing_attempts = 0`, `forced_close = false`, `forced_close_without_count = false`, y `expected_balance`, `actual_balance`, `difference` en `NULL`. El trigger `fn_audit_cash_opened` registra en `audit_caja` el evento de apertura con `metadata.initial_amount = p_opening_balance`.
- **Catálogo de Errores:**
  | Código de Error | Causa | Mensaje Técnico |
  |-----------------|-------|-----------------|
  | `STORE_ACCESS_DENIED` | Usuario no pertenece a la tienda (`SQLSTATE 42501`) | El usuario no tiene acceso a esta tienda |
  | `PERMISSION_DENIED` | Usuario sin permiso `canOpenCloseCash` ni rol admin (`SQLSTATE 42501`) | No tiene permiso para abrir o cerrar caja |
  | `INVALID_OPENING_AMOUNT` | Monto `NULL` o menor a cero (`SQLSTATE 22023`; `0` es válido) | El valor de apertura debe ser mayor o igual a cero |
  | `RECONCILIATION_REQUIRED` | Existe sesión previa en la tienda con `forced_close = true AND actual_balance IS NULL` (`SQLSTATE P0001`; evaluado antes que `CASH_ALREADY_OPEN`) | Debe reconciliar el cierre forzado pendiente antes de abrir una nueva caja |
  | `CASH_ALREADY_OPEN` | Ya existe una caja abierta para la tienda (`SQLSTATE P0001`) | Ya existe una caja abierta |
- **Invariantes de Ejecución:**
  - **Unicidad por tienda:** Protegida por `idx_cash_sessions_one_open` (solo una sesión en `status = 'open'` por `store_id`).
  - **Aislamiento multi-tenant y reconciliación:** Una sesión con `forced_close = true` en otra tienda no bloquea la apertura; tampoco bloquea si la sesión forzada de la misma tienda ya tiene `actual_balance IS NOT NULL`.
  - **Tablas intactas:** `cash_movements`, `sales`, `products`, `inventory_batches`, `clients`, `audit_logs`.
  - **Rollback atómico limpio:** Ante cualquier rechazo, se insertan `0` filas en `cash_sessions` y `audit_caja`.

### 5.2 Operación Escalar: `cerrar_caja` (Capa de Compatibilidad Física)
- **Tipo:** RPC Postgres / Acción (WRITE)
- **Seguridad y Privilegios de Ejecución:** `SECURITY DEFINER` con `SET search_path TO 'public', 'pg_temp'`. Ejecución (`GRANT EXECUTE`) exclusiva para `authenticated` y `service_role`, con `PUBLIC` y `anon` revocados (`SQLSTATE 42501` — `PERM_ANON_DENIED`).
- **Entradas:**
  ```json
  {
    "p_session_id": "UUID (Obligatorio)",
    "p_actual_balance": "NUMERIC >= 0 (Obligatorio, dinero real contado en mano)",
    "p_employee_id": "UUID (Opcional heredado, DEFAULT NULL — ignorado por el servidor por seguridad contra suplantación; el actor se resuelve siempre desde auth.uid())",
    "p_declared_nequi": "NUMERIC >= 0 (Opcional, DEFAULT 0, no bloqueante; el arqueo y difference evalúan solo efectivo)",
    "p_declared_llave_bre": "NUMERIC >= 0 (Opcional, DEFAULT 0, no bloqueante; el arqueo y difference evalúan solo efectivo)"
  }
  ```
- **Salida Exitosa — Cajero (Ciego / Sellado Blindado):**
  ```json
  {
    "success": true,
    "data": {
      "session_id": "UUID",
      "status": "closed",
      "sealed_with_alert": false,
      "closing_attempts": 1,
      "closed_at": "2026-10-17T22:00:00Z",
      "closed_by_name": "Laura Cajera",
      "closed_by_role": "employee"
    }
  }
  ```
- **Salida Exitosa — Administrador (Resumen Completo):**
  Agrega a la estructura base los campos financieros y el desglose digital:
  ```json
  {
    "success": true,
    "data": {
      "session_id": "UUID",
      "status": "closed",
      "sealed_with_alert": false,
      "closing_attempts": 1,
      "closed_at": "2026-10-17T22:00:00Z",
      "closed_by_name": "Carlos Admin",
      "closed_by_role": "owner",
      "expected_efectivo": 250000,
      "actual_efectivo": 250000,
      "difference": 0,
      "digital_summary": {
        "nequi": 45000,
        "llave_bre": 30000
      }
    }
  }
  ```
- **Respuesta de Reintento — Cierre Asistido (`COUNT_MISMATCH_RETRY`, Intentos 1 y 2 para Empleado):**
  Si el empleado declara un efectivo fuera del margen `P_MARGEN_DESCUADRE_EFECTIVO` en los intentos 1 o 2, el servidor mantiene `status = 'open'`, incrementa `closing_attempts`, **nunca revela** `expected_balance` ni `difference`, y retorna:
  ```json
  {
    "success": false,
    "code": "COUNT_MISMATCH_RETRY",
    "attempts_used": 1,
    "attempts_remaining": 2,
    "message": "El conteo de efectivo no coincide con el registro del turno. Revisa y vuelve a intentar."
  }
  ```
  - **Sellado al 3.er Intento con Descuadre:** Al 3.er intento (`closing_attempts = 3`) con descuadre, el servidor sella la sesión (`status = 'closed'`, `sealed_with_alert: true`), registra el evento `'CASH_DISCREPANCY_ALERT'` en `audit_logs` y emite notificación inmediata en `notifications` (`audience = 'admin'`).
- **Catálogo de Errores:**
  | Código de Error | Causa | Mensaje Técnico |
  |-----------------|-------|-----------------|
  | `STORE_ACCESS_DENIED` | Usuario no pertenece a la tienda | El usuario no tiene acceso a esta tienda |
  | `SESSION_NOT_FOUND` | `session_id` inexistente | Sesión no encontrada |
  | `ALREADY_CLOSED` | La sesión ya fue cerrada previamente (excepción: permite cierre tardío si `forced_close = true AND actual_balance IS NULL`) | La caja ya está cerrada |
  | `INVALID_BALANCE` | Monto real reportado es `NULL` o negativo (`SQLSTATE 22023`) | El balance real no puede ser nulo ni negativo |
  | `PERMISSION_DENIED` | Usuario sin permiso `canOpenCloseCash` (`SQLSTATE 42501`) | No tiene permiso para abrir o cerrar caja |
  | `SHIFT_OWNERSHIP_VIOLATION` | Empleado distinto al abridor original intenta cerrar el turno (`SQLSTATE 42501`) | Solo quien abrió el turno o un administrador puede cerrarlo |
  | `SYSTEM_PARAMETER_MISSING` | Falta o es negativo el parámetro global `P_MARGEN_DESCUADRE_EFECTIVO` en `system_parameters` (`SQLSTATE P0002`) | Parámetro de sistema `P_MARGEN_DESCUADRE_EFECTIVO` faltante o inválido |
- **Invariante de Tablas Afectadas e Intactas (`INV_UNTOUCHED_TABLES`):**
  - **Tablas modificadas:** `cash_sessions` (y `audit_logs` / `notifications` únicamente al 3.er intento con descuadre).
  - **Tablas intactas (solo lectura o sin acceso):** `sales`, `cash_movements`, `products`, `inventory_batches`, `clients`.

### 5.3 Operación: `rpc_registrar_gasto_v2`
- **Tipo:** RPC Postgres / Acción (WRITE)
- **Firma SQL:** `public.rpc_registrar_gasto_v2(p_session_id uuid, p_amount numeric, p_payment_method text, p_category text, p_description text, p_voucher_ref text DEFAULT NULL::text) RETURNS jsonb`
- **Seguridad y Privilegios de Ejecución:** `SECURITY DEFINER` con `SET search_path = public, pg_temp`. Ejecución (`GRANT EXECUTE`) exclusiva para `authenticated` y `service_role`, con `PUBLIC` y `anon` revocados (`SQLSTATE 42501`). Exige `assert_store_access(v_session.store_id)` y `assert_store_admin(v_session.store_id)` (100% exclusivo Administrador/Dueño; cualquier empleado, incluso con `canOpenCloseCash` y pase diario, es rechazado con `ADMIN_ONLY_ACTION`).
- **Entradas:**
  ```json
  {
    "p_session_id": "UUID (Obligatorio)",
    "p_amount": "NUMERIC > 0 (Obligatorio, no nulo)",
    "p_payment_method": "TEXT (Obligatorio: 'efectivo', 'nequi', 'llave_bre')",
    "p_category": "TEXT (Obligatorio: 'Servicios', 'Nomina', 'Transporte', 'Mantenimiento', 'Insumos')",
    "p_description": "TEXT (Obligatorio, longitud >= 3 tras TRIM; se persiste limpia sin prefijos entre corchetes)",
    "p_voucher_ref": "TEXT (Opcional, DEFAULT NULL::text en todos los canales y montos)"
  }
  ```
- **Orden Real de Validación en Servidor:**
  1. Parámetros (`22023`): `INVALID_AMOUNT` -> `INVALID_PAYMENT_METHOD` -> `INVALID_OPEX_CATEGORY` -> `EMPTY_DESCRIPTION`.
  2. Sesión (`P0002`): `SELECT ... FOR UPDATE`; si no existe -> `NO_OPEN_SESSION (P0002)`.
  3. Seguridad (`42501`): `assert_store_access` (`STORE_ACCESS_DENIED`) -> `assert_store_admin` (`ADMIN_ONLY_ACTION`).
  4. Estado (`P0001`): `status <> 'open'` -> `NO_OPEN_SESSION (P0001)`.
  5. Vigencia (`P0001`): `NOW() - opened_at > INTERVAL '24 hours'` -> `SHIFT_EXPIRED_24H (P0001)`.
  6. Liquidez por canal (`P0001`): en `'efectivo'` = `opening_balance + ingresos - egresos`; en `'nequi'` / `'llave_bre'` = `ingresos - egresos`. Si `p_amount > v_available` -> `INSUFFICIENT_CHANNEL_FUNDS (P0001)`.
- **Salida Exitosa:**
  ```json
  {
    "success": true,
    "data": {
      "movement_id": "UUID",
      "session_id": "UUID",
      "amount": 25000.00,
      "payment_method": "efectivo",
      "category": "Servicios",
      "description": "Pago recibo de energía",
      "voucher_ref": null,
      "movement_type": "gasto",
      "remaining_channel_balance": 75000.00,
      "actor_name": "Carlos Admin",
      "actor_role": "owner",
      "created_at": "TIMESTAMPTZ"
    }
  }
  ```
- **Invariantes Contables y Transaccionales:**
  - **Tablas intactas (variación `0`):** `cash_sessions.opening_balance`, `sales`, `products`, `inventory_batches` y `clients`.
  - **Rollback atómico limpio:** `EXCEPTION WHEN OTHERS THEN RAISE` garantiza `0` filas insertadas en `cash_movements` y `0` cambios de saldo ante cualquier rechazo.
- **Catálogo de Errores (Armonizado con SDD_022 y SDD_026):**
  | Código de Error | Causa | Mensaje Técnico |
  |-----------------|-------|-----------------|
  | `STORE_ACCESS_DENIED` | Usuario no pertenece a la tienda (`SQLSTATE 42501`) | El usuario no tiene acceso a esta tienda |
  | `ADMIN_ONLY_ACTION` | Usuario no es Administrador/Dueño (`SQLSTATE 42501`, incluye empleados con `canOpenCloseCash`) | Acción exclusiva del Administrador |
  | `NO_OPEN_SESSION` | Sesión no existe (`SQLSTATE P0002`) o está cerrada (`SQLSTATE P0001`) | No existe una sesión de caja abierta para registrar el gasto |
  | `SHIFT_EXPIRED_24H` | Antigüedad mayor a 24 horas (`SQLSTATE P0001`) | El turno de caja superó el límite de 24 horas y pasó a Expirado/Bloqueado |
  | `INSUFFICIENT_CHANNEL_FUNDS` | Saldo menor al monto en el canal seleccionado (`SQLSTATE P0001`) | Fondos insuficientes en el canal seleccionado |
  | `INVALID_PAYMENT_METHOD` | Canal distinto de `'efectivo'`, `'nequi'`, `'llave_bre'` (`SQLSTATE 22023`) | Canal de pago no válido |
  | `INVALID_OPEX_CATEGORY` | Categoría fuera del catálogo cerrado de 5 valores (`SQLSTATE 22023`) | Categoría de gasto no permitida |
  | `EMPTY_DESCRIPTION` | Motivo nulo o menor a 3 caracteres tras `TRIM` (`SQLSTATE 22023`) | Debe ingresar una descripción con al menos 3 caracteres |
  | `INVALID_AMOUNT` | Monto nulo o menor o igual a cero (`SQLSTATE 22023`) | El monto del gasto debe ser estrictamente positivo |

### 5.4 Dualidad Normativa Multicanal (SDD_020)
Cuando la migración multicanal `20260727000000_multichannel_schema.sql` esté aplicada en producción, las operaciones de apertura y cierre escalares son sucedidas por las operaciones granulares definidas en `SDD_020`:
- `rpc_abrir_caja_multicanal(p_store_id, p_opening_cash)`
- `rpc_cerrar_caja_multicanal(p_session_id, p_balances: [{ payment_method, actual_amount }])`

---

## 6. Análisis de Seguridad

- **Funciones Centralizadas de Autorización:**
  Toda mutación de caja (apertura, cierre, conciliación o registro de gastos) debe invocar obligatoriamente como primera instrucción la función centralizada `assert_store_access(v_store_id)` para garantizar el aislamiento multi-tenant y verificar los permisos del usuario en la tienda.
- **Resolución Autorizada de Empleado (Anti-Suplantación):**
  Para evitar que un cajero suplante a otro pasando un identificador de empleado adulterado desde el cliente, la identidad del responsable de la apertura, cierre o gasto se resuelve autoritativamente en servidor mediante `resolve_actor_snapshot(v_store_id)` (ignorando parámetros heredados como `p_employee_id`), exigiendo además `assert_store_admin(v_store_id)` para gastos OPEX (`rpc_registrar_gasto_v2`) y `assert_employee_permission(v_store_id, 'canOpenCloseCash')` para apertura y cierre. En caso de tratarse de un administrador autenticado sin registro directo en empleados, la identidad se resuelve mediante `auth.uid()` validado contra `admin_profiles`.
- **Políticas RLS Estandarizadas:**
  Las consultas directas sobre `cash_sessions`, `cash_movements` y `audit_caja` implementan políticas de seguridad por fila (RLS) que aíslan estrictamente los registros empleando la función centralizada `get_current_store_id()`.
- **Bloqueo RLS de Escritura Directa:**
  Las tablas `cash_sessions` y `cash_movements` prohíben operaciones de `INSERT` o `UPDATE` directas desde clientes PostgREST anónimos o autenticados sin privilegios; toda alteración del estado transaccional se gestiona exclusivamente a través de funciones RPC definidas con `SECURITY DEFINER`.
- **Privilegios Base de Tabla:**
  Se garantiza el otorgamiento explícito de privilegios completos de acceso conforme a la Regla 8 (`GRANT ALL ON TABLE ... TO anon, authenticated, service_role`) sobre todas las tablas de caja para prevenir errores 42501 (Permission Denied) en tiempo de ejecución.
- **Bitácora Forense Automática:**
  Los triggers automáticos `trg_audit_cash_opened` y `trg_audit_cash_closed` asientan copias inmutables de los eventos de apertura y cierre en `audit_caja`, registrando marcas forenses con metadatos de saldos, diferencias y actor responsable.

---

## 7. Modelo de Datos Lógico

```mermaid
erDiagram
    stores ||--o{ cash_sessions : "tiene"
    cash_sessions ||--o{ cash_movements : "registra"
    cash_sessions ||--o{ audit_caja : "genera bitacora"
    cash_sessions ||--o{ sales : "contiene"
    sales ||--o{ cash_movements : "imputa"

    cash_sessions {
        uuid id PK
        uuid store_id FK
        uuid opened_by FK
        uuid closed_by FK
        numeric opening_balance
        numeric expected_balance
        numeric actual_balance
        numeric difference
        text status
        boolean forced_close
        timestamptz opened_at
        timestamptz closed_at
    }

    cash_movements {
        uuid id PK
        uuid session_id FK
        uuid sale_id FK
        text movement_type
        numeric amount
        text description
        timestamptz created_at
    }

    audit_caja {
        uuid id PK
        uuid session_id FK
        uuid store_id FK
        text event_type
        uuid actor_id FK
        jsonb metadata
        timestamptz created_at
    }
```

### Diccionario de Campos Verificados en Base de Datos Real
| Tabla | Columna | Tipo Físico | Nullable | Verificado en BD | Descripción |
|-------|---------|-------------|----------|------------------|-------------|
| `cash_sessions` | `id` | UUID | NO | ✅ Sí | Identificador único de la sesión |
| `cash_sessions` | `store_id` | UUID | NO | ✅ Sí | Tienda propietaria de la sesión |
| `cash_sessions` | `opened_by` | UUID | NO | ✅ Sí | Empleado o Admin que abrió el turno |
| `cash_sessions` | `closed_by` | UUID | SÍ | ✅ Sí | Empleado o Admin que cerró el turno |
| `cash_sessions` | `opening_balance` | NUMERIC | NO | ✅ Sí | Base inicial en Efectivo |
| `cash_sessions` | `expected_balance` | NUMERIC | SÍ | ✅ Sí | Saldo calculado por el sistema al cierre |
| `cash_sessions` | `actual_balance` | NUMERIC | SÍ | ✅ Sí | Dinero físico contado y declarado |
| `cash_sessions` | `difference` | NUMERIC | SÍ | ✅ Sí | Descuadre (`actual - expected`) |
| `cash_sessions` | `status` | TEXT | NO | ✅ Sí | Estado: `'open'` o `'closed'` |
| `cash_sessions` | `opened_at` | TIMESTAMPTZ | NO | ✅ Sí | Marca de tiempo de apertura |
| `cash_sessions` | `closed_at` | TIMESTAMPTZ | SÍ | ✅ Sí | Marca de tiempo de cierre |
| `cash_sessions` | `forced_close` | BOOLEAN | NO | ✅ Sí | Indicador de cierre forzado (> 24h) |
| `cash_movements` | `id` | UUID | NO | ✅ Sí | Identificador único del movimiento |
| `cash_movements` | `session_id` | UUID | NO | ✅ Sí | Sesión de caja vinculada |
| `cash_movements` | `movement_type` | TEXT | NO | ✅ Sí | Tipo (`'ingreso'`, `'gasto'`, `'pago_proveedor'`) |
| `cash_movements` | `amount` | NUMERIC | NO | ✅ Sí | Monto positivo de la transacción |
| `cash_movements` | `description` | TEXT | NO | ✅ Sí | Motivo y categoría (`[CATEGORIA] Motivo`) |
| `cash_movements` | `sale_id` | UUID | SÍ | ✅ Sí | Referencia a venta vinculada (si aplica) |
| `cash_movements` | `created_at` | TIMESTAMPTZ | NO | ✅ Sí | Marca de tiempo del registro |
| `audit_caja` | `id` | UUID | NO | ✅ Sí | Identificador único del evento forense |
| `audit_caja` | `session_id` | UUID | NO | ✅ Sí | Sesión de caja vinculada |
| `audit_caja` | `store_id` | UUID | NO | ✅ Sí | Tienda propietaria |
| `audit_caja` | `event_type` | TEXT | NO | ✅ Sí | Evento: `'APERTURA'` o `'CIERRE'` |
| `audit_caja` | `actor_id` | UUID | NO | ✅ Sí | Usuario autor del evento |
| `audit_caja` | `metadata` | JSONB | NO | ✅ Sí | Metadatos de saldos y diferencias |
| `audit_caja` | `created_at` | TIMESTAMPTZ | NO | ✅ Sí | Marca de tiempo forense inmutable |
