-- ===========================================================================
-- Contract Test: rpc_obtener_gastos_turno (P4-Lote 3)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.cash_movements (id, session_id, movement_type, amount, description, payment_method, category, actor_id, actor_name, actor_role)
VALUES
    ('11111902-1111-4111-8111-111111111902'::uuid, '11111111-1111-4111-8111-111111111120'::uuid, 'gasto', 15000, 'Gasto bolsas Tienda A', 'efectivo', 'operacion', '11111111-1111-4111-8111-111111111112'::uuid, 'Owner A', 'owner'),
    ('22222902-2222-4222-8222-222222222902'::uuid, '22222222-2222-4222-8222-222222222230'::uuid, 'gasto', 88000, 'Gasto secreto Tienda B', 'efectivo', 'operacion', '22222222-2222-4222-8222-222222222222'::uuid, 'Owner B', 'owner')
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_obtener_gastos_turno('11111111-1111-4111-8111-111111111120'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_obtener_gastos_turno('11111111-1111-4111-8111-111111111120'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_obtener_gastos_turno('11111111-1111-4111-8111-111111111120'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_obtener_gastos_turno('11111111-1111-4111-8111-111111111120'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_obtener_gastos_turno('11111111-1111-4111-8111-111111111120'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_SESSION_ID_NULL',
    $$SELECT public.rpc_obtener_gastos_turno(NULL)$$,
    '(NO_OPEN_SESSION|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_SESSION_NOT_FOUND',
    $$SELECT public.rpc_obtener_gastos_turno('99999999-9999-4999-8999-999999999999'::uuid)$$,
    '(NO_OPEN_SESSION|P0002)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.rpc_obtener_gastos_turno('11111111-1111-4111-8111-111111111120'::uuid)->'data'
            ) elem
            WHERE (elem->>'id')::uuid = '22222902-2222-4222-8222-222222222902'::uuid
        ) THEN 1 ELSE 0 END),
    'rpc_obtener_gastos_turno no debe incluir gastos de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_obtener_gastos_turno(uuid)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.rpc_obtener_gastos_turno(uuid)', 'EXECUTE')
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
              AND p.proname = 'rpc_obtener_gastos_turno'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN pg_get_functiondef('public.rpc_obtener_gastos_turno(uuid)'::regprocedure) ILIKE '%assert_store_admin%'
        THEN 0 ELSE 1 END),
    'Debe delegar autorización en assert_store_admin'
);

ROLLBACK;
