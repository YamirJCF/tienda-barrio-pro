-- ===========================================================================
-- Contract Test: get_stagnant_products (P4-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.products (
    id, store_id, name, price, cost_price, current_stock, is_active, created_at
) VALUES
    ('11111705-1111-4111-8111-111111111705'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Estancado Tienda A', 5000, 3000, 10, true, now() - interval '60 days'),
    ('22222705-2222-4222-8222-222222222705'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 'Estancado Tienda B', 5000, 3000, 10, true, now() - interval '60 days')
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT * FROM public.get_stagnant_products('11111111-1111-4111-8111-111111111111'::uuid, 30)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT * FROM public.get_stagnant_products('11111111-1111-4111-8111-111111111111'::uuid, 30)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT * FROM public.get_stagnant_products('11111111-1111-4111-8111-111111111111'::uuid, 30)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT * FROM public.get_stagnant_products('11111111-1111-4111-8111-111111111111'::uuid, 30)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT * FROM public.get_stagnant_products('11111111-1111-4111-8111-111111111111'::uuid, 30)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT * FROM public.get_stagnant_products(NULL, 30)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DAYS_THRESHOLD',
    $$SELECT * FROM public.get_stagnant_products('11111111-1111-4111-8111-111111111111'::uuid, 0)$$,
    '(INVALID_DAYS_THRESHOLD|22023|P0001)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM public.get_stagnant_products('11111111-1111-4111-8111-111111111111'::uuid, 30)
            WHERE product_id = '22222705-2222-4222-8222-222222222705'::uuid
        ) THEN 1 ELSE 0 END),
    'get_stagnant_products no debe retornar productos de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.get_stagnant_products(uuid, integer)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.get_stagnant_products(uuid, integer)', 'EXECUTE')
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
              AND p.proname = 'get_stagnant_products'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'get_stagnant_products debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_stagnant_products'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'get_stagnant_products debe delegar autorización en assert_store_admin'
);

ROLLBACK;
