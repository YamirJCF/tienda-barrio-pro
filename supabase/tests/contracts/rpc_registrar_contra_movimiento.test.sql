-- =============================================================================
-- Test Caja Negra de Contrato: rpc_registrar_contra_movimiento (Fase 2 — Capa 2)
-- Generado desde contracts/rpc/rpc_registrar_contra_movimiento.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

RESET ROLE;

-- Movimientos de prueba sobre product_a (stock inicial=20)
INSERT INTO public.inventory_movements (
    id, product_id, movement_type, quantity, reason, created_by, unit_cost, reference_sale_price
) VALUES
    (
        '11111111-1111-4111-8111-1111111111c1'::uuid,
        '11111111-1111-4111-8111-111111111140'::uuid,
        'entrada', 5, 'Entrada de prueba reversible', '11111111-1111-4111-8111-111111111112'::uuid, 3000, 5000
    ),
    (
        '11111111-1111-4111-8111-1111111111c2'::uuid,
        '11111111-1111-4111-8111-111111111140'::uuid,
        'merma', 3, 'Merma de prueba reversible', '11111111-1111-4111-8111-111111111112'::uuid, 3000, 5000
    ),
    (
        '11111111-1111-4111-8111-1111111111c3'::uuid,
        '11111111-1111-4111-8111-111111111140'::uuid,
        'venta', -1, 'Venta POS no reversible por contra-movimiento', '11111111-1111-4111-8111-111111111112'::uuid, 3000, 5000
    ),
    (
        '11111111-1111-4111-8111-1111111111c4'::uuid,
        '11111111-1111-4111-8111-111111111140'::uuid,
        'merma', 1, '[REEMBOLSO-MERMA] Devolucion danada', '11111111-1111-4111-8111-111111111112'::uuid, 3000, 5000
    ),
    (
        '11111111-1111-4111-8111-1111111111c5'::uuid,
        '11111111-1111-4111-8111-111111111140'::uuid,
        'entrada', 4, 'Entrada para validar permiso owner', '11111111-1111-4111-8111-111111111112'::uuid, 3000, 5000
    );

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;

-- 1.1 PERM_OWNER_ALLOWED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c5'::uuid, 'Error de digitacion en entrada')$$
);

-- 1.2 PERM_EMPLOYEE_BASIC_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c1'::uuid, 'Intento sin permiso inventario')$$
);

-- 1.3 PERM_EMPLOYEE_CASH_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c1'::uuid, 'Intento cajero sin permiso inventario')$$
);

-- 1.4 PERM_CROSS_TENANT_DENIED
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c1'::uuid, 'Intento cross-tenant tienda B')$$
);

-- 1.5 PERM_ANON_DENIED
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c1'::uuid, 'Intento anonimo')$$,
    '(42501|permission denied)'
);

-- ===========================================================================
-- 2. ERRORS (6 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

-- 2.1 ERR_INVALID_MOVEMENT_ID
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_MOVEMENT_ID',
    $$SELECT public.rpc_registrar_contra_movimiento(NULL, 'Motivo valido suficiente')$$,
    'INVALID_MOVEMENT_ID'
);

-- 2.2 ERR_EMPTY_REASON
SELECT pg_temp.assert_rpc_error(
    'ERR_EMPTY_REASON',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c1'::uuid, 'abc')$$,
    'EMPTY_REASON'
);

-- 2.3 ERR_MOVEMENT_NOT_FOUND
SELECT pg_temp.assert_rpc_error(
    'ERR_MOVEMENT_NOT_FOUND',
    $$SELECT public.rpc_registrar_contra_movimiento('99999999-9999-4999-8999-999999999999'::uuid, 'Movimiento no existe')$$,
    'MOVEMENT_NOT_FOUND'
);

-- 2.4 ERR_UNREVERSIBLE_MOVEMENT_TYPE
SELECT pg_temp.assert_rpc_error(
    'ERR_UNREVERSIBLE_MOVEMENT_TYPE',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c3'::uuid, 'Intentar revertir venta POS')$$,
    'UNREVERSIBLE_MOVEMENT_TYPE'
);

-- 2.5 ERR_UNREVERSIBLE_REFUND_MERMA
SELECT pg_temp.assert_rpc_error(
    'ERR_UNREVERSIBLE_REFUND_MERMA',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c4'::uuid, 'Intentar revertir reembolso merma')$$,
    'UNREVERSIBLE_REFUND_MERMA'
);

-- 2.6 ERR_DOUBLE_REVERSAL_BLOCKED (c5 ya fue revertido en PERM_OWNER_ALLOWED)
SELECT pg_temp.assert_rpc_error(
    'ERR_DOUBLE_REVERSAL_BLOCKED',
    $$SELECT public.rpc_registrar_contra_movimiento('11111111-1111-4111-8111-1111111111c5'::uuid, 'Segunda reversion bloqueada')$$,
    'DOUBLE_REVERSAL_BLOCKED'
);

-- ===========================================================================
-- 3. INVARIANTS (3 reglas)
-- ===========================================================================
DO $$
DECLARE
    v_stock_before numeric;
    v_stock_after numeric;
    v_res_ent jsonb;
    v_res_mer jsonb;
    v_notif_cnt int;
BEGIN
    SELECT current_stock INTO v_stock_before
    FROM public.products
    WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    -- 3.1 INV_REVERSE_ENTRADA_NEGATES_STOCK (entrada +5 => contra-mov -5)
    v_res_ent := public.rpc_registrar_contra_movimiento(
        '11111111-1111-4111-8111-1111111111c1'::uuid,
        'Cantidad ingresada por error'
    );

    SELECT current_stock INTO v_stock_after
    FROM public.products
    WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_REVERSE_ENTRADA_NEGATES_STOCK',
        abs((v_res_ent->'data'->>'quantity')::numeric - (-5))
        + abs(v_stock_after - (v_stock_before - 5)),
        'Revertir entrada de +5 debe generar contra-movimiento -5 y restar 5 al stock'
    );

    -- 3.2 INV_REVERSE_MERMA_RESTORES_STOCK (merma 3 => contra-mov +3)
    v_stock_before := v_stock_after;
    v_res_mer := public.rpc_registrar_contra_movimiento(
        '11111111-1111-4111-8111-1111111111c2'::uuid,
        'Producto no estaba danado'
    );

    SELECT current_stock INTO v_stock_after
    FROM public.products
    WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_REVERSE_MERMA_RESTORES_STOCK',
        abs((v_res_mer->'data'->>'quantity')::numeric - 3)
        + abs(v_stock_after - (v_stock_before + 3)),
        'Revertir merma de 3 debe generar contra-movimiento +3 y sumar 3 al stock'
    );

    -- 3.3 INV_ADMIN_NOTIFICATION_LOGGED
    SELECT COUNT(*) INTO v_notif_cnt
    FROM public.notifications
    WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
      AND type = 'inventory'
      AND audience = 'admin'
      AND metadata->>'event_type' = 'INVENTORY_COUNTER_MOVEMENT'
      AND metadata->>'original_movement_id' IN (
          '11111111-1111-4111-8111-1111111111c1',
          '11111111-1111-4111-8111-1111111111c2'
      );

    PERFORM pg_temp.assert_invariant_zero(
        'INV_ADMIN_NOTIFICATION_LOGGED',
        abs(v_notif_cnt - 2),
        'Debe registrar 1 notificacion admin INVENTORY_COUNTER_MOVEMENT por cada contra-movimiento'
    );
END $$;

ROLLBACK;
