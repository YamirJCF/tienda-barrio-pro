-- ============================================================================
-- MIGRACIÓN: Endurecimiento P0 de SECURITY DEFINER y revocación de
--            privilegios residuales de PUBLIC/anon
-- Fecha: 2026-12-17
-- Referencias: PLAN_P0_SECURITY.md, ARQ-002 (POL-SEG-01, POL-SEG-02)
-- Aprobación LOCKFILE LF-001 (procesar_venta — únicamente SET search_path,
--   cuerpo intacto): aprobada por el Usuario en sesión 2026-12-17
--   ([LOCKFILE-APPROVED] en el commit).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Bloque 1 — Aislamiento multi-tenant en public.rpc_check_and_force_close_shifts()
-- Definición partida de 20261127204500_forced_close_mandatory_declaration.sql
-- (L11-L119), con filtro por public.get_current_store_id() para el rol autenticado.
-- Barrido global exclusivo de service_role/postgres sin auth.uid().
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_check_and_force_close_shifts()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    r RECORD;
    v_ingresos_efectivo NUMERIC;
    v_gastos_efectivo NUMERIC;
    v_expected_efectivo NUMERIC;
    v_emp_fk_id UUID;
    closed_count INT := 0;
    v_is_service_role BOOLEAN := (
        COALESCE(auth.role(), '') = 'service_role'
        OR (
            COALESCE(current_setting('role', true), '') IN ('', 'none', 'postgres', 'service_role')
            AND session_user IN ('postgres', 'service_role')
        )
    ) AND auth.uid() IS NULL;
    v_store_id UUID;
BEGIN
    IF NOT v_is_service_role THEN
        v_store_id := public.get_current_store_id();
        IF v_store_id IS NULL THEN
            RAISE EXCEPTION 'STORE_ACCESS_DENIED: No se pudo determinar la tienda activa del usuario autenticado.' USING ERRCODE = '42501';
        END IF;
    END IF;

    FOR r IN
        SELECT id, store_id, opened_by, opened_by_name, opened_by_role, opening_balance, opened_at
        FROM public.cash_sessions
        WHERE status = 'open'
          AND opened_at < (NOW() - INTERVAL '24 hours')
          AND (v_is_service_role OR store_id = v_store_id)
        FOR UPDATE
    LOOP
        SELECT COALESCE(SUM(amount), 0) INTO v_ingresos_efectivo
        FROM public.cash_movements
        WHERE session_id = r.id
          AND movement_type = 'ingreso'
          AND payment_method = 'efectivo';

        SELECT COALESCE(SUM(amount), 0) INTO v_gastos_efectivo
        FROM public.cash_movements
        WHERE session_id = r.id
          AND movement_type IN ('gasto', 'pago_proveedor', 'reembolso')
          AND payment_method = 'efectivo';

        v_expected_efectivo := COALESCE(r.opening_balance, 0) + v_ingresos_efectivo - v_gastos_efectivo;

        UPDATE public.cash_sessions
        SET status           = 'closed',
            forced_close     = true,
            expected_balance = v_expected_efectivo,
            actual_balance   = NULL,
            difference       = NULL,
            closed_at        = NOW()
        WHERE id = r.id;

        SELECT id INTO v_emp_fk_id FROM public.employees WHERE id = r.opened_by LIMIT 1;

        INSERT INTO public.audit_logs (
            actor_id,
            actor_name,
            actor_role,
            store_id,
            event_type,
            resource_id,
            metadata,
            severity,
            created_at
        ) VALUES (
            v_emp_fk_id,
            COALESCE(r.opened_by_name, 'Sistema (24h)'),
            COALESCE(r.opened_by_role, 'employee'),
            r.store_id,
            'FORCED_CLOSE_24H',
            r.id::text,
            jsonb_build_object(
                'reason', 'Shift exceeded 24 hours without manual closure',
                'lifecycle_state', 'Expirado/Bloqueado',
                'opened_by', r.opened_by,
                'opened_by_name', r.opened_by_name,
                'opened_at', r.opened_at,
                'forced_at', NOW(),
                'expected_efectivo', v_expected_efectivo
            ),
            'warning',
            NOW()
        );

        INSERT INTO public.notifications (
            store_id,
            type,
            title,
            message,
            audience,
            is_read,
            metadata,
            created_at
        ) VALUES (
            r.store_id,
            'finance',
            'Turno Vencido (+24h)',
            format('El turno abierto por %s superó las 24 horas y fue bloqueado para cierre obligatorio.', COALESCE(r.opened_by_name, 'un usuario')),
            'admin',
            false,
            jsonb_build_object(
                'event_type', 'FORCED_CLOSE_24H',
                'session_id', r.id,
                'opened_by', r.opened_by,
                'opened_by_name', r.opened_by_name
            ),
            NOW()
        );

        closed_count := closed_count + 1;
    END LOOP;

    RETURN jsonb_build_object('success', true, 'closed_count', closed_count);
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$$;

-- Reafirmación de privilegios (idempotente): anon nunca debe ejecutar este RPC.
REVOKE ALL ON FUNCTION public.rpc_check_and_force_close_shifts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_check_and_force_close_shifts() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- Bloque 2 — Fijar search_path en las 2 funciones SECURITY DEFINER sin proconfig
-- (verificadas en vivo con proconfig IS NULL). Cuerpos intactos (Regla 11).
-- LF-001 aprobada: solo ALTER FUNCTION ... SET search_path sobre procesar_venta.
-- ----------------------------------------------------------------------------
ALTER FUNCTION public.create_default_supplier() SET search_path = public, pg_temp;

ALTER FUNCTION public.procesar_venta(uuid, uuid, jsonb, numeric, text, numeric, uuid, text) SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.procesar_venta(uuid, uuid, jsonb, numeric, text, numeric, uuid, text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Bloque 3 — Revocar privilegios residuales de PUBLIC y anon en las 25 tablas
-- operativas/auditoría y dejar public.stores únicamente con SELECT para anon
-- (requerido por checkSupabaseConnection(), protegido por RLS stores_select_own).
-- legal_document_versions conserva SELECT (SDD-029) y no se toca.
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.audit_caja FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.audit_precios FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.audit_seguridad FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.audit_ventas FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.cash_movements FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.cash_sessions FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.client_ledger FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.client_lifecycle_audit FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.daily_passes FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.employees FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.inventory_batches FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.inventory_movement_batches FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.inventory_movements FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.payment_methods FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.product_price_history FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.products FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.sale_items FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.sales FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.supplier_invoices FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.supplier_payments FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.suppliers FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.system_parameters FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.transaction_types FROM PUBLIC, anon;

REVOKE ALL ON TABLE public.stores FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.stores TO anon;