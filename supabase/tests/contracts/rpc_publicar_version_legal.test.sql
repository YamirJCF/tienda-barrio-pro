-- ===========================================================================
-- Contract Test: rpc_publicar_version_legal (P3-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO auth.users (id, instance_id, aud, role, email, is_super_admin, is_anonymous)
VALUES ('11111501-1111-4111-8111-111111111501'::uuid, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated', 'platform_owner_p3l1@local.test', true, false)
ON CONFLICT (id) DO NOTHING;

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111501-1111-4111-8111-111111111501'::uuid, 'authenticated', '{}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_PLATFORM_OWNER_ALLOWED',
    $$SELECT public.rpc_publicar_version_legal('terms_of_service', 'v99.0.0-p3l1', 'minor', 'Contenido de prueba P3-Lote 1', 'Resumen prueba')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_OWNER_DENIED',
    $$SELECT public.rpc_publicar_version_legal('terms_of_service', 'v99.0.1-p3l1', 'minor', 'Contenido', 'Resumen')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_publicar_version_legal('terms_of_service', 'v99.0.1-p3l1', 'minor', 'Contenido', 'Resumen')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_publicar_version_legal('terms_of_service', 'v99.0.1-p3l1', 'minor', 'Contenido', 'Resumen')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_publicar_version_legal('terms_of_service', 'v99.0.1-p3l1', 'minor', 'Contenido', 'Resumen')$$
);

-- 2. ERROR CASES
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111501-1111-4111-8111-111111111501'::uuid, 'authenticated', '{}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_DOCUMENT_TYPE',
    $$SELECT public.rpc_publicar_version_legal('contrato_invalido', 'v99.0.2', 'minor', 'Contenido', 'Resumen')$$,
    '(INVALID_DOCUMENT_TYPE|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_CHANGE_LEVEL',
    $$SELECT public.rpc_publicar_version_legal('terms_of_service', 'v99.0.2', 'critical', 'Contenido', 'Resumen')$$,
    '(INVALID_CHANGE_LEVEL|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPTY_LEGAL_CONTENT',
    $$SELECT public.rpc_publicar_version_legal('terms_of_service', '   ', 'minor', NULL, 'Resumen')$$,
    '(EMPTY_LEGAL_CONTENT|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_DUPLICATE_VERSION_CODE',
    $$SELECT public.rpc_publicar_version_legal('terms_of_service', 'v99.0.0-p3l1', 'minor', 'Otro contenido', 'Otro resumen')$$,
    '(DUPLICATE_VERSION_CODE|23505)'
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
              AND p.proname = 'rpc_publicar_version_legal'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) AND EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'assert_platform_owner'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_publicar_version_legal y assert_platform_owner deben fijar search_path con pg_temp'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_SINGLE_ACTIVE_VERSION_PER_TYPE',
    (SELECT CASE
        WHEN (SELECT count(*) FROM public.legal_document_versions WHERE document_type = 'terms_of_service' AND is_active = true) = 1
         AND EXISTS (SELECT 1 FROM public.legal_document_versions WHERE document_type = 'terms_of_service' AND version_code = 'v99.0.0-p3l1' AND is_active = true)
        THEN 0 ELSE 1 END),
    'Solo debe existir exactamente 1 versión activa de terms_of_service (la recién publicada)'
);

ROLLBACK;
