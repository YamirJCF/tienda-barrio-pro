-- =============================================================================
-- Migration: Harden P4-Lote 4 Clients, Payables & Smart Supply RPCs
-- =============================================================================
-- 1. rpc_obtener_estado_cuenta_cliente: fija search_path = public, pg_temp y
--    valida paginación (INVALID_PAGINATION / 22023).
-- 2. rpc_admin_get_clients: valida paginación (INVALID_PAGINATION / 22023).
-- 3. rpc_obtener_cuentas_por_pagar: valida paginación (INVALID_PAGINATION / 22023).
-- 4. get_smart_supply_report: fija search_path = public, pg_temp y refuerza
--    LEFT JOIN suppliers con AND sup.store_id = p_store_id.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rpc_obtener_estado_cuenta_cliente(
    p_client_id uuid,
    p_limit integer DEFAULT 20,
    p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_store_id UUID;
    v_limit INTEGER;
    v_offset INTEGER;
    v_client public.clients%ROWTYPE;
    v_movements JSONB;
    v_total_count INTEGER := 0;
BEGIN
    v_store_id := public.get_current_store_id();
    IF v_store_id IS NULL THEN
        RAISE EXCEPTION 'STORE_ACCESS_DENIED: Sesión sin tienda activa asociada.'
            USING ERRCODE = '42501';
    END IF;
    PERFORM public.assert_store_access(v_store_id);
    PERFORM public.assert_employee_permission(v_store_id, 'canFiar');

    IF (p_limit IS NOT NULL AND p_limit <= 0) OR (p_offset IS NOT NULL AND p_offset < 0) THEN
        RAISE EXCEPTION 'INVALID_PAGINATION: p_limit debe ser mayor a 0 y p_offset mayor o igual a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_limit := LEAST(COALESCE(p_limit, 20), 500);
    v_offset := COALESCE(p_offset, 0);

    SELECT * INTO v_client
    FROM public.clients c
    WHERE c.id = p_client_id
      AND c.store_id = v_store_id
      AND COALESCE(c.is_deleted, false) = false;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'CLIENT_NOT_FOUND: El cliente no existe o no se encuentra activo en la tienda.'
            USING ERRCODE = 'P0002';
    END IF;

    SELECT COUNT(*) INTO v_total_count
    FROM public.client_ledger cl
    WHERE cl.client_id = p_client_id
      AND cl.store_id = v_store_id;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', sub.id,
                'transaction_type', sub.transaction_type,
                'amount', sub.amount,
                'previous_balance', sub.previous_balance,
                'new_balance', sub.new_balance,
                'reference_id', sub.reference_id,
                'ticket_number', sub.ticket_number,
                'created_at', sub.created_at
            )
            ORDER BY sub.created_at DESC, sub.id DESC
        ),
        '[]'::jsonb
    ) INTO v_movements
    FROM (
        SELECT cl.id,
               cl.transaction_type,
               cl.amount,
               cl.previous_balance,
               cl.new_balance,
               cl.reference_id,
               s.ticket_number,
               cl.created_at
        FROM public.client_ledger cl
        LEFT JOIN public.sales s ON s.id = cl.reference_id
        WHERE cl.client_id = p_client_id
          AND cl.store_id = v_store_id
        ORDER BY cl.created_at DESC, cl.id DESC
        LIMIT v_limit OFFSET v_offset
    ) sub;

    RETURN jsonb_build_object(
        'success', true,
        'data', jsonb_build_object(
            'client', jsonb_build_object(
                'id', v_client.id,
                'store_id', v_client.store_id,
                'name', v_client.name,
                'id_number', v_client.id_number,
                'phone', v_client.phone,
                'credit_limit', v_client.credit_limit,
                'balance', v_client.balance,
                'credit_available', GREATEST(0, v_client.credit_limit - COALESCE(v_client.balance, 0))
            ),
            'movements', v_movements,
            'generated_at', now()
        ),
        'count', v_total_count
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_obtener_estado_cuenta_cliente(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_obtener_estado_cuenta_cliente(uuid, integer, integer) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.rpc_admin_get_clients(
    p_store_id uuid,
    p_filter_debt text DEFAULT 'todos'::text,
    p_search_query text DEFAULT NULL::text,
    p_order_by text DEFAULT 'name_asc'::text,
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_total_count INTEGER := 0;
    v_total_portfolio_debt NUMERIC := 0;
    v_debtors_count INTEGER := 0;
    v_clients JSONB;
    v_filter TEXT := COALESCE(NULLIF(trim(p_filter_debt), ''), 'todos');
    v_search TEXT := NULLIF(trim(COALESCE(p_search_query, '')), '');
    v_limit INTEGER;
    v_offset INTEGER;
BEGIN
    PERFORM public.assert_store_access(p_store_id);
    PERFORM public.assert_employee_permission(p_store_id, 'canFiar');

    IF (p_limit IS NOT NULL AND p_limit <= 0) OR (p_offset IS NOT NULL AND p_offset < 0) THEN
        RAISE EXCEPTION 'INVALID_PAGINATION: p_limit debe ser mayor a 0 y p_offset mayor o igual a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_limit := LEAST(COALESCE(p_limit, 50), 200);
    v_offset := COALESCE(p_offset, 0);

    SELECT
        COALESCE(SUM(GREATEST(c.balance, 0)), 0),
        COUNT(*) FILTER (WHERE c.balance > 0)::INTEGER
    INTO v_total_portfolio_debt, v_debtors_count
    FROM public.clients c
    WHERE c.store_id = p_store_id
      AND COALESCE(c.is_deleted, false) = false;

    SELECT COUNT(*) INTO v_total_count
    FROM public.clients c
    WHERE c.store_id = p_store_id
      AND COALESCE(c.is_deleted, false) = false
      AND (
          v_filter = 'todos'
          OR (v_filter = 'con_deuda' AND c.balance > 0)
          OR (v_filter IN ('sin_deuda', 'al_dia') AND c.balance <= 0)
      )
      AND (
          v_search IS NULL
          OR c.name ILIKE '%' || v_search || '%'
          OR c.id_number ILIKE '%' || v_search || '%'
          OR c.phone ILIKE '%' || v_search || '%'
      );

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', c.id,
                'store_id', c.store_id,
                'name', c.name,
                'id_number', c.id_number,
                'phone', c.phone,
                'credit_limit', c.credit_limit,
                'balance', c.balance,
                'credit_available', GREATEST(0, c.credit_limit - c.balance),
                'credit_usage_pct', CASE WHEN c.credit_limit > 0 THEN ROUND((c.balance / c.credit_limit) * 100, 1) ELSE 0 END,
                'created_at', c.created_at
            ) ORDER BY
                CASE WHEN p_order_by = 'balance_desc' THEN c.balance END DESC NULLS LAST,
                CASE WHEN p_order_by = 'balance_asc' THEN c.balance END ASC NULLS LAST,
                CASE WHEN p_order_by = 'name_asc' THEN c.name END ASC,
                CASE WHEN p_order_by = 'name_desc' THEN c.name END DESC,
                c.created_at DESC
        ),
        '[]'::jsonb
    ) INTO v_clients
    FROM (
        SELECT c.*
        FROM public.clients c
        WHERE c.store_id = p_store_id
          AND COALESCE(c.is_deleted, false) = false
          AND (
              v_filter = 'todos'
              OR (v_filter = 'con_deuda' AND c.balance > 0)
              OR (v_filter IN ('sin_deuda', 'al_dia') AND c.balance <= 0)
          )
          AND (
              v_search IS NULL
              OR c.name ILIKE '%' || v_search || '%'
              OR c.id_number ILIKE '%' || v_search || '%'
              OR c.phone ILIKE '%' || v_search || '%'
          )
        ORDER BY
            CASE WHEN p_order_by = 'balance_desc' THEN c.balance END DESC NULLS LAST,
            CASE WHEN p_order_by = 'balance_asc' THEN c.balance END ASC NULLS LAST,
            CASE WHEN p_order_by = 'name_asc' THEN c.name END ASC,
            CASE WHEN p_order_by = 'name_desc' THEN c.name END DESC,
            c.created_at DESC
        LIMIT v_limit
        OFFSET v_offset
    ) c;

    RETURN jsonb_build_object(
        'success', true,
        'data', v_clients,
        'count', v_total_count,
        'total_portfolio_debt', v_total_portfolio_debt,
        'debtors_count', v_debtors_count
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_admin_get_clients(uuid, text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_get_clients(uuid, text, text, text, integer, integer) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.rpc_obtener_cuentas_por_pagar(
    p_store_id uuid,
    p_status text DEFAULT NULL::text,
    p_supplier_id uuid DEFAULT NULL::uuid,
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_today DATE := (now() AT TIME ZONE 'America/Bogota')::date;
    v_status_filter TEXT := NULLIF(LOWER(TRIM(COALESCE(p_status, ''))), '');
    v_limit INTEGER;
    v_offset INTEGER;
    v_total_count INTEGER := 0;
    v_summary JSONB;
    v_rows JSONB;
BEGIN
    PERFORM public.assert_store_access(p_store_id);
    PERFORM public.assert_store_admin(p_store_id);

    IF (p_limit IS NOT NULL AND p_limit <= 0) OR (p_offset IS NOT NULL AND p_offset < 0) THEN
        RAISE EXCEPTION 'INVALID_PAGINATION: p_limit debe ser mayor a 0 y p_offset mayor o igual a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_limit := LEAST(COALESCE(p_limit, 50), 200);
    v_offset := COALESCE(p_offset, 0);

    WITH base AS (
        SELECT
            si.id,
            si.store_id,
            si.supplier_id,
            s.name AS supplier_name,
            si.invoice_number,
            si.total_amount,
            si.amount_paid,
            GREATEST(0, si.total_amount - si.amount_paid) AS pending_balance,
            si.due_date,
            si.created_at,
            CASE
                WHEN si.amount_paid >= si.total_amount THEN 'pagada'
                WHEN si.due_date IS NOT NULL AND si.due_date < v_today THEN 'vencida'
                ELSE 'pendiente'
            END AS computed_status
        FROM public.supplier_invoices si
        LEFT JOIN public.suppliers s ON s.id = si.supplier_id
        WHERE si.store_id = p_store_id
          AND (p_supplier_id IS NULL OR si.supplier_id = p_supplier_id)
    ),
    summary_agg AS (
        SELECT
            COALESCE(SUM(pending_balance) FILTER (WHERE computed_status <> 'pagada'), 0) AS total_debt,
            COALESCE(SUM(pending_balance) FILTER (WHERE computed_status = 'vencida'), 0) AS total_overdue,
            COUNT(*) FILTER (WHERE computed_status = 'pendiente') AS pending_count,
            COUNT(*) FILTER (WHERE computed_status = 'vencida') AS overdue_count
        FROM base
    ),
    filtered AS (
        SELECT *
        FROM base
        WHERE v_status_filter IS NULL
           OR v_status_filter = 'todos'
           OR computed_status = v_status_filter
    ),
    paged AS (
        SELECT *
        FROM filtered
        ORDER BY
            CASE computed_status
                WHEN 'vencida' THEN 0
                WHEN 'pendiente' THEN 1
                ELSE 2
            END ASC,
            due_date ASC NULLS LAST,
            created_at DESC
        LIMIT v_limit
        OFFSET v_offset
    )
    SELECT
        jsonb_build_object(
            'total_debt', sa.total_debt,
            'total_overdue', sa.total_overdue,
            'pending_count', sa.pending_count,
            'overdue_count', sa.overdue_count
        ),
        (SELECT COUNT(*) FROM filtered),
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', p.id,
                        'store_id', p.store_id,
                        'supplier_id', p.supplier_id,
                        'supplier', jsonb_build_object('name', COALESCE(p.supplier_name, 'Desconocido')),
                        'invoice_number', p.invoice_number,
                        'total_amount', p.total_amount,
                        'amount_paid', p.amount_paid,
                        'pending_balance', p.pending_balance,
                        'due_date', p.due_date,
                        'status', p.computed_status,
                        'created_at', p.created_at
                    )
                    ORDER BY
                        CASE p.computed_status
                            WHEN 'vencida' THEN 0
                            WHEN 'pendiente' THEN 1
                            ELSE 2
                        END ASC,
                        p.due_date ASC NULLS LAST,
                        p.created_at DESC
                )
                FROM paged p
            ),
            '[]'::jsonb
        )
    INTO v_summary, v_total_count, v_rows
    FROM summary_agg sa;

    RETURN jsonb_build_object(
        'success', true,
        'data', v_rows,
        'count', v_total_count,
        'summary', v_summary
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_obtener_cuentas_por_pagar(uuid, text, uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_obtener_cuentas_por_pagar(uuid, text, uuid, integer, integer) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.get_smart_supply_report(p_store_id uuid)
RETURNS TABLE(
    product_id uuid,
    product_name text,
    current_stock numeric,
    velocity numeric,
    doi numeric,
    revenue_at_risk numeric,
    status text,
    suggestion text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_window_days INT := 30;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    RETURN QUERY
    WITH sales_stats AS (
        SELECT
            si.product_id,
            SUM(si.quantity) AS total_sold,
            COUNT(DISTINCT DATE(si.created_at)) AS days_sold
        FROM public.sale_items si
        JOIN public.sales s ON si.sale_id = s.id
        WHERE s.store_id = p_store_id
          AND s.created_at >= (NOW() - (v_window_days || ' days')::INTERVAL)
          AND s.is_voided = false
          AND s.payment_method <> 'consumo_personal'
        GROUP BY si.product_id
    ),
    product_calc AS (
        SELECT
            p.id,
            p.name,
            p.current_stock,
            p.price,
            p.created_at AS product_created_at,
            COALESCE(ss.total_sold, 0) AS total_sold,
            COALESCE(ss.total_sold, 0) / NULLIF(v_window_days, 0) AS velocity,
            COALESCE(sup.frequency_days, 7) AS frequency_days,
            COALESCE(sup.lead_time_days, 1) AS lead_time_days
        FROM public.products p
        LEFT JOIN public.suppliers sup ON p.supplier_id = sup.id AND sup.store_id = p_store_id
        LEFT JOIN sales_stats ss ON p.id = ss.product_id
        WHERE p.store_id = p_store_id
          AND p.is_active = true
    )
    SELECT
        pc.id,
        pc.name,
        pc.current_stock,
        pc.velocity,
        CASE
            WHEN pc.velocity > 0 THEN ROUND(pc.current_stock / pc.velocity, 1)
            ELSE 999
        END AS doi,
        CASE
            WHEN pc.product_created_at > (NOW() - INTERVAL '15 days') THEN 0
            WHEN (COALESCE(pc.current_stock, 0) / NULLIF(pc.velocity, 0)) < pc.lead_time_days
                THEN ROUND((pc.lead_time_days - (COALESCE(pc.current_stock, 0) / pc.velocity)) * pc.velocity * COALESCE(pc.price, 0))
            ELSE 0
        END AS revenue_at_risk,
        CASE
            WHEN pc.product_created_at > (NOW() - INTERVAL '15 days') THEN 'LEARNING'
            WHEN pc.velocity = 0 THEN 'UNKNOWN'
            WHEN (COALESCE(pc.current_stock, 0) / NULLIF(pc.velocity, 0)) < pc.lead_time_days THEN 'CRITICAL'
            WHEN (COALESCE(pc.current_stock, 0) / NULLIF(pc.velocity, 0)) < (pc.lead_time_days + pc.frequency_days) THEN 'WARNING'
            ELSE 'OK'
        END::TEXT AS status,
        CASE
            WHEN pc.product_created_at > (NOW() - INTERVAL '15 days') THEN 'Aprendiendo de tus ventas...'
            WHEN pc.velocity = 0 THEN 'Recopilando datos...'
            WHEN (COALESCE(pc.current_stock, 0) / NULLIF(pc.velocity, 0)) < pc.lead_time_days THEN 'Pedir urgente: se agotará antes de la próxima entrega.'
            WHEN (COALESCE(pc.current_stock, 0) / NULLIF(pc.velocity, 0)) < (pc.lead_time_days + pc.frequency_days) THEN 'Incluir en próximo pedido.'
            ELSE 'Stock suficiente por ahora.'
        END::TEXT AS suggestion
    FROM product_calc pc;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_smart_supply_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_smart_supply_report(uuid) TO authenticated, service_role;
