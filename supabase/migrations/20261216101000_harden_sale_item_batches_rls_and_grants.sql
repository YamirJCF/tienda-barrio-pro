-- Paso 2 (Auditoría Paso 0): Endurecimiento de privilegios y RLS en public.sale_item_batches.
-- Nota verificada contra Postgres: public.client_transactions es una vista (relkind = 'v')
-- con security_invoker = true sobre client_ledger y sales (ambas con RLS activo por store_id).

REVOKE ALL ON TABLE public.sale_item_batches FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.sale_item_batches FROM authenticated;

DROP POLICY IF EXISTS "System can insert sale item batches" ON public.sale_item_batches;

CREATE POLICY "Store members can insert sale item batches"
ON public.sale_item_batches
FOR INSERT
TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.sales s
    JOIN public.sale_items si ON si.sale_id = s.id
    WHERE si.id = sale_item_batches.sale_item_id
      AND s.store_id = public.get_current_store_id()
  )
);
