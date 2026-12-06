-- ===========================================================================
-- Contract Test: rpc_actualizar_permisos_empleado (P2-Lote 3)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, pin_hash, permissions, is_active
) VALUES (
    '11111303-1111-4111-8111-111111111303'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Emp Perms Test',
    'emp_perms_test_p2l3',
    extensions.crypt('4444', extensions.gen_salt('bf')),
    '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb,
    true
);

-- 1. PERMISSIONS (5 reglas) — incluye anti auto-escalación de empleados
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_actualizar_permisos_empleado(
        '11111303-1111-4111-8111-111111111303'::uuid,
        '{"canManageInventory": true, "canFiar": true}'::jsonb
    )$$
);

-- Auto-escalación de employee_a_inventory sobre sí mismo o tercero -> rechazado
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.rpc_actualizar_permisos_empleado('11111111-1111-4111-8111-111111111114'::uuid, '{"canManageRefunds": true}'::jsonb)$$
);

-- Auto-escalación de employee_a_basic sobre sí mismo -> rechazado
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_actualizar_permisos_empleado('11111111-1111-4111-8111-111111111113'::uuid, '{"canManageInventory": true}'::jsonb)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_actualizar_permisos_empleado('11111303-1111-4111-8111-111111111303'::uuid, '{"canFiar": false}'::jsonb)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_actualizar_permisos_empleado('11111303-1111-4111-8111-111111111303'::uuid, '{"canFiar": false}'::jsonb)$$
);

-- 2. ERROR CASES
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPLOYEE_NOT_FOUND',
    $$SELECT public.rpc_actualizar_permisos_empleado('99999999-9999-4999-8999-999999999999'::uuid, '{}'::jsonb)$$,
    '(EMPLOYEE_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_NULL_OR_NON_OBJECT_PERMISSIONS',
    $$SELECT public.rpc_actualizar_permisos_empleado('11111303-1111-4111-8111-111111111303'::uuid, NULL)$$,
    '(INVALID_PERMISSIONS_SCHEMA|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_EXTRA_PERMISSION_KEYS',
    $$SELECT public.rpc_actualizar_permisos_empleado('11111303-1111-4111-8111-111111111303'::uuid, '{"canDeleteStore": true}'::jsonb)$$,
    '(INVALID_PERMISSIONS_SCHEMA|22023)'
);

-- 3. INVARIANTS
RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_STRICT_PERMISSIONS_PERSISTED',
    (SELECT CASE
        WHEN (e.permissions->>'canManageInventory')::boolean = true
         AND (e.permissions->>'canFiar')::boolean = true
         AND (e.permissions->>'canOpenCloseCash')::boolean = false
         AND (e.permissions->>'canManageRefunds')::boolean = false
         AND (SELECT count(*) FROM public.audit_logs WHERE resource_id = e.id::text AND event_type = 'EMPLOYEE_PERMISSIONS_UPDATED') = 1
        THEN 0 ELSE 1 END
     FROM public.employees e
     WHERE e.id = '11111303-1111-4111-8111-111111111303'::uuid),
    'Debe persistir exactamente las 4 llaves normalizadas y registrar EMPLOYEE_PERMISSIONS_UPDATED'
);

ROLLBACK;
