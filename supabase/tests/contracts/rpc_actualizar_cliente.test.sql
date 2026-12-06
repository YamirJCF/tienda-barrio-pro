-- ===========================================================================
-- Contract Test: rpc_actualizar_cliente (P3-Lote 2)
-- ===========================================================================

BEGIN;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_actualizar_cliente(
        '11111111-1111-4111-8111-111111111150'::uuid,
        'Cliente Fixture Actualizado',
        '10000001',
        '3001112233',
        150000
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_actualizar_cliente('11111111-1111-4111-8111-111111111150'::uuid, 'Intento Emp', '10000001', NULL, 100000)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_actualizar_cliente('11111111-1111-4111-8111-111111111150'::uuid, 'Intento Emp', '10000001', NULL, 100000)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_actualizar_cliente('11111111-1111-4111-8111-111111111150'::uuid, 'Intento Cross', '10000001', NULL, 100000)$$,
    '(42501|CLIENT_NOT_FOUND|P0002)'
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_actualizar_cliente('11111111-1111-4111-8111-111111111150'::uuid, 'Intento Anon', '10000001', NULL, 100000)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_CLIENT_NAME',
    $$SELECT public.rpc_actualizar_cliente('11111111-1111-4111-8111-111111111150'::uuid, '  ', '10000001', NULL, 100000)$$,
    '(INVALID_CLIENT_NAME|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_CREDIT_LIMIT',
    $$SELECT public.rpc_actualizar_cliente('11111111-1111-4111-8111-111111111150'::uuid, 'Cliente Valido', '10000001', NULL, -500)$$,
    '(INVALID_CREDIT_LIMIT|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_CLIENT_NOT_FOUND',
    $$SELECT public.rpc_actualizar_cliente('99999999-9999-4999-8999-999999999999'::uuid, 'Cliente Valido', '10000009', NULL, 50000)$$,
    '(CLIENT_NOT_FOUND|P0002)'
);

-- 3. INVARIANTS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_actualizar_cliente(uuid, text, text, text, numeric)', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_actualizar_cliente'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_actualizar_cliente'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_actualizar_cliente debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_actualizar_cliente'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'rpc_actualizar_cliente debe delegar autorización en assert_store_admin'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_CLIENT_UPDATED',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM public.clients
            WHERE id = '11111111-1111-4111-8111-111111111150'::uuid
              AND name = 'Cliente Fixture Actualizado'
              AND credit_limit = 150000
        ) THEN 0 ELSE 1 END),
    'El cliente debe reflejar el nombre y cupo actualizados'
);

ROLLBACK;
