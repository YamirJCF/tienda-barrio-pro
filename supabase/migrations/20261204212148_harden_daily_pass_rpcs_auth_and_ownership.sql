-- ============================================================================
-- Hardening de RPCs de pase diario de empleados:
-- - Revocar PUBLIC y anon en check_my_pass_status, check_daily_pass_status
--   y solicitar_pase_diario
-- - Exigir auth.uid() IS NOT NULL y ownership (auth_user_id = auth.uid())
-- - Evitar colisión 23505 (UNIQUE employee_id, pass_date) ante cambio de sesión
-- - Fijar search_path = 'public', 'pg_temp' en las 3 funciones
-- ============================================================================
BEGIN;

-- 1. check_my_pass_status(uuid)
CREATE OR REPLACE FUNCTION public.check_my_pass_status(p_pass_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_uid UUID := auth.uid();
    v_result RECORD;
    v_today DATE := (now() AT TIME ZONE 'America/Bogota')::date;
    v_is_still_valid BOOLEAN := false;
    v_clean_perms JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED: Se requiere sesión autenticada.'
            USING ERRCODE = '42501';
    END IF;

    SELECT
        dp.status AS pass_status,
        dp.pass_date,
        dp.store_id AS dp_store_id,
        e.id,
        e.name,
        e.store_id,
        e.username,
        e.is_active,
        e.permissions
    INTO v_result
    FROM public.daily_passes dp
    JOIN public.employees e ON dp.employee_id = e.id
    WHERE dp.id = p_pass_id
      AND dp.auth_user_id = v_uid;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    IF v_result.is_active IS NOT TRUE THEN
        RETURN jsonb_build_object('status', 'rejected');
    END IF;

    IF v_result.pass_status = 'approved' THEN
        v_is_still_valid := (
            v_result.pass_date = v_today
            OR (
                v_result.pass_date = v_today - 1
                AND EXISTS (
                    SELECT 1 FROM public.cash_sessions cs
                    WHERE cs.store_id = v_result.dp_store_id
                      AND cs.status = 'open'
                      AND cs.opened_at >= (now() - interval '24 hours')
                )
            )
        );

        IF NOT v_is_still_valid THEN
            RETURN jsonb_build_object('status', 'expired');
        END IF;

        v_clean_perms := jsonb_build_object(
            'canManageInventory', COALESCE((v_result.permissions->>'canManageInventory')::BOOLEAN, false),
            'canFiar', COALESCE((v_result.permissions->>'canFiar')::BOOLEAN, false),
            'canOpenCloseCash', COALESCE((v_result.permissions->>'canOpenCloseCash')::BOOLEAN, false),
            'canManageRefunds', COALESCE((v_result.permissions->>'canManageRefunds')::BOOLEAN, false)
        );

        RETURN jsonb_build_object(
            'status', 'approved',
            'employee', jsonb_build_object(
                'id', v_result.id,
                'name', v_result.name,
                'role', 'employee',
                'store_id', v_result.store_id,
                'username', v_result.username,
                'permissions', v_clean_perms
            )
        );
    ELSE
        RETURN jsonb_build_object('status', v_result.pass_status);
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.check_my_pass_status(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_my_pass_status(UUID) TO authenticated, service_role;

-- 2. check_daily_pass_status(uuid, text)
CREATE OR REPLACE FUNCTION public.check_daily_pass_status(
    p_employee_id UUID,
    p_device_fingerprint TEXT DEFAULT NULL::text
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_uid UUID := auth.uid();
    v_pass public.daily_passes%ROWTYPE;
    v_today DATE := (now() AT TIME ZONE 'America/Bogota')::date;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED: Se requiere sesión autenticada.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_pass
    FROM public.daily_passes
    WHERE employee_id = p_employee_id
      AND auth_user_id = v_uid
      AND (
        pass_date = v_today
        OR (
          pass_date = v_today - 1
          AND EXISTS (
            SELECT 1 FROM public.cash_sessions cs
            WHERE cs.store_id = daily_passes.store_id
              AND cs.status = 'open'
              AND cs.opened_at >= (now() - interval '24 hours')
          )
        )
      )
    ORDER BY requested_at DESC
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN json_build_object('status', 'none');
    END IF;

    RETURN json_build_object(
        'status', v_pass.status,
        'pass_id', v_pass.id,
        'retry_count', v_pass.retry_count
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.check_daily_pass_status(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_daily_pass_status(UUID, TEXT) TO authenticated, service_role;

-- 3. solicitar_pase_diario(uuid, text)
CREATE OR REPLACE FUNCTION public.solicitar_pase_diario(
    p_employee_id UUID,
    p_device_fingerprint TEXT DEFAULT NULL::text
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_uid UUID := auth.uid();
    v_employee RECORD;
    v_existing_pass RECORD;
    v_pass_id UUID;
    v_today DATE := (now() AT TIME ZONE 'America/Bogota')::date;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED: Se requiere sesión autenticada.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_employee
    FROM public.employees
    WHERE id = p_employee_id;

    IF NOT FOUND OR v_employee.is_active IS NOT TRUE THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Empleado no encontrado o inactivo',
            'code', 'INVALID_CREDENTIALS'
        );
    END IF;

    SELECT dp.* INTO v_existing_pass
    FROM public.daily_passes dp
    WHERE dp.employee_id = p_employee_id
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
        IF v_existing_pass.auth_user_id IS DISTINCT FROM v_uid THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Ya existe una solicitud activa hoy en otra sesión. Inicia sesión nuevamente con tu PIN.',
                'code', 'SESSION_MISMATCH'
            );
        END IF;

        IF v_existing_pass.status = 'approved' THEN
            RETURN jsonb_build_object(
                'success', true,
                'status', 'approved',
                'pass_id', v_existing_pass.id,
                'retry_count', COALESCE(v_existing_pass.retry_count, 0)
            );
        END IF;

        IF v_existing_pass.status = 'pending' THEN
            IF COALESCE(v_existing_pass.retry_count, 0) >= 3 THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'Límite de intentos alcanzado. Contacte a su supervisor.',
                    'code', 'MAX_RETRIES',
                    'retry_count', v_existing_pass.retry_count
                );
            END IF;

            UPDATE public.daily_passes
            SET retry_count = COALESCE(retry_count, 0) + 1,
                device_fingerprint = COALESCE(p_device_fingerprint, device_fingerprint, 'N/A'),
                requested_at = now(),
                updated_at = now()
            WHERE id = v_existing_pass.id;

            INSERT INTO public.notifications (
                store_id, type, title, message, audience, is_read, metadata
            ) VALUES (
                v_employee.store_id,
                'security',
                'Reintento de Acceso (' || (COALESCE(v_existing_pass.retry_count, 0) + 1) || '/3)',
                v_employee.name || ' reitera solicitud de acceso diario',
                'admin',
                false,
                jsonb_build_object(
                    'requestId', v_existing_pass.id,
                    'employeeName', v_employee.name,
                    'retryCount', COALESCE(v_existing_pass.retry_count, 0) + 1,
                    'deviceFingerprint', p_device_fingerprint
                )
            );

            RETURN jsonb_build_object(
                'success', true,
                'status', 'pending',
                'pass_id', v_existing_pass.id,
                'retry_count', COALESCE(v_existing_pass.retry_count, 0) + 1
            );
        END IF;

        RETURN jsonb_build_object(
            'success', false,
            'error', 'Pase ya procesado para hoy (' || v_existing_pass.status || ')',
            'code', 'ALREADY_PROCESSED'
        );
    END IF;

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
        p_employee_id,
        v_employee.store_id,
        COALESCE(p_device_fingerprint, 'N/A'),
        'pending',
        v_today,
        0,
        now(),
        now(),
        v_uid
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
        'retry_count', 0
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.solicitar_pase_diario(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.solicitar_pase_diario(UUID, TEXT) TO authenticated, service_role;

COMMIT;
