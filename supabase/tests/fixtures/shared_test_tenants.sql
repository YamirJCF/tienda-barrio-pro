-- =============================================================================
-- BORRADOR PENDIENTE DE REVISIÓN DEL USUARIO (Fase 2 — Capa 2 / Caja Negra)
-- Archivo: supabase/tests/fixtures/shared_test_tenants.sql
-- Se ejecuta SIEMPRE dentro de la transacción BEGIN ... ROLLBACK de cada test.
-- Jamás se ejecuta en producción ni en migraciones.
-- =============================================================================

-- === BLIND_FIXTURE_HEADER_START ===
-- Identificadores deterministas disponibles en el fixture compartido:
--
-- TIENDA A (Tenant principal con datos completos):
--   store_a               = '11111111-1111-4111-8111-111111111111'::uuid
--   owner_a               = '11111111-1111-4111-8111-111111111112'::uuid  (admin_profiles.role = 'owner')
--   employee_a_basic      = '11111111-1111-4111-8111-111111111113'::uuid  (employees sin permisos elevados)
--   employee_a_cash       = '11111111-1111-4111-8111-111111111114'::uuid  (employees con canOpenCloseCash = true)
--   employee_a_basic_auth = '11111111-1111-4111-8111-111111111115'::uuid  (auth.users + daily_passes approved hoy para employee_a_basic)
--   employee_a_cash_auth  = '11111111-1111-4111-8111-111111111116'::uuid  (auth.users + daily_passes approved hoy para employee_a_cash)
--   daily_pass_a_basic    = '11111111-1111-4111-8111-111111111117'::uuid  (daily_passes status='approved', pass_date=CURRENT_DATE)
--   daily_pass_a_cash     = '11111111-1111-4111-8111-111111111118'::uuid  (daily_passes status='approved', pass_date=CURRENT_DATE)
--   session_a_open        = '11111111-1111-4111-8111-111111111120'::uuid  (cash_sessions status='open', opening_balance=100000)
--   movement_a_nequi      = '11111111-1111-4111-8111-111111111121'::uuid  (cash_movements ingreso nequi=50000)
--   movement_a_llave_bre  = '11111111-1111-4111-8111-111111111122'::uuid  (cash_movements ingreso llave_bre=30000)
--   supplier_a            = '11111111-1111-4111-8111-111111111130'::uuid
--   product_a             = '11111111-1111-4111-8111-111111111140'::uuid  (price=5000, cost_price=3000, current_stock=20)
--   batch_a               = '11111111-1111-4111-8111-111111111141'::uuid  (quantity_initial=20, quantity_remaining=20)
--   client_a              = '11111111-1111-4111-8111-111111111150'::uuid  (credit_limit=100000, balance=0)
--
-- TIENDA B (Tenant aislado para pruebas cross-tenant):
--   store_b               = '22222222-2222-4222-8222-222222222221'::uuid
--   owner_b               = '22222222-2222-4222-8222-222222222222'::uuid  (admin_profiles.role = 'owner')
--   session_b_open        = '22222222-2222-4222-8222-222222222230'::uuid  (cash_sessions status='open', opening_balance=50000)
--
-- Helpers obligatorios (pg_temp.*) disponibles bajo SET LOCAL ROLE authenticated / anon:
--   pg_temp.set_jwt_claims(p_user_id uuid, p_role text DEFAULT 'authenticated', p_extra jsonb DEFAULT '{}'::jsonb)
--   pg_temp.clear_jwt_claims()
--   pg_temp.assert_rpc_error(p_case_id text, p_sql text, p_expected_pattern text)
--   pg_temp.assert_permission_denied(p_case_id text, p_sql text, p_expected_pattern text DEFAULT '(42501|STORE_ACCESS_DENIED|ADMIN_ONLY|PERMISSION_DENIED|Unauthorized|permission denied)')
--   pg_temp.assert_permission_allowed(p_case_id text, p_sql text)
--   pg_temp.assert_invariant_zero(p_case_id text, p_delta numeric, p_message text)
-- === BLIND_FIXTURE_HEADER_END ===

-- -----------------------------------------------------------------------------
-- 1. Usuarios sintéticos en auth.users (solo en transacción efímera)
-- -----------------------------------------------------------------------------
INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous, created_at, updated_at)
VALUES
  (
    '11111111-1111-4111-8111-111111111112'::uuid,
    'authenticated', 'authenticated', 'owner.a@fixture.local', now(),
    '{"provider":"email","providers":["email"],"account_kind":"store_member"}'::jsonb, '{}'::jsonb,
    false, false, now(), now()
  ),
  (
    '11111111-1111-4111-8111-111111111115'::uuid,
    'authenticated', 'authenticated', 'emp.basic.a@fixture.local', now(),
    '{"provider":"email","providers":["email"],"account_kind":"store_member"}'::jsonb, '{}'::jsonb,
    false, false, now(), now()
  ),
  (
    '11111111-1111-4111-8111-111111111116'::uuid,
    'authenticated', 'authenticated', 'emp.cash.a@fixture.local', now(),
    '{"provider":"email","providers":["email"],"account_kind":"store_member"}'::jsonb, '{}'::jsonb,
    false, false, now(), now()
  ),
  (
    '22222222-2222-4222-8222-222222222222'::uuid,
    'authenticated', 'authenticated', 'owner.b@fixture.local', now(),
    '{"provider":"email","providers":["email"],"account_kind":"store_member"}'::jsonb, '{}'::jsonb,
    false, false, now(), now()
  )
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Tiendas A y B + Perfiles Admin
-- -----------------------------------------------------------------------------
INSERT INTO public.stores (id, name, slug, subscription_plan, default_credit_limit)
VALUES
  ('11111111-1111-4111-8111-111111111111'::uuid, 'Tienda Fixture A', 'tienda-fixture-a', 'pro', 100000),
  ('22222222-2222-4222-8222-222222222221'::uuid, 'Tienda Fixture B', 'tienda-fixture-b', 'pro', 100000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.admin_profiles (id, store_id, role, is_verified)
VALUES
  ('11111111-1111-4111-8111-111111111112'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'owner', true),
  ('22222222-2222-4222-8222-222222222222'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 'owner', true)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Empleados (incluye registro espejo de owner_a y owner_b por FK actor_id)
-- -----------------------------------------------------------------------------
INSERT INTO public.employees (id, store_id, name, username, is_active, permissions)
VALUES
  (
    '11111111-1111-4111-8111-111111111112'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Owner Fixture A', 'owner_fixture_a', true,
    '{"canFiar": true, "canManageRefunds": true, "canOpenCloseCash": true, "canManageInventory": true}'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222222'::uuid,
    '22222222-2222-4222-8222-222222222221'::uuid,
    'Owner Fixture B', 'owner_fixture_b', true,
    '{"canFiar": true, "canManageRefunds": true, "canOpenCloseCash": true, "canManageInventory": true}'::jsonb
  ),
  (
    '11111111-1111-4111-8111-111111111113'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Cajero Fixture Basico', 'cajero_fixture_a', true,
    '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb
  ),
  (
    '11111111-1111-4111-8111-111111111114'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Cajero Fixture Caja', 'cajero_caja_a', true,
    '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": true, "canManageInventory": false}'::jsonb
  )
ON CONFLICT (id) DO NOTHING;

-- Hashes de PIN aislados en schema "private" (aislamiento de credenciales)
INSERT INTO "private"."employee_credentials" (employee_id, pin_hash)
VALUES
  ('11111111-1111-4111-8111-111111111112'::uuid, 'fixture_pin_owner_a'),
  ('22222222-2222-4222-8222-222222222222'::uuid, 'fixture_pin_owner_b'),
  ('11111111-1111-4111-8111-111111111113'::uuid, 'fixture_pin_hash_1'),
  ('11111111-1111-4111-8111-111111111114'::uuid, 'fixture_pin_hash_2')
ON CONFLICT (employee_id) DO NOTHING;

-- Pases diarios activos (hoy, aprobados por owner_a) para simular sesiones reales de empleado
INSERT INTO public.daily_passes (
  id, employee_id, pass_date, status, device_fingerprint, retry_count,
  requested_at, resolved_at, resolved_by, store_id, auth_user_id, approved_at, approved_by
)
VALUES
  (
    '11111111-1111-4111-8111-111111111117'::uuid,
    '11111111-1111-4111-8111-111111111113'::uuid,
    (now() AT TIME ZONE 'America/Bogota')::date, 'approved', 'fixture-device-basic-a', 0,
    now(), now(), '11111111-1111-4111-8111-111111111112'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111115'::uuid,
    now(), '11111111-1111-4111-8111-111111111112'::uuid
  ),
  (
    '11111111-1111-4111-8111-111111111118'::uuid,
    '11111111-1111-4111-8111-111111111114'::uuid,
    (now() AT TIME ZONE 'America/Bogota')::date, 'approved', 'fixture-device-cash-a', 0,
    now(), now(), '11111111-1111-4111-8111-111111111112'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111116'::uuid,
    now(), '11111111-1111-4111-8111-111111111112'::uuid
  )
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. Sesiones de Caja Abiertas y Liquidez Base por Canal
-- -----------------------------------------------------------------------------
INSERT INTO public.cash_sessions (id, store_id, opened_by, opening_balance, status, opened_at, opened_by_name, opened_by_role)
VALUES
  (
    '11111111-1111-4111-8111-111111111120'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111112'::uuid,
    100000, 'open', now(), 'Owner A', 'owner'
  ),
  (
    '22222222-2222-4222-8222-222222222230'::uuid,
    '22222222-2222-4222-8222-222222222221'::uuid,
    '22222222-2222-4222-8222-222222222222'::uuid,
    50000, 'open', now(), 'Owner B', 'owner'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.cash_movements (id, session_id, movement_type, amount, description, payment_method, actor_id, actor_name, actor_role)
VALUES
  (
    '11111111-1111-4111-8111-111111111121'::uuid,
    '11111111-1111-4111-8111-111111111120'::uuid,
    'ingreso', 50000, 'Saldo inicial digital Nequi fixture', 'nequi',
    '11111111-1111-4111-8111-111111111112'::uuid, 'Owner A', 'owner'
  ),
  (
    '11111111-1111-4111-8111-111111111122'::uuid,
    '11111111-1111-4111-8111-111111111120'::uuid,
    'ingreso', 30000, 'Saldo inicial digital Llave Bre fixture', 'llave_bre',
    '11111111-1111-4111-8111-111111111112'::uuid, 'Owner A', 'owner'
  )
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Catálogo Base de Tienda A (Proveedor, Producto, Lote FIFO y Cliente)
-- -----------------------------------------------------------------------------
INSERT INTO public.suppliers (id, store_id, name, frequency_days, lead_time_days, is_default)
VALUES
  (
    '11111111-1111-4111-8111-111111111130'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Proveedor Fixture A', 7, 1, false
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.products (id, store_id, name, plu, price, cost_price, current_stock, min_stock, measurement_unit, supplier_id, is_active)
VALUES
  (
    '11111111-1111-4111-8111-111111111140'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Producto Fixture A', 'FIX-001', 5000, 3000, 20, 5, 'unidad',
    '11111111-1111-4111-8111-111111111130'::uuid, true
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_batches (id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price)
VALUES
  (
    '11111111-1111-4111-8111-111111111141'::uuid,
    '11111111-1111-4111-8111-111111111140'::uuid,
    20, 20, 3000, 5000
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.clients (id, store_id, name, id_number, phone, credit_limit, balance)
VALUES
  (
    '11111111-1111-4111-8111-111111111150'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Cliente Fixture A', 'CC-1000001', '3000000001', 100000, 0
  )
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 6. Helpers Obligatorios de Aserción y Contexto JWT (pg_temp.*)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.set_jwt_claims(
  p_user_id uuid,
  p_role text DEFAULT 'authenticated',
  p_extra jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_claims jsonb;
BEGIN
  v_claims := jsonb_build_object(
    'sub', p_user_id::text,
    'role', p_role,
    'aud', 'authenticated'
  ) || COALESCE(p_extra, '{}'::jsonb);
  PERFORM set_config('request.jwt.claims', v_claims::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user_id::text, true);
  PERFORM set_config('request.jwt.claim.role', p_role, true);
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.clear_jwt_claims()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.assert_rpc_error(
  p_case_id text,
  p_sql text,
  p_expected_pattern text
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_state text;
  v_msg text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    IF (v_state || ' ' || COALESCE(v_msg, '')) ~* p_expected_pattern THEN
      RETURN;
    END IF;
    RAISE EXCEPTION '[ASSERT_RPC_ERROR:%] Error recibido no coincide con patrón "%". Recibido: [%] %',
      p_case_id, p_expected_pattern, v_state, v_msg;
  END;

  RAISE EXCEPTION '[ASSERT_RPC_ERROR:%] Se esperaba error coincidente con "%", pero la ejecución terminó sin error.',
    p_case_id, p_expected_pattern;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.assert_permission_denied(
  p_case_id text,
  p_sql text,
  p_expected_pattern text DEFAULT '(42501|STORE_ACCESS_DENIED|ADMIN_ONLY|PERMISSION_DENIED|Unauthorized|permission denied)'
) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_temp.assert_rpc_error(p_case_id, p_sql, p_expected_pattern);
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.assert_permission_allowed(
  p_case_id text,
  p_sql text
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_state text;
  v_msg text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RAISE EXCEPTION '[ASSERT_PERMISSION_ALLOWED:%] Se esperaba ejecución permitida, pero falló con [%] %',
      p_case_id, v_state, v_msg;
  END;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.assert_invariant_zero(
  p_case_id text,
  p_delta numeric,
  p_message text
) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_delta IS NULL OR p_delta <> 0 THEN
    RAISE EXCEPTION '[ASSERT_INVARIANT_ZERO:%] Invariante violada (%): delta=%',
      p_case_id, p_message, COALESCE(p_delta::text, 'NULL');
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION pg_temp.set_jwt_claims(uuid, text, jsonb) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.clear_jwt_claims() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.assert_rpc_error(text, text, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.assert_permission_denied(text, text, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.assert_permission_allowed(text, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.assert_invariant_zero(text, numeric, text) TO authenticated, anon;
