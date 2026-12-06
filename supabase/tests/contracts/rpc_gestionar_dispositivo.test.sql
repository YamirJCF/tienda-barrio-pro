-- ===========================================================================
-- Contract Test: rpc_gestionar_dispositivo (P2-Lote 4)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, pin_hash, permissions, is_active
) VALUES
    ('11111403-1111-4111-8111-111111111403'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Disp Test Emp', 'disp_test_p2l4', extensions.crypt('1111', extensions.gen_salt('bf')), '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, true);

INSERT INTO public.daily_passes (
    id, employee_id, store_id, pass_date, status, device_fingerprint, auth_user_id
) VALUES
    ('11111411-1111-4111-8111-111111111411'::uuid, '11111403-1111-4111-8111-111111111403'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date, 'pending', 'fp-disp-1', '11111111-1111-4111-8111-111111111115'::uuid),
    ('11111412-1111-4111-8111-111111111412'::uuid, '11111403-1111-4111-8111-111111111403'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date - 2, 'pending', 'fp-disp-old', '11111111-1111-4111-8111-111111111115'::uuid);

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_gestionar_dispositivo('11111411-1111-4111-8111-111111111411'::uuid, 'approve')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_gestionar_dispositivo('11111411-1111-4111-8111-111111111411'::uuid, 'revoke')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_gestionar_dispositivo('11111411-1111-4111-8111-111111111411'::uuid, 'revoke')$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_gestionar_dispositivo('11111411-1111-4111-8111-111111111411'::uuid, 'revoke')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_gestionar_dispositivo('11111411-1111-4111-8111-111111111411'::uuid, 'revoke')$$
);

-- 2. ERROR CASES & REVOKE
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_PASS_NOT_FOUND',
    $$SELECT public.rpc_gestionar_dispositivo('99999999-9999-4999-8999-999999999999'::uuid, 'approve')$$,
    '(PASS_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_EXPIRED_PASS_DATE',
    $$SELECT public.rpc_gestionar_dispositivo('11111412-1111-4111-8111-111111111412'::uuid, 'approve')$$,
    '(EXPIRED_PASS_DATE|P0001)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_ACTION',
    $$SELECT public.rpc_gestionar_dispositivo('11111411-1111-4111-8111-111111111411'::uuid, 'invalid_act')$$,
    '(INVALID_ACTION|22023)'
);

-- Revoke por Owner A
SELECT public.rpc_gestionar_dispositivo('11111411-1111-4111-8111-111111111411'::uuid, 'revoke');

-- 3. INVARIANTS
RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT count(*)
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'rpc_gestionar_dispositivo'
       AND has_function_privilege('public', p.oid, 'EXECUTE')),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_gestionar_dispositivo'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_gestionar_dispositivo'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_gestionar_dispositivo debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_APPROVE_AND_REVOKE_AUDIT',
    (SELECT CASE
        WHEN dp.status = 'rejected'
         AND (SELECT count(*) FROM public.audit_logs WHERE resource_id = dp.id::text AND event_type IN ('DEVICE_ACCESS_APPROVE', 'DEVICE_ACCESS_REVOKE')) = 2
         AND (SELECT count(*) FROM public.audit_seguridad WHERE metadata->>'pass_id' = dp.id::text) = 2
        THEN 0 ELSE 1 END
     FROM public.daily_passes dp
     WHERE dp.id = '11111411-1111-4111-8111-111111111411'::uuid),
    'Debe quedar status=rejected con 2 eventos en audit_logs y audit_seguridad'
);

ROLLBACK;
