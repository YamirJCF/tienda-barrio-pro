-- ===========================================================================
-- P2-Lote 1 Hardening & Bugfix: consume_stock_fifo & rpc_registrar_movimiento_inventario
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.consume_stock_fifo(
    p_product_id uuid,
    p_quantity_needed numeric
)
RETURNS TABLE(batch_id uuid, quantity_taken numeric, cost_unit numeric, sale_price numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_qty_left DECIMAL := p_quantity_needed;
    v_batch RECORD;
    v_take DECIMAL;
BEGIN
    IF p_quantity_needed IS NULL OR p_quantity_needed <= 0 THEN
        RAISE EXCEPTION 'INVALID_QUANTITY: La cantidad requerida debe ser mayor a cero.'
            USING ERRCODE = '22023';
    END IF;

    IF (SELECT current_stock FROM public.products WHERE id = p_product_id) < p_quantity_needed THEN
        RAISE EXCEPTION 'Stock insuficiente (FIFO Check)';
    END IF;

    FOR v_batch IN
        SELECT ib.id, ib.quantity_remaining, ib.cost_unit, ib.sale_price
        FROM public.inventory_batches ib
        WHERE ib.product_id = p_product_id AND ib.quantity_remaining > 0
        ORDER BY ib.created_at ASC
        FOR UPDATE
    LOOP
        IF v_qty_left <= 0 THEN EXIT; END IF;

        v_take := LEAST(v_qty_left, v_batch.quantity_remaining);

        UPDATE public.inventory_batches
        SET quantity_remaining = quantity_remaining - v_take
        WHERE id = v_batch.id;

        batch_id := v_batch.id;
        quantity_taken := v_take;
        cost_unit := v_batch.cost_unit;
        sale_price := v_batch.sale_price;
        RETURN NEXT;

        v_qty_left := v_qty_left - v_take;
    END LOOP;

    IF v_qty_left > 0 THEN
        RAISE EXCEPTION 'Inconsistencia de Inventario: Stock en Products no coincide con Lotes.';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_stock_fifo(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_stock_fifo(uuid, numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.rpc_registrar_movimiento_inventario(
    p_product_id uuid,
    p_movement_type text,
    p_quantity numeric,
    p_reason text DEFAULT NULL::text,
    p_supplier_id uuid DEFAULT NULL::uuid,
    p_payment_type text DEFAULT NULL::text,
    p_invoice_reference text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_store_id UUID;
    v_snap RECORD;
    v_emp_fk_id UUID;
BEGIN
    IF p_quantity IS NULL OR p_quantity = 0 THEN
        RAISE EXCEPTION 'INVALID_QUANTITY: La cantidad no puede ser cero o nula.'
            USING ERRCODE = '22023';
    END IF;

    IF p_movement_type IS NULL OR p_movement_type NOT IN ('salida', 'devolucion', 'merma', 'ajuste', 'CORRECCION_SISTEMA') THEN
        RAISE EXCEPTION 'INVALID_MOVEMENT_TYPE: Tipo de movimiento no válido para esta función (%).', p_movement_type
            USING ERRCODE = '22023';
    END IF;

    SELECT store_id INTO v_store_id
    FROM public.products
    WHERE id = p_product_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PRODUCT_NOT_FOUND: El producto (%) no existe.', p_product_id
            USING ERRCODE = 'P0002';
    END IF;

    PERFORM public.assert_store_access(v_store_id);
    PERFORM public.assert_employee_permission(v_store_id, 'canManageInventory');

    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(v_store_id);
    SELECT e.id INTO v_emp_fk_id
    FROM public.employees e
    WHERE e.id = COALESCE(public.get_employee_id_from_session(), v_snap.actor_id)
      AND e.store_id = v_store_id
    LIMIT 1;

    INSERT INTO public.inventory_movements (
        product_id, movement_type, quantity, reason, created_by,
        actor_name, actor_role, supplier_id, payment_type, invoice_reference
    ) VALUES (
        p_product_id, p_movement_type, p_quantity, p_reason, v_emp_fk_id,
        v_snap.actor_name, v_snap.actor_role, p_supplier_id, p_payment_type, p_invoice_reference
    );

    RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_registrar_movimiento_inventario(uuid, text, numeric, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_movimiento_inventario(uuid, text, numeric, text, uuid, text, text) TO authenticated, service_role;
