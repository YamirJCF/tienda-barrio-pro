-- ===========================================================================
-- Contract Test: rpc_soft_delete_product (P2-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;

UPDATE public.employees
SET permissions = jsonb_set(permissions, '{canManageInventory}', 'true'::jsonb)
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

INSERT INTO public.products (
    id, store_id, name, plu, price, cost_price, current_stock, is_active
) VALUES
    ('11111221-1111-4111-8111-111111111221'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Producto Baja Owner', 'PLU-DEL-01', 1500, 900, 0, true),
    ('11111222-1111-4111-8111-111111111222'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Producto Baja Emp', 'PLU-DEL-02', 1500, 900, 0, true),
    ('11111223-1111-4111-8111-111111111223'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Producto Con Stock', 'PLU-DEL-03', 1500, 900, 3, true);

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_soft_delete_product('11111221-1111-4111-8111-111111111221'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_INVENTORY_ALLOWED',
    $$SELECT public.rpc_soft_delete_product('11111222-1111-4111-8111-111111111222'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_soft_delete_product('11111223-1111-4111-8111-111111111223'::uuid)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_soft_delete_product('11111223-1111-4111-8111-111111111223'::uuid)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_soft_delete_product('11111223-1111-4111-8111-111111111223'::uuid)$$
);

-- 2. ERROR CASES
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.rpc_soft_delete_product('99999999-9999-4999-8999-999999999999'::uuid)$$,
    '(PRODUCT_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_STOCK_REMAINING',
    $$SELECT public.rpc_soft_delete_product('11111223-1111-4111-8111-111111111223'::uuid)$$,
    '(STOCK_REMAINING|P0001)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_ALREADY_DELETED',
    $$SELECT public.rpc_soft_delete_product('11111221-1111-4111-8111-111111111221'::uuid)$$,
    '(ALREADY_DELETED|P0001)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_SOFT_DELETE_PRESERVES_ROW',
    (SELECT CASE
        WHEN p.is_active = false
         AND p.plu LIKE 'DEL-%'
         AND p.name LIKE '[ELIMINADO] %'
         AND (SELECT count(*) FROM public.audit_logs WHERE resource_id = p.id::text AND event_type = 'PRODUCT_SOFT_DELETED') = 1
        THEN 0 ELSE 1 END
     FROM public.products p
     WHERE p.id = '11111221-1111-4111-8111-111111111221'::uuid),
    'La fila debe mantenerse inactiva con 1 solo registro PRODUCT_SOFT_DELETED'
);

ROLLBACK;
