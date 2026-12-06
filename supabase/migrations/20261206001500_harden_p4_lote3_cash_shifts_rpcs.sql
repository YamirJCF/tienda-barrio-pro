-- =============================================================================
-- Migration: Harden P4-Lote 3 Cash & Shifts RPCs (Pagination Validation)
-- =============================================================================
-- Endurece rpc_obtener_historial_caja_multicanal y rpc_obtener_mis_movimientos_turno
-- para rechazar explícitamente p_limit <= 0 o p_offset < 0 con SQLSTATE 22023
-- (INVALID_PAGINATION) en lugar de recortar silenciosamente.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rpc_obtener_historial_caja_multicanal(
    p_store_id uuid,
    p_session_id uuid DEFAULT NULL::uuid,
    p_payment_method text DEFAULT 'all'::text,
    p_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone,
    p_end_date timestamp with time zone DEFAULT NULL::timestamp with time zone,
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_method TEXT := LOWER(TRIM(COALESCE(p_payment_method, 'all')));
    v_limit INT;
    v_offset INT;
    v_data JSONB;
    v_count INT;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF (p_limit IS NOT NULL AND p_limit <= 0) OR (p_offset IS NOT NULL AND p_offset < 0) THEN
        RAISE EXCEPTION 'INVALID_PAGINATION: p_limit debe ser mayor a 0 y p_offset mayor o igual a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_limit := LEAST(COALESCE(p_limit, 50), 200);
    v_offset := COALESCE(p_offset, 0);

    IF p_start_date IS NOT NULL AND p_end_date IS NOT NULL AND p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: La fecha inicial no puede ser posterior a la fecha final.'
            USING ERRCODE = '22023';
    END IF;

    IF v_method NOT IN ('all', 'efectivo', 'digitales', 'nequi', 'llave_bre') THEN
        RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Método de pago (%) no soportado.', p_payment_method
            USING ERRCODE = '22023';
    END IF;

    WITH scoped AS (
        SELECT
            cm.id,
            cm.session_id,
            cm.movement_type,
            CASE
                WHEN cm.movement_type = 'reembolso'
                  OR cm.category IN ('reembolso', 'reembolso_merma', 'devolucion', 'anulacion_venta')
                  OR cm.description ILIKE 'DEVOLUCIÓN%'
                  OR cm.description ILIKE '[ANULACION_VENTA%' THEN 'reembolso'::text
                WHEN cm.movement_type = 'pago_proveedor' THEN 'abono_proveedor'::text
                WHEN cm.movement_type = 'gasto' THEN 'gasto_opex'::text
                WHEN cm.sale_id IS NOT NULL THEN 'venta'::text
                ELSE 'abono'::text
            END AS origin_type,
            cm.amount,
            COALESCE(cm.payment_method, 'efectivo') AS payment_method,
            cm.description,
            cm.category,
            cm.voucher_ref,
            cm.sale_id,
            s.ticket_number,
            COALESCE(NULLIF(TRIM(cm.actor_name), ''), e.name, 'Administrador') AS actor_name,
            COALESCE(NULLIF(TRIM(cm.actor_role), ''), CASE WHEN e.id IS NOT NULL THEN 'employee' ELSE 'owner' END) AS actor_role,
            cm.created_at
        FROM public.cash_movements cm
        JOIN public.cash_sessions cs ON cs.id = cm.session_id
        LEFT JOIN public.sales s ON s.id = cm.sale_id
        LEFT JOIN public.employees e ON e.id = cm.actor_id
        WHERE cs.store_id = p_store_id
          AND (p_session_id IS NULL OR cm.session_id = p_session_id)
          AND (p_start_date IS NULL OR cm.created_at >= p_start_date)
          AND (p_end_date IS NULL OR cm.created_at <= p_end_date)
          AND (
              v_method = 'all'
              OR (v_method = 'digitales' AND COALESCE(cm.payment_method, 'efectivo') IN ('nequi', 'llave_bre'))
              OR COALESCE(cm.payment_method, 'efectivo') = v_method
          )
    )
    SELECT
        (SELECT COUNT(*)::int FROM scoped),
        COALESCE(
            (SELECT jsonb_agg(row_to_json(paged))
             FROM (
                 SELECT *
                 FROM scoped
                 ORDER BY created_at DESC, id DESC
                 LIMIT v_limit OFFSET v_offset
             ) paged),
            '[]'::jsonb
        )
    INTO v_count, v_data;

    RETURN jsonb_build_object(
        'success', true,
        'data', v_data,
        'count', v_count
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_obtener_historial_caja_multicanal(uuid, uuid, text, timestamp with time zone, timestamp with time zone, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_obtener_historial_caja_multicanal(uuid, uuid, text, timestamp with time zone, timestamp with time zone, integer, integer) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.rpc_obtener_mis_movimientos_turno(
    p_store_id uuid,
    p_payment_method text DEFAULT 'all'::text,
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_method TEXT := LOWER(TRIM(COALESCE(p_payment_method, 'all')));
    v_limit INT;
    v_offset INT;
    v_snap RECORD;
    v_is_admin BOOLEAN;
    v_emp_id UUID;
    v_emp_active BOOLEAN := false;
    v_has_valid_pass BOOLEAN := false;
    v_today DATE := (NOW() AT TIME ZONE 'America/Bogota')::date;
    v_session RECORD;
    v_data JSONB;
    v_count INT;
BEGIN
    PERFORM public.assert_store_access(p_store_id);

    IF (p_limit IS NOT NULL AND p_limit <= 0) OR (p_offset IS NOT NULL AND p_offset < 0) THEN
        RAISE EXCEPTION 'INVALID_PAGINATION: p_limit debe ser mayor a 0 y p_offset mayor o igual a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_limit := LEAST(COALESCE(p_limit, 50), 200);
    v_offset := COALESCE(p_offset, 0);

    IF v_method NOT IN ('all', 'efectivo', 'digitales', 'nequi', 'llave_bre', 'fiado', 'consumo_personal') THEN
        RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Método de pago (%) no soportado.', p_payment_method
            USING ERRCODE = '22023';
    END IF;

    v_is_admin := public.is_store_admin(p_store_id);
    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(p_store_id);

    IF NOT v_is_admin THEN
        v_emp_id := COALESCE(public.get_employee_id_from_session(), v_snap.actor_id);

        SELECT e.id, COALESCE(e.is_active, false)
        INTO v_emp_id, v_emp_active
        FROM public.employees e
        WHERE e.id = v_emp_id
          AND e.store_id = p_store_id
        LIMIT 1;

        IF v_emp_id IS NOT NULL AND v_emp_active IS TRUE THEN
            SELECT EXISTS (
                SELECT 1
                FROM public.daily_passes dp
                WHERE dp.employee_id = v_emp_id
                  AND dp.store_id = p_store_id
                  AND dp.status = 'approved'
                  AND (
                      dp.pass_date = v_today
                      OR (
                          dp.pass_date = v_today - 1
                          AND EXISTS (
                              SELECT 1
                              FROM public.cash_sessions cs
                              WHERE cs.store_id = p_store_id
                                AND cs.status = 'open'
                                AND cs.opened_at >= (NOW() - INTERVAL '24 hours')
                          )
                      )
                  )
            ) INTO v_has_valid_pass;
        END IF;

        IF v_emp_id IS NULL OR v_emp_active IS NOT TRUE OR v_has_valid_pass IS NOT TRUE THEN
            RAISE EXCEPTION 'PERMISSION_DENIED: Colaborador inactivo o sin pase diario vigente (<24h).'
                USING ERRCODE = '42501';
        END IF;
    ELSE
        SELECT e.id INTO v_emp_id
        FROM public.employees e
        WHERE e.id = v_snap.actor_id AND e.store_id = p_store_id
        LIMIT 1;
    END IF;

    SELECT id, opened_at, opened_by_name
    INTO v_session
    FROM public.cash_sessions
    WHERE store_id = p_store_id
      AND status = 'open'
    ORDER BY opened_at DESC
    LIMIT 1;

    IF v_session.id IS NULL THEN
        RETURN jsonb_build_object(
            'data', '[]'::jsonb,
            'count', 0,
            'has_open_shift', false,
            'shift_id', NULL,
            'shift_opened_at', NULL
        );
    END IF;

    WITH own_movements AS (
        SELECT
            s.id,
            CASE
                WHEN s.payment_method = 'consumo_personal' THEN 'personal_withdrawal'::text
                ELSE 'sale'::text
            END AS source,
            s.payment_method,
            s.total AS amount,
            'Venta #' || s.ticket_number
                || CASE WHEN s.is_voided THEN ' (Anulada)' ELSE '' END
                || COALESCE(' · ' || c.name, '') AS description,
            CASE
                WHEN s.is_voided THEN 'Anulada'
                WHEN s.payment_method = 'fiado' THEN 'Fiado'
                WHEN s.payment_method = 'consumo_personal' THEN 'Retiro Personal'
                ELSE 'Venta POS'
            END AS category,
            s.created_at,
            COALESCE(NULLIF(TRIM(s.actor_name), ''), v_snap.actor_name) AS actor_name,
            COALESCE(NULLIF(TRIM(s.actor_role), ''), v_snap.actor_role) AS actor_role,
            s.ticket_number,
            NULL::text AS voucher_ref
        FROM public.sales s
        LEFT JOIN public.clients c ON c.id = s.client_id
        WHERE s.store_id = p_store_id
          AND s.created_at >= v_session.opened_at
          AND (
              (v_emp_id IS NOT NULL AND s.employee_id = v_emp_id)
              OR (v_emp_id IS NULL AND v_is_admin AND s.employee_id IS NULL)
          )

        UNION ALL

        SELECT
            cm.id,
            CASE
                WHEN cm.movement_type = 'reembolso'
                  OR cm.category IN ('reembolso', 'reembolso_merma', 'devolucion', 'anulacion_venta')
                  OR cm.description ILIKE 'DEVOLUCIÓN%'
                  OR cm.description ILIKE '[ANULACION_VENTA%' THEN 'refund'::text
                WHEN cm.movement_type = 'gasto' THEN 'expense'::text
                WHEN cm.movement_type = 'pago_proveedor' THEN 'payment'::text
                ELSE 'payment'::text
            END AS source,
            COALESCE(cm.payment_method, 'efectivo') AS payment_method,
            cm.amount,
            cm.description,
            COALESCE(cm.category, CASE
                WHEN cm.movement_type = 'reembolso' THEN 'Reembolso'
                WHEN cm.movement_type = 'pago_proveedor' THEN 'Pago a Proveedor'
                WHEN cm.movement_type = 'gasto' THEN 'Gasto'
                ELSE 'Abono / Ingreso'
            END) AS category,
            cm.created_at,
            COALESCE(NULLIF(TRIM(cm.actor_name), ''), v_snap.actor_name) AS actor_name,
            COALESCE(NULLIF(TRIM(cm.actor_role), ''), v_snap.actor_role) AS actor_role,
            NULL::int AS ticket_number,
            cm.voucher_ref
        FROM public.cash_movements cm
        WHERE cm.session_id = v_session.id
          AND (cm.sale_id IS NULL OR cm.movement_type <> 'ingreso')
          AND (
              (v_emp_id IS NOT NULL AND cm.actor_id = v_emp_id)
              OR (v_emp_id IS NULL AND v_is_admin AND cm.actor_id IS NULL)
          )
    ),
    filtered AS (
        SELECT *
        FROM own_movements m
        WHERE (
            v_method = 'all'
            OR (v_method = 'digitales' AND m.payment_method IN ('nequi', 'llave_bre'))
            OR m.payment_method = v_method
        )
    )
    SELECT
        (SELECT COUNT(*)::int FROM filtered),
        COALESCE(
            (SELECT jsonb_agg(row_to_json(paged))
             FROM (
                 SELECT id, source, payment_method, amount, description, category, created_at, actor_name, actor_role, ticket_number, voucher_ref
                 FROM filtered
                 ORDER BY created_at DESC, id DESC
                 LIMIT v_limit OFFSET v_offset
             ) paged),
            '[]'::jsonb
        )
    INTO v_count, v_data;

    RETURN jsonb_build_object(
        'data', v_data,
        'count', v_count,
        'has_open_shift', true,
        'shift_id', v_session.id,
        'shift_opened_at', v_session.opened_at
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_obtener_mis_movimientos_turno(uuid, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_obtener_mis_movimientos_turno(uuid, text, integer, integer) TO authenticated, service_role;
