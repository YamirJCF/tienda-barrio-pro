-- ===========================================================================
-- Contract Test: get_history_creditos (P4-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.clients (
    id, store_id, name, id_number, credit_limit, balance, is_deleted
) VALUES (
    '22222804-2222-4222-8222-222222222804'::uuid,
    '22222222-2222-4222-8222-222222222221'::uuid,
    'Cliente Credito B',
    '80000002',
    50000,
    5000,
    false
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.client_ledger (
    id, client_id, store_id, amount, previous_balance, transaction_type, created_at
) VALUES
    ('11111804-1111-4111-8111-111111111804'::uuid, '11111111-1111-4111-8111-111111111150'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 2000, 0, 'venta_fiado', now()),
    ('22222805-2222-4222-8222-222222222805'::uuid, '22222804-2222-4222-8222-222222222804'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 5000, 0, 'venta_fiado', now())
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT * FROM public.get_history_creditos('11111111-1111-4111-8111-111111111111'::uuid, now() - interval '1 day', now() + interval '1 day')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT * FROM public.get_history_creditos('11111111-1111-4111-8111-111111111111'::uuid, now() - interval '1 day', now() + interval '1 day')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT * FROM public.get_history_creditos('11111111-1111-4111-8111-111111111111'::uuid, now() - interval '1 day', now() + interval '1 day')$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT * FROM public.get_history_creditos('11111111-1111-4111-8111-111111111111'::uuid, now() - interval '1 day', now() + interval '1 day')$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT * FROM public.get_history_creditos('11111111-1111-4111-8111-111111111111'::uuid, now() - interval '1 day', now() + interval '1 day')$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT * FROM public.get_history_creditos(NULL, now() - interval '1 day', now() + interval '1 day')$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DATE_RANGE',
    $$SELECT * FROM public.get_history_creditos('11111111-1111-4111-8111-111111111111'::uuid, now() + interval '2 days', now())$$,
    '(INVALID_DATE_RANGE|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM public.get_history_creditos('11111111-1111-4111-8111-111111111111'::uuid, now() - interval '1 day', now() + interval '1 day')
            WHERE id = '22222805-2222-4222-8222-222222222805'::uuid
        ) THEN 1 ELSE 0 END),
    'get_history_creditos no debe retornar movimientos de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.get_history_creditos(uuid, timestamp with time zone, timestamp with time zone)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.get_history_creditos(uuid, timestamp with time zone, timestamp with time zone)', 'EXECUTE')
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
              AND p.proname = 'get_history_creditos'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'get_history_creditos debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'get_history_creditos'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'get_history_creditos debe delegar autorización en assert_store_admin'
);

ROLLBACK;
