-- ============================================================================
-- Hardening de privilegios en public.stores y validación obligatoria de
-- p_store_id + assert_store_access en public.rpc_log_security_event
-- ============================================================================
BEGIN;

-- 1. Restringir privilegios directos sobre public.stores
-- Nota: Se mantiene SELECT para anon mientras checkSupabaseConnection() consulte
-- stores (protegido por RLS stores_select_own -> 0 filas para sesiones anónimas).
-- Se mantiene UPDATE únicamente sobre crypto_salt para authenticated (auth.ts).
REVOKE INSERT, UPDATE, DELETE ON TABLE public.stores FROM anon;
GRANT SELECT ON TABLE public.stores TO anon;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.stores FROM authenticated;
GRANT SELECT ON TABLE public.stores TO authenticated;
GRANT UPDATE (crypto_salt) ON TABLE public.stores TO authenticated;

DROP POLICY IF EXISTS stores_insert_auth ON public.stores;

-- 2. Exigir p_store_id NOT NULL y assert_store_access en rpc_log_security_event
CREATE OR REPLACE FUNCTION public.rpc_log_security_event(
    p_event_type TEXT,
    p_store_id UUID DEFAULT NULL::uuid,
    p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_event TEXT := UPPER(TRIM(COALESCE(p_event_type, '')));
    v_employee_id UUID;
    v_actor_name TEXT := 'Sistema';
    v_actor_role TEXT := 'employee';
    v_snap RECORD;
    v_ip TEXT;
    v_user_agent TEXT;
    v_headers JSONB;
    v_severity TEXT;
BEGIN
    IF p_store_id IS NULL THEN
        RAISE EXCEPTION 'STORE_ID_REQUIRED: p_store_id es obligatorio para registrar eventos de seguridad.'
            USING ERRCODE = '22023';
    END IF;

    IF v_event NOT IN (
        'LOGIN_SUCCESS', 'LOGIN_FAILED', 'PIN_CHANGE', 'UNAUTHORIZED_ACCESS',
        'UNAUTHORIZED_SHIFT_CLOSE', 'CASH_DISCREPANCY_ALERT', 'CASH_DISCREPANCY',
        'FORCED_CLOSE_24H', 'FORCED_CLOSE_NO_COUNT', 'ADMIN_FORCED_CLOSE_NO_COUNT',
        'FORCE_SALE', 'SESSION_EXPIRED', 'ROLE_CHANGE', 'EMPLOYEE_DEACTIVATED',
        'DEVICE_ACCESS_APPROVE', 'DEVICE_ACCESS_REJECT', 'DEVICE_ACCESS_REVOKE',
        'CONCURRENT_MUTATION_BLOCKED', 'INVENTORY_COUNT_ADJUSTMENT',
        'BUSINESS_CONSUMPTION', 'PERSONAL_WITHDRAWAL', 'REFUND_MERMA',
        'SALE_VOIDED', 'CORRECTION', 'TRANSACTION_CORRECTION'
    ) THEN
        RAISE EXCEPTION 'INVALID_SECURITY_EVENT_TYPE: Evento de seguridad (%) no reconocido.', p_event_type
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.assert_store_access(p_store_id);

    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(p_store_id);
    v_actor_name := COALESCE(NULLIF(TRIM(v_snap.actor_name), ''), 'Sistema');
    v_actor_role := COALESCE(NULLIF(TRIM(v_snap.actor_role), ''), 'employee');

    SELECT e.id INTO v_employee_id
    FROM public.employees e
    WHERE e.id = v_snap.actor_id AND e.store_id = p_store_id
    LIMIT 1;

    BEGIN
        v_headers := NULLIF(current_setting('request.headers', true), '')::jsonb;
        v_ip := v_headers->>'x-forwarded-for';
        v_user_agent := v_headers->>'user-agent';
    EXCEPTION WHEN invalid_text_representation THEN
        v_ip := NULL;
        v_user_agent := NULL;
    END;

    v_severity := COALESCE(
        NULLIF(LOWER(TRIM(COALESCE(p_metadata->>'severity', ''))), ''),
        CASE
            WHEN v_event IN (
                'UNAUTHORIZED_ACCESS', 'UNAUTHORIZED_SHIFT_CLOSE', 'CASH_DISCREPANCY_ALERT',
                'FORCED_CLOSE_NO_COUNT', 'ADMIN_FORCED_CLOSE_NO_COUNT', 'CONCURRENT_MUTATION_BLOCKED'
            ) THEN 'critical'
            WHEN v_event IN (
                'LOGIN_FAILED', 'FORCE_SALE', 'FORCED_CLOSE_24H', 'CASH_DISCREPANCY',
                'INVENTORY_COUNT_ADJUSTMENT', 'REFUND_MERMA', 'SALE_VOIDED', 'CORRECTION', 'TRANSACTION_CORRECTION'
            ) THEN 'warning'
            ELSE 'info'
        END
    );

    INSERT INTO public.audit_seguridad (
        actor_id, actor_name, actor_role, store_id, event_type, ip_address, user_agent, metadata
    ) VALUES (
        v_employee_id,
        v_actor_name,
        v_actor_role,
        p_store_id,
        v_event,
        v_ip,
        v_user_agent,
        COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('severity', v_severity)
    );

    INSERT INTO public.audit_logs (
        actor_id, actor_name, actor_role, store_id, event_type, resource_id, metadata, severity
    ) VALUES (
        v_employee_id,
        v_actor_name,
        v_actor_role,
        p_store_id,
        v_event,
        COALESCE(p_metadata->>'resource_id', p_metadata->>'session_id', p_metadata->>'permission_key', p_store_id::text),
        COALESCE(p_metadata, '{}'::jsonb),
        v_severity
    );

    IF v_event = 'UNAUTHORIZED_SHIFT_CLOSE' THEN
        INSERT INTO public.notifications (
            store_id, type, title, message, audience, is_read, metadata
        ) VALUES (
            p_store_id,
            'security',
            'Intento Bloqueado de Cierre de Caja',
            format('%s intentó cerrar un turno abierto por otro usuario.', COALESCE(v_actor_name, 'Un colaborador')),
            'admin',
            false,
            jsonb_build_object(
                'event_type', 'UNAUTHORIZED_SHIFT_CLOSE',
                'session_id', p_metadata->>'session_id',
                'actor_name', v_actor_name,
                'actor_role', v_actor_role
            ) || COALESCE(p_metadata, '{}'::jsonb)
        );
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_log_security_event(TEXT, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_log_security_event(TEXT, UUID, JSONB) TO authenticated, service_role;

COMMIT;
