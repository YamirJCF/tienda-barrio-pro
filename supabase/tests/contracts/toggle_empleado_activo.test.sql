-- ===========================================================================
-- Contract Test: toggle_empleado_activo (P2-Lote 3)
-- ===========================================================================

BEGIN;

RESET ROLE;

INSERT INTO public.employees (
    id, store_id, name, username, pin_hash, permissions, is_active
) VALUES (
    '11111302-1111-4111-8111-111111111302'::uuid,
    '11111111-1111-4111-8111-111111111111'::uuid,
    'Emp Toggle Test',
    'emp_toggle_test_p2l3',
    extensions.crypt('2222', extensions.gen_salt('bf')),
    '{"canFiar": false, "canManageRefunds": false, "canOpenCloseCash": false, "canManageInventory": false}'::jsonb,
    true
);

INSERT INTO public.daily_passes (
    id, employee_id, store_id, pass_date, status, device_fingerprint
) VALUES
    ('11111311-1111-4111-8111-111111111311'::uuid, '11111302-1111-4111-8111-111111111302'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date, 'approved', 'fp-toggle-1'),
    ('11111312-1111-4111-8111-111111111312'::uuid, '11111302-1111-4111-8111-111111111302'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, (now() AT TIME ZONE 'America/Bogota')::date - 1, 'pending', 'fp-toggle-2');

-- 1. PERMISSIONS (5 reglas)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, false)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_INVENTORY_DENIED',
    $$SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, true)$$
);

SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, true)$$
);

SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, true)$$
);

SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, true)$$
);

-- 2. INVARIANT: Al desactivar, los daily_passes activos de hoy/ayer pasan a rejected
RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_REVOKE_DAILY_PASSES_ON_DEACTIVATE',
    (SELECT CASE
        WHEN e.is_active = false
         AND (SELECT count(*) FROM public.daily_passes dp WHERE dp.employee_id = e.id AND dp.status IN ('approved', 'pending')) = 0
         AND (SELECT count(*) FROM public.daily_passes dp WHERE dp.employee_id = e.id AND dp.status = 'rejected') = 2
        THEN 0 ELSE 1 END
     FROM public.employees e
     WHERE e.id = '11111302-1111-4111-8111-111111111302'::uuid),
    'Al desactivar, los daily_passes approved/pending vigentes deben quedar en rejected'
);

-- 3. ERROR CASES & REACTIVATION
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

SELECT pg_temp.assert_rpc_error(
    'ERR_EMPLOYEE_NOT_FOUND',
    $$SELECT public.toggle_empleado_activo('99999999-9999-4999-8999-999999999999'::uuid, false)$$,
    '(EMPLOYEE_NOT_FOUND|P0002)'
);

SELECT pg_temp.assert_rpc_error(
    'ERR_NULL_STATUS',
    $$SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, NULL)$$,
    '(INVALID_STATUS|22023)'
);

-- Reactivación exitosa cuando hay cupo
SELECT pg_temp.assert_permission_allowed(
    'REACTIVATE_ALLOWED',
    $$SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, true)$$
);

-- Desactivar, llenar cupo a 5 activos e intentar reactivar -> LIMIT_REACHED
SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, false);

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
            'Cupo Toggle ' || v_idx,
            'cupo_toggle_p2l3_' || v_idx,
            '3333',
            '{}'::jsonb
        );
        v_active := v_active + 1;
        v_idx := v_idx + 1;
    END LOOP;
END $$;

SELECT pg_temp.assert_rpc_error(
    'ERR_LIMIT_REACHED',
    $$SELECT public.toggle_empleado_activo('11111302-1111-4111-8111-111111111302'::uuid, true)$$,
    '(LIMIT_REACHED|P0001)'
);

RESET ROLE;
SELECT pg_temp.assert_invariant_zero(
    'INV_AUDIT_STATUS_CHANGED',
    (SELECT CASE
        WHEN count(*) >= 2
        THEN 0 ELSE 1 END
     FROM public.audit_logs
     WHERE resource_id = '11111302-1111-4111-8111-111111111302'
       AND event_type = 'EMPLOYEE_STATUS_CHANGED'),
    'Debe registrar eventos EMPLOYEE_STATUS_CHANGED en audit_logs'
);

ROLLBACK;
