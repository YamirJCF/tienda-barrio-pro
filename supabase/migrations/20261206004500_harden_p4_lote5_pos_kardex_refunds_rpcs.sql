-- =============================================================================
-- Migration: Harden P4-Lote 5 POS, Kardex & Refunds RPCs
-- =============================================================================
-- 1. buscar_producto_pos: valida p_limit <= 0 o p_offset < 0 con
--    INVALID_PAGINATION (22023), conservando COALESCE(p_limit, 10) con tope 50
--    y COALESCE(p_offset, 0).
-- 2. get_inventory_kardex: valida p_start_date > p_end_date (INVALID_DATE_RANGE
--    / 22023), valida paginación (INVALID_PAGINATION / 22023) y refuerza
--    LEFT JOIN employees / suppliers con store_id = v_store_id.
-- 3. rpc_buscar_ventas_para_reembolso: valida p_limit <= 0 (INVALID_PAGINATION
--    / 22023) y refuerza JOIN products con AND p.store_id = p_store_id.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.buscar_producto_pos(
    p_store_id uuid,
    p_term text,
    p_limit integer DEFAULT 10,
    p_offset integer DEFAULT 0,
    p_include_zero_stock boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_clean_term TEXT := TRIM(p_term);
    v_is_numeric BOOLEAN;
    v_exact RECORD;
    v_results JSONB;
    v_count INTEGER;
    v_limit INTEGER;
    v_offset INTEGER;
BEGIN
    PERFORM public.assert_store_access(p_store_id);

    IF (p_limit IS NOT NULL AND p_limit <= 0) OR (p_offset IS NOT NULL AND p_offset < 0) THEN
        RAISE EXCEPTION 'INVALID_PAGINATION: p_limit debe ser mayor a 0 y p_offset mayor o igual a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_limit := LEAST(COALESCE(p_limit, 10), 50);
    v_offset := COALESCE(p_offset, 0);

    IF v_clean_term IS NULL OR LENGTH(v_clean_term) = 0 THEN
        RETURN jsonb_build_object('data', '[]'::jsonb, 'count', 0, 'match_type', 'none');
    END IF;

    v_is_numeric := (v_clean_term ~ '^[0-9]+$');

    SELECT id, name, plu, price, current_stock, measurement_unit, is_weighable
    INTO v_exact
    FROM public.products
    WHERE store_id = p_store_id
      AND is_active = true
      AND plu = v_clean_term
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'data', jsonb_build_array(jsonb_build_object(
                'id', v_exact.id,
                'name', v_exact.name,
                'plu', v_exact.plu,
                'price', v_exact.price,
                'current_stock', v_exact.current_stock,
                'measurement_unit', v_exact.measurement_unit,
                'is_weighable', v_exact.is_weighable
            )),
            'count', 1,
            'match_type', 'exact_plu'
        );
    END IF;

    IF v_is_numeric THEN
        RETURN jsonb_build_object('data', '[]'::jsonb, 'count', 0, 'match_type', 'not_found');
    END IF;

    IF LENGTH(v_clean_term) < 2 THEN
        RAISE EXCEPTION 'TERM_TOO_SHORT: Ingrese al menos 2 caracteres para buscar por nombre.'
            USING ERRCODE = '22023';
    END IF;

    SELECT COUNT(*) INTO v_count
    FROM public.products
    WHERE store_id = p_store_id
      AND is_active = true
      AND (COALESCE(p_include_zero_stock, false) = true OR current_stock > 0)
      AND name ILIKE ('%' || v_clean_term || '%');

    SELECT COALESCE(jsonb_agg(sub), '[]'::jsonb) INTO v_results
    FROM (
        SELECT id, name, plu, price, current_stock, measurement_unit, is_weighable
        FROM public.products
        WHERE store_id = p_store_id
          AND is_active = true
          AND (COALESCE(p_include_zero_stock, false) = true OR current_stock > 0)
          AND name ILIKE ('%' || v_clean_term || '%')
        ORDER BY name ASC
        LIMIT v_limit
        OFFSET v_offset
    ) sub;

    RETURN jsonb_build_object(
        'data', v_results,
        'count', v_count,
        'match_type', 'partial_name'
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.buscar_producto_pos(uuid, text, integer, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.buscar_producto_pos(uuid, text, integer, integer, boolean) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.get_inventory_kardex(
    p_product_id uuid,
    p_movement_type text DEFAULT NULL::text,
    p_actor_filter text DEFAULT NULL::text,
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
    v_store_id UUID;
    v_clean_type TEXT := NULLIF(LOWER(TRIM(COALESCE(p_movement_type, ''))), '');
    v_clean_actor TEXT := NULLIF(TRIM(COALESCE(p_actor_filter, '')), '');
    v_limit INT;
    v_offset INT;
    v_data JSONB;
    v_count INT;
    v_actors JSONB;
BEGIN
    SELECT store_id INTO v_store_id
    FROM public.products
    WHERE id = p_product_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PRODUCT_NOT_FOUND: El producto (%) no existe.', p_product_id USING ERRCODE = 'P0002';
    END IF;

    PERFORM public.assert_store_access(v_store_id);
    PERFORM public.assert_employee_permission(v_store_id, 'canManageInventory');

    IF p_start_date IS NOT NULL AND p_end_date IS NOT NULL AND p_start_date > p_end_date THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE: La fecha inicial no puede ser posterior a la fecha final.'
            USING ERRCODE = '22023';
    END IF;

    IF (p_limit IS NOT NULL AND p_limit <= 0) OR (p_offset IS NOT NULL AND p_offset < 0) THEN
        RAISE EXCEPTION 'INVALID_PAGINATION: p_limit debe ser mayor a 0 y p_offset mayor o igual a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_limit := LEAST(COALESCE(p_limit, 50), 200);
    v_offset := COALESCE(p_offset, 0);

    WITH scoped AS (
        SELECT
            im.id,
            im.product_id,
            im.movement_type,
            im.quantity,
            im.reason,
            im.unit_cost,
            im.reference_sale_price,
            im.created_by,
            COALESCE(NULLIF(TRIM(im.actor_name), ''), e.name, 'Administrador') AS actor_name,
            COALESCE(NULLIF(TRIM(im.actor_role), ''), CASE WHEN e.id IS NOT NULL THEN 'employee' ELSE 'owner' END) AS actor_role,
            im.supplier_id,
            s.name AS supplier_name,
            im.invoice_reference,
            im.session_id,
            im.beneficiary_employee_id,
            im.reversed_movement_id,
            EXISTS (
                SELECT 1 FROM public.inventory_movements rev
                WHERE rev.reversed_movement_id = im.id
            ) AS is_reversed,
            im.created_at
        FROM public.inventory_movements im
        LEFT JOIN public.employees e ON e.id = im.created_by AND e.store_id = v_store_id
        LEFT JOIN public.suppliers s ON s.id = im.supplier_id AND s.store_id = v_store_id
        WHERE im.product_id = p_product_id
          AND (
              v_clean_type IS NULL
              OR v_clean_type = 'all'
              OR LOWER(im.movement_type) = v_clean_type
          )
          AND (
              v_clean_actor IS NULL
              OR v_clean_actor = 'all'
              OR (v_clean_actor = 'admin' AND im.created_by IS NULL)
              OR im.created_by::text = v_clean_actor
          )
          AND (p_start_date IS NULL OR im.created_at >= p_start_date)
          AND (p_end_date IS NULL OR im.created_at <= p_end_date)
    )
    SELECT
        (SELECT COUNT(*)::int FROM scoped),
        COALESCE(
            (SELECT jsonb_agg(row_to_json(paged))
             FROM (
                 SELECT * FROM scoped
                 ORDER BY created_at DESC, id DESC
                 LIMIT v_limit OFFSET v_offset
             ) paged),
            '[]'::jsonb
        )
    INTO v_count, v_data;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object('actor_key', actor_key, 'actor_name', actor_name, 'actor_role', actor_role)
            ORDER BY actor_name ASC
        ),
        '[]'::jsonb
    )
    INTO v_actors
    FROM (
        SELECT DISTINCT
            COALESCE(im.created_by::text, 'admin') AS actor_key,
            COALESCE(NULLIF(TRIM(im.actor_name), ''), e.name, 'Administrador') AS actor_name,
            COALESCE(NULLIF(TRIM(im.actor_role), ''), CASE WHEN e.id IS NOT NULL THEN 'employee' ELSE 'owner' END) AS actor_role
        FROM public.inventory_movements im
        LEFT JOIN public.employees e ON e.id = im.created_by AND e.store_id = v_store_id
        WHERE im.product_id = p_product_id
    ) distinct_actors;

    RETURN jsonb_build_object(
        'success', true,
        'data', v_data,
        'count', v_count,
        'actors', v_actors
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_inventory_kardex(uuid, text, text, timestamp with time zone, timestamp with time zone, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_inventory_kardex(uuid, text, text, timestamp with time zone, timestamp with time zone, integer, integer) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.rpc_buscar_ventas_para_reembolso(
    p_store_id uuid,
    p_query text DEFAULT NULL::text,
    p_limit integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_clean TEXT := TRIM(COALESCE(p_query, ''));
    v_is_num BOOLEAN := (v_clean ~ '^[0-9]+$');
    v_lim INT;
    v_data JSONB;
BEGIN
    PERFORM public.assert_store_access(p_store_id);
    PERFORM public.assert_employee_permission(p_store_id, 'canManageRefunds');

    IF p_limit IS NOT NULL AND p_limit <= 0 THEN
        RAISE EXCEPTION 'INVALID_PAGINATION: p_limit debe ser mayor a 0.'
            USING ERRCODE = '22023';
    END IF;

    v_lim := LEAST(COALESCE(p_limit, 20), 50);

    WITH matching_sales AS (
        SELECT s.id, s.ticket_number, s.created_at, s.total, s.payment_method,
               COALESCE(NULLIF(TRIM(s.actor_name), ''), 'Administrador') AS actor_name
        FROM public.sales s
        WHERE s.store_id = p_store_id
          AND s.is_voided = false
          AND s.payment_method <> 'consumo_personal'
          AND (
              v_clean = ''
              OR (v_is_num AND s.ticket_number::text = v_clean)
              OR EXISTS (
                  SELECT 1
                  FROM public.sale_items si
                  JOIN public.products p ON p.id = si.product_id AND p.store_id = p_store_id
                  WHERE si.sale_id = s.id
                    AND (
                        p.name ILIKE ('%' || v_clean || '%')
                        OR COALESCE(p.plu, '') ILIKE ('%' || v_clean || '%')
                    )
              )
          )
        ORDER BY s.created_at DESC
        LIMIT v_lim
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'sale_id', ms.id,
                'ticket_number', ms.ticket_number,
                'created_at', ms.created_at,
                'total', ms.total,
                'payment_method', ms.payment_method,
                'actor_name', ms.actor_name,
                'items', (
                    SELECT COALESCE(
                        jsonb_agg(
                            jsonb_build_object(
                                'sale_item_id', si.id,
                                'product_id', si.product_id,
                                'product_name', COALESCE(p.name, 'Producto'),
                                'plu', p.plu,
                                'current_stock', COALESCE(p.current_stock, 0),
                                'is_weighable', COALESCE(p.is_weighable, false),
                                'measurement_unit', p.measurement_unit,
                                'quantity', si.quantity,
                                'refunded_quantity', COALESCE(si.refunded_quantity, 0),
                                'remaining_quantity', GREATEST(0, si.quantity - COALESCE(si.refunded_quantity, 0)),
                                'unit_price', si.unit_price,
                                'subtotal', si.subtotal,
                                'fifo_batches', (
                                    SELECT COALESCE(
                                        jsonb_agg(
                                            jsonb_build_object(
                                                'batch_id', sib.batch_id,
                                                'quantity', sib.quantity_consumed,
                                                'unit_cost', COALESCE(sib.unit_cost, ib.cost_unit, 0),
                                                'created_at', COALESCE(ib.created_at, sib.created_at)
                                            )
                                            ORDER BY COALESCE(ib.created_at, sib.created_at) ASC, sib.id ASC
                                        ),
                                        '[]'::jsonb
                                    )
                                    FROM public.sale_item_batches sib
                                    LEFT JOIN public.inventory_batches ib ON ib.id = sib.batch_id
                                    WHERE sib.sale_item_id = si.id
                                )
                            )
                            ORDER BY si.created_at ASC
                        ),
                        '[]'::jsonb
                    )
                    FROM public.sale_items si
                    JOIN public.products p ON p.id = si.product_id AND p.store_id = p_store_id
                    WHERE si.sale_id = ms.id
                )
            )
            ORDER BY ms.created_at DESC
        ),
        '[]'::jsonb
    )
    INTO v_data
    FROM matching_sales ms;

    RETURN jsonb_build_object(
        'success', true,
        'data', v_data
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_buscar_ventas_para_reembolso(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_buscar_ventas_para_reembolso(uuid, text, integer) TO authenticated, service_role;
