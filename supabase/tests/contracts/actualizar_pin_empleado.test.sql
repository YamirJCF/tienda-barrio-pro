-- ===========================================================================
-- Contract Test: actualizar_pin_empleado (P2-Lote 3)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, permissions, is_active
) VALUES (
    '11111301-1111-4111-8111-111111111301'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Emp Pin Test',
    'emp_pin_test_p2l3',
    '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb,
    true
);

-- Hash de PIN aislado en schema "private" (aislamiento de credenciales)
INSERT INTO "private"."employee_credentials" (employee_id, pin_hash)
VALUES ('11111301-1111-4111-8111-111111111301'::uuid, extensions.crypt('1234', extensions.gen_salt('bf')))
ON CONFLICT (employee_id) DO NOTHING;

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.actualizar_pin_empleado('11111301-1111-4111-8111-111111111301'::uuid, '9876')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.actualizar_pin_empleado('11111301-1111-4111-8111-111111111301'::uuid, '5555')$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.actualizar_pin_empleado('11111301-1111-4111-8111-111111111301'::uuid, '5555')$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.actualizar_pin_empleado('11111301-1111-4111-8111-111111111301'::uuid, '5555')$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.actualizar_pin_empleado('11111301-1111-4111-8111-111111111301'::uuid, '5555')$$
);

-- 2. ERROR CASES
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPLOYEE_NOT_FOUND',
    $$SELECT public.actualizar_pin_empleado('99999999-9999-4999-8999-999999999999'::uuid, '4321')$$,
    '(EMPLOYEE_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PIN_NULL',
    $$SELECT public.actualizar_pin_empleado('11111301-1111-4111-8111-111111111301'::uuid, NULL)$$,
    '(INVALID_PIN_FORMAT|22023)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_INVALID_PIN_FORMAT',
    $$SELECT public.actualizar_pin_empleado('11111301-1111-4111-8111-111111111301'::uuid, '12')$$,
    '(INVALID_PIN_FORMAT|22023)'
);

-- 3. INVARIANTS
RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_PIN_ROTATED_BCRYPT',
    (SELECT CASE
        WHEN ec.pin_hash <> '9876'
         AND (ec.pin_hash LIKE '$2a$%' OR ec.pin_hash LIKE '$2b$%')
         AND extensions.crypt('9876', ec.pin_hash) = ec.pin_hash
         AND extensions.crypt('1234', ec.pin_hash) <> ec.pin_hash
        THEN 0 ELSE 1 END
     FROM "private"."employee_credentials" ec
     WHERE ec.employee_id = '11111301-1111-4111-8111-111111111301'::uuid),
    'pin_hash debe rotarse a hash bcrypt válido para 9876 e inválido para 1234'
);

SELECT pg_temp.assert_invariant_zero(
    'INV_AUDIT_PIN_RESET',
    (SELECT CASE
        WHEN count(*) = 1
        THEN 0 ELSE 1 END
     FROM public.audit_logs al
     WHERE al.resource_id = '11111301-1111-4111-8111-111111111301'
       AND al.event_type = 'PIN_RESET'
       AND NOT (al.metadata::text LIKE '%9876%')),
    'Debe existir 1 evento PIN_RESET en audit_logs sin exponer el nuevo PIN'
);

ROLLBACK;
