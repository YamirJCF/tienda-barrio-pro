-- ===========================================================================
-- Contract Test: rpc_marcar_auditoria_revisada (P3-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.audit_logs (
    id, store_id, event_type, severity, resource_id, actor_id, actor_name, actor_role, created_at
) VALUES (
    '11111602-1111-4111-8111-111111111602'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'CASH_DISCREPANCY',
    'warning',
    'res-rev-1',
    '11111111-1111-4111-8111-111111111112'::uuid,
    'Owner Fixture A',
    'owner',
    now()
) ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_marcar_auditoria_revisada(
        '11111602-1111-4111-8111-111111111602'::uuid,
        'Revisado en arqueo de cierre'
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_marcar_auditoria_revisada('11111602-1111-4111-8111-111111111602'::uuid, 'Intento empleado')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_marcar_auditoria_revisada('11111602-1111-4111-8111-111111111602'::uuid, 'Intento empleado')$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_marcar_auditoria_revisada('11111602-1111-4111-8111-111111111602'::uuid, 'Cross tenant')$$,
    '(42501|AUDIT_NOT_FOUND|P0001)'
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_marcar_auditoria_revisada('11111602-1111-4111-8111-111111111602'::uuid, 'Anon')$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_AUDIT_NOT_FOUND',
    $$SELECT public.rpc_marcar_auditoria_revisada('99999999-9999-4999-8999-999999999999'::uuid, 'Inexistente')$$,
    '(AUDIT_NOT_FOUND|P0001)'
);

-- 3. INVARIANTS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_marcar_auditoria_revisada(uuid, text)', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_marcar_auditoria_revisada'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_marcar_auditoria_revisada'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_marcar_auditoria_revisada debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_marcar_auditoria_revisada'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'rpc_marcar_auditoria_revisada debe delegar autorización en assert_store_admin'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_AUDIT_MARKED_REVIEWED',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM public.audit_logs
            WHERE id = '11111602-1111-4111-8111-111111111602'::uuid
              AND reviewed_at IS NOT NULL
              AND reviewed_by = '11111111-1111-4111-8111-111111111112'::uuid
              AND metadata->>'status' = 'reviewed'
        ) THEN 0 ELSE 1 END),
    'El registro debe quedar marcado como revisado con metadata.status=reviewed'
);

ROLLBACK;
