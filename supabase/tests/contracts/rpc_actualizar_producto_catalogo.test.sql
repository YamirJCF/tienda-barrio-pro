-- ===========================================================================
-- Contract Test: rpc_actualizar_producto_catalogo (P2-Lote 2)
-- ===========================================================================

BEGIN;

RESET ROLE;

UPDATE public.employees
SET permissions = jsonb_set(permissions, '{canManageInventory}', 'true'::jsonb)
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

INSERT INTO public.products (
    id, store_id, name, plu, price, cost_price, current_stock, min_stock, category, brand, is_active
) VALUES
    ('11111111-1111-4111-8111-111111111211'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Producto Catalogo Test', 'PLU-CAT-01', 2000, 1200, 5, 2, 'Bebidas', 'MarcaA', true);

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Producto Catalogo Editado', 2200, 2000, 'Producto Catalogo Test',
        1300, 3, 'PLU-CAT-01', 'Bebidas', 1200, 'MarcaB'
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_INVENTORY_ALLOWED',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Producto Catalogo Emp', 2200, 2200, 'Producto Catalogo Editado',
        1300, 4, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Intento Sin Permiso', 2500, 2200, 'Producto Catalogo Emp',
        1300, 4, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Ataque Cross Tenant', 2500, 2200, 'Producto Catalogo Emp',
        1300, 4, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Ataque Anon', 2500, 2200, 'Producto Catalogo Emp',
        1300, 4, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$
);

-- 2. ERROR CASES (deben propagar excepción SQL, nunca {success:false})
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_NAME',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        ' ', 2200, 2200, 'Producto Catalogo Emp',
        1300, 4, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$,
    '(INVALID_NAME|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PRICE',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Producto Catalogo Emp', 0, 2200, 'Producto Catalogo Emp',
        1300, 4, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$,
    '(INVALID_PRICE|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_COST_NEGATIVE',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Producto Catalogo Emp', 2200, 2200, 'Producto Catalogo Emp',
        -50, 4, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$,
    '(INVALID_COST|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_MIN_STOCK_NEGATIVE',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Producto Catalogo Emp', 2200, 2200, 'Producto Catalogo Emp',
        1300, -1, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$,
    '(INVALID_MIN_STOCK|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_STALE_PRICE_OR_NAME',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Producto Catalogo Nuevo', 2400, 9999, 'Producto Catalogo Emp',
        1300, 4, 'PLU-CAT-01', 'Bebidas', 1300, 'MarcaC'
    )$$,
    '(CONCURRENT_MUTATION_BLOCKED|P0001)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_STALE_COST',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '11111111-1111-4111-8111-111111111211'::uuid,
        'Producto Catalogo Emp', 2200, 2200, 'Producto Catalogo Emp',
        1400, 4, 'PLU-CAT-01', 'Bebidas', 999, 'MarcaC'
    )$$,
    '(CONCURRENT_MUTATION_BLOCKED|P0001)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_PRODUCT_NOT_FOUND',
    $$SELECT public.rpc_actualizar_producto_catalogo(
        '99999999-9999-4999-8999-999999999999'::uuid,
        'Inexistente', 2200, 2200, 'Inexistente',
        1300, 4, 'PLU-NONE', 'Bebidas', 1300, 'MarcaC'
    )$$,
    '(PRODUCT_NOT_FOUND|P0002)'
);

-- 3. INVARIANTS
SELECT pg_temp.assert_invariant_zero(
    'INV_CATALOG_FIELDS_UPDATED',
    (SELECT CASE
        WHEN name = 'Producto Catalogo Emp'
         AND price = 2200
         AND cost_price = 1300
         AND min_stock = 4
         AND current_stock = 5
         AND brand = 'MarcaC'
        THEN 0 ELSE 1 END
     FROM public.products
     WHERE id = '11111111-1111-4111-8111-111111111211'::uuid),
    'Campos comerciales actualizados preservando current_stock=5'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_NO_SILENT_FAILURE',
    (SELECT CASE WHEN price = 2200 AND cost_price = 1300 AND min_stock = 4 THEN 0 ELSE 1 END
     FROM public.products
     WHERE id = '11111111-1111-4111-8111-111111111211'::uuid),
    'Ningún caso de error debe mutar el producto ni pasar silenciosamente'
);

ROLLBACK;
