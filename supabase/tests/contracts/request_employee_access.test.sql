-- ===========================================================================
-- Contract Test: request_employee_access (P2-Lote 4)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, permissions, is_active
) VALUES
    ('11111401-1111-4111-8111-111111111401'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Acceso Activo', 'acceso_activo_p2l4', '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, true),
    ('11111402-1111-4111-8111-111111111402'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Acceso Inactivo', 'acceso_inactivo_p2l4', '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, false);

-- Hashes de PIN aislados en schema "private" (aislamiento de credenciales)
INSERT INTO "private"."employee_credentials" (employee_id, pin_hash)
VALUES
    ('11111401-1111-4111-8111-111111111401'::uuid, extensions.crypt('4321', extensions.gen_salt('bf'))),
    ('11111402-1111-4111-8111-111111111402'::uuid, extensions.crypt('4321', extensions.gen_salt('bf')))
ON CONFLICT (employee_id) DO NOTHING;

-- 1. PERMISSIONS
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_AUTHENTICATED_ALLOWED',
    $$SELECT public.request_employee_access('acceso_activo_p2l4', '4321', 'fp-p2l4-auth')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_allowed(
    'PERM_ANON_ALLOWED',
    $$SELECT public.request_employee_access('acceso_inactivo_p2l4', '4321', 'fp-p2l4-anon')$$
);

-- 2. INVARIANTS & SECURITY CHECKS
RESET ROLE;

-- PUBLIC no debe tener EXECUTE sobre request_employee_access
SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT count(*)
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'request_employee_access'
       AND has_function_privilege('public', p.oid, 'EXECUTE')),
    'PUBLIC no debe tener privilegio EXECUTE sobre request_employee_access'
);

-- search_path debe incluir pg_temp
SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'request_employee_access'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'request_employee_access debe fijar search_path con pg_temp'
);

-- p_pin NULL o vacío nunca debe conceder acceso (Auth Bypass check)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_NULL_PIN_REJECTED',
    (SELECT CASE
        WHEN (public.request_employee_access('acceso_activo_p2l4', NULL, 'fp-null-pin')->>'success')::boolean = false
         AND (public.request_employee_access('acceso_activo_p2l4', NULL, 'fp-null-pin')->>'code') = 'INVALID_CREDENTIALS'
         AND (public.request_employee_access('acceso_activo_p2l4', '   ', 'fp-blank-pin')->>'success')::boolean = false
         AND (public.request_employee_access('acceso_activo_p2l4', '   ', 'fp-blank-pin')->>'code') = 'INVALID_CREDENTIALS'
        THEN 0 ELSE 1 END),
    'p_pin NULL o vacío debe ser rechazado con INVALID_CREDENTIALS y nunca conceder acceso'
);

-- PIN incorrecto / NULL / vacío retorna INVALID_CREDENTIALS; inactivo retorna USER_NOT_FOUND
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_CREDENTIALS_NULL_PIN',
    $$DO $b$ BEGIN
        IF (public.request_employee_access('acceso_activo_p2l4', NULL, 'fp-null')->>'code') = 'INVALID_CREDENTIALS'
           AND (public.request_employee_access('acceso_activo_p2l4', '   ', 'fp-blank')->>'code') = 'INVALID_CREDENTIALS'
           AND (public.request_employee_access('acceso_activo_p2l4', '9999', 'fp-wrong')->>'code') = 'INVALID_CREDENTIALS' THEN
            RAISE EXCEPTION 'INVALID_CREDENTIALS_CONFIRMED' USING ERRCODE = 'P0001';
        END IF;
    END $b$ $$,
    'INVALID_CREDENTIALS_CONFIRMED'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INACTIVE_OR_MISSING_USER',
    $$DO $b$ BEGIN
        IF (public.request_employee_access('acceso_inactivo_p2l4', '4321', 'fp-inact')->>'code') = 'USER_NOT_FOUND'
           AND (public.request_employee_access('no_existe_p2l4', '4321', 'fp-none')->>'code') = 'USER_NOT_FOUND' THEN
            RAISE EXCEPTION 'USER_NOT_FOUND_CONFIRMED' USING ERRCODE = 'P0001';
        END IF;
    END $b$ $$,
    'USER_NOT_FOUND_CONFIRMED'
);

RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_CREATES_PENDING_PASS_AND_NOTIFICATION',
    (SELECT CASE
        WHEN (SELECT count(*) FROM public.daily_passes WHERE employee_id = '11111401-1111-4111-8111-111111111401'::uuid AND status = 'pending') = 1
         AND (SELECT count(*) FROM public.notifications WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND metadata->>'employeeName' = 'Acceso Activo') = 1
        THEN 0 ELSE 1 END),
    'Debe crear 1 pase pending y 1 notificación admin'
);

ROLLBACK;
