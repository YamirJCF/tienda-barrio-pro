-- ===========================================================================
-- Contract Test: get_history_compras (P4-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.products (
    id, store_id, name, price, cost_price, current_stock, is_active
) VALUES (
    '22222802-2222-4222-8222-222222222802'::uuid,
    '22222222-2222-4222-8222-222222222221'::uuid,
    'Prod Compra Tienda B',
    1000,
    500,
    10,
    true
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_movements (
    id, product_id, movement_type, quantity, created_at
) VALUES
    ('11111802-1111-4111-8111-111111111802'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 'entrada', 5, now()),
    ('22222803-2222-4222-8222-222222222803'::uuid, '22222802-2222-4222-8222-222222222802'::uuid, 'entrada', 10, now())
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.get_history_compras('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE - 1, CURRENT_DATE + 1)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.get_history_compras('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE - 1, CURRENT_DATE + 1)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.get_history_compras('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE - 1, CURRENT_DATE + 1)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.get_history_compras('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE - 1, CURRENT_DATE + 1)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.get_history_compras('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE - 1, CURRENT_DATE + 1)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.get_history_compras(NULL, CURRENT_DATE - 1, CURRENT_DATE + 1)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DATE_RANGE',
    $$SELECT public.get_history_compras('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE + 2, CURRENT_DATE)$$,
    '(INVALID_DATE_RANGE|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.get_history_compras('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE - 1, CURRENT_DATE + 1)
            ) elem
            WHERE (elem->>'id')::uuid = '22222803-2222-4222-8222-222222222803'::uuid
        ) THEN 1 ELSE 0 END),
    'get_history_compras no debe retornar entradas de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.get_history_compras(uuid, date, date)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.get_history_compras(uuid, date, date)', 'EXECUTE')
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
              AND p.proname = 'get_history_compras'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'get_history_compras debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_history_compras'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'get_history_compras debe delegar autorización en assert_store_admin'
);

ROLLBACK;
