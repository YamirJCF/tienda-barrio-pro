-- ===========================================================================
-- Contract Test: check_daily_pass_status (P2-Lote 4)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, pin_hash, permissions, is_active
) VALUES
    ('11111405-1111-4111-8111-111111111405'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Check Daily Emp', 'check_daily_p2l4', extensions.crypt('1111', extensions.gen_salt('bf')), '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, true);

INSERT INTO public.daily_passes (
    id, employee_id, store_id, pass_date, status, device_fingerprint, auth_user_id, retry_count
) VALUES (
    '11111415-1111-4111-8111-111111111415'::uuid,
    '11111405-1111-4111-8111-111111111405'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    (now() AT TIME ZONE 'America/Bogota')::date,
    'pending',
    'fp-cd-1',
    '11111111-1111-4111-8111-111111111115'::uuid,
    1
);

-- 1. PERMISSIONS
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_AUTHENTICATED_ALLOWED',
    $$SELECT public.check_daily_pass_status('11111405-1111-4111-8111-111111111405'::uuid, 'fp-cd-1')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.check_daily_pass_status('11111405-1111-4111-8111-111111111405'::uuid, 'fp-cd-1')$$
);

-- 2. ERROR CASES & INVARIANTS
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims(NULL, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_rpc_error(
    'ERR_AUTH_REQUIRED',
    $$SELECT public.check_daily_pass_status('11111405-1111-4111-8111-111111111405'::uuid, 'fp-cd-1')$$,
    '(AUTH_REQUIRED|42501)'
);

-- Otra sesión no debe ver el pase de 11111115 (retorna status='none')
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_ISOLATES_OTHER_AUTH_UID',
    (SELECT CASE
        WHEN (public.check_daily_pass_status('11111405-1111-4111-8111-111111111405'::uuid, 'fp-cd-1')::jsonb->>'status') = 'none'
        THEN 0 ELSE 1 END),
    'Otra sesión auth.uid() debe recibir status=none sin fugar pases ajenos'
);

ROLLBACK;
