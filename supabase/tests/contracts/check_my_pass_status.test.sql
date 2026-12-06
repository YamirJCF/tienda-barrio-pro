-- ===========================================================================
-- Contract Test: check_my_pass_status (P2-Lote 4)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, pin_hash, permissions, is_active
) VALUES
    ('11111406-1111-4111-8111-111111111406'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'My Pass Emp', 'my_pass_p2l4', extensions.crypt('1111', extensions.gen_salt('bf')), '{"canFiar": true, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, true);

INSERT INTO public.daily_passes (
    id, employee_id, store_id, pass_date, status, device_fingerprint, auth_user_id
) VALUES
    ('11111416-1111-4111-8111-111111111416'::uuid, '11111406-1111-4111-8111-111111111406'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date, 'approved', 'fp-mp-1', '11111111-1111-4111-8111-111111111115'::uuid),
    ('11111417-1111-4111-8111-111111111417'::uuid, '11111406-1111-4111-8111-111111111406'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date - 3, 'approved', 'fp-mp-old', '11111111-1111-4111-8111-111111111115'::uuid);

-- 1. PERMISSIONS
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_AUTHENTICATED_ALLOWED',
    $$SELECT public.check_my_pass_status('11111416-1111-4111-8111-111111111416'::uuid)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.check_my_pass_status('11111416-1111-4111-8111-111111111416'::uuid)$$
);

-- 2. ERROR CASES & INVARIANTS
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims(NULL, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_rpc_error(
    'ERR_AUTH_REQUIRED',
    $$SELECT public.check_my_pass_status('11111416-1111-4111-8111-111111111416'::uuid)$$,
    '(AUTH_REQUIRED|42501)'
);

-- Pase vencido retorna 'expired' y pase ajeno retorna 'not_found'
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_ISOLATES_FOREIGN_PASS_AND_EXPIRED',
    (SELECT CASE
        WHEN (public.check_my_pass_status('11111417-1111-4111-8111-111111111417'::uuid)->>'status') = 'expired'
         AND (public.check_my_pass_status('99999999-9999-4999-8999-999999999999'::uuid)->>'status') = 'not_found'
        THEN 0 ELSE 1 END),
    'Pase vencido debe retornar expired y pase inexistente/ajeno not_found'
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_FOREIGN_SESSION_NOT_FOUND',
    (SELECT CASE
        WHEN (public.check_my_pass_status('11111416-1111-4111-8111-111111111416'::uuid)->>'status') = 'not_found'
        THEN 0 ELSE 1 END),
    'Otra sesión auth.uid() consultando pass_id ajeno debe recibir not_found'
);

ROLLBACK;
