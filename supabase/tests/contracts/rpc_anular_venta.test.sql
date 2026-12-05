-- =============================================================================
-- Test Caja Negra de Contrato: rpc_anular_venta (Fase 2 — Capa 2)
-- Generado exclusivamente desde contracts/rpc/rpc_anular_venta.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Setup local de fixture específico para anulación de ventas
-- ---------------------------------------------------------------------------
RESET ROLE;

-- Cliente activo con saldo $25.000 y cliente archivado contablemente
UPDATE public.clients
SET balance = 25000
WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

INSERT INTO public.clients (
    id, store_id, name, id_number, phone, credit_limit, balance, is_deleted, deleted_at
) VALUES (
    '11111111-1111-4111-8111-111111111151'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Cliente Archivado Test',
    '9999999951',
    NULL,
    0,
    0,
    true,
    now()
) ON CONFLICT (id) DO UPDATE SET is_deleted = true, balance = 0;

-- Ventas de prueba en Tienda A
INSERT INTO public.sales (
    id, store_id, ticket_number, employee_id, client_id, total, payment_method, is_voided, sync_status
) VALUES
    ('11111111-1111-4111-8111-111111111180'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9101, '11111111-1111-4111-8111-111111111112'::uuid, NULL, 15000, 'efectivo', false, 'synced'),
    ('11111111-1111-4111-8111-111111111181'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9102, '11111111-1111-4111-8111-111111111112'::uuid, NULL, 60000, 'nequi', false, 'synced'),
    ('11111111-1111-4111-8111-111111111182'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9103, '11111111-1111-4111-8111-111111111112'::uuid, NULL, 5000, 'efectivo', true, 'synced'),
    ('11111111-1111-4111-8111-111111111183'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9104, '11111111-1111-4111-8111-111111111112'::uuid, NULL, 10000, 'efectivo', false, 'synced'),
    ('11111111-1111-4111-8111-111111111184'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9105, '11111111-1111-4111-8111-111111111112'::uuid, '11111111-1111-4111-8111-111111111150'::uuid, 25000, 'fiado', false, 'synced'),
    ('11111111-1111-4111-8111-111111111185'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9106, '11111111-1111-4111-8111-111111111112'::uuid, '11111111-1111-4111-8111-111111111150'::uuid, 30000, 'fiado', false, 'synced'),
    ('11111111-1111-4111-8111-111111111186'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9107, '11111111-1111-4111-8111-111111111112'::uuid, '11111111-1111-4111-8111-111111111151'::uuid, 5000, 'fiado', false, 'synced'),
    ('11111111-1111-4111-8111-111111111187'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9108, '11111111-1111-4111-8111-111111111112'::uuid, NULL, 0, 'consumo_personal', false, 'synced'),
    ('11111111-1111-4111-8111-111111111188'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9109, '11111111-1111-4111-8111-111111111112'::uuid, NULL, 5000, 'efectivo', false, 'synced')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.sale_items (
    id, sale_id, product_id, quantity, unit_price, subtotal, unit_cost, refunded_quantity
) VALUES
    ('11111111-1111-4111-8111-111111111190'::uuid, '11111111-1111-4111-8111-111111111180'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 3, 5000, 15000, 3000, 0),
    ('11111111-1111-4111-8111-111111111191'::uuid, '11111111-1111-4111-8111-111111111181'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 12, 5000, 60000, 3000, 0),
    ('11111111-1111-4111-8111-111111111193'::uuid, '11111111-1111-4111-8111-111111111183'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 2, 5000, 10000, 3000, 1),
    ('11111111-1111-4111-8111-111111111194'::uuid, '11111111-1111-4111-8111-111111111184'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 5, 5000, 25000, 3000, 0),
    ('11111111-1111-4111-8111-111111111197'::uuid, '11111111-1111-4111-8111-111111111187'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 1, 0, 0, 3000, 0),
    ('11111111-1111-4111-8111-111111111198'::uuid, '11111111-1111-4111-8111-111111111188'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 1, 5000, 5000, 3000, 0)
ON CONFLICT (id) DO NOTHING;

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================

-- [PERM_OWNER_ALLOWED]
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111188'::uuid, 'Anulacion autorizada por el dueno')$$
);

-- [PERM_EMPLOYEE_BASIC_DENIED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111180'::uuid, 'Intento empleado basico anular')$$
);

-- [PERM_EMPLOYEE_CASH_DENIED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_CASH_DENIED',
    $$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111180'::uuid, 'Intento empleado caja anular')$$
);

-- [PERM_CROSS_TENANT_DENIED]
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111180'::uuid, 'Intento cross tenant tienda B')$$,
    'SALE_NOT_FOUND'
);

-- [PERM_ANON_DENIED]
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111180'::uuid, 'Intento usuario anonimo anular')$$
);

-- ===========================================================================
-- 2. ERRORS (8 reglas) + [INV_ATOMIC_ROLLBACK_ON_ERROR]
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

DO $$
DECLARE
    v_cash_cnt_before bigint;
    v_ledger_cnt_before bigint;
    v_inv_cnt_before bigint;
    v_audit_cnt_before bigint;
    v_stock_before numeric;
    v_client_bal_before numeric;
BEGIN
    SELECT COUNT(*) INTO v_cash_cnt_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_ledger_cnt_before FROM public.client_ledger WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
    SELECT COUNT(*) INTO v_inv_cnt_before FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_audit_cnt_before FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
    SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT balance INTO v_client_bal_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

    -- [ERR_SALE_NOT_FOUND]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_SALE_NOT_FOUND',
        $sql$SELECT public.rpc_anular_venta('99999999-9999-4999-8999-999999999999'::uuid, 'Motivo valido de diez caracteres')$sql$,
        'SALE_NOT_FOUND'
    );

    -- [ERR_REASON_TOO_SHORT]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_REASON_TOO_SHORT',
        $sql$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111180'::uuid, '  corto  ')$sql$,
        'REASON_TOO_SHORT'
    );

    -- [ERR_SALE_ALREADY_VOIDED]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_SALE_ALREADY_VOIDED',
        $sql$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111182'::uuid, 'Motivo valido de diez caracteres')$sql$,
        'SALE_ALREADY_VOIDED'
    );

    -- [ERR_SALE_HAS_PARTIAL_REFUNDS]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_SALE_HAS_PARTIAL_REFUNDS',
        $sql$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111183'::uuid, 'Motivo valido de diez caracteres')$sql$,
        'SALE_HAS_PARTIAL_REFUNDS'
    );

    -- [ERR_INSUFFICIENT_CHANNEL_FUNDS] (nequi tiene 50000, venta es 60000)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INSUFFICIENT_CHANNEL_FUNDS',
        $sql$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111181'::uuid, 'Motivo valido de diez caracteres')$sql$,
        'INSUFFICIENT_CHANNEL_FUNDS'
    );

    -- [ERR_CLIENT_NOT_FOUND] (cliente archivado is_deleted=true)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_CLIENT_NOT_FOUND',
        $sql$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111186'::uuid, 'Motivo valido de diez caracteres')$sql$,
        'CLIENT_NOT_FOUND'
    );

    -- [ERR_CREDIT_REVERSAL_BLOCKED] (balance=25000 < total=30000)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_CREDIT_REVERSAL_BLOCKED',
        $sql$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111185'::uuid, 'Motivo valido de diez caracteres')$sql$,
        'CREDIT_REVERSAL_BLOCKED'
    );

    -- Verificar rollback atómico tras los 7 errores anteriores
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid) - v_cash_cnt_before)::numeric, 'cash_movements sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.client_ledger WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid) - v_ledger_cnt_before)::numeric, 'client_ledger sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid) - v_inv_cnt_before)::numeric, 'inventory_movements sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid) - v_audit_cnt_before)::numeric, 'audit_logs sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT current_stock FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid) - v_stock_before)::numeric, 'stock sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT balance FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid) - v_client_bal_before)::numeric, 'clients.balance sin cambios');
END $$;

-- ===========================================================================
-- 3. CAMINOS FELICES E INVARIANTES
-- ===========================================================================

-- Caso A: [INV_CONTADO_CASH_AND_CHANNEL_DELTA] + [INV_INVENTORY_CORRECTION_AND_STOCK_RESTORE] + [INV_SALE_VOIDED_AND_AUDIT_LOG] + [INV_UNTOUCHED_TABLES]
DO $$
DECLARE
    v_res jsonb;
    v_ef_before numeric;
    v_ef_after numeric;
    v_nequi_before numeric;
    v_nequi_after numeric;
    v_bre_before numeric;
    v_bre_after numeric;
    v_stock_before numeric;
    v_stock_after numeric;
    v_opening_before numeric;
    v_opening_after numeric;
    v_sale_total_before numeric;
    v_sale_total_after numeric;
    v_item_qty_before numeric;
    v_item_qty_after numeric;
    v_audit_before bigint;
    v_audit_after bigint;
BEGIN
    SELECT opening_balance INTO v_opening_before FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT total INTO v_sale_total_before FROM public.sales WHERE id = '11111111-1111-4111-8111-111111111180'::uuid;
    SELECT quantity INTO v_item_qty_before FROM public.sale_items WHERE id = '11111111-1111-4111-8111-111111111190'::uuid;
    SELECT COUNT(*) INTO v_audit_before FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND event_type = 'SALE_VOIDED';

    SELECT
        v_opening_before + COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='efectivo'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='efectivo'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='nequi'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='nequi'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='llave_bre'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='llave_bre'), 0)
    INTO v_ef_before, v_nequi_before, v_bre_before;

    v_res := public.rpc_anular_venta('11111111-1111-4111-8111-111111111180'::uuid, 'Error de digitacion en venta contado');

    IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE OR COALESCE((v_res->'data'->>'is_voided')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'INV_SALE_VOIDED_AND_AUDIT_LOG: respuesta invalida %', v_res;
    END IF;

    SELECT opening_balance INTO v_opening_after FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT total INTO v_sale_total_after FROM public.sales WHERE id = '11111111-1111-4111-8111-111111111180'::uuid;
    SELECT quantity INTO v_item_qty_after FROM public.sale_items WHERE id = '11111111-1111-4111-8111-111111111190'::uuid;
    SELECT COUNT(*) INTO v_audit_after FROM public.audit_logs WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND event_type = 'SALE_VOIDED';

    SELECT
        v_opening_after + COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='efectivo'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='efectivo'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='nequi'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='nequi'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='llave_bre'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='llave_bre'), 0)
    INTO v_ef_after, v_nequi_after, v_bre_after;

    PERFORM pg_temp.assert_invariant_zero('INV_CONTADO_CASH_AND_CHANNEL_DELTA', ((v_ef_before - 15000) - v_ef_after)::numeric, 'efectivo -15000');
    PERFORM pg_temp.assert_invariant_zero('INV_CONTADO_CASH_AND_CHANNEL_DELTA', (v_nequi_after - v_nequi_before)::numeric, 'nequi intacto');
    PERFORM pg_temp.assert_invariant_zero('INV_CONTADO_CASH_AND_CHANNEL_DELTA', (v_bre_after - v_bre_before)::numeric, 'llave_bre intacto');
    PERFORM pg_temp.assert_invariant_zero('INV_INVENTORY_CORRECTION_AND_STOCK_RESTORE', ((v_stock_after - v_stock_before) - 3)::numeric, 'stock +3');
    PERFORM pg_temp.assert_invariant_zero('INV_SALE_VOIDED_AND_AUDIT_LOG', ((v_audit_after - v_audit_before) - 1)::numeric, '+1 audit_log SALE_VOIDED');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_opening_after - v_opening_before)::numeric, 'opening_balance');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_sale_total_after - v_sale_total_before)::numeric, 'sales.total');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_item_qty_after - v_item_qty_before)::numeric, 'sale_items.quantity');
END $$;

-- Caso B: [INV_FIADO_DEBT_REVERSAL] (anular venta fiada de 25000, 0 caja, -25000 en clients.balance, +1 client_ledger)
DO $$
DECLARE
    v_res jsonb;
    v_cash_before bigint;
    v_cash_after bigint;
    v_bal_before numeric;
    v_bal_after numeric;
    v_ledger_before bigint;
    v_ledger_after bigint;
BEGIN
    SELECT COUNT(*) INTO v_cash_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT balance INTO v_bal_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT COUNT(*) INTO v_ledger_before FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid AND transaction_type = 'anulacion_fiado';

    v_res := public.rpc_anular_venta('11111111-1111-4111-8111-111111111184'::uuid, 'Anulacion de venta fiada por error');

    SELECT COUNT(*) INTO v_cash_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT balance INTO v_bal_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT COUNT(*) INTO v_ledger_after FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid AND transaction_type = 'anulacion_fiado';

    PERFORM pg_temp.assert_invariant_zero('INV_FIADO_DEBT_REVERSAL', (v_cash_after - v_cash_before)::numeric, '0 movimientos de caja');
    PERFORM pg_temp.assert_invariant_zero('INV_FIADO_DEBT_REVERSAL', ((v_bal_before - 25000) - v_bal_after)::numeric, 'clients.balance -25000');
    PERFORM pg_temp.assert_invariant_zero('INV_FIADO_DEBT_REVERSAL', ((v_ledger_after - v_ledger_before) - 1)::numeric, '+1 client_ledger anulacion_fiado');
END $$;

-- ===========================================================================
-- 4. CAJA CERRADA: [ERR_NO_OPEN_CASH_SESSION] (contado) + [INV_CONSUMO_PERSONAL_NO_CASH_OR_CLIENT]
-- ===========================================================================
RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = NOW()
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

-- [ERR_NO_OPEN_CASH_SESSION]
SELECT pg_temp.assert_rpc_error(
    'ERR_NO_OPEN_CASH_SESSION',
    $$SELECT public.rpc_anular_venta('11111111-1111-4111-8111-111111111181'::uuid, 'Anular contado con caja cerrada')$$,
    'NO_OPEN_CASH_SESSION'
);

-- [INV_CONSUMO_PERSONAL_NO_CASH_OR_CLIENT] (funciona incluso sin caja abierta)
DO $$
DECLARE
    v_res jsonb;
    v_cash_before bigint;
    v_cash_after bigint;
    v_bal_before numeric;
    v_bal_after numeric;
BEGIN
    SELECT COUNT(*) INTO v_cash_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT balance INTO v_bal_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

    v_res := public.rpc_anular_venta('11111111-1111-4111-8111-111111111187'::uuid, 'Anulacion de retiro personal sin caja');

    SELECT COUNT(*) INTO v_cash_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT balance INTO v_bal_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

    PERFORM pg_temp.assert_invariant_zero('INV_CONSUMO_PERSONAL_NO_CASH_OR_CLIENT', (v_cash_after - v_cash_before)::numeric, '0 caja');
    PERFORM pg_temp.assert_invariant_zero('INV_CONSUMO_PERSONAL_NO_CASH_OR_CLIENT', (v_bal_after - v_bal_before)::numeric, '0 clientes');
END $$;

ROLLBACK;
