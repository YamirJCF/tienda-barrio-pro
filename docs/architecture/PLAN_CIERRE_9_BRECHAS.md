# Plan de Cierre de las 9 Brechas — Mapa de Arquitectura Auditable (Tienda Barrio Pro)

> **Propósito:** Guía operativa y defensiva para un agente externo que debe completar el mapa de arquitectura en `docs/architecture/` y cerrar las **9 brechas verificadas** respecto al plan maestro, partiendo del estado base validado (`verify-architecture-map.mjs`: 61/61 OK sobre commit `ec2a781`).
> **Estado:** Plan aprobado para lectura/preparación. **No ejecutar sin autorización explícita del usuario.**

---

## 0. Contexto de partida y reglas inviolables

### Estado ya verificado (NO rehacer desde cero)
- Existen 306 nodos clasificados en `docs/architecture/nodes.json` (23 capas, 0 sin clasificar).
- Existen 1311 aristas en `docs/architecture/edges.json` (`unresolved.json = []`), corroboradas por segunda extracción AST (`@vue/compiler-sfc` + `ts-morph` en `docs/architecture/edges-secondary-check.json`).
- Existen 29 ciclos elementales en 2 SCCs no triviales (`docs/architecture/cycles-by-component.json`), muestra 30/30 (`edge-verification.json`), matriz de escritura v2 (`write-path-matrix.json`), 28 hallazgos (`findings.md`) y 7 diagramas transversales (`docs/architecture/diagrams/*.mmd|*.svg`).

### Reglas inviolables de ejecución
1. **Solo lectura** sobre `frontend/src/`, `supabase/` y `contracts/`. **Nunca** edites código de producto, migraciones, hooks (`.githooks/`), scripts de gobernanza (`scripts/verify-code-walls.mjs`, `scripts/verify-ux-governance.mjs`, `scripts/verify-db-parity.mjs`, etc.) ni workflows de CI.
2. **Cero aristas inferidas:** toda arista lleva `evidence` (`archivo:línea` o `pg_proc:<schema>.<fn>:L<n>`). Lo que no resuelva de forma determinista va a `docs/architecture/unresolved.json` con motivo explícito.
3. **Anti-Sesgo obligatorio:** antes de cerrar, cuenta `N` hallazgos/discrepancias/pendientes y verifica que todos aparezcan explícitamente en el informe final. Nunca cites un documento auditado como evidencia verificada sin ejecutar una comprobación independiente.
4. **Prohibido `git add .` o `git add -A`:** en el árbol de trabajo actual existen archivos locales/privados sin seguimiento (`AGENTS.md`, `opencode.jsonc`, `stitch-proxy.cmd`, `stitch-reportes.html`, `supabase/.temp/start-secrets/`) y cambios previos en `frontend/package.json` y `frontend/package-lock.json`. Añade archivos solo por ruta explícita.

---

## 1. Mapa de Muros y Fallos Anticipados (LEER ANTES DE EMPEZAR)

Esta sección documenta los bloqueos reales detectados en el repositorio para evitarlos antes de que ocurran.

| # | Muro / Fallo anticipado | Causa real en el repo | Camino CORRECTO (seguir) | Camino INCORRECTO (evitar) |
|---|---|---|---|---|
| **M1** | **Bloqueo en `.githooks/pre-commit` y `commit-msg`** | `.githooks/pre-commit` ejecuta `verify-ux-governance.mjs --pre-commit`, que vigila cambios en `scripts/verify-*.mjs` y prohíbe mezclarlos con otros ámbitos. Hoy existe `scripts/verify-architecture-map.mjs` en `scripts/`. | Mover los 11 scripts del mapa a `docs/architecture/scripts/` (cumple Regla 0 y queda fuera del filtro `scripts/verify-*`). | Dejar `scripts/verify-architecture-map.mjs` en `scripts/`, usar `--no-verify` o modificar `.githooks/`. |
| **M2** | **`frontend/package.json` y `package-lock.json` sucios** | `git status` muestra ambos modificados de una sesión previa. Modificar dependencias dentro de `frontend/` viola la regla de solo lectura fuera de `docs/architecture/`. | Inspeccionar `git diff frontend/package.json` al inicio. Si solo se añadieron herramientas temporales (`ts-morph`, etc.), confirmar con el usuario revertirlos o mantenerlos fuera del commit de arquitectura; nunca commitar cambios de `frontend/` en esta rama. | Ejecutar `npm install` dentro de `frontend/` o incluir `frontend/package*.json` en el commit. |
| **M3** | **Falso positivo al parsear migraciones `.sql` en lugar de `pg_proc`** | En `supabase/migrations/`, muchas RPCs se redefinen varias veces (`CREATE OR REPLACE FUNCTION`). Además existen `supabase/migrations/_archived_unapplied/` y `supabase/migrations_old/` que **no** están aplicados. | Extraer RPCs, cuerpos PL/pgSQL (`prosrc`), tablas, RLS (`pg_policies` + `pg_class.relrowsecurity`) y GRANTs **exclusivamente desde Postgres efímero local** (`supabase_db_prueba` o `EPHEMERAL_DB_URL` en `localhost`/`127.0.0.1`). | Hacer `grep` o regex sobre `supabase/migrations/` para inferir el estado final de `RPC → tabla` o RLS. |
| **M4** | **Docker / Postgres local apagado** | `verify-db-parity.mjs` exige `EPHEMERAL_DB_URL` local o `--docker-container <nombre>` y bloquea URLs no locales. Si Docker Desktop no corre, fallará cualquier consulta a `pg_proc`. | Comprobar al inicio `docker ps` y si existe el contenedor `supabase_db_prueba` (o levantar con `supabase start` si el usuario lo autoriza). Si Docker no está disponible, **detener el bloque de backend y reportar bloqueo explícito**. | Conectar a Supabase Cloud/producción o inventar datos de `pg_proc`/RLS desde archivos `.sql`. |
| **M5** | **SQL dinámico, CTEs y aliases en cuerpos PL/pgSQL** | Un regex simple sobre `FROM`/`INTO`/`UPDATE` captura nombres de CTEs (`WITH tmp AS`), aliases o variables locales como si fueran tablas, y no resuelve `EXECUTE format(...)`. | Validar todo nombre de tabla extraído contra el conjunto real `information_schema.tables` (`table_schema = 'public'`). Todo `EXECUTE` con nombre de tabla dinámico va a `unresolved.json` con motivo `dynamic_sql_in_plpgsql`. | Emitir aristas `RPC → tabla` sin cruzarlas contra el catálogo real de tablas. |
| **M6** | **Ruptura de idempotencia byte-a-byte (Criterio #4)** | `nodes.json`, `edges.json` y `manifest.json` actualmente escriben `generated_at: new Date().toISOString()`. Dos corridas seguidas producen distinto SHA-256. Además, `mmdc` puede variar SVGs si el orden de nodos/aristas cambia. | Usar como `generated_at` el timestamp determinista del commit base (`git show -s --format=%cI HEAD`), ordenar alfabéticamente todos los arrays y claves JSON antes de serializar, y verificar `sha256` idéntico entre corrida 1 y corrida 2 sobre todos los `.json`, `.mmd` y `.md`. Para `.svg`, fijar `--configFile` determinista y verificar si `mmdc` produce salida estable; si `mmdc` inyecta IDs aleatorios, documentarlo como limitación de herramienta y normalizar o verificar idempotencia sobre `.mmd` + render sin errores. | Dejar `new Date().toISOString()` en artefactos verificados por idempotencia o comparar solo conteos ignorando bytes. |
| **M7** | **Rutas Windows (`\` vs `/`) y PowerShell 5.1** | En Windows, `path.relative()` devuelve `\`, rompiendo cruces con IDs que usan `/`. Además, PowerShell 5.1 no soporta `&&` ni utilidades POSIX (`head`, `grep`, `rm -rf`). | Normalizar toda ruta con `.replace(/\\/g, '/')` en todos los scripts Node. En terminal, usar `;` y comprobar `$LASTEXITCODE`. | Asumir separador `/` nativo de POSIX o encadenar comandos con `&&`. |
| **M8** | **Explosión de nodos en diagramas L2 (>25 nodos) o fallo de `mmdc`** | Dominios como `inventory` o `sales` pueden superar 25 archivos si incluyen tests o componentes compartidos. Etiquetas con paréntesis/corchetes sin comillas rompen `mmdc`. | Regla determinista para L2: excluir `test` y `mock`; si un dominio aún excede 25 nodos, partirlo en subdiagramas deterministas (`L2-<dominio>-part1.mmd`, `part2.mmd`) o agrupar hojas por carpeta declarando el conteo en la etiqueta. Entrecomillar siempre etiquetas Mermaid: `id["etiqueta"]`. | Truncar nodos arbitrariamente (rompe trazabilidad bidireccional diagrama↔JSON) o escribir L0–L3 a mano en `diagrams.md`. |
| **M9** | **Contaminación del Verificador Ciego (Criterio #6)** | Si el mismo agente que editó los extractores realiza el chequeo de 10 archivos, ya conoce `edges.json` y sus reglas: el test deja de ser ciego. | Lanzar una **segunda sesión o subagente limpio** que reciba únicamente: (a) 10 rutas de archivo elegidas al azar con semilla fija, y (b) el formato de salida esperado. Prohibirle leer `docs/architecture/` y `scripts/`. Luego un script compara su JSON contra `edges.json`. | Auto-verificarse en la misma conversación donde se generó `edges.json`. |
| **M10** | **Fuga de secretos o hallazgos sensibles en artefactos** | `verify-db-parity.mjs` protege privacidad de hallazgos Pista B y el repo contiene `.env.local` y `supabase/.temp/start-secrets/`. | Nunca volcar valores de `.env*`, tokens, contraseñas ni `start-secrets/` en `manifest.json` ni en ningún informe. | Guardar dumps de entorno o cadenas de conexión con credenciales en `manifest.json`. |
| **M11** | **Fallo en cascada de `verify-architecture-map.mjs`** | El verificador actual valida checksums de `manifest.json` y conteos fijos (p. ej. `28 hallazgos`, `1311 aristas`). Cualquier cambio legítimo lo hará fallar hasta actualizar manifiesto e invariantes. | Actualizar el pipeline en orden estricto: Extractores → Generadores de diagramas/reportes → `build-manifest.mjs` → `verify-architecture-map.mjs` (con 2 corridas consecutivas). | Editar un JSON a mano o correr `verify-architecture-map.mjs` antes de reconstruir `manifest.json`. |

---

## 2. Secuencia de Ejecución por Fases (Cierre de las 9 Brechas)

Ejecutar estrictamente en este orden. Cada fase tiene un **gate de salida verificable** antes de pasar a la siguiente.

---

### Fase 0 — Higiene de entorno, rama y ubicación de scripts (Cierra Brecha #8)

**Objetivo:** Alinear el espacio de trabajo con la Regla 0 del plan y desactivar los muros M1, M2 y M4 antes de tocar artefactos.

1. **Verificar rama y estado git:**
   - Inspeccionar `git status --short` y `git diff frontend/package.json`.
   - Confirmar con el usuario si la rama debe renombrarse de `architecture-map` a `docs/architecture-map` (`git branch -m docs/architecture-map`) o mantenerse en `architecture-map` documentando la desviación.
   - Confirmar con el usuario qué hacer con `M frontend/package.json` y `M frontend/package-lock.json` (recomendado: revertir si no pertenecen al mapa, o dejarlos fuera del commit).
2. **Confinar scripts dentro de `docs/architecture/scripts/`:**
   - Mover los 11 scripts untracked del mapa desde `scripts/` a `docs/architecture/scripts/`:
     - `extract-nodes.mjs`, `extract-edges.mjs`, `extract-edges-secondary.mjs`, `extract-persistence.mjs`, `measure-coverage.mjs`, `verify-edge-sample.mjs`, `gen-diagrams.mjs`, `build-write-path-matrix.mjs`, `cycles-by-component.mjs`, `build-manifest.mjs`, `verify-architecture-map.mjs`.
   - Actualizar en cada script la resolución de `ROOT` (`path.resolve(__dirname, '..', '..', '..')`) y las rutas en `manifest.json`.
   - **Por qué:** cumple estrictamente la Regla 0 (*escribe únicamente en `docs/architecture/`*) y evita el muro M1 de `.githooks/pre-commit` (`verify-ux-governance.mjs` sobre `scripts/verify-*.mjs`).
3. **Verificar disponibilidad de Postgres efímero y `mmdc`:**
   - Comprobar `docker ps` (buscar contenedor `supabase_db_prueba`), `node -v`, y versión de `mmdc` (`npx mmdc --version`).
   - Si Docker no está corriendo, detenerse y pedir al usuario levantar `supabase start` antes de iniciar la Fase 1.

**Gate Fase 0:** `node docs/architecture/scripts/verify-architecture-map.mjs` pasa con 0 FAIL desde su nueva ubicación; Postgres efímero responde a `SELECT version();`.

---

### Fase 1 — Mapeo del Interior del Backend (Cierra Brecha #1)

**Objetivo:** Inventariar nodos reales de Postgres (`pg_proc`, tablas, políticas RLS, GRANTs), construir el grafo `RPC → tabla`, listar tablas sin RLS y cruzar con `verify-db-parity.mjs`.

1. **Ejecutar paridad oficial sin reimplementar:**
   - Correr:
     `node scripts/verify-db-parity.mjs --docker-container supabase_db_prueba` (o con `EPHEMERAL_DB_URL` local).
   - Capturar su código de salida y resumen estructurado (sin filtrar secretos) en `docs/architecture/backend-inventory.json`.
2. **Extraer catálogo real desde Postgres efímero (`docs/architecture/scripts/extract-backend.mjs`):**
   - Consultar únicamente esquema `public` (y `auth` solo si hay triggers explícitos documentados):
     - **Tablas + RLS:** `pg_class` + `pg_namespace` (`relkind IN ('r','p')`, `relrowsecurity`, `relforcerowsecurity`).
     - **Políticas RLS:** `pg_policies` (`tablename`, `policyname`, `permissive`, `roles`, `cmd`, `qual`, `with_check`).
     - **RPCs / Funciones:** `pg_proc` + `pg_namespace` (`proname`, `pg_get_function_identity_arguments(oid)`, `prosecdef` [SECURITY DEFINER], `prosrc`).
     - **GRANTs:** `information_schema.role_table_grants` y `information_schema.routine_privileges` (roles `anon`, `authenticated`, `service_role`, `public`).
   - **Tablas sin RLS:** calcular mecánicamente `tables.filter(t => !t.rls_enabled)` y `tables.filter(t => t.rls_enabled && t.policies.length === 0)` (tablas con RLS encendido pero sin políticas = bloqueo total).
3. **Extraer aristas `RPC → tabla` desde `pg_proc.prosrc`:**
   - Para cada función en `public`, eliminar comentarios SQL (`-- ...`, `/* ... */`) preservando números de línea para generar evidencia `pg_proc:public.<fn>:L<linea>`.
   - Detectar operaciones (`SELECT/FROM/JOIN` → `read`, `INSERT INTO/UPDATE/DELETE FROM/TRUNCATE` → `write`) y validar cada identificador contra el conjunto real de tablas en `public` (Muro M5).
   - Detectar llamadas `PERFORM public.<otra_fn>` o `SELECT public.<otra_fn>` como aristas `rpc-to-rpc` (captura casos como `consume_stock_fifo`).
   - Cualquier `EXECUTE` dinámico donde la tabla no sea un literal constante → registrar en `unresolved.json` con `reason: "dynamic_sql_in_plpgsql"` y `evidence`.
4. **Integrar en `nodes.json` y cruzar con los 72 contratos:**
   - Añadir al inventario de `nodes.json` los nodos de backend con capas explícitas: `db_table`, `db_rpc`, `db_rls_policy` (o mantenerlos en `backend_nodes` dentro de `nodes.json` sin romper el conteo de archivos de `frontend/src` y `supabase/migrations`, documentando ambos totales claramente).
   - Cruzar las 3 listas: (a) RPCs llamados por frontend (`persistence-matrix.json`), (b) los 72 `contracts/rpc/*.contract.json`, (c) RPCs existentes en `pg_proc`. Reportar explícitamente:
     - RPC llamado sin contrato;
     - Contrato sin llamador frontend (distinguiendo backend-only vía `rpc-to-rpc` vs realmente huérfano);
     - Tabla sin RLS o sin políticas.

**Gate Fase 1:** `backend-inventory.json` generado desde Postgres efímero real; 0 tablas inferidas fuera de `information_schema.tables`; `verify-db-parity.mjs` ejecutado y registrado.

---

### Fase 2 — Enriquecer `nodes.json` con `domain` y `LOC` (Cierra Brecha #2)

**Objetivo:** Completar el esquema de nodos exigido en la Sección 1 del plan.

1. **Calcular `LOC` determinista en `extract-nodes.mjs`:**
   - Contar líneas físicas (`content.split(/\r?\n/).length`) y opcionalmente `sloc` (sin líneas vacías ni comentarios puros) para cada archivo `.ts`, `.vue`, `.sql`.
2. **Asignar `domain` por tabla de reglas documentada (100% cobertura):**
   - Dominios canónicos del plan: `auth`, `pos`, `caja`, `inventario`, `clientes`, `proveedores`, `reportes`, `empleados`, `offline`, más `legal`, `auditoria`, `notificaciones`, `infraestructura` (para `router`, `App.vue`, `main.ts`, `utils` transversales, `types` compartidos, `ui` genérico) y `backend_migration` (o dominio inferido por nombre de tabla/migración).
   - Toda regla debe ser determinista (ruta primero, luego mapa explícito por nombre de archivo). Ningún archivo puede quedar con `domain: null` o `undefined`; si se excluye o es transversal, se etiqueta explícitamente (`shared/infra`) con motivo.
3. **Normalizar timestamp `generated_at`:**
   - Reemplazar `new Date().toISOString()` por el timestamp del commit base (`git show -s --format=%cI HEAD`) en todos los scripts (Muro M6).

**Gate Fase 2:** 100% de los nodos de `nodes.json` tienen `id`, `path`, `layer`, `domain`, `exports`, `loc`; 0 sin clasificar.

---

### Fase 3 — Completar tipos de aristas y evidencia en `edges.json` (Cierra Brecha #3)

**Objetivo:** Incorporar al grafo las aristas de runtime que hoy están ausentes o dispersas, con hash de fragmento de evidencia.

1. **Añadir extractores AST (usando `ts-morph` + `@vue/compiler-sfc`, nunca regex frágil):**
   - `store-use`: llamadas `useXStore()` resueltas al archivo real en `frontend/src/stores/*.ts`.
   - `supabase-rpc`: llamadas `.rpc('nombre')` (y el sitio dinámico verificado `cashRepository.ts:386` resuelto a `abrir_caja` y `cerrar_caja` con evidencia explícita).
   - `supabase-from`: llamadas `.from('tabla')` con operación (`read` | `write`) y literal resuelto (variables no literales como `supabaseAdapter.ts` marcadas explícitamente o enlazadas al adaptador según evidencia).
   - `local-storage` / `indexeddb` / `sync-queue`: accesos a `localStorage.*`, `indexedDB` / `idb` (`tienda-cache-db`) y productores/consumidores de `syncQueue` (`addToSyncQueue`, `processSyncQueue`, etc.).
   - `network-event` / `route`: listeners `online`/`offline` y definiciones de ruta en `router/index.ts`.
   - `rpc-to-table` y `rpc-to-rpc`: importados desde `backend-inventory.json` (Fase 1).
2. **Añadir `evidence_hash` (SHA-256 corto, 12 hex) del fragmento de línea fuente:**
   - Calcular sobre la línea exacta `trim()` citada en `evidence`, garantizando que si el código cambia, el hash detecta deriva.
3. **Preservar retrocompatibilidad de métricas de ciclos:**
   - Mantener claramente separado `kind` para que `cycles-by-component.mjs` siga calculando ciclos de imports sobre `static` + `type-only` sin contaminarse con aristas de datos (`supabase-rpc`, `store-use`).

**Gate Fase 3:** Toda arista en `edges.json` tiene `from`, `to`, `kind`, `evidence`, `evidence_hash`. `unresolved.json` lista únicamente lo que genuinamente no resuelve estáticamente (con motivo).

---

### Fase 4 — Consultas de violaciones estructuradas: `findings.json`, nodos dios y huérfanos (Cierra Brecha #4 y #9)

**Objetivo:** Generar `docs/architecture/findings.json` directamente por consulta sobre `nodes.json` + `edges.json` + `backend-inventory.json`, y corregir la inconsistencia menor en `findings.md`.

1. **Crear `docs/architecture/scripts/extract-findings.mjs` → `docs/architecture/findings.json`:**
   - **Violaciones de capa:**
     - Stores/composables con acceso directo a Supabase (cruzado con `contracts/baseline-walls.json`: registrados vs no registrados vs legados que ya no existen).
     - Views/components con acceso directo a Supabase o bypass a repositorios (F-004, F-005).
     - Aristas inversas datos → UI (F-003).
   - **Dependencias `store → store` y ciclos:**
     - Listado explícito de aristas `store → store` (con evidencia) + los 29 ciclos elementales de `cycles-by-component.json` (y opcionalmente contraste con `madge --circular` o explicación si se usa Tarjan/DFS completo porque `madge` subestima ciclos).
   - **Nodos huérfanos globales (`in_degree === 0 && out_degree === 0` sobre grafo de producción):**
     - Separar claramente: puntos de entrada (`main.ts`, `index.css`, `vite-env.d.ts`, `worker`), `test` (excluidos de runtime), `supabase_migration` (excluidos de imports TS), y **huérfanos reales de producción** (archivos en `frontend/src/` que nadie importa y no importan nada, o `in_degree === 0` no alcanzables desde `{main.ts, App.vue, router/index.ts}`).
   - **Ranking de "nodos dios" (Top 15 por `total_degree = in_degree + out_degree`):**
     - Reportar `in_degree`, `out_degree`, `total_degree`, `layer`, `domain`, `loc` para cada nodo del Top 15 (excluyendo librerías externas y tests, o mostrando columna separada).
2. **Corregir Brecha #9 en `findings.md`:**
   - En `docs/architecture/findings.md` (F-026, línea 298), corregir `(4 diagramas)` por el conteo real final de diagramas generados.

**Gate Fase 4:** `findings.json` existe, es determinista y reconcilia al 100% con `findings.md` y `contracts/baseline-walls.json`.

---

### Fase 5 — Generar `persistence-matrix.md` y Diagramas L0–L3 por Script (Cierra Brecha #5 y parte de #7)

**Objetivo:** Eliminar diagramas escritos a mano, generar los diagramas L2 por dominio y L3 con RLS desde JSON, y producir `persistence-matrix.md`.

1. **Generar `docs/architecture/persistence-matrix.md` desde `write-path-matrix.json` + `persistence-matrix.json`:**
   - Tabla Markdown por entidad (`sales`, `cash_sessions`, `cash_movements`, `products`, `inventory_batches`, `clients`, `suppliers`, `employees`, `daily_passes`, `notifications`, `stores`, `admin_profiles`, `legal_document_versions`, `audit_seguridad`, `audit_precios`, etc.) con columnas:
     `| Entidad | Supabase directo (write/read) | Repositorio | RPC atómico | IndexedDB | syncQueue | localStorage | Offline (L/E) | Evidencia |`
   - Incluir sección explícita con respuesta verificada sobre: (a) ventas offline, (b) caja offline, (c) productores reales de `syncQueue` vs tipos huérfanos, (d) rutas solo-local (`notifications`).
2. **Generar todos los diagramas por script (`docs/architecture/scripts/gen-diagrams.mjs`) → `.mmd` + `.svg`:**
   - **Leyenda obligatoria en todos los diagramas:** sólido (`-->`) = import estático, punteado (`-.->`) = llamada runtime / RPC, rojo (`stroke:#dc2626`) = violación de capas.
   - **L0 (`diagrams/L0-context.mmd` + `.svg`):** ≤ 8 nodos (Operador Owner/Empleado, PWA/SPA, Supabase Auth/DB/RPC/Realtime, Almacenamiento local IDB/LS). Generado desde `manifest`/inventario.
   - **L1 (`diagrams/L1-layers.mmd` + `.svg`):** ≤ 15 nodos (capas agregadas con **una flecha agregada por par de capas con conteo exacto** desde `edges.json`).
   - **L2 por dominio (`diagrams/L2-<dominio>.mmd` + `.svg`):** un diagrama por cada dominio funcional (`auth`, `pos`, `caja`, `inventario`, `clientes`, `proveedores`, `reportes`, `empleados`, `offline`), con sus archivos reales y límite `≤ 25 nodos` (aplicando la regla determinista de Muro M8 si algún dominio supera 25).
   - **L3 por flujo crítico (`diagrams/L3-dinero.mmd`, `L3-stock.mmd`, `L3-permisos.mmd` + `.svg`):** cadena completa verificada `frontend (vista/store/repo) → RPC → tabla → estado RLS (ON/OFF + #políticas)` usando `edges.json` + `backend-inventory.json`.
   - Mantener o consolidar los 7 diagramas transversales existentes (`layers`, `violations`, `view-reachability`, `persistence`, `persistence-rpcs`, `write-paths`, `cycles`) sin romper trazabilidad.
   - Actualizar `docs/architecture/diagrams.md` para que sea un índice generado (o enlace directo a los `.mmd`/`.svg` generados), sin diagramas escritos a mano que puedan divergir del JSON.
3. **Renderizar con `mmdc` y verificar trazabilidad bidireccional:**
   - Ejecutar `mmdc` sobre cada `.mmd` y verificar código de salida 0.
   - Implementar chequeo automático en `verify-architecture-map.mjs`: toda arista individual en `.mmd` existe en `edges.json`/`backend-inventory.json`, y toda arista agregada en L1 coincide en conteo exacto con el sumatorio de `edges.json`.

**Gate Fase 5:** Todos los `.mmd` renderizan a `.svg` con `mmdc` exit code 0; límites de nodos cumplidos (L0 ≤ 8, L1 ≤ 15, L2 ≤ 25); trazabilidad bidireccional 100% verificada.

---

### Fase 6 — Verificador Ciego en Sesión Independiente (Cierra Brecha #6)

**Objetivo:** Cumplir el Criterio #6 sin sesgo ni contaminación de contexto (Muro M9).

1. **Seleccionar 10 archivos con semilla fija (`docs/architecture/scripts/select-blind-sample.mjs`):**
   - Seleccionar 10 archivos de producción de `frontend/src/` (mezclando `.vue` y `.ts` de distintas capas: vistas, stores, repositorios, composables, servicios) con semilla documentada (ej. `seed = 20261212`).
   - Guardar solo la lista de 10 rutas en `docs/architecture/blind-sample-input.json`.
2. **Ejecutar agente/sesión ciega:**
   - Entregar a una **segunda sesión limpia** (o subagente `research` sin acceso a `docs/architecture/` ni scripts del mapa) únicamente las 10 rutas y la instrucción: *"Lee estos 10 archivos y lista todas sus dependencias: imports estáticos/dinámicos/type-only, `useXStore()`, llamadas `supabase.rpc()` y `supabase.from()`, accesos a `localStorage`/IndexedDB/`syncQueue`, con número de línea."*
   - Guardar su salida cruda en `docs/architecture/blind-verifier-output.json`.
3. **Comparar mecánicamente contra `edges.json` (`docs/architecture/scripts/compare-blind-verifier.mjs`):**
   - Generar `docs/architecture/blind-verification-report.json`.
   - **Regla estricta:** cualquier arista real encontrada por el verificador ciego que falte en `edges.json` es un **FALLO**. Se debe corregir el extractor, regenerar y volver a comparar hasta obtener `missing_in_edges = 0`.

**Gate Fase 6:** `blind-verification-report.json` con `missing_in_edges === 0` y evidencia de sesión ciega separada.

---

### Fase 7 — Idempotencia, `manifest.json`, Verificador e Informe Final (Cierra Brecha #7)

**Objetivo:** Consolidar los entregables formales, probar idempotencia byte-a-byte y redactar `INFORME_MAPA_ARQUITECTURA.md`.

1. **Actualizar `docs/architecture/scripts/build-manifest.mjs` y `verify-architecture-map.mjs`:**
   - `manifest.json` debe registrar: SHA del commit base, versiones exactas de herramientas (`node`, `ts-morph`, `@vue/compiler-sfc`, `mmdc`, `postgres`), comandos exactos ejecutados, y SHA-256 de **todos** los artefactos en `docs/architecture/`.
   - `verify-architecture-map.mjs` debe validar desde cero:
     1. Checksums SHA-256 contra `manifest.json`.
     2. Cobertura 100% de archivos (asignados o excluidos con motivo) y 100% de imports resueltos o en `unresolved.json`.
     3. Cero aristas sin `evidence` y `evidence_hash`.
     4. Trazabilidad bidireccional diagrama ↔ JSON (aristas individuales y conteos agregados).
     5. Integridad de `backend-inventory.json`, `findings.json`, `persistence-matrix.md`, `blind-verification-report.json`.
2. **Prueba de idempotencia real (Criterio #4):**
   - Ejecutar el pipeline completo (Corrida A) y guardar mapa de hashes SHA-256 de todos los artefactos.
   - Ejecutar el pipeline completo de nuevo (Corrida B) y comparar byte-a-byte contra Corrida A.
   - Registrar el resultado de la comparación en `manifest.json` (`idempotency_check: { identical_byte_for_byte: true, checked_files: N }`).
3. **Redactar `docs/architecture/INFORME_MAPA_ARQUITECTURA.md`:**
   - Estructura obligatoria de 4 secciones:
     1. **Tabla de los 9 Criterios de Aceptación (`CUMPLE` / `NO CUMPLE`)** con evidencia verificable (ruta de artefacto + comando + conteo).
     2. **Hechos verificados** (con evidencia `archivo:línea` o `pg_proc:...`), reconciliados con el conteo total `N`.
     3. **No resueltos** (volcado/resumen de `unresolved.json` con motivo exacto de cada entrada).
     4. **Limitaciones de las herramientas** (ej. SQL dinámico en PL/pgSQL, comportamiento de `mmdc`, alcance de `verify-code-walls.mjs`).
   - **Prohibición:** no incluir recomendaciones de refactor sin una arista o hallazgo con evidencia que las respalde.
   - **Auto-chequeo Anti-Sesgo:** verificar conteo `N`, no-fusión de dimensiones y evidencia independiente antes de cerrar.

**Gate Fase 7:** `node docs/architecture/scripts/verify-architecture-map.mjs` termina con exit code `0` (0 FAIL) en dos corridas consecutivas idénticas.

---

## 3. Checklist Final de los 9 Criterios de Aceptación

El agente externo **no puede dar por cerrada la tarea** hasta reportar cada fila con evidencia de ejecución real:

| # | Criterio | Artefacto / Comando de verificación |
|---|---|---|
| 1 | Cobertura de archivos 100 % (con `layer`, `domain`, `LOC`) | `nodes.json` (`unclassified === 0`, `missing_domain === 0`) |
| 2 | Cero aristas sin evidencia (`archivo:línea` + hash) | `edges.json` + `verify-architecture-map.mjs` |
| 3 | Trazabilidad diagrama↔JSON bidireccional | `verify-architecture-map.mjs` sobre `L0..L3` y transversales |
| 4 | Idempotencia verificada (2 corridas idénticas byte a byte) | `manifest.json` → `idempotency_check` |
| 5 | Muestreo 30/30 correcto | `edge-verification.json` (`pass === 30`, `fail === 0`) |
| 6 | Verificador ciego sin aristas faltantes | `blind-verification-report.json` (`missing_in_edges === 0`) |
| 7 | Hallazgos contrastados con `baseline-walls.json` | `findings.json` + `findings.md` |
| 8 | Los 72 contratos cruzados con llamadas del frontend y `pg_proc` | `backend-inventory.json` + `persistence-matrix.json` + `verify-db-parity.mjs` |
| 9 | Todos los `.mmd` renderizan sin errores | `mmdc` exit code 0 en todos los `docs/architecture/diagrams/*.mmd` |

---

## 4. Entregables esperados al cierre en `docs/architecture/`

- `nodes.json` (con `domain`, `loc` y nodos backend)
- `edges.json` (con `store-use`, `supabase-rpc`, `supabase-from`, `rpc-to-table`, `local-storage`/`indexeddb`/`sync-queue`, `evidence_hash`)
- `unresolved.json`
- `backend-inventory.json`
- `findings.json` y `findings.md` (con F-026 corregido)
- `persistence-matrix.md` (más `persistence-matrix.json` y `write-path-matrix.json`)
- `cycles-by-component.json`
- `edge-verification.json`, `coverage-check.json`, `edges-secondary-check.json`
- `blind-sample-input.json`, `blind-verifier-output.json`, `blind-verification-report.json`
- `diagrams/L0-context.{mmd,svg}`, `diagrams/L1-layers.{mmd,svg}`, `diagrams/L2-<dominio>.{mmd,svg}`, `diagrams/L3-{dinero,stock,permisos}.{mmd,svg}` + transversales
- `diagrams.md` (índice sincronizado)
- `manifest.json`
- `scripts/*` (todos los extractores y `verify-architecture-map.mjs` confinados aquí)
- `INFORME_MAPA_ARQUITECTURA.md`
