-- ===========================================================================
-- Contract Test: get_sale_detail (P4-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.sales (
    id, store_id, ticket_number, total, payment_method, is_voided, created_at
) VALUES (
    '11111807-1111-4111-8111-111111111807'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    9307,
    10000,
    'efectivo',
    false,
    now()
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.sale_items (
    id, sale_id, product_id, quantity, unit_price, subtotal, refunded_quantity
) VALUES (
    '11111808-1111-4111-8111-111111111808'::uuid,
    '11111807-1111-4111-8111-111111111807'::uuid,
    '11111111-1111-4111-8111-111111111140'::uuid,
    2,
    5000,
    10000,
    0
) ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.get_sale_detail('11111807-1111-4111-8111-111111111807'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.get_sale_detail('11111807-1111-4111-8111-111111111807'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.get_sale_detail('11111807-1111-4111-8111-111111111807'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.get_sale_detail('11111807-1111-4111-8111-111111111807'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.get_sale_detail('11111807-1111-4111-8111-111111111807'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_SALE_NOT_FOUND',
    $$SELECT public.get_sale_detail(NULL)$$,
    '(SALE_NOT_FOUND|P0001)'
);

-- 3. INVARIANTS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.get_sale_detail(uuid)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.get_sale_detail(uuid)', 'EXECUTE')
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
              AND p.proname = 'get_sale_detail'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'get_sale_detail debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_sale_detail'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'get_sale_detail debe delegar autorización en assert_store_admin'
);

ROLLBACK;
