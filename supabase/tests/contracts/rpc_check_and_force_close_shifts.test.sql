-- =============================================================================
-- Test Caja Negra de Contrato: rpc_check_and_force_close_shifts (Fase 2 — Capa 2)
-- Generado desde contracts/rpc/rpc_check_and_force_close_shifts.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

-- Limpiar posibles sesiones >24h preexistentes en el contenedor efímero (solo dentro de la transacción)
RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = now()
WHERE status = 'open'
  AND opened_at < (NOW() - INTERVAL '24 hours');

-- ===========================================================================
-- 1. INVARIANT INICIAL SIN VENCIDAS + PERMISSIONS (3 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

DO $$
DECLARE
    v_res jsonb;
BEGIN
    v_res := public.rpc_check_and_force_close_shifts();
    PERFORM pg_temp.assert_invariant_zero(
        'INV_NO_EXPIRED_SESSIONS_ZERO',
        CASE WHEN (v_res->>'success')::boolean IS TRUE AND (v_res->>'closed_count')::int = 0 THEN 0 ELSE 1 END,
        'Sin sesiones mayores a 24h debe retornar success=true y closed_count=0'
    );
END $$;

-- 1.1 PERM_OWNER_ALLOWED
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_check_and_force_close_shifts()$$
);

-- 1.2 PERM_EMPLOYEE_ALLOWED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_ALLOWED',
    $$SELECT public.rpc_check_and_force_close_shifts()$$
);

-- 1.3 PERM_ANON_DENIED y ERR_ANON_EXECUTION_REJECTED
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;

SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_check_and_force_close_shifts()$$,
    '(42501|permission denied)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_ANON_EXECUTION_REJECTED',
    $$SELECT public.rpc_check_and_force_close_shifts()$$,
    '(42501|permission denied)'
);

-- ===========================================================================
-- 2. INVARIANTS DE CIERRE FORZADO +24H (3 reglas restantes)
-- ===========================================================================
RESET ROLE;

-- Cerrar session_b_open temporalmente para permitir una sesion expirada en store_b (idx_cash_sessions_one_open)
UPDATE public.cash_sessions
SET status = 'closed', closed_at = now()
WHERE id = '22222222-2222-4222-8222-222222222230'::uuid;

INSERT INTO public.cash_sessions (
    id, store_id, opened_by, opened_by_name, opened_by_role,
    opening_balance, status, forced_close, opened_at
) VALUES (
    '22222222-2222-4222-8222-222222222239'::uuid,
    '22222222-2222-4222-8222-222222222221'::uuid,
    '22222222-2222-4222-8222-222222222222'::uuid,
    'Owner Fixture B',
    'owner',
    80000,
    'open',
    false,
    now() - interval '25 hours'
);

INSERT INTO public.cash_movements (
    id, session_id, movement_type, amount, payment_method, description, created_at
) VALUES
    (
        '22222222-2222-4222-8222-2222222222a1'::uuid,
        '22222222-2222-4222-8222-222222222239'::uuid,
        'ingreso', 30000, 'efectivo', 'Venta efectivo turno vencido', now() - interval '24 hours'
    ),
    (
        '22222222-2222-4222-8222-2222222222a2'::uuid,
        '22222222-2222-4222-8222-222222222239'::uuid,
        'gasto', 10000, 'efectivo', 'Gasto efectivo turno vencido', now() - interval '23 hours'
    ),
    (
        '22222222-2222-4222-8222-2222222222a3'::uuid,
        '22222222-2222-4222-8222-222222222239'::uuid,
        'ingreso', 50000, 'nequi', 'Venta nequi excluida de efectivo', now() - interval '23 hours'
    );

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);

DO $$
DECLARE
    v_res jsonb;
    v_status text;
    v_forced boolean;
    v_expected numeric;
    v_actual numeric;
    v_diff numeric;
    v_audit_cnt int;
    v_notif_cnt int;
    v_recent_status text;
    v_recent_forced boolean;
BEGIN
    v_res := public.rpc_check_and_force_close_shifts();

    SELECT status, forced_close, expected_balance, actual_balance, difference
    INTO v_status, v_forced, v_expected, v_actual, v_diff
    FROM public.cash_sessions
    WHERE id = '22222222-2222-4222-8222-222222222239'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_FORCED_CLOSE_24H_STATE',
        abs((v_res->>'closed_count')::int - 1)
        + CASE WHEN v_status = 'closed' AND v_forced IS TRUE AND v_actual IS NULL AND v_diff IS NULL THEN 0 ELSE 1 END
        + abs(COALESCE(v_expected, -1) - 100000),
        'La sesion >24h debe cerrarse forzosamente con expected_balance=100000 (solo efectivo) y actual/difference NULL'
    );

    SELECT COUNT(*) INTO v_audit_cnt
    FROM public.audit_logs
    WHERE store_id = '22222222-2222-4222-8222-222222222221'::uuid
      AND event_type = 'FORCED_CLOSE_24H'
      AND severity = 'warning'
      AND resource_id = '22222222-2222-4222-8222-222222222239';

    SELECT COUNT(*) INTO v_notif_cnt
    FROM public.notifications
    WHERE store_id = '22222222-2222-4222-8222-222222222221'::uuid
      AND type = 'finance'
      AND audience = 'admin'
      AND metadata->>'session_id' = '22222222-2222-4222-8222-222222222239';

    PERFORM pg_temp.assert_invariant_zero(
        'INV_AUDIT_LOG_AND_NOTIFICATION',
        abs(v_audit_cnt - 1) + abs(v_notif_cnt - 1),
        'Debe registrar exactamente 1 audit_log FORCED_CLOSE_24H y 1 notificacion admin'
    );

    -- Cambiar claims a owner_a para verificar que session_a_open (<24h) siga intacta
    PERFORM pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

    SELECT status, forced_close
    INTO v_recent_status, v_recent_forced
    FROM public.cash_sessions
    WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_RECENT_SESSION_UNTOUCHED',
        CASE WHEN v_recent_status = 'open' AND v_recent_forced IS FALSE THEN 0 ELSE 1 END,
        'La sesion reciente (<24h) debe permanecer abierta y sin forced_close'
    );
END $$;

ROLLBACK;
