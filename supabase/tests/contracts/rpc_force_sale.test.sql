-- =============================================================================
-- Test Caja Negra de Contrato: rpc_force_sale (Fase 2 — Capa 2)
-- Generado desde contracts/rpc/rpc_force_sale.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

RESET ROLE;

-- Cliente archivado adicional para ERR_CLIENT_NOT_FOUND_OR_ARCHIVED
INSERT INTO public.clients (
    id, store_id, name, id_number, phone, credit_limit, balance, is_deleted, deleted_at
) VALUES (
    '11111111-1111-4111-8111-111111111151'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Cliente Archivado Force Sale',
    '9999999952',
    NULL,
    50000,
    0,
    true,
    now()
) ON CONFLICT (id) DO UPDATE SET is_deleted = true;

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================

-- 1.1 PERM_OWNER_ALLOWED: owner_a puede forzar venta con justificación válida
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
        'Mercancia fisica verificada en mostrador sin ingreso previo',
        5000
    )$$
);

-- 1.2 PERM_EMPLOYEE_BASIC_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
        'Intento de empleado basico sin privilegio admin',
        5000
    )$$,
    '(42501|UNAUTHORIZED)'
);

-- 1.3 PERM_EMPLOYEE_CASH_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
        'Intento de empleado de caja sin privilegio admin',
        5000
    )$$,
    '(42501|UNAUTHORIZED)'
);

-- 1.4 PERM_CROSS_TENANT_DENIED: owner_b intentando forzar en Tienda A
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
        'Intento cross-tenant desde tienda B hacia tienda A',
        5000
    )$$,
    '(42501|STORE_ACCESS_DENIED)'
);

-- 1.5 PERM_ANON_DENIED
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
        'Intento anonimo sin autenticacion',
        5000
    )$$,
    '(42501|permission denied)'
);

-- ===========================================================================
-- 2. ERRORS (7 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

-- 2.1 ERR_JUSTIFICATION_TOO_SHORT
SELECT pg_temp.assert_rpc_error(
    'ERR_JUSTIFICATION_TOO_SHORT',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
        '   corta ',
        5000
    )$$,
    'JUSTIFICATION_TOO_SHORT'
);

-- 2.2 ERR_PRODUCT_NOT_FOUND
SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"99999999-9999-4999-8999-999999999999","quantity":1}]'::jsonb,
        'Producto inexistente en la tienda actual',
        5000
    )$$,
    'PRODUCT_NOT_FOUND'
);

-- 2.3 ERR_EMPTY_CART
SELECT pg_temp.assert_rpc_error(
    'ERR_EMPTY_CART',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[]'::jsonb,
        'Carrito vacio no debe procesarse como venta forzada',
        0
    )$$,
    'EMPTY_CART'
);

-- 2.4 ERR_INSUFFICIENT_PAYMENT
SELECT pg_temp.assert_rpc_error(
    'ERR_INSUFFICIENT_PAYMENT',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":2}]'::jsonb,
        'Pago insuficiente en efectivo debe ser rechazado',
        1000
    )$$,
    'INSUFFICIENT_PAYMENT'
);

-- 2.5 ERR_CLIENT_NOT_FOUND_OR_ARCHIVED
SELECT pg_temp.assert_rpc_error(
    'ERR_CLIENT_NOT_FOUND_OR_ARCHIVED',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111151'::uuid,
        'fiado',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
        'Cliente archivado contablemente no debe aceptar fiado',
        0
    )$$,
    '(CLIENT_NOT_FOUND|CLIENT_ARCHIVED)'
);

-- 2.6 ERR_CREDIT_LIMIT_EXCEEDED (client_a cupo 100000; 25 * 5000 = 125000 > 100000)
SELECT pg_temp.assert_rpc_error(
    'ERR_CREDIT_LIMIT_EXCEEDED',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111150'::uuid,
        'fiado',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":25}]'::jsonb,
        'Venta fiada excede el cupo de credito del cliente',
        0
    )$$,
    'CREDIT_LIMIT_EXCEEDED'
);

-- 2.7 ERR_NO_OPEN_CASH_SESSION (probado en Tienda C sin caja abierta o cerrando temporalmente en SAVEPOINT)
SAVEPOINT sp_no_cash;
RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = now()
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

SELECT pg_temp.assert_rpc_error(
    'ERR_NO_OPEN_CASH_SESSION',
    $$SELECT public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1}]'::jsonb,
        'Intento de venta forzada sin sesion de caja abierta',
        5000
    )$$,
    'NO_OPEN_CASH_SESSION'
);
ROLLBACK TO SAVEPOINT sp_no_cash;

-- ===========================================================================
-- 3. INVARIANTS (4 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

DO $$
DECLARE
    v_stock_before numeric;
    v_stock_after numeric;
    v_res_suf jsonb;
    v_res_def jsonb;
    v_sale_id uuid;
    v_corr_count int;
    v_corr_qty numeric;
    v_audit_count int;
    v_audit_status text;
    v_audit_reason text;
    v_audit_items int;
    v_cash_sum numeric;
BEGIN
    -- Estado inicial tras PERM_OWNER_ALLOWED (20 - 1 = 19)
    SELECT current_stock INTO v_stock_before
    FROM public.products
    WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    -- 3.1 INV_NO_INJECTION_WHEN_SUFFICIENT_STOCK: vender 4 con stock 19 => adjusted_items=0, stock=15
    v_res_suf := public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":4}]'::jsonb,
        'Venta forzada con stock suficiente no inyecta correccion',
        20000
    );

    SELECT current_stock INTO v_stock_after
    FROM public.products
    WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_NO_INJECTION_WHEN_SUFFICIENT_STOCK',
        abs((v_res_suf->>'adjusted_items')::int - 0) + abs(v_stock_after - (v_stock_before - 4)),
        'Con stock suficiente adjusted_items debe ser 0 y stock disminuir exactamente 4'
    );

    -- 3.2 INV_STOCK_DEFICIT_INJECTION: vender 20 con stock 15 => deficit=5, adjusted_items=1, stock=0
    v_res_def := public.rpc_force_sale(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'efectivo',
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":20}]'::jsonb,
        'Mercancia fisica en bodega con deficit de 5 unidades',
        120000
    );

    v_sale_id := (v_res_def->>'sale_id')::uuid;

    SELECT current_stock INTO v_stock_after
    FROM public.products
    WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    SELECT COUNT(*), COALESCE(SUM(quantity), 0)
    INTO v_corr_count, v_corr_qty
    FROM public.inventory_movements
    WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid
      AND movement_type = 'CORRECCION_SISTEMA'
      AND reason = 'AUTO-CORRECCION: Mercancia fisica en bodega con deficit de 5 unidades';

    PERFORM pg_temp.assert_invariant_zero(
        'INV_STOCK_DEFICIT_INJECTION',
        abs(v_stock_after - 0) + abs(v_corr_count - 1) + abs(v_corr_qty - 5) + abs((v_res_def->>'adjusted_items')::int - 1),
        'Debe inyectar exactamente 5 por CORRECCION_SISTEMA, adjusted_items=1 y dejar stock final en 0'
    );

    -- 3.3 INV_AUDIT_LOG_FORCE_SALE
    SELECT COUNT(*),
           MAX(metadata->>'status'),
           MAX(metadata->>'reason'),
           MAX((metadata->>'items_adjusted')::int)
    INTO v_audit_count, v_audit_status, v_audit_reason, v_audit_items
    FROM public.audit_logs
    WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
      AND event_type = 'FORCE_SALE'
      AND severity = 'warning'
      AND resource_id = v_sale_id::text;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_AUDIT_LOG_FORCE_SALE',
        abs(v_audit_count - 1)
        + CASE WHEN v_audit_status = 'pending' THEN 0 ELSE 1 END
        + CASE WHEN v_audit_reason = 'Mercancia fisica en bodega con deficit de 5 unidades' THEN 0 ELSE 1 END
        + abs(COALESCE(v_audit_items, -1) - 1),
        'Debe existir 1 audit_log FORCE_SALE warning con status=pending, reason exacto e items_adjusted=1'
    );

    -- 3.4 INV_CASH_AND_TOTAL_AUTHORITY (20 * 5000 = 100000 en cash_movements para esta venta)
    SELECT COALESCE(SUM(amount), 0)
    INTO v_cash_sum
    FROM public.cash_movements
    WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid
      AND sale_id = v_sale_id
      AND movement_type = 'ingreso';

    PERFORM pg_temp.assert_invariant_zero(
        'INV_CASH_AND_TOTAL_AUTHORITY',
        abs(v_cash_sum - 100000)
        + abs(((v_res_def->'data'->>'total')::numeric) - 100000)
        + abs(((v_res_def->'data'->>'change_given')::numeric) - 20000)
        + CASE WHEN (v_res_def->'data'->>'audit_logged')::boolean IS TRUE THEN 0 ELSE 1 END,
        'La venta forzada debe registrar ingreso de 100000, vuelto 20000 y audit_logged=true'
    );
END $$;

ROLLBACK;
