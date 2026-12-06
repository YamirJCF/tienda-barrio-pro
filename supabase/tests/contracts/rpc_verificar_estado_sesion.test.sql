-- ===========================================================================
-- Contract Test: rpc_verificar_estado_sesion (P2-Lote 4)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO auth.users (id, instance_id, aud, role, email, is_anonymous)
VALUES
    ('11111495-1111-4111-8111-111111111495'::uuid, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated', 'zeroauth_active_p2l4@local.test', true),
    ('11111494-1111-4111-8111-111111111494'::uuid, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated', 'zeroauth_expired_p2l4@local.test', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.employees (
    id, store_id, name, username, pin_hash, permissions, is_active
) VALUES
    ('11111407-1111-4111-8111-111111111407'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Verify Ses Emp', 'verify_ses_p2l4', extensions.crypt('1111', extensions.gen_salt('bf')), '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, true);

INSERT INTO public.daily_passes (
    id, employee_id, store_id, pass_date, status, device_fingerprint, auth_user_id
) VALUES
    ('11111418-1111-4111-8111-111111111418'::uuid, '11111407-1111-4111-8111-111111111407'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date, 'approved', 'fp-vs-1', '11111495-1111-4111-8111-111111111495'::uuid),
    ('11111419-1111-4111-8111-111111111419'::uuid, '11111407-1111-4111-8111-111111111407'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date - 3, 'approved', 'fp-vs-old', '11111494-1111-4111-8111-111111111494'::uuid);

-- 1. PERMISSIONS
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_verificar_estado_sesion()$$
);

SELECT pg_temp.set_jwt_claims('11111495-1111-4111-8111-111111111495'::uuid, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_PASS_ALLOWED',
    $$SELECT public.rpc_verificar_estado_sesion()$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_allowed(
    'PERM_ANON_RETURNS_REQUIRES_LOGIN',
    $$SELECT public.rpc_verificar_estado_sesion()$$
);

-- 2. INVARIANTS & SECURITY CHECKS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT count(*)
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'rpc_verificar_estado_sesion'
       AND has_function_privilege('public', p.oid, 'EXECUTE')),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_verificar_estado_sesion'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_verificar_estado_sesion'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_verificar_estado_sesion debe fijar search_path con pg_temp'
);

-- Pase vencido retorna requires_daily_pass
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111494-1111-4111-8111-111111111494'::uuid, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_EXPIRED_PASS_REQUIRES_RENEWAL',
    (SELECT CASE
        WHEN (public.rpc_verificar_estado_sesion()::jsonb->>'status') = 'requires_daily_pass'
        THEN 0 ELSE 1 END),
    'Pase aprobado de otro día sin turno abierto debe retornar requires_daily_pass'
);

-- Pase revocado retorna revoked_or_disabled
RESET ROLE;
UPDATE public.daily_passes SET status = 'rejected' WHERE id = '11111418-1111-4111-8111-111111111418'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111495-1111-4111-8111-111111111495'::uuid, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_rpc_error(
    'ERR_REVOKED_OR_DISABLED',
    $$DO $b$ BEGIN
        IF (public.rpc_verificar_estado_sesion()::jsonb->>'status') = 'revoked_or_disabled'
           AND (public.rpc_verificar_estado_sesion()::jsonb->>'reason') = 'PASS_REVOKED_OR_REJECTED' THEN
            RAISE EXCEPTION 'REVOKED_OR_DISABLED_CONFIRMED' USING ERRCODE = 'P0001';
        END IF;
    END $b$ $$,
    'REVOKED_OR_DISABLED_CONFIRMED'
);

ROLLBACK;
