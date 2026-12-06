-- ===========================================================================
-- Hardening P2-Lote 2: rpc_actualizar_producto_catalogo & rpc_soft_delete_product
-- 1. Elimina fallos silenciosos { success: false } en rpc_actualizar_producto_catalogo
-- 2. Activa escudo optimista p_expected_old_cost y valida bordes p_cost / p_min_stock / is_active
-- 3. Impide doble soft-delete (ALREADY_DELETED) en rpc_soft_delete_product
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.rpc_actualizar_producto_catalogo(
    p_product_id uuid,
    p_name text,
    p_price numeric,
    p_expected_old_price numeric,
    p_expected_name text,
    p_cost numeric DEFAULT NULL::numeric,
    p_min_stock numeric DEFAULT 0,
    p_plu text DEFAULT NULL::text,
    p_category text DEFAULT NULL::text,
    p_expected_old_cost numeric DEFAULT NULL::numeric,
    p_brand text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID := COALESCE(public.get_employee_id_from_session(), auth.uid());
    v_employee_id UUID;
    v_snap RECORD;
    v_store_id UUID;
    v_current_name TEXT;
    v_current_price NUMERIC;
    v_current_cost NUMERIC;
    v_current_min_stock NUMERIC;
    v_current_plu TEXT;
    v_current_category TEXT;
    v_is_active BOOLEAN;
    v_last_price_change TIMESTAMPTZ;
    v_last_my_change TIMESTAMPTZ;
BEGIN
    IF p_product_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_PARAMS: p_product_id es obligatorio.'
            USING ERRCODE = '22023';
    END IF;

    IF p_name IS NULL OR length(trim(p_name)) < 2 THEN
        RAISE EXCEPTION 'INVALID_NAME: El nombre debe tener al menos 2 caracteres.'
            USING ERRCODE = '22023';
    END IF;

    IF p_price IS NULL OR p_price < 50 THEN
        RAISE EXCEPTION 'INVALID_PRICE: El precio debe ser mayor o igual a $50 COP.'
            USING ERRCODE = '22023';
    END IF;

    IF p_cost IS NOT NULL AND p_cost < 0 THEN
        RAISE EXCEPTION 'INVALID_COST: El costo no puede ser negativo.'
            USING ERRCODE = '22023';
    END IF;

    IF p_min_stock IS NOT NULL AND p_min_stock < 0 THEN
        RAISE EXCEPTION 'INVALID_MIN_STOCK: El stock mínimo no puede ser negativo.'
            USING ERRCODE = '22023';
    END IF;

    IF p_expected_old_price IS NULL OR p_expected_name IS NULL THEN
        RAISE EXCEPTION 'MISSING_SNAPSHOT_SEAL: El sello de estado base (Escudo 2) es obligatorio.'
            USING ERRCODE = '22023';
    END IF;

    SELECT store_id, name, price, cost_price, min_stock, plu, category, is_active
    INTO v_store_id, v_current_name, v_current_price, v_current_cost, v_current_min_stock, v_current_plu, v_current_category, v_is_active
    FROM public.products
    WHERE id = p_product_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PRODUCT_NOT_FOUND: El producto especificado (%) no existe.', p_product_id
            USING ERRCODE = 'P0002';
    END IF;

    PERFORM public.assert_store_access(v_store_id);
    PERFORM public.assert_employee_permission(v_store_id, 'canManageInventory');

    IF NOT COALESCE(v_is_active, false) THEN
        RAISE EXCEPTION 'PRODUCT_INACTIVE: No se puede editar un producto inactivo (%).', p_product_id
            USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(v_store_id);
    SELECT id INTO v_employee_id
    FROM public.employees
    WHERE id = COALESCE(public.get_employee_id_from_session(), v_snap.actor_id, v_user_id)
      AND store_id = v_store_id
      AND is_active = true
    LIMIT 1;

    IF (p_price IS DISTINCT FROM v_current_price) OR (p_cost IS DISTINCT FROM v_current_cost) THEN
        SELECT max(created_at) INTO v_last_price_change
        FROM public.audit_precios
        WHERE product_id = p_product_id;

        IF v_last_price_change IS NOT NULL AND (now() - v_last_price_change) < interval '3 seconds' THEN
            RAISE EXCEPTION 'MUTATION_COOLDOWN_ACTIVE: Operación bloqueada temporalmente por cooldown de seguridad (3 segundos).'
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF (v_current_price IS DISTINCT FROM p_expected_old_price)
       OR (v_current_name IS DISTINCT FROM trim(p_expected_name))
       OR (p_expected_old_cost IS NOT NULL AND v_current_cost IS DISTINCT FROM p_expected_old_cost) THEN
        IF (v_current_price = p_price)
           AND (v_current_name = trim(p_name))
           AND (p_cost IS NOT DISTINCT FROM v_current_cost) THEN
            SELECT max(created_at) INTO v_last_my_change
            FROM public.audit_precios
            WHERE product_id = p_product_id
              AND (changed_by = v_employee_id OR (changed_by IS NULL AND v_employee_id IS NULL));

            IF v_last_my_change IS NOT NULL AND (now() - v_last_my_change) < interval '10 seconds' THEN
                RETURN jsonb_build_object(
                    'success', true,
                    'code', 'ALREADY_APPLIED_IDEMPOTENT',
                    'message', 'Actualización ya aplicada en reintento previo.'
                );
            END IF;
        END IF;

        RAISE EXCEPTION 'CONCURRENT_MUTATION_BLOCKED: Operación bloqueada. El producto fue modificado concurrentemente desde otro dispositivo.'
            USING ERRCODE = 'P0001';
    END IF;

    IF p_plu IS NOT NULL AND trim(p_plu) != '' AND (v_current_plu IS DISTINCT FROM trim(p_plu)) THEN
        IF EXISTS (
            SELECT 1 FROM public.products
            WHERE store_id = v_store_id
              AND plu = trim(p_plu)
              AND id != p_product_id
              AND is_active = true
        ) THEN
            RAISE EXCEPTION 'PLU_ALREADY_EXISTS: El código PLU ya se encuentra asignado a otro producto activo.'
                USING ERRCODE = '23505';
        END IF;
    END IF;

    UPDATE public.products
    SET name = trim(p_name),
        price = p_price,
        cost_price = p_cost,
        min_stock = COALESCE(p_min_stock, 0),
        plu = NULLIF(trim(p_plu), ''),
        category = NULLIF(trim(p_category), ''),
        brand = NULLIF(trim(p_brand), ''),
        updated_at = now()
    WHERE id = p_product_id;

    RETURN jsonb_build_object(
        'success', true,
        'data', jsonb_build_object(
            'product_id', p_product_id,
            'name', trim(p_name),
            'price', p_price,
            'cost_price', p_cost,
            'min_stock', COALESCE(p_min_stock, 0),
            'plu', NULLIF(trim(p_plu), ''),
            'category', NULLIF(trim(p_category), ''),
            'brand', NULLIF(trim(p_brand), '')
        )
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_actualizar_producto_catalogo(uuid, text, numeric, numeric, text, numeric, numeric, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_actualizar_producto_catalogo(uuid, text, numeric, numeric, text, numeric, numeric, text, text, numeric, text) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.rpc_soft_delete_product(p_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_current_stock NUMERIC;
    v_store_id UUID;
    v_product_name TEXT;
    v_is_active BOOLEAN;
    v_snap RECORD;
    v_emp_fk_id UUID;
BEGIN
    SELECT current_stock, store_id, name, is_active
    INTO v_current_stock, v_store_id, v_product_name, v_is_active
    FROM public.products
    WHERE id = p_product_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PRODUCT_NOT_FOUND: El producto especificado (%) no existe.', p_product_id
            USING ERRCODE = 'P0002';
    END IF;

    PERFORM public.assert_store_access(v_store_id);
    PERFORM public.assert_employee_permission(v_store_id, 'canManageInventory');

    IF NOT COALESCE(v_is_active, false) THEN
        RAISE EXCEPTION 'ALREADY_DELETED: El producto (%) ya se encuentra eliminado.', p_product_id
            USING ERRCODE = 'P0001';
    END IF;

    IF COALESCE(v_current_stock, 0) > 0 THEN
        RAISE EXCEPTION 'STOCK_REMAINING: El producto tiene existencias (%). Debe registrar un Ajuste de Salida o Merma antes de darlo de baja.', v_current_stock
            USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(v_store_id);
    SELECT e.id INTO v_emp_fk_id
    FROM public.employees e
    WHERE e.id = COALESCE(public.get_employee_id_from_session(), v_snap.actor_id)
      AND e.store_id = v_store_id
    LIMIT 1;

    UPDATE public.products
    SET is_active = false,
        plu = 'DEL-' || substr(id::text, 1, 8),
        name = CASE WHEN name LIKE '[ELIMINADO] %' THEN name ELSE '[ELIMINADO] ' || v_product_name END,
        updated_at = NOW()
    WHERE id = p_product_id;

    INSERT INTO public.audit_logs (
        store_id, actor_id, actor_name, actor_role, event_type, resource_id, metadata, severity
    ) VALUES (
        v_store_id,
        v_emp_fk_id,
        v_snap.actor_name,
        v_snap.actor_role,
        'PRODUCT_SOFT_DELETED',
        p_product_id::text,
        jsonb_build_object('product_name', v_product_name),
        'warning'
    );

    RETURN jsonb_build_object(
        'success', true,
        'data', jsonb_build_object(
            'product_id', p_product_id,
            'is_active', false,
            'status', 'deleted',
            'actor_name', v_snap.actor_name
        )
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_soft_delete_product(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_soft_delete_product(uuid) TO authenticated, service_role;
