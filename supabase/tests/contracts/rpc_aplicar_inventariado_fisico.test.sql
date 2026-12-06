-- ===========================================================================
-- Contract Test: rpc_aplicar_inventariado_fisico (P2-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;

UPDATE public.employees
SET permissions = jsonb_set(permissions, '{canManageInventory}', 'true'::jsonb)
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

UPDATE public.cash_sessions
SET status = 'closed', closed_at = now()
WHERE store_id = '11111111-1111-4111-8111-111111111111'::uuid AND status = 'open';

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_aplicar_inventariado_fisico('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","counted_quantity":18}]'::jsonb, 'Conteo fisico owner')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_INVENTORY_ALLOWED',
    $$SELECT public.rpc_aplicar_inventariado_fisico('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","counted_quantity":17}]'::jsonb, 'Conteo fisico emp')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_aplicar_inventariado_fisico('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","counted_quantity":15}]'::jsonb, 'Sin permiso')$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_aplicar_inventariado_fisico('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","counted_quantity":15}]'::jsonb, 'Cross-tenant')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_aplicar_inventariado_fisico('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","counted_quantity":15}]'::jsonb, 'Anon')$$
);

-- 2. ERROR CASES (como owner_a)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPTY_ITEMS',
    $$SELECT public.rpc_aplicar_inventariado_fisico('11111111-1111-4111-8111-111111111111'::uuid, '[]'::jsonb, 'Vacio')$$,
    '22023'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_NEGATIVE_STOCK',
    $$SELECT public.rpc_aplicar_inventariado_fisico('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"11111111-1111-4111-8111-111111111140","counted_quantity":-5}]'::jsonb, 'Negativo')$$,
    '22023'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.rpc_aplicar_inventariado_fisico('11111111-1111-4111-8111-111111111111'::uuid, '[{"product_id":"99999999-9999-4999-8999-999999999999","counted_quantity":5}]'::jsonb, 'Inexistente')$$,
    'P0002'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_FIFO_PHYSICAL_COUNT',
    (SELECT CASE WHEN p.current_stock = 17 AND p.current_stock = COALESCE(SUM(ib.quantity_remaining), 0) THEN 0 ELSE 1 END
     FROM public.products p
     LEFT JOIN public.inventory_batches ib ON ib.product_id = p.id
     WHERE p.id = '11111111-1111-4111-8111-111111111140'::uuid
     GROUP BY p.id, p.current_stock),
    'Stock final debe ser 17 y coincidir con SUM(inventory_batches.quantity_remaining)'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_MOVEMENTS_AND_ROLLBACK',
    (SELECT CASE WHEN count(*) = 2 THEN 0 ELSE 1 END
     FROM public.inventory_movements
     WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid
       AND movement_type = 'ajuste_conteo'),
    'Deben existir exactamente 2 movimientos de ajuste'
);

ROLLBACK;
