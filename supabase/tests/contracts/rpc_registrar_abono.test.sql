-- =============================================================================
-- Test Caja Negra de Contrato: rpc_registrar_abono (Fase 2 — Capa 2)
-- Generado exclusivamente desde contracts/rpc/rpc_registrar_abono.contract.json
-- Ejecución aislada: BEGIN ... ROLLBACK
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Setup local de fixture para abonos
-- ---------------------------------------------------------------------------
RESET ROLE;

-- Habilitar canFiar temporalmente en employee_a_cash (pase diario aprobado hoy)
UPDATE public.employees
SET permissions = '{"canManageInventory": false, "canFiar": true, "canOpenCloseCash": true, "canManageRefunds": false}'::jsonb
WHERE id = '11111111-1111-4111-8111-111111111114'::uuid;

-- Cliente activo A con deuda inicial $60.000
UPDATE public.clients
SET balance = 60000
WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

-- Cliente sin deuda ($0) y cliente archivado contablemente
INSERT INTO public.clients (
    id, store_id, name, id_number, phone, credit_limit, balance, is_deleted, deleted_at
) VALUES
    ('11111111-1111-4111-8111-111111111152'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Cliente Sin Deuda', '9999999952', '3000000002', 50000, 0, false, NULL),
    ('11111111-1111-4111-8111-111111111153'::uuid, '11111111-1111-4111-8111-111111111111'::uuid, 'Cliente Archivado Abono', '9999999953', NULL, 0, 0, true, now())
ON CONFLICT (id) DO UPDATE SET balance = EXCLUDED.balance, is_deleted = EXCLUDED.is_deleted;

-- ===========================================================================
-- 1. PERMISSIONS (5 reglas)
-- ===========================================================================

-- [PERM_OWNER_ALLOWED] (abona 10000 en efectivo -> saldo baja a 50000)
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_OWNER_ALLOWED',
    $$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 10000, 'efectivo', 'Abono inicial dueno')$$
);

-- [PERM_EMPLOYEE_FIAR_ALLOWED] (abona 10000 en nequi -> saldo baja a 40000)
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111116'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_allowed(
    'PERM_EMPLOYEE_FIAR_ALLOWED',
    $$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 10000, 'nequi', NULL)$$
);

-- [PERM_EMPLOYEE_BASIC_DENIED]
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111115'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_EMPLOYEE_BASIC_DENIED',
    $$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 5000, 'efectivo', 'Intento sin canFiar')$$
);

-- [PERM_CROSS_TENANT_DENIED]
SELECT pg_temp.set_jwt_claims('22222222-2222-4222-8222-222222222222'::uuid, 'authenticated', '{"store_id":"22222222-2222-4222-8222-222222222221"}'::jsonb);
SELECT pg_temp.assert_permission_denied(
    'PERM_CROSS_TENANT_DENIED',
    $$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 5000, 'efectivo', 'Cross tenant tienda B')$$,
    'CLIENT_NOT_FOUND'
);

-- [PERM_ANON_DENIED]
SELECT pg_temp.clear_jwt_claims();
SET LOCAL ROLE anon;
SELECT pg_temp.assert_permission_denied(
    'PERM_ANON_DENIED',
    $$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 5000, 'efectivo', 'Intento anon')$$
);

-- ===========================================================================
-- 2. ERRORS (7 reglas) + [INV_ATOMIC_ROLLBACK_ON_ERROR]
-- ===========================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

DO $$
DECLARE
    v_cash_cnt_before bigint;
    v_ledger_cnt_before bigint;
    v_bal_before numeric;
BEGIN
    SELECT COUNT(*) INTO v_cash_cnt_before FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT COUNT(*) INTO v_ledger_cnt_before FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT balance INTO v_bal_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;

    -- [ERR_INVALID_AMOUNT]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_AMOUNT',
        $sql$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 0, 'efectivo', NULL)$sql$,
        'INVALID_AMOUNT'
    );

    -- [ERR_INVALID_PAYMENT_METHOD]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_INVALID_PAYMENT_METHOD',
        $sql$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 5000, 'tarjeta', NULL)$sql$,
        'INVALID_PAYMENT_METHOD'
    );

    -- [ERR_CLIENT_NOT_FOUND] (cliente inexistente y archivado)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_CLIENT_NOT_FOUND',
        $sql$SELECT public.rpc_registrar_abono('99999999-9999-4999-8999-999999999999'::uuid, 5000, 'efectivo', NULL)$sql$,
        'CLIENT_NOT_FOUND'
    );
    PERFORM pg_temp.assert_rpc_error(
        'ERR_CLIENT_NOT_FOUND',
        $sql$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111153'::uuid, 5000, 'efectivo', NULL)$sql$,
        'CLIENT_NOT_FOUND'
    );

    -- [ERR_NO_OUTSTANDING_DEBT]
    PERFORM pg_temp.assert_rpc_error(
        'ERR_NO_OUTSTANDING_DEBT',
        $sql$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111152'::uuid, 5000, 'efectivo', NULL)$sql$,
        'NO_OUTSTANDING_DEBT'
    );

    -- [ERR_AMOUNT_EXCEEDS_DEBT] (deuda actual 40000, solicita 40001)
    PERFORM pg_temp.assert_rpc_error(
        'ERR_AMOUNT_EXCEEDS_DEBT',
        $sql$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 40001, 'efectivo', NULL)$sql$,
        'AMOUNT_EXCEEDS_DEBT'
    );

    -- Verificar rollback atómico
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.cash_movements WHERE session_id = '11111111-1111-4111-8111-111111111120'::uuid) - v_cash_cnt_before)::numeric, 'cash_movements sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT COUNT(*) FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid) - v_ledger_cnt_before)::numeric, 'client_ledger sin cambios');
    PERFORM pg_temp.assert_invariant_zero('INV_ATOMIC_ROLLBACK_ON_ERROR', ((SELECT balance FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid) - v_bal_before)::numeric, 'clients.balance sin cambios');
END $$;

-- ===========================================================================
-- 3. INVARIANTES CONTABLES ([INV_CLIENT_BALANCE_AND_LEDGER], [INV_CASH_INCOME_AND_CHANNEL_DELTA], [INV_UNTOUCHED_TABLES])
-- ===========================================================================
DO $$
DECLARE
    v_res jsonb;
    v_bal_before numeric;
    v_bal_after numeric;
    v_ledger_before bigint;
    v_ledger_after bigint;
    v_ef_before numeric;
    v_ef_after numeric;
    v_nequi_before numeric;
    v_nequi_after numeric;
    v_bre_before numeric;
    v_bre_after numeric;
    v_opening_before numeric;
    v_opening_after numeric;
    v_limit_before numeric;
    v_limit_after numeric;
    v_stock_before numeric;
    v_stock_after numeric;
BEGIN
    SELECT balance, credit_limit INTO v_bal_before, v_limit_before FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT COUNT(*) INTO v_ledger_before FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid AND transaction_type = 'abono';
    SELECT opening_balance INTO v_opening_before FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT current_stock INTO v_stock_before FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    SELECT
        v_opening_before + COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='efectivo'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='efectivo'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='nequi'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='nequi'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='llave_bre'), 0)
                         - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='llave_bre'), 0)
    INTO v_ef_before, v_nequi_before, v_bre_before;

    -- Abono de 15000 por llave_bre
    v_res := public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 15000, 'llave_bre', 'Abono parcial llave bre');

    IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE OR (v_res->'data'->>'new_balance')::numeric <> (v_bal_before - 15000) THEN
        RAISE EXCEPTION 'INV_CLIENT_BALANCE_AND_LEDGER: respuesta inesperada %', v_res;
    END IF;

    SELECT balance, credit_limit INTO v_bal_after, v_limit_after FROM public.clients WHERE id = '11111111-1111-4111-8111-111111111150'::uuid;
    SELECT COUNT(*) INTO v_ledger_after FROM public.client_ledger WHERE client_id = '11111111-1111-4111-8111-111111111150'::uuid AND transaction_type = 'abono';
    SELECT opening_balance INTO v_opening_after FROM public.cash_sessions WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;
    SELECT current_stock INTO v_stock_after FROM public.products WHERE id = '11111111-1111-4111-8111-111111111140'::uuid;

    SELECT
        v_opening_after + COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='efectivo'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='efectivo'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='nequi'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='nequi'), 0),
        COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type='ingreso' AND payment_method='llave_bre'), 0)
                        - COALESCE((SELECT SUM(amount) FROM public.cash_movements WHERE session_id='11111111-1111-4111-8111-111111111120'::uuid AND movement_type IN ('gasto','pago_proveedor','reembolso') AND payment_method='llave_bre'), 0)
    INTO v_ef_after, v_nequi_after, v_bre_after;

    PERFORM pg_temp.assert_invariant_zero('INV_CLIENT_BALANCE_AND_LEDGER', ((v_bal_before - 15000) - v_bal_after)::numeric, 'balance -15000');
    PERFORM pg_temp.assert_invariant_zero('INV_CLIENT_BALANCE_AND_LEDGER', ((v_ledger_after - v_ledger_before) - 1)::numeric, '+1 client_ledger abono');
    PERFORM pg_temp.assert_invariant_zero('INV_CASH_INCOME_AND_CHANNEL_DELTA', ((v_bre_before + 15000) - v_bre_after)::numeric, 'llave_bre +15000');
    PERFORM pg_temp.assert_invariant_zero('INV_CASH_INCOME_AND_CHANNEL_DELTA', (v_ef_after - v_ef_before)::numeric, 'efectivo intacto');
    PERFORM pg_temp.assert_invariant_zero('INV_CASH_INCOME_AND_CHANNEL_DELTA', (v_nequi_after - v_nequi_before)::numeric, 'nequi intacto');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_opening_after - v_opening_before)::numeric, 'opening_balance');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_limit_after - v_limit_before)::numeric, 'credit_limit');
    PERFORM pg_temp.assert_invariant_zero('INV_UNTOUCHED_TABLES', (v_stock_after - v_stock_before)::numeric, 'products.current_stock');
END $$;

-- ===========================================================================
-- 4. ERRORES DE SESIÓN DE CAJA ([ERR_SHIFT_EXPIRED_24H], [ERR_NO_OPEN_CASH_SESSION])
-- ===========================================================================
RESET ROLE;
UPDATE public.cash_sessions
SET opened_at = NOW() - INTERVAL '25 hours'
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

-- [ERR_SHIFT_EXPIRED_24H]
SELECT pg_temp.assert_rpc_error(
    'ERR_SHIFT_EXPIRED_24H',
    $$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 5000, 'efectivo', NULL)$$,
    'SHIFT_EXPIRED_24H'
);

RESET ROLE;
UPDATE public.cash_sessions
SET status = 'closed', closed_at = NOW()
WHERE id = '11111111-1111-4111-8111-111111111120'::uuid;

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_claims('11111111-1111-4111-8111-111111111112'::uuid, 'authenticated', '{"store_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);

-- [ERR_NO_OPEN_CASH_SESSION]
SELECT pg_temp.assert_rpc_error(
    'ERR_NO_OPEN_CASH_SESSION',
    $$SELECT public.rpc_registrar_abono('11111111-1111-4111-8111-111111111150'::uuid, 5000, 'efectivo', NULL)$$,
    'NO_OPEN_CASH_SESSION'
);

ROLLBACK;
