-- ===========================================================================
-- Contract Test: rpc_obtener_mis_movimientos_turno (P4-Lote 3)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.sales (id, store_id, ticket_number, employee_id, total, payment_method, is_voided, created_at, actor_name, actor_role)
VALUES
    ('11111904-1111-4111-8111-111111111904'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9901, '11111111-1111-4111-8111-111111111113'::uuid, 10000, 'efectivo', false, now(), 'Cajero Fixture Basico', 'employee'),
    ('11111905-1111-4111-8111-111111111905'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9902, '11111111-1111-4111-8111-111111111114'::uuid, 25000, 'efectivo', false, now(), 'Cajero Fixture Caja', 'employee')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.cash_movements (id, session_id, movement_type, amount, description, payment_method, category, actor_id, actor_name, actor_role)
VALUES
    ('11111906-1111-4111-8111-111111111906'::uuid, '11111111-1111-4111-8111-111111111120'::uuid, 'gasto', 4000, 'Gasto propio cajero basico', 'efectivo', 'operacion', '11111111-1111-4111-8111-111111111113'::uuid, 'Cajero Fixture Basico', 'employee'),
    ('11111907-1111-4111-8111-111111111907'::uuid, '11111111-1111-4111-8111-111111111120'::uuid, 'gasto', 8000, 'Gasto ajeno cajero caja', 'efectivo', 'operacion', '11111111-1111-4111-8111-111111111114'::uuid, 'Cajero Fixture Caja', 'employee')
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_CASH_ALLOWED',
    $$SELECT public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_BASIC_ALLOWED',
    $$SELECT public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.rpc_obtener_mis_movimientos_turno(NULL)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAYMENT_METHOD',
    $$SELECT public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid, 'bitcoin')$$,
    '(INVALID_PAYMENT_METHOD|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAGINATION',
    $$SELECT public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid, 'all', 0, -1)$$,
    '(INVALID_PAGINATION|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_OWN_MOVEMENTS_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid)->'data'
            ) elem
            WHERE (elem->>'id')::uuid IN (
                '11111905-1111-4111-8111-111111111905'::uuid,
                '11111907-1111-4111-8111-111111111907'::uuid
            )
        )
        OR NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.rpc_obtener_mis_movimientos_turno('11111111-1111-4111-8111-111111111111'::uuid)->'data'
            ) elem
            WHERE (elem->>'id')::uuid = '11111904-1111-4111-8111-111111111904'::uuid
        )
        THEN 1 ELSE 0 END),
    'Empleado básico debe ver su venta propia y nunca movimientos de otro empleado en el mismo turno'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_obtener_mis_movimientos_turno(uuid, text, integer, integer)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.rpc_obtener_mis_movimientos_turno(uuid, text, integer, integer)', 'EXECUTE')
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
              AND p.proname = 'rpc_obtener_mis_movimientos_turno'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ACCESS',
    (SELECT CASE
        WHEN pg_get_functiondef('public.rpc_obtener_mis_movimientos_turno(uuid, text, integer, integer)'::regprocedure) ILIKE '%assert_store_access%'
        THEN 0 ELSE 1 END),
    'Debe delegar autorización base en assert_store_access'
);

ROLLBACK;
