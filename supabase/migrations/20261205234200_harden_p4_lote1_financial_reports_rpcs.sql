-- ============================================================================
-- Fase 2 (P4-Lote 1): Endurecimiento de RPCs de Reportes Financieros y Resumen
-- ============================================================================
-- Cierra los 6 hallazgos detectados en P4-Lote 1:
--   1. public.rpc_get_comprehensive_financial_report(): valida p_start_date IS NULL
--      OR p_end_date IS NULL OR p_start_date > p_end_date (22023).
--   2. public.get_daily_summary(): fija search_path = public, pg_temp y valida
--      p_date IS NULL (22023).
--   3. public.get_client_ledger_summary(): fija search_path = public, pg_temp.
--   4. public.get_inventory_health(): fija search_path = public, pg_temp y añade
--      AND s.store_id = p_store_id al LEFT JOIN sales en product_last_sales.
--   5. public.get_stagnant_products(): fija search_path = public, pg_temp y valida
--      p_days_threshold IS NULL OR p_days_threshold <= 0 (22023).
--   6. public.get_top_products_by_units(): fija search_path = public, pg_temp,
--      valida fechas (22023) y p_limit > 0 (22023), y añade AND im.store_id = p_store_id.
-- ============================================================================

-- 1. rpc_get_comprehensive_financial_report
CREATE OR REPLACE FUNCTION public.rpc_get_comprehensive_financial_report(
    p_store_id uuid,
    p_start_date date DEFAULT CURRENT_DATE,
    p_end_date date DEFAULT CURRENT_DATE,
    p_employee_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_start_ts              TIMESTAMPTZ;
    v_end_ts                TIMESTAMPTZ;
    v_gross_sales           NUMERIC := 0;
    v_refunds_total         NUMERIC := 0;
    v_revenue               NUMERIC := 0;
    v_cogs                  NUMERIC := 0;
    v_gross_profit          NUMERIC := 0;
    v_gross_margin          NUMERIC := 0;

    v_cash_servicios        NUMERIC := 0;
    v_cash_nomina           NUMERIC := 0;
    v_cash_transporte       NUMERIC := 0;
    v_cash_mantenimiento    NUMERIC := 0;
    v_cash_insumos          NUMERIC := 0;
    v_cash_otros            NUMERIC := 0;
    v_cash_opex             NUMERIC := 0;

    v_merma_cost            NUMERIC := 0;
    v_consumo_negocio_cost  NUMERIC := 0;
    v_consumo_personal_cost NUMERIC := 0;
    v_consumo_personal_ref  NUMERIC := 0;
    v_consumo_personal_cnt  INT := 0;
    v_personal_by_profile   JSONB := '[]'::jsonb;

    v_op_expenses           NUMERIC := 0;
    v_net_profit            NUMERIC := 0;
    v_inventory_value       NUMERIC := 0;
    v_payment_breakdown     JSONB;
    v_fiado_pendiente       NUMERIC := 0;
    v_avg_sales_7d          NUMERIC := 0;
    v_traffic_status        TEXT;
    v_traffic_message       TEXT;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: Rango de fechas inválido o nulo.'
            USING ERRCODE = '22023';
    END IF;

    IF (p_end_date - p_start_date) > 366 THEN
        RAISE EXCEPTION 'El rango máximo permitido para el reporte financiero es de 366 días (RANGE_EXCEEDS_MAX_LIMIT)'
            USING ERRCODE = 'P0001';
    END IF;

    IF p_employee_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = p_employee_id AND store_id = p_store_id) THEN
            RAISE EXCEPTION 'El colaborador seleccionado no pertenece a este establecimiento (EMPLOYEE_NOT_FOUND)'
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    v_start_ts := (p_start_date::timestamp AT TIME ZONE 'America/Bogota');
    v_end_ts   := ((p_end_date + 1)::timestamp AT TIME ZONE 'America/Bogota');

    -- 1. Ventas Brutas (excluye ventas anuladas y consumo_personal $0)
    SELECT COALESCE(SUM(total), 0)
    INTO v_gross_sales
    FROM public.sales
    WHERE store_id  = p_store_id
      AND created_at >= v_start_ts
      AND created_at <  v_end_ts
      AND is_voided  = FALSE
      AND payment_method <> 'consumo_personal'
      AND (p_employee_id IS NULL OR employee_id = p_employee_id);

    -- 2. Reembolsos en caja del período (se deducen de Ingresos Netos, NUNCA de OPEX para evitar doble conteo)
    SELECT COALESCE(SUM(cm.amount), 0)
    INTO v_refunds_total
    FROM public.cash_movements cm
    JOIN public.cash_sessions cs ON cm.session_id = cs.id
    WHERE cs.store_id = p_store_id
      AND cm.created_at >= v_start_ts
      AND cm.created_at <  v_end_ts
      AND (
          cm.movement_type = 'reembolso'
          OR (cm.movement_type = 'gasto' AND COALESCE(cm.category, '') IN ('reembolso', 'reembolso_merma', 'devolucion'))
      )
      AND (p_employee_id IS NULL OR cm.actor_id = p_employee_id);

    v_revenue := v_gross_sales - v_refunds_total;

    -- 3. COGS FIFO exacto de ventas regulares
    SELECT COALESCE(SUM(sib.quantity_consumed * sib.unit_cost), 0)
    INTO v_cogs
    FROM public.sale_item_batches sib
    JOIN public.sale_items si ON sib.sale_item_id = si.id
    JOIN public.sales s       ON si.sale_id       = s.id
    WHERE s.store_id  = p_store_id
      AND s.created_at >= v_start_ts
      AND s.created_at <  v_end_ts
      AND s.is_voided  = FALSE
      AND s.payment_method <> 'consumo_personal'
      AND (p_employee_id IS NULL OR s.employee_id = p_employee_id);

    v_gross_profit := v_revenue - v_cogs;
    IF v_revenue > 0 THEN
        v_gross_margin := ROUND((v_gross_profit / v_revenue) * 100, 2);
    END IF;

    -- 4. Gastos OPEX monetarios en caja (excluye anulaciones y reembolsos)
    SELECT
        COALESCE(SUM(cm.amount) FILTER (WHERE LOWER(COALESCE(cm.category, '')) = 'servicios'), 0),
        COALESCE(SUM(cm.amount) FILTER (WHERE LOWER(COALESCE(cm.category, '')) IN ('nomina', 'nómina')), 0),
        COALESCE(SUM(cm.amount) FILTER (WHERE LOWER(COALESCE(cm.category, '')) = 'transporte'), 0),
        COALESCE(SUM(cm.amount) FILTER (WHERE LOWER(COALESCE(cm.category, '')) = 'mantenimiento'), 0),
        COALESCE(SUM(cm.amount) FILTER (WHERE LOWER(COALESCE(cm.category, '')) = 'insumos'), 0),
        COALESCE(SUM(cm.amount) FILTER (
            WHERE LOWER(COALESCE(cm.category, '')) NOT IN ('servicios', 'nomina', 'nómina', 'transporte', 'mantenimiento', 'insumos')
        ), 0),
        COALESCE(SUM(cm.amount), 0)
    INTO
        v_cash_servicios, v_cash_nomina, v_cash_transporte, v_cash_mantenimiento, v_cash_insumos, v_cash_otros, v_cash_opex
    FROM public.cash_movements cm
    JOIN public.cash_sessions cs ON cm.session_id = cs.id
    WHERE cs.store_id = p_store_id
      AND cm.movement_type = 'gasto'
      AND COALESCE(cm.category, '') NOT IN ('anulacion_venta', 'reembolso', 'reembolso_merma', 'devolucion')
      AND cm.description NOT ILIKE '[ANULACION_VENTA%'
      AND cm.created_at >= v_start_ts
      AND cm.created_at <  v_end_ts
      AND (p_employee_id IS NULL OR cm.actor_id = p_employee_id);

    -- 5. Gastos OPEX en especie (netos de contra-movimientos; costo de adquisición FIFO)
    SELECT COALESCE(SUM(ABS(im.quantity) * COALESCE(im.unit_cost, p.cost_price, 0)), 0)
    INTO v_merma_cost
    FROM public.inventory_movements im
    JOIN public.products p ON p.id = im.product_id
    WHERE p.store_id = p_store_id
      AND im.movement_type = 'merma'
      AND im.created_at >= v_start_ts
      AND im.created_at <  v_end_ts
      AND NOT EXISTS (
          SELECT 1 FROM public.inventory_movements rev WHERE rev.reversed_movement_id = im.id
      )
      AND (p_employee_id IS NULL OR im.created_by = p_employee_id);

    SELECT COALESCE(SUM(ABS(im.quantity) * COALESCE(im.unit_cost, p.cost_price, 0)), 0)
    INTO v_consumo_negocio_cost
    FROM public.inventory_movements im
    JOIN public.products p ON p.id = im.product_id
    WHERE p.store_id = p_store_id
      AND im.movement_type = 'consumo_negocio'
      AND im.created_at >= v_start_ts
      AND im.created_at <  v_end_ts
      AND NOT EXISTS (
          SELECT 1 FROM public.inventory_movements rev WHERE rev.reversed_movement_id = im.id
      )
      AND (p_employee_id IS NULL OR im.created_by = p_employee_id);

    WITH personal_rows AS (
        SELECT
            COALESCE(im.beneficiary_employee_id::text, 'admin') AS profile_key,
            im.beneficiary_employee_id AS profile_id,
            COALESCE(e.name, NULLIF(TRIM(im.actor_name), ''), 'Administrador') AS profile_name,
            CASE WHEN im.beneficiary_employee_id IS NOT NULL THEN 'employee' ELSE 'owner' END AS profile_role,
            ABS(im.quantity) AS qty,
            ABS(im.quantity) * COALESCE(im.unit_cost, p.cost_price, 0) AS row_cost,
            ABS(im.quantity) * COALESCE(im.reference_sale_price, p.price, 0) AS row_ref_price
        FROM public.inventory_movements im
        JOIN public.products p ON p.id = im.product_id
        LEFT JOIN public.employees e ON e.id = im.beneficiary_employee_id
        WHERE p.store_id = p_store_id
          AND im.movement_type = 'consumo_personal'
          AND im.created_at >= v_start_ts
          AND im.created_at <  v_end_ts
          AND (p_employee_id IS NULL OR im.beneficiary_employee_id = p_employee_id OR im.created_by = p_employee_id)
    ),
    grouped_profiles AS (
        SELECT
            profile_key,
            MAX(profile_id::text) AS profile_id,
            MAX(profile_name) AS profile_name,
            MAX(profile_role) AS profile_role,
            COALESCE(SUM(row_cost), 0) AS total_cost,
            COALESCE(SUM(row_ref_price), 0) AS total_reference_sale_price,
            COUNT(*)::int AS movements_count,
            COALESCE(SUM(qty), 0) AS items_count
        FROM personal_rows
        GROUP BY profile_key
    )
    SELECT
        COALESCE(SUM(total_cost), 0),
        COALESCE(SUM(total_reference_sale_price), 0),
        COALESCE(SUM(movements_count), 0)::int,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'profile_id', profile_id,
                    'profile_key', profile_key,
                    'profile_name', profile_name,
                    'profile_role', profile_role,
                    'total_cost', total_cost,
                    'total_reference_sale_price', total_reference_sale_price,
                    'movements_count', movements_count,
                    'items_count', items_count
                )
                ORDER BY total_cost DESC, profile_name ASC
            ),
            '[]'::jsonb
        )
    INTO v_consumo_personal_cost, v_consumo_personal_ref, v_consumo_personal_cnt, v_personal_by_profile
    FROM grouped_profiles;

    v_op_expenses := v_cash_opex + v_merma_cost + v_consumo_negocio_cost + v_consumo_personal_cost;
    v_net_profit  := v_gross_profit - v_op_expenses;

    -- 6. Valor del Inventario Activo FIFO
    SELECT COALESCE(SUM(ib.quantity_remaining * ib.cost_unit), 0)
    INTO v_inventory_value
    FROM public.inventory_batches ib
    JOIN public.products p ON ib.product_id = p.id
    WHERE p.store_id = p_store_id
      AND p.is_active = TRUE
      AND ib.is_active = TRUE
      AND ib.quantity_remaining > 0;

    -- 7. Recaudos por canal unificados
    SELECT jsonb_build_object(
        'cash',      COALESCE(SUM(total) FILTER (WHERE payment_method = 'efectivo'), 0),
        'efectivo',  COALESCE(SUM(total) FILTER (WHERE payment_method = 'efectivo'), 0),
        'transfer',  COALESCE(SUM(total) FILTER (WHERE payment_method IN ('nequi', 'llave_bre')), 0),
        'credit',    COALESCE(SUM(total) FILTER (WHERE payment_method = 'fiado'), 0),
        'fiado',     COALESCE(SUM(total) FILTER (WHERE payment_method = 'fiado'), 0),
        'nequi',     COALESCE(SUM(total) FILTER (WHERE payment_method = 'nequi'), 0),
        'llave_bre', COALESCE(SUM(total) FILTER (WHERE payment_method = 'llave_bre'), 0)
    )
    INTO v_payment_breakdown
    FROM public.sales
    WHERE store_id  = p_store_id
      AND created_at >= v_start_ts
      AND created_at <  v_end_ts
      AND is_voided  = FALSE
      AND payment_method <> 'consumo_personal'
      AND (p_employee_id IS NULL OR employee_id = p_employee_id);

    -- 8. Cartera pendiente (Fiado)
    SELECT COALESCE(SUM(balance), 0)
    INTO v_fiado_pendiente
    FROM public.clients
    WHERE store_id = p_store_id
      AND (is_deleted = FALSE OR is_deleted IS NULL)
      AND balance > 0;

    -- 9. Semáforo comparativo vs 7 días previos
    SELECT COALESCE(AVG(daily_total), 0)
    INTO v_avg_sales_7d
    FROM (
        SELECT DATE(created_at AT TIME ZONE 'America/Bogota') AS day, SUM(total) AS daily_total
        FROM public.sales
        WHERE store_id  = p_store_id
          AND created_at >= (v_start_ts - INTERVAL '7 days')
          AND created_at <   v_start_ts
          AND is_voided  = FALSE
          AND payment_method <> 'consumo_personal'
        GROUP BY 1
    ) past;

    IF v_avg_sales_7d = 0 THEN
        v_traffic_status  := 'gray';
        v_traffic_message := 'Recopilando datos históricos...';
    ELSIF v_revenue >= (v_avg_sales_7d * 1.05) THEN
        v_traffic_status  := 'green';
        v_traffic_message := '🚀 ¡Vas un '
            || ROUND(((v_revenue - v_avg_sales_7d) / NULLIF(v_avg_sales_7d, 0) * 100), 0)
            || '% arriba de tu promedio!';
    ELSIF v_revenue <= (v_avg_sales_7d * 0.95) THEN
        v_traffic_status  := 'red';
        v_traffic_message := '📉 Estás un '
            || ROUND(((v_avg_sales_7d - v_revenue) / NULLIF(v_avg_sales_7d, 0) * 100), 0)
            || '% abajo de tu promedio.';
    ELSE
        v_traffic_status  := 'green';
        v_traffic_message := '👍 Ventas estables respecto a tu semana.';
    END IF;

    RETURN jsonb_build_object(
        'period', jsonb_build_object(
            'start', p_start_date,
            'end',   p_end_date
        ),
        'gross_sales',           v_gross_sales,
        'refunds_total',         v_refunds_total,
        'revenue',               v_revenue,
        'cogs',                  v_cogs,
        'gross_profit',          v_gross_profit,
        'gross_margin',          v_gross_margin,
        'operational_expenses',  v_op_expenses,
        'net_profit',            v_net_profit,
        'opex_breakdown', jsonb_build_object(
            'cash_expenses',        v_cash_opex,
            'servicios',            v_cash_servicios,
            'nomina',               v_cash_nomina,
            'transporte',           v_cash_transporte,
            'mantenimiento',        v_cash_mantenimiento,
            'insumos',              v_cash_insumos,
            'otros',                v_cash_otros,
            'merma_cost',           v_merma_cost,
            'consumo_negocio_cost', v_consumo_negocio_cost,
            'consumo_personal_cost', v_consumo_personal_cost,
            'total',                v_op_expenses
        ),
        'personal_consumptions_summary', jsonb_build_object(
            'total_cost',                 v_consumo_personal_cost,
            'total_reference_sale_price', v_consumo_personal_ref,
            'movements_count',            v_consumo_personal_cnt,
            'by_profile',                 v_personal_by_profile
        ),
        'inventory_value',       v_inventory_value,
        'payment_breakdown',     v_payment_breakdown,
        'fiado_pendiente',       v_fiado_pendiente,
        'traffic_light', jsonb_build_object(
            'status',  v_traffic_status,
            'message', v_traffic_message
        )
    );
END;
$function$;

-- 2. get_daily_summary
CREATE OR REPLACE FUNCTION public.get_daily_summary(
    p_store_id uuid,
    p_date date DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_total_sales NUMERIC DEFAULT 0;
    v_avg_sales_7d NUMERIC DEFAULT 0;
    v_breakdown JSONB;
    v_alerts JSONB;
    v_traffic_status TEXT;
    v_traffic_message TEXT;
    v_start_date TIMESTAMPTZ;
    v_end_date TIMESTAMPTZ;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_date IS NULL THEN
        RAISE EXCEPTION 'INVALID_DATE: p_date es obligatorio.'
            USING ERRCODE = '22023';
    END IF;

    v_start_date := p_date::TIMESTAMPTZ;
    v_end_date := v_start_date + INTERVAL '1 day';

    SELECT COALESCE(SUM(total), 0) INTO v_total_sales
    FROM public.sales
    WHERE store_id = p_store_id
      AND created_at >= v_start_date
      AND created_at < v_end_date
      AND is_voided = FALSE
      AND payment_method <> 'consumo_personal';

    SELECT jsonb_object_agg(method_group, amount) INTO v_breakdown
    FROM (
        SELECT
            CASE
                WHEN payment_method IN ('nequi', 'llave_bre') THEN 'transfer'
                WHEN payment_method = 'fiado' THEN 'credit'
                WHEN payment_method = 'efectivo' THEN 'cash'
                ELSE 'other'
            END AS method_group,
            SUM(total) AS amount
        FROM public.sales
        WHERE store_id = p_store_id
          AND created_at >= v_start_date
          AND created_at < v_end_date
          AND is_voided = FALSE
          AND payment_method <> 'consumo_personal'
        GROUP BY 1
    ) sub;

    v_breakdown := jsonb_build_object(
        'cash', COALESCE((v_breakdown->>'cash')::NUMERIC, 0),
        'transfer', COALESCE((v_breakdown->>'transfer')::NUMERIC, 0),
        'credit', COALESCE((v_breakdown->>'credit')::NUMERIC, 0),
        'nequi', COALESCE((
            SELECT SUM(total) FROM public.sales
            WHERE store_id = p_store_id
              AND created_at >= v_start_date
              AND created_at < v_end_date
              AND is_voided = FALSE
              AND payment_method = 'nequi'
        ), 0),
        'llave_bre', COALESCE((
            SELECT SUM(total) FROM public.sales
            WHERE store_id = p_store_id
              AND created_at >= v_start_date
              AND created_at < v_end_date
              AND is_voided = FALSE
              AND payment_method = 'llave_bre'
        ), 0)
    );

    SELECT COALESCE(AVG(daily_total), 0) INTO v_avg_sales_7d
    FROM (
        SELECT DATE(created_at) AS day, SUM(total) AS daily_total
        FROM public.sales
        WHERE store_id = p_store_id
          AND created_at >= (v_start_date - INTERVAL '7 days')
          AND created_at < v_start_date
          AND is_voided = FALSE
          AND payment_method <> 'consumo_personal'
        GROUP BY 1
    ) past_sales;

    IF v_avg_sales_7d = 0 THEN
        v_traffic_status := 'gray';
        v_traffic_message := 'Recopilando datos históricos...';
    ELSIF v_total_sales >= (v_avg_sales_7d * 1.05) THEN
        v_traffic_status := 'green';
        v_traffic_message := '🚀 ¡Vas un ' || ROUND(((v_total_sales - v_avg_sales_7d) / v_avg_sales_7d * 100), 0) || '% arriba de tu promedio!';
    ELSIF v_total_sales <= (v_avg_sales_7d * 0.95) THEN
        v_traffic_status := 'red';
        v_traffic_message := '🔻 Estás un ' || ROUND(((v_avg_sales_7d - v_total_sales) / v_avg_sales_7d * 100), 0) || '% abajo de tu promedio.';
    ELSE
        v_traffic_status := 'green';
        v_traffic_message := '👍 Ventas estables respecto a tu semana.';
    END IF;

    SELECT jsonb_agg(jsonb_build_object(
        'type', 'stock_critical',
        'message', CASE WHEN current_stock <= 0 THEN '❌ Agotado: ' || name ELSE '⚠️ Bajo stock: ' || name END,
        'target_id', id,
        'stock', current_stock
    ))
    INTO v_alerts
    FROM public.products
    WHERE store_id = p_store_id
      AND is_active = true
      AND current_stock <= min_stock
    LIMIT 5;

    IF v_alerts IS NULL THEN v_alerts := '[]'::JSONB; END IF;

    RETURN jsonb_build_object(
        'traffic_light', jsonb_build_object('status', v_traffic_status, 'message', v_traffic_message),
        'hero_number', v_total_sales,
        'money_breakdown', v_breakdown,
        'alerts', v_alerts,
        'reminder', jsonb_build_object('message', CASE WHEN v_total_sales = 0 THEN '¡Abre caja para empezar a vender!' ELSE 'Recuerda hacer el cierre de caja al final del turno.' END)
    );
END;
$function$;

-- 3. get_client_ledger_summary
ALTER FUNCTION public.get_client_ledger_summary(uuid)
    SET search_path = public, pg_temp;

-- 4. get_inventory_health
CREATE OR REPLACE FUNCTION public.get_inventory_health(p_store_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_valor_total NUMERIC DEFAULT 0;
    v_cogs_promedio NUMERIC DEFAULT 0;
    v_dias_inventario INTEGER DEFAULT NULL;
    v_estado TEXT;
    v_rapida_count INTEGER DEFAULT 0;
    v_rapida_valor NUMERIC DEFAULT 0;
    v_normal_count INTEGER DEFAULT 0;
    v_normal_valor NUMERIC DEFAULT 0;
    v_lenta_count INTEGER DEFAULT 0;
    v_lenta_valor NUMERIC DEFAULT 0;
    v_total_count INTEGER DEFAULT 0;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    SELECT COALESCE(SUM(current_stock * cost_price), 0), COUNT(id)
    INTO v_valor_total, v_total_count
    FROM public.products
    WHERE store_id = p_store_id AND is_active = true AND current_stock > 0;

    SELECT COALESCE(AVG(daily_cogs), 0)
    INTO v_cogs_promedio
    FROM (
        SELECT DATE(s.created_at) AS day, SUM(si.unit_cost * si.quantity) AS daily_cogs
        FROM public.sales s
        JOIN public.sale_items si ON si.sale_id = s.id
        WHERE s.store_id = p_store_id
          AND s.created_at >= CURRENT_DATE - INTERVAL '30 days'
          AND s.is_voided = FALSE
        GROUP BY DATE(s.created_at)
    ) daily_stats;

    v_dias_inventario := ROUND(v_valor_total / NULLIF(v_cogs_promedio, 0), 0)::INTEGER;

    IF v_dias_inventario IS NULL THEN v_estado := 'desconocido';
    ELSIF v_dias_inventario < 7 THEN v_estado := 'riesgo';
    ELSIF v_dias_inventario <= 15 THEN v_estado := 'optimo';
    ELSIF v_dias_inventario <= 30 THEN v_estado := 'saludable';
    ELSE v_estado := 'sobre_inventario';
    END IF;

    WITH product_last_sales AS (
        SELECT p.id, (p.current_stock * p.cost_price) AS val,
               EXTRACT(DAY FROM (CURRENT_TIMESTAMP - COALESCE(MAX(s.created_at), p.created_at))) AS days_since_sale
        FROM public.products p
        LEFT JOIN public.sale_items si ON si.product_id = p.id
        LEFT JOIN public.sales s ON si.sale_id = s.id AND s.is_voided = FALSE AND s.store_id = p_store_id
        WHERE p.store_id = p_store_id AND p.is_active = true AND p.current_stock > 0
        GROUP BY p.id, p.current_stock, p.cost_price, p.created_at
    )
    SELECT
        COUNT(CASE WHEN days_since_sale < 7 THEN 1 END),
        COALESCE(SUM(CASE WHEN days_since_sale < 7 THEN val ELSE 0 END), 0),
        COUNT(CASE WHEN days_since_sale >= 7 AND days_since_sale <= 30 THEN 1 END),
        COALESCE(SUM(CASE WHEN days_since_sale >= 7 AND days_since_sale <= 30 THEN val ELSE 0 END), 0),
        COUNT(CASE WHEN days_since_sale > 30 THEN 1 END),
        COALESCE(SUM(CASE WHEN days_since_sale > 30 THEN val ELSE 0 END), 0)
    INTO v_rapida_count, v_rapida_valor, v_normal_count, v_normal_valor, v_lenta_count, v_lenta_valor
    FROM product_last_sales;

    RETURN jsonb_build_object(
        'valor_total', v_valor_total,
        'dias_inventario', v_dias_inventario,
        'estado', v_estado,
        'distribucion_rotacion', jsonb_build_object(
            'rapida', jsonb_build_object('count', v_rapida_count, 'valor', v_rapida_valor, 'porcentaje', CASE v_valor_total WHEN 0 THEN 0 ELSE ROUND((v_rapida_valor / v_valor_total) * 100, 1) END),
            'normal', jsonb_build_object('count', v_normal_count, 'valor', v_normal_valor, 'porcentaje', CASE v_valor_total WHEN 0 THEN 0 ELSE ROUND((v_normal_valor / v_valor_total) * 100, 1) END),
            'lenta', jsonb_build_object('count', v_lenta_count, 'valor', v_lenta_valor, 'porcentaje', CASE v_valor_total WHEN 0 THEN 0 ELSE ROUND((v_lenta_valor / v_valor_total) * 100, 1) END)
        )
    );
END;
$function$;

-- 5. get_stagnant_products
CREATE OR REPLACE FUNCTION public.get_stagnant_products(
    p_store_id uuid,
    p_days_threshold integer DEFAULT 30
)
RETURNS TABLE(product_id uuid, product_name text, last_sale_date date, days_stagnant integer, stock_value numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_days_threshold IS NULL OR p_days_threshold <= 0 THEN
        RAISE EXCEPTION 'INVALID_DAYS_THRESHOLD: El umbral de días debe ser mayor a 0.'
            USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT
        p.id AS product_id,
        p.name AS product_name,
        MAX(s.created_at)::DATE AS last_sale_date,
        EXTRACT(DAY FROM (CURRENT_TIMESTAMP - COALESCE(MAX(s.created_at), p.created_at)))::INTEGER AS days_stagnant,
        (p.current_stock * p.cost_price) AS stock_value
    FROM public.products p
    LEFT JOIN public.sale_items si ON si.product_id = p.id
    LEFT JOIN public.sales s ON si.sale_id = s.id
        AND s.is_voided = FALSE
        AND s.store_id = p_store_id
    WHERE p.store_id = p_store_id
      AND p.is_active = true
      AND p.current_stock > 0
    GROUP BY p.id, p.name, p.current_stock, p.cost_price, p.created_at
    HAVING MAX(s.created_at) IS NULL
        OR MAX(s.created_at) < (CURRENT_TIMESTAMP - (p_days_threshold || ' days')::INTERVAL)
    ORDER BY days_stagnant DESC;
END;
$function$;

-- 6. get_top_products_by_units
CREATE OR REPLACE FUNCTION public.get_top_products_by_units(
    p_store_id uuid,
    p_start_date date DEFAULT CURRENT_DATE,
    p_end_date date DEFAULT CURRENT_DATE,
    p_limit integer DEFAULT 10
)
RETURNS TABLE(product_id uuid, product_name text, units_sold numeric, dias_rotacion integer, stock_actual numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_start_ts TIMESTAMPTZ;
    v_end_ts TIMESTAMPTZ;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: Rango de fechas inválido o nulo.'
            USING ERRCODE = '22023';
    END IF;

    IF p_limit IS NULL OR p_limit <= 0 THEN
        RAISE EXCEPTION 'INVALID_LIMIT: El límite debe ser mayor a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_start_ts := p_start_date::TIMESTAMPTZ;
    v_end_ts := (p_end_date + INTERVAL '1 day')::TIMESTAMPTZ;

    RETURN QUERY
    WITH ventas_agrupadas AS (
        SELECT si.product_id, SUM(si.quantity) AS total_units, MAX(s.created_at) AS last_sale_at
        FROM public.sale_items si
        JOIN public.sales s ON si.sale_id = s.id
        WHERE s.store_id = p_store_id
          AND s.created_at >= v_start_ts
          AND s.created_at < v_end_ts
          AND s.is_voided = FALSE
          AND s.payment_method <> 'consumo_personal'
        GROUP BY si.product_id
        ORDER BY total_units DESC
        LIMIT p_limit
    )
    SELECT p.id AS product_id,
           p.name AS product_name,
           va.total_units AS units_sold,
           (SELECT ROUND(EXTRACT(EPOCH FROM (va.last_sale_at - im.created_at)) / 86400, 0)::INTEGER
            FROM public.inventory_movements im
            WHERE im.product_id = p.id
              AND im.movement_type = 'entrada'
            ORDER BY im.created_at DESC LIMIT 1) AS dias_rotacion,
           p.current_stock AS stock_actual
    FROM ventas_agrupadas va
    JOIN public.products p ON va.product_id = p.id AND p.store_id = p_store_id
    ORDER BY va.total_units DESC;
END;
$function$;
