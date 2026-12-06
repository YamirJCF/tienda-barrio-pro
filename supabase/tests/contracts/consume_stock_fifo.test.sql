-- ===========================================================================
-- Contract Test: consume_stock_fifo (P2-Lote 1)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.products (id, store_id, name, plu, price, cost_price, current_stock, is_active)
VALUES ('11111111-1111-4111-8111-111111111240'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'FIFO Test Prod', '9240', 3000, 1000, 10, true)
ON CONFLICT (id) DO UPDATE SET current_stock = 10, is_active = true;

DELETE FROM public.inventory_batches WHERE product_id = '11111111-1111-4111-8111-111111111240'::uuid;

INSERT INTO public.inventory_batches (id, product_id, quantity_initial, quantity_remaining, cost_unit, sale_price, created_at)
VALUES
    ('11111111-1111-4111-8111-111111111301'::uuid, '11111111-1111-4111-8111-111111111240'::uuid, 4, 4, 1000, 3000, now() - interval '2 days'),
    ('11111111-1111-4111-8111-111111111302'::uuid, '11111111-1111-4111-8111-111111111240'::uuid, 6, 6, 2000, 3000, now() - interval '1 day');

-- 1. PERMISSIONS
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_AUTHENTICATED_DENIED',
    $$SELECT * FROM public.consume_stock_fifo('11111111-1111-4111-8111-111111111240'::uuid, 1)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT * FROM public.consume_stock_fifo('11111111-1111-4111-8111-111111111240'::uuid, 1)$$
);

SET LOCAL ROLE service_role;
SELECT pg_temp.assert_permission_allowed(
    'PERM_SERVICE_ROLE_ALLOWED',
    $$SELECT count(*) FROM public.consume_stock_fifo('11111111-1111-4111-8111-111111111240'::uuid, 2)$$
);

-- 2. ERROR CASES (como service_role)
SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_QUANTITY',
    $$SELECT * FROM public.consume_stock_fifo('11111111-1111-4111-8111-111111111240'::uuid, 0)$$,
    '(INVALID_QUANTITY|22023|mayor a cero)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INSUFFICIENT_STOCK',
    $$SELECT * FROM public.consume_stock_fifo('11111111-1111-4111-8111-111111111240'::uuid, 999)$$,
    'Stock insuficiente'
);

-- Producto con current_stock inflado (50) pero batches reales menores (8 restantes) -> ERR_BATCH_INCONSISTENCY
RESET ROLE;
UPDATE public.products SET current_stock = 50 WHERE id = '11111111-1111-4111-8111-111111111240'::uuid;
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_rpc_error(
    'ERR_BATCH_INCONSISTENCY',
    $$SELECT * FROM public.consume_stock_fifo('11111111-1111-4111-8111-111111111240'::uuid, 20)$$,
    'Inconsistencia de Inventario'
);

-- Restaurar stock real (8 = 2 del lote antiguo + 6 del lote nuevo) y consumir 5 (2 del antiguo + 3 del nuevo)
RESET ROLE;
UPDATE public.products SET current_stock = 8 WHERE id = '11111111-1111-4111-8111-111111111240'::uuid;
SET LOCAL ROLE service_role;

SELECT pg_temp.assert_invariant_zero(
    'INV_FIFO_OLDEST_FIRST',
    (SELECT CASE WHEN (
        SELECT count(*) = 2
           AND bool_or(batch_id = '11111111-1111-4111-8111-111111111301'::uuid AND quantity_taken = 2 AND cost_unit = 1000)
           AND bool_or(batch_id = '11111111-1111-4111-8111-111111111302'::uuid AND quantity_taken = 3 AND cost_unit = 2000)
        FROM public.consume_stock_fifo('11111111-1111-4111-8111-111111111240'::uuid, 5)
    ) THEN 0 ELSE 1 END),
    'FIFO debe consumir el lote más antiguo (cost=1000) antes que el nuevo (cost=2000)'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_BATCH_DECREMENT_EXACT',
    (SELECT count(*) FROM public.inventory_batches
      WHERE product_id = '11111111-1111-4111-8111-111111111240'::uuid
        AND (
          (id = '11111111-1111-4111-8111-111111111301'::uuid AND quantity_remaining <> 0)
          OR (id = '11111111-1111-4111-8111-111111111302'::uuid AND quantity_remaining <> 3)
        )),
    'quantity_remaining de lotes debe coincidir exactamente tras consumo FIFO'
);

ROLLBACK;
