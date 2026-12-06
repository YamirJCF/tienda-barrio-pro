-- ===========================================================================
-- Contract Test: solicitar_pase_diario (P2-Lote 4)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, pin_hash, permissions, is_active
) VALUES
    ('11111404-1111-4111-8111-111111111404'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Solicita Pase Emp', 'solicita_pase_p2l4', extensions.crypt('1111', extensions.gen_salt('bf')), '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, true);

-- 1. PERMISSIONS
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_AUTHENTICATED_ALLOWED',
    $$SELECT public.solicitar_pase_diario('11111404-1111-4111-8111-111111111404'::uuid, 'fp-sol-1')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.solicitar_pase_diario('11111404-1111-4111-8111-111111111404'::uuid, 'fp-sol-anon')$$
);

-- 2. ERROR CASES & INVARIANTS (errores de negocio JSONB y privilegios)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims(NULL, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_rpc_error(
    'ERR_AUTH_REQUIRED',
    $$SELECT public.solicitar_pase_diario('11111404-1111-4111-8111-111111111404'::uuid, 'fp-sol-noauth')$$,
    '(AUTH_REQUIRED|42501)'
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

-- Reintentos hasta 3 y luego MAX_RETRIES
SELECT pg_temp.assert_invariant_zero(
    'INV_RETRY_COUNT_INCREMENT',
    (SELECT CASE
        WHEN (public.solicitar_pase_diario('11111404-1111-4111-8111-111111111404'::uuid, 'fp-sol-1')->>'retry_count')::int = 1
         AND (public.solicitar_pase_diario('11111404-1111-4111-8111-111111111404'::uuid, 'fp-sol-1')->>'retry_count')::int = 2
         AND (public.solicitar_pase_diario('11111404-1111-4111-8111-111111111404'::uuid, 'fp-sol-1')->>'retry_count')::int = 3
         AND (public.solicitar_pase_diario('11111404-1111-4111-8111-111111111404'::uuid, 'fp-sol-1')->>'code') = 'MAX_RETRIES'
        THEN 0 ELSE 1 END),
    'Debe incrementar retry_count hasta 3 y luego retornar MAX_RETRIES'
);

-- Empleado inexistente -> INVALID_CREDENTIALS
SELECT pg_temp.assert_invariant_zero(
    'INV_INACTIVE_OR_MISSING',
    (SELECT CASE
        WHEN (public.solicitar_pase_diario('99999999-9999-4999-8999-999999999999'::uuid, 'fp-x')->>'code') = 'INVALID_CREDENTIALS'
        THEN 0 ELSE 1 END),
    'Empleado inexistente debe retornar INVALID_CREDENTIALS'
);

-- Otra sesión auth.uid() -> SESSION_MISMATCH
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_SESSION_MISMATCH',
    (SELECT CASE
        WHEN (public.solicitar_pase_diario('11111404-1111-4111-8111-111111111404'::uuid, 'fp-other')->>'code') = 'SESSION_MISMATCH'
        THEN 0 ELSE 1 END),
    'Otra sesión solicitando sobre pase activo hoy debe recibir SESSION_MISMATCH'
);

RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT count(*)
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'solicitar_pase_diario'
       AND (has_function_privilege('public', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))),
    'PUBLIC y anon no deben tener privilegio EXECUTE sobre solicitar_pase_diario'
);

ROLLBACK;
