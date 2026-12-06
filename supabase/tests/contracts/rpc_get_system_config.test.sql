-- ===========================================================================
-- Contract Test: rpc_get_system_config (P3-Lote 2)
-- ===========================================================================

BEGIN;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_get_system_config()$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_BASIC_ALLOWED',
    $$SELECT public.rpc_get_system_config()$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_allowed(
    'PERM_ANON_ALLOWED',
    $$SELECT public.rpc_get_system_config()$$
);

-- 2. ERRORS
RESET ROLE;
UPDATE public.payment_methods SET is_active = false;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_rpc_error(
    'ERR_SYSTEM_CONFIG_UNAVAILABLE',
    $$SELECT public.rpc_get_system_config()$$,
    '(SYSTEM_CONFIG_UNAVAILABLE|P0001)'
);
RESET ROLE;
UPDATE public.payment_methods SET is_active = true;

-- 3. INVARIANTS
RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_get_system_config()', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_get_system_config'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_get_system_config'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_get_system_config debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_RETURNS_SYSTEM_CATALOGS',
    (SELECT CASE
        WHEN (
            SELECT (res ? 'payment_methods')
               AND (res ? 'transaction_types')
               AND (res ? 'server_timestamp')
            FROM (SELECT public.rpc_get_system_config() AS res) s
        ) THEN 0 ELSE 1 END),
    'rpc_get_system_config debe retornar payment_methods, transaction_types y server_timestamp'
);

ROLLBACK;
