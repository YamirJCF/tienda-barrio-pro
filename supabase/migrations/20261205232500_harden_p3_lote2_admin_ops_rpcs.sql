-- ============================================================================
-- Fase 2 (P3-Lote 2): Endurecimiento de RPCs Admin/Ops y assert_store_admin
-- ============================================================================
-- Cierra los 7 hallazgos detectados en P3-Lote 2:
--   1. public.rpc_get_system_config(): fija search_path = public, pg_temp,
--      valida catálogos no vacíos (SYSTEM_CONFIG_UNAVAILABLE / P0001),
--      revoca PUBLIC y otorga EXECUTE a anon, authenticated, service_role.
--   2. public.rpc_asignar_proveedor_masivo(): fija search_path = public, pg_temp,
--      valida p_supplier_id IS NOT NULL y que todos los IDs de p_product_ids
--      existan en products con store_id = p_store_id (PRODUCTS_NOT_FOUND_IN_STORE).
--   3. public.rpc_obtener_auditoria_evidence_hub(): fija search_path = public, pg_temp.
--   4. public.rpc_marcar_auditoria_revisada(): fija search_path = public, pg_temp.
--   5. public.rpc_actualizar_cliente(): fija search_path = public, pg_temp.
--   6. public.rpc_eliminar_cliente(): fija search_path = public, auth, pg_temp.
--   7. public.assert_store_admin(uuid): fija search_path = public, pg_temp y
--      mantiene rechazo explícito ante p_store_id IS NULL.
-- ============================================================================

-- 1. Helper de seguridad: assert_store_admin(uuid)
CREATE OR REPLACE FUNCTION public.assert_store_admin(p_store_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
    IF p_store_id IS NULL THEN
        RAISE EXCEPTION 'STORE_ACCESS_DENIED: p_store_id es obligatorio.'
            USING ERRCODE = '42501';
    END IF;

    PERFORM public.assert_store_access(p_store_id);

    IF public.is_store_admin(p_store_id) THEN
        RETURN;
    END IF;

    RAISE EXCEPTION 'ADMIN_ONLY_ACTION: Esta acción es exclusiva del Administrador.'
        USING ERRCODE = '42501';
END;
$function$;

-- 2. rpc_get_system_config()
CREATE OR REPLACE FUNCTION public.rpc_get_system_config()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_payment_methods jsonb;
    v_transaction_types jsonb;
BEGIN
    SELECT jsonb_agg(pm)
    INTO v_payment_methods
    FROM (
        SELECT code, name, requires_reference, allows_change, is_active
        FROM public.payment_methods
        WHERE is_active = true
        ORDER BY sort_order
    ) pm;

    SELECT jsonb_agg(tt)
    INTO v_transaction_types
    FROM (
        SELECT code, description, impact_stock, impact_cash
        FROM public.transaction_types
    ) tt;

    IF v_payment_methods IS NULL
       OR jsonb_array_length(v_payment_methods) = 0
       OR v_transaction_types IS NULL
       OR jsonb_array_length(v_transaction_types) = 0 THEN
        RAISE EXCEPTION 'SYSTEM_CONFIG_UNAVAILABLE: Catálogos globales del sistema no disponibles.'
            USING ERRCODE = 'P0001';
    END IF;

    RETURN jsonb_build_object(
        'payment_methods', v_payment_methods,
        'transaction_types', v_transaction_types,
        'server_timestamp', now()
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_get_system_config() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_system_config() TO anon, authenticated, service_role;

-- 3. rpc_asignar_proveedor_masivo(uuid, uuid, uuid[])
CREATE OR REPLACE FUNCTION public.rpc_asignar_proveedor_masivo(
    p_store_id uuid,
    p_supplier_id uuid,
    p_product_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_requested_count INTEGER;
    v_valid_count INTEGER;
    v_updated_count INTEGER;
BEGIN
    -- 1. Regla 4: Exclusividad Admin centralizada (owner | manager)
    PERFORM public.assert_store_admin(p_store_id);

    -- 2. Validar lista no vacía
    IF p_product_ids IS NULL OR cardinality(p_product_ids) = 0 THEN
        RAISE EXCEPTION 'La lista de productos no puede estar vacía (EMPTY_PRODUCT_LIST)'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT COUNT(DISTINCT pid)
    INTO v_requested_count
    FROM unnest(p_product_ids) AS pid
    WHERE pid IS NOT NULL;

    IF v_requested_count = 0 THEN
        RAISE EXCEPTION 'La lista de productos no puede estar vacía (EMPTY_PRODUCT_LIST)'
            USING ERRCODE = 'P0001';
    END IF;

    -- 3. Validar existencia del proveedor en la tienda
    IF p_supplier_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.suppliers
        WHERE id = p_supplier_id
          AND store_id = p_store_id
    ) THEN
        RAISE EXCEPTION 'Proveedor no encontrado en esta tienda (SUPPLIER_NOT_FOUND)'
            USING ERRCODE = 'P0001';
    END IF;

    -- 4. Validar pertenencia completa de todos los productos solicitados a p_store_id
    SELECT COUNT(*)
    INTO v_valid_count
    FROM public.products
    WHERE store_id = p_store_id
      AND id = ANY(p_product_ids);

    IF v_valid_count <> v_requested_count THEN
        RAISE EXCEPTION 'PRODUCTS_NOT_FOUND_IN_STORE: Uno o más productos no existen o no pertenecen a esta tienda.'
            USING ERRCODE = 'P0001';
    END IF;

    -- 5. Actualizar productos
    UPDATE public.products
    SET supplier_id = p_supplier_id,
        updated_at = NOW()
    WHERE store_id = p_store_id
      AND id = ANY(p_product_ids);

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'updated_count', v_updated_count
    );
END;
$function$;

-- 4. search_path con pg_temp para RPCs restantes de P3-Lote 2
ALTER FUNCTION public.rpc_obtener_auditoria_evidence_hub(
    uuid, text, text, text, timestamp with time zone, timestamp with time zone, integer, integer
) SET search_path = public, pg_temp;

ALTER FUNCTION public.rpc_marcar_auditoria_revisada(uuid, text)
    SET search_path = public, pg_temp;

ALTER FUNCTION public.rpc_actualizar_cliente(uuid, text, text, text, numeric)
    SET search_path = public, pg_temp;

ALTER FUNCTION public.rpc_eliminar_cliente(uuid)
    SET search_path = public, auth, pg_temp;
