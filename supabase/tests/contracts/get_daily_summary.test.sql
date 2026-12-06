-- ===========================================================================
-- Contract Test: get_daily_summary (P4-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.sales (
    id, store_id, ticket_number, total, payment_method, is_voided, created_at
) VALUES
    ('11111702-1111-4111-8111-111111111702'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9102, 18000, 'efectivo', false, now()),
    ('22222702-2222-4222-8222-222222222702'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 9202, 888000, 'efectivo', false, now())
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.get_daily_summary('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.get_daily_summary('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.get_daily_summary('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.get_daily_summary('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.get_daily_summary('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.get_daily_summary(NULL, CURRENT_DATE)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DATE',
    $$SELECT public.get_daily_summary('11111111-1111-4111-8111-111111111111'::uuid, NULL)$$,
    '(INVALID_DATE|22023|P0001)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN COALESCE((res->>'hero_number')::numeric, -1) >= 18000
         AND COALESCE((res->>'hero_number')::numeric, -1) < 888000
        THEN 0 ELSE 1 END
     FROM (
         SELECT public.get_daily_summary('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE) AS res
     ) s),
    'get_daily_summary de Tienda A no debe incluir ventas de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.get_daily_summary(uuid, date)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.get_daily_summary(uuid, date)', 'EXECUTE')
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
              AND p.proname = 'get_daily_summary'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'get_daily_summary debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_daily_summary'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'get_daily_summary debe delegar autorización en assert_store_admin'
);

ROLLBACK;
