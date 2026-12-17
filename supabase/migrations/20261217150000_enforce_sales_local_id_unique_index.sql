-- ============================================================================
-- Migración: Índice único parcial (store_id, local_id) en public.sales
-- Versión registrada en schema_migrations: 20261217150000
-- Origen: PLAN_DECISION_2 (Cola Offline Exclusiva para Ventas) / SDD-012 v3.1.0
-- Alcance:
--   1. Normalizar local_id de cadena vacía o solo espacios a NULL (el índice
--      parcial excluye NULL; una cadena vacía permitiría duplicados lógicos).
--   2. Verificar la ausencia de duplicados previos de (store_id, local_id)
--      con fallo explícito (RAISE EXCEPTION, sin silenciar).
--   3. Crear el índice único parcial idx_sales_store_local_id que blinda la
--      idempotencia offline de rpc_procesar_venta_v3 contra condiciones de
--      carrera concurrentes (la RPC ya deduplica por p_local_id con
--      DUPLICATE_RESOLVED; este índice cierra la ventana a nivel de esquema).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Normalización de local_id vacíos a NULL
-- ----------------------------------------------------------------------------
UPDATE public.sales
SET local_id = NULL
WHERE local_id IS NOT NULL AND trim(local_id) = '';

-- ----------------------------------------------------------------------------
-- 2. Verificación de duplicados previos (fallo explícito si existen)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_duplicate_count integer;
BEGIN
    SELECT count(*) INTO v_duplicate_count
    FROM (
        SELECT store_id, local_id
        FROM public.sales
        WHERE local_id IS NOT NULL
        GROUP BY store_id, local_id
        HAVING count(*) > 1
    ) AS duplicates;

    IF v_duplicate_count > 0 THEN
        RAISE EXCEPTION 'DUPLICATE_SALES_LOCAL_ID: Existen ventas duplicadas para (store_id, local_id) en public.sales.'
            USING ERRCODE = '23505';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Índice único parcial sobre (store_id, local_id)
-- ----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_store_local_id
    ON public.sales USING btree (store_id, local_id)
    WHERE (local_id IS NOT NULL);