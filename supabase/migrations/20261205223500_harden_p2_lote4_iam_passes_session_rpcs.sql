-- =============================================================================
-- Migración: Endurecimiento P2-Lote 4 (IAM Pases Diarios y Verificación de Sesión)
-- Cierra los 3 hallazgos detectados sin romper el flujo Zero-Auth de authRepository.ts:
--   1. public.request_employee_access: cierra bypass de autenticación cuando
--      p_pin IS NULL o vacío, usa IF v_pin_matches IS NOT TRUE, fija
--      search_path = public, extensions, pg_temp y revoca PUBLIC.
--   2. public.rpc_gestionar_dispositivo: fija search_path = public, pg_temp.
--   3. public.rpc_verificar_estado_sesion: fija search_path = public, pg_temp
--      y revoca PUBLIC manteniendo anon, authenticated y service_role.
-- =============================================================================

-- 1. public.request_employee_access: validar p_pin IS NULL/vacío + IS NOT TRUE + pg_temp
CREATE OR REPLACE FUNCTION public.request_employee_access(
    p_username text,
    p_pin text,
    p_device_fingerprint text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_employee RECORD;
    v_existing_pass RECORD;
    v_pass_id UUID;
    v_today DATE := (now() AT TIME ZONE 'America/Bogota')::date;
    v_pin_matches BOOLEAN := false;
    v_clean_perms JSONB;
BEGIN
    -- 1. Buscar empleado activo por username
    SELECT e.*
    INTO v_employee
    FROM public.employees e
    JOIN public.stores s ON e.store_id = s.id
    WHERE e.username = p_username AND e.is_active = true;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'USER_NOT_FOUND',
            'message', 'Alias no existe o colaborador inactivo'
        );
    END IF;

    -- 2. Validar PIN no nulo/vacío y hash criptográfico de forma blindada
    IF p_pin IS NULL OR TRIM(p_pin) = '' OR v_employee.pin_hash IS NULL OR length(trim(v_employee.pin_hash)) < 10 THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'INVALID_CREDENTIALS',
            'message', 'PIN Incorrecto'
        );
    END IF;

    BEGIN
        v_pin_matches := (v_employee.pin_hash = extensions.crypt(p_pin, v_employee.pin_hash));
    EXCEPTION WHEN SQLSTATE '22023' THEN
        v_pin_matches := false;
    END;

    IF v_pin_matches IS NOT TRUE THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'INVALID_CREDENTIALS',
            'message', 'PIN Incorrecto'
        );
    END IF;

    v_clean_perms := jsonb_build_object(
        'canManageInventory', COALESCE((v_employee.permissions->>'canManageInventory')::BOOLEAN, false),
        'canFiar', COALESCE((v_employee.permissions->>'canFiar')::BOOLEAN, false),
        'canOpenCloseCash', COALESCE((v_employee.permissions->>'canOpenCloseCash')::BOOLEAN, false),
        'canManageRefunds', COALESCE((v_employee.permissions->>'canManageRefunds')::BOOLEAN, false)
    );

    -- 3. Consultar pase de hoy O pase aprobado de ayer vigente por turno abierto <24h (Brecha B-06)
    SELECT dp.* INTO v_existing_pass
    FROM public.daily_passes dp
    WHERE dp.employee_id = v_employee.id
      AND (
          dp.pass_date = v_today
          OR (
              dp.pass_date = v_today - 1
              AND dp.status = 'approved'
              AND EXISTS (
                  SELECT 1 FROM public.cash_sessions cs
                  WHERE cs.store_id = dp.store_id
                    AND cs.status = 'open'
                    AND cs.opened_at >= (now() - interval '24 hours')
              )
          )
      )
    ORDER BY dp.pass_date DESC
    LIMIT 1;

    IF FOUND THEN
        IF v_existing_pass.status = 'approved' THEN
            RETURN jsonb_build_object(
                'success', true,
                'status', 'approved',
                'pass_id', v_existing_pass.id,
                'employee', jsonb_build_object(
                    'id', v_employee.id,
                    'name', v_employee.name,
                    'role', 'employee',
                    'store_id', v_employee.store_id,
                    'permissions', v_clean_perms
                )
            );
        END IF;

        IF v_existing_pass.status = 'pending' THEN
            IF COALESCE(v_existing_pass.retry_count, 0) >= 3 THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'code', 'MAX_RETRIES',
                    'message', 'Límite de reintentos alcanzado. Contacte a su supervisor.'
                );
            END IF;

            UPDATE public.daily_passes
            SET device_fingerprint = COALESCE(p_device_fingerprint, device_fingerprint, 'N/A'),
                updated_at = now()
            WHERE id = v_existing_pass.id;

            RETURN jsonb_build_object(
                'success', true,
                'status', 'pending',
                'pass_id', v_existing_pass.id,
                'employee', jsonb_build_object(
                    'id', v_employee.id,
                    'name', v_employee.name,
                    'role', 'employee',
                    'store_id', v_employee.store_id,
                    'permissions', v_clean_perms
                )
            );
        END IF;

        RETURN jsonb_build_object(
            'success', false,
            'code', 'ALREADY_PROCESSED',
            'message', 'Pase ya procesado hoy: ' || v_existing_pass.status
        );
    END IF;

    -- 4. Inserción inicial en daily_passes para v_today
    INSERT INTO public.daily_passes (
        employee_id,
        store_id,
        device_fingerprint,
        status,
        pass_date,
        retry_count,
        requested_at,
        updated_at,
        auth_user_id
    ) VALUES (
        v_employee.id,
        v_employee.store_id,
        COALESCE(p_device_fingerprint, 'N/A'),
        'pending',
        v_today,
        0,
        now(),
        now(),
        auth.uid()
    )
    RETURNING id INTO v_pass_id;

    INSERT INTO public.notifications (
        store_id, type, title, message, audience, is_read, metadata
    ) VALUES (
        v_employee.store_id,
        'security',
        'Solicitud de Acceso',
        v_employee.name || ' solicita acceso al sistema',
        'admin',
        false,
        jsonb_build_object(
            'requestId', v_pass_id,
            'employeeName', v_employee.name,
            'status', 'pending',
            'deviceFingerprint', p_device_fingerprint
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'status', 'pending',
        'pass_id', v_pass_id,
        'employee', jsonb_build_object(
            'id', v_employee.id,
            'name', v_employee.name,
            'role', 'employee',
            'store_id', v_employee.store_id,
            'permissions', v_clean_perms
        )
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.request_employee_access(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_employee_access(text, text, text) TO anon, authenticated, service_role;

-- 2. public.rpc_gestionar_dispositivo: fijar search_path = public, pg_temp
ALTER FUNCTION public.rpc_gestionar_dispositivo(uuid, text)
    SET search_path = public, pg_temp;

-- 3. public.rpc_verificar_estado_sesion: fijar search_path y revocar PUBLIC
ALTER FUNCTION public.rpc_verificar_estado_sesion()
    SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.rpc_verificar_estado_sesion() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_verificar_estado_sesion() TO anon, authenticated, service_role;
