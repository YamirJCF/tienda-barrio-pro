-- =============================================================================
-- Test Caja Negra de Contrato: abrir_caja (Fase 2 — Capa 2)
-- Generado exclusivamente desde contracts/rpc/abrir_caja.contract.json,
-- DDL público y cabecera de shared_test_tenants.sql.
-- Se ejecuta dentro de BEGIN ... ROLLBACK bajo SET LOCAL ROLE authenticated / anon.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. PERMISOS NEGATIVOS Y ERRORES INICIALES (sobre session_a_open abierta en fixture)
-- =============================================================================
SET LOCAL ROLE authenticated;

-- 1.1 PERM_EMPLOYEE_BASIC_DENIED: empleado sin canOpenCloseCash
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated');
SELECT pg_temp.assert_permission_denied(
  'PERM_EMPLOYEE_BASIC_DENIED',
  $$SELECT public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111113'::uuid, 50000)$$,
  '(42501|PERMISSION_DENIED)'
);

-- 1.2 PERM_CROSS_TENANT_DENIED: owner_b intentando abrir caja en Tienda A
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated');
SELECT pg_temp.assert_permission_denied(
  'PERM_CROSS_TENANT_DENIED',
  $$SELECT public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '22222222-2222-4222-8222-222222222222'::uuid, 50000)$$,
  '(STORE_ACCESS_DENIED|42501)'
);

-- 1.3 PERM_ANON_DENIED: rol anon sin GRANT EXECUTE
SET LOCAL ROLE anon;
SELECT pg_temp.clear_jwt_claims();
SELECT pg_temp.assert_permission_denied(
  'PERM_ANON_DENIED',
  $$SELECT public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111112'::uuid, 50000)$$,
  '(42501|permission denied)'
);

-- 1.4 ERR_INVALID_OPENING_AMOUNT (NULL y negativo) + ERR_CASH_ALREADY_OPEN (session_a_open)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');

SELECT pg_temp.assert_rpc_error(
  'ERR_INVALID_OPENING_AMOUNT',
  $$SELECT public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111112'::uuid, NULL)$$,
  'INVALID_OPENING_AMOUNT'
);
SELECT pg_temp.assert_rpc_error(
  'ERR_INVALID_OPENING_AMOUNT',
  $$SELECT public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111112'::uuid, -500)$$,
  'INVALID_OPENING_AMOUNT'
);
SELECT pg_temp.assert_rpc_error(
  'ERR_CASH_ALREADY_OPEN',
  $$SELECT public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111112'::uuid, 50000)$$,
  'CASH_ALREADY_OPEN'
);

-- =============================================================================
-- 2. ERR_RECONCILIATION_REQUIRED + INV_RECONCILIATION_PRECEDENCE
--    (Coexisten sesión open + forced_close=true con actual_balance IS NULL en Tienda A)
-- =============================================================================
RESET ROLE;
INSERT INTO public.cash_sessions (
  id, store_id, opened_by, opening_balance, status, forced_close, actual_balance,
  opened_at, closed_at, opened_by_name, opened_by_role
)
VALUES (
  '11111111-1111-4111-8111-111111111129'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  '11111111-1111-4111-8111-111111111112'::uuid,
  40000, 'closed', true, NULL,
  now() - interval '26 hours', now() - interval '2 hours', 'Owner A', 'owner'
);
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');

-- Debe ganar RECONCILIATION_REQUIRED antes que CASH_ALREADY_OPEN
SELECT pg_temp.assert_rpc_error(
  'ERR_RECONCILIATION_REQUIRED',
  $$SELECT public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111112'::uuid, 50000)$$,
  'RECONCILIATION_REQUIRED'
);

DO $$
DECLARE
  v_err text := '';
  v_sessions_count integer;
  v_audit_caja_count integer;
BEGIN
  BEGIN
    PERFORM public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111112'::uuid, 50000);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_RECONCILIATION_PRECEDENCE',
    CASE WHEN v_err ~* 'RECONCILIATION_REQUIRED' AND v_err !~* 'CASH_ALREADY_OPEN' THEN 0 ELSE 1 END,
    'RECONCILIATION_REQUIRED debe evaluarse antes que CASH_ALREADY_OPEN'
  );

  SELECT COUNT(*) INTO v_sessions_count
  FROM public.cash_sessions
  WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
    AND id NOT IN ('11111111-1111-4111-8111-111111111120'::uuid, '11111111-1111-4111-8111-111111111129'::uuid);

  SELECT COUNT(*) INTO v_audit_caja_count
  FROM public.audit_caja
  WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
    AND session_id NOT IN ('11111111-1111-4111-8111-111111111120'::uuid, '11111111-1111-4111-8111-111111111129'::uuid);

  PERFORM pg_temp.assert_invariant_zero(
    'INV_ATOMIC_ROLLBACK_ON_ERROR',
    v_sessions_count + v_audit_caja_count,
    'Rechazos no deben insertar filas en cash_sessions ni en audit_caja'
  );
END $$;

-- =============================================================================
-- 3. APERTURA POR DUEÑO (PERM_OWNER_ALLOWED)
--    + INV_RECONCILED_FORCED_NOT_BLOCKING + INV_FORCED_PENDING_OTHER_STORE_ISOLATED
--    + INV_OWNER_OPEN_SESSION_FIELDS + INV_RESPONSE_STRUCTURE
--    + INV_AUDIT_CAJA_APERTURA + INV_UNTOUCHED_TABLES + INV_SINGLE_OPEN_PER_STORE
-- =============================================================================
RESET ROLE;
-- Reconciliar la forzada de Tienda A (actual_balance no nulo) y cerrar session_a_open
UPDATE public.cash_sessions
SET actual_balance = 40000, expected_balance = 40000, difference = 0
WHERE id = '11111111-1111-4111-8111-111111111129'::uuid;

UPDATE public.cash_sessions
SET status = 'closed', closed_at = now(), closed_by = '11111111-1111-4111-8111-111111111112'::uuid
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

-- Insertar una sesión forzada pendiente (actual_balance IS NULL) en Tienda B (no debe bloquear Tienda A)
INSERT INTO public.cash_sessions (
  id, store_id, opened_by, opening_balance, status, forced_close, actual_balance,
  opened_at, closed_at, opened_by_name, opened_by_role
)
VALUES (
  '22222222-2222-4222-8222-222222222239'::uuid,
  '22222222-2222-4222-8222-222222222221'::uuid,
  '22222222-2222-4222-8222-222222222222'::uuid,
  25000, 'closed', true, NULL,
  now() - interval '26 hours', now() - interval '2 hours', 'Owner B', 'owner'
);

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');

SELECT pg_temp.assert_permission_allowed(
  'PERM_OWNER_ALLOWED',
  $$SELECT 1$$
);

DO $$
DECLARE
  v_movs_before bigint;
  v_sales_before bigint;
  v_prod_before numeric;
  v_batch_before numeric;
  v_client_before numeric;
  v_logs_before bigint;

  v_res json;
  v_sess RECORD;
  v_aud RECORD;
  v_second_err text := '';
  v_open_count integer;

  v_movs_after bigint;
  v_sales_after bigint;
  v_prod_after numeric;
  v_batch_after numeric;
  v_client_after numeric;
  v_logs_after bigint;
BEGIN
  SELECT COUNT(*) INTO v_movs_before FROM public.cash_movements;
  SELECT COUNT(*) INTO v_sales_before FROM public.sales;
  SELECT current_stock INTO v_prod_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT quantity_remaining INTO v_batch_before FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111141'::uuid;
  SELECT balance INTO v_client_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
  SELECT COUNT(*) INTO v_logs_before FROM public.audit_logs;

  v_res := public.abrir_caja(
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111112'::uuid,
    120000
  );

  SELECT * INTO v_sess
  FROM public.cash_sessions
  WHERE id = (v_res->>'session_id')::uuid;

  SELECT * INTO v_aud
  FROM public.audit_caja
  WHERE session_id = v_sess.id AND event_type = 'APERTURA'
  LIMIT 1;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_RECONCILED_FORCED_NOT_BLOCKING',
    CASE WHEN v_sess.id IS NOT NULL AND v_sess.status = 'open' THEN 0 ELSE 1 END,
    'Sesión forzada ya reconciliada no debe bloquear apertura'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_FORCED_PENDING_OTHER_STORE_ISOLATED',
    CASE WHEN v_sess.id IS NOT NULL AND v_sess.status = 'open' THEN 0 ELSE 1 END,
    'Sesión forzada pendiente en Tienda B no debe bloquear apertura en Tienda A'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_OWNER_OPEN_SESSION_FIELDS',
    CASE WHEN v_sess.status = 'open'
          AND v_sess.opening_balance = 120000
          AND v_sess.opened_by = '11111111-1111-4111-8111-111111111112'::uuid
          AND v_sess.opened_by_role = 'owner'
          AND v_sess.forced_close = false
          AND v_sess.closing_attempts = 0
          AND v_sess.forced_close_without_count = false
          AND v_sess.expected_balance IS NULL
          AND v_sess.actual_balance IS NULL
          AND v_sess.difference IS NULL
         THEN 0 ELSE 1 END,
    'Campos iniciales en cash_sessions para apertura de dueño deben coincidir exactamente'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_RESPONSE_STRUCTURE',
    CASE WHEN (v_res->>'success')::boolean = true
          AND (v_res->>'session_id')::uuid = v_sess.id
          AND (v_res->>'status') = 'open'
          AND (v_res->>'opening_balance')::numeric = 120000
          AND (v_res->>'opened_by')::uuid = v_sess.opened_by
          AND COALESCE(v_res->>'opened_by_name', '') = COALESCE(v_sess.opened_by_name, '')
          AND (v_res->>'opened_by_role') = 'owner'
          AND (v_res->>'opened_at') IS NOT NULL
         THEN 0 ELSE 1 END,
    'Estructura JSON de abrir_caja debe contener los 8 campos coincidentes con la fila'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_AUDIT_CAJA_APERTURA',
    CASE WHEN v_aud.id IS NOT NULL
          AND v_aud.event_type = 'APERTURA'
          AND (v_aud.metadata->>'initial_amount')::numeric = 120000
         THEN 0 ELSE 1 END,
    'Toda apertura debe crear +1 fila APERTURA en audit_caja con metadata.initial_amount'
  );

  SELECT COUNT(*) INTO v_movs_after FROM public.cash_movements;
  SELECT COUNT(*) INTO v_sales_after FROM public.sales;
  SELECT current_stock INTO v_prod_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT quantity_remaining INTO v_batch_after FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111141'::uuid;
  SELECT balance INTO v_client_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
  SELECT COUNT(*) INTO v_logs_after FROM public.audit_logs;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_UNTOUCHED_TABLES',
    ABS(v_movs_after - v_movs_before) +
    ABS(v_sales_after - v_sales_before) +
    ABS(v_prod_after - v_prod_before) +
    ABS(v_batch_after - v_batch_before) +
    ABS(v_client_after - v_client_before) +
    ABS(v_logs_after - v_logs_before),
    'Tablas ajenas y audit_logs deben permanecer intactas'
  );

  -- Segundo intento inmediato debe fallar con CASH_ALREADY_OPEN y dejar 1 sola abierta
  BEGIN
    PERFORM public.abrir_caja('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111112'::uuid, 10000);
  EXCEPTION WHEN OTHERS THEN
    v_second_err := SQLERRM;
  END;

  SELECT COUNT(*) INTO v_open_count
  FROM public.cash_sessions
  WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND status = 'open';

  PERFORM pg_temp.assert_invariant_zero(
    'INV_SINGLE_OPEN_PER_STORE',
    CASE WHEN v_second_err ~* 'CASH_ALREADY_OPEN' AND v_open_count = 1 THEN 0 ELSE 1 END,
    'Segundo intento debe fallar con CASH_ALREADY_OPEN y mantener 1 sesión open'
  );
END $$;

-- =============================================================================
-- 4. INV_REOPEN_AFTER_CLOSE + INV_ZERO_OPENING_VALID (saldo inicial = 0)
-- =============================================================================
RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = now(), closed_by = '11111111-1111-4111-8111-111111111112'::uuid
WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND status = 'open';
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');

DO $$
DECLARE
  v_res json;
  v_sess RECORD;
BEGIN
  v_res := public.abrir_caja(
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111112'::uuid,
    0
  );

  SELECT * INTO v_sess FROM public.cash_sessions WHERE id = (v_res->>'session_id')::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_REOPEN_AFTER_CLOSE',
    CASE WHEN v_sess.id IS NOT NULL AND v_sess.status = 'open' THEN 0 ELSE 1 END,
    'Debe permitir reabrir nueva sesión tras cierre previo'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_ZERO_OPENING_VALID',
    CASE WHEN v_sess.opening_balance = 0 AND (v_res->>'opening_balance')::numeric = 0 THEN 0 ELSE 1 END,
    'Abrir con saldo inicial 0 debe ser válido'
  );
END $$;

-- =============================================================================
-- 5. APERTURA POR EMPLEADO (PERM_EMPLOYEE_CASH_ALLOWED)
--    + INV_EMPLOYEE_OPEN_SNAPSHOT + INV_SPOOFED_EMPLOYEE_ID_IGNORED
-- =============================================================================
RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = now(), closed_by = '11111111-1111-4111-8111-111111111112'::uuid
WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND status = 'open';
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated');

SELECT pg_temp.assert_permission_allowed(
  'PERM_EMPLOYEE_CASH_ALLOWED',
  $$SELECT 1$$
);

DO $$
DECLARE
  v_res json;
  v_sess RECORD;
BEGIN
  -- Empleado autenticado (employee_a_cash) envía p_employee_id suplantado del dueño
  v_res := public.abrir_caja(
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111112'::uuid,
    75000
  );

  -- Leer como owner_a (RLS SELECT en cash_sessions)
  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated');
  SELECT * INTO v_sess FROM public.cash_sessions WHERE id = (v_res->>'session_id')::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_EMPLOYEE_OPEN_SNAPSHOT',
    CASE WHEN v_sess.opened_by = '11111111-1111-4111-8111-111111111114'::uuid
          AND v_sess.opened_by_role = 'employee'
          AND v_sess.opened_by_name = 'Cajero Fixture Caja'
         THEN 0 ELSE 1 END,
    'Apertura de empleado debe registrar su UUID, rol employee y nombre real'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_SPOOFED_EMPLOYEE_ID_IGNORED',
    CASE WHEN v_sess.opened_by = '11111111-1111-4111-8111-111111111114'::uuid
          AND (v_res->>'opened_by')::uuid = '11111111-1111-4111-8111-111111111114'::uuid
         THEN 0 ELSE 1 END,
    'p_employee_id suplantado debe ser ignorado en favor de auth.uid()'
  );
END $$;

ROLLBACK;
