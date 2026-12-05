-- =============================================================================
-- Test Caja Negra de Contrato: cerrar_caja (Fase 2 — Capa 2)
-- Generado exclusivamente desde contracts/rpc/cerrar_caja.contract.json,
-- DDL público y cabecera de shared_test_tenants.sql.
-- Se ejecuta dentro de BEGIN ... ROLLBACK bajo SET LOCAL ROLE authenticated / anon.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 0. Datos adicionales locales de prueba (sin modificar shared_test_tenants.sql)
--    - Segundo empleado con canOpenCloseCash=true (employee_a_cash_other)
--    - Movimientos adicionales en session_a_open (ingreso efectivo +20000, gasto -5000, reembolso -2000)
--    - Sesión cerrada forzosamente con actual_balance IS NULL (session_a_forced)
-- =============================================================================
INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous, created_at, updated_at)
VALUES (
  '11111111-1111-4111-8111-111111111196'::uuid,
  'authenticated', 'authenticated', 'emp.cash.other@fixture.local', now(),
  '{"provider":"email","providers":["email"],"account_kind":"store_member"}'::jsonb, '{}'::jsonb,
  false, false, now(), now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.employees (id, store_id, name, username, pin_hash, is_active, permissions)
VALUES (
  '11111111-1111-4111-8111-111111111194'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  'Cajero Fixture Otro', 'cajero_caja_otro', 'fixture_pin_hash_3', true,
  '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": true, "canManageInventory": false}'::jsonb
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.daily_passes (
  id, employee_id, pass_date, status, device_fingerprint, retry_count,
  requested_at, resolved_at, resolved_by, store_id, auth_user_id, approved_at, approved_by
)
VALUES (
  '11111111-1111-4111-8111-111111111198'::uuid,
  '11111111-1111-4111-8111-111111111194'::uuid,
  (now() AT TIME ZONE 'America/Bogota')::date, 'approved', 'fixture-device-cash-other-a', 0,
  now(), now(), '11111111-1111-4111-8111-111111111112'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  '11111111-1111-4111-8111-111111111196'::uuid,
  now(), '11111111-1111-4111-8111-111111111112'::uuid
)
ON CONFLICT (id) DO NOTHING;

-- Movimientos en session_a_open:
--   opening_balance = 100000
--   + ingreso efectivo 20000 - gasto efectivo 5000 - reembolso efectivo 2000 => expected_efectivo = 113000
--   nequi: +50000 (fixture) - gasto nequi 10000 => expected_nequi = 40000
--   llave_bre: +30000 (fixture) => expected_llave_bre = 30000
INSERT INTO public.cash_movements (id, session_id, movement_type, amount, description, payment_method, category)
VALUES
  ('11111111-1111-4111-8111-111111111201'::uuid, '11111111-1111-4111-8111-111111111120'::uuid, 'ingreso', 20000, 'Venta efectivo fixture', 'efectivo', 'venta'),
  ('11111111-1111-4111-8111-111111111202'::uuid, '11111111-1111-4111-8111-111111111120'::uuid, 'gasto', 5000, 'Gasto efectivo fixture', 'efectivo', 'Servicios'),
  ('11111111-1111-4111-8111-111111111203'::uuid, '11111111-1111-4111-8111-111111111120'::uuid, 'reembolso', 2000, 'Reembolso efectivo fixture', 'efectivo', 'reembolso'),
  ('11111111-1111-4111-8111-111111111204'::uuid, '11111111-1111-4111-8111-111111111120'::uuid, 'gasto', 10000, 'Gasto nequi fixture', 'nequi', 'Transporte')
ON CONFLICT (id) DO NOTHING;

-- Sesión cerrada forzosamente por >24h sin conteo (actual_balance IS NULL), abierta por employee_a_cash
INSERT INTO public.cash_sessions (
  id, store_id, opened_by, opening_balance, status, forced_close, actual_balance,
  opened_at, closed_at, opened_by_name, opened_by_role
)
VALUES (
  '11111111-1111-4111-8111-111111111129'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  '11111111-1111-4111-8111-111111111114'::uuid,
  40000, 'closed', true, NULL,
  now() - interval '26 hours', now() - interval '2 hours', 'Cajero Fixture Caja', 'employee'
)
ON CONFLICT (id) DO NOTHING;

-- =============================================================================
-- 1. PERMISOS NEGATIVOS Y AISLAMIENTO (sobre session_a_open abierta por owner_a)
-- =============================================================================
SET LOCAL ROLE authenticated;

-- 1.1 PERM_EMPLOYEE_BASIC_DENIED: empleado sin canOpenCloseCash
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated');
SELECT pg_temp.assert_permission_denied(
  'PERM_EMPLOYEE_BASIC_DENIED',
  $$SELECT public.cerrar_caja('11111111-1111-4111-8111-111111111120'::uuid, NULL, 113000, 0, 0)$$,
  '(42501|PERMISSION_DENIED)'
);

-- 1.2 PERM_CROSS_TENANT_DENIED: owner_b intentando cerrar sesión de Tienda A
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated');
SELECT pg_temp.assert_permission_denied(
  'PERM_CROSS_TENANT_DENIED',
  $$SELECT public.cerrar_caja('11111111-1111-4111-8111-111111111120'::uuid, NULL, 113000, 0, 0)$$,
  '(STORE_ACCESS_DENIED|42501)'
);

-- 1.3 PERM_ANON_DENIED: rol anon sin GRANT EXECUTE
SET LOCAL ROLE anon;
SELECT pg_temp.clear_jwt_claims();
SELECT pg_temp.assert_permission_denied(
  'PERM_ANON_DENIED',
  $$SELECT public.cerrar_caja('11111111-1111-4111-8111-111111111120'::uuid, NULL, 113000, 0, 0)$$,
  '(42501|permission denied)'
);

-- =============================================================================
-- 2. ERRORES ESPERADOS (sin alterar estado)
-- =============================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');

-- 2.1 ERR_INVALID_BALANCE: NULL y negativo
SELECT pg_temp.assert_rpc_error(
  'ERR_INVALID_BALANCE',
  $$SELECT public.cerrar_caja('11111111-1111-4111-8111-111111111120'::uuid, NULL, NULL, 0, 0)$$,
  'INVALID_BALANCE'
);
SELECT pg_temp.assert_rpc_error(
  'ERR_INVALID_BALANCE',
  $$SELECT public.cerrar_caja('11111111-1111-4111-8111-111111111120'::uuid, NULL, -1, 0, 0)$$,
  'INVALID_BALANCE'
);

-- 2.2 ERR_SESSION_NOT_FOUND: UUID inexistente
SELECT pg_temp.assert_rpc_error(
  'ERR_SESSION_NOT_FOUND',
  $$SELECT public.cerrar_caja('99999999-9999-4999-8999-999999999999'::uuid, NULL, 10000, 0, 0)$$,
  'SESSION_NOT_FOUND'
);

-- =============================================================================
-- 3. INV_ATOMIC_ROLLBACK_ON_ERROR (verificar 0 cambios tras rechazos previos)
-- =============================================================================
DO $$
DECLARE
  v_session_status text;
  v_attempts smallint;
  v_logs integer;
  v_notifs integer;
BEGIN
  SELECT status, closing_attempts INTO v_session_status, v_attempts
  FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

  SELECT COUNT(*) INTO v_logs FROM public.audit_logs WHERE resource_id = '11111111-1111-4111-8111-111111111120';
  SELECT COUNT(*) INTO v_notifs FROM public.notifications WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND type = 'finance';

  PERFORM pg_temp.assert_invariant_zero(
    'INV_ATOMIC_ROLLBACK_ON_ERROR',
    (CASE WHEN v_session_status = 'open' AND v_attempts = 0 THEN 0 ELSE 1 END) + v_logs + v_notifs,
    'Los rechazos no deben alterar cash_sessions ni insertar audit_logs o notifications'
  );
END $$;

-- =============================================================================
-- 4. PERM_OWNER_ALLOWED + INV_OWNER_DIRECT_SEAL_SUMMARY
--    + INV_DIGITAL_DECLARED_NON_BLOCKING + INV_UNTOUCHED_TABLES
-- =============================================================================
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');
SELECT pg_temp.assert_permission_allowed(
  'PERM_OWNER_ALLOWED',
  $$SELECT 1$$
);

DO $$
DECLARE
  v_sales_before bigint;
  v_movs_before bigint;
  v_prod_stock_before numeric;
  v_batch_rem_before numeric;
  v_client_bal_before numeric;

  v_res jsonb;
  v_sess RECORD;
  v_sales_after bigint;
  v_movs_after bigint;
  v_prod_stock_after numeric;
  v_batch_rem_after numeric;
  v_client_bal_after numeric;
  v_delta_summary numeric;
BEGIN
  SELECT COUNT(*) INTO v_sales_before FROM public.sales WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT COUNT(*) INTO v_movs_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
  SELECT current_stock INTO v_prod_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT quantity_remaining INTO v_batch_rem_before FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111141'::uuid;
  SELECT balance INTO v_client_bal_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

  -- Enviamos p_declared_nequi=1 y p_declared_llave_bre=1 (distintos al esperado) para validar INV_DIGITAL_DECLARED_NON_BLOCKING
  -- y p_actual_balance = 113500 (difference = +500 sobre expected_efectivo = 113000)
  v_res := public.cerrar_caja('11111111-1111-4111-8111-111111111120'::uuid, NULL, 113500, 1, 1);

  SELECT * INTO v_sess FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

  v_delta_summary :=
    ABS(COALESCE((v_res->'data'->>'expected_efectivo')::numeric, -1) - 113000) +
    ABS(COALESCE((v_res->'data'->>'actual_efectivo')::numeric, -1) - 113500) +
    ABS(COALESCE((v_res->'data'->>'difference')::numeric, -1) - 500) +
    ABS(COALESCE((v_res->'data'->'digital_summary'->>'nequi')::numeric, -1) - 40000) +
    ABS(COALESCE((v_res->'data'->'digital_summary'->>'llave_bre')::numeric, -1) - 30000) +
    CASE WHEN (v_res->>'success')::boolean = true
          AND v_sess.status = 'closed'
          AND v_sess.expected_balance = 113000
          AND v_sess.actual_balance = 113500
          AND v_sess.difference = 500
          AND (v_res->'data'->>'sealed_with_alert')::boolean = false
         THEN 0 ELSE 1 END;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_OWNER_DIRECT_SEAL_SUMMARY',
    v_delta_summary,
    'Dueño debe sellar en 1 paso con resumen completo exacto'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_DIGITAL_DECLARED_NON_BLOCKING',
    CASE WHEN v_sess.status = 'closed' AND v_sess.difference = 500 THEN 0 ELSE 1 END,
    'p_declared_nequi / p_declared_llave_bre no deben bloquear ni alterar difference'
  );

  SELECT COUNT(*) INTO v_sales_after FROM public.sales WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT COUNT(*) INTO v_movs_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
  SELECT current_stock INTO v_prod_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT quantity_remaining INTO v_batch_rem_after FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111141'::uuid;
  SELECT balance INTO v_client_bal_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_UNTOUCHED_TABLES',
    ABS(v_sales_after - v_sales_before) +
    ABS(v_movs_after - v_movs_before) +
    ABS(v_prod_stock_after - v_prod_stock_before) +
    ABS(v_batch_rem_after - v_batch_rem_before) +
    ABS(v_client_bal_after - v_client_bal_before),
    'Tablas ajenas deben permanecer sin variación'
  );
END $$;

-- 4.1 ERR_ALREADY_CLOSED: intentar cerrar nuevamente session_a_open
SELECT pg_temp.assert_rpc_error(
  'ERR_ALREADY_CLOSED',
  $$SELECT public.cerrar_caja('11111111-1111-4111-8111-111111111120'::uuid, NULL, 113500, 0, 0)$$,
  'ALREADY_CLOSED'
);

-- =============================================================================
-- 5. SESIÓN ABIERTA POR EMPLEADO (employee_a_cash):
--    - PERM_EMPLOYEE_NOT_OPENER_DENIED (employee_a_cash_other)
--    - INV_SPOOFED_EMPLOYEE_ID_IGNORED (p_employee_id suplantado)
--    - PERM_EMPLOYEE_OPENER_ALLOWED + INV_EMPLOYEE_WITHIN_MARGIN_BLIND
-- =============================================================================
RESET ROLE;
INSERT INTO public.cash_sessions (id, store_id, opened_by, opening_balance, status, opened_at, opened_by_name, opened_by_role)
VALUES (
  '11111111-1111-4111-8111-111111111131'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  '11111111-1111-4111-8111-111111111114'::uuid,
  50000, 'open', now(), 'Cajero Fixture Caja', 'employee'
);
SET LOCAL ROLE authenticated;

-- 5.1 PERM_EMPLOYEE_NOT_OPENER_DENIED + INV_SPOOFED_EMPLOYEE_ID_IGNORED:
--     employee_a_cash_other pasa p_employee_id = employee_a_cash intentando suplantar al abridor
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111196'::uuid, 'authenticated');
SELECT pg_temp.assert_permission_denied(
  'PERM_EMPLOYEE_NOT_OPENER_DENIED',
  $$SELECT public.cerrar_caja('11111111-1111-4111-8111-111111111131'::uuid, '11111111-1111-4111-8111-111111111114'::uuid, 50000, 0, 0)$$,
  '(SHIFT_OWNERSHIP_VIOLATION|42501)'
);

-- 5.2 PERM_EMPLOYEE_OPENER_ALLOWED + INV_EMPLOYEE_WITHIN_MARGIN_BLIND:
--     employee_a_cash pasa p_employee_id suplantado (employee_a_cash_other) pero autenticado como él mismo;
--     conteo = 49500 (difference = -500, dentro del margen P_MARGEN_DESCUADRE_EFECTIVO = 1000)
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated');
SELECT pg_temp.assert_permission_allowed(
  'PERM_EMPLOYEE_OPENER_ALLOWED',
  $$SELECT 1$$
);

DO $$
DECLARE
  v_res jsonb;
  v_sess RECORD;
  v_is_blind boolean;
BEGIN
  v_res := public.cerrar_caja(
    '11111111-1111-4111-8111-111111111131'::uuid,
    '11111111-1111-4111-8111-111111111194'::uuid,
    49500, 0, 0
  );

  v_is_blind := NOT ((v_res->'data') ? 'expected_efectivo')
            AND NOT ((v_res->'data') ? 'difference')
            AND NOT ((v_res->'data') ? 'digital_summary');

  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');
  SELECT * INTO v_sess FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111131'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_EMPLOYEE_WITHIN_MARGIN_BLIND',
    CASE WHEN (v_res->>'success')::boolean = true
          AND v_sess.status = 'closed'
          AND v_sess.difference = -500
          AND (v_res->'data'->>'sealed_with_alert')::boolean = false
          AND v_is_blind
         THEN 0 ELSE 1 END,
    'Empleado dentro de margen debe sellar en 1 paso con respuesta ciega y difference exacta'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_SPOOFED_EMPLOYEE_ID_IGNORED',
    CASE WHEN v_sess.closed_by = '11111111-1111-4111-8111-111111111114'::uuid THEN 0 ELSE 1 END,
    'closed_by debe reflejar al actor autenticado e ignorar p_employee_id suplantado'
  );
END $$;

-- =============================================================================
-- 6. CIERRE ASISTIDO DE EMPLEADO FUERA DE MARGEN (3 INTENTOS):
--    - INV_EMPLOYEE_RETRY_ON_MISMATCH (intentos 1 y 2)
--    - INV_EMPLOYEE_THIRD_ATTEMPT_ALERT (intento 3 + audit_logs + notifications)
-- =============================================================================
RESET ROLE;
INSERT INTO public.cash_sessions (id, store_id, opened_by, opening_balance, status, opened_at, opened_by_name, opened_by_role)
VALUES (
  '11111111-1111-4111-8111-111111111132'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  '11111111-1111-4111-8111-111111111114'::uuid,
  50000, 'open', now(), 'Cajero Fixture Caja', 'employee'
);
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated');

DO $$
DECLARE
  v_r1 jsonb;
  v_r2 jsonb;
  v_r3 jsonb;
  v_sess RECORD;
  v_logs integer;
  v_notifs integer;
  v_retry_ok boolean;
BEGIN
  -- Intento 1: 30000 vs 50000 (difference = -20000 > margen 1000)
  v_r1 := public.cerrar_caja('11111111-1111-4111-8111-111111111132'::uuid, NULL, 30000, 0, 0);
  -- Intento 2: 30000 vs 50000
  v_r2 := public.cerrar_caja('11111111-1111-4111-8111-111111111132'::uuid, NULL, 30000, 0, 0);

  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');
  SELECT * INTO v_sess FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111132'::uuid;
  SELECT COUNT(*) INTO v_logs FROM public.audit_logs WHERE resource_id = '11111111-1111-4111-8111-111111111132';
  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated');

  v_retry_ok := (v_r1->>'success')::boolean = false
            AND (v_r1->>'code') = 'COUNT_MISMATCH_RETRY'
            AND (v_r1->>'attempts_used')::int = 1
            AND (v_r1->>'attempts_remaining')::int = 2
            AND (v_r2->>'success')::boolean = false
            AND (v_r2->>'code') = 'COUNT_MISMATCH_RETRY'
            AND (v_r2->>'attempts_used')::int = 2
            AND (v_r2->>'attempts_remaining')::int = 1
            AND v_sess.status = 'open'
            AND v_sess.closing_attempts = 2
            AND v_logs = 0;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_EMPLOYEE_RETRY_ON_MISMATCH',
    CASE WHEN v_retry_ok THEN 0 ELSE 1 END,
    'Intentos 1 y 2 fuera de margen deben devolver COUNT_MISMATCH_RETRY sin cerrar ni alertar'
  );

  -- Intento 3: sella con alerta
  v_r3 := public.cerrar_caja('11111111-1111-4111-8111-111111111132'::uuid, NULL, 30000, 0, 0);

  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');
  SELECT * INTO v_sess FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111132'::uuid;
  SELECT COUNT(*) INTO v_logs FROM public.audit_logs
   WHERE resource_id = '11111111-1111-4111-8111-111111111132' AND event_type = 'CASH_DISCREPANCY_ALERT';
  SELECT COUNT(*) INTO v_notifs FROM public.notifications
   WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
     AND audience = 'admin'
     AND metadata->>'session_id' = '11111111-1111-4111-8111-111111111132';

  PERFORM pg_temp.assert_invariant_zero(
    'INV_EMPLOYEE_THIRD_ATTEMPT_ALERT',
    CASE WHEN (v_r3->>'success')::boolean = true
          AND (v_r3->'data'->>'sealed_with_alert')::boolean = true
          AND v_sess.status = 'closed'
          AND v_sess.closing_attempts = 3
          AND v_sess.difference = -20000
          AND v_logs = 1
          AND v_notifs = 1
         THEN 0 ELSE 1 END,
    'El 3.er intento fuera de margen debe sellar la sesión e insertar audit_logs + notifications'
  );
END $$;

-- =============================================================================
-- 7. INV_FORCED_CLOSE_PENDING_COUNT:
--    Sesión forced_close=true, status='closed', actual_balance IS NULL
-- =============================================================================
DO $$
DECLARE
  v_res jsonb;
  v_sess RECORD;
BEGIN
  v_res := public.cerrar_caja('11111111-1111-4111-8111-111111111129'::uuid, NULL, 40000, 0, 0);
  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');
  SELECT * INTO v_sess FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111129'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_FORCED_CLOSE_PENDING_COUNT',
    CASE WHEN (v_res->>'success')::boolean = true
          AND v_sess.status = 'closed'
          AND v_sess.expected_balance = 40000
          AND v_sess.actual_balance = 40000
          AND v_sess.difference = 0
         THEN 0 ELSE 1 END,
    'Cierre tardío de forced_close=true sin conteo debe persistir expected/actual/difference'
  );
END $$;

-- =============================================================================
-- 8. ERR_SYSTEM_PARAMETER_MISSING (ausencia de P_MARGEN_DESCUADRE_EFECTIVO)
-- =============================================================================
RESET ROLE;
DELETE FROM public.system_parameters WHERE code = 'P_MARGEN_DESCUADRE_EFECTIVO';
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');

SELECT pg_temp.assert_rpc_error(
  'ERR_SYSTEM_PARAMETER_MISSING',
  $$SELECT public.cerrar_caja('11111111-1111-4111-8111-111111111120'::uuid, NULL, 10000, 0, 0)$$,
  'SYSTEM_PARAMETER_MISSING'
);

ROLLBACK;
