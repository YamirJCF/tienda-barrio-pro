-- =============================================================================
-- Test Caja Negra de Contrato: rpc_procesar_venta_v3 (Fase 2 — Capa 2)
-- Generado desde contracts/rpc/rpc_procesar_venta_v3.contract.json
-- Cubre el 100% de las 31 reglas del contrato (8 permisos, 13 errores, 10 invariantes)
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- SETUP EFÍMERO DE DATOS ADICIONALES DENTRO DE BEGIN ... ROLLBACK
-- -----------------------------------------------------------------------------

-- Alinear pass_date de los pases diarios fixture a America/Bogota (evita falsos
-- negativos entre las 19:00 y 23:59 hora Colombia respecto a CURRENT_DATE UTC)
UPDATE public.daily_passes
SET pass_date = (now() AT TIME ZONE 'America/Bogota')::date
WHERE id IN (
  '11111111-1111-4111-8111-111111111117'::uuid,
  '11111111-1111-4111-8111-111111111118'::uuid
);

-- Habilitar canFiar = true en employee_a_cash (auth ...1116) para PERM_EMPLOYEE_FIADO_ALLOWED
UPDATE public.employees
SET permissions = jsonb_set(permissions, '{canFiar}', 'true'::jsonb)
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

-- Sesión cerrada en Tienda A para pruebas de sincronización offline tardía (INV_OFFLINE_LATE_SYNC_AUDIT)
INSERT INTO public.cash_sessions (
  id, store_id, opened_by, closed_by, opening_balance, expected_balance, actual_balance, difference,
  status, opened_at, closed_at, opened_by_name, opened_by_role, closed_by_name, closed_by_role
)
VALUES (
  '11111111-1111-4111-8111-111111111128'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  '11111111-1111-4111-8111-111111111112'::uuid,
  '11111111-1111-4111-8111-111111111112'::uuid,
  50000, 50000, 50000, 0,
  'closed', now() - interval '30 hours', now() - interval '2 hours',
  'Owner Fixture A', 'owner', 'Owner Fixture A', 'owner'
)
ON CONFLICT (id) DO NOTHING;

-- Sesión de Tienda B vencida (>= 24h) + producto en Tienda B para ERR_SHIFT_EXPIRED_24H
UPDATE public.cash_sessions
SET opened_at = now() - interval '25 hours'
WHERE id = '22222222-2222-4222-8222-222222222230'::uuid;

INSERT INTO public.products (id, store_id, name, plu, price, cost_price, current_stock, min_stock, measurement_unit, is_weighable, is_active)
VALUES (
  '22222222-2222-4222-8222-222222222240'::uuid,
  '22222222-2222-4222-8222-222222222221'::uuid,
  'Producto Fixture B', 'FIX-B01', 5000, 3000, 10, 2, 'unidad', false, true
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_batches (id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price)
VALUES (
  '22222222-2222-4222-8222-222222222241'::uuid,
  '22222222-2222-4222-8222-222222222240'::uuid,
  10, 10, 3000, 5000
)
ON CONFLICT (id) DO NOTHING;

-- Producto FIFO multi-lote en Tienda A (lote viejo=3 a $2000, lote nuevo=5 a $4000)
INSERT INTO public.products (id, store_id, name, plu, price, cost_price, current_stock, min_stock, measurement_unit, supplier_id, is_weighable, is_active)
VALUES (
  '11111111-1111-4111-8111-111111111142'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  'Producto FIFO MultiLote', 'FIX-FIFO', 5000, 3000, 8, 1, 'unidad',
  '11111111-1111-4111-8111-111111111130'::uuid, false, true
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_batches (id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price, created_at)
VALUES
  (
    '11111111-1111-4111-8111-111111111143'::uuid,
    '11111111-1111-4111-8111-111111111142'::uuid,
    3, 3, 2000, 5000, now() - interval '2 days'
  ),
  (
    '11111111-1111-4111-8111-111111111144'::uuid,
    '11111111-1111-4111-8111-111111111142'::uuid,
    5, 5, 4000, 5000, now() - interval '1 day'
  )
ON CONFLICT (id) DO NOTHING;

-- Producto pesable en Tienda A ($10000/kg) para INV_WEIGHABLE_ROUNDING_50
INSERT INTO public.products (id, store_id, name, plu, price, cost_price, current_stock, min_stock, measurement_unit, supplier_id, is_weighable, is_active)
VALUES (
  '11111111-1111-4111-8111-111111111145'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  'Queso Pesable Fixture', 'FIX-PESO', 10000, 6000, 10, 1, 'kg',
  '11111111-1111-4111-8111-111111111130'::uuid, true, true
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_batches (id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price)
VALUES (
  '11111111-1111-4111-8111-111111111146'::uuid,
  '11111111-1111-4111-8111-111111111145'::uuid,
  10, 10, 6000, 10000
)
ON CONFLICT (id) DO NOTHING;

-- Producto de alto valor en Tienda A ($150000) para ERR_CREDIT_LIMIT_EXCEEDED
INSERT INTO public.products (id, store_id, name, plu, price, cost_price, current_stock, min_stock, measurement_unit, supplier_id, is_weighable, is_active)
VALUES (
  '11111111-1111-4111-8111-111111111147'::uuid,
  '11111111-1111-4111-8111-111111111111'::uuid,
  'Bulto Arroz Caro', 'FIX-CARO', 150000, 100000, 5, 1, 'unidad',
  '11111111-1111-4111-8111-111111111130'::uuid, false, true
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_batches (id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price)
VALUES (
  '11111111-1111-4111-8111-111111111148'::uuid,
  '11111111-1111-4111-8111-111111111147'::uuid,
  5, 5, 100000, 150000
)
ON CONFLICT (id) DO NOTHING;

-- Tienda C sin ninguna sesión de caja para ERR_NO_OPEN_CASH_SESSION y PERM_OWNER_FIADO_ALLOWED / INV_FIADO_DEBT_AND_LEDGER sin caja abierta
INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous, created_at, updated_at)
VALUES (
  '33333333-3333-4333-8333-333333333332'::uuid,
  'authenticated', 'authenticated', 'owner.c@fixture.local', now(),
  '{"provider":"email","providers":["email"],"account_kind":"store_member"}'::jsonb, '{}'::jsonb,
  false, false, now(), now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.stores (id, name, slug, subscription_plan, default_credit_limit)
VALUES ('33333333-3333-4333-8333-333333333331'::uuid, 'Tienda Fixture C', 'tienda-fixture-c', 'pro', 100000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.admin_profiles (id, store_id, role, is_verified)
VALUES ('33333333-3333-4333-8333-333333333332'::uuid, '33333333-3333-4333-8333-333333333331'::uuid, 'owner', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.employees (id, store_id, name, username, pin_hash, is_active, permissions)
VALUES (
  '33333333-3333-4333-8333-333333333332'::uuid,
  '33333333-3333-4333-8333-333333333331'::uuid,
  'Owner Fixture C', 'owner_fixture_c', 'fixture_pin_owner_c', true,
  '{"canFiar": true, "canManageRefunds": true, "canOpenCloseCash": true, "canManageInventory": true}'::jsonb
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.products (id, store_id, name, plu, price, cost_price, current_stock, min_stock, measurement_unit, is_weighable, is_active)
VALUES (
  '33333333-3333-4333-8333-333333333340'::uuid,
  '33333333-3333-4333-8333-333333333331'::uuid,
  'Producto Fixture C', 'FIX-C01', 5000, 3000, 20, 2, 'unidad', false, true
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_batches (id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price)
VALUES (
  '33333333-3333-4333-8333-333333333341'::uuid,
  '33333333-3333-4333-8333-333333333340'::uuid,
  20, 20, 3000, 5000
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.clients (id, store_id, name, id_number, phone, credit_limit, balance)
VALUES (
  '33333333-3333-4333-8333-333333333350'::uuid,
  '33333333-3333-4333-8333-333333333331'::uuid,
  'Cliente Fixture C', 'CC-3000001', '3000000003', 100000, 0
)
ON CONFLICT (id) DO NOTHING;

-- Ejecutar TODAS las pruebas bajo roles reales no-superusuario
SET LOCAL ROLE authenticated;

-- -----------------------------------------------------------------------------
-- 1. PERMISOS Y AISLAMIENTO (8 reglas del contrato)
-- -----------------------------------------------------------------------------

-- PERM_OWNER_CASH_ALLOWED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);
SELECT pg_temp.assert_permission_allowed(
  'PERM_OWNER_CASH_ALLOWED',
  $$SELECT public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  )$$
);

-- PERM_EMPLOYEE_BASIC_CASH_ALLOWED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_allowed(
  'PERM_EMPLOYEE_BASIC_CASH_ALLOWED',
  $$SELECT public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  )$$
);

-- PERM_OWNER_FIADO_ALLOWED (en Tienda C sin caja abierta)
SELECT pg_temp.set_jwt_claims('33333333-3333-4333-8333-333333333332'::uuid);
SELECT pg_temp.assert_permission_allowed(
  'PERM_OWNER_FIADO_ALLOWED',
  $$SELECT public.rpc_procesar_venta_v3(
    '33333333-3333-4333-8333-333333333331'::uuid,
    '33333333-3333-4333-8333-333333333350'::uuid,
    'fiado',
    0,
    '[{"product_id":"33333333-3333-4333-8333-333333333340","quantity":1}]'::jsonb
  )$$
);

-- PERM_EMPLOYEE_FIADO_ALLOWED (employee_a_cash con canFiar=true)
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid);
SELECT pg_temp.assert_permission_allowed(
  'PERM_EMPLOYEE_FIADO_ALLOWED',
  $$SELECT public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111150'::uuid,
    'fiado',
    0,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  )$$
);

-- PERM_EMPLOYEE_FIADO_DENIED (employee_a_basic sin canFiar)
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
  'PERM_EMPLOYEE_FIADO_DENIED',
  $$SELECT public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111150'::uuid,
    'fiado',
    0,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  )$$,
  '(42501|PERMISSION_DENIED|Unauthorized|permission denied)'
);

-- PERM_EMPLOYEE_OTHER_BENEFICIARY_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
  'PERM_EMPLOYEE_OTHER_BENEFICIARY_DENIED',
  $$SELECT public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'consumo_personal',
    0,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
    NULL, NULL, false, NULL, NULL,
    '11111111-1111-4111-8111-111111111114'::uuid
  )$$,
  '(42501|PERMISSION_DENIED|Unauthorized|permission denied)'
);

-- PERM_CROSS_TENANT_DENIED (owner_b sobre store_a)
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
SELECT pg_temp.assert_permission_denied(
  'PERM_CROSS_TENANT_DENIED',
  $$SELECT public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  )$$,
  'STORE_ACCESS_DENIED'
);

-- PERM_ANON_DENIED (rol anon sin GRANT EXECUTE)
SET LOCAL ROLE anon;
SELECT pg_temp.clear_jwt_claims();
SELECT pg_temp.assert_permission_denied(
  'PERM_ANON_DENIED',
  $$SELECT public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  )$$,
  '(42501|permission denied)'
);

-- Restaurar rol authenticated como owner_a
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

-- -----------------------------------------------------------------------------
-- 2. ERRORES DE NEGOCIO (13 reglas del contrato) + INV_ATOMIC_ROLLBACK_ON_ERROR
-- -----------------------------------------------------------------------------
DO $err_block$
DECLARE
  v_sales_before integer;
  v_items_before integer;
  v_batches_before integer;
  v_cash_mov_before integer;
  v_inv_mov_before integer;
  v_ledger_before integer;
  v_audit_before integer;
  v_stock_before numeric;
  v_balance_before numeric;

  v_sales_after integer;
  v_items_after integer;
  v_batches_after integer;
  v_cash_mov_after integer;
  v_inv_mov_after integer;
  v_ledger_after integer;
  v_audit_after integer;
  v_stock_after numeric;
  v_balance_after numeric;

  v_51_items jsonb;
BEGIN
  SELECT count(*) INTO v_sales_before FROM public.sales WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT count(*) INTO v_items_before FROM public.sale_items si JOIN public.sales s ON s.id = si.sale_id WHERE s.store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT count(*) INTO v_batches_before FROM public.sale_item_batches sib JOIN public.sale_items si ON si.id = sib.sale_item_id JOIN public.sales s ON s.id = si.sale_id WHERE s.store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT count(*) INTO v_cash_mov_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
  SELECT count(*) INTO v_inv_mov_before FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT count(*) INTO v_ledger_before FROM public.client_ledger WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT count(*) INTO v_audit_before FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT balance INTO v_balance_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

  -- ERR_EMPTY_CART (NULL y arreglo vacío)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_EMPTY_CART',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'efectivo', 0, NULL)$$,
    'EMPTY_CART'
  );
  PERFORM pg_temp.assert_rpc_error(
    'ERR_EMPTY_CART',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'efectivo', 0, '[]'::jsonb)$$,
    'EMPTY_CART'
  );

  -- ERR_CART_LIMIT_EXCEEDED (> 50 ítems)
  SELECT jsonb_agg(jsonb_build_object('product_id', '11111111-1111-4111-8111-111111111140', 'quantity', 1))
  INTO v_51_items
  FROM generate_series(1, 51);

  PERFORM pg_temp.assert_rpc_error(
    'ERR_CART_LIMIT_EXCEEDED',
    format($$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'efectivo', 255000, %L::jsonb)$$, v_51_items::text),
    'CART_LIMIT_EXCEEDED'
  );

  -- ERR_INVALID_PAYMENT_METHOD
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INVALID_PAYMENT_METHOD',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'tarjeta', 5000, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb)$$,
    'INVALID_PAYMENT_METHOD'
  );

  -- ERR_INVALID_QUANTITY
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INVALID_QUANTITY',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'efectivo', 5000, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":0}]'::jsonb)$$,
    'INVALID_QUANTITY'
  );

  -- ERR_PRODUCT_NOT_FOUND
  PERFORM pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'efectivo', 5000, '[{"product_id":"99999999-9999-4999-8999-999999999999","quantity":1}]'::jsonb)$$,
    'PRODUCT_NOT_FOUND'
  );

  -- ERR_INSUFFICIENT_STOCK_FIFO
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INSUFFICIENT_STOCK_FIFO',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'efectivo', 5000000, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":999}]'::jsonb)$$,
    'Stock insuficiente'
  );

  -- ERR_NO_OPEN_CASH_SESSION (en Tienda C sin caja abierta)
  PERFORM pg_temp.set_jwt_claims('33333333-3333-4333-8333-333333333332'::uuid);
  PERFORM pg_temp.assert_rpc_error(
    'ERR_NO_OPEN_CASH_SESSION',
    $$SELECT public.rpc_procesar_venta_v3('33333333-3333-4333-8333-333333333331'::uuid, NULL, 'efectivo', 5000, '[{"product_id":"33333333-3333-4333-8333-333333333340","quantity":1}]'::jsonb)$$,
    'NO_OPEN_CASH_SESSION'
  );

  -- ERR_SHIFT_EXPIRED_24H (en Tienda B con sesión >= 24h)
  PERFORM pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
  PERFORM pg_temp.assert_rpc_error(
    'ERR_SHIFT_EXPIRED_24H',
    $$SELECT public.rpc_procesar_venta_v3('22222222-2222-4222-8222-222222222221'::uuid, NULL, 'efectivo', 5000, '[{"product_id":"22222222-2222-4222-8222-222222222240","quantity":1}]'::jsonb)$$,
    'SHIFT_EXPIRED_24H'
  );

  -- Restaurar owner_a
  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

  -- ERR_INSUFFICIENT_PAYMENT
  PERFORM pg_temp.assert_rpc_error(
    'ERR_INSUFFICIENT_PAYMENT',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'efectivo', 1000, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb)$$,
    'INSUFFICIENT_PAYMENT'
  );

  -- ERR_CLIENT_REQUIRED
  PERFORM pg_temp.assert_rpc_error(
    'ERR_CLIENT_REQUIRED',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'fiado', 0, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb)$$,
    'CLIENT_REQUIRED'
  );

  -- ERR_CLIENT_NOT_FOUND
  PERFORM pg_temp.assert_rpc_error(
    'ERR_CLIENT_NOT_FOUND',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, '99999999-9999-4999-8999-999999999999'::uuid, 'fiado', 0, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb)$$,
    'CLIENT_NOT_FOUND'
  );

  -- ERR_CREDIT_LIMIT_EXCEEDED ($150000 > cupo $100000)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_CREDIT_LIMIT_EXCEEDED',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111150'::uuid, 'fiado', 0, '[{"product_id":"11111111-1111-4111-8111-111111111147","quantity":1}]'::jsonb)$$,
    'CREDIT_LIMIT_EXCEEDED'
  );

  -- ERR_EMPLOYEE_NOT_FOUND (en consumo_personal con beneficiario inexistente)
  PERFORM pg_temp.assert_rpc_error(
    'ERR_EMPLOYEE_NOT_FOUND',
    $$SELECT public.rpc_procesar_venta_v3('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'consumo_personal', 0, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb, NULL, NULL, false, NULL, NULL, '99999999-9999-4999-8999-999999999999'::uuid)$$,
    'EMPLOYEE_NOT_FOUND'
  );

  -- INV_ATOMIC_ROLLBACK_ON_ERROR: 0 filas nuevas y saldos/stock intactos en Tienda A
  SELECT count(*) INTO v_sales_after FROM public.sales WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT count(*) INTO v_items_after FROM public.sale_items si JOIN public.sales s ON s.id = si.sale_id WHERE s.store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT count(*) INTO v_batches_after FROM public.sale_item_batches sib JOIN public.sale_items si ON si.id = sib.sale_item_id JOIN public.sales s ON s.id = si.sale_id WHERE s.store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT count(*) INTO v_cash_mov_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
  SELECT count(*) INTO v_inv_mov_after FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT count(*) INTO v_ledger_after FROM public.client_ledger WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT count(*) INTO v_audit_after FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT balance INTO v_balance_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_ATOMIC_ROLLBACK_ON_ERROR',
    (v_sales_after - v_sales_before)
    + (v_items_after - v_items_before)
    + (v_batches_after - v_batches_before)
    + (v_cash_mov_after - v_cash_mov_before)
    + (v_inv_mov_after - v_inv_mov_before)
    + (v_ledger_after - v_ledger_before)
    + (v_audit_after - v_audit_before)
    + (v_stock_after - v_stock_before)
    + (v_balance_after - v_balance_before),
    'Errores deben dejar 0 filas nuevas y saldos/stock intactos'
  );
END;
$err_block$;

-- -----------------------------------------------------------------------------
-- 3. INVARIANTES DE NEGOCIO (9 restantes)
-- -----------------------------------------------------------------------------
DO $inv_block$
DECLARE
  v_res jsonb;
  v_sale_id uuid;
  v_stock_before numeric;
  v_stock_after numeric;
  v_batch_rem_before numeric;
  v_batch_rem_after numeric;
  v_cash_cnt_before integer;
  v_cash_cnt_after integer;
  v_inv_cnt_before integer;
  v_inv_cnt_after integer;
  v_sale_items_cnt integer;
  v_sale_total numeric;
  v_change_given numeric;
  v_cash_amount numeric;

  -- Digital
  v_nequi_cnt_before integer;
  v_nequi_cnt_after integer;
  v_llave_cnt_before integer;
  v_llave_cnt_after integer;

  -- Fiado
  v_client_c_bal_before numeric;
  v_client_c_bal_after numeric;
  v_ledger_c_before integer;
  v_ledger_c_after integer;
  v_cash_c_before integer;
  v_cash_c_after integer;

  -- Consumo personal
  v_client_a_bal_before numeric;
  v_client_a_bal_after numeric;
  v_cp_total numeric;
  v_cp_received numeric;
  v_cp_item_sub numeric;
  v_cp_inv_ben uuid;

  -- Idempotency
  v_idem_key uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid;
  v_res_replay jsonb;
  v_sales_before integer;
  v_sales_after integer;

  -- FIFO
  v_b1_rem numeric;
  v_b2_rem numeric;
  v_fifo_unit_cost numeric;

  -- Weighable
  v_weigh_total numeric;
  v_weigh_rounding numeric;

  -- Client ID ignored
  v_ignored_client_id uuid;

  -- Offline late sync
  v_exp_bal_before numeric;
  v_exp_bal_after numeric;
  v_audit_before integer;
  v_audit_after integer;
BEGIN
  -- Asegurar contexto owner_a
  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

  -- 1) INV_CASH_SALE_AND_CHANGE
  SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT quantity_remaining INTO v_batch_rem_before FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111141'::uuid;
  SELECT count(*) INTO v_cash_cnt_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid AND movement_type = 'ingreso' AND payment_method = 'efectivo';
  SELECT count(*) INTO v_inv_cnt_before FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid AND movement_type = 'venta';

  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    20000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":2}]'::jsonb
  );
  v_sale_id := (v_res -> 'data' ->> 'sale_id')::uuid;

  SELECT total, change_given INTO v_sale_total, v_change_given FROM public.sales WHERE id = v_sale_id;
  SELECT count(*) INTO v_sale_items_cnt FROM public.sale_items WHERE sale_id = v_sale_id;
  SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
  SELECT quantity_remaining INTO v_batch_rem_after FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111141'::uuid;
  SELECT count(*) INTO v_cash_cnt_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid AND movement_type = 'ingreso' AND payment_method = 'efectivo';
  SELECT amount INTO v_cash_amount FROM public.cash_movements WHERE sale_id = v_sale_id;
  SELECT count(*) INTO v_inv_cnt_after FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid AND movement_type = 'venta';

  PERFORM pg_temp.assert_invariant_zero(
    'INV_CASH_SALE_AND_CHANGE',
    (v_sale_total - 10000)
    + (v_change_given - 10000)
    + (v_cash_amount - 10000)
    + (v_sale_items_cnt - 1)
    + ((v_cash_cnt_after - v_cash_cnt_before) - 1)
    + ((v_inv_cnt_after - v_inv_cnt_before) - 1)
    + ((v_stock_before - v_stock_after) - 2)
    + ((v_batch_rem_before - v_batch_rem_after) - 2),
    'Venta efectivo debe cuadrar total, cambio, caja, kardex y lote'
  );

  -- 2) INV_DIGITAL_SALE (nequi y llave_bre)
  SELECT count(*) INTO v_nequi_cnt_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid AND payment_method = 'nequi' AND movement_type = 'ingreso';
  SELECT count(*) INTO v_llave_cnt_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid AND payment_method = 'llave_bre' AND movement_type = 'ingreso';

  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid, NULL, 'nequi', 5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  );
  v_change_given := (v_res -> 'data' ->> 'change_given')::numeric;

  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid, NULL, 'llave_bre', 5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  );

  SELECT count(*) INTO v_nequi_cnt_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid AND payment_method = 'nequi' AND movement_type = 'ingreso';
  SELECT count(*) INTO v_llave_cnt_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid AND payment_method = 'llave_bre' AND movement_type = 'ingreso';

  PERFORM pg_temp.assert_invariant_zero(
    'INV_DIGITAL_SALE',
    v_change_given
    + ((v_res -> 'data' ->> 'change_given')::numeric)
    + ((v_nequi_cnt_after - v_nequi_cnt_before) - 1)
    + ((v_llave_cnt_after - v_llave_cnt_before) - 1),
    'Ventas digitales deben registrar change_given=0 e ingreso en su canal exacto'
  );

  -- 3) INV_FIADO_DEBT_AND_LEDGER (en Tienda C sin caja abierta)
  PERFORM pg_temp.set_jwt_claims('33333333-3333-4333-8333-333333333332'::uuid);
  SELECT balance INTO v_client_c_bal_before FROM public.clients WHERE id = '33333333-3333-4333-8333-333333333350'::uuid;
  SELECT count(*) INTO v_ledger_c_before FROM public.client_ledger WHERE client_id = '33333333-3333-4333-8333-333333333350'::uuid AND transaction_type = 'venta_fiado';
  SELECT count(*) INTO v_cash_c_before FROM public.cash_movements cm JOIN public.cash_sessions cs ON cs.id = cm.session_id WHERE cs.store_id = '33333333-3333-4333-8333-333333333331'::uuid;

  v_res := public.rpc_procesar_venta_v3(
    '33333333-3333-4333-8333-333333333331'::uuid,
    '33333333-3333-4333-8333-333333333350'::uuid,
    'fiado',
    0,
    '[{"product_id":"33333333-3333-4333-8333-333333333340","quantity":2}]'::jsonb
  );

  SELECT balance INTO v_client_c_bal_after FROM public.clients WHERE id = '33333333-3333-4333-8333-333333333350'::uuid;
  SELECT count(*) INTO v_ledger_c_after FROM public.client_ledger WHERE client_id = '33333333-3333-4333-8333-333333333350'::uuid AND transaction_type = 'venta_fiado';
  SELECT count(*) INTO v_cash_c_after FROM public.cash_movements cm JOIN public.cash_sessions cs ON cs.id = cm.session_id WHERE cs.store_id = '33333333-3333-4333-8333-333333333331'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_FIADO_DEBT_AND_LEDGER',
    ((v_client_c_bal_after - v_client_c_bal_before) - 10000)
    + ((v_ledger_c_after - v_ledger_c_before) - 1)
    + (v_cash_c_after - v_cash_c_before),
    'Fiado debe sumar deuda en cliente y ledger con 0 filas en cash_movements'
  );

  -- Restaurar owner_a
  PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

  -- 4) INV_PERSONAL_CONSUMPTION_ZERO
  SELECT count(*) INTO v_cash_cnt_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
  SELECT balance INTO v_client_a_bal_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'consumo_personal',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
    NULL, NULL, false, NULL, NULL,
    '11111111-1111-4111-8111-111111111113'::uuid
  );
  v_sale_id := (v_res -> 'data' ->> 'sale_id')::uuid;

  SELECT total, amount_received INTO v_cp_total, v_cp_received FROM public.sales WHERE id = v_sale_id;
  SELECT subtotal INTO v_cp_item_sub FROM public.sale_items WHERE sale_id = v_sale_id;
  SELECT count(*) INTO v_cash_cnt_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
  SELECT balance INTO v_client_a_bal_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
  SELECT beneficiary_employee_id INTO v_cp_inv_ben
  FROM public.inventory_movements
  WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid
    AND movement_type = 'consumo_personal'
  ORDER BY created_at DESC LIMIT 1;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_PERSONAL_CONSUMPTION_ZERO',
    v_cp_total
    + v_cp_received
    + v_cp_item_sub
    + (v_cash_cnt_after - v_cash_cnt_before)
    + (v_client_a_bal_after - v_client_a_bal_before)
    + CASE WHEN v_cp_inv_ben = '11111111-1111-4111-8111-111111111113'::uuid THEN 0 ELSE 1 END,
    'consumo_personal debe quedar en $0 sin tocar caja ni clientes y registrar beneficiary_employee_id'
  );

  -- 5) INV_IDEMPOTENCY_REPLAY (p_idempotency_key)
  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
    v_idem_key,
    'local-idem-001'
  );

  SELECT count(*) INTO v_sales_before FROM public.sales WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

  v_res_replay := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
    v_idem_key,
    'local-idem-001'
  );

  SELECT count(*) INTO v_sales_after FROM public.sales WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
  SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_IDEMPOTENCY_REPLAY',
    (v_sales_after - v_sales_before)
    + (v_stock_before - v_stock_after)
    + CASE WHEN (v_res_replay ->> 'code') = 'DUPLICATE_RESOLVED' THEN 0 ELSE 1 END
    + CASE WHEN (v_res_replay -> 'data' ->> 'is_idempotent_replay')::boolean IS TRUE THEN 0 ELSE 1 END,
    'Reintento idempotente debe devolver DUPLICATE_RESOLVED sin duplicar venta ni stock'
  );

  -- 6) INV_FIFO_MULTI_BATCH (3 del lote viejo a $2000 + 2 del lote nuevo a $4000 = costo ponderado $2800)
  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    25000,
    '[{"product_id":"11111111-1111-4111-8111-111111111142","quantity":5}]'::jsonb
  );
  v_sale_id := (v_res -> 'data' ->> 'sale_id')::uuid;

  SELECT quantity_remaining INTO v_b1_rem FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111143'::uuid;
  SELECT quantity_remaining INTO v_b2_rem FROM public.inventory_batches WHERE id = '11111111-1111-4111-8111-111111111144'::uuid;
  SELECT unit_cost INTO v_fifo_unit_cost FROM public.sale_items WHERE sale_id = v_sale_id;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_FIFO_MULTI_BATCH',
    v_b1_rem
    + (v_b2_rem - 3)
    + (v_fifo_unit_cost - 2800),
    'FIFO debe agotar lote viejo (0), dejar 3 en el nuevo y calcular unit_cost=2800'
  );

  -- 7) INV_WEIGHABLE_ROUNDING_50 (0.333 kg * $10000 = 3330 -> FLOOR(3330/50)*50 = 3300, diff = 30)
  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    3300,
    '[{"product_id":"11111111-1111-4111-8111-111111111145","quantity":0.333}]'::jsonb
  );
  v_sale_id := (v_res -> 'data' ->> 'sale_id')::uuid;

  SELECT total, rounding_difference INTO v_weigh_total, v_weigh_rounding FROM public.sales WHERE id = v_sale_id;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_WEIGHABLE_ROUNDING_50',
    (v_weigh_total - 3300) + (v_weigh_rounding - 30),
    'Producto pesable debe redondear a múltiplo inferior de $50 y registrar rounding_difference=30'
  );

  -- 8) INV_CLIENT_ID_IGNORED_NON_FIADO
  SELECT balance INTO v_client_a_bal_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
  SELECT count(*) INTO v_ledger_c_before FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid;

  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111150'::uuid,
    'efectivo',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb
  );
  v_sale_id := (v_res -> 'data' ->> 'sale_id')::uuid;

  SELECT client_id INTO v_ignored_client_id FROM public.sales WHERE id = v_sale_id;
  SELECT balance INTO v_client_a_bal_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
  SELECT count(*) INTO v_ledger_c_after FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid;

  PERFORM pg_temp.assert_invariant_zero(
    'INV_CLIENT_ID_IGNORED_NON_FIADO',
    CASE WHEN v_ignored_client_id IS NULL THEN 0 ELSE 1 END
    + (v_client_a_bal_after - v_client_a_bal_before)
    + (v_ledger_c_after - v_ledger_c_before),
    'p_client_id debe ser forzado a NULL fuera de fiado sin afectar saldo ni ledger'
  );

  -- 9) INV_OFFLINE_LATE_SYNC_AUDIT (p_is_offline_sync=true sobre sesión cerrada ...1128)
  SELECT expected_balance INTO v_exp_bal_before FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111128'::uuid;
  SELECT count(*) INTO v_audit_before FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND event_type = 'LATE_SYNC_UPDATE';

  v_res := public.rpc_procesar_venta_v3(
    '11111111-1111-4111-8111-111111111111'::uuid,
    NULL,
    'efectivo',
    5000,
    '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
    NULL,
    'local-offline-late-001',
    true,
    '11111111-1111-4111-8111-111111111128'::uuid,
    '11111111-1111-4111-8111-111111111113'::uuid,
    NULL
  );

  SELECT expected_balance INTO v_exp_bal_after FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111128'::uuid;
  SELECT count(*) INTO v_audit_after FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND event_type = 'LATE_SYNC_UPDATE';

  PERFORM pg_temp.assert_invariant_zero(
    'INV_OFFLINE_LATE_SYNC_AUDIT',
    ((v_exp_bal_after - v_exp_bal_before) - 5000)
    + ((v_audit_after - v_audit_before) - 1),
    'Offline late sync debe sumar expected_balance y crear +1 audit_logs LATE_SYNC_UPDATE'
  );
END;
$inv_block$;

ROLLBACK;
