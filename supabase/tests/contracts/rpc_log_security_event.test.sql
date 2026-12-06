-- ===========================================================================
-- Contract Test: rpc_log_security_event (P3-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
DELETE FROM public.audit_seguridad WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND event_type = 'LOGIN_SUCCESS';
DELETE FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND event_type = 'LOGIN_SUCCESS';

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_log_security_event(
        'LOGIN_SUCCESS',
        '11111111-1111-4111-8111-111111111111'::uuid,
        '{"source":"contract_test"}'::jsonb
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_BASIC_ALLOWED',
    $$SELECT public.rpc_log_security_event(
        'PIN_CHANGE',
        '11111111-1111-4111-8111-111111111111'::uuid,
        '{"source":"contract_test_emp"}'::jsonb
    )$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_log_security_event(
        'LOGIN_SUCCESS',
        '11111111-1111-4111-8111-111111111111'::uuid,
        '{}'::jsonb
    )$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_log_security_event(
        'LOGIN_SUCCESS',
        '11111111-1111-4111-8111-111111111111'::uuid,
        '{}'::jsonb
    )$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_REQUIRED',
    $$SELECT public.rpc_log_security_event('LOGIN_SUCCESS', NULL, '{}'::jsonb)$$,
    '(STORE_ID_REQUIRED|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_EVENT_TYPE',
    $$SELECT public.rpc_log_security_event('   ', '11111111-1111-4111-8111-111111111111'::uuid, '{}'::jsonb)$$,
    '(INVALID_SECURITY_EVENT_TYPE|22023)'
);

-- 3. INVARIANTS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_log_security_event(text, uuid, jsonb)', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_log_security_event'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_log_security_event'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_log_security_event debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_EVENT_PERSISTED_IN_AUDIT_TABLES',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM public.audit_seguridad
            WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
              AND event_type = 'LOGIN_SUCCESS'
        ) AND EXISTS (
            SELECT 1 FROM public.audit_logs
            WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
              AND event_type = 'LOGIN_SUCCESS'
        ) THEN 0 ELSE 1 END),
    'El evento válido debe persistir en audit_seguridad y audit_logs'
);

ROLLBACK;
