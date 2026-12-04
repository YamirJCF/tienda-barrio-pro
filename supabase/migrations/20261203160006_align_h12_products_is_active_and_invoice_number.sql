-- ============================================================================
-- Migración: Alineación idempotente de esquema Cloud <-> Repo (H12)
-- Versión registrada en schema_migrations: 20261203160006
-- Alinea las 2 columnas e índices únicos ya existentes en producción:
--   1. public.products.is_active + products_plu_active_idx
--   2. public.supplier_invoices.invoice_number + idx_supplier_invoices_unique_invoice
-- ============================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

CREATE UNIQUE INDEX IF NOT EXISTS products_plu_active_idx
  ON public.products USING btree (store_id, plu)
  WHERE (is_active = true);

ALTER TABLE public.supplier_invoices
  ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);

CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_invoices_unique_invoice
  ON public.supplier_invoices USING btree (store_id, supplier_id, invoice_number)
  WHERE (invoice_number IS NOT NULL);
