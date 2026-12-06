-- =============================================================================
-- Test Caja Negra de Contrato: rpc_actualizar_cupo_credito_global (Fase 2 — Capa 2)
-- Generado desde contracts/rpc/rpc_actualizar_cupo_credito_global.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;

-- 1.1 PERM_OWNER_ALLOWED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, 150000)$$
);

-- 1.2 PERM_EMPLOYEE_BASIC_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, 200000)$$
);

-- 1.3 PERM_EMPLOYEE_CASH_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, 200000)$$
);

-- 1.4 PERM_CROSS_TENANT_DENIED
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, 200000)$$
);

-- 1.5 PERM_ANON_DENIED
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, 200000)$$,
    '(42501|permission denied)'
);

-- ===========================================================================
-- 2. ERRORS (2 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

-- 2.1 ERR_INVALID_CREDIT_LIMIT_NEGATIVE
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_CREDIT_LIMIT_NEGATIVE',
    $$SELECT public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, -1000)$$,
    'INVALID_CREDIT_LIMIT'
);

-- 2.2 ERR_INVALID_CREDIT_LIMIT_NULL
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_CREDIT_LIMIT_NULL',
    $$SELECT public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, NULL)$$,
    'INVALID_CREDIT_LIMIT'
);

-- ===========================================================================
-- 3. INVARIANTS (3 reglas)
-- ===========================================================================
DO $$
DECLARE
    v_res_zero jsonb;
    v_res_250 jsonb;
    v_store_limit numeric;
    v_client_limit numeric;
    v_client_bal numeric;
    v_new_client jsonb;
BEGIN
    SELECT credit_limit, balance
    INTO v_client_limit, v_client_bal
    FROM public.clients
    WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

    -- 3.1 INV_UPDATE_STORE_DEFAULT_CREDIT_LIMIT (incluyendo 0 y 250000)
    v_res_zero := public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, 0);
    v_res_250 := public.rpc_actualizar_cupo_credito_global('11111111-1111-4111-8111-111111111111'::uuid, 250000);

    SELECT default_credit_limit INTO v_store_limit
    FROM public.stores
    WHERE id = '11111111-1111-4111-8111-111111111111'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_UPDATE_STORE_DEFAULT_CREDIT_LIMIT',
        CASE WHEN (v_res_zero->'data'->>'default_credit_limit')::numeric = 0
              AND (v_res_250->>'success')::boolean IS TRUE
              AND (v_res_250->'data'->>'default_credit_limit')::numeric = 250000
              AND v_store_limit = 250000
             THEN 0 ELSE 1 END,
        'Debe permitir 0 y 250000 y persistir stores.default_credit_limit=250000'
    );

    -- 3.2 INV_EXISTING_CLIENTS_UNCHANGED
    PERFORM pg_temp.assert_invariant_zero(
        'INV_EXISTING_CLIENTS_UNCHANGED',
        (SELECT abs(credit_limit - v_client_limit) + abs(balance - v_client_bal)
         FROM public.clients
         WHERE id = '11111111-1111-4111-8111-111111111150'::uuid),
        'Actualizar el cupo global no debe sobrescribir credit_limit ni balance de clientes existentes'
    );

    -- 3.3 INV_NEW_CLIENT_INHERITS_UPDATED_LIMIT
    v_new_client := public.rpc_crear_cliente_fiado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cliente Hereda Cupo',
        '6666666601',
        NULL,
        NULL
    );

    PERFORM pg_temp.assert_invariant_zero(
        'INV_NEW_CLIENT_INHERITS_UPDATED_LIMIT',
        abs((v_new_client->'data'->'client'->>'credit_limit')::numeric - 250000),
        'Un cliente nuevo sin p_credit_limit debe heredar el default_credit_limit actualizado (250000)'
    );
END $$;

ROLLBACK;
