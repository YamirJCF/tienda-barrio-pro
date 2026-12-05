-- =============================================================================
-- Test Caja Negra de Contrato: rpc_reconciliar_cierre_forzado (Fase 2 — Capa 2)
-- Generado desde contracts/rpc/rpc_reconciliar_cierre_forzado.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

RESET ROLE;

-- Sesion cerrada forzosamente abierta por owner_a (sin reconciliar)
INSERT INTO public.cash_sessions (
    id, store_id, opened_by, opened_by_name, opened_by_role,
    opening_balance, expected_balance, actual_balance, difference,
    status, forced_close, forced_close_without_count, opened_at, closed_at
) VALUES (
    '11111111-1111-4111-8111-111111111128'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111112'::uuid,
    'Owner Fixture A',
    'owner',
    100000, 120000, NULL, NULL,
    'closed', true, true, now() - interval '26 hours', now() - interval '1 hour'
);

INSERT INTO public.cash_movements (
    id, session_id, movement_type, amount, payment_method, description, created_at
) VALUES
    (
        '11111111-1111-4111-8111-1111111111b1'::uuid,
        '11111111-1111-4111-8111-111111111128'::uuid,
        'ingreso', 35000, 'efectivo', 'Ingreso efectivo forzado', now() - interval '25 hours'
    ),
    (
        '11111111-1111-4111-8111-1111111111b2'::uuid,
        '11111111-1111-4111-8111-111111111128'::uuid,
        'gasto', 15000, 'efectivo', 'Gasto efectivo forzado', now() - interval '24 hours'
    ),
    (
        '11111111-1111-4111-8111-1111111111b3'::uuid,
        '11111111-1111-4111-8111-111111111128'::uuid,
        'ingreso', 40000, 'nequi', 'Ingreso nequi forzado', now() - interval '24 hours'
    ),
    (
        '11111111-1111-4111-8111-1111111111b4'::uuid,
        '11111111-1111-4111-8111-111111111128'::uuid,
        'ingreso', 25000, 'llave_bre', 'Ingreso llave_bre forzado', now() - interval '24 hours'
    );

-- Sesion cerrada forzosamente abierta por employee_a_basic (otro usuario)
INSERT INTO public.cash_sessions (
    id, store_id, opened_by, opened_by_name, opened_by_role,
    opening_balance, expected_balance, actual_balance, difference,
    status, forced_close, forced_close_without_count, opened_at, closed_at
) VALUES (
    '11111111-1111-4111-8111-111111111127'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    '11111111-1111-4111-8111-111111111113'::uuid,
    'Cajero Fixture Basico',
    'employee',
    50000, 50000, NULL, NULL,
    'closed', true, true, now() - interval '26 hours', now() - interval '1 hour'
);

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;

-- 1.1 PERM_EMPLOYEE_BASIC_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_reconciliar_cierre_forzado('11111111-1111-4111-8111-111111111128'::uuid, NULL, 120000, NULL)$$
);

-- 1.2 PERM_EMPLOYEE_CASH_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_reconciliar_cierre_forzado('11111111-1111-4111-8111-111111111128'::uuid, NULL, 120000, NULL)$$
);

-- 1.3 PERM_CROSS_TENANT_DENIED
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_reconciliar_cierre_forzado('11111111-1111-4111-8111-111111111128'::uuid, NULL, 120000, NULL)$$
);

-- 1.4 PERM_ANON_DENIED
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_reconciliar_cierre_forzado('11111111-1111-4111-8111-111111111128'::uuid, NULL, 120000, NULL)$$,
    '(42501|permission denied)'
);

-- ===========================================================================
-- 2. ERRORS (4 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

-- 2.1 ERR_INVALID_BALANCE
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_BALANCE',
    $$SELECT public.rpc_reconciliar_cierre_forzado('11111111-1111-4111-8111-111111111128'::uuid, NULL, -1, NULL)$$,
    'INVALID_BALANCE'
);

-- 2.2 ERR_SESSION_NOT_FOUND
SELECT pg_temp.assert_rpc_error(
    'ERR_SESSION_NOT_FOUND',
    $$SELECT public.rpc_reconciliar_cierre_forzado('99999999-9999-4999-8999-999999999999'::uuid, NULL, 0, NULL)$$,
    'SESSION_NOT_FOUND'
);

-- 2.3 ERR_SESSION_NOT_RECONCILABLE (session_a_open sigue abierta)
SELECT pg_temp.assert_rpc_error(
    'ERR_SESSION_NOT_RECONCILABLE',
    $$SELECT public.rpc_reconciliar_cierre_forzado('11111111-1111-4111-8111-111111111120'::uuid, NULL, 100000, NULL)$$,
    'SESSION_NOT_RECONCILABLE'
);

-- 2.4 ERR_OBSERVATION_REQUIRED (turno abierto por otro usuario sin notas >= 5 chars)
SELECT pg_temp.assert_rpc_error(
    'ERR_OBSERVATION_REQUIRED',
    $$SELECT public.rpc_reconciliar_cierre_forzado('11111111-1111-4111-8111-111111111127'::uuid, NULL, 50000, 'abc')$$,
    'OBSERVATION_REQUIRED'
);

-- ===========================================================================
-- 3. PERM_OWNER_ALLOWED + INVARIANTS (3 reglas)
-- ===========================================================================
-- 1.5 PERM_OWNER_ALLOWED
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_reconciliar_cierre_forzado('11111111-1111-4111-8111-111111111128'::uuid, NULL, 118000, NULL)$$
);

-- 3.1 INV_SAME_OPENER_RECONCILE + 3.3 INV_AUDIT_LOG_DIGITAL_SUMMARY
DO $$
DECLARE
    v_actual numeric;
    v_diff numeric;
    v_expected numeric;
    v_fcwc boolean;
    v_nequi numeric;
    v_llave numeric;
    v_sev text;
BEGIN

    SELECT expected_balance, actual_balance, difference, forced_close_without_count
    INTO v_expected, v_actual, v_diff, v_fcwc
    FROM public.cash_sessions
    WHERE id = '11111111-1111-4111-8111-111111111128'::uuid;

    -- Esperado efectivo: 100000 + 35000 - 15000 = 120000; actual = 118000; diff = -2000
    PERFORM pg_temp.assert_invariant_zero(
        'INV_SAME_OPENER_RECONCILE',
        abs(COALESCE(v_expected, -1) - 120000)
        + abs(COALESCE(v_actual, -1) - 118000)
        + abs(COALESCE(v_diff, 0) - (-2000))
        + CASE WHEN v_fcwc IS FALSE THEN 0 ELSE 1 END,
        'Debe reconciliar turno propio sin notas con expected_efectivo=120000, actual=118000, difference=-2000'
    );

    SELECT (metadata->'digital_summary'->>'nequi')::numeric,
           (metadata->'digital_summary'->>'llave_bre')::numeric,
           severity
    INTO v_nequi, v_llave, v_sev
    FROM public.audit_logs
    WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
      AND event_type = 'FORCED_CLOSE_RECONCILED'
      AND resource_id = '11111111-1111-4111-8111-111111111128'
    ORDER BY created_at DESC
    LIMIT 1;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_AUDIT_LOG_DIGITAL_SUMMARY',
        abs(COALESCE(v_nequi, -1) - 40000)
        + abs(COALESCE(v_llave, -1) - 25000)
        + CASE WHEN v_sev = 'warning' THEN 0 ELSE 1 END,
        'El audit_log debe registrar nequi=40000, llave_bre=25000 y severity=warning por diferencia'
    );
END $$;

-- 3.2 INV_OTHER_OPENER_WITH_NOTES
DO $$
DECLARE
    v_res2 jsonb;
    v_sev2 text;
    v_other boolean;
    v_notes text;
BEGIN
    v_res2 := public.rpc_reconciliar_cierre_forzado(
        '11111111-1111-4111-8111-111111111127'::uuid,
        NULL,
        50000,
        'Arqueo verificado en turno de cajero'
    );

    SELECT severity,
           (metadata->>'is_opened_by_other')::boolean,
           metadata->>'notes'
    INTO v_sev2, v_other, v_notes
    FROM public.audit_logs
    WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
      AND event_type = 'FORCED_CLOSE_RECONCILED'
      AND resource_id = '11111111-1111-4111-8111-111111111127'
    ORDER BY created_at DESC
    LIMIT 1;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_OTHER_OPENER_WITH_NOTES',
        CASE WHEN (v_res2->>'success')::boolean IS TRUE
              AND v_sev2 = 'warning'
              AND v_other IS TRUE
              AND v_notes = 'Arqueo verificado en turno de cajero'
             THEN 0 ELSE 1 END,
        'Turno abierto por otro usuario debe reconciliar con p_notes y marcar severity=warning e is_opened_by_other=true'
    );
END $$;

ROLLBACK;
