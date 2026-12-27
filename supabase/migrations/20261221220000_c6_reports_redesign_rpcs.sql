-- =============================================================================
-- Migración: Rediseño Contexto C6 (Reportes e Historiales) — RPCs Backend
-- Fecha: 2026-12-21
-- Reglas verificadas:
--   - Regla 2: Esquema real verificado contra information_schema.columns
--     (suppliers.lead_time_days ya existe; inventory_movements.reason, supplier_id,
--      unit_cost; client_ledger.client_id, reference_id; products.measurement_unit,
--      is_weighable; sale_items.refunded_quantity).
--   - Regla 4: assert_store_access / assert_store_admin centralizados.
--   - Regla 6: Revisión cruzada de consumidores de suppliers y RPCs C6.
--   - Seguridad: SECURITY DEFINER + SET search_path + REVOKE anon/PUBLIC.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. RESUMEN: rpc_get_comprehensive_financial_report
--    Añade calculated_at, previous_revenue y revenue_delta (período equivalente
--    anterior en America/Bogota) conservando 100% del contrato previo.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_get_comprehensive_financial_report(
    p_store_id    UUID,
    p_start_date  DATE DEFAULT CURRENT_DATE,
    p_end_date    DATE DEFAULT CURRENT_DATE,
    p_employee_id UUID DEFAULT NULL::UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_start_ts              TIMESTAMPTZ;
    v_end_ts                TIMESTAMPTZ;
    v_period_days           INT;
    v_prev_start_ts         TIMESTAMPTZ;
    v_prev_end_ts           TIMESTAMPTZ;

    v_gross_sales           NUMERIC := 0;
    v_refunds_total         NUMERIC := 0;
    v_revenue               NUMERIC := 0;
    v_prev_gross_sales      NUMERIC := 0;
    v_prev_refunds_total    NUMERIC := 0;
    v_previous_revenue      NUMERIC := 0;
    v_revenue_delta         NUMERIC := 0;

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
    v_calculated_at         TIMESTAMPTZ := NOW();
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

    v_start_ts      := (p_start_date::timestamp AT TIME ZONE 'America/Bogota');
    v_end_ts        := ((p_end_date + 1)::timestamp AT TIME ZONE 'America/Bogota');
    v_period_days   := GREATEST((p_end_date - p_start_date) + 1, 1);
    v_prev_start_ts := ((p_start_date - v_period_days)::timestamp AT TIME ZONE 'America/Bogota');
    v_prev_end_ts   := v_start_ts;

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

    -- 2. Reembolsos en caja del período (se deducen de Ingresos Netos, NUNCA de OPEX)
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

    -- 2b. Ingresos netos del período equivalente anterior
    SELECT COALESCE(SUM(total), 0)
    INTO v_prev_gross_sales
    FROM public.sales
    WHERE store_id  = p_store_id
      AND created_at >= v_prev_start_ts
      AND created_at <  v_prev_end_ts
      AND is_voided  = FALSE
      AND payment_method <> 'consumo_personal'
      AND (p_employee_id IS NULL OR employee_id = p_employee_id);

    SELECT COALESCE(SUM(cm.amount), 0)
    INTO v_prev_refunds_total
    FROM public.cash_movements cm
    JOIN public.cash_sessions cs ON cm.session_id = cs.id
    WHERE cs.store_id = p_store_id
      AND cm.created_at >= v_prev_start_ts
      AND cm.created_at <  v_prev_end_ts
      AND (
          cm.movement_type = 'reembolso'
          OR (cm.movement_type = 'gasto' AND COALESCE(cm.category, '') IN ('reembolso', 'reembolso_merma', 'devolucion'))
      )
      AND (p_employee_id IS NULL OR cm.actor_id = p_employee_id);

    v_previous_revenue := v_prev_gross_sales - v_prev_refunds_total;
    v_revenue_delta    := v_revenue - v_previous_revenue;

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
        v_traffic_message := 'Vas un '
            || ROUND(((v_revenue - v_avg_sales_7d) / NULLIF(v_avg_sales_7d, 0) * 100), 0)
            || '% arriba de tu promedio.';
    ELSIF v_revenue <= (v_avg_sales_7d * 0.95) THEN
        v_traffic_status  := 'red';
        v_traffic_message := 'Estás un '
            || ROUND(((v_avg_sales_7d - v_revenue) / NULLIF(v_avg_sales_7d, 0) * 100), 0)
            || '% abajo de tu promedio.';
    ELSE
        v_traffic_status  := 'green';
        v_traffic_message := 'Ventas estables respecto a tu semana.';
    END IF;

    RETURN jsonb_build_object(
        'calculated_at',         v_calculated_at,
        'period', jsonb_build_object(
            'start', p_start_date,
            'end',   p_end_date
        ),
        'gross_sales',           v_gross_sales,
        'refunds_total',         v_refunds_total,
        'revenue',               v_revenue,
        'previous_revenue',      v_previous_revenue,
        'revenue_delta',         v_revenue_delta,
        'cogs',                  v_cogs,
        'gross_profit',          v_gross_profit,
        'gross_margin',          v_gross_margin,
        'operational_expenses',  v_op_expenses,
        'net_profit',            v_net_profit,
        'opex_breakdown', jsonb_build_object(
            'cash_expenses',         v_cash_opex,
            'servicios',             v_cash_servicios,
            'nomina',                v_cash_nomina,
            'transporte',            v_cash_transporte,
            'mantenimiento',         v_cash_mantenimiento,
            'insumos',               v_cash_insumos,
            'otros',                 v_cash_otros,
            'merma_cost',            v_merma_cost,
            'consumo_negocio_cost',  v_consumo_negocio_cost,
            'consumo_personal_cost', v_consumo_personal_cost,
            'total',                 v_op_expenses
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

REVOKE ALL ON FUNCTION public.rpc_get_comprehensive_financial_report(UUID, DATE, DATE, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_get_comprehensive_financial_report(UUID, DATE, DATE, UUID) TO authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 2. PRODUCTOS: rpc_get_product_performance
--    Clasificación por bandas (rinde_bien | normal | rinde_poco) y excluidos
--    (agotado | nuevo | sin_ventas) calculada 100% en PostgreSQL.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_get_product_performance(
    p_store_id   UUID,
    p_start_date DATE DEFAULT (CURRENT_DATE - 6),
    p_end_date   DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_start_ts      TIMESTAMPTZ;
    v_end_ts        TIMESTAMPTZ;
    v_period_days   INT;
    v_calculated_at TIMESTAMPTZ := NOW();
    v_result        JSONB;
BEGIN
    PERFORM public.assert_store_access(p_store_id);
    PERFORM public.assert_store_admin(p_store_id);

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: Rango de fechas inválido o nulo.'
            USING ERRCODE = '22023';
    END IF;

    IF (p_end_date - p_start_date) > 366 THEN
        RAISE EXCEPTION 'RANGE_EXCEEDS_MAX_LIMIT: El rango máximo permitido es de 366 días.'
            USING ERRCODE = 'P0001';
    END IF;

    v_start_ts    := (p_start_date::timestamp AT TIME ZONE 'America/Bogota');
    v_end_ts      := ((p_end_date + 1)::timestamp AT TIME ZONE 'America/Bogota');
    v_period_days := GREATEST((p_end_date - p_start_date) + 1, 1);

    WITH sales_period AS (
        SELECT
            si.product_id,
            GREATEST(COALESCE(SUM(si.quantity - COALESCE(si.refunded_quantity, 0)), 0), 0) AS units_sold,
            GREATEST(COALESCE(SUM((si.quantity - COALESCE(si.refunded_quantity, 0)) * si.unit_price), 0), 0) AS revenue
        FROM public.sale_items si
        JOIN public.sales s ON s.id = si.sale_id
        WHERE s.store_id = p_store_id
          AND s.created_at >= v_start_ts
          AND s.created_at <  v_end_ts
          AND s.is_voided = FALSE
          AND s.payment_method <> 'consumo_personal'
        GROUP BY si.product_id
    ),
    base_products AS (
        SELECT
            p.id AS product_id,
            p.name AS product_name,
            COALESCE(p.current_stock, 0) AS stock_actual,
            COALESCE(NULLIF(TRIM(p.measurement_unit), ''), 'und') AS measurement_unit,
            p.created_at,
            COALESCE(sp.units_sold, 0) AS units_sold,
            COALESCE(sp.revenue, 0) AS revenue,
            CASE
                WHEN COALESCE(sp.units_sold, 0) > 0
                THEN ROUND(GREATEST(COALESCE(p.current_stock, 0), 0) / (COALESCE(sp.units_sold, 0) / v_period_days), 1)
                ELSE NULL
            END AS dias_rotacion
        FROM public.products p
        LEFT JOIN sales_period sp ON sp.product_id = p.id
        WHERE p.store_id = p_store_id
          AND p.is_active = TRUE
    ),
    classified AS (
        SELECT
            bp.*,
            CASE
                WHEN bp.stock_actual <= 0 THEN NULL
                WHEN bp.units_sold <= 0 THEN NULL
                WHEN bp.dias_rotacion <= 7 THEN 'rinde_bien'
                WHEN bp.dias_rotacion <= 30 THEN 'normal'
                ELSE 'rinde_poco'
            END AS band,
            CASE
                WHEN bp.stock_actual <= 0 THEN 'agotado'
                WHEN bp.units_sold <= 0 AND bp.created_at > (NOW() - INTERVAL '15 days') THEN 'nuevo'
                WHEN bp.units_sold <= 0 THEN 'sin_ventas'
                ELSE NULL
            END AS exclude_reason
        FROM base_products bp
    ),
    totals AS (
        SELECT
            COALESCE(SUM(revenue) FILTER (WHERE band IS NOT NULL), 0) AS total_revenue,
            COALESCE(SUM(units_sold) FILTER (WHERE band IS NOT NULL), 0) AS total_units
        FROM classified
    ),
    included_with_share AS (
        SELECT
            c.product_id,
            c.product_name,
            c.band,
            c.units_sold,
            c.measurement_unit,
            c.dias_rotacion,
            c.stock_actual,
            c.revenue,
            CASE
                WHEN t.total_revenue > 0 THEN ROUND((c.revenue / t.total_revenue) * 100, 1)
                WHEN t.total_units > 0 THEN ROUND((c.units_sold / t.total_units) * 100, 1)
                ELSE 0
            END AS sales_share_pct
        FROM classified c
        CROSS JOIN totals t
        WHERE c.band IS NOT NULL
    )
    SELECT jsonb_build_object(
        'calculated_at', v_calculated_at,
        'period', jsonb_build_object(
            'start', p_start_date,
            'end',   p_end_date
        ),
        'counts', jsonb_build_object(
            'rinde_bien', (SELECT COUNT(*)::int FROM included_with_share WHERE band = 'rinde_bien'),
            'normal',     (SELECT COUNT(*)::int FROM included_with_share WHERE band = 'normal'),
            'rinde_poco', (SELECT COUNT(*)::int FROM included_with_share WHERE band = 'rinde_poco'),
            'excluded',   (SELECT COUNT(*)::int FROM classified WHERE exclude_reason IS NOT NULL)
        ),
        'band_share_pct', jsonb_build_object(
            'rinde_bien', COALESCE((SELECT ROUND(SUM(sales_share_pct), 0) FROM included_with_share WHERE band = 'rinde_bien'), 0),
            'normal',     COALESCE((SELECT ROUND(SUM(sales_share_pct), 0) FROM included_with_share WHERE band = 'normal'), 0),
            'rinde_poco', COALESCE((SELECT ROUND(SUM(sales_share_pct), 0) FROM included_with_share WHERE band = 'rinde_poco'), 0)
        ),
        'products', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'product_id',       i.product_id,
                    'product_name',     i.product_name,
                    'band',             i.band,
                    'units_sold',       i.units_sold,
                    'measurement_unit', i.measurement_unit,
                    'dias_rotacion',    i.dias_rotacion,
                    'stock_actual',     i.stock_actual,
                    'sales_share_pct',  i.sales_share_pct,
                    'revenue',          i.revenue
                )
                ORDER BY i.units_sold DESC, i.dias_rotacion ASC, i.product_name ASC
            )
            FROM included_with_share i
        ), '[]'::jsonb),
        'excluded', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'product_id',       c.product_id,
                    'product_name',     c.product_name,
                    'reason',           c.exclude_reason,
                    'stock_actual',     c.stock_actual,
                    'measurement_unit', c.measurement_unit,
                    'created_at',       c.created_at
                )
                ORDER BY
                    CASE c.exclude_reason
                        WHEN 'agotado' THEN 1
                        WHEN 'nuevo' THEN 2
                        ELSE 3
                    END,
                    c.product_name ASC
            )
            FROM classified c
            WHERE c.exclude_reason IS NOT NULL
        ), '[]'::jsonb)
    )
    INTO v_result;

    RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_get_product_performance(UUID, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_get_product_performance(UUID, DATE, DATE) TO authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 3. COMPRAR: get_smart_supply_report
--    Añade p_coverage_days y p_supplier_id; calcula suggested_qty numérico
--    (decimales para kg/lb/pesables, entero superior para und), days_remaining,
--    measurement_unit, supplier_id/name y calculated_at; filtra suggested_qty <= 0.
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_smart_supply_report(UUID);
DROP FUNCTION IF EXISTS public.get_smart_supply_report(UUID, INTEGER, UUID);

CREATE OR REPLACE FUNCTION public.get_smart_supply_report(
    p_store_id      UUID,
    p_coverage_days INTEGER DEFAULT 7,
    p_supplier_id   UUID DEFAULT NULL
)
RETURNS TABLE(
    product_id       UUID,
    product_name     TEXT,
    current_stock    NUMERIC,
    measurement_unit TEXT,
    velocity         NUMERIC,
    doi              NUMERIC,
    days_remaining   NUMERIC,
    suggested_qty    NUMERIC,
    revenue_at_risk  NUMERIC,
    status           TEXT,
    suggestion       TEXT,
    supplier_id      UUID,
    supplier_name    TEXT,
    lead_time_days   INTEGER,
    calculated_at    TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_window_days   INT := 30;
    v_calculated_at TIMESTAMPTZ := NOW();
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_coverage_days IS NULL OR p_coverage_days < 1 OR p_coverage_days > 90 THEN
        RAISE EXCEPTION 'INVALID_COVERAGE_DAYS: Los días de cobertura deben estar entre 1 y 90.'
            USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    WITH sales_stats AS (
        SELECT
            si.product_id,
            GREATEST(COALESCE(SUM(si.quantity - COALESCE(si.refunded_quantity, 0)), 0), 0) AS total_sold
        FROM public.sale_items si
        JOIN public.sales s ON si.sale_id = s.id
        WHERE s.store_id = p_store_id
          AND s.created_at >= (NOW() - (v_window_days || ' days')::INTERVAL)
          AND s.is_voided = FALSE
          AND s.payment_method <> 'consumo_personal'
        GROUP BY si.product_id
    ),
    product_calc AS (
        SELECT
            p.id,
            p.name,
            COALESCE(p.current_stock, 0) AS current_stock,
            COALESCE(NULLIF(TRIM(p.measurement_unit), ''), 'und') AS measurement_unit,
            COALESCE(p.is_weighable, FALSE) AS is_weighable,
            COALESCE(p.price, 0) AS price,
            p.created_at AS product_created_at,
            p.supplier_id,
            sup.name AS supplier_name,
            COALESCE(ss.total_sold, 0) / NULLIF(v_window_days, 0)::NUMERIC AS velocity,
            COALESCE(sup.frequency_days, 7) AS frequency_days,
            COALESCE(sup.lead_time_days, 0) AS lead_time_days
        FROM public.products p
        LEFT JOIN public.suppliers sup ON p.supplier_id = sup.id AND sup.store_id = p_store_id
        LEFT JOIN sales_stats ss ON p.id = ss.product_id
        WHERE p.store_id = p_store_id
          AND p.is_active = TRUE
          AND (p_supplier_id IS NULL OR p.supplier_id = p_supplier_id)
    ),
    computed AS (
        SELECT
            pc.*,
            CASE
                WHEN pc.velocity > 0 THEN ROUND(GREATEST(pc.current_stock, 0) / pc.velocity, 1)
                ELSE 999
            END AS calc_days_remaining,
            GREATEST(
                (pc.velocity * (p_coverage_days + pc.lead_time_days)) - GREATEST(pc.current_stock, 0),
                0
            ) AS raw_needed
        FROM product_calc pc
    ),
    final_rows AS (
        SELECT
            c.id AS product_id,
            c.name AS product_name,
            c.current_stock,
            c.measurement_unit,
            c.velocity,
            c.calc_days_remaining AS doi,
            c.calc_days_remaining AS days_remaining,
            CASE
                WHEN c.raw_needed <= 0 THEN 0::NUMERIC
                WHEN c.is_weighable OR LOWER(c.measurement_unit) IN ('kg', 'lb', 'g', 'l', 'ml')
                    THEN GREATEST(ROUND(c.raw_needed, 1), 0.1)
                ELSE CEIL(c.raw_needed)
            END AS suggested_qty,
            CASE
                WHEN c.product_created_at > (NOW() - INTERVAL '15 days') THEN 0::NUMERIC
                WHEN c.velocity > 0 AND c.calc_days_remaining < GREATEST(c.lead_time_days, 1)
                    THEN ROUND((GREATEST(c.lead_time_days, 1) - c.calc_days_remaining) * c.velocity * c.price)
                ELSE 0::NUMERIC
            END AS revenue_at_risk,
            CASE
                WHEN c.product_created_at > (NOW() - INTERVAL '15 days') THEN 'LEARNING'
                WHEN c.velocity = 0 THEN 'UNKNOWN'
                WHEN c.calc_days_remaining <= 2 OR c.calc_days_remaining < GREATEST(c.lead_time_days, 1) THEN 'CRITICAL'
                WHEN c.calc_days_remaining < (GREATEST(c.lead_time_days, 1) + c.frequency_days) THEN 'WARNING'
                ELSE 'OK'
            END::TEXT AS status,
            CASE
                WHEN c.product_created_at > (NOW() - INTERVAL '15 days') THEN 'Aprendiendo de tus ventas...'
                WHEN c.velocity = 0 THEN 'Recopilando datos...'
                WHEN c.calc_days_remaining <= 2 OR c.calc_days_remaining < GREATEST(c.lead_time_days, 1) THEN 'Pedir urgente: se agotará pronto.'
                WHEN c.calc_days_remaining < (GREATEST(c.lead_time_days, 1) + c.frequency_days) THEN 'Incluir en próximo pedido.'
                ELSE 'Stock suficiente por ahora.'
            END::TEXT AS suggestion,
            c.supplier_id,
            c.supplier_name,
            c.lead_time_days,
            v_calculated_at AS calculated_at
        FROM computed c
    )
    SELECT *
    FROM final_rows fr
    WHERE fr.suggested_qty > 0
    ORDER BY fr.days_remaining ASC, fr.revenue_at_risk DESC, fr.product_name ASC;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_smart_supply_report(UUID, INTEGER, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_smart_supply_report(UUID, INTEGER, UUID) TO authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 4. HISTORIAL COMPRAS: get_history_compras
--    Añade supplier_id, notes, unit_cost y measurement_unit; usa America/Bogota.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_history_compras(
    p_store_id   UUID,
    p_start_date DATE,
    p_end_date   DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_start_ts TIMESTAMPTZ;
    v_end_ts   TIMESTAMPTZ;
    v_result   JSONB;
BEGIN
    PERFORM public.assert_store_admin(p_store_id);

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: Rango de fechas inválido o nulo.'
            USING ERRCODE = '22023';
    END IF;

    v_start_ts := (p_start_date::timestamp AT TIME ZONE 'America/Bogota');
    v_end_ts   := ((p_end_date + 1)::timestamp AT TIME ZONE 'America/Bogota');

    SELECT COALESCE(jsonb_agg(row_data ORDER BY created_at DESC), '[]'::jsonb)
    INTO v_result
    FROM (
        SELECT jsonb_build_object(
            'id', im.id,
            'product_name', p.name,
            'product_id', im.product_id,
            'quantity', im.quantity,
            'measurement_unit', COALESCE(NULLIF(TRIM(p.measurement_unit), ''), 'und'),
            'unit_cost', im.unit_cost,
            'movement_type', im.movement_type,
            'reason', im.reason,
            'notes', im.reason,
            'supplier_id', im.supplier_id,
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
          AND im.created_at >= v_start_ts
          AND im.created_at <  v_end_ts
          AND im.movement_type = 'entrada'
        LIMIT 200
    ) sub;

    RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_history_compras(UUID, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_history_compras(UUID, DATE, DATE) TO authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 5. HISTORIAL CRÉDITOS: get_history_creditos
--    Añade client_id y payment_method para saltos contextuales y detalle.
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_history_creditos(UUID, TIMESTAMPTZ, TIMESTAMPTZ);

CREATE OR REPLACE FUNCTION public.get_history_creditos(
    p_store_id   UUID,
    p_start_date TIMESTAMPTZ DEFAULT (NOW() - '30 days'::INTERVAL),
    p_end_date   TIMESTAMPTZ DEFAULT NOW()
)
RETURNS TABLE(
    id               UUID,
    client_id        UUID,
    client_name      TEXT,
    transaction_type TEXT,
    payment_method   TEXT,
    amount           NUMERIC,
    previous_balance NUMERIC,
    new_balance      NUMERIC,
    description      TEXT,
    employee_name    TEXT,
    created_at       TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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
        cl.client_id,
        c.name AS client_name,
        cl.transaction_type,
        COALESCE(
            cm.payment_method,
            s.payment_method,
            CASE
                WHEN cl.transaction_type = 'venta_fiado' THEN 'fiado'
                WHEN cl.transaction_type = 'anulacion_fiado' THEN 'fiado'
                ELSE 'efectivo'
            END
        )::TEXT AS payment_method,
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
    LEFT JOIN public.cash_movements cm ON cm.id = cl.reference_id
    LEFT JOIN public.sales s ON s.id = cl.reference_id
    WHERE cl.store_id = p_store_id
      AND cl.created_at >= p_start_date
      AND cl.created_at <= p_end_date
    ORDER BY cl.created_at DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_history_creditos(UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_history_creditos(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 6. HISTORIAL CAJA: get_history_caja
--    Añade transfer_total y credit_total del turno para "Otros canales del turno".
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_history_caja(
    p_store_id   UUID,
    p_start_date DATE,
    p_end_date   DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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
                WHEN COALESCE(cs.forced_close, FALSE) = TRUE AND cs.actual_balance IS NULL THEN 'forced_pending_reconciliation'
                WHEN COALESCE(cs.forced_close, FALSE) = TRUE AND cs.actual_balance IS NOT NULL THEN 'forced_reconciled'
                ELSE 'closed_reconciled'
            END,
            'opening_balance', cs.opening_balance,
            'actual_balance', cs.actual_balance,
            'expected_balance', cs.expected_balance,
            'difference', cs.difference,
            'closing_attempts', COALESCE(cs.closing_attempts, 0),
            'forced_close_without_count', COALESCE(cs.forced_close_without_count, FALSE),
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
            'forced_close', COALESCE(cs.forced_close, FALSE),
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
            ),
            'transfer_total', (
                SELECT COALESCE(SUM(cm.amount), 0)
                FROM public.cash_movements cm
                WHERE cm.session_id = cs.id AND cm.movement_type = 'ingreso' AND cm.payment_method IN ('nequi', 'llave_bre')
            ),
            'credit_total', (
                SELECT COALESCE(SUM(s.total), 0)
                FROM public.sales s
                WHERE s.store_id = cs.store_id
                  AND s.payment_method = 'fiado'
                  AND s.is_voided = FALSE
                  AND s.created_at >= cs.opened_at
                  AND s.created_at <= COALESCE(cs.closed_at, NOW())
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

REVOKE ALL ON FUNCTION public.get_history_caja(UUID, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_history_caja(UUID, DATE, DATE) TO authenticated, service_role;
