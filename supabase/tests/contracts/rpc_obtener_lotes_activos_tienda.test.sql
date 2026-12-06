-- ===========================================================================
-- Contract Test: rpc_obtener_lotes_activos_tienda (P4-Lote 5)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.products (id, store_id, name, price, cost_price, current_stock, min_stock, measurement_unit, is_active)
VALUES ('22222923-2222-4222-8222-222222222923'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 'Producto Lote B', 5000, 3000, 10, 2, 'unidad', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.inventory_batches (id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price)
VALUES ('22222924-2222-4222-8222-222222222924'::uuid, '22222923-2222-4222-8222-222222222923'::uuid, 10, 10, 3000, 5000)
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_obtener_lotes_activos_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_obtener_lotes_activos_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_obtener_lotes_activos_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_obtener_lotes_activos_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_obtener_lotes_activos_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.rpc_obtener_lotes_activos_tienda(NULL)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.rpc_obtener_lotes_activos_tienda('11111111-1111-4111-8111-111111111111'::uuid)->'batches'
            ) elem
            WHERE (elem->>'id')::uuid = '22222924-2222-4222-8222-222222222924'::uuid
        ) THEN 1 ELSE 0 END),
    'rpc_obtener_lotes_activos_tienda no debe retornar lotes de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_obtener_lotes_activos_tienda(uuid)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.rpc_obtener_lotes_activos_tienda(uuid)', 'EXECUTE')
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
              AND p.proname = 'rpc_obtener_lotes_activos_tienda'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_EMPLOYEE_PERMISSION',
    (SELECT CASE
        WHEN pg_get_functiondef('public.rpc_obtener_lotes_activos_tienda(uuid)'::regprocedure) ILIKE '%assert_employee_permission%'
        THEN 0 ELSE 1 END),
    'Debe validar permiso canManageInventory con assert_employee_permission'
);

ROLLBACK;
