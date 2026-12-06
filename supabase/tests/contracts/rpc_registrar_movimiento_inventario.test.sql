-- ===========================================================================
-- Contract Test: rpc_registrar_movimiento_inventario (P2-Lote 1)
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
    $$SELECT public.rpc_registrar_movimiento_inventario('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 1, 'Merma test')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_INVENTORY_ALLOWED',
    $$SELECT public.rpc_registrar_movimiento_inventario('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 1, 'Merma emp')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_registrar_movimiento_inventario('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 1, 'Sin permiso')$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_registrar_movimiento_inventario('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 1, 'Ataque cross-tenant')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_registrar_movimiento_inventario('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 1, 'Anon')$$
);

-- 2. ERROR CASES (deben propagar excepción SQL, nunca fallo silencioso)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_QUANTITY',
    $$SELECT public.rpc_registrar_movimiento_inventario('11111111-1111-4111-8111-111111111140'::uuid, 'merma', 0, 'Cero')$$,
    '(INVALID_QUANTITY|22023|cero)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_MOVEMENT_TYPE',
    $$SELECT public.rpc_registrar_movimiento_inventario('11111111-1111-4111-8111-111111111140'::uuid, 'tipo_invalido', 1, 'Invalido')$$,
    '(INVALID_MOVEMENT_TYPE|22023|no válido)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.rpc_registrar_movimiento_inventario('99999999-9999-4999-8999-999999999999'::uuid, 'merma', 1, 'Inexistente')$$,
    '(PRODUCT_NOT_FOUND|P0002)'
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
    'INV_NO_SILENT_FAILURE',
    (SELECT CASE WHEN count(*) >= 2 THEN 0 ELSE 1 END
     FROM public.inventory_movements
     WHERE product_id = '11111111-1111-4111-8111-111111111140'::uuid
       AND movement_type = 'merma'),
    'Movimientos válidos deben quedar registrados'
);

ROLLBACK;
