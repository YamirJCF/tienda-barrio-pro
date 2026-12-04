-- ============================================================================
-- Retiro de RPC pública get_employee_public_info (H10):
-- El login de empleados se unifica en request_employee_access(alias, pin, fp)
-- eliminando la enumeración de alias y fuga de store_name/UUIDs previa al PIN.
-- ============================================================================
BEGIN;

REVOKE ALL ON FUNCTION public.get_employee_public_info(TEXT) FROM PUBLIC, anon, authenticated, service_role;
DROP FUNCTION IF EXISTS public.get_employee_public_info(TEXT);

COMMIT;
