-- =============================================================================
-- Fix: preservar v_supplier_clean cuando el proveedor no existe (NOT FOUND)
-- en public.rpc_crear_factura_proveedor (hallazgo detectado por test caja negra)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rpc_crear_factura_proveedor(
    p_store_id uuid,
    p_supplier_id uuid DEFAULT NULL::uuid,
    p_supplier_name text DEFAULT NULL::text,
    p_total_amount numeric DEFAULT NULL::numeric,
    p_due_date date DEFAULT NULL::date,
    p_invoice_number text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_supplier_clean TEXT;
    v_existing_name TEXT;
    v_supplier_id UUID;
    v_invoice RECORD;
    v_ref_clean TEXT := NULLIF(TRIM(COALESCE(p_invoice_number, '')), '');
    v_today DATE := (now() AT TIME ZONE 'America/Bogota')::date;
BEGIN
    PERFORM public.assert_store_access(p_store_id);
    PERFORM public.assert_store_admin(p_store_id);

    IF p_total_amount IS NULL OR p_total_amount <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT: El valor total de la factura debe ser mayor a cero.'
            USING ERRCODE = '22023';
    END IF;

    IF p_supplier_id IS NOT NULL THEN
        SELECT id, name
        INTO v_supplier_id, v_supplier_clean
        FROM public.suppliers
        WHERE id = p_supplier_id
          AND store_id = p_store_id
        LIMIT 1;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'SUPPLIER_NOT_FOUND: El proveedor seleccionado no existe en esta tienda.'
                USING ERRCODE = 'P0002';
        END IF;
    ELSE
        v_supplier_clean := initcap(regexp_replace(trim(COALESCE(p_supplier_name, '')), '\s+', ' ', 'g'));
        IF length(v_supplier_clean) < 2 THEN
            RAISE EXCEPTION 'INVALID_SUPPLIER_NAME: El nombre del proveedor es obligatorio (mínimo 2 caracteres).'
                USING ERRCODE = '22023';
        END IF;

        SELECT id, name
        INTO v_supplier_id, v_existing_name
        FROM public.suppliers
        WHERE store_id = p_store_id
          AND LOWER(TRIM(name)) = LOWER(v_supplier_clean)
        LIMIT 1;

        IF FOUND THEN
            v_supplier_clean := v_existing_name;
        ELSE
            INSERT INTO public.suppliers (store_id, name, frequency_days, lead_time_days, is_default)
            VALUES (p_store_id, v_supplier_clean, 15, 1, false)
            RETURNING id, name INTO v_supplier_id, v_supplier_clean;
        END IF;
    END IF;

    INSERT INTO public.supplier_invoices (
        store_id, supplier_id, total_amount, amount_paid, due_date, invoice_number
    ) VALUES (
        p_store_id, v_supplier_id, p_total_amount, 0, p_due_date, v_ref_clean
    ) RETURNING * INTO v_invoice;

    RETURN jsonb_build_object(
        'success', true,
        'data', jsonb_build_object(
            'invoice', jsonb_build_object(
                'id', v_invoice.id,
                'store_id', v_invoice.store_id,
                'supplier_id', v_invoice.supplier_id,
                'supplier', jsonb_build_object('id', v_supplier_id, 'name', v_supplier_clean),
                'invoice_number', v_invoice.invoice_number,
                'total_amount', v_invoice.total_amount,
                'amount_paid', v_invoice.amount_paid,
                'pending_balance', GREATEST(0, v_invoice.total_amount - v_invoice.amount_paid),
                'due_date', v_invoice.due_date,
                'status', CASE
                    WHEN v_invoice.due_date IS NOT NULL AND v_invoice.due_date < v_today THEN 'vencida'
                    ELSE 'pendiente'
                END,
                'created_at', v_invoice.created_at
            )
        )
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_crear_factura_proveedor(uuid, uuid, text, numeric, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_crear_factura_proveedor(uuid, uuid, text, numeric, date, text) TO authenticated, service_role;
