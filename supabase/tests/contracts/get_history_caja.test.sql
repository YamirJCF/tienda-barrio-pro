-- ===========================================================================
-- Contract Test: get_history_caja (P4-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.cash_sessions (
    id, store_id, opened_by, opening_balance, status, opened_at, closed_at, forced_close, closing_attempts, forced_close_without_count
) VALUES
    ('11111801-1111-4111-8111-111111111801'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111112'::uuid, 50000, 'closed', now() - interval '2 hours', now(), false, 1, false),
    ('22222801-2222-4222-8222-222222222801'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, '22222222-2222-4222-8222-222222222222'::uuid, 90000, 'closed', now() - interval '2 hours', now(), false, 1, false)
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.get_history_caja('11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date, (now() AT TIME ZONE 'America/Bogota')::date)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.get_history_caja('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.get_history_caja('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.get_history_caja('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.get_history_caja('11111111-1111-4111-8111-111111111111'::uuid, CURRENT_DATE, CURRENT_DATE)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.get_history_caja(NULL, CURRENT_DATE, CURRENT_DATE)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DATE_RANGE',
    $$SELECT public.get_history_caja('11111111-1111-4111-8111-111111111111'::uuid, NULL, CURRENT_DATE)$$,
    '(INVALID_DATE_RANGE|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.get_history_caja(
                    '11111111-1111-4111-8111-111111111111'::uuid,
                    (now() AT TIME ZONE 'America/Bogota')::date,
                    (now() AT TIME ZONE 'America/Bogota')::date
                )
            ) elem
            WHERE (elem->>'id')::uuid = '22222801-2222-4222-8222-222222222801'::uuid
        ) THEN 1 ELSE 0 END),
    'get_history_caja no debe retornar sesiones de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.get_history_caja(uuid, date, date)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.get_history_caja(uuid, date, date)', 'EXECUTE')
        THEN 1 ELSE 0 END),
    'PUBLIC y anon no deben tener privilegio EXECUTE'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_history_caja'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'get_history_caja debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_history_caja'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'get_history_caja debe delegar autorización en assert_store_admin'
);

ROLLBACK;
