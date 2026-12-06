-- =============================================================================
-- Test Caja Negra de Contrato: rpc_crear_cliente_fiado (Fase 2 — Capa 2)
-- Generado desde contracts/rpc/rpc_crear_cliente_fiado.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

RESET ROLE;

-- Cliente archivado contablemente para probar reactivación silenciosa (RN-05)
INSERT INTO public.clients (
    id, store_id, name, id_number, phone, credit_limit, balance, is_deleted, deleted_at
) VALUES (
    '11111111-1111-4111-8111-111111111152'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Archivado Previo',
    '8888888852',
    NULL,
    0,
    0,
    true,
    now() - interval '5 days'
) ON CONFLICT (id) DO UPDATE SET is_deleted = true, deleted_at = now() - interval '5 days', balance = 0;

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;

-- 1.1 PERM_OWNER_ALLOWED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cliente Permiso Owner',
        '7777777701',
        '3001112233',
        50000
    )$$
);

-- 1.2 PERM_EMPLOYEE_BASIC_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cliente No Permitido',
        '7777777702',
        NULL,
        50000
    )$$
);

-- 1.3 PERM_EMPLOYEE_CASH_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cliente Cajero No Permitido',
        '7777777703',
        NULL,
        50000
    )$$
);

-- 1.4 PERM_CROSS_TENANT_DENIED
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cliente Cross Tenant',
        '7777777704',
        NULL,
        50000
    )$$
);

-- 1.5 PERM_ANON_DENIED
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cliente Anon',
        '7777777705',
        NULL,
        50000
    )$$,
    '(42501|permission denied)'
);

-- ===========================================================================
-- 2. ERRORS (4 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

-- 2.1 ERR_INVALID_CLIENT_NAME
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_CLIENT_NAME',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Ab',
        '7777777706',
        NULL,
        10000
    )$$,
    'INVALID_CLIENT_NAME'
);

-- 2.2 ERR_INVALID_ID_NUMBER
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_ID_NUMBER',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Nombre Valido',
        '   ',
        NULL,
        10000
    )$$,
    'INVALID_ID_NUMBER'
);

-- 2.3 ERR_INVALID_CREDIT_LIMIT
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_CREDIT_LIMIT',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Nombre Valido',
        '7777777707',
        NULL,
        -500
    )$$,
    'INVALID_CREDIT_LIMIT'
);

-- 2.4 ERR_DUPLICATE_CLIENT_ID_NUMBER (cédula creada en PERM_OWNER_ALLOWED)
SELECT pg_temp.assert_rpc_error(
    'ERR_DUPLICATE_CLIENT_ID_NUMBER',
    $$SELECT public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Duplicado Activo',
        '7777777701',
        NULL,
        10000
    )$$,
    'DUPLICATE_CLIENT_ID_NUMBER'
);

-- ===========================================================================
-- 3. INVARIANTS (4 reglas)
-- ===========================================================================
DO $$
DECLARE
    v_cash_before int;
    v_sales_before int;
    v_cash_after int;
    v_sales_after int;
    v_res_def jsonb;
    v_res_reac jsonb;
    v_conf_cnt int;
    v_reac_audit_cnt int;
    v_is_del boolean;
    v_del_at timestamptz;
BEGIN
    SELECT COUNT(*) INTO v_cash_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_sales_before FROM public.sales WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;

    -- 3.1 INV_CREATE_WITH_DEFAULT_CREDIT_LIMIT (p_credit_limit=NULL => hereda 100000)
    v_res_def := public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cliente Cupo Defecto',
        '7777777710',
        NULL,
        NULL
    );

    PERFORM pg_temp.assert_invariant_zero(
        'INV_CREATE_WITH_DEFAULT_CREDIT_LIMIT',
        abs((v_res_def->'data'->'client'->>'credit_limit')::numeric - 100000)
        + abs((v_res_def->'data'->'client'->>'balance')::numeric - 0),
        'Con p_credit_limit NULL debe heredar default_credit_limit=100000 y balance=0'
    );

    -- 3.2 INV_CONFIRMATION_CREATED
    SELECT COUNT(*) INTO v_conf_cnt
    FROM public.client_registration_confirmations
    WHERE id = (v_res_def->'data'->>'confirmation_id')::uuid
      AND client_id = (v_res_def->'data'->'client'->>'id')::uuid
      AND store_id = '11111111-1111-4111-8111-111111111111'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_CONFIRMATION_CREATED',
        abs(v_conf_cnt - 1),
        'Debe crear 1 confirmacion en client_registration_confirmations vinculada al cliente'
    );

    -- 3.3 INV_SILENT_REACTIVATION_FROM_ARCHIVE
    v_res_reac := public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cliente Reactivado Test',
        '8888888852',
        '3109998877',
        75000
    );

    SELECT is_deleted, deleted_at
    INTO v_is_del, v_del_at
    FROM public.clients
    WHERE id = '11111111-1111-4111-8111-111111111152'::uuid;

    SELECT COUNT(*) INTO v_reac_audit_cnt
    FROM public.client_lifecycle_audit
    WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
      AND client_id = '11111111-1111-4111-8111-111111111152'::uuid
      AND event_type = 'REACTIVATED';

    PERFORM pg_temp.assert_invariant_zero(
        'INV_SILENT_REACTIVATION_FROM_ARCHIVE',
        CASE WHEN (v_res_reac->'data'->'client'->>'id')::uuid = '11111111-1111-4111-8111-111111111152'::uuid
              AND (v_res_reac->'data'->'client'->>'credit_limit')::numeric = 75000
              AND v_is_del IS FALSE
              AND v_del_at IS NULL
              AND v_reac_audit_cnt = 1
             THEN 0 ELSE 1 END,
        'Debe reactivar el cliente archivado limpiando deleted_at y registrando REACTIVATED'
    );

    -- 3.4 INV_CASH_AND_SALES_UNTOUCHED
    SELECT COUNT(*) INTO v_cash_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_sales_after FROM public.sales WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_CASH_AND_SALES_UNTOUCHED',
        abs(v_cash_after - v_cash_before) + abs(v_sales_after - v_sales_before),
        'Crear o reactivar cliente no debe alterar cash_movements ni sales'
    );
END $$;

ROLLBACK;
