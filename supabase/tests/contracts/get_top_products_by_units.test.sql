-- ===========================================================================
-- Contract Test: get_top_products_by_units (P4-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.products (
    id, store_id, name, price, cost_price, current_stock, is_active
) VALUES (
    '22222706-2222-4222-8222-222222222706'::uuid,
    '22222222-2222-4222-8222-222222222221'::uuid,
    'Top Tienda B',
    2000,
    1000,
    50,
    true
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.sales (
    id, store_id, ticket_number, total, payment_method, is_voided, created_at
) VALUES
    ('11111706-1111-4111-8111-111111111706'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9106, 15000, 'efectivo', false, now()),
    ('22222706-2222-4222-8222-222222222707'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 9206, 200000, 'efectivo', false, now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.sale_items (
    id, sale_id, product_id, quantity, unit_price, subtotal, refunded_quantity
) VALUES
    ('11111707-1111-4111-8111-111111111707'::uuid, '11111706-1111-4111-8111-111111111706'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 3, 5000, 15000, 0),
    ('22222707-2222-4222-8222-222222222708'::uuid, '22222706-2222-4222-8222-222222222707'::uuid, '22222706-2222-4222-8222-222222222706'::uuid, 100, 2000, 200000, 0)
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT * FROM public.get_top_products_by_units('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE, 10)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT * FROM public.get_top_products_by_units('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE, 10)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT * FROM public.get_top_products_by_units('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE, 10)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT * FROM public.get_top_products_by_units('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE, 10)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT * FROM public.get_top_products_by_units('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE, 10)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT * FROM public.get_top_products_by_units(NULL, CURRENT_DATE, CURRENT_DATE, 10)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DATE_RANGE',
    $$SELECT * FROM public.get_top_products_by_units('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE - 5, 10)$$,
    '(INVALID_DATE_RANGE|22023|P0001)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_LIMIT',
    $$SELECT * FROM public.get_top_products_by_units('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE, 0)$$,
    '(INVALID_LIMIT|22023|P0001)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM public.get_top_products_by_units('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE, 10)
            WHERE product_id = '22222706-2222-4222-8222-222222222706'::uuid
        ) THEN 1 ELSE 0 END),
    'get_top_products_by_units no debe retornar productos de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.get_top_products_by_units(uuid, date, date, integer)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.get_top_products_by_units(uuid, date, date, integer)', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC y anon no deben tener privilegio EXECUTE'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_top_products_by_units'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'get_top_products_by_units debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_top_products_by_units'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'get_top_products_by_units debe delegar autorización en assert_store_admin'
);

ROLLBACK;
