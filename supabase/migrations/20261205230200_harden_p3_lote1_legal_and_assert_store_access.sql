-- =============================================================================
-- Migración: Endurecimiento P3-Lote 1 (Legal + Bug Transversal assert_store_access)
--   1. public.assert_store_access(uuid): rechaza p_store_id IS NULL y usa
--      IS DISTINCT FROM contra lógica trivaluada NULL + SET search_path = public, pg_temp.
--   2. public.assert_platform_owner(): SET search_path = public, auth, pg_temp.
--   3. public.rpc_obtener_documentos_legales_vigentes(): SET search_path = public, pg_temp,
--      REVOKE PUBLIC y GRANT anon, authenticated, service_role.
--   4. public.rpc_verificar_estado_legal_tienda(uuid): valida p_store_id IS NULL + pg_temp.
--   5. public.rpc_aceptar_version_legal_tienda(...): usa assert_store_admin(p_store_id)
--      (Regla 4) + valida p_store_id IS NULL + SET search_path = public, pg_temp.
--   6. public.rpc_publicar_version_legal(...): SET search_path = public, auth, pg_temp.
-- =============================================================================

-- 1. public.assert_store_access(uuid): eliminar bypass por lógica trivaluada NULL
CREATE OR REPLACE FUNCTION public.assert_store_access(p_store_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_current_store_id uuid := public.get_current_store_id();
BEGIN
    IF p_store_id IS NULL OR v_current_store_id IS NULL OR v_current_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'STORE_ACCESS_DENIED'
            USING ERRCODE = 'P0001',
                  HINT = 'El usuario no tiene acceso a esta tienda';
    END IF;
END;
$function$;

-- 2. public.assert_platform_owner(): fijar pg_temp en search_path
ALTER FUNCTION public.assert_platform_owner()
    SET search_path = public, auth, pg_temp;

-- 3. public.rpc_obtener_documentos_legales_vigentes(): fijar pg_temp y asegurar privilegios
ALTER FUNCTION public.rpc_obtener_documentos_legales_vigentes()
    SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.rpc_obtener_documentos_legales_vigentes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_obtener_documentos_legales_vigentes() TO anon, authenticated, service_role;

-- 4. public.rpc_verificar_estado_legal_tienda(uuid): defensa en profundidad p_store_id IS NULL + pg_temp
CREATE OR REPLACE FUNCTION public.rpc_verificar_estado_legal_tienda(p_store_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_has_open_cash boolean := false;
    v_pending_major jsonb := '[]'::jsonb;
    v_pending_minor jsonb := '[]'::jsonb;
    v_compliance_status text := 'up_to_date';
    v_doc_type text;
    v_active RECORD;
    v_has_accepted_active boolean;
    v_has_unaccepted_major boolean;
    v_item jsonb;
BEGIN
    IF p_store_id IS NULL THEN
        RAISE EXCEPTION 'STORE_ACCESS_DENIED: p_store_id es obligatorio.'
            USING ERRCODE = 'P0001';
    END IF;

    PERFORM public.assert_store_access(p_store_id);

    SELECT EXISTS (
        SELECT 1
        FROM public.cash_sessions cs
        WHERE cs.store_id = p_store_id
          AND cs.status = 'open'
    ) INTO v_has_open_cash;

    FOREACH v_doc_type IN ARRAY ARRAY['terms_of_service', 'privacy_policy'] LOOP
        SELECT id, document_type, version_code, change_level, change_summary, content, published_at
        INTO v_active
        FROM public.legal_document_versions
        WHERE document_type = v_doc_type AND is_active = true
        LIMIT 1;

        IF v_active.id IS NULL THEN
            CONTINUE;
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.store_legal_acceptances sla
            WHERE sla.store_id = p_store_id
              AND sla.version_id = v_active.id
        ) INTO v_has_accepted_active;

        IF v_has_accepted_active THEN
            CONTINUE;
        END IF;

        v_item := jsonb_build_object(
            'version_id', v_active.id,
            'document_type', v_active.document_type,
            'version_code', v_active.version_code,
            'change_level', v_active.change_level,
            'change_summary', v_active.change_summary,
            'content', v_active.content,
            'published_at', v_active.published_at
        );

        -- Bloqueante si la versión vigente es major o si existe una versión major intermedia aún no aceptada (RN-10 / RN-13)
        SELECT EXISTS (
            SELECT 1
            FROM public.legal_document_versions ldv
            WHERE ldv.document_type = v_doc_type
              AND ldv.change_level = 'major'
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.store_legal_acceptances sla
                  WHERE sla.store_id = p_store_id
                    AND sla.document_type = v_doc_type
                    AND sla.accepted_at >= ldv.published_at
              )
        ) INTO v_has_unaccepted_major;

        IF v_active.change_level = 'major' OR v_has_unaccepted_major THEN
            v_pending_major := v_pending_major || jsonb_build_array(v_item);
        ELSE
            v_pending_minor := v_pending_minor || jsonb_build_array(v_item);
        END IF;
    END LOOP;

    IF jsonb_array_length(v_pending_major) > 0 THEN
        v_compliance_status := 'requires_major_acceptance';
    ELSIF jsonb_array_length(v_pending_minor) > 0 THEN
        v_compliance_status := 'minor_notice_available';
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'data', jsonb_build_object(
            'store_id', p_store_id,
            'compliance_status', v_compliance_status,
            'has_open_cash_session', v_has_open_cash,
            'pending_major_documents', v_pending_major,
            'pending_minor_notices', v_pending_minor,
            'support_channel', jsonb_build_object(
                'contact', 'soporte@tiendabarriopro.co',
                'message', 'Canal oficial de atención para consultas legales o solicitud de cierre de cuenta (RN-12)'
            ),
            'checked_at', now()
        )
    );
END;
$function$;

-- 5. public.rpc_aceptar_version_legal_tienda: usar assert_store_admin(p_store_id) (Regla 4) + pg_temp
CREATE OR REPLACE FUNCTION public.rpc_aceptar_version_legal_tienda(
    p_store_id uuid,
    p_version_ids uuid[],
    p_origin_channel text DEFAULT 'web_login_gate'::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_ver_id uuid;
    v_ver RECORD;
    v_origin text := COALESCE(NULLIF(trim(p_origin_channel), ''), 'web_login_gate');
    v_ip text;
    v_user_agent text;
    v_acc_id uuid;
    v_acceptance_ids uuid[] := ARRAY[]::uuid[];
BEGIN
    IF p_store_id IS NULL THEN
        RAISE EXCEPTION 'STORE_ACCESS_DENIED: p_store_id es obligatorio.'
            USING ERRCODE = 'P0001';
    END IF;

    -- Regla 4: Aislamiento multi-tenant + Rol Admin centralizado
    PERFORM public.assert_store_admin(p_store_id);

    IF p_version_ids IS NULL OR COALESCE(array_length(p_version_ids, 1), 0) = 0 THEN
        RAISE EXCEPTION 'EMPTY_VERSION_LIST: Debe especificar al menos una versión legal vigente.'
            USING ERRCODE = '22023';
    END IF;

    v_ip := NULLIF(trim(
        CASE WHEN left(trim(COALESCE(current_setting('request.headers', true), '')), 1) = '{'
             THEN (current_setting('request.headers', true)::jsonb->>'x-forwarded-for')
             ELSE NULL END
    ), '');
    v_user_agent := NULLIF(trim(
        CASE WHEN left(trim(COALESCE(current_setting('request.headers', true), '')), 1) = '{'
             THEN (current_setting('request.headers', true)::jsonb->>'user-agent')
             ELSE NULL END
    ), '');

    FOREACH v_ver_id IN ARRAY p_version_ids LOOP
        SELECT id, document_type, version_code, is_active
        INTO v_ver
        FROM public.legal_document_versions
        WHERE id = v_ver_id
        FOR SHARE;

        IF NOT FOUND OR v_ver.is_active IS NOT TRUE THEN
            RAISE EXCEPTION 'LEGAL_VERSION_SUPERSEDED: La versión legal % ya no se encuentra vigente.', v_ver_id
                USING ERRCODE = 'P0001';
        END IF;

        INSERT INTO public.store_legal_acceptances (
            store_id,
            accepted_by,
            version_id,
            document_type,
            version_code,
            origin_channel,
            ip_address,
            user_agent
        ) VALUES (
            p_store_id,
            auth.uid(),
            v_ver.id,
            v_ver.document_type,
            v_ver.version_code,
            v_origin,
            v_ip,
            v_user_agent
        )
        ON CONFLICT (store_id, version_id) DO NOTHING
        RETURNING id INTO v_acc_id;

        IF v_acc_id IS NULL THEN
            SELECT id INTO v_acc_id
            FROM public.store_legal_acceptances
            WHERE store_id = p_store_id AND version_id = v_ver.id;
        END IF;

        v_acceptance_ids := array_append(v_acceptance_ids, v_acc_id);
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'data', jsonb_build_object(
            'store_id', p_store_id,
            'acceptance_ids', to_jsonb(v_acceptance_ids),
            'accepted_at', now()
        )
    );
END;
$function$;

-- 6. public.rpc_publicar_version_legal: fijar search_path = public, auth, pg_temp
ALTER FUNCTION public.rpc_publicar_version_legal(text, text, text, text, text)
    SET search_path = public, auth, pg_temp;
