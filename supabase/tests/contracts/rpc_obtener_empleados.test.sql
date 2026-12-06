-- ===========================================================================
-- Contract Test: rpc_obtener_empleados (P2-Lote 3)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, pin_hash, permissions, is_active
) VALUES
    ('11111304-1111-4111-8111-111111111304'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Activo Buscable Alfa', 'alfa_activo_p2l3', extensions.crypt('7777', extensions.gen_salt('bf')), '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, true),
    ('11111305-1111-4111-8111-111111111305'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Inactivo Buscable Beta', 'beta_inactivo_p2l3', extensions.crypt('8888', extensions.gen_salt('bf')), '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb, false);

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'all', NULL)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'all', NULL)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'all', NULL)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'all', NULL)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'all', NULL)$$
);

-- 2. ERROR CASES & INVARIANTS: pin nunca expuesto + filtros status/search
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_UNAUTHORIZED_STORE',
    $$SELECT count(*) FROM public.rpc_obtener_empleados('99999999-9999-4999-8999-999999999999'::uuid, 'all', NULL)$$,
    '(STORE_ACCESS_DENIED|ADMIN_ONLY_ACTION|UNAUTHORIZED|42501)'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_PIN_NEVER_EXPOSED',
    (SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'all', NULL) WHERE pin <> '' OR pin IS NULL),
    'La columna pin debe retornar siempre cadena vacía'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_FILTER_STATUS_AND_SEARCH',
    (SELECT CASE
        WHEN (SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'active', 'alfa_activo_p2l3')) = 1
         AND (SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'inactive', 'alfa_activo_p2l3')) = 0
         AND (SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'inactive', 'beta_inactivo_p2l3')) = 1
         AND (SELECT count(*) FROM public.rpc_obtener_empleados('11111111-1111-4111-8111-111111111111'::uuid, 'all', 'Buscable')) = 2
        THEN 0 ELSE 1 END),
    'Los filtros p_status_filter y p_search deben filtrar exactamente dentro de p_store_id'
);

ROLLBACK;
