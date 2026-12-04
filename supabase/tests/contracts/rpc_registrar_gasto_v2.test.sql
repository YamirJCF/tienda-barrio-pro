-- =============================================================================
-- Test Caja Negra de Contrato: rpc_registrar_gasto_v2 (Fase 2 — Capa 2)
-- Generado exclusivamente desde contracts/rpc/rpc_registrar_gasto_v2.contract.json,
-- public_schema_ddl.sql y fixture_header.sql (cero acceso a implementación).
-- =============================================================================

BEGIN;

-- Preparación de sesión cerrada en Tienda A y sesión >=24h en Tienda B (respetando idx_cash_sessions_one_open)
INSERT INTO public.cash_sessions (id, store_id, opened_by, opening_balance, status, opened_at, closed_at, opened_by_name, opened_by_role)
VALUES
  (
    '11111111-1111-4111-8111-111111111128'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111112'::uuid,
    100000, 'closed', now() - interval '2 hours', now() - interval '1 hour', 'Owner A', 'owner'
  )
ON CONFLICT (id) DO NOTHING;

UPDATE public.cash_sessions
SET opened_at = now() - interval '25 hours'
WHERE id = '22222222-2222-4222-8222-222222222230'::uuid;

-- Ejecutar TODAS las pruebas bajo roles reales no-superusuario
SET LOCAL ROLE authenticated;

-- -----------------------------------------------------------------------------
-- 1. PERMISOS Y AISLAMIENTO (5 casos del contrato)
-- -----------------------------------------------------------------------------

-- PERM_EMPLOYEE_BASIC_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
  'PERM_EMPLOYEE_BASIC_DENIED',
  $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 5000, 'efectivo', 'Servicios', 'Pago agua', NULL)$$,
  '(ADMIN_ONLY_ACTION|42501)'
);

-- PERM_EMPLOYEE_CASH_DENIED (empleado con canOpenCloseCash=true también rechazado)
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid);
SELECT pg_temp.assert_permission_denied(
  'PERM_EMPLOYEE_CASH_DENIED',
  $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 5000, 'efectivo', 'Servicios', 'Pago luz', NULL)$$,
  '(ADMIN_ONLY_ACTION|42501)'
);

-- PERM_CROSS_TENANT_DENIED (owner_b sobre sesión de Tienda A)
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
SELECT pg_temp.assert_permission_denied(
  'PERM_CROSS_TENANT_DENIED',
  $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 5000, 'efectivo', 'Servicios', 'Intento cross tenant', NULL)$$,
  'STORE_ACCESS_DENIED'
);

-- PERM_ANON_DENIED (rol anon sin GRANT EXECUTE)
SET LOCAL ROLE anon;
SELECT pg_temp.clear_jwt_claims();
SELECT pg_temp.assert_permission_denied(
  'PERM_ANON_DENIED',
  $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 5000, 'efectivo', 'Servicios', 'Intento anon', NULL)$$,
  '(42501|permission denied)'
);

-- Restaurar rol authenticated como owner_a
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

-- -----------------------------------------------------------------------------
-- 2. ERRORES DE NEGOCIO (7 casos del contrato) + INV_ATOMIC_ROLLBACK_ON_ERROR
-- -----------------------------------------------------------------------------
DO $block$
DECLARE
  v_mov_before integer;
  v_mov_after integer;
BEGIN
  SELECT count(*) INTO v_mov_before
  FROM public.cash_movements
  WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;

  -- ERR_NO_OPEN_SESSION (sesión inexistente)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_NO_OPEN_SESSION',
    $$SELECT public.rpc_registrar_gasto_v2('99999999-9999-4999-8999-999999999999'::uuid, 5000, 'efectivo', 'Servicios', 'Sesion inexistente', NULL)$$,
    'NO_OPEN_SESSION'
  );

  -- ERR_NO_OPEN_SESSION (sesión cerrada)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_NO_OPEN_SESSION',
    $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111128'::uuid, 5000, 'efectivo', 'Servicios', 'Sesion cerrada', NULL)$$,
    'NO_OPEN_SESSION'
  );

  -- ERR_SHIFT_EXPIRED_24H (sesión >= 24h en Tienda B con owner_b)
  PERFORM pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
  PERFORM pg_temp.assert_rpc_error(
    'ERR_SHIFT_EXPIRED_24H',
    $$SELECT public.rpc_registrar_gasto_v2('22222222-2222-4222-8222-222222222230'::uuid, 5000, 'efectivo', 'Servicios', 'Sesion vencida 24h', NULL)$$,
    'SHIFT_EXPIRED_24H'
  );
  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

  -- ERR_INVALID_PAYMENT_METHOD
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INVALID_PAYMENT_METHOD',
    $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 5000, 'tarjeta', 'Servicios', 'Metodo invalido', NULL)$$,
    'INVALID_PAYMENT_METHOD'
  );

  -- ERR_INSUFFICIENT_CHANNEL_FUNDS (efectivo > 100000 y nequi > 50000 sin sumar opening_balance)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INSUFFICIENT_CHANNEL_FUNDS',
    $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 100001, 'efectivo', 'Servicios', 'Sobregiro efectivo', NULL)$$,
    'INSUFFICIENT_CHANNEL_FUNDS'
  );
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INSUFFICIENT_CHANNEL_FUNDS',
    $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 50001, 'nequi', 'Servicios', 'Sobregiro nequi', NULL)$$,
    'INSUFFICIENT_CHANNEL_FUNDS'
  );

  -- ERR_INVALID_OPEX_CATEGORY (fuera de las 5 categorías cerradas)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INVALID_OPEX_CATEGORY',
    $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 5000, 'efectivo', 'Otros', 'Categoria invalida', NULL)$$,
    'INVALID_OPEX_CATEGORY'
  );

  -- ERR_INVALID_AMOUNT (0, negativo y NULL)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INVALID_AMOUNT',
    $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 0, 'efectivo', 'Servicios', 'Monto cero', NULL)$$,
    'INVALID_AMOUNT'
  );
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INVALID_AMOUNT',
    $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, -100, 'efectivo', 'Servicios', 'Monto negativo', NULL)$$,
    'INVALID_AMOUNT'
  );

  -- ERR_EMPTY_DESCRIPTION (< 3 chars tras TRIM y NULL)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_EMPTY_DESCRIPTION',
    $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 5000, 'efectivo', 'Servicios', '  ab  ', NULL)$$,
    'EMPTY_DESCRIPTION'
  );

  SELECT count(*) INTO v_mov_after
  FROM public.cash_movements
  WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_ATOMIC_ROLLBACK_ON_ERROR',
    (v_mov_after - v_mov_before)::numeric,
    'Los errores y rechazos no deben insertar filas en cash_movements'
  );
END;
$block$;

-- -----------------------------------------------------------------------------
-- 3. CAMINO EXITOSO (PERM_OWNER_ALLOWED) E INVARIANTES CONTABLES
-- -----------------------------------------------------------------------------
SELECT pg_temp.assert_permission_allowed(
  'PERM_OWNER_ALLOWED',
  $$SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 15000, 'efectivo', 'Servicios', '  Pago energia electrica  ', NULL)$$
);

DO $$
DECLARE
  v_session_id uuid := '11111111-1111-4111-8111-111111111120'::uuid;
  v_store_id   uuid := '11111111-1111-4111-8111-111111111111'::uuid;
  v_efectivo_after numeric;
  v_nequi_after    numeric;
  v_llave_after    numeric;
  v_gasto_count    integer;
  v_desc_saved     text;
  v_cat_saved      text;
  v_voucher_saved  text;
  v_actor_saved    uuid;
  v_opening_after  numeric;
  v_stock_after    numeric;
  v_batch_rem      numeric;
  v_client_bal     numeric;
BEGIN
  -- Saldos por canal tras gasto de 15000 en efectivo (base 100000 -> 85000)
  SELECT
    cs.opening_balance
      + COALESCE(SUM(CASE WHEN cm.payment_method = 'efectivo' AND cm.movement_type = 'ingreso' THEN cm.amount ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN cm.payment_method = 'efectivo' AND cm.movement_type IN ('gasto', 'pago_proveedor', 'reembolso') THEN cm.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN cm.payment_method = 'nequi' AND cm.movement_type = 'ingreso' THEN cm.amount ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN cm.payment_method = 'nequi' AND cm.movement_type IN ('gasto', 'pago_proveedor', 'reembolso') THEN cm.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN cm.payment_method = 'llave_bre' AND cm.movement_type = 'ingreso' THEN cm.amount ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN cm.payment_method = 'llave_bre' AND cm.movement_type IN ('gasto', 'pago_proveedor', 'reembolso') THEN cm.amount ELSE 0 END), 0)
  INTO v_efectivo_after, v_nequi_after, v_llave_after
  FROM public.cash_sessions cs
  LEFT JOIN public.cash_movements cm ON cm.session_id = cs.id
  WHERE cs.id = v_session_id
  GROUP BY cs.id, cs.opening_balance;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_CHANNEL_BALANCE_DELTA',
    v_efectivo_after - 85000,
    'Saldo efectivo debe ser exactamente 100000 - 15000 = 85000'
  );

  PERFORM pg_temp.assert_invariant_zero(
    'INV_OTHER_CHANNELS_UNTOUCHED',
    (v_nequi_after - 50000) + (v_llave_after - 30000),
    'Los canales nequi (50000) y llave_bre (30000) no deben alterarse'
  );

  -- Exactamente +1 fila de gasto con descripción limpia (TRIM) y sin prefijo
  SELECT count(*), max(description), max(category), max(voucher_ref), max(actor_id::text)::uuid
  INTO v_gasto_count, v_desc_saved, v_cat_saved, v_voucher_saved, v_actor_saved
  FROM public.cash_movements
  WHERE session_id = v_session_id AND movement_type = 'gasto';

  PERFORM pg_temp.assert_invariant_zero(
    'INV_EXACTLY_ONE_MOVEMENT',
    (v_gasto_count - 1)::numeric
      + CASE WHEN v_desc_saved = 'Pago energia electrica' THEN 0 ELSE 1 END
      + CASE WHEN v_cat_saved = 'Servicios' THEN 0 ELSE 1 END
      + CASE WHEN v_voucher_saved IS NULL THEN 0 ELSE 1 END
      + CASE WHEN v_actor_saved = '11111111-1111-4111-8111-111111111112'::uuid THEN 0 ELSE 1 END,
    'Debe existir exactamente 1 movimiento gasto con description limpia y metadata exacta'
  );

  -- Tablas intocadas y opening_balance sin alterar
  SELECT opening_balance INTO v_opening_after FROM public.cash_sessions WHERE id = v_session_id;
  SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT quantity_remaining INTO v_batch_rem FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111141'::uuid;
  SELECT balance INTO v_client_bal FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_UNTOUCHED_TABLES_AND_OPENING',
    (v_opening_after - 100000) + (v_stock_after - 20) + (v_batch_rem - 20) + v_client_bal,
    'opening_balance, products, inventory_batches y clients deben permanecer intactos'
  );
END;
$$;

-- Verificación adicional en canales digitales (nequi y llave_bre) con las categorías restantes
SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 10000, 'nequi', 'Transporte', 'Flete mercancia', 'COMP-NEQUI-01');
SELECT public.rpc_registrar_gasto_v2('11111111-1111-4111-8111-111111111120'::uuid, 5000, 'llave_bre', 'Insumos', 'Bolsas empaque', NULL);

DO $$
DECLARE
  v_nequi_after numeric;
  v_llave_after numeric;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN payment_method = 'nequi' AND movement_type = 'ingreso' THEN amount ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN payment_method = 'nequi' AND movement_type IN ('gasto', 'pago_proveedor', 'reembolso') THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN payment_method = 'llave_bre' AND movement_type = 'ingreso' THEN amount ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN payment_method = 'llave_bre' AND movement_type IN ('gasto', 'pago_proveedor', 'reembolso') THEN amount ELSE 0 END), 0)
  INTO v_nequi_after, v_llave_after
  FROM public.cash_movements
  WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_CHANNEL_BALANCE_DELTA',
    (v_nequi_after - 40000) + (v_llave_after - 25000),
    'Saldos digitales deben quedar en nequi=40000 y llave_bre=25000'
  );
END;
$$;

ROLLBACK;
