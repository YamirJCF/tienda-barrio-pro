-- ============================================================================
-- Migración: Endurecimiento de privilegios EXECUTE en funciones de public
-- Versión registrada en schema_migrations: 20261203145835
-- Alcance:
--   1. Helpers internos, funciones legadas sin uso en frontend y triggers:
--      revocar EXECUTE de PUBLIC, anon y authenticated (mantener service_role
--      donde corresponda).
--   2. Helper RLS get_current_store_id(): revocar PUBLIC implícito y mantener
--      anon, authenticated y service_role para evaluación RLS de conexión inicial.
--   3. RPCs operativos/reportes y helpers RLS autenticados: revocar PUBLIC y
--      anon; garantizar EXECUTE explícito a authenticated y service_role.
-- ============================================================================

DO $$
DECLARE
    r RECORD;
BEGIN
    -- 1. Helpers internos exclusivos de servidor y funciones legadas sin uso en frontend
    FOR r IN
        SELECT p.oid::regprocedure AS regproc
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
              'consume_stock_fifo',
              'rpc_verify_store_pin',
              'validar_pin_empleado',
              'resolve_actor_snapshot',
              'assert_store_access'
          )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated;', r.regproc);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role;', r.regproc);
    END LOOP;

    -- 2. Funciones trigger en public (ejecutadas internamente por PostgreSQL)
    FOR r IN
        SELECT p.oid::regprocedure AS regproc
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND pg_get_function_result(p.oid) IN ('trigger', 'event_trigger')
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated;', r.regproc);
    END LOOP;

    -- 3. get_current_store_id(): quitar PUBLIC implícito conservando anon/authenticated/service_role
    FOR r IN
        SELECT p.oid::regprocedure AS regproc
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = 'get_current_store_id'
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC;', r.regproc);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role;', r.regproc);
    END LOOP;

    -- 4. Helpers RLS autenticados y RPCs operativos/reportes: quitar PUBLIC y anon
    FOR r IN
        SELECT p.oid::regprocedure AS regproc
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
              'get_financial_summary',
              'can_read_cash_movement',
              'is_authorized_employee',
              'abrir_caja',
              'actualizar_pin_empleado',
              'aprobar_pase_diario',
              'buscar_producto_pos',
              'crear_empleado',
              'get_active_cash_session',
              'get_daily_summary',
              'get_history_caja',
              'get_history_compras',
              'get_history_creditos',
              'get_history_ventas',
              'get_inventory_health',
              'get_inventory_kardex',
              'get_smart_supply_report',
              'get_stagnant_products',
              'get_top_products_by_units',
              'get_top_selling_products',
              'rpc_actualizar_precio_lote',
              'rpc_actualizar_producto_catalogo',
              'rpc_aplicar_inventariado_fisico',
              'rpc_asignar_proveedor_masivo',
              'rpc_bulk_assign_supplier',
              'rpc_gestionar_dispositivo',
              'rpc_get_comprehensive_financial_report',
              'rpc_get_comprehensive_shift_report',
              'rpc_log_security_event',
              'rpc_obtener_auditoria_evidence_hub',
              'rpc_obtener_empleados',
              'rpc_obtener_gastos_turno',
              'rpc_obtener_historial_caja_multicanal',
              'rpc_obtener_lotes_activos_tienda',
              'rpc_obtener_mis_movimientos_turno',
              'rpc_pay_supplier_invoice',
              'rpc_procesar_reembolso_item',
              'rpc_procesar_venta_v3',
              'rpc_registrar_contra_movimiento',
              'rpc_registrar_entrada',
              'rpc_registrar_entrada_masiva',
              'rpc_registrar_gasto_v2',
              'rpc_registrar_movimiento_inventario',
              'rpc_registrar_salida_logistica',
              'rpc_soft_delete_product',
              'toggle_empleado_activo',
              'toggle_employee_status'
          )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon;', r.regproc);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role;', r.regproc);
    END LOOP;
END
$$;
