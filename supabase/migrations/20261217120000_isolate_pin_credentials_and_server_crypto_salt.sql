-- ============================================================================
-- Migración: Aislamiento de hashes de PIN en schema "private" y crypto_salt
-- exclusivo de servidor
-- Versión registrada en schema_migrations: 20261217120000
-- Alcance:
--   1. Crear el schema "private" y las tablas aisladas
--      "private"."employee_credentials" y "private"."store_credentials"
--      (RLS activo, sin acceso para PUBLIC/anon/authenticated; solo
--      service_role).
--   2. Backfill de credenciales existentes y generación de crypto_salt en el
--      servidor (DEFAULT + alta en handle_new_user_atomic()).
--   3. Reemplazo de las 6 funciones SECURITY DEFINER que referenciaban
--      public.pin_hash, manteniendo firmas, validaciones, auditorías y
--      códigos de error idénticos a su última definición vigente.
--   4. Eliminación física de las columnas sensibles en public (al final).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Schema privado y tablas aisladas de credenciales
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS "private";

REVOKE ALL ON SCHEMA "private" FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA "private" TO service_role;

CREATE TABLE "private"."employee_credentials" (
    employee_id uuid PRIMARY KEY REFERENCES public.employees(id) ON DELETE CASCADE,
    pin_hash text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE "private"."employee_credentials" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."employee_credentials" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE "private"."employee_credentials" TO service_role;

CREATE TABLE "private"."store_credentials" (
    store_id uuid PRIMARY KEY REFERENCES public.stores(id) ON DELETE CASCADE,
    pin_hash text,
    store_pin_hash text,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE "private"."store_credentials" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."store_credentials" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE "private"."store_credentials" TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Backfill de credenciales y crypto_salt de servidor
-- ----------------------------------------------------------------------------
INSERT INTO "private"."employee_credentials" (employee_id, pin_hash, updated_at)
SELECT e.id, e.pin_hash, COALESCE(e.updated_at, now())
FROM public.employees e
WHERE e.pin_hash IS NOT NULL
ON CONFLICT (employee_id) DO UPDATE
SET pin_hash = EXCLUDED.pin_hash,
    updated_at = EXCLUDED.updated_at;

INSERT INTO "private"."store_credentials" (store_id, pin_hash, store_pin_hash, updated_at)
SELECT s.id, s.pin_hash, s.store_pin_hash, COALESCE(s.updated_at, now())
FROM public.stores s
WHERE s.pin_hash IS NOT NULL OR s.store_pin_hash IS NOT NULL
ON CONFLICT (store_id) DO UPDATE
SET pin_hash = EXCLUDED.pin_hash,
    store_pin_hash = EXCLUDED.store_pin_hash,
    updated_at = EXCLUDED.updated_at;

UPDATE public.stores
SET crypto_salt = encode(extensions.gen_random_bytes(16), 'hex')
WHERE crypto_salt IS NULL OR trim(crypto_salt) = '';

ALTER TABLE public.stores
    ALTER COLUMN crypto_salt SET DEFAULT encode(extensions.gen_random_bytes(16), 'hex');

REVOKE UPDATE (crypto_salt) ON TABLE public.stores FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.stores FROM anon, authenticated;
GRANT SELECT ON TABLE public.stores TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Reemplazo de las funciones SECURITY DEFINER que referenciaban pin_hash
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user_atomic()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_store_name text;
    v_slug text;
    v_base_slug text;
    v_counter int := 1;
    v_new_store_id uuid;
    v_terms_version_id uuid;
    v_privacy_version_id uuid;
    v_terms_rec RECORD;
    v_privacy_rec RECORD;
    v_origin text;
    v_user_agent text;
BEGIN
    -- Omitir autocreación de tienda para: cajeros anónimos, Dueño de Plataforma SaaS o miembros internos aprovisionados por servidor
    IF COALESCE(new.is_anonymous, false) IS TRUE
       OR COALESCE(new.is_super_admin, false) IS TRUE
       OR COALESCE(new.raw_app_meta_data->>'account_kind', '') IN ('platform_owner', 'store_member') THEN
        RETURN new;
    END IF;

    BEGIN
        v_terms_version_id := NULLIF(trim(new.raw_user_meta_data->>'accepted_terms_version_id'), '')::uuid;
        v_privacy_version_id := NULLIF(trim(new.raw_user_meta_data->>'accepted_privacy_version_id'), '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'LEGAL_ACCEPTANCE_REQUIRED: Identificadores de versión legal inválidos.'
            USING ERRCODE = '22023';
    END;

    IF v_terms_version_id IS NULL OR v_privacy_version_id IS NULL THEN
        RAISE EXCEPTION 'LEGAL_ACCEPTANCE_REQUIRED: Se requiere aceptación explícita de Términos y Política vigentes.'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT id, document_type, version_code INTO v_terms_rec
    FROM public.legal_document_versions
    WHERE id = v_terms_version_id
      AND document_type = 'terms_of_service'
      AND is_active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'LEGAL_VERSION_SUPERSEDED: La versión de Términos y Condiciones (%) no está vigente.', v_terms_version_id
            USING ERRCODE = 'P0001';
    END IF;

    SELECT id, document_type, version_code INTO v_privacy_rec
    FROM public.legal_document_versions
    WHERE id = v_privacy_version_id
      AND document_type = 'privacy_policy'
      AND is_active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'LEGAL_VERSION_SUPERSEDED: La versión de Política de Tratamiento (%) no está vigente.', v_privacy_version_id
            USING ERRCODE = 'P0001';
    END IF;

    v_store_name := COALESCE(NULLIF(trim(new.raw_user_meta_data->>'store_name'), ''), 'Tienda Principal');
    v_store_name := LEFT(v_store_name, 50);

    v_base_slug := lower(regexp_replace(v_store_name, '[^a-zA-Z0-9]+', '-', 'g'));
    v_base_slug := trim(both '-' from v_base_slug);
    IF v_base_slug = '' THEN
        v_base_slug := 'tienda-' || left(new.id::text, 8);
    END IF;

    v_slug := v_base_slug;
    WHILE EXISTS (SELECT 1 FROM public.stores WHERE slug = v_slug) LOOP
        v_slug := v_base_slug || '-' || v_counter;
        v_counter := v_counter + 1;
    END LOOP;

    INSERT INTO public.stores (name, slug, crypto_salt)
    VALUES (v_store_name, v_slug, encode(extensions.gen_random_bytes(16), 'hex'))
    RETURNING id INTO v_new_store_id;

    INSERT INTO public.admin_profiles (id, store_id, role, is_verified)
    VALUES (new.id, v_new_store_id, 'owner', false);

    INSERT INTO public.employees (
        id, store_id, name, username, permissions, is_active, created_at, updated_at
    ) VALUES (
        new.id,
        v_new_store_id,
        COALESCE(NULLIF(trim(new.raw_user_meta_data->>'owner_name'), ''), 'Propietario'),
        'owner_' || left(new.id::text, 8),
        jsonb_build_object(
            'canManageInventory', true,
            'canFiar', true,
            'canOpenCloseCash', true,
            'canManageRefunds', true
        ),
        true,
        NOW(),
        NOW()
    );

    INSERT INTO "private"."employee_credentials" (employee_id, pin_hash, updated_at)
    VALUES (new.id, '$2a$10$XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', NOW());

    v_origin := COALESCE(NULLIF(trim(new.raw_user_meta_data->>'origin_channel'), ''), 'web_register');
    v_user_agent := NULLIF(trim(new.raw_user_meta_data->>'client_user_agent'), '');

    INSERT INTO public.store_legal_acceptances (
        store_id, accepted_by, version_id, document_type, version_code, origin_channel, ip_address, user_agent
    ) VALUES
        (v_new_store_id, new.id, v_terms_rec.id, v_terms_rec.document_type, v_terms_rec.version_code, v_origin, NULL, v_user_agent),
        (v_new_store_id, new.id, v_privacy_rec.id, v_privacy_rec.document_type, v_privacy_rec.version_code, v_origin, NULL, v_user_agent);

    RETURN new;
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.handle_new_user_atomic() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crear_empleado(p_store_id uuid, p_name text, p_username text, p_pin text, p_permissions jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_count INTEGER;
    v_employee_id UUID;
    v_actor_employee_id UUID;
    v_snap RECORD;
    v_clean_perms JSONB;
    v_extra_keys JSONB;
BEGIN
    -- 1. Aislamiento + Rol Admin obligatorio (Regla 4)
    PERFORM public.assert_store_admin(p_store_id);

    -- 1.5 Validar nombre y alias no nulos / no vacíos
    IF p_name IS NULL OR TRIM(p_name) = '' THEN
        RAISE EXCEPTION 'INVALID_NAME: El nombre del empleado es obligatorio'
            USING ERRCODE = '22023';
    END IF;

    IF p_username IS NULL OR TRIM(p_username) = '' THEN
        RAISE EXCEPTION 'INVALID_USERNAME: El alias del empleado es obligatorio'
            USING ERRCODE = '22023';
    END IF;

    -- 2. Validar esquema cerrado de 4 permisos (si viene no-nulo debe ser objeto JSONB)
    IF p_permissions IS NOT NULL THEN
        IF jsonb_typeof(p_permissions) <> 'object' THEN
            RAISE EXCEPTION 'INVALID_PERMISSIONS_SCHEMA: El payload de permisos debe ser un objeto JSONB.'
                USING ERRCODE = '22023';
        END IF;

        v_extra_keys := p_permissions - ARRAY['canManageInventory', 'canFiar', 'canOpenCloseCash', 'canManageRefunds'];
        IF v_extra_keys <> '{}'::jsonb THEN
            RAISE EXCEPTION 'INVALID_PERMISSIONS_SCHEMA: Llaves de permiso no permitidas (%). Use únicamente canManageInventory, canFiar, canOpenCloseCash, canManageRefunds.', v_extra_keys::text
                USING ERRCODE = '22023';
        END IF;
    END IF;

    v_clean_perms := jsonb_build_object(
        'canManageInventory', COALESCE((p_permissions->>'canManageInventory')::BOOLEAN, false),
        'canFiar', COALESCE((p_permissions->>'canFiar')::BOOLEAN, false),
        'canOpenCloseCash', COALESCE((p_permissions->>'canOpenCloseCash')::BOOLEAN, false),
        'canManageRefunds', COALESCE((p_permissions->>'canManageRefunds')::BOOLEAN, false)
    );

    -- 3. Validar formato estricto de PIN de 4 dígitos
    IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'INVALID_PIN_FORMAT: El PIN debe ser numérico de exactamente 4 dígitos'
            USING ERRCODE = '22023';
    END IF;

    -- 4. Validar límite estricto de 5 empleados activos simultáneos (excluyendo al dueño/admin)
    SELECT COUNT(*) INTO v_count
    FROM public.employees e
    WHERE e.store_id = p_store_id
      AND e.is_active = true
      AND NOT EXISTS (
          SELECT 1 FROM public.admin_profiles ap
          WHERE ap.id = e.id
      );

    IF v_count >= 5 THEN
        RAISE EXCEPTION 'EMPLOYEE_LIMIT_REACHED: Límite de 5 empleados activos alcanzado para la tienda'
            USING ERRCODE = 'P0001';
    END IF;

    -- 5. Validar unicidad global del alias
    IF EXISTS (SELECT 1 FROM public.employees WHERE LOWER(username) = LOWER(TRIM(p_username))) THEN
        RAISE EXCEPTION 'USERNAME_ALREADY_EXISTS: El alias ya está registrado en el sistema'
            USING ERRCODE = '23505';
    END IF;

    -- 6. Inserción segura del empleado (sin hash de PIN en public)
    INSERT INTO public.employees (
        store_id,
        name,
        username,
        permissions,
        is_active,
        created_at,
        updated_at
    ) VALUES (
        p_store_id,
        TRIM(p_name),
        TRIM(p_username),
        v_clean_perms,
        true,
        now(),
        now()
    )
    RETURNING id INTO v_employee_id;

    -- 6.1 Hash de PIN aislado en schema "private"
    INSERT INTO "private"."employee_credentials" (employee_id, pin_hash, updated_at)
    VALUES (v_employee_id, extensions.crypt(p_pin, extensions.gen_salt('bf')), now());

    -- 7. Auditoría segura con snapshot inmutable
    SELECT * INTO v_snap FROM public.resolve_actor_snapshot(p_store_id);
    SELECT id INTO v_actor_employee_id FROM public.employees WHERE id = auth.uid() AND store_id = p_store_id LIMIT 1;

    INSERT INTO public.audit_logs (
        actor_id, actor_name, actor_role, event_type, resource_id, metadata, store_id, severity
    ) VALUES (
        v_actor_employee_id,
        COALESCE(v_snap.actor_name, 'Administrador'),
        COALESCE(v_snap.actor_role, 'owner'),
        'EMPLOYEE_CREATED',
        v_employee_id::text,
        jsonb_build_object('name', TRIM(p_name), 'username', TRIM(p_username), 'permissions', v_clean_perms),
        p_store_id,
        'info'
    );

    RETURN jsonb_build_object(
        'success', true,
        'employee_id', v_employee_id,
        'permissions', v_clean_perms
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.actualizar_pin_empleado(p_employee_id uuid, p_new_pin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_emp RECORD;
    v_actor_employee_id UUID;
BEGIN
    -- 1. Bloquear fila del empleado
    SELECT * INTO v_emp
    FROM public.employees
    WHERE id = p_employee_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EMPLOYEE_NOT_FOUND: Empleado no encontrado'
            USING ERRCODE = 'P0002';
    END IF;

    -- 2. Aislamiento multi-tenant + Rol Admin centralizado (Regla 4)
    PERFORM public.assert_store_admin(v_emp.store_id);

    -- 3. Validar formato estricto de 4 dígitos (incluyendo NULL)
    IF p_new_pin IS NULL OR p_new_pin !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'INVALID_PIN_FORMAT: El PIN debe ser numérico de exactamente 4 dígitos'
            USING ERRCODE = '22023';
    END IF;

    -- 4. Actualizar hash de PIN aislado en schema "private" (Blowfish via extensions.crypt / extensions.gen_salt)
    INSERT INTO "private"."employee_credentials" (employee_id, pin_hash, updated_at)
    VALUES (p_employee_id, extensions.crypt(p_new_pin, extensions.gen_salt('bf')), now())
    ON CONFLICT (employee_id) DO UPDATE
    SET pin_hash = EXCLUDED.pin_hash,
        updated_at = now();

    UPDATE public.employees
    SET updated_at = now()
    WHERE id = p_employee_id;

    -- 5. Auditoría forense sin persistir el PIN en plano
    SELECT id INTO v_actor_employee_id FROM public.employees WHERE id = auth.uid();

    INSERT INTO public.audit_logs (
        actor_id, event_type, resource_id, metadata, store_id, severity
    ) VALUES (
        v_actor_employee_id,
        'PIN_RESET',
        p_employee_id::text,
        jsonb_build_object('employee_id', p_employee_id),
        v_emp.store_id,
        'warning'
    );

    RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_employee_access(p_username text, p_pin text, p_device_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_employee RECORD;
    v_existing_pass RECORD;
    v_pass_id UUID;
    v_today DATE := (now() AT TIME ZONE 'America/Bogota')::date;
    v_pin_matches BOOLEAN := false;
    v_clean_perms JSONB;
BEGIN
    -- 1. Buscar empleado activo por username
    SELECT e.*, ec.pin_hash AS cred_pin_hash
    INTO v_employee
    FROM public.employees e
    JOIN public.stores s ON e.store_id = s.id
    LEFT JOIN "private"."employee_credentials" ec ON ec.employee_id = e.id
    WHERE e.username = p_username AND e.is_active = true;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'USER_NOT_FOUND',
            'message', 'Alias no existe o colaborador inactivo'
        );
    END IF;

    -- 2. Validar PIN no nulo/vacío y hash criptográfico de forma blindada
    IF p_pin IS NULL OR TRIM(p_pin) = '' OR v_employee.cred_pin_hash IS NULL OR length(trim(v_employee.cred_pin_hash)) < 10 THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'INVALID_CREDENTIALS',
            'message', 'PIN Incorrecto'
        );
    END IF;

    BEGIN
        v_pin_matches := (v_employee.cred_pin_hash = extensions.crypt(p_pin, v_employee.cred_pin_hash));
    EXCEPTION WHEN SQLSTATE '22023' THEN
        v_pin_matches := false;
    END;

    IF v_pin_matches IS NOT TRUE THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'INVALID_CREDENTIALS',
            'message', 'PIN Incorrecto'
        );
    END IF;

    v_clean_perms := jsonb_build_object(
        'canManageInventory', COALESCE((v_employee.permissions->>'canManageInventory')::BOOLEAN, false),
        'canFiar', COALESCE((v_employee.permissions->>'canFiar')::BOOLEAN, false),
        'canOpenCloseCash', COALESCE((v_employee.permissions->>'canOpenCloseCash')::BOOLEAN, false),
        'canManageRefunds', COALESCE((v_employee.permissions->>'canManageRefunds')::BOOLEAN, false)
    );

    -- 3. Consultar pase de hoy O pase aprobado de ayer vigente por turno abierto <24h (Brecha B-06)
    SELECT dp.* INTO v_existing_pass
    FROM public.daily_passes dp
    WHERE dp.employee_id = v_employee.id
      AND (
          dp.pass_date = v_today
          OR (
              dp.pass_date = v_today - 1
              AND dp.status = 'approved'
              AND EXISTS (
                  SELECT 1 FROM public.cash_sessions cs
                  WHERE cs.store_id = dp.store_id
                    AND cs.status = 'open'
                    AND cs.opened_at >= (now() - interval '24 hours')
              )
          )
      )
    ORDER BY dp.pass_date DESC
    LIMIT 1;

    IF FOUND THEN
        IF v_existing_pass.status = 'approved' THEN
            RETURN jsonb_build_object(
                'success', true,
                'status', 'approved',
                'pass_id', v_existing_pass.id,
                'employee', jsonb_build_object(
                    'id', v_employee.id,
                    'name', v_employee.name,
                    'role', 'employee',
                    'store_id', v_employee.store_id,
                    'permissions', v_clean_perms
                )
            );
        END IF;

        IF v_existing_pass.status = 'pending' THEN
            IF COALESCE(v_existing_pass.retry_count, 0) >= 3 THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'code', 'MAX_RETRIES',
                    'message', 'Límite de reintentos alcanzado. Contacte a su supervisor.'
                );
            END IF;

            UPDATE public.daily_passes
            SET device_fingerprint = COALESCE(p_device_fingerprint, device_fingerprint, 'N/A'),
                updated_at = now()
            WHERE id = v_existing_pass.id;

            RETURN jsonb_build_object(
                'success', true,
                'status', 'pending',
                'pass_id', v_existing_pass.id,
                'employee', jsonb_build_object(
                    'id', v_employee.id,
                    'name', v_employee.name,
                    'role', 'employee',
                    'store_id', v_employee.store_id,
                    'permissions', v_clean_perms
                )
            );
        END IF;

        RETURN jsonb_build_object(
            'success', false,
            'code', 'ALREADY_PROCESSED',
            'message', 'Pase ya procesado hoy: ' || v_existing_pass.status
        );
    END IF;

    -- 4. Inserción inicial en daily_passes para v_today
    INSERT INTO public.daily_passes (
        employee_id,
        store_id,
        device_fingerprint,
        status,
        pass_date,
        retry_count,
        requested_at,
        updated_at,
        auth_user_id
    ) VALUES (
        v_employee.id,
        v_employee.store_id,
        COALESCE(p_device_fingerprint, 'N/A'),
        'pending',
        v_today,
        0,
        now(),
        now(),
        auth.uid()
    )
    RETURNING id INTO v_pass_id;

    INSERT INTO public.notifications (
        store_id, type, title, message, audience, is_read, metadata
    ) VALUES (
        v_employee.store_id,
        'security',
        'Solicitud de Acceso',
        v_employee.name || ' solicita acceso al sistema',
        'admin',
        false,
        jsonb_build_object(
            'requestId', v_pass_id,
            'employeeName', v_employee.name,
            'status', 'pending',
            'deviceFingerprint', p_device_fingerprint
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'status', 'pending',
        'pass_id', v_pass_id,
        'employee', jsonb_build_object(
            'id', v_employee.id,
            'name', v_employee.name,
            'role', 'employee',
            'store_id', v_employee.store_id,
            'permissions', v_clean_perms
        )
    );
EXCEPTION WHEN OTHERS THEN
    RAISE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_verify_store_pin(p_store_id uuid, p_pin text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    stored_hash TEXT;
BEGIN
    PERFORM public.assert_store_access(p_store_id);

    SELECT COALESCE(sc.pin_hash, sc.store_pin_hash) INTO stored_hash
    FROM "private"."store_credentials" sc
    WHERE sc.store_id = p_store_id;

    IF stored_hash IS NULL OR p_pin IS NULL THEN
        RETURN FALSE;
    END IF;

    RETURN extensions.crypt(p_pin, stored_hash) = stored_hash;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_verify_store_pin(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_verify_store_pin(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.validar_pin_empleado(p_username text, p_pin text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_employee RECORD;
  v_store_id UUID;
BEGIN
  PERFORM auth.uid();

  SELECT e.id, e.name, e.username, e.permissions, e.store_id, ec.pin_hash AS cred_pin_hash
  INTO v_employee
  FROM public.employees e
  LEFT JOIN "private"."employee_credentials" ec ON ec.employee_id = e.id
  WHERE e.username = p_username AND e.is_active = true;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Usuario no encontrado o inactivo', 'code', 'USER_NOT_FOUND');
  END IF;

  IF p_pin IS NULL OR v_employee.cred_pin_hash IS NULL OR v_employee.cred_pin_hash <> extensions.crypt(p_pin, v_employee.cred_pin_hash) THEN
    RETURN json_build_object('success', false, 'error', 'PIN incorrecto', 'code', 'INVALID_PIN');
  END IF;

  v_store_id := v_employee.store_id;

  RETURN json_build_object(
    'success', true,
    'employee', json_build_object(
      'id', v_employee.id,
      'name', v_employee.name,
      'username', v_employee.username,
      'permissions', v_employee.permissions,
      'store_id', v_store_id
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.validar_pin_empleado(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validar_pin_empleado(text, text) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Eliminación física de las columnas sensibles en public (al final)
-- ----------------------------------------------------------------------------
ALTER TABLE public.employees DROP COLUMN pin_hash;
ALTER TABLE public.stores DROP COLUMN pin_hash;
ALTER TABLE public.stores DROP COLUMN store_pin_hash;
