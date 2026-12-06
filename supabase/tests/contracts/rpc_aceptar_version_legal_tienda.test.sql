-- ===========================================================================
-- Contract Test: rpc_aceptar_version_legal_tienda (P3-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;
INSERT INTO public.legal_document_versions (
    id, document_type, version_code, change_level, content, change_summary, is_active
)
SELECT '11111511-1111-4111-8111-111111111511'::uuid, 'terms_of_service', 'v1.0-test-tos', 'major', 'Términos test', 'Inicial', true
WHERE NOT EXISTS (SELECT 1 FROM public.legal_document_versions WHERE document_type = 'terms_of_service' AND is_active = true);

INSERT INTO public.legal_document_versions (
    id, document_type, version_code, change_level, content, change_summary, is_active
)
SELECT '11111512-1111-4111-8111-111111111512'::uuid, 'privacy_policy', 'v1.0-test-pp', 'major', 'Privacidad test', 'Inicial', true
WHERE NOT EXISTS (SELECT 1 FROM public.legal_document_versions WHERE document_type = 'privacy_policy' AND is_active = true);

DELETE FROM public.store_legal_acceptances WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_aceptar_version_legal_tienda(
        '11111111-1111-4111-8111-111111111111'::uuid,
        ARRAY(SELECT id FROM public.legal_document_versions WHERE is_active = true),
        'web_login_gate'
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_aceptar_version_legal_tienda(
        '11111111-1111-4111-8111-111111111111'::uuid,
        ARRAY(SELECT id FROM public.legal_document_versions WHERE is_active = true),
        'web_login_gate'
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_aceptar_version_legal_tienda(
        '11111111-1111-4111-8111-111111111111'::uuid,
        ARRAY(SELECT id FROM public.legal_document_versions WHERE is_active = true),
        'web_login_gate'
    )$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_aceptar_version_legal_tienda(
        '11111111-1111-4111-8111-111111111111'::uuid,
        ARRAY(SELECT id FROM public.legal_document_versions WHERE is_active = true),
        'web_login_gate'
    )$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_aceptar_version_legal_tienda(
        '11111111-1111-4111-8111-111111111111'::uuid,
        ARRAY[]::uuid[],
        'web_login_gate'
    )$$
);

-- 2. ERROR CASES
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPTY_VERSION_LIST',
    $$SELECT public.rpc_aceptar_version_legal_tienda('11111111-1111-4111-8111-111111111111'::uuid, ARRAY[]::uuid[], NULL)$$,
    '(EMPTY_VERSION_LIST|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_SUPERSEDED_OR_MISSING_VERSION',
    $$SELECT public.rpc_aceptar_version_legal_tienda('11111111-1111-4111-8111-111111111111'::uuid, ARRAY['99999999-9999-4999-8999-999999999999'::uuid], 'web_login_gate')$$,
    '(LEGAL_VERSION_SUPERSEDED|P0001)'
);

-- Reintento idempotente con p_origin_channel NULL
SELECT public.rpc_aceptar_version_legal_tienda(
    '11111111-1111-4111-8111-111111111111'::uuid,
    ARRAY(SELECT id FROM public.legal_document_versions WHERE is_active = true),
    NULL
);

-- 3. INVARIANTS
RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_aceptar_version_legal_tienda'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_aceptar_version_legal_tienda debe fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_USES_ASSERT_STORE_ADMIN',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_aceptar_version_legal_tienda'
              AND pg_get_functiondef(p.oid) ILIKE '%assert_store_admin%'
        ) THEN 0 ELSE 1 END),
    'rpc_aceptar_version_legal_tienda debe delegar autorización en assert_store_admin (Regla 4)'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_ACCEPTANCE_RECORDED_IDEMPOTENT',
    (SELECT CASE
        WHEN (SELECT count(*) FROM public.store_legal_acceptances WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid) =
             (SELECT count(*) FROM public.legal_document_versions WHERE is_active = true)
        THEN 0 ELSE 1 END),
    'Las aceptaciones deben ser idempotentes sin duplicados'
);

ROLLBACK;
