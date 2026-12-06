-- ===========================================================================
-- Contract Test: rpc_obtener_estado_cuenta_cliente (P4-Lote 4)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.clients (id, store_id, name, id_number, phone, credit_limit, balance)
VALUES ('22222910-2222-4222-8222-222222222910'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 'Cliente Secreto B', '999999999', '3009999999', 50000, 10000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.client_ledger (id, client_id, store_id, amount, previous_balance, transaction_type, actor_name, actor_role)
VALUES
    ('11111910-1111-4111-8111-111111111910'::uuid, '11111111-1111-4111-8111-111111111150'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 12000, 0, 'venta_fiado', 'Owner A', 'owner'),
    ('22222911-2222-4222-8222-222222222911'::uuid, '22222910-2222-4222-8222-222222222910'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 10000, 0, 'venta_fiado', 'Owner B', 'owner')
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_obtener_estado_cuenta_cliente('11111111-1111-4111-8111-111111111150'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_NO_CANFIAR_DENIED',
    $$SELECT public.rpc_obtener_estado_cuenta_cliente('11111111-1111-4111-8111-111111111150'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_NO_CANFIAR_DENIED',
    $$SELECT public.rpc_obtener_estado_cuenta_cliente('11111111-1111-4111-8111-111111111150'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_obtener_estado_cuenta_cliente('11111111-1111-4111-8111-111111111150'::uuid)$$,
    '(CLIENT_NOT_FOUND|P0002|42501)'
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_obtener_estado_cuenta_cliente('11111111-1111-4111-8111-111111111150'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_CLIENT_ID_NULL',
    $$SELECT public.rpc_obtener_estado_cuenta_cliente(NULL)$$,
    '(CLIENT_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_CLIENT_NOT_FOUND',
    $$SELECT public.rpc_obtener_estado_cuenta_cliente('99999999-9999-4999-8999-999999999999'::uuid)$$,
    '(CLIENT_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAGINATION',
    $$SELECT public.rpc_obtener_estado_cuenta_cliente('11111111-1111-4111-8111-111111111150'::uuid, 0, -1)$$,
    '(INVALID_PAGINATION|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.rpc_obtener_estado_cuenta_cliente('11111111-1111-4111-8111-111111111150'::uuid)->'data'->'movements'
            ) m
            WHERE (m->>'id')::uuid = '22222911-2222-4222-8222-222222222911'::uuid
        ) THEN 1 ELSE 0 END),
    'No debe mezclar movimientos de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_obtener_estado_cuenta_cliente(uuid, integer, integer)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.rpc_obtener_estado_cuenta_cliente(uuid, integer, integer)', 'EXECUTE')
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
              AND p.proname = 'rpc_obtener_estado_cuenta_cliente'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_EMPLOYEE_PERMISSION',
    (SELECT CASE
        WHEN pg_get_functiondef('public.rpc_obtener_estado_cuenta_cliente(uuid, integer, integer)'::regprocedure) ILIKE '%assert_employee_permission%'
        THEN 0 ELSE 1 END),
    'Debe validar permiso canFiar con assert_employee_permission'
);

ROLLBACK;
