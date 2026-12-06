-- ===========================================================================
-- Contract Test: rpc_registrar_entrada (P2-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;

UPDATE public.employees
SET permissions = jsonb_set(permissions, '{canManageInventory}', 'true'::jsonb)
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 5, 3200, 5200, 'Compra test', '11111111-1111-4111-8111-111111111130'::uuid, NULL, 'FAC-01')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_INVENTORY_ALLOWED',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 2, 3200, 5200, 'Reposición')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 2, 3000, 5000, 'Compra')$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 2, 3000, 5000, 'Compra')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 2, 3000, 5000, 'Compra')$$
);

-- 2. ERROR CASES (como owner_a)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_QUANTITY',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 0, 3000, 5000, 'Compra')$$,
    '22023'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PRICE',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 3, -100, 5000, 'Compra')$$,
    '22023'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_REASON',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 3, 3000, 5000, 'ajuste positivo')$$,
    '22023'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.rpc_registrar_entrada('99999999-9999-4999-8999-999999999999'::uuid, 3, 3000, 5000, 'Compra')$$,
    'P0002'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_SUPPLIER_NOT_FOUND',
    $$SELECT public.rpc_registrar_entrada('11111111-1111-4111-8111-111111111140'::uuid, 3, 3000, 5000, 'Compra', '99999999-9999-4999-8999-999999999999'::uuid)$$,
    'P0002'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_STOCK_BATCH_CONSISTENCY',
    (SELECT p.current_stock - COALESCE(SUM(ib.quantity_remaining), 0)
     FROM public.products p
     LEFT JOIN public.inventory_batches ib ON ib.product_id = p.id
     WHERE p.id = '11111111-1111-4111-8111-111111111140'::uuid
     GROUP BY p.id, p.current_stock),
    'current_stock debe coincidir con SUM(inventory_batches.quantity_remaining)'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_PRICE_HISTORY_ON_CHANGE',
    (SELECT CASE WHEN count(*) >= 1 AND MAX(sale_price) = 5200 THEN 0 ELSE 1 END
     FROM public.product_price_history
     WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid),
    'product_price_history debe registrar cambio de precio a 5200'
);

ROLLBACK;
