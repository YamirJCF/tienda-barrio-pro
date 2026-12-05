-- =============================================================================
-- Test Caja Negra de Contrato: rpc_procesar_reembolso_item (Fase 2 — Capa 2)
-- Generado exclusivamente desde contracts/rpc/rpc_procesar_reembolso_item.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Setup local de fixture específico para reembolsos (se revierte en ROLLBACK)
-- ---------------------------------------------------------------------------
RESET ROLE;

-- Empleado existente con pase diario aprobado hoy (employee_a_cash), habilitado temporalmente con canManageRefunds = true en este test
UPDATE public.employees
SET permissions = '{"canManageInventory": false, "canFiar": false, "canOpenCloseCash": true, "canManageRefunds": true}'::jsonb
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

-- Ventas e ítems de prueba en Tienda A
INSERT INTO public.sales (
    id, store_id, ticket_number, employee_id, total, payment_method, is_voided, sync_status
) VALUES
    ('11111111-1111-4111-8111-111111111160'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9001, '11111111-1111-4111-8111-111111111112'::uuid, 20000, 'efectivo', false, 'synced'),
    ('11111111-1111-4111-8111-111111111161'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9002, '11111111-1111-4111-8111-111111111112'::uuid, 10000, 'efectivo', true, 'synced'),
    ('11111111-1111-4111-8111-111111111162'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9003, '11111111-1111-4111-8111-111111111112'::uuid, 0, 'consumo_personal', false, 'synced'),
    ('11111111-1111-4111-8111-111111111163'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 9004, '11111111-1111-4111-8111-111111111112'::uuid, 15000, 'nequi', false, 'synced')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.sale_items (
    id, sale_id, product_id, quantity, unit_price, subtotal, unit_cost, refunded_quantity
) VALUES
    ('11111111-1111-4111-8111-111111111170'::uuid, '11111111-1111-4111-8111-111111111160'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 4, 5000, 20000, 3000, 0),
    ('11111111-1111-4111-8111-111111111171'::uuid, '11111111-1111-4111-8111-111111111161'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 2, 5000, 10000, 3000, 0),
    ('11111111-1111-4111-8111-111111111172'::uuid, '11111111-1111-4111-8111-111111111162'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 1, 0, 0, 3000, 0),
    ('11111111-1111-4111-8111-111111111173'::uuid, '11111111-1111-4111-8111-111111111163'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 3, 5000, 15000, 3000, 0)
ON CONFLICT (id) DO NOTHING;

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================

-- [PERM_OWNER_ALLOWED]
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 1, 'efectivo', 'efectivo', 'Permiso owner reembolso', false)$$
);

-- [PERM_EMPLOYEE_REFUND_ALLOWED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_REFUND_ALLOWED',
    $$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111173'::uuid, 1, 'nequi', 'nequi', 'Permiso empleado reembolso', false)$$
);

-- [PERM_EMPLOYEE_BASIC_DENIED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 1, 'efectivo', 'efectivo', 'Cliente devuelve producto sano', false)$$
);

-- [PERM_CROSS_TENANT_DENIED]
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 1, 'efectivo', 'efectivo', 'Intento cross tenant tienda B', false)$$
);

-- [PERM_ANON_DENIED]
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 1, 'efectivo', 'efectivo', 'Intento usuario anonimo', false)$$
);

-- ===========================================================================
-- 2. ERRORS (12 reglas) + [INV_ATOMIC_ROLLBACK_ON_ERROR]
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

DO $$
DECLARE
    v_cash_cnt_before bigint;
    v_inv_cnt_before bigint;
    v_batch_cnt_before bigint;
    v_notif_cnt_before bigint;
    v_stock_before numeric;
    v_ref_qty_before numeric;
BEGIN
    SELECT COUNT(*) INTO v_cash_cnt_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_inv_cnt_before FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_batch_cnt_before FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_notif_cnt_before FROM public.notifications WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
    SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COALESCE(refunded_quantity, 0) INTO v_ref_qty_before FROM public.sale_items WHERE id = '11111111-1111-4111-8111-111111111170'::uuid;

    -- [ERR_INVALID_ITEM]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_ITEM',
        $sql$SELECT public.rpc_procesar_reembolso_item(NULL, 1, 'efectivo', 'efectivo', 'Motivo valido cinco', false)$sql$,
        'INVALID_ITEM'
    );

    -- [ERR_INVALID_QUANTITY]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_QUANTITY',
        $sql$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 0, 'efectivo', 'efectivo', 'Motivo valido cinco', false)$sql$,
        'INVALID_QUANTITY'
    );

    -- [ERR_INVALID_REFUND_CHANNEL]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_REFUND_CHANNEL',
        $sql$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 1, 'tarjeta', 'efectivo', 'Motivo valido cinco', false)$sql$,
        'INVALID_REFUND_CHANNEL'
    );

    -- [ERR_INVALID_ORIGINAL_CHANNEL]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_ORIGINAL_CHANNEL',
        $sql$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 1, 'efectivo', 'cripto', 'Motivo valido cinco', false)$sql$,
        'INVALID_ORIGINAL_CHANNEL'
    );

    -- [ERR_EMPTY_REASON]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_EMPTY_REASON',
        $sql$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 1, 'efectivo', 'efectivo', '  abcd  ', false)$sql$,
        'EMPTY_REASON'
    );

    -- [ERR_SALE_ITEM_NOT_FOUND]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_SALE_ITEM_NOT_FOUND',
        $sql$SELECT public.rpc_procesar_reembolso_item('99999999-9999-4999-8999-999999999999'::uuid, 1, 'efectivo', 'efectivo', 'Item inexistente', false)$sql$,
        'SALE_ITEM_NOT_FOUND'
    );

    -- [ERR_SALE_ALREADY_VOIDED]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_SALE_ALREADY_VOIDED',
        $sql$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111171'::uuid, 1, 'efectivo', 'efectivo', 'Venta anulada previa', false)$sql$,
        'SALE_ALREADY_VOIDED'
    );

    -- [ERR_CONSUMO_PERSONAL_NO_REFUND]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_CONSUMO_PERSONAL_NO_REFUND',
        $sql$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111172'::uuid, 1, 'efectivo', 'efectivo', 'Retiro personal no reembolsa', false)$sql$,
        'CONSUMO_PERSONAL_NO_REFUND'
    );

    -- [ERR_QUANTITY_EXCEEDED]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_QUANTITY_EXCEEDED',
        $sql$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111170'::uuid, 5, 'efectivo', 'efectivo', 'Excede remanente vendido', false)$sql$,
        'QUANTITY_EXCEEDED'
    );

    -- Verificamos rollback tras los 9 errores anteriores:
    PERFORM pg_temp.assert_invariant_zero(
        'INV_ATOMIC_ROLLBACK_ON_ERROR',
        ((SELECT COUNT(*) FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid) - v_cash_cnt_before)::numeric,
        'cash_movements sin cambios'
    );
    PERFORM pg_temp.assert_invariant_zero(
        'INV_ATOMIC_ROLLBACK_ON_ERROR',
        ((SELECT COUNT(*) FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid) - v_inv_cnt_before)::numeric,
        'inventory_movements sin cambios'
    );
    PERFORM pg_temp.assert_invariant_zero(
        'INV_ATOMIC_ROLLBACK_ON_ERROR',
        ((SELECT COUNT(*) FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid) - v_batch_cnt_before)::numeric,
        'inventory_batches sin cambios'
    );
    PERFORM pg_temp.assert_invariant_zero(
        'INV_ATOMIC_ROLLBACK_ON_ERROR',
        ((SELECT COUNT(*) FROM public.notifications WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid) - v_notif_cnt_before)::numeric,
        'notifications sin cambios'
    );
    PERFORM pg_temp.assert_invariant_zero(
        'INV_ATOMIC_ROLLBACK_ON_ERROR',
        ((SELECT current_stock FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid) - v_stock_before)::numeric,
        'stock sin cambios'
    );
    PERFORM pg_temp.assert_invariant_zero(
        'INV_ATOMIC_ROLLBACK_ON_ERROR',
        ((SELECT COALESCE(refunded_quantity, 0) FROM public.sale_items WHERE id = '11111111-1111-4111-8111-111111111170'::uuid) - v_ref_qty_before)::numeric,
        'refunded_quantity sin cambios'
    );
END $$;

-- ===========================================================================
-- 3. CAMINOS FELICES E INVARIANTES ([PERM_OWNER_ALLOWED], [PERM_EMPLOYEE_REFUND_ALLOWED])
-- ===========================================================================

-- Caso A: [PERM_OWNER_ALLOWED] + [INV_RESELLABLE_REENTRY_FIFO] + [INV_REFUND_CASH_AND_CHANNEL_DELTA] + [INV_SALE_ITEM_REFUNDED_QTY] + [INV_UNTOUCHED_TABLES]
DO $$
DECLARE
    v_res jsonb;
    v_stock_before numeric;
    v_stock_after numeric;
    v_batches_before bigint;
    v_batches_after bigint;
    v_notif_before bigint;
    v_notif_after bigint;
    v_opening_before numeric;
    v_opening_after numeric;
    v_client_bal_before numeric;
    v_client_bal_after numeric;
    v_ledger_before bigint;
    v_ledger_after bigint;
    v_sale_total_before numeric;
    v_sale_total_after numeric;
    v_ef_before numeric;
    v_ef_after numeric;
    v_nequi_before numeric;
    v_nequi_after numeric;
    v_bre_before numeric;
    v_bre_after numeric;
BEGIN
    SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_batches_before FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_notif_before FROM public.notifications WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
    SELECT opening_balance INTO v_opening_before FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT balance INTO v_client_bal_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT COUNT(*) INTO v_ledger_before FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT total INTO v_sale_total_before FROM public.sales WHERE id = '11111111-1111-4111-8111-111111111160'::uuid;

    SELECT
        v_opening_before + COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='efectivo'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='efectivo'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='nequi'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='nequi'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='llave_bre'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='llave_bre'), 0)
    INTO v_ef_before, v_nequi_before, v_bre_before;

    -- Devolución vendible de 2 unidades ($10.000) por efectivo
    v_res := public.rpc_procesar_reembolso_item(
        '11111111-1111-4111-8111-111111111170'::uuid,
        2,
        'efectivo',
        'efectivo',
        'Producto devuelto en buen estado',
        false
    );

    IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'PERM_OWNER_ALLOWED: esperaba success=true, obtuvo %', v_res;
    END IF;
    IF (v_res->'data'->>'amount_refunded')::numeric <> 10000 THEN
        RAISE EXCEPTION 'INV_REFUND_CASH_AND_CHANNEL_DELTA: esperaba 10000, obtuvo %', v_res;
    END IF;

    SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_batches_after FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_notif_after FROM public.notifications WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
    SELECT opening_balance INTO v_opening_after FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT balance INTO v_client_bal_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT COUNT(*) INTO v_ledger_after FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT total INTO v_sale_total_after FROM public.sales WHERE id = '11111111-1111-4111-8111-111111111160'::uuid;

    SELECT
        v_opening_after + COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='efectivo'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='efectivo'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='nequi'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='nequi'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='llave_bre'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='llave_bre'), 0)
    INTO v_ef_after, v_nequi_after, v_bre_after;

    PERFORM pg_temp.assert_invariant_zero('INV_REFUND_CASH_AND_CHANNEL_DELTA', ((v_ef_before - 10000) - v_ef_after)::numeric, 'efectivo');
    PERFORM pg_temp.assert_invariant_zero('INV_REFUND_CASH_AND_CHANNEL_DELTA', (v_nequi_after - v_nequi_before)::numeric, 'nequi intacto');
    PERFORM pg_temp.assert_invariant_zero('INV_REFUND_CASH_AND_CHANNEL_DELTA', (v_bre_after - v_bre_before)::numeric, 'llave_bre intacto');
    PERFORM pg_temp.assert_invariant_zero('INV_SALE_ITEM_REFUNDED_QTY', ((SELECT refunded_quantity FROM public.sale_items WHERE id='11111111-1111-4111-8111-111111111170'::uuid) - 3)::numeric, 'refunded_quantity = 3');
    PERFORM pg_temp.assert_invariant_zero('INV_RESELLABLE_REENTRY_FIFO', ((v_stock_after - v_stock_before) - 2)::numeric, 'stock +2');
    PERFORM pg_temp.assert_invariant_zero('INV_RESELLABLE_REENTRY_FIFO', ((v_batches_after - v_batches_before) - 1)::numeric, '+1 batch');
    PERFORM pg_temp.assert_invariant_zero('INV_RESELLABLE_REENTRY_FIFO', (v_notif_after - v_notif_before)::numeric, '0 notifs');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_opening_after - v_opening_before)::numeric, 'opening_balance');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_client_bal_after - v_client_bal_before)::numeric, 'clients.balance');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_ledger_after - v_ledger_before)::numeric, 'client_ledger');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_sale_total_after - v_sale_total_before)::numeric, 'sales.total');
END $$;

-- Caso B: [PERM_EMPLOYEE_REFUND_ALLOWED] + [INV_MERMA_NO_RESTOCK_AND_ALERT] por canal digital nequi
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

DO $$
DECLARE
    v_res jsonb;
    v_stock_before numeric;
    v_stock_after numeric;
    v_batches_before bigint;
    v_batches_after bigint;
BEGIN
    SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_batches_before FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;

    -- Reembolso merma de 1 unidad ($5.000) por nequi ejecutado por empleado con canManageRefunds
    v_res := public.rpc_procesar_reembolso_item(
        '11111111-1111-4111-8111-111111111173'::uuid,
        1,
        'nequi',
        'nequi',
        'Envase roto por defecto fabrica',
        true
    );

    IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'PERM_EMPLOYEE_REFUND_ALLOWED: esperaba success=true, obtuvo %', v_res;
    END IF;
    IF COALESCE((v_res->'data'->>'is_merma')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'INV_MERMA_NO_RESTOCK_AND_ALERT: esperaba is_merma=true, obtuvo %', v_res;
    END IF;

    SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_batches_after FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;

    PERFORM pg_temp.assert_invariant_zero('INV_MERMA_NO_RESTOCK_AND_ALERT', (v_stock_after - v_stock_before)::numeric, 'stock sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_MERMA_NO_RESTOCK_AND_ALERT', (v_batches_after - v_batches_before)::numeric, '0 lotes nuevos');
END $$;

-- Verificar la notificación admin (audience='admin') bajo JWT de owner_a (RLS)
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_invariant_zero(
    'INV_MERMA_NO_RESTOCK_AND_ALERT',
    ((SELECT COUNT(*) FROM public.notifications WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND metadata->>'event_type' = 'REFUND_MERMA' AND metadata->>'sale_item_id' = '11111111-1111-4111-8111-111111111173') - 1)::numeric,
    '+1 notificacion REFUND_MERMA'
);

-- ===========================================================================
-- 4. ERRORES DE LIQUIDEZ Y SESIÓN
-- ===========================================================================
RESET ROLE;
INSERT INTO public.cash_movements (session_id, movement_type, amount, description, payment_method, category, actor_name, actor_role)
VALUES ('11111111-1111-4111-8111-111111111120'::uuid, 'gasto', 28000, 'Gasto previo para topar llave_bre', 'llave_bre', 'Servicios', 'Owner A', 'owner');

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

-- [ERR_INSUFFICIENT_FUNDS_IN_CHANNEL]
SELECT pg_temp.assert_rpc_error(
    'ERR_INSUFFICIENT_FUNDS_IN_CHANNEL',
    $$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111173'::uuid, 1, 'llave_bre', 'nequi', 'Fondos insuficientes llave bre', false)$$,
    'INSUFFICIENT_FUNDS_IN_CHANNEL'
);

-- [ERR_SHIFT_EXPIRED_24H]
RESET ROLE;
UPDATE public.cash_sessions
SET opened_at = NOW() - INTERVAL '25 hours'
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_rpc_error(
    'ERR_SHIFT_EXPIRED_24H',
    $$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111173'::uuid, 1, 'efectivo', 'nequi', 'Turno expirado 24 horas', false)$$,
    'SHIFT_EXPIRED_24H'
);

-- [ERR_NO_OPEN_CASH_SESSION]
RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = NOW()
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_rpc_error(
    'ERR_NO_OPEN_CASH_SESSION',
    $$SELECT public.rpc_procesar_reembolso_item('11111111-1111-4111-8111-111111111173'::uuid, 1, 'efectivo', 'nequi', 'Sin sesion de caja abierta', false)$$,
    'NO_OPEN_CASH_SESSION'
);

ROLLBACK;
