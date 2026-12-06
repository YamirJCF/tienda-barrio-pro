-- ===========================================================================
-- Contract Test: buscar_producto_pos (P4-Lote 5)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.products (id, store_id, name, plu, price, cost_price, current_stock, min_stock, measurement_unit, is_active)
VALUES ('22222920-2222-4222-8222-222222222920'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 'Producto Fixture Secreto B', '999888', 5000, 3000, 10, 2, 'unidad', true)
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.buscar_producto_pos('11111111-1111-4111-8111-111111111111'::uuid, 'Producto')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_BASIC_ALLOWED',
    $$SELECT public.buscar_producto_pos('11111111-1111-4111-8111-111111111111'::uuid, 'Producto')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_CASH_ALLOWED',
    $$SELECT public.buscar_producto_pos('11111111-1111-4111-8111-111111111111'::uuid, 'Producto')$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.buscar_producto_pos('11111111-1111-4111-8111-111111111111'::uuid, 'Producto')$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.buscar_producto_pos('11111111-1111-4111-8111-111111111111'::uuid, 'Producto')$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.buscar_producto_pos(NULL, 'Producto')$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_TERM_TOO_SHORT',
    $$SELECT public.buscar_producto_pos('11111111-1111-4111-8111-111111111111'::uuid, 'a')$$,
    '(TERM_TOO_SHORT|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAGINATION',
    $$SELECT public.buscar_producto_pos('11111111-1111-4111-8111-111111111111'::uuid, 'Producto', 0, -1)$$,
    '(INVALID_PAGINATION|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.buscar_producto_pos('11111111-1111-4111-8111-111111111111'::uuid, 'Producto', 50, 0, true)->'data'
            ) elem
            WHERE (elem->>'id')::uuid = '22222920-2222-4222-8222-222222222920'::uuid
        ) THEN 1 ELSE 0 END),
    'buscar_producto_pos no debe retornar productos de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.buscar_producto_pos(uuid, text, integer, integer, boolean)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.buscar_producto_pos(uuid, text, integer, integer, boolean)', 'EXECUTE')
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
              AND p.proname = 'buscar_producto_pos'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ACCESS',
    (SELECT CASE
        WHEN pg_get_functiondef('public.buscar_producto_pos(uuid, text, integer, integer, boolean)'::regprocedure) ILIKE '%assert_store_access%'
        THEN 0 ELSE 1 END),
    'Debe delegar autorización base en assert_store_access'
);

ROLLBACK;
