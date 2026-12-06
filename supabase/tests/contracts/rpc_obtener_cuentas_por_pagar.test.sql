-- ===========================================================================
-- Contract Test: rpc_obtener_cuentas_por_pagar (P4-Lote 4)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.suppliers (id, store_id, name, frequency_days, lead_time_days, is_default)
VALUES ('22222913-2222-4222-8222-222222222913'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, 'Proveedor Secreto B', 7, 1, false)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.supplier_invoices (id, store_id, supplier_id, invoice_number, total_amount, amount_paid, due_date)
VALUES
    ('11111914-1111-4111-8111-111111111914'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111130'::uuid, 'FAC-A-001', 100000, 0, CURRENT_DATE + 7),
    ('22222914-2222-4222-8222-222222222914'::uuid, '22222222-2222-4222-8222-222222222221'::uuid, '22222913-2222-4222-8222-222222222913'::uuid, 'FAC-B-001', 250000, 0, CURRENT_DATE + 7)
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_obtener_cuentas_por_pagar('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_obtener_cuentas_por_pagar('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_obtener_cuentas_por_pagar('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_obtener_cuentas_por_pagar('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims(NULL, 'anon', '{}'::jsonb);
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_obtener_cuentas_por_pagar('11111111-1111-4111-8111-111111111111'::uuid)$$
);

-- 2. ERRORS
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_rpc_error(
    'ERR_STORE_ID_NULL',
    $$SELECT public.rpc_obtener_cuentas_por_pagar(NULL)$$,
    '(STORE_ACCESS_DENIED|42501)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PAGINATION',
    $$SELECT public.rpc_obtener_cuentas_por_pagar('11111111-1111-4111-8111-111111111111'::uuid, NULL, NULL, 0, -1)$$,
    '(INVALID_PAGINATION|22023)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_TENANT_ISOLATION',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                public.rpc_obtener_cuentas_por_pagar('11111111-1111-4111-8111-111111111111'::uuid)->'data'
            ) elem
            WHERE (elem->>'id')::uuid = '22222914-2222-4222-8222-222222222914'::uuid
        ) THEN 1 ELSE 0 END),
    'rpc_obtener_cuentas_por_pagar no debe retornar facturas de Tienda B'
);

RESET ROLE;

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT CASE
        WHEN has_function_privilege('public', 'public.rpc_obtener_cuentas_por_pagar(uuid, text, uuid, integer, integer)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.rpc_obtener_cuentas_por_pagar(uuid, text, uuid, integer, integer)', 'EXECUTE')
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
              AND p.proname = 'rpc_obtener_cuentas_por_pagar'
              AND p.prosecdef = true
              AND 'search_path=public, pg_temp' = ANY(p.proconfig)
        ) THEN 0 ELSE 1 END),
    'SECURITY DEFINER debe fijar search_path=public, pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN pg_get_functiondef('public.rpc_obtener_cuentas_por_pagar(uuid, text, uuid, integer, integer)'::regprocedure) ILIKE '%assert_store_admin%'
        THEN 0 ELSE 1 END),
    'Debe delegar autorización en assert_store_admin'
);

ROLLBACK;
