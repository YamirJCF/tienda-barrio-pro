-- ============================================================================
-- Fase 2 (P4-Lote 2): Endurecimiento de RPCs de Historiales Operativos
-- ============================================================================
-- Cierra los 4 hallazgos detectados en P4-Lote 2:
--   1. public.get_history_caja(): fija search_path = public, pg_temp y valida
--      p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date (22023).
--   2. public.get_history_compras(): fija search_path = public, pg_temp y valida
--      p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date (22023).
--   3. public.get_history_creditos(): fija search_path = public, pg_temp y valida
--      p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date (22023).
--   4. public.get_history_ventas(): fija search_path = public, pg_temp y valida
--      p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date (22023),
--      preservando el filtro opcional p_employee_id.
-- ============================================================================

-- 1. get_history_caja
CREATE OR REPLACE FUNCTION public.get_history_caja(
    p_store_id uuid,
    p_start_date date,
    p_end_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_result JSONB;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: Rango de fechas inválido o nulo.'
            USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(jsonb_agg(row_data ORDER BY COALESCE(closed_at, opened_at) DESC, opened_at DESC), '[]'::jsonb)
    INTO v_result
    FROM (
        SELECT jsonb_build_object(
            'id', cs.id,
            'status', cs.status,
            'event_type', CASE WHEN cs.status = 'closed' THEN 'CIERRE' ELSE 'APERTURA' END,
            'reconciliation_status', CASE
                WHEN cs.status = 'open' THEN 'open'
                WHEN COALESCE(cs.forced_close, false) = true AND cs.actual_balance IS NULL THEN 'forced_pending_reconciliation'
                WHEN COALESCE(cs.forced_close, false) = true AND cs.actual_balance IS NOT NULL THEN 'forced_reconciled'
                ELSE 'closed_reconciled'
            END,
            'opening_balance', cs.opening_balance,
            'actual_balance', cs.actual_balance,
            'expected_balance', cs.expected_balance,
            'difference', cs.difference,
            'closing_attempts', COALESCE(cs.closing_attempts, 0),
            'forced_close_without_count', COALESCE(cs.forced_close_without_count, false),
            'net_session_balance', (
                cs.opening_balance
                + COALESCE((
                    SELECT SUM(cm.amount)
                    FROM public.cash_movements cm
                    WHERE cm.session_id = cs.id AND cm.movement_type = 'ingreso'
                ), 0)
                - COALESCE((
                    SELECT SUM(cm.amount)
                    FROM public.cash_movements cm
                    WHERE cm.session_id = cs.id AND cm.movement_type IN ('gasto', 'pago_proveedor')
                ), 0)
            ),
            'opened_by_name', COALESCE(cs.opened_by_name, eo.name, ap_open.id::text, 'Desconocido'),
            'opened_by_role', cs.opened_by_role,
            'closed_by_name', COALESCE(cs.closed_by_name, ec.name, ap_close.id::text, NULL),
            'closed_by_role', cs.closed_by_role,
            'opened_at', cs.opened_at,
            'closed_at', cs.closed_at,
            'forced_close', COALESCE(cs.forced_close, false),
            'total_movements', (SELECT COUNT(*) FROM public.cash_movements cm WHERE cm.session_id = cs.id),
            'total_income', (
                SELECT COALESCE(SUM(cm.amount), 0)
                FROM public.cash_movements cm
                WHERE cm.session_id = cs.id AND cm.movement_type = 'ingreso'
            ),
            'total_expenses', (
                SELECT COALESCE(SUM(cm.amount), 0)
                FROM public.cash_movements cm
                WHERE cm.session_id = cs.id AND cm.movement_type IN ('gasto', 'pago_proveedor')
            ),
            'total_supplier_payments', (
                SELECT COALESCE(SUM(cm.amount), 0)
                FROM public.cash_movements cm
                WHERE cm.session_id = cs.id AND cm.movement_type = 'pago_proveedor'
            ),
            'income_efectivo', (
                SELECT COALESCE(SUM(cm.amount), 0)
                FROM public.cash_movements cm
                WHERE cm.session_id = cs.id AND cm.movement_type = 'ingreso' AND cm.payment_method = 'efectivo'
            ),
            'income_nequi', (
                SELECT COALESCE(SUM(cm.amount), 0)
                FROM public.cash_movements cm
                WHERE cm.session_id = cs.id AND cm.movement_type = 'ingreso' AND cm.payment_method = 'nequi'
            ),
            'income_llave_bre', (
                SELECT COALESCE(SUM(cm.amount), 0)
                FROM public.cash_movements cm
                WHERE cm.session_id = cs.id AND cm.movement_type = 'ingreso' AND cm.payment_method = 'llave_bre'
            )
        ) AS row_data,
        cs.opened_at,
        cs.closed_at
        FROM public.cash_sessions cs
        LEFT JOIN public.employees eo ON eo.id = cs.opened_by
        LEFT JOIN public.employees ec ON ec.id = cs.closed_by
        LEFT JOIN public.admin_profiles ap_open ON ap_open.id = cs.opened_by
        LEFT JOIN public.admin_profiles ap_close ON ap_close.id = cs.closed_by
        WHERE cs.store_id = p_store_id
          AND (
              (cs.opened_at AT TIME ZONE 'America/Bogota')::DATE BETWEEN p_start_date AND p_end_date
              OR (cs.closed_at IS NOT NULL AND (cs.closed_at AT TIME ZONE 'America/Bogota')::DATE BETWEEN p_start_date AND p_end_date)
          )
        LIMIT 100
    ) sub;

    RETURN v_result;
END;
$function$;

-- 2. get_history_compras
CREATE OR REPLACE FUNCTION public.get_history_compras(
    p_store_id uuid,
    p_start_date date,
    p_end_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_result JSONB;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: Rango de fechas inválido o nulo.'
            USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(jsonb_agg(row_data ORDER BY created_at DESC), '[]'::jsonb)
    INTO v_result
    FROM (
        SELECT jsonb_build_object(
            'id', im.id,
            'product_name', p.name,
            'product_id', im.product_id,
            'quantity', im.quantity,
            'movement_type', im.movement_type,
            'reason', im.reason,
            'supplier_name', COALESCE(sup.name, NULL),
            'invoice_reference', im.invoice_reference,
            'payment_type', im.payment_type,
            'created_by_name', COALESCE(im.actor_name, e.name, 'Administrador'),
            'actor_name', COALESCE(im.actor_name, e.name, 'Administrador'),
            'actor_role', COALESCE(im.actor_role, CASE WHEN e.id IS NOT NULL THEN 'employee' ELSE 'owner' END),
            'created_at', im.created_at
        ) AS row_data,
        im.created_at
        FROM public.inventory_movements im
        JOIN public.products p ON p.id = im.product_id
        LEFT JOIN public.suppliers sup ON sup.id = im.supplier_id
        LEFT JOIN public.employees e ON e.id = im.created_by
        WHERE p.store_id = p_store_id
          AND im.created_at >= p_start_date::timestamptz
          AND im.created_at < (p_end_date + 1)::timestamptz
          AND im.movement_type = 'entrada'
        LIMIT 200
    ) sub;

    RETURN v_result;
END;
$function$;

-- 3. get_history_creditos
CREATE OR REPLACE FUNCTION public.get_history_creditos(
    p_store_id uuid,
    p_start_date timestamp with time zone DEFAULT (now() - '30 days'::interval),
    p_end_date timestamp with time zone DEFAULT now()
)
RETURNS TABLE(
    id uuid,
    client_name text,
    transaction_type text,
    amount numeric,
    previous_balance numeric,
    new_balance numeric,
    description text,
    employee_name text,
    created_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: Rango de fechas inválido o nulo.'
            USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT
        cl.id,
        c.name AS client_name,
        cl.transaction_type,
        cl.amount,
        cl.previous_balance,
        cl.new_balance,
        CASE
            WHEN cl.transaction_type = 'venta_fiado' THEN 'Venta fiado'
            WHEN cl.transaction_type = 'abono' THEN 'Abono a deuda'
            WHEN cl.transaction_type = 'anulacion_fiado' THEN 'Anulación de venta fiado'
            ELSE cl.transaction_type
        END AS description,
        COALESCE(cl.actor_name, e.name, 'Administrador') AS employee_name,
        cl.created_at
    FROM public.client_ledger cl
    JOIN public.clients c ON c.id = cl.client_id
    LEFT JOIN public.employees e ON e.id = cl.created_by
    WHERE cl.store_id = p_store_id
      AND cl.created_at >= p_start_date
      AND cl.created_at <= p_end_date
    ORDER BY cl.created_at DESC;
END;
$function$;

-- 4. get_history_ventas
CREATE OR REPLACE FUNCTION public.get_history_ventas(
    p_store_id uuid,
    p_start_date date,
    p_end_date date,
    p_employee_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_result JSONB;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: Rango de fechas inválido o nulo.'
            USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(jsonb_agg(row_data ORDER BY created_at DESC), '[]'::jsonb) INTO v_result
    FROM (
        SELECT jsonb_build_object(
            'id', s.id,
            'ticket_number', s.ticket_number,
            'total', s.total,
            'payment_method', s.payment_method,
            'employee_name', COALESCE(s.actor_name, e.name, 'Administrador'),
            'actor_name', COALESCE(s.actor_name, e.name, 'Administrador'),
            'actor_role', COALESCE(s.actor_role, CASE WHEN e.id IS NOT NULL THEN 'employee' ELSE 'owner' END),
            'employee_id', s.employee_id,
            'client_name', c.name,
            'items_count', (SELECT COUNT(*) FROM public.sale_items si WHERE si.sale_id = s.id),
            'is_voided', COALESCE(s.is_voided, false),
            'void_reason', s.void_reason,
            'voided_by_name', s.voided_by_name,
            'created_at', s.created_at
        ) AS row_data, s.created_at
        FROM public.sales s
        LEFT JOIN public.employees e ON e.id = s.employee_id
        LEFT JOIN public.clients c ON c.id = s.client_id
        WHERE s.store_id = p_store_id
          AND s.created_at >= p_start_date::timestamptz
          AND s.created_at < (p_end_date + 1)::timestamptz
          AND (p_employee_id IS NULL OR s.employee_id = p_employee_id)
        LIMIT 200
    ) sub;
    RETURN v_result;
END;
$function$;
