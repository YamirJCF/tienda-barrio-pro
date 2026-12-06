-- ===========================================================================
-- Contract Test: get_inventory_kardex (P4-Lote 5)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.products (id, store_id, name, price, cost_price, current_stock, min_stock, measurement_unit, is_active)
VALUES ('22222921-2222-4222-8222-222222222921'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 'Producto Kardex B', 5000, 3000, 10, 2, 'unidad', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_movements (id, product_id, movement_type, quantity, reason, actor_name, actor_role)
VALUES
    ('11111921-1111-4111-8111-111111111921'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 'entrada', 5, 'Compra fixture A', 'Owner A', 'owner'),
    ('22222922-2222-4222-8222-222222222922'::uuid, '22222921-2222-4222-8222-222222222921'::uuid, 'entrada', 9, 'Compra secreta B', 'Owner B', 'owner')
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.get_inventory_kardex('11111111-1111-4111-8111-111111111140'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.get_inventory_kardex('11111111-1111-4111-8111-111111111140'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.get_inventory_kardex('11111111-1111-4111-8111-111111111140'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.get_inventory_kardex('11111111-1111-4111-8111-111111111140'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.get_inventory_kardex('11111111-1111-4111-8111-111111111140'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_ID_NULL',
    $$SELECT public.get_inventory_kardex(NULL)$$,
    '(PRODUCT_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.get_inventory_kardex('99999999-9999-4999-8999-999999999999'::uuid)$$,
    '(PRODUCT_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DATE_RANGE',
    $$SELECT public.get_inventory_kardex('11111111-1111-4111-8111-111111111140'::uuid, NULL, NULL, now(), now() - interval '1 day')$$,
    '(INVALID_DATE_RANGE|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAGINATION',
    $$SELECT public.get_inventory_kardex('11111111-1111-4111-8111-111111111140'::uuid, NULL, NULL, NULL, NULL, 0, -1)$$,
    '(INVALID_PAGINATION|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.get_inventory_kardex('11111111-1111-4111-8111-111111111140'::uuid)->'data'
            ) elem
            WHERE (elem->>'id')::uuid = '22222922-2222-4222-8222-222222222922'::uuid
        ) THEN 1 ELSE 0 END),
    'get_inventory_kardex no debe incluir movimientos de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.get_inventory_kardex(uuid, text, text, timestamp with time zone, timestamp with time zone, integer, integer)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.get_inventory_kardex(uuid, text, text, timestamp with time zone, timestamp with time zone, integer, integer)', 'EXECUTE')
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
              AND p.proname = 'get_inventory_kardex'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_EMPLOYEE_PERMISSION',
    (SELECT CASE
        WHEN pg_get_functiondef('public.get_inventory_kardex(uuid, text, text, timestamp with time zone, timestamp with time zone, integer, integer)'::regprocedure) ILIKE '%assert_employee_permission%'
        THEN 0 ELSE 1 END),
    'Debe validar permiso canManageInventory con assert_employee_permission'
);

ROLLBACK;
