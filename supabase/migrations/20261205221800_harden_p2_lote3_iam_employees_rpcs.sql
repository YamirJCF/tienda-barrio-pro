-- =============================================================================
-- Migración: Endurecimiento P2-Lote 3 (IAM Empleados y PIN)
-- Cierra los 5 hallazgos de caja negra sin alterar firmas ni privilegios:
--   1. SET search_path seguro con pg_temp en los 5 RPCs.
--   2. crear_empleado: valida p_name y p_username no vacíos/nulos (22023).
--   3. actualizar_pin_empleado: valida p_new_pin IS NULL (22023) y usa
--      PERFORM public.assert_store_admin(v_emp.store_id) (Regla 4).
--   4. toggle_empleado_activo: valida p_new_status IS NULL (22023).
-- =============================================================================

-- 1. crear_empleado: agregar validación de p_name / p_username y pg_temp
CREATE OR REPLACE FUNCTION public.crear_empleado(
    p_store_id uuid,
    p_name text,
    p_username text,
    p_pin text,
    p_permissions jsonb DEFAULT '{}'::jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_count INTEGER;
    v_employee_id UUID;
    v_actor_employee_id UUID;
    v_snap RECORD;
    v_clean_perms JSONB;
    v_extra_keys JSONB;
BEGIN
    -- 1. Aislamiento + Rol Admin obligatorio (Regla 4)
    PERFORM public.assert_store_admin(p_store_id);

    -- 1.5 Validar nombre y alias no nulos / no vacíos
    IF p_name IS NULL OR TRIM(p_name) = '' THEN
        RAISE EXCEPTION 'INVALID_NAME: El nombre del empleado es obligatorio'
            USING ERRCODE = '22023';
    END IF;

    IF p_username IS NULL OR TRIM(p_username) = '' THEN
        RAISE EXCEPTION 'INVALID_USERNAME: El alias del empleado es obligatorio'
            USING ERRCODE = '22023';
    END IF;

    -- 2. Validar esquema cerrado de 4 permisos (si viene no-nulo debe ser objeto JSONB)
    IF p_permissions IS NOT NULL THEN
        IF jsonb_typeof(p_permissions) <> 'object' THEN
            RAISE EXCEPTION 'INVALID_PERMISSIONS_SCHEMA: El payload de permisos debe ser un objeto JSONB.'
                USING ERRCODE = '22023';
        END IF;

        v_extra_keys := p_permissions - ARRAY['canManageInventory', 'canFiar', 'canOpenCloseCash', 'canManageRefunds'];
        IF v_extra_keys <> '{}'::jsonb THEN
            RAISE EXCEPTION 'INVALID_PERMISSIONS_SCHEMA: Llaves de permiso no permitidas (%). Use únicamente canManageInventory, canFiar, canOpenCloseCash, canManageRefunds.', v_extra_keys::text
                USING ERRCODE = '22023';
        END IF;
    END IF;

    v_clean_perms := jsonb_build_object(
        'canManageInventory', COALESCE((p_permissions->>'canManageInventory')::BOOLEAN, false),
        'canFiar', COALESCE((p_permissions->>'canFiar')::BOOLEAN, false),
        'canOpenCloseCash', COALESCE((p_permissions->>'canOpenCloseCash')::BOOLEAN, false),
        'canManageRefunds', COALESCE((p_permissions->>'canManageRefunds')::BOOLEAN, false)
    );

    -- 3. Validar formato estricto de PIN de 4 dígitos
    IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'INVALID_PIN_FORMAT: El PIN debe ser numérico de exactamente 4 dígitos'
            USING ERRCODE = '22023';
    END IF;

    -- 4. Validar límite estricto de 5 empleados activos simultáneos (excluyendo al dueño/admin)
    SELECT COUNT(*) INTO v_count
    FROM public.employees e
    WHERE e.store_id = p_store_id
      AND e.is_active = true
      AND NOT EXISTS (
          SELECT 1 FROM public.admin_profiles ap
          WHERE ap.id = e.id
      );

    IF v_count >= 5 THEN
        RAISE EXCEPTION 'EMPLOYEE_LIMIT_REACHED: Límite de 5 empleados activos alcanzado para la tienda'
            USING ERRCODE = 'P0001';
    END IF;

    -- 5. Validar unicidad global del alias
    IF EXISTS (SELECT 1 FROM public.employees WHERE LOWER(username) = LOWER(TRIM(p_username))) THEN
        RAISE EXCEPTION 'USERNAME_ALREADY_EXISTS: El alias ya está registrado en el sistema'
            USING ERRCODE = '23505';
    END IF;

    -- 6. Inserción segura con PIN hasheado
    INSERT INTO public.employees (
        store_id,
        name,
        username,
        pin_hash,
        permissions,
        is_active,
        created_at,
        updated_at
    ) VALUES (
        p_store_id,
        TRIM(p_name),
        TRIM(p_username),
        extensions.crypt(p_pin, extensions.gen_salt('bf')),
        v_clean_perms,
        true,
        now(),
        now()
    )
    RETURNING id INTO v_employee_id;

    -- 7. Auditoría segura con snapshot inmutable
    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(p_store_id);
    SELECT id INTO v_actor_employee_id FROM public.employees WHERE id = auth.uid() AND store_id = p_store_id LIMIT 1;

    INSERT INTO public.audit_logs (
        actor_id, actor_name, actor_role, event_type, resource_id, metadata, store_id, severity
    ) VALUES (
        v_actor_employee_id,
        COALESCE(v_snap.actor_name, 'Administrador'),
        COALESCE(v_snap.actor_role, 'owner'),
        'EMPLOYEE_CREATED',
        v_employee_id::text,
        jsonb_build_object('name', TRIM(p_name), 'username', TRIM(p_username), 'permissions', v_clean_perms),
        p_store_id,
        'info'
    );

    RETURN jsonb_build_object(
        'success', true,
        'employee_id', v_employee_id,
        'permissions', v_clean_perms
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

-- 2. actualizar_pin_empleado: assert_store_admin + p_new_pin IS NULL + pg_temp
CREATE OR REPLACE FUNCTION public.actualizar_pin_empleado(
    p_employee_id uuid,
    p_new_pin text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_emp RECORD;
    v_actor_employee_id UUID;
BEGIN
    -- 1. Bloquear fila del empleado
    SELECT * INTO v_emp
    FROM public.employees
    WHERE id = p_employee_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EMPLOYEE_NOT_FOUND: Empleado no encontrado'
            USING ERRCODE = 'P0002';
    END IF;

    -- 2. Aislamiento multi-tenant + Rol Admin centralizado (Regla 4)
    PERFORM public.assert_store_admin(v_emp.store_id);

    -- 3. Validar formato estricto de 4 dígitos (incluyendo NULL)
    IF p_new_pin IS NULL OR p_new_pin !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'INVALID_PIN_FORMAT: El PIN debe ser numérico de exactamente 4 dígitos'
            USING ERRCODE = '22023';
    END IF;

    -- 4. Actualizar hash de PIN (Blowfish via extensions.crypt / extensions.gen_salt)
    UPDATE public.employees
    SET pin_hash = extensions.crypt(p_new_pin, extensions.gen_salt('bf')),
        updated_at = now()
    WHERE id = p_employee_id;

    -- 5. Auditoría forense sin persistir el PIN en plano
    SELECT id INTO v_actor_employee_id FROM public.employees WHERE id = auth.uid();

    INSERT INTO public.audit_logs (
        actor_id, event_type, resource_id, metadata, store_id, severity
    ) VALUES (
        v_actor_employee_id,
        'PIN_RESET',
        p_employee_id::text,
        jsonb_build_object('employee_id', p_employee_id),
        v_emp.store_id,
        'warning'
    );

    RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

-- 3. toggle_empleado_activo: validar p_new_status IS NULL + pg_temp
CREATE OR REPLACE FUNCTION public.toggle_empleado_activo(
    p_employee_id uuid,
    p_new_status boolean
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_emp RECORD;
    v_count INTEGER;
    v_today DATE := (now() AT TIME ZONE 'America/Bogota')::date;
    v_snap RECORD;
    v_actor_emp_id UUID;
BEGIN
    IF p_new_status IS NULL THEN
        RAISE EXCEPTION 'INVALID_STATUS: El estado p_new_status es obligatorio.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_emp
    FROM public.employees
    WHERE id = p_employee_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EMPLOYEE_NOT_FOUND: Empleado especificado no existe.'
            USING ERRCODE = 'P0002';
    END IF;

    -- Regla 4: Aislamiento + Admin obligatorio
    PERFORM public.assert_store_admin(v_emp.store_id);

    IF p_new_status IS TRUE THEN
        SELECT COUNT(*) INTO v_count
        FROM public.employees e
        WHERE e.store_id = v_emp.store_id
          AND e.is_active = true
          AND e.id <> p_employee_id
          AND NOT EXISTS (
              SELECT 1 FROM public.admin_profiles ap
              WHERE ap.id = e.id
          );

        IF v_count >= 5 THEN
            RAISE EXCEPTION 'LIMIT_REACHED: Límite de 5 empleados activos alcanzado para la tienda'
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    -- Si se desactiva, revocar de inmediato pases vigentes de hoy Y de ayer (<24h nocturno)
    IF p_new_status IS FALSE THEN
        UPDATE public.daily_passes
        SET status = 'rejected',
            resolved_at = now(),
            resolved_by = auth.uid(),
            updated_at = now()
        WHERE employee_id = p_employee_id
          AND pass_date IN (v_today, v_today - 1)
          AND status IN ('approved', 'pending');
    END IF;

    UPDATE public.employees
    SET is_active = p_new_status,
        updated_at = now()
    WHERE id = p_employee_id;

    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(v_emp.store_id);
    SELECT id INTO v_actor_emp_id FROM public.employees WHERE id = auth.uid() AND store_id = v_emp.store_id LIMIT 1;

    INSERT INTO public.audit_logs (
        actor_id, actor_name, actor_role, event_type, resource_id, metadata, store_id, severity
    ) VALUES (
        v_actor_emp_id,
        COALESCE(v_snap.actor_name, 'Administrador'),
        COALESCE(v_snap.actor_role, 'owner'),
        'EMPLOYEE_STATUS_CHANGED',
        p_employee_id::text,
        jsonb_build_object(
            'is_active', p_new_status,
            'previous_status', v_emp.is_active
        ),
        v_emp.store_id,
        'warning'
    );

    RETURN jsonb_build_object(
        'success', true,
        'data', jsonb_build_object('new_status', p_new_status)
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

-- 4. rpc_actualizar_permisos_empleado y rpc_obtener_empleados: fijar search_path con pg_temp
ALTER FUNCTION public.rpc_actualizar_permisos_empleado(uuid, jsonb)
    SET search_path = public, pg_temp;

ALTER FUNCTION public.rpc_obtener_empleados(uuid, text, text)
    SET search_path = public, pg_temp;

-- 5. Garantizar privilegios estrictos (authenticated, service_role; sin PUBLIC ni anon)
REVOKE ALL ON FUNCTION public.crear_empleado(uuid, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_empleado(uuid, text, text, text, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.actualizar_pin_empleado(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_pin_empleado(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.toggle_empleado_activo(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_empleado_activo(uuid, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_actualizar_permisos_empleado(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_actualizar_permisos_empleado(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_obtener_empleados(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_obtener_empleados(uuid, text, text) TO authenticated, service_role;
