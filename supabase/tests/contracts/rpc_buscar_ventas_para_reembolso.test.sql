-- ===========================================================================
-- Contract Test: rpc_buscar_ventas_para_reembolso (P4-Lote 5)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.sales (id, store_id, ticket_number, total, payment_method, is_voided, created_at, actor_name, actor_role)
VALUES
    ('11111925-1111-4111-8111-111111111925'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9951, 5000, 'efectivo', false, now(), 'Owner A', 'owner'),
    ('22222925-2222-4222-8222-222222222925'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 9952, 8000, 'efectivo', false, now(), 'Owner B', 'owner')
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_buscar_ventas_para_reembolso('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_buscar_ventas_para_reembolso('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_buscar_ventas_para_reembolso('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_buscar_ventas_para_reembolso('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_buscar_ventas_para_reembolso('11111111-1111-4111-8111-111111111111'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.rpc_buscar_ventas_para_reembolso(NULL)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAGINATION',
    $$SELECT public.rpc_buscar_ventas_para_reembolso('11111111-1111-4111-8111-111111111111'::uuid, NULL, 0)$$,
    '(INVALID_PAGINATION|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.rpc_buscar_ventas_para_reembolso('11111111-1111-4111-8111-111111111111'::uuid)->'data'
            ) elem
            WHERE (elem->>'sale_id')::uuid = '22222925-2222-4222-8222-222222222925'::uuid
        ) THEN 1 ELSE 0 END),
    'rpc_buscar_ventas_para_reembolso no debe retornar ventas de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_buscar_ventas_para_reembolso(uuid, text, integer)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.rpc_buscar_ventas_para_reembolso(uuid, text, integer)', 'EXECUTE')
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
              AND p.proname = 'rpc_buscar_ventas_para_reembolso'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_EMPLOYEE_PERMISSION',
    (SELECT CASE
        WHEN pg_get_functiondef('public.rpc_buscar_ventas_para_reembolso(uuid, text, integer)'::regprocedure) ILIKE '%assert_employee_permission%'
        THEN 0 ELSE 1 END),
    'Debe validar permiso canManageRefunds con assert_employee_permission'
);

ROLLBACK;
