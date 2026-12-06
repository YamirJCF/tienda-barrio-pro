-- Fase 3.0A: Cierre de 7 RPCs legacy sin uso productivo (H-PLAN-4)
-- y limpieza idempotente de pg_default_acl en esquema public (H-PLAN-9).

DROP FUNCTION IF EXISTS public.aprobar_pase_diario(uuid, uuid);
DROP FUNCTION IF EXISTS public.get_financial_summary(uuid, date, date, uuid);
DROP FUNCTION IF EXISTS public.get_top_selling_products(uuid, date, date, integer);
DROP FUNCTION IF EXISTS public.registrar_abono(uuid, numeric);
DROP FUNCTION IF EXISTS public.rpc_bulk_assign_supplier(uuid, uuid, uuid[]);
DROP FUNCTION IF EXISTS public.rpc_procesar_venta_v2(uuid, uuid, text, numeric, jsonb);
DROP FUNCTION IF EXISTS public.toggle_employee_status(uuid, boolean);

DO $$
DECLARE
  rec RECORD;
  obj_clause text;
BEGIN
  FOR rec IN
    SELECT r.rolname AS owner_role, d.defaclobjtype, COALESCE(gr.rolname, 'PUBLIC') AS grantee_role
    FROM pg_default_acl d
    JOIN pg_namespace n ON n.oid = d.defaclnamespace
    JOIN pg_roles r ON r.oid = d.defaclrole
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    LEFT JOIN pg_roles gr ON gr.oid = a.grantee
    WHERE n.nspname = 'public'
      AND (r.rolname = current_user OR pg_has_role(current_user, r.rolname, 'MEMBER'))
    GROUP BY r.rolname, d.defaclobjtype, COALESCE(gr.rolname, 'PUBLIC')
  LOOP
    obj_clause := CASE rec.defaclobjtype
      WHEN 'r' THEN 'TABLES'
      WHEN 'S' THEN 'SEQUENCES'
      WHEN 'f' THEN 'FUNCTIONS'
      WHEN 'T' THEN 'TYPES'
      ELSE NULL
    END;
    IF obj_clause IS NOT NULL THEN
      IF rec.grantee_role = 'PUBLIC' THEN
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON %s FROM PUBLIC;', rec.owner_role, obj_clause);
      ELSE
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON %s FROM %I;', rec.owner_role, obj_clause, rec.grantee_role);
      END IF;
    END IF;
  END LOOP;
END $$;
