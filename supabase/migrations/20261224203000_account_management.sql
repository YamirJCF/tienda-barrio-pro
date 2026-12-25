-- =============================================================================
-- Migración: Administrar Cuenta (/account, Contexto C7, UX-ADR-013)
-- Fecha: 2026-12-24
-- Reglas aplicadas:
--   - Regla 2: Columnas verificadas contra information_schema antes de escribir
--   - Regla 3: Cero fallos silenciosos (EXCEPTION WHEN OTHERS -> RAISE)
--   - Regla 4: Uso obligatorio de assert_store_access / assert_store_admin / get_current_store_id / is_store_admin
--   - Regla 6: Columnas aditivas NULL-ables; cero cambios en handle_new_user_atomic o rpc_verificar_estado_sesion
--   - Regla 8: GRANT explícito en tabla nueva
--   - Regla 11: Correo estrictamente solo lectura; cero mutaciones en auth.users
-- =============================================================================

-- 1. Columnas aditivas y retrocompatibles (NULL-ables)
ALTER TABLE public.admin_profiles
  ADD COLUMN IF NOT EXISTS full_name TEXT;

ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS nit TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT;

-- 2. Bitácora auditable de cambios de cuenta para cuota 3/3 en ventana móvil de 30 días
CREATE TABLE IF NOT EXISTS public.store_account_change_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES auth.users(id),
  old_values JSONB NOT NULL,
  new_values JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_store_account_change_logs_store_created
  ON public.store_account_change_logs (store_id, created_at DESC);

REVOKE ALL ON TABLE public.store_account_change_logs FROM PUBLIC, anon;
GRANT ALL ON TABLE public.store_account_change_logs TO authenticated, service_role;

ALTER TABLE public.store_account_change_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "store_account_change_logs_select_admin" ON public.store_account_change_logs;
CREATE POLICY "store_account_change_logs_select_admin"
  ON public.store_account_change_logs
  FOR SELECT
  TO authenticated
  USING (
    store_id = public.get_current_store_id()
    AND public.is_store_admin(store_id)
  );

-- 3. RPC 1: Lectura consolidada de cuenta y tienda (1 sola consulta, solo Admin)
CREATE OR REPLACE FUNCTION public.rpc_obtener_cuenta_tienda(
  p_store_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_store RECORD;
  v_admin RECORD;
  v_auth_user RECORD;
  v_owner_emp_name TEXT;
  v_owner_name TEXT;
  v_changes_limit CONSTANT INTEGER := 3;
  v_changes_used INTEGER := 0;
  v_changes_remaining INTEGER := 3;
  v_next_allowed_at TIMESTAMPTZ := NULL;
  v_terms RECORD;
  v_privacy RECORD;
BEGIN
  PERFORM public.assert_store_access(p_store_id);
  PERFORM public.assert_store_admin(p_store_id);

  SELECT s.id, s.name, s.nit, s.phone, s.address
  INTO v_store
  FROM public.stores s
  WHERE s.id = p_store_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORE_NOT_FOUND: No se encontró la tienda solicitada.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT ap.id, ap.full_name, ap.is_verified
  INTO v_admin
  FROM public.admin_profiles ap
  WHERE ap.id = v_auth_uid
    AND ap.store_id = p_store_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ADMIN_PROFILE_NOT_FOUND: No se encontró el perfil de administrador.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT u.email, u.email_confirmed_at, u.raw_user_meta_data
  INTO v_auth_user
  FROM auth.users u
  WHERE u.id = v_auth_uid;

  SELECT e.name
  INTO v_owner_emp_name
  FROM public.employees e
  WHERE e.store_id = p_store_id
    AND (e.id = v_auth_uid OR e.username LIKE 'owner_%')
  ORDER BY (e.id = v_auth_uid) DESC, e.created_at ASC
  LIMIT 1;

  v_owner_name := COALESCE(
    NULLIF(trim(v_admin.full_name), ''),
    NULLIF(trim(v_owner_emp_name), ''),
    NULLIF(trim(v_auth_user.raw_user_meta_data->>'owner_name'), ''),
    'Administrador'
  );

  SELECT COUNT(*)::INTEGER
  INTO v_changes_used
  FROM public.store_account_change_logs l
  WHERE l.store_id = p_store_id
    AND l.created_at >= (now() - INTERVAL '30 days');

  v_changes_remaining := GREATEST(0, v_changes_limit - v_changes_used);

  IF v_changes_remaining = 0 THEN
    SELECT MIN(recent.created_at) + INTERVAL '30 days'
    INTO v_next_allowed_at
    FROM (
      SELECT l.created_at
      FROM public.store_account_change_logs l
      WHERE l.store_id = p_store_id
        AND l.created_at >= (now() - INTERVAL '30 days')
      ORDER BY l.created_at DESC
      LIMIT v_changes_limit
    ) recent;
  END IF;

  SELECT sla.version_code, sla.accepted_at
  INTO v_terms
  FROM public.store_legal_acceptances sla
  WHERE sla.store_id = p_store_id
    AND sla.document_type = 'terms_of_service'
  ORDER BY sla.accepted_at DESC
  LIMIT 1;

  SELECT sla.version_code, sla.accepted_at
  INTO v_privacy
  FROM public.store_legal_acceptances sla
  WHERE sla.store_id = p_store_id
    AND sla.document_type = 'privacy_policy'
  ORDER BY sla.accepted_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'store_id', v_store.id,
    'owner_name', v_owner_name,
    'owner_email', COALESCE(v_auth_user.email, ''),
    'email_verified', (v_auth_user.email_confirmed_at IS NOT NULL OR COALESCE(v_admin.is_verified, false)),
    'changes_used', v_changes_used,
    'changes_limit', v_changes_limit,
    'changes_remaining', v_changes_remaining,
    'next_allowed_at', v_next_allowed_at,
    'store_name', v_store.name,
    'store_nit', COALESCE(v_store.nit, ''),
    'store_phone', COALESCE(v_store.phone, ''),
    'store_address', COALESCE(v_store.address, ''),
    'terms_version', v_terms.version_code,
    'terms_accepted_at', v_terms.accepted_at,
    'privacy_version', v_privacy.version_code,
    'privacy_accepted_at', v_privacy.accepted_at
  );
EXCEPTION WHEN OTHERS THEN
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_obtener_cuenta_tienda(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_obtener_cuenta_tienda(UUID) TO authenticated, service_role;

-- 4. RPC 2: Actualización atómica de cuenta y tienda con cuota 3/3 en 30 días
CREATE OR REPLACE FUNCTION public.rpc_actualizar_cuenta_tienda(
  p_store_id UUID,
  p_owner_name TEXT,
  p_store_name TEXT,
  p_nit TEXT DEFAULT NULL,
  p_phone TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_store RECORD;
  v_admin RECORD;
  v_auth_user RECORD;
  v_owner_emp_name TEXT;
  v_cur_owner_name TEXT;
  v_new_owner_name TEXT;
  v_new_store_name TEXT;
  v_new_nit TEXT;
  v_new_phone TEXT;
  v_new_address TEXT;
  v_changes_limit CONSTANT INTEGER := 3;
  v_changes_used INTEGER := 0;
  v_next_allowed_at TIMESTAMPTZ := NULL;
BEGIN
  PERFORM public.assert_store_access(p_store_id);
  PERFORM public.assert_store_admin(p_store_id);

  v_new_owner_name := trim(COALESCE(p_owner_name, ''));
  v_new_store_name := trim(COALESCE(p_store_name, ''));
  v_new_nit := NULLIF(trim(COALESCE(p_nit, '')), '');
  v_new_phone := NULLIF(trim(COALESCE(p_phone, '')), '');
  v_new_address := NULLIF(trim(COALESCE(p_address, '')), '');

  IF char_length(v_new_owner_name) < 2 OR char_length(v_new_owner_name) > 80 THEN
    RAISE EXCEPTION 'INVALID_OWNER_NAME: El nombre del dueño debe tener entre 2 y 80 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_new_store_name) < 2 OR char_length(v_new_store_name) > 80 THEN
    RAISE EXCEPTION 'INVALID_STORE_NAME: El nombre de la tienda debe tener entre 2 y 80 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  IF v_new_nit IS NOT NULL AND char_length(v_new_nit) > 30 THEN
    RAISE EXCEPTION 'INVALID_STORE_NIT: El NIT o cédula no puede superar 30 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  IF v_new_phone IS NOT NULL AND char_length(v_new_phone) > 30 THEN
    RAISE EXCEPTION 'INVALID_STORE_PHONE: El teléfono no puede superar 30 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  IF v_new_address IS NOT NULL AND char_length(v_new_address) > 140 THEN
    RAISE EXCEPTION 'INVALID_STORE_ADDRESS: La dirección no puede superar 140 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  -- Bloqueo de fila para serializar el conteo de cuota 3/3 en 30 días
  SELECT s.id, s.name, s.nit, s.phone, s.address
  INTO v_store
  FROM public.stores s
  WHERE s.id = p_store_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORE_NOT_FOUND: No se encontró la tienda solicitada.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT ap.id, ap.full_name
  INTO v_admin
  FROM public.admin_profiles ap
  WHERE ap.id = v_auth_uid
    AND ap.store_id = p_store_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ADMIN_PROFILE_NOT_FOUND: No se encontró el perfil de administrador.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT u.raw_user_meta_data
  INTO v_auth_user
  FROM auth.users u
  WHERE u.id = v_auth_uid;

  SELECT e.name
  INTO v_owner_emp_name
  FROM public.employees e
  WHERE e.store_id = p_store_id
    AND (e.id = v_auth_uid OR e.username LIKE 'owner_%')
  ORDER BY (e.id = v_auth_uid) DESC, e.created_at ASC
  LIMIT 1;

  v_cur_owner_name := COALESCE(
    NULLIF(trim(v_admin.full_name), ''),
    NULLIF(trim(v_owner_emp_name), ''),
    NULLIF(trim(v_auth_user.raw_user_meta_data->>'owner_name'), ''),
    'Administrador'
  );

  -- Si no hay cambios reales, devolver estado actual sin consumir cuota
  IF v_cur_owner_name IS NOT DISTINCT FROM v_new_owner_name
     AND v_store.name IS NOT DISTINCT FROM v_new_store_name
     AND NULLIF(trim(COALESCE(v_store.nit, '')), '') IS NOT DISTINCT FROM v_new_nit
     AND NULLIF(trim(COALESCE(v_store.phone, '')), '') IS NOT DISTINCT FROM v_new_phone
     AND NULLIF(trim(COALESCE(v_store.address, '')), '') IS NOT DISTINCT FROM v_new_address THEN
    RETURN public.rpc_obtener_cuenta_tienda(p_store_id);
  END IF;

  SELECT COUNT(*)::INTEGER
  INTO v_changes_used
  FROM public.store_account_change_logs l
  WHERE l.store_id = p_store_id
    AND l.created_at >= (now() - INTERVAL '30 days');

  IF v_changes_used >= v_changes_limit THEN
    SELECT MIN(recent.created_at) + INTERVAL '30 days'
    INTO v_next_allowed_at
    FROM (
      SELECT l.created_at
      FROM public.store_account_change_logs l
      WHERE l.store_id = p_store_id
        AND l.created_at >= (now() - INTERVAL '30 days')
      ORDER BY l.created_at DESC
      LIMIT v_changes_limit
    ) recent;

    RAISE EXCEPTION 'ACCOUNT_CHANGE_LIMIT_REACHED: Alcanzaste el límite de 3 cambios en 30 días. Próximo cambio disponible: %',
      to_char(v_next_allowed_at AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD')
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.stores
  SET name = v_new_store_name,
      nit = v_new_nit,
      phone = v_new_phone,
      address = v_new_address,
      updated_at = now()
  WHERE id = p_store_id;

  UPDATE public.admin_profiles
  SET full_name = v_new_owner_name
  WHERE id = v_auth_uid
    AND store_id = p_store_id;

  -- Mantener coherencia con el registro técnico del dueño en employees (resolve_actor_snapshot / rpc_verificar_estado_sesion)
  UPDATE public.employees
  SET name = v_new_owner_name,
      updated_at = now()
  WHERE store_id = p_store_id
    AND (id = v_auth_uid OR username LIKE 'owner_%');

  INSERT INTO public.store_account_change_logs (
    store_id,
    actor_id,
    old_values,
    new_values
  ) VALUES (
    p_store_id,
    v_auth_uid,
    jsonb_build_object(
      'owner_name', v_cur_owner_name,
      'store_name', v_store.name,
      'store_nit', COALESCE(v_store.nit, ''),
      'store_phone', COALESCE(v_store.phone, ''),
      'store_address', COALESCE(v_store.address, '')
    ),
    jsonb_build_object(
      'owner_name', v_new_owner_name,
      'store_name', v_new_store_name,
      'store_nit', COALESCE(v_new_nit, ''),
      'store_phone', COALESCE(v_new_phone, ''),
      'store_address', COALESCE(v_new_address, '')
    )
  );

  RETURN public.rpc_obtener_cuenta_tienda(p_store_id);
EXCEPTION WHEN OTHERS THEN
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_actualizar_cuenta_tienda(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_actualizar_cuenta_tienda(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;
