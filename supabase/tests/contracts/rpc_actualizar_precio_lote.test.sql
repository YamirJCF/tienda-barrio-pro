-- ===========================================================================
-- Contract Test: rpc_actualizar_precio_lote (P2-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;

UPDATE public.employees
SET permissions = jsonb_set(permissions, '{canManageInventory}', 'true'::jsonb)
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

INSERT INTO public.inventory_batches (
    id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price
) VALUES
    ('11111111-1111-4111-8111-111111111201'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 10, 10, 1000, 1500),
    ('11111111-1111-4111-8111-111111111202'::uuid, '11111111-1111-4111-8111-111111111140'::uuid, 5, 0, 1000, 1500);

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_actualizar_precio_lote('11111111-1111-4111-8111-111111111201'::uuid, 1100, 1700)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_INVENTORY_ALLOWED',
    $$SELECT public.rpc_actualizar_precio_lote('11111111-1111-4111-8111-111111111201'::uuid, 1150, 1800)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_actualizar_precio_lote('11111111-1111-4111-8111-111111111201'::uuid, 1200, 1900)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_actualizar_precio_lote('11111111-1111-4111-8111-111111111201'::uuid, 1200, 1900)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_actualizar_precio_lote('11111111-1111-4111-8111-111111111201'::uuid, 1200, 1900)$$
);

-- 2. ERROR CASES
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_COST_NEGATIVE',
    $$SELECT public.rpc_actualizar_precio_lote('11111111-1111-4111-8111-111111111201'::uuid, -100, 1800)$$,
    '(INVALID_PRICE|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_SALE_PRICE_ZERO',
    $$SELECT public.rpc_actualizar_precio_lote('11111111-1111-4111-8111-111111111201'::uuid, 1000, 0)$$,
    '(INVALID_PRICE|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_BATCH_NOT_FOUND',
    $$SELECT public.rpc_actualizar_precio_lote('99999999-9999-4999-8999-999999999999'::uuid, 1000, 1800)$$,
    '(BATCH_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_BATCH_DEPLETED',
    $$SELECT public.rpc_actualizar_precio_lote('11111111-1111-4111-8111-111111111202'::uuid, 1000, 1800)$$,
    '(BATCH_DEPLETED|P0001)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_BATCH_PRICE_UPDATED',
    (SELECT CASE WHEN cost_unit = 1150 AND sale_price = 1800 THEN 0 ELSE 1 END
     FROM public.inventory_batches
     WHERE id = '11111111-1111-4111-8111-111111111201'::uuid),
    'El lote debe conservar cost_unit=1150 y sale_price=1800 tras las actualizaciones permitidas'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_AUDIT_LOG_RECORDED',
    (SELECT CASE WHEN count(*) >= 2 THEN 0 ELSE 1 END
     FROM public.audit_logs
     WHERE resource_id = '11111111-1111-4111-8111-111111111201'
       AND event_type = 'INVENTORY_BATCH_UPDATE'),
    'Deben registrarse los eventos INVENTORY_BATCH_UPDATE en audit_logs'
);

ROLLBACK;
