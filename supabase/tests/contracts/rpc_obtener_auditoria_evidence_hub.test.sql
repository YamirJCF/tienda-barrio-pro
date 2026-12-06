-- ===========================================================================
-- Contract Test: rpc_obtener_auditoria_evidence_hub (P3-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.audit_logs (
    id, store_id, event_type, severity, resource_id, actor_id, actor_name, actor_role, created_at
) VALUES (
    '11111601-1111-4111-8111-111111111601'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'FORCE_SALE',
    'warning',
    'res-hub-1',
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
    $$SELECT public.rpc_obtener_auditoria_evidence_hub(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'todos',
        NULL,
        NULL,
        now() - interval '1 day',
        now() + interval '1 day',
        50,
        0
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_obtener_auditoria_evidence_hub('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_obtener_auditoria_evidence_hub('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_obtener_auditoria_evidence_hub('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_obtener_auditoria_evidence_hub('11111111-1111-4111-8111-111111111111'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DOMAIN',
    $$SELECT public.rpc_obtener_auditoria_evidence_hub('11111111-1111-4111-8111-111111111111'::uuid, 'dominio_invalido')$$,
    '(INVALID_DOMAIN|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DATE_RANGE',
    $$SELECT public.rpc_obtener_auditoria_evidence_hub('11111111-1111-4111-8111-111111111111'::uuid, 'todos', NULL, NULL, now() + interval '2 days', now())$$,
    '(INVALID_DATE_RANGE|22023)'
);

-- 3. INVARIANTS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_obtener_auditoria_evidence_hub(uuid, text, text, text, timestamp with time zone, timestamp with time zone, integer, integer)', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_obtener_auditoria_evidence_hub'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_obtener_auditoria_evidence_hub'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_obtener_auditoria_evidence_hub debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_obtener_auditoria_evidence_hub'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'rpc_obtener_auditoria_evidence_hub debe delegar autorización en assert_store_admin'
);

ROLLBACK;
