-- =============================================================================
-- Test Caja Negra de Contrato: rpc_pay_supplier_invoice (Fase 2 — Capa 2)
-- Generado exclusivamente desde contracts/rpc/rpc_pay_supplier_invoice.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Setup local de fixture para facturas a proveedor
-- ---------------------------------------------------------------------------
RESET ROLE;

INSERT INTO public.supplier_invoices (
    id, store_id, supplier_id, total_amount, amount_paid, due_date, invoice_number
) VALUES
    ('11111111-1111-4111-8111-1111111111a0'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111130'::uuid, 100000, 20000, CURRENT_DATE + 7, 'FAC-TEST-01'),
    ('11111111-1111-4111-8111-1111111111a1'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, '11111111-1111-4111-8111-111111111130'::uuid, 80000, 0, CURRENT_DATE + 7, 'FAC-TEST-02')
ON CONFLICT (id) DO NOTHING;

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================

-- [PERM_OWNER_ALLOWED] (pago interno efectivo $10.000 -> amount_paid=30.000)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 10000, 'efectivo', 'Abono inicial dueno')$$
);

-- [PERM_EMPLOYEE_BASIC_DENIED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 5000, 'efectivo', 'Intento empleado basico')$$
);

-- [PERM_EMPLOYEE_CASH_DENIED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 5000, 'efectivo', 'Intento empleado caja')$$
);

-- [PERM_CROSS_TENANT_DENIED]
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 5000, 'efectivo', 'Cross tenant tienda B')$$,
    'INVOICE_NOT_FOUND'
);

-- [PERM_ANON_DENIED]
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 5000, 'efectivo', 'Intento anon')$$
);

-- ===========================================================================
-- 2. ERRORS (8 reglas) + [INV_ATOMIC_ROLLBACK_ON_ERROR]
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

DO $$
DECLARE
    v_cash_cnt_before bigint;
    v_pay_cnt_before bigint;
    v_paid_before numeric;
BEGIN
    SELECT COUNT(*) INTO v_cash_cnt_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_pay_cnt_before FROM public.supplier_payments WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
    SELECT amount_paid INTO v_paid_before FROM public.supplier_invoices WHERE id = '11111111-1111-4111-8111-1111111111a0'::uuid;

    -- [ERR_INVALID_AMOUNT]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_AMOUNT',
        $sql$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 0, 'efectivo', 'Monto cero')$sql$,
        'INVALID_AMOUNT'
    );

    -- [ERR_INVALID_PAYMENT_METHOD]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_PAYMENT_METHOD',
        $sql$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 5000, 'daviplata', 'Metodo obsoleto')$sql$,
        'INVALID_PAYMENT_METHOD'
    );

    -- [ERR_INVOICE_NOT_FOUND]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVOICE_NOT_FOUND',
        $sql$SELECT public.rpc_pay_supplier_invoice('99999999-9999-4999-8999-999999999999'::uuid, 5000, 'efectivo', 'Factura inexistente')$sql$,
        'INVOICE_NOT_FOUND'
    );

    -- [ERR_AMOUNT_EXCEEDS_PENDING] (pendiente 70000, solicita 70001)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_AMOUNT_EXCEEDS_PENDING',
        $sql$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 70001, 'efectivo', 'Excede pendiente')$sql$,
        'AMOUNT_EXCEEDS_PENDING'
    );

    -- [ERR_DESCRIPTION_REQUIRED] (pago interno con NULL)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_DESCRIPTION_REQUIRED',
        $sql$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 5000, 'efectivo', NULL)$sql$,
        'DESCRIPTION_REQUIRED'
    );

    -- [ERR_INSUFFICIENT_CHANNEL_BALANCE] (nequi tiene 50000, solicita 60000)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INSUFFICIENT_CHANNEL_BALANCE',
        $sql$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 60000, 'nequi', 'Sobregiro nequi')$sql$,
        'INSUFFICIENT_CHANNEL_BALANCE'
    );

    -- Verificar rollback atómico
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid) - v_cash_cnt_before)::numeric, 'cash_movements sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.supplier_payments WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid) - v_pay_cnt_before)::numeric, 'supplier_payments sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT amount_paid FROM public.supplier_invoices WHERE id = '11111111-1111-4111-8111-1111111111a0'::uuid) - v_paid_before)::numeric, 'amount_paid sin cambios');
END $$;

-- ===========================================================================
-- 3. INVARIANTES CONTABLES ([INV_INTERNO_CASH_AND_PAYMENT], [INV_UNTOUCHED_TABLES])
-- ===========================================================================
DO $$
DECLARE
    v_res jsonb;
    v_paid_before numeric;
    v_paid_after numeric;
    v_ef_before numeric;
    v_ef_after numeric;
    v_nequi_before numeric;
    v_nequi_after numeric;
    v_bre_before numeric;
    v_bre_after numeric;
    v_opening_before numeric;
    v_opening_after numeric;
    v_stock_before numeric;
    v_stock_after numeric;
    v_batches_before bigint;
    v_batches_after bigint;
BEGIN
    SELECT amount_paid INTO v_paid_before FROM public.supplier_invoices WHERE id = '11111111-1111-4111-8111-1111111111a0'::uuid;
    SELECT opening_balance INTO v_opening_before FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_batches_before FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;

    SELECT
        v_opening_before + COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='efectivo'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='efectivo'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='nequi'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='nequi'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='llave_bre'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='llave_bre'), 0)
    INTO v_ef_before, v_nequi_before, v_bre_before;

    -- Pago interno nequi $20.000
    v_res := public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a0'::uuid, 20000, 'nequi', 'Pago parcial Nequi proveedor');

    IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE OR (v_res->'data'->>'origin_type') <> 'INTERNO' OR (v_res->'data'->>'cash_movement_id') IS NULL THEN
        RAISE EXCEPTION 'INV_INTERNO_CASH_AND_PAYMENT: respuesta inesperada %', v_res;
    END IF;

    SELECT amount_paid INTO v_paid_after FROM public.supplier_invoices WHERE id = '11111111-1111-4111-8111-1111111111a0'::uuid;
    SELECT opening_balance INTO v_opening_after FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_batches_after FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;

    SELECT
        v_opening_after + COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='efectivo'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='efectivo'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='nequi'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='nequi'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='llave_bre'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='llave_bre'), 0)
    INTO v_ef_after, v_nequi_after, v_bre_after;

    PERFORM pg_temp.assert_invariant_zero('INV_INTERNO_CASH_AND_PAYMENT', ((v_paid_before + 20000) - v_paid_after)::numeric, 'amount_paid +20000');
    PERFORM pg_temp.assert_invariant_zero('INV_INTERNO_CASH_AND_PAYMENT', ((v_nequi_before - 20000) - v_nequi_after)::numeric, 'nequi -20000');
    PERFORM pg_temp.assert_invariant_zero('INV_INTERNO_CASH_AND_PAYMENT', (v_ef_after - v_ef_before)::numeric, 'efectivo intacto');
    PERFORM pg_temp.assert_invariant_zero('INV_INTERNO_CASH_AND_PAYMENT', (v_bre_after - v_bre_before)::numeric, 'llave_bre intacto');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_opening_after - v_opening_before)::numeric, 'opening_balance');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_stock_after - v_stock_before)::numeric, 'products.current_stock');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_batches_after - v_batches_before)::numeric, 'inventory_batches');
END $$;

-- ===========================================================================
-- 4. SESIÓN EXPIRADA / CERRADA + [INV_EXTERNO_ZERO_CASH]
-- ===========================================================================
RESET ROLE;
UPDATE public.cash_sessions
SET opened_at = NOW() - INTERVAL '25 hours'
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

-- [ERR_SHIFT_EXPIRED_24H]
SELECT pg_temp.assert_rpc_error(
    'ERR_SHIFT_EXPIRED_24H',
    $$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a1'::uuid, 5000, 'efectivo', 'Turno vencido')$$,
    'SHIFT_EXPIRED_24H'
);

RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = NOW()
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

-- [ERR_NO_OPEN_CASH_SESSION]
SELECT pg_temp.assert_rpc_error(
    'ERR_NO_OPEN_CASH_SESSION',
    $$SELECT public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a1'::uuid, 5000, 'efectivo', 'Caja cerrada')$$,
    'NO_OPEN_CASH_SESSION'
);

-- [INV_EXTERNO_ZERO_CASH] (funciona con caja cerrada y p_description=NULL)
DO $$
DECLARE
    v_res jsonb;
    v_cash_before bigint;
    v_cash_after bigint;
    v_paid_before numeric;
    v_paid_after numeric;
BEGIN
    SELECT COUNT(*) INTO v_cash_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT amount_paid INTO v_paid_before FROM public.supplier_invoices WHERE id = '11111111-1111-4111-8111-1111111111a1'::uuid;

    v_res := public.rpc_pay_supplier_invoice('11111111-1111-4111-8111-1111111111a1'::uuid, 80000, 'externo', NULL);

    IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE
       OR (v_res->'data'->>'origin_type') <> 'EXTERNO'
       OR (v_res->'data'->>'cash_movement_id') IS NOT NULL
       OR (v_res->'data'->>'remaining_balance')::numeric <> 0 THEN
        RAISE EXCEPTION 'INV_EXTERNO_ZERO_CASH: respuesta inesperada %', v_res;
    END IF;

    SELECT COUNT(*) INTO v_cash_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT amount_paid INTO v_paid_after FROM public.supplier_invoices WHERE id = '11111111-1111-4111-8111-1111111111a1'::uuid;

    PERFORM pg_temp.assert_invariant_zero('INV_EXTERNO_ZERO_CASH', (v_cash_after - v_cash_before)::numeric, '0 movimientos de caja');
    PERFORM pg_temp.assert_invariant_zero('INV_EXTERNO_ZERO_CASH', ((v_paid_before + 80000) - v_paid_after)::numeric, 'amount_paid +80000');
END $$;

ROLLBACK;
