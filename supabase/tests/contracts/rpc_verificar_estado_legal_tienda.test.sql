-- ===========================================================================
-- Contract Test: rpc_verificar_estado_legal_tienda (P3-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;
-- Asegurar documentos activos y tienda A sin aceptaciones previas para probar transición pendiente -> up_to_date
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

-- 1. PERMISSIONS (4 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_verificar_estado_legal_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_BASIC_ALLOWED',
    $$SELECT public.rpc_verificar_estado_legal_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_verificar_estado_legal_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_verificar_estado_legal_tienda('11111111-1111-4111-8111-111111111111'::uuid)$$
);

-- 2. ERROR CASES
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_rpc_error(
    'ERR_NULL_STORE_DENIED',
    $$SELECT public.rpc_verificar_estado_legal_tienda(NULL)$$,
    '(STORE_ACCESS_DENIED|P0001)'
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
              AND p.proname = 'rpc_verificar_estado_legal_tienda'
              AND array_to_string(p.proconfig, ',') LIKE '%pg_temp%'
        ) THEN 0 ELSE 1 END),
    'rpc_verificar_estado_legal_tienda debe fijar search_path con pg_temp'
);

-- Transición de pendiente -> up_to_date tras aceptar todas las versiones activas
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_PENDING_VS_ACCEPTED_TRANSITION',
    (SELECT CASE
        WHEN (public.rpc_verificar_estado_legal_tienda('11111111-1111-4111-8111-111111111111'::uuid)->'data'->>'compliance_status') <> 'up_to_date'
        THEN 0 ELSE 1 END),
    'Sin aceptaciones previas el compliance_status no debe ser up_to_date'
);

SELECT public.rpc_aceptar_version_legal_tienda(
    '11111111-1111-4111-8111-111111111111'::uuid,
    ARRAY(SELECT id FROM public.legal_document_versions WHERE is_active = true),
    'web_login_gate'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_ACCEPTED_IS_UP_TO_DATE',
    (SELECT CASE
        WHEN (public.rpc_verificar_estado_legal_tienda('11111111-1111-4111-8111-111111111111'::uuid)->'data'->>'compliance_status') = 'up_to_date'
        THEN 0 ELSE 1 END),
    'Tras aceptar todas las versiones activas debe transicionar a up_to_date'
);

ROLLBACK;
