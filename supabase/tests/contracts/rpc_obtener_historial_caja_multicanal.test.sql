-- ===========================================================================
-- Contract Test: rpc_obtener_historial_caja_multicanal (P4-Lote 3)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.cash_movements (id, session_id, movement_type, amount, description, payment_method, category, actor_id, actor_name, actor_role)
VALUES
    ('22222903-2222-4222-8222-222222222903'::uuid, '22222222-2222-4222-8222-222222222230'::uuid, 'ingreso', 77000, 'Movimiento secreto Tienda B', 'nequi', NULL, '22222222-2222-4222-8222-222222222222'::uuid, 'Owner B', 'owner')
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.rpc_obtener_historial_caja_multicanal(NULL)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DATE_RANGE',
    $$SELECT public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'all', now(), now() - interval '1 day')$$,
    '(INVALID_DATE_RANGE|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAYMENT_METHOD',
    $$SELECT public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'bitcoin')$$,
    '(INVALID_PAYMENT_METHOD|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAGINATION',
    $$SELECT public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid, NULL, 'all', NULL, NULL, 0, -1)$$,
    '(INVALID_PAGINATION|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN (public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid, '22222222-2222-4222-8222-222222222230'::uuid)->>'count')::int = 0
         AND NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.rpc_obtener_historial_caja_multicanal('11111111-1111-4111-8111-111111111111'::uuid)->'data'
            ) elem
            WHERE (elem->>'id')::uuid = '22222903-2222-4222-8222-222222222903'::uuid
        ) THEN 0 ELSE 1 END),
    'No debe retornar movimientos de Tienda B ni al filtrar por session_id de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_obtener_historial_caja_multicanal(uuid, uuid, text, timestamp with time zone, timestamp with time zone, integer, integer)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.rpc_obtener_historial_caja_multicanal(uuid, uuid, text, timestamp with time zone, timestamp with time zone, integer, integer)', 'EXECUTE')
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
              AND p.proname = 'rpc_obtener_historial_caja_multicanal'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN pg_get_functiondef('public.rpc_obtener_historial_caja_multicanal(uuid, uuid, text, timestamp with time zone, timestamp with time zone, integer, integer)'::regprocedure) ILIKE '%assert_store_admin%'
        THEN 0 ELSE 1 END),
    'Debe delegar autorización en assert_store_admin'
);

ROLLBACK;
