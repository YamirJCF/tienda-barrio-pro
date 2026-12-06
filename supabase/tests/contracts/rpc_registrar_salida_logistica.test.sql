-- ===========================================================================
-- Contract Test: rpc_registrar_salida_logistica (P2-Lote 1)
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
    $$SELECT public.rpc_registrar_salida_logistica('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 2, 'Producto vencido', 'negative', NULL, NULL)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_INVENTORY_ALLOWED',
    $$SELECT public.rpc_registrar_salida_logistica('11111111-1111-4111-8111-111111111140'::uuid, 'consumo_negocio', 1, 'Uso interno tienda', 'negative', NULL, NULL)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_registrar_salida_logistica('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 1, 'Dañado', 'negative', NULL, NULL)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_registrar_salida_logistica('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 1, 'Cross-tenant', 'negative', NULL, NULL)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_registrar_salida_logistica('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 1, 'Anon', 'negative', NULL, NULL)$$
);

-- 2. ERROR CASES (como owner_a)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_QUANTITY',
    $$SELECT public.rpc_registrar_salida_logistica('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 0, 'Cero', 'negative', NULL, NULL)$$,
    '22023'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INSUFFICIENT_STOCK',
    $$SELECT public.rpc_registrar_salida_logistica('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 99999, 'Exceso', 'negative', NULL, NULL)$$,
    'Stock insuficiente'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.rpc_registrar_salida_logistica('99999999-9999-4999-8999-999999999999'::uuid, 'merma', 1, 'Inexistente', 'negative', NULL, NULL)$$,
    'P0002'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_FIFO_AND_STOCK_CONSISTENCY',
    (SELECT p.current_stock - COALESCE(SUM(ib.quantity_remaining), 0)
     FROM public.products p
     LEFT JOIN public.inventory_batches ib ON ib.product_id = p.id
     WHERE p.id = '11111111-1111-4111-8111-111111111140'::uuid
     GROUP BY p.id, p.current_stock),
    'current_stock debe coincidir con SUM(inventory_batches.quantity_remaining)'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_MOVEMENT_RECORDED',
    (SELECT CASE WHEN count(*) >= 2 THEN 0 ELSE 1 END
     FROM public.inventory_movements
     WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid
       AND movement_type IN ('merma', 'consumo_negocio')),
    'Deben existir >= 2 movimientos de salida registrados'
);

ROLLBACK;
