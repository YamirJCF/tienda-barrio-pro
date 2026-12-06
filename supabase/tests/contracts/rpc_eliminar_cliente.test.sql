-- ===========================================================================
-- Contract Test: rpc_eliminar_cliente (P3-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.clients (
    id, store_id, name, id_number, phone, credit_limit, balance, is_deleted
) VALUES
    ('11111603-1111-4111-8111-111111111603'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Cliente Sin Deuda', '90000001', NULL, 50000, 0, false),
    ('11111604-1111-4111-8111-111111111604'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Cliente Con Deuda', '90000002', NULL, 50000, 12000, false)
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_eliminar_cliente('11111603-1111-4111-8111-111111111603'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_eliminar_cliente('11111604-1111-4111-8111-111111111604'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_eliminar_cliente('11111604-1111-4111-8111-111111111604'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_eliminar_cliente('11111604-1111-4111-8111-111111111604'::uuid)$$,
    '(42501|CLIENT_NOT_FOUND|P0002)'
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_eliminar_cliente('11111604-1111-4111-8111-111111111604'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_CLIENT_NOT_FOUND',
    $$SELECT public.rpc_eliminar_cliente('99999999-9999-4999-8999-999999999999'::uuid)$$,
    '(CLIENT_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_CLIENT_HAS_DEBT',
    $$SELECT public.rpc_eliminar_cliente('11111604-1111-4111-8111-111111111604'::uuid)$$,
    '(CLIENT_HAS_DEBT|P0001)'
);

-- 3. INVARIANTS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_eliminar_cliente(uuid)', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_eliminar_cliente'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_eliminar_cliente'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_eliminar_cliente debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_eliminar_cliente'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'rpc_eliminar_cliente debe delegar autorización en assert_store_admin'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_CLIENT_DELETED_OR_ARCHIVED',
    (SELECT CASE
        WHEN NOT EXISTS (
            SELECT 1 FROM public.clients
            WHERE id = '11111603-1111-4111-8111-111111111603'::uuid
              AND COALESCE(is_deleted, false) = false
        ) AND EXISTS (
            SELECT 1 FROM public.client_lifecycle_audit
            WHERE client_id = '11111603-1111-4111-8111-111111111603'::uuid
              AND store_id = '11111111-1111-4111-8111-111111111111'::uuid
        ) THEN 0 ELSE 1 END),
    'El cliente sin deuda debe eliminarse/archivarse y registrar auditoría de ciclo de vida'
);

ROLLBACK;
