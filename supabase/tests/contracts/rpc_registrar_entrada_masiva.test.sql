-- =============================================================================
-- Test Caja Negra de Contrato: rpc_registrar_entrada_masiva (Fase 2 — Capa 2)
-- Generado exclusivamente desde contracts/rpc/rpc_registrar_entrada_masiva.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Setup local de fixture para entrada masiva
-- ---------------------------------------------------------------------------
RESET ROLE;

-- Habilitar canManageInventory temporalmente en employee_a_cash (pase diario aprobado hoy)
UPDATE public.employees
SET permissions = '{"canManageInventory": true, "canFiar": false, "canOpenCloseCash": true, "canManageRefunds": false}'::jsonb
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

-- Producto inactivo para probar ERR_PRODUCT_NOT_FOUND y segundo producto activo para entrada múltiple
INSERT INTO public.products (
    id, store_id, name, plu, price, cost_price, current_stock, supplier_id, is_active
) VALUES
    ('11111111-1111-4111-8111-111111111142'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Producto Masivo B', '9002', 8000, 5000, 10, '11111111-1111-4111-8111-111111111130'::uuid, true),
    ('11111111-1111-4111-8111-111111111143'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Producto Inactivo', '9003', 4000, 2000, 0, '11111111-1111-4111-8111-111111111130'::uuid, false)
ON CONFLICT (id) DO NOTHING;

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================

-- [PERM_OWNER_ALLOWED] (sin cambio de precio: unit_cost=3000, sale_price=5000)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_registrar_entrada_masiva(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":5,"unit_cost":3000,"sale_price":5000,"expiration_date":"2027-06-30"}]'::jsonb,
        'Compra semanal proveedor',
        '11111111-1111-4111-8111-111111111130'::uuid,
        'FAC-MAS-01'
    )$$
);

-- [PERM_EMPLOYEE_INVENTORY_ALLOWED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_INVENTORY_ALLOWED',
    $$SELECT public.rpc_registrar_entrada_masiva(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '[{"product_id":"11111111-1111-4111-8111-111111111142","quantity":2,"unit_cost":5000,"sale_price":8000}]'::jsonb
    )$$
);

-- [PERM_EMPLOYEE_BASIC_DENIED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_registrar_entrada_masiva(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1,"unit_cost":3000,"sale_price":5000}]'::jsonb
    )$$
);

-- [PERM_CROSS_TENANT_DENIED]
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_registrar_entrada_masiva(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1,"unit_cost":3000,"sale_price":5000}]'::jsonb
    )$$
);

-- [PERM_ANON_DENIED]
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_registrar_entrada_masiva(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1,"unit_cost":3000,"sale_price":5000}]'::jsonb
    )$$
);

-- ===========================================================================
-- 2. ERRORS (7 reglas) + [INV_ATOMIC_ROLLBACK_ON_ERROR] (todo-o-nada)
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

DO $$
DECLARE
    v_mov_before bigint;
    v_batch_before bigint;
    v_hist_before bigint;
    v_stock_before numeric;
BEGIN
    SELECT COUNT(*) INTO v_mov_before FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_batch_before FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_hist_before FROM public.product_price_history WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    -- [ERR_EMPTY_ENTRIES]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_EMPTY_ENTRIES',
        $sql$SELECT public.rpc_registrar_entrada_masiva('11111111-1111-4111-8111-111111111111'::uuid, '[]'::jsonb)$sql$,
        'EMPTY_ENTRIES'
    );

    -- [ERR_INVALID_REASON]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_REASON',
        $sql$SELECT public.rpc_registrar_entrada_masiva('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1,"unit_cost":3000,"sale_price":5000}]'::jsonb, 'Ajuste positivo manual')$sql$,
        'INVALID_REASON'
    );

    -- [ERR_SUPPLIER_NOT_FOUND]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_SUPPLIER_NOT_FOUND',
        $sql$SELECT public.rpc_registrar_entrada_masiva('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1,"unit_cost":3000,"sale_price":5000}]'::jsonb, 'Compra', '99999999-9999-4999-8999-999999999999'::uuid)$sql$,
        'SUPPLIER_NOT_FOUND'
    );

    -- [ERR_INVALID_PRODUCT]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_PRODUCT',
        $sql$SELECT public.rpc_registrar_entrada_masiva('11111111-1111-4111-8111-111111111111'::uuid, '[{"quantity":1,"unit_cost":3000,"sale_price":5000}]'::jsonb)$sql$,
        'INVALID_PRODUCT'
    );

    -- [ERR_INVALID_QUANTITY]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_QUANTITY',
        $sql$SELECT public.rpc_registrar_entrada_masiva('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":0,"unit_cost":3000,"sale_price":5000}]'::jsonb)$sql$,
        'INVALID_QUANTITY'
    );

    -- [ERR_INVALID_PRICE]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_PRICE',
        $sql$SELECT public.rpc_registrar_entrada_masiva('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":1,"unit_cost":-100,"sale_price":5000}]'::jsonb)$sql$,
        'INVALID_PRICE'
    );

    -- [ERR_PRODUCT_NOT_FOUND] (ítem 1 válido + ítem 2 inactivo -> todo-o-nada)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_PRODUCT_NOT_FOUND',
        $sql$SELECT public.rpc_registrar_entrada_masiva('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","quantity":3,"unit_cost":3500,"sale_price":5500},{"product_id":"11111111-1111-4111-8111-111111111143","quantity":1,"unit_cost":2000,"sale_price":4000}]'::jsonb)$sql$,
        'PRODUCT_NOT_FOUND'
    );

    -- Verificar rollback atómico todo-o-nada (ítem 1 no quedó persistido)
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.inventory_movements WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid) - v_mov_before)::numeric, 'inventory_movements sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid) - v_batch_before)::numeric, 'inventory_batches sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.product_price_history WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid) - v_hist_before)::numeric, 'product_price_history sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT current_stock FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid) - v_stock_before)::numeric, 'products.current_stock sin cambios');
END $$;

-- ===========================================================================
-- 3. INVARIANTES CON CAJA CERRADA ([INV_ATOMIC_BATCH_AND_STOCK], [INV_PRICE_HISTORY_ON_CHANGE], [INV_FINANCIAL_BLINDNESS])
-- ===========================================================================
RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = NOW()
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

DO $$
DECLARE
    v_res jsonb;
    v_stock_a_before numeric;
    v_stock_a_after numeric;
    v_stock_b_before numeric;
    v_stock_b_after numeric;
    v_batches_a_before bigint;
    v_batches_a_after bigint;
    v_hist_a_before bigint;
    v_hist_a_after bigint;
    v_cash_before bigint;
    v_cash_after bigint;
    v_inv_cxp_before bigint;
    v_inv_cxp_after bigint;
    v_pay_cxp_before bigint;
    v_pay_cxp_after bigint;
BEGIN
    SELECT current_stock INTO v_stock_a_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT current_stock INTO v_stock_b_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111142'::uuid;
    SELECT COUNT(*) INTO v_batches_a_before FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_hist_a_before FROM public.product_price_history WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_cash_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_inv_cxp_before FROM public.supplier_invoices WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
    SELECT COUNT(*) INTO v_pay_cxp_before FROM public.supplier_payments WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;

    -- Entrada masiva de 2 ítems (4 * 3200 + 3 * 5000 = 27800), cambiando precio en producto A
    v_res := public.rpc_registrar_entrada_masiva(
        '11111111-1111-4111-8111-111111111111'::uuid,
        '[
            {"product_id":"11111111-1111-4111-8111-111111111140","quantity":4,"unit_cost":3200,"sale_price":5500,"expiration_date":"2027-12-31"},
            {"product_id":"11111111-1111-4111-8111-111111111142","quantity":3,"purchase_price":5000,"sale_price":8000}
        ]'::jsonb,
        'Compra sin afectar caja',
        '11111111-1111-4111-8111-111111111130'::uuid,
        'FAC-CEGUERA-01'
    );

    IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE
       OR (v_res->'data'->>'items_processed')::integer <> 2
       OR (v_res->'data'->>'total_units')::numeric <> 7
       OR (v_res->'data'->>'total_entry_cost')::numeric <> 27800 THEN
        RAISE EXCEPTION 'INV_ATOMIC_BATCH_AND_STOCK: respuesta inesperada %', v_res;
    END IF;

    SELECT current_stock INTO v_stock_a_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT current_stock INTO v_stock_b_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111142'::uuid;
    SELECT COUNT(*) INTO v_batches_a_after FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid AND expiration_date = '2027-12-31'::date;
    SELECT COUNT(*) INTO v_hist_a_after FROM public.product_price_history WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid;
    SELECT COUNT(*) INTO v_cash_after FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_inv_cxp_after FROM public.supplier_invoices WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;
    SELECT COUNT(*) INTO v_pay_cxp_after FROM public.supplier_payments WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid;

    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_BATCH_AND_STOCK', ((v_stock_a_after - v_stock_a_before) - 4)::numeric, 'stock A +4');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_BATCH_AND_STOCK', ((v_stock_b_after - v_stock_b_before) - 3)::numeric, 'stock B +3');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_BATCH_AND_STOCK', (v_batches_a_after - 1)::numeric, '+1 batch con expiration_date');
    PERFORM pg_temp.assert_invariant_zero('INV_PRICE_HISTORY_ON_CHANGE', ((v_hist_a_after - v_hist_a_before) - 1)::numeric, '+1 product_price_history');
    PERFORM pg_temp.assert_invariant_zero('INV_PRICE_HISTORY_ON_CHANGE', ((SELECT price FROM public.products WHERE id='11111111-1111-4111-8111-111111111140'::uuid) - 5500)::numeric, 'products.price=5500');
    PERFORM pg_temp.assert_invariant_zero('INV_FINANCIAL_BLINDNESS', (v_cash_after - v_cash_before)::numeric, '0 cash_movements');
    PERFORM pg_temp.assert_invariant_zero('INV_FINANCIAL_BLINDNESS', (v_inv_cxp_after - v_inv_cxp_before)::numeric, '0 supplier_invoices');
    PERFORM pg_temp.assert_invariant_zero('INV_FINANCIAL_BLINDNESS', (v_pay_cxp_after - v_pay_cxp_before)::numeric, '0 supplier_payments');
END $$;

ROLLBACK;
