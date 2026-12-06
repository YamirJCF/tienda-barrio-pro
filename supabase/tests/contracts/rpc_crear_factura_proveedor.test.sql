-- =============================================================================
-- Test Caja Negra de Contrato: rpc_crear_factura_proveedor (Fase 2 — Capa 2)
-- Generado desde contracts/rpc/rpc_crear_factura_proveedor.contract.json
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
    $$SELECT public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111130'::uuid,
        NULL,
        45000,
        ((now() AT TIME ZONE 'America/Bogota')::date + 10),
        'FAC-PERM-01'
    )$$
);

-- 1.2 PERM_EMPLOYEE_BASIC_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111130'::uuid,
        NULL,
        10000,
        NULL,
        NULL
    )$$
);

-- 1.3 PERM_EMPLOYEE_CASH_DENIED
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111130'::uuid,
        NULL,
        10000,
        NULL,
        NULL
    )$$
);

-- 1.4 PERM_CROSS_TENANT_DENIED
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111130'::uuid,
        NULL,
        10000,
        NULL,
        NULL
    )$$
);

-- 1.5 PERM_ANON_DENIED
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111130'::uuid,
        NULL,
        10000,
        NULL,
        NULL
    )$$,
    '(42501|permission denied)'
);

-- ===========================================================================
-- 2. ERRORS (3 reglas)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid);

-- 2.1 ERR_INVALID_AMOUNT
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_AMOUNT',
    $$SELECT public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111130'::uuid,
        NULL,
        0,
        NULL,
        NULL
    )$$,
    'INVALID_AMOUNT'
);

-- 2.2 ERR_SUPPLIER_NOT_FOUND
SELECT pg_temp.assert_rpc_error(
    'ERR_SUPPLIER_NOT_FOUND',
    $$SELECT public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '99999999-9999-4999-8999-999999999999'::uuid,
        NULL,
        25000,
        NULL,
        NULL
    )$$,
    'SUPPLIER_NOT_FOUND'
);

-- 2.3 ERR_INVALID_SUPPLIER_NAME
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_SUPPLIER_NAME',
    $$SELECT public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'A',
        25000,
        NULL,
        NULL
    )$$,
    'INVALID_SUPPLIER_NAME'
);

-- ===========================================================================
-- 3. INVARIANTS (4 reglas)
-- ===========================================================================
DO $$
DECLARE
    v_cash_before int;
    v_inv_before int;
    v_cash_after int;
    v_inv_after int;
    v_res_pend jsonb;
    v_res_venc jsonb;
    v_res_auto1 jsonb;
    v_res_auto2 jsonb;
    v_sup_cnt int;
BEGIN
    SELECT COUNT(*) INTO v_cash_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_inv_before FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;

    -- 3.1 INV_CREATE_WITH_EXISTING_SUPPLIER
    v_res_pend := public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111130'::uuid,
        NULL,
        80000,
        NULL,
        '  FAC-PEND-100  '
    );

    PERFORM pg_temp.assert_invariant_zero(
        'INV_CREATE_WITH_EXISTING_SUPPLIER',
        CASE WHEN (v_res_pend->'data'->'invoice'->>'status') = 'pendiente'
              AND (v_res_pend->'data'->'invoice'->>'amount_paid')::numeric = 0
              AND (v_res_pend->'data'->'invoice'->>'pending_balance')::numeric = 80000
              AND (v_res_pend->'data'->'invoice'->>'invoice_number') = 'FAC-PEND-100'
              AND (v_res_pend->'data'->'invoice'->>'due_date') IS NULL
             THEN 0 ELSE 1 END,
        'Factura pendiente debe tener amount_paid=0, pending_balance=80000, invoice_number recortado y status=pendiente'
    );

    -- 3.2 INV_OVERDUE_STATUS_DERIVED
    v_res_venc := public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '11111111-1111-4111-8111-111111111130'::uuid,
        NULL,
        30000,
        ((now() AT TIME ZONE 'America/Bogota')::date - 2),
        'FAC-VENC-01'
    );

    PERFORM pg_temp.assert_invariant_zero(
        'INV_OVERDUE_STATUS_DERIVED',
        CASE WHEN (v_res_venc->'data'->'invoice'->>'status') = 'vencida' THEN 0 ELSE 1 END,
        'Factura con due_date anterior a hoy (Bogota) debe derivar status=vencida'
    );

    -- 3.3 INV_AUTO_CREATE_AND_NORMALIZE_SUPPLIER
    v_res_auto1 := public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        '  lacteos   del   valle  ',
        55000,
        NULL,
        NULL
    );

    v_res_auto2 := public.rpc_crear_factura_proveedor(
        '11111111-1111-4111-8111-111111111111'::uuid,
        NULL,
        'LACTEOS DEL VALLE',
        15000,
        NULL,
        NULL
    );

    SELECT COUNT(*) INTO v_sup_cnt
    FROM public.suppliers
    WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid
      AND LOWER(TRIM(name)) = 'lacteos del valle';

    PERFORM pg_temp.assert_invariant_zero(
        'INV_AUTO_CREATE_AND_NORMALIZE_SUPPLIER',
        abs(v_sup_cnt - 1)
        + CASE WHEN (v_res_auto1->'data'->'invoice'->'supplier'->>'name') = 'Lacteos Del Valle'
                AND (v_res_auto1->'data'->'invoice'->>'supplier_id') = (v_res_auto2->'data'->'invoice'->>'supplier_id')
               THEN 0 ELSE 1 END,
        'Debe normalizar a Lacteos Del Valle, crear 1 solo proveedor y reutilizarlo en la segunda factura'
    );

    -- 3.4 INV_CASH_AND_INVENTORY_UNTOUCHED
    SELECT COUNT(*) INTO v_cash_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_inv_after FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;

    PERFORM pg_temp.assert_invariant_zero(
        'INV_CASH_AND_INVENTORY_UNTOUCHED',
        abs(v_cash_after - v_cash_before) + abs(v_inv_after - v_inv_before),
        'Crear factura de proveedor no debe insertar movimientos de caja ni de inventario'
    );
END $$;

ROLLBACK;
