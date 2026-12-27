# Plan Técnico de Integración — Administrar Cuenta (`/account`, Contexto C7)

- **Fecha:** 2026-12-23
- **Estado:** Borrador Técnico (Listo para Ruta A: FRD → `/validate-policy` → Commit 1 `UX-ADR-012` → SQL/RPC → Commit 2 Vue)
- **Contratos Stitch aprobados (`projects/2378715863058578270`, `Mostrador Cálido`):**
  - `UserProfileSidebar` (Admin): `b0dda7ff33444f0c9e4f4558e41fae71`
  - `Administrar Cuenta` (`/account`): `8967ed7f002344599db7793ed706fcb7`

---

## 1. Alcance Funcional (`/architect` — el QUÉ)

### 1.1 Secciones incluidas en V1 (`/account`, exclusivo Administrador)
1. **Mi Perfil (Titular):**
   - `Nombre del dueño` *(editable; cuota servidor `3 cambios / 30 días`)*.
   - `Correo electrónico` *(solo lectura con indicador `Verificado`)*.
2. **Mi Tienda (Negocio):**
   - `Nombre de la tienda`, `NIT o Cédula`, `Teléfono`, `Dirección / Barrio` *(editables; cuota servidor `3 cambios / 30 días`)*.
3. **Seguridad:**
   - Acceso directo `Cambiar contraseña` (reutiliza `ChangePasswordModal.vue`).
4. **Plan y Legal (solo lectura):**
   - `Plan actual` y comprobante de versiones legales aceptadas (`Términos y Condiciones` y `Política de Datos` con fecha de aceptación y enlace a `/legal/privacy`).

### 1.2 Reglas de Negocio
1. Solo el Administrador (`isAdmin`) PUEDE acceder y editar `/account`.
2. El límite de **3 cambios cada 30 días** por grupo (`profile` y `store`) DEBE validarse exclusivamente en el servidor; al agotarse (`0/3`), el servidor rechaza el cambio indicando la fecha exacta del próximo cambio permitido.
3. No se permiten guardados offline ni *Optimistic UI*; si no hay conexión, el formulario permanece en solo lectura con aviso persistente `N3`.
4. **Fuera de alcance V1 (Trade-off Regla 7):**
   - *Cupo Global de Fiado*: Hogar Canónico en `C4` (`/clients`, `UX-ADR-006`).
   - *Cambio de correo electrónico*: Diferido a **Plan V2 (`C8` — Regla 11)** por involucrar Auth/SMTP y verificación por correo.

---

## 2. Arquitectura de Datos y Seguridad (`/data`)

### 2.1 Esquema Real Verificado y Brechas Detectadas
- `admin_profiles` actual: `id`, `store_id`, `role`, `is_verified`, `created_at` → falta `full_name`.
- `stores` actual: `id`, `name`, `slug`, `subscription_plan`, `created_at`, `updated_at`, `crypto_salt`, `default_credit_limit` → faltan `tax_id`, `phone`, `address`.
- **Brecha RLS crítica:** `stores_update_own` (`qual = (id = get_current_store_id())`, `with_check = null`) no exige `is_store_admin()` ni protege `crypto_salt`, `subscription_plan`, `slug` ni `default_credit_limit`.
- **Funciones centralizadas existentes (Regla 4):** `assert_store_access`, `assert_store_admin`, `get_current_store_id`, `is_store_admin`.
- **Impacto cruzado (Regla 6):** 15 funciones referencian `stores`/`admin_profiles`. `handle_new_user_atomic` **no se toca** (Regla 11); las columnas nuevas son `NULL`-ables.

### 2.2 Migración Inmutable Aplicada (`supabase/migrations/20261224203000_account_management.sql`)

```sql
-- 1. Nuevas columnas NULL-ables (sin romper handle_new_user_atomic)
ALTER TABLE public.admin_profiles
  ADD COLUMN IF NOT EXISTS full_name TEXT;

ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS tax_id TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT;

-- 2. Bitácora inmutable de cambios para cuota 3/30 días
CREATE TABLE IF NOT EXISTS public.account_change_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES auth.users(id),
  change_group TEXT NOT NULL CHECK (change_group IN ('profile', 'store')),
  old_values JSONB NOT NULL,
  new_values JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_account_change_logs_store_group_date
  ON public.account_change_logs (store_id, change_group, created_at DESC);

GRANT ALL ON TABLE public.account_change_logs TO anon, authenticated, service_role;

ALTER TABLE public.account_change_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "account_change_logs_select_admin"
  ON public.account_change_logs
  FOR SELECT
  USING (store_id = get_current_store_id() AND is_store_admin());

-- 3. Endurecimiento RLS en stores (bloquear UPDATE directo por PostgREST)
DROP POLICY IF EXISTS "stores_update_own" ON public.stores;
-- Toda actualización pasa exclusivamente por RPC SECURITY DEFINER (rpc_actualizar_perfil_cuenta / rpc_actualizar_cupo_credito_global).
```

### 2.3 Contratos RPC (`SECURITY DEFINER`, cero fallos silenciosos — Regla 3)
1. **`rpc_obtener_perfil_cuenta(p_store_id UUID)`**
   - Ejecuta `PERFORM assert_store_access(p_store_id); PERFORM assert_store_admin(p_store_id);`.
   - Calcula en PostgreSQL para `'profile'` y `'store'`:
     - `used_changes_30d` (`COUNT(*)` en `account_change_logs` con `created_at >= now() - INTERVAL '30 days'`).
     - `remaining_changes` (`GREATEST(0, 3 - used_changes_30d)`).
     - `next_allowed_at` (si `remaining_changes = 0`, `MIN(created_at) + INTERVAL '30 days'` de los últimos 3 registros).
   - Devuelve JSON con: `profile` (`owner_name`, `email`, `role`, `is_verified`), `store` (`name`, `slug`, `tax_id`, `phone`, `address`, `subscription_plan`), `quotas` (`profile`, `store`) y `legal_acceptances` (últimas aceptaciones por `document_type`).

2. **`rpc_actualizar_perfil_cuenta(p_store_id UUID, p_group TEXT, p_payload JSONB)`**
   - Ejecuta `assert_store_access` + `assert_store_admin`.
   - Bloquea fila de `stores` con `FOR UPDATE` para evitar race conditions en cuota `3/30`.
   - Si no hay cambios reales respecto al estado actual → retorna sin consumir cuota.
   - Si `used_changes_30d >= 3` → `RAISE EXCEPTION 'CHANGE_QUOTA_EXCEEDED:%', next_allowed_at;`.
   - Si `p_group = 'profile'`: valida `full_name` (2–80 chars), actualiza `admin_profiles.full_name` y sincroniza el registro técnico `employees` (`username LIKE 'owner_%'` de la tienda) para preservar `resolve_actor_snapshot`.
   - Si `p_group = 'store'`: valida `name` (2–80 chars) y longitudes de `tax_id`/`phone`/`address`, actualiza `stores` (`updated_at = now()`).
   - Inserta registro en `account_change_logs` y devuelve el Read Model actualizado.

---

## 3. Gobernanza UX y Contrato Frontend (`/ux`)

### 3.1 Borrador Gate UX-0 (`UX-ADR-012` — Commit 1 exclusivo `[UX-ARCH-APPROVED]`)
- **Contexto y Objeto (ORCA):** `C7` (`/account` → `frontend/src/views/AccountSettingsView.vue`, guard `isAdmin`, objeto `Cuenta y Tienda`). No se incrusta en `/admin` para mantener `AdminHubView.vue` como `Hub` puro.
- **Verdad Contable / Read Model:** Hidratación fail-closed vía `rpc_obtener_perfil_cuenta`; cuotas `3/30` y fecha de desbloqueo calculadas únicamente en PostgreSQL.
- **Arquetipo, Señalización y Top Tasks:** Arquetipo `B/D`. Errores de validación/cuota en `N1` inline; confirmación en `N2` (`ToastNotification.vue`); error de red/offline en `N3` con **Reintentar**; `0` toques añadidos a las 5 Top Tasks (`BottomNav.vue` intacto).
- **Higiene de Crecimiento:** Conecta `Administrar Cuenta` en `UserProfileSidebar.vue`, retira lápiz decorativo del avatar y botones fantasma de soporte; `baselineDebt` sin incremento.

### 3.2 Archivos Frontend a Crear / Modificar (Commit 2)
1. **Crear:** `frontend/src/data/repositories/accountRepository.ts` (llama a `rpc_obtener_perfil_cuenta` y `rpc_actualizar_perfil_cuenta`).
2. **Crear:** `frontend/src/views/AccountSettingsView.vue` (paridad 1:1 con Stitch `8967ed7f002344599db7793ed706fcb7`, Claro + `.dark`, `BaseListSkeleton`, banner `N3` offline/error, alertas `N1` de cuota `0/3`, `ChangePasswordModal` reutilizado).
3. **Actualizar:** `frontend/src/router/index.ts` (registrar `/account`, `name: 'account'`, guard `!authStore.isAdmin`).
4. **Actualizar:** `frontend/src/components/UserProfileSidebar.vue` (paridad 1:1 con Stitch `b0dda7ff33444f0c9e4f4558e41fae71`: enlace real a `/account`, `/legal/privacy?doc=terms`, `/legal/privacy?doc=privacy`, limpieza de controles fantasma, error `N1` en `Cerrar Sesión`, corregir fallo silencioso de `checkQueue`, versión dinámica).
5. **Actualizar:** `frontend/src/stores/auth.ts` (refrescar `currentUser.name` y `currentStore.storeName` tras guardar en `/account`).

---

## 4. Secuencia Obligatoria de Ejecución

1. **Fase 1 (`/architect`):** Crear `FRD-XXX` en `documentation/01_requirements/FRD/` (rama `draft/*`) → ejecutar `/add-doc` y `/validate-policy`.
2. **Fase 2 (Commit 1 — Gobernanza UX):** Registrar `UX-ADR-012` en `UX_ADR_LOG.md` y ruta `/account` en `ux-manifest.json` con commit exclusivo `[UX-ARCH-APPROVED]`.
3. **Fase 3 (`/data`):** Aplicar migración SQL y ejecutar pruebas SQL:
   - Empleado sin `isAdmin` → rechazo.
   - `UPDATE` directo a `stores` vía PostgREST → bloqueado.
   - 3 cambios seguidos exitosos + 4.º cambio dentro de 30 días → `CHANGE_QUOTA_EXCEEDED`.
   - Guardado sin cambios reales → no consume cuota.
4. **Fase 4 (`/ux` — Commit 2):** Descargar HTML real de `8967ed7f...` y `b0dda7ff...` desde Stitch, implementar Vue/Router/Repository/Store y correr:
   ```bash
   node scripts/scan-impact.mjs UserProfileSidebar
   cd frontend
   npx vitest run src/__tests__/architecture/ux-fitness.spec.ts src/__tests__/architecture/modal-geometry-fidelity.spec.ts
   npm run test
   npm run build
   ```
5. **Fase 5 (Verificación visual):** `npm run dev` en `390×844` y desktop, Claro y Oscuro (`.dark`), Online y Offline.

---

## 5. Plan V2 Separado — Cambio de Correo Electrónico (`C8` / Regla 11)

Se ejecutará únicamente en una iniciativa posterior tras cerrar V1 y con autorización explícita de intervención en `C8`:
- **Flujo seguro:** Re-autenticación con contraseña actual → solicitud de nuevo correo (`supabase.auth.updateUser({ email })`) → doble confirmación SMTP en correo antiguo y nuevo → enfriamiento de 30 días registrado en servidor.
- **En UI (`/account`):** Habilita botón `Cambiar` junto al correo actual abriendo un `BaseModal variant="sheet"` dedicado sin alterar los flujos de registro/login existentes.