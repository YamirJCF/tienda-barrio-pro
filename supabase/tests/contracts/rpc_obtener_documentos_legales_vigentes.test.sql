-- ===========================================================================
-- Contract Test: rpc_obtener_documentos_legales_vigentes (P3-Lote 1)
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

-- 1. PERMISSIONS (3 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_obtener_documentos_legales_vigentes()$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_BASIC_ALLOWED',
    $$SELECT public.rpc_obtener_documentos_legales_vigentes()$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_allowed(
    'PERM_ANON_ALLOWED',
    $$SELECT public.rpc_obtener_documentos_legales_vigentes()$$
);

-- 2. INVARIANTS
RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_NO_PUBLIC_EXECUTE',
    (SELECT count(*)
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'rpc_obtener_documentos_legales_vigentes'
       AND has_function_privilege('public', p.oid, 'EXECUTE')),
    'PUBLIC no debe tener privilegio EXECUTE sobre rpc_obtener_documentos_legales_vigentes'
);
SELECT pg_temp.assert_invariant_zero(
    'INV_SEARCH_PATH_PG_TEMP',
    (SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'rpc_obtener_documentos_legales_vigentes'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_obtener_documentos_legales_vigentes debe fijar search_path con pg_temp'
);

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_RETURNS_BOTH_ACTIVE_DOCS',
    (SELECT CASE
        WHEN (public.rpc_obtener_documentos_legales_vigentes()->'data'->'terms_of_service'->>'version_id') IS NOT NULL
         AND (public.rpc_obtener_documentos_legales_vigentes()->'data'->'privacy_policy'->>'version_id') IS NOT NULL
        THEN 0 ELSE 1 END),
    'Debe retornar ambos documentos legales activos'
);

-- 3. ERROR CASES
RESET ROLE;
SELECT set_config('app.allow_version_deactivation', 'on', true);
UPDATE public.legal_document_versions SET is_active = false WHERE is_active = true;
SELECT set_config('app.allow_version_deactivation', 'off', true);

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_rpc_error(
    'ERR_MISSING_ACTIVE_DOCS',
    $$SELECT public.rpc_obtener_documentos_legales_vigentes()$$,
    '(MISSING_ACTIVE_LEGAL_DOCUMENTS|P0001)'
);

ROLLBACK;
