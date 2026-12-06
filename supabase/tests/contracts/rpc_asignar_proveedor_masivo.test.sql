-- ===========================================================================
-- Contract Test: rpc_asignar_proveedor_masivo (P3-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.suppliers (
    id, store_id, name, frequency_days, lead_time_days, is_default
) VALUES (
    '11111605-1111-4111-8111-111111111605'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Proveedor Masivo Test A',
    7,
    1,
    false
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.products (
    id, store_id, name, price, is_active
) VALUES (
    '22222606-2222-4222-8222-222222222606'::uuid,
    '22222222-2222-4222-8222-222222222221'::uuid,
    'Producto Ajeno Tienda B',
    1000,
    true
) ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_asignar_proveedor_masivo(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111605-1111-4111-8111-111111111605'::uuid,
        ARRAY['11111111-1111-4111-8111-111111111140'::uuid]
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_asignar_proveedor_masivo(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111605-1111-4111-8111-111111111605'::uuid,
        ARRAY['11111111-1111-4111-8111-111111111140'::uuid]
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_asignar_proveedor_masivo(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111605-1111-4111-8111-111111111605'::uuid,
        ARRAY['11111111-1111-4111-8111-111111111140'::uuid]
    )$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_asignar_proveedor_masivo(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111605-1111-4111-8111-111111111605'::uuid,
        ARRAY['11111111-1111-4111-8111-111111111140'::uuid]
    )$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_asignar_proveedor_masivo(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111605-1111-4111-8111-111111111605'::uuid,
        ARRAY['11111111-1111-4111-8111-111111111140'::uuid]
    )$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPTY_PRODUCT_LIST',
    $$SELECT public.rpc_asignar_proveedor_masivo(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111605-1111-4111-8111-111111111605'::uuid,
        ARRAY[]::uuid[]
    )$$,
    '(EMPTY_PRODUCT_LIST|P0001)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_SUPPLIER_NOT_FOUND',
    $$SELECT public.rpc_asignar_proveedor_masivo(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '99999999-9999-4999-8999-999999999999'::uuid,
        ARRAY['11111111-1111-4111-8111-111111111140'::uuid]
    )$$,
    '(SUPPLIER_NOT_FOUND|P0001)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_CROSS_TENANT_OR_MISSING_PRODUCT',
    $$SELECT public.rpc_asignar_proveedor_masivo(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111605-1111-4111-8111-111111111605'::uuid,
        ARRAY['22222606-2222-4222-8222-222222222606'::uuid]
    )$$,
    '(PRODUCTS_NOT_FOUND_IN_STORE|PRODUCT_NOT_FOUND|P0001)'
);

-- 3. INVARIANTS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_asignar_proveedor_masivo(uuid, uuid, uuid[])', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_asignar_proveedor_masivo'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_asignar_proveedor_masivo'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_asignar_proveedor_masivo debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_asignar_proveedor_masivo'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'rpc_asignar_proveedor_masivo debe delegar autorización en assert_store_admin'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_PRODUCTS_ASSIGNED_TO_SUPPLIER',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM public.products
            WHERE id = '11111111-1111-4111-8111-111111111140'::uuid
              AND supplier_id = '11111605-1111-4111-8111-111111111605'::uuid
        ) THEN 0 ELSE 1 END),
    'El producto de la tienda debe quedar vinculado al proveedor asignado'
);

ROLLBACK;
