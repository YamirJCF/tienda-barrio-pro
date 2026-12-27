-- Guard de autoridad en servidor para reembolsos según modo de venta (is_weighable)
-- 1. Productos Valor/Peso (is_weighable = true): solo devolución total del remanente.
-- 2. Productos Unidad (is_weighable = false): solo cantidad entera.

CREATE OR REPLACE FUNCTION public.rpc_procesar_reembolso_item(p_sale_item_id uuid, p_quantity numeric, p_refund_channel text, p_original_channel text, p_reason text, p_is_merma boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_item RECORD;
    v_sale RECORD;
    v_product RECORD;
    v_session RECORD;
    v_snap RECORD;
    v_emp_fk_id UUID;
    v_refund_chan TEXT := LOWER(TRIM(COALESCE(p_refund_channel, '')));
    v_orig_chan TEXT := LOWER(TRIM(COALESCE(p_original_channel, '')));
    v_clean_reason TEXT := TRIM(COALESCE(p_reason, ''));
    v_remaining_qty NUMERIC;
    v_refund_amount NUMERIC;
    v_ingresos NUMERIC := 0;
    v_egresos NUMERIC := 0;
    v_available NUMERIC := 0;
    v_cash_mov_id UUID;
    v_inv_mov_id UUID;
    v_cost_unit NUMERIC;
    v_new_stock NUMERIC;
BEGIN
    IF p_sale_item_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_ITEM: El ítem de venta es obligatorio.' USING ERRCODE = '22023';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'INVALID_QUANTITY: La cantidad a reembolsar debe ser mayor a cero.' USING ERRCODE = '22023';
    END IF;

    IF v_refund_chan NOT IN ('efectivo', 'nequi', 'llave_bre') THEN
        RAISE EXCEPTION 'INVALID_REFUND_CHANNEL: Canal de egreso (%) no válido. Use efectivo, nequi o llave_bre.', p_refund_channel
            USING ERRCODE = '22023';
    END IF;

    IF v_orig_chan NOT IN ('efectivo', 'nequi', 'llave_bre', 'fiado', 'transferencia') THEN
        RAISE EXCEPTION 'INVALID_ORIGINAL_CHANNEL: Canal original (%) no reconocido.', p_original_channel
            USING ERRCODE = '22023';
    END IF;

    IF LENGTH(v_clean_reason) < 5 THEN
        RAISE EXCEPTION 'EMPTY_REASON: El motivo del reembolso debe tener al menos 5 caracteres.' USING ERRCODE = '22023';
    END IF;

    SELECT si.*
    INTO v_item
    FROM public.sale_items si
    WHERE si.id = p_sale_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SALE_ITEM_NOT_FOUND: El ítem de venta (%) no existe.', p_sale_item_id USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_sale
    FROM public.sales
    WHERE id = v_item.sale_id
    FOR UPDATE;

    PERFORM public.assert_store_access(v_sale.store_id);
    PERFORM public.assert_employee_permission(v_sale.store_id, 'canManageRefunds');

    IF v_sale.is_voided THEN
        RAISE EXCEPTION 'SALE_ALREADY_VOIDED: No se pueden reembolsar ítems de una venta anulada.'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_sale.payment_method = 'consumo_personal' THEN
        RAISE EXCEPTION 'CONSUMO_PERSONAL_NO_REFUND: Un retiro personal ($0) no admite reembolso monetario.'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    v_remaining_qty := COALESCE(v_item.quantity, 0) - COALESCE(v_item.refunded_quantity, 0);
    IF p_quantity > v_remaining_qty THEN
        RAISE EXCEPTION 'QUANTITY_EXCEEDED: Cantidad solicitada (%) excede el remanente reembolsable (%) de la venta #%s.',
            p_quantity, v_remaining_qty, v_sale.ticket_number
            USING ERRCODE = 'P0001';
    END IF;

    -- Regla de negocio: productos Valor/Peso (is_weighable = true) solo admiten devolucion total del remanente;
    -- productos por unidad (is_weighable = false) solo admiten cantidades enteras.
    IF COALESCE(v_product.is_weighable, FALSE) THEN
        IF p_quantity <> v_remaining_qty THEN
            RAISE EXCEPTION 'WEIGHABLE_FULL_REFUND_ONLY: Los productos vendidos por peso solo admiten devolución total del remanente (%).',
                v_remaining_qty
                USING ERRCODE = '22023';
        END IF;
    ELSE
        IF p_quantity <> TRUNC(p_quantity) THEN
            RAISE EXCEPTION 'UNIT_INTEGER_QUANTITY_REQUIRED: Los productos por unidad requieren una cantidad entera a reembolsar.'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    -- Autoridad financiera inmutable en servidor
    v_refund_amount := ROUND((COALESCE(v_item.subtotal, 0) / NULLIF(v_item.quantity, 0)) * p_quantity, 0);
    IF COALESCE(v_refund_amount, 0) <= 0 THEN
        v_refund_amount := ROUND(COALESCE(v_item.unit_price, v_product.price, 0) * p_quantity, 0);
    END IF;
    IF COALESCE(v_refund_amount, 0) <= 0 THEN
        RAISE EXCEPTION 'INVALID_REFUND_AMOUNT: No se pudo calcular un monto positivo de reembolso.'
            USING ERRCODE = 'P0001';
    END IF;

    -- Verificar caja abierta vigente (<24h)
    SELECT * INTO v_session
    FROM public.cash_sessions
    WHERE store_id = v_sale.store_id
      AND status = 'open'
    ORDER BY opened_at DESC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NO_OPEN_CASH_SESSION: Debe existir una sesión de caja abierta para procesar reembolsos.'
            USING ERRCODE = 'P0001';
    END IF;

    IF (NOW() - v_session.opened_at) > INTERVAL '24 hours' THEN
        RAISE EXCEPTION 'SHIFT_EXPIRED_24H: El turno abierto superó 24 horas y debe cerrarse antes de continuar.'
            USING ERRCODE = 'P0001';
    END IF;

    -- Verificar liquidez exacta por canal sin compensación cruzada (POL-FIN-02)
    SELECT COALESCE(SUM(amount), 0) INTO v_ingresos
    FROM public.cash_movements
    WHERE session_id = v_session.id
      AND movement_type = 'ingreso'
      AND payment_method = v_refund_chan;

    SELECT COALESCE(SUM(amount), 0) INTO v_egresos
    FROM public.cash_movements
    WHERE session_id = v_session.id
      AND movement_type IN ('gasto', 'pago_proveedor', 'reembolso')
      AND payment_method = v_refund_chan;

    v_available := (CASE WHEN v_refund_chan = 'efectivo' THEN COALESCE(v_session.opening_balance, 0) ELSE 0 END)
                   + v_ingresos - v_egresos;

    IF v_refund_amount > v_available THEN
        RAISE EXCEPTION 'INSUFFICIENT_FUNDS_IN_CHANNEL: Fondos insuficientes en % (Disponible: $%, Requerido: $%).',
            v_refund_chan, v_available, v_refund_amount
            USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(v_sale.store_id);
    SELECT e.id INTO v_emp_fk_id
    FROM public.employees e
    WHERE e.id = COALESCE(public.get_employee_id_from_session(), v_snap.actor_id)
      AND e.store_id = v_sale.store_id
    LIMIT 1;

    -- 1. Registrar egreso de reembolso en cash_movements
    INSERT INTO public.cash_movements (
        session_id, movement_type, amount, description, sale_id, payment_method, category,
        actor_id, actor_name, actor_role
    ) VALUES (
        v_session.id,
        'reembolso',
        v_refund_amount,
        '[REEMBOLSO' || CASE WHEN COALESCE(p_is_merma, false) THEN '-MERMA' ELSE '' END || '] #'
            || v_sale.ticket_number || ' · CanalOrig:' || v_orig_chan || ' · ' || v_clean_reason,
        v_sale.id,
        v_refund_chan,
        CASE WHEN COALESCE(p_is_merma, false) THEN 'reembolso_merma' ELSE 'reembolso' END,
        v_emp_fk_id,
        v_snap.actor_name,
        v_snap.actor_role
    ) RETURNING id INTO v_cash_mov_id;

    -- 2. Acumular cantidad reembolsada sobre el ítem vendido
    UPDATE public.sale_items
    SET refunded_quantity = COALESCE(refunded_quantity, 0) + p_quantity
    WHERE id = p_sale_item_id;

    -- 3. Bifurcación física: "merma" vs devolución vendible
    v_cost_unit := COALESCE(NULLIF(v_item.unit_cost, 0), v_product.cost_price, 0);

    IF COALESCE(p_is_merma, false) IS TRUE THEN
        -- Producto dañado / no apto: NO reingresa a stock ni lotes; asienta directo a merma en P&L
        INSERT INTO public.inventory_movements (
            product_id, movement_type, quantity, reason, created_by,
            actor_name, actor_role, unit_cost, session_id
        ) VALUES (
            v_item.product_id,
            'merma',
            p_quantity,
            '[REEMBOLSO-MERMA] #' || v_sale.ticket_number || ' [ITEM:' || p_sale_item_id::text || '] ' || v_clean_reason,
            v_emp_fk_id,
            v_snap.actor_name,
            v_snap.actor_role,
            v_cost_unit,
            v_session.id
        ) RETURNING id INTO v_inv_mov_id;

        INSERT INTO public.notifications (
            store_id, type, title, message, audience, is_read, metadata
        ) VALUES (
            v_sale.store_id,
            'finance',
            'Reembolso Asentado como Merma',
            format('%s reembolsó $%s por %s unid. dañadas de "%s" (Ticket #%s).',
                v_snap.actor_name, v_refund_amount, p_quantity, v_product.name, v_sale.ticket_number),
            'admin',
            false,
            jsonb_build_object(
                'event_type', 'REFUND_MERMA',
                'sale_id', v_sale.id,
                'sale_item_id', p_sale_item_id,
                'product_id', v_item.product_id,
                'amount_refunded', v_refund_amount,
                'cost_loss', ROUND(p_quantity * v_cost_unit, 2),
                'actor_name', v_snap.actor_name
            )
        );
    ELSE
        -- Devolución apta para reventa: reingresa nueva capa FIFO vendible
        INSERT INTO public.inventory_movements (
            product_id, movement_type, quantity, reason, created_by,
            actor_name, actor_role, unit_cost, reference_sale_price, session_id
        ) VALUES (
            v_item.product_id,
            'devolucion',
            p_quantity,
            '[REEMBOLSO] #' || v_sale.ticket_number || ' [ITEM:' || p_sale_item_id::text || '] ' || v_clean_reason,
            v_emp_fk_id,
            v_snap.actor_name,
            v_snap.actor_role,
            v_cost_unit,
            COALESCE(v_item.unit_price, v_product.price, 0),
            v_session.id
        ) RETURNING id INTO v_inv_mov_id;
    END IF;

    SELECT current_stock INTO v_new_stock FROM public.products WHERE id = v_item.product_id;

    RETURN jsonb_build_object(
        'success', true,
        'data', jsonb_build_object(
            'cash_movement_id', v_cash_mov_id,
            'inventory_movement_id', v_inv_mov_id,
            'sale_id', v_sale.id,
            'sale_item_id', p_sale_item_id,
            'ticket_number', v_sale.ticket_number,
            'amount_refunded', v_refund_amount,
            'quantity_refunded', p_quantity,
            'refund_channel', v_refund_chan,
            'original_channel', v_orig_chan,
            'is_merma', COALESCE(p_is_merma, false),
            'new_stock', v_new_stock,
            'actor_name', v_snap.actor_name,
            'actor_role', v_snap.actor_role
        )
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_procesar_reembolso_item(uuid, numeric, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_procesar_reembolso_item(uuid, numeric, text, text, text, boolean) TO authenticated, service_role;
