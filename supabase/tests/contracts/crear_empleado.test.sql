-- ===========================================================================
-- Contract Test: crear_empleado (P2-Lote 3)
-- ===========================================================================

BEGIN;

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.crear_empleado(
        '11111111-1111-4111-8111-111111111111'::uuid,
        'Cajero Nuevo',
        'cajero_nuevo_p2l3',
        '4829',
        '{"canFiar": true, "canOpenCloseCash": true}'::jsonb
    )$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Intento Inv', 'intento_inv_p2l3', '1234', '{}'::jsonb)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Intento Bas', 'intento_bas_p2l3', '1234', '{}'::jsonb)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Intento Cross', 'intento_cross_p2l3', '1234', '{}'::jsonb)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Intento Anon', 'intento_anon_p2l3', '1234', '{}'::jsonb)$$
);

-- 2. ERROR CASES
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPTY_NAME',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, '   ', 'alias_valido_p2l3', '1234', '{}'::jsonb)$$,
    '(INVALID_NAME|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPTY_USERNAME',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Nombre Valido', '   ', '1234', '{}'::jsonb)$$,
    '(INVALID_USERNAME|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_DUPLICATE_USERNAME',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Otro Cajero', 'CAJERO_NUEVO_P2L3', '5678', '{}'::jsonb)$$,
    '(USERNAME_ALREADY_EXISTS|23505)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PIN_FORMAT',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Pin Corto', 'pin_corto_p2l3', '12a4', '{}'::jsonb)$$,
    '(INVALID_PIN_FORMAT|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PERMISSIONS_SCHEMA',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Perm Extra', 'perm_extra_p2l3', '1234', '{"isAdmin": true}'::jsonb)$$,
    '(INVALID_PERMISSIONS_SCHEMA|22023)'
);

-- Llenar cupo de 5 empleados activos en Tienda A para probar límite
DO $$
DECLARE
    v_active INTEGER;
    v_idx INTEGER := 1;
BEGIN
    SELECT COUNT(*) INTO v_active
    FROM public.employees e
    WHERE e.store_id = '11111111-1111-4111-8111-111111111111'::uuid
      AND e.is_active = true
      AND NOT EXISTS (SELECT 1 FROM public.admin_profiles ap WHERE ap.id = e.id);

    WHILE v_active < 5 LOOP
        PERFORM public.crear_empleado(
            '11111111-1111-4111-8111-111111111111'::uuid,
            'Relleno ' || v_idx,
            'relleno_p2l3_' || v_idx,
            '1111',
            '{}'::jsonb
        );
        v_active := v_active + 1;
        v_idx := v_idx + 1;
    END LOOP;
END $$;

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPLOYEE_LIMIT_REACHED',
    $$SELECT public.crear_empleado('11111111-1111-4111-8111-111111111111'::uuid, 'Sexto Emp', 'sexto_emp_p2l3', '1234', '{}'::jsonb)$$,
    '(EMPLOYEE_LIMIT_REACHED|P0001)'
);

-- 3. INVARIANTS
RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_PIN_HASHED_BCRYPT',
    (SELECT CASE
        WHEN ec.pin_hash <> '4829'
         AND (ec.pin_hash LIKE '$2a$%' OR ec.pin_hash LIKE '$2b$%')
         AND extensions.crypt('4829', ec.pin_hash) = ec.pin_hash
         AND (e.permissions->>'canFiar')::boolean = true
         AND (e.permissions->>'canOpenCloseCash')::boolean = true
         AND (e.permissions->>'canManageInventory')::boolean = false
         AND (e.permissions->>'canManageRefunds')::boolean = false
        THEN 0 ELSE 1 END
     FROM public.employees e
     JOIN "private"."employee_credentials" ec ON ec.employee_id = e.id
     WHERE e.username = 'cajero_nuevo_p2l3'),
    'El PIN debe almacenarse como hash bcrypt verificable y nunca en texto plano'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_AUDIT_EMPLOYEE_CREATED',
    (SELECT CASE
        WHEN count(*) = 1
        THEN 0 ELSE 1 END
     FROM public.audit_logs al
     JOIN public.employees e ON al.resource_id = e.id::text
     WHERE e.username = 'cajero_nuevo_p2l3'
       AND al.event_type = 'EMPLOYEE_CREATED'
       AND NOT (al.metadata::text LIKE '%4829%')),
    'Debe existir exactamente 1 evento EMPLOYEE_CREATED sin exponer el PIN'
);

ROLLBACK;
