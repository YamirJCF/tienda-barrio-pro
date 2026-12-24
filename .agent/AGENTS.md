# Reglas Específicas del Proyecto (Tienda Barrio Pro)

## 1. Autoridad del Backend y Flujo Unidireccional

La arquitectura separa estrictamente **Backend = Autoridad de la Verdad** (Supabase: PostgreSQL, RPCs, RLS) y **Frontend = Consumidor de Experiencia** (Vue + Pinia):

- **Cálculos y Reglas Críticas en Servidor:** Toda operación financiera (totales, impuestos, descuentos, saldos) y validación real de stock o permisos ocurre en PostgreSQL/RPC/RLS. Prohibido calcular totales de negocio o decidir permisos de seguridad en `.vue`/`.ts` (el frontend solo valida formato de entrada y aplica estilo visual, ej. pintar rojo un negativo).
- **Flujo de Una Sola Vía (`UI → Store → Supabase`):** Los Stores de Pinia son caché temporal, nunca fuente de verdad. Asume que cualquier dato en memoria puede estar obsoleto; toda escritura re-valida invariantes en el Backend.
- **Espera, Bloqueo y Cero Optimistic UI en Dinero/Stock:** Las lecturas muestran *Skeletons* acordes a la estructura real; las mutaciones (`POST`/RPC) muestran estado de carga y bloquean doble envío hasta resolver la promesa. Prohibido usar *Optimistic UI* en operaciones de dinero, caja o inventario.
- **Contrato de Esquema:** Prohibido agregar campos "mockeados" en componentes o stores que no existan previamente en el contrato de datos del Backend.

## 2. Verificación de Esquema Real (Anti-Alucinación de Nombres)

Antes de escribir CUALQUIER línea de SQL, RPC o migración que referencie una tabla o columna que no fue creada en esta misma tarea, es OBLIGATORIO ejecutar primero:

    SELECT column_name, data_type FROM information_schema.columns WHERE table_name = '<tabla>';

El resultado crudo de esa consulta debe citarse explícitamente antes de escribir el código. Nunca asumas un nombre de tabla/columna por analogía con otro proyecto, otro documento, o "cómo normalmente se llamaría". Postgres NO valida referencias dentro de un bloque `plpgsql` hasta tiempo de ejecución — que una función se cree sin error NO significa que los nombres sean correctos. Si el nombre no se pudo verificar contra el esquema real, dilo explícitamente en vez de asumir.

## 3. Prohibición de Fallos Silenciosos

Ningún bloque `EXCEPTION`, `catch`, o guardia condicional puede convertir un error en un resultado que parezca válido (0, `null`, lista vacía, "$0", pantalla en blanco sin aviso).

- Prohibido usar `IF EXISTS (SELECT ... information_schema.tables ...)` para "tolerar" que una tabla o función dependiente no exista. Si la dependencia es obligatoria para la lógica de negocio, debe fallar con `RAISE EXCEPTION` explícito y describir la ausencia — nunca saltarse el paso en silencio.
- Todo `EXCEPTION WHEN OTHERS` en un RPC debe relanzar el error (`RAISE`) para que se propague al cliente como error real, nunca devolver un JSON con forma distinta al payload exitoso (`success:false` disfrazado de dato válido).
- Antes de dar por cerrada cualquier tarea, responde explícitamente: "¿qué ve el usuario en pantalla/logs si esto falla?" Si la respuesta es "lo mismo que cuando funciona correctamente", la tarea no está completa.

## 4. Reutilización Obligatoria de Funciones de Seguridad Centralizadas

Antes de escribir cualquier política RLS o validación de acceso nueva, ejecuta primero:

    SELECT proname FROM pg_proc WHERE proname ILIKE '%store_access%' OR proname ILIKE '%current_store%';

Si existe una función centralizada de validación de acceso (ej. `get_current_store_id()`, `assert_store_access()`), la política nueva DEBE usarla. Está prohibido reimplementar el `EXISTS`/`JOIN` de validación de tienda desde cero en cada tabla nueva — hacerlo introduce inconsistencias entre tablas (algunas reconocen admins, otras no) que son difíciles de detectar después.

## 5. Distinción Obligatoria entre "Código Revisado" y "Probado con Evidencia"

Ningún ítem de una checklist, plan o reporte de verificación puede marcarse como completado (✅) sin evidencia de ejecución real (output de consola, screenshot, log). "El código se ve correcto" o "debería funcionar" se marca como parcial (🟡), nunca como aprobado.

Toda funcionalidad con una rama de "caso límite" o "excepción" (remanente, error, rechazo, límite superado) debe probarse ejecutando específicamente ESA rama — no solo el camino feliz (happy path). Un bug puede sobrevivir indefinidamente si solo se prueba el caso exitoso.

## 6. Auditoría de Impacto Cruzado Antes de Modificar Esquema Compartido

Antes de introducir un nuevo valor de enum/tipo (ej. un nuevo `movement_type`, `status`, o similar) o modificar el comportamiento de una tabla usada por más de un módulo, ejecuta:

    SELECT proname FROM pg_proc WHERE prosrc ILIKE '%<nombre_tabla_o_columna>%';

Revisa cada función que aparezca en el resultado antes de aplicar el cambio. Ninguna migración que toque una tabla compartida entre módulos se considera completa sin haber listado explícitamente qué otras funciones la usan y confirmado que ninguna se rompe.

## 7. Documentación Explícita de Trade-offs y Alcance Diferido

Toda simplificación de alcance ("MVP", "por ahora", "fuera de alcance", "se difiere") debe registrarse con tres elementos explícitos: qué se decidió, por qué (el trade-off concreto), y bajo qué condición futura se debería revisar. No basta con marcar algo como "pendiente" sin esa justificación — la ausencia de razón documentada es en sí misma una señal de que la decisión no fue deliberada.

## 8. Privilegios Base en Tablas Nuevas

Toda tabla nueva creada vía migración SQL debe incluir explícitamente `GRANT ALL ON TABLE <tabla> TO anon, authenticated, service_role;` (o los roles relevantes) — Supabase Cloud NO lo asigna automáticamente fuera del dashboard, a diferencia de crear la tabla vía UI. La omisión de esto provoca errores 42501 (Permission Denied) que pueden confundirse con fallos de RLS impidiendo el paso a producción.

## 9. Principios Anti-Sesgo (Verificación y Auditoría)

### 9.1 Invariante de Reconciliación por Conteo
Calcula `N = total de hallazgos, discrepancias, ausencias, contradicciones o resultados negativos producidos`; toda conclusión debe incluir exactamente `N` referencias explícitas (una por hallazgo).
### 9.2 Principio de No-Fusión de Dimensiones
Al evaluar preguntas distintas (ej. *¿existe en producción?* vs *¿cumple la regla de negocio?*), una respuesta positiva a una dimensión nunca justifica, mitiga ni silencia una negativa en otra.
### 9.3 Prohibición de Citar la Fuente Auditada Como Evidencia Propia
Si auditas un artefacto `X`, toda afirmación escrita dentro de `X` es material a verificar, nunca evidencia verificada; solo cuenta lo confirmado por consulta, lectura o ejecución propia.
### 9.4 Auto-Chequeo Obligatorio Antes de Cualquier Cierre
Antes de entregar cualquier conclusión, verifica mecánicamente `9.1`, `9.2` y `9.3`; si cualquiera falla, detén y reescribe la conclusión antes de presentarla.

## 10. Ecógrafo Estructural de Resolución (Diagnóstico Mecánico vs. Solución Creativa)

**Disparador (Modo Quirúrgico):** Obligatorio al resolver bugs, discrepancias o modificar tablas, RPCs, servicios o Stores compartidos (exento en cambios puramente visuales/cosméticos). El cumplimiento está protegido por el hook `pre-commit` (`scripts/verify-impact-hook.mjs`), que bloquea commits en capas compartidas sin un sello de escaneo activo.

### 10.1 Fase A — Diagnóstico 100% Mecánico (Cero Creatividad / Cero Suposiciones)
Antes de proponer o editar código en capas compartidas, es OBLIGATORIO ejecutar:

    node scripts/scan-impact.mjs <entidad_tabla_rpc_o_store>

Con el output real de consola (y la consulta de la Regla 6 si toca SQL), imprime este cuadro de 4 líneas antes de modificar archivos:
1. **Origen Real del Fallo:** `[Dato en BD | Contrato RPC | Estado en Store | Render en UI]`
2. **Contratos RVC Activos:** `[Filas devueltas en el Eje 1 del escáner]`
3. **Radio de Explosión:** `[Archivos .sql, .ts y .vue devueltos en los Ejes 2 y 3 que consumen el objeto]`
4. **Semáforo de Frontera (Muros Inviolables):**
   - 🚫 **Muro 1 (Autoridad):** Si el fallo es de dato o cálculo financiero/stock → Prohibido parchar en `.vue`/`.ts` (ir a SQL).
   - 🚫 **Muro 2 (Acoplamiento):** Si el cambio altera firma o payload compartido → Obligatorio actualizar todos los consumidores del punto 3.
   - 🚫 **Muro 3 (Visibilidad):** Cumplimiento estricto de la Regla 3 (cero silenciamiento de errores).

### 10.2 Fase B — Solución Creativa dentro de la Cancha
Una vez fijados los muros de la Fase A, aplica creatividad técnica para resolver la causa raíz sin efectos secundarios. Cuando el problema admita más de un camino arquitectónico o de experiencia de usuario, **propón 2 o 3 opciones creativas viables** que respeten estrictamente los contratos del punto 2 y la integridad de los vecinos del punto 3.

## 11. Inmutabilidad y Aislamiento de Flujos de Correo/Auth, Creación de Cuentas y Datos Iniciales (Docker vs. Cloud)

Dado que la infraestructura externa de **Correo / Auth** (despacho SMTP real, enlaces de confirmación/recuperación de Supabase Cloud) y el **estado de datos de producción** no son ejecutables de extremo a extremo dentro de Docker local, rigen tres muros obligatorios:

### 11.1 Prohibición de Modificar Comportamiento de Auth y Creación de Cuentas por Pruebas Locales
- Está **terminantemente prohibido** modificar, debilitar, agregar banderas (`if (isLocal)`, bypass de `email_confirmed_at`) o cambiar el comportamiento de registro, login, verificación de correo, recuperación de contraseña o creación atómica de tienda (`handle_new_user_atomic`, `SDD-029`, guardias de `router/index.ts`, `RegisterStoreView.vue`, `CheckEmailView.vue`) en `frontend/src/` o `supabase/migrations/` para "adaptarlos" a Docker.
- Lo que no se puede probar de extremo a extremo en local **no se toca ni se altera**.

### 11.2 Aislamiento Estricto de Creación de Cuentas y Datos Iniciales
- **Estado Inicial Canónico:** Toda cuenta y tienda nueva nace exclusivamente a través del flujo oficial de servidor con sus tablas operativas limpias (en cero) y catálogos base oficiales. Queda prohibido inyectar datos semilla, productos ficticios, saldos iniciales o atajos de onboarding dentro de migraciones productivas (`supabase/migrations/`) o código de interfaz (`frontend/src/`).
- **Frontera de Semillas de Prueba:** Cualquier confirmación manual de usuario o carga de datos para pruebas en Docker debe realizarse **únicamente por fuera del código productivo y de las migraciones** (vía ejecución SQL efímera en consola sobre `supabase_db_prueba` o scripts en `supabase/tests/` con `BEGIN; ... ROLLBACK;`), garantizando que **cero datos o parches de prueba pasen a Supabase Cloud**.

### 11.3 Compuerta de Bloqueo en Flujos Aislados
- Si durante una tarea se detecta cualquier necesidad de tocar `auth`, envío de correos, triggers de alta de cuenta o inicialización de datos de tienda, el agente debe **detenerse y pedir autorización explícita al usuario**, manteniendo esos flujos 100% blindados y separados del resto de módulos operativos (Caja, POS, Inventario, Clientes, Reportes).

## 12. Gobernanza de Arquitectura UX, Flujos y Señalización (Blindaje en 5 Anillos)

Toda modificación o adición en la interfaz, rutas, modales globales o alertas se rige por [`documentation/03_ui_ux_design/UX_ARQUITECTURA_SISTEMA.md`](../documentation/03_ui_ux_design/UX_ARQUITECTURA_SISTEMA.md) y su manifiesto ejecutable [`documentation/03_ui_ux_design/ux-manifest.json`](../documentation/03_ui_ux_design/ux-manifest.json):

### 12.1 Consulta Obligatoria y Gate UX-0
- Antes de proponer o modificar flujos, rutas o modales, es obligatorio leer `UX_ARQUITECTURA_SISTEMA.md`, `ux-manifest.json` y la ficha del Contexto correspondiente (`documentation/03_ui_ux_design/CONTEXTOS/C1..C8`, cuando exista).
- Ninguna ruta, vista nueva, overlay global en `App.vue` ni cambio a `BottomNav.vue` puede implementarse sin superar antes el **Gate UX-0** (4 preguntas obligatorias: `Contexto y Objeto ORCA`, `Verdad Contable / Read Model`, `Arquetipo A–F + Matriz N1–N5 + Top Tasks`, `Higiene de Crecimiento`) registrado en `documentation/03_ui_ux_design/UX_ADR_LOG.md`.

### 12.2 Regla de 2 Commits Separados y Prohibiciones Mecánicas
- **Separación obligatoria:** Prohibido mezclar cambios a la Zona de Gobernanza UX (`documentation/03_ui_ux_design/ux-manifest.json`, `documentation/03_ui_ux_design/UX_ARQUITECTURA_SISTEMA.md`, `documentation/03_ui_ux_design/UX_ADR_LOG.md`) o a los Guardarraíles/Lockfile (`.agent/AGENTS.md`, `.agent/LOCKFILE.md`, `.githooks/**`, `scripts/verify-*.mjs`, `scripts/render-contract-summary.mjs`, `scripts/run-blind-verifier.mjs`, `scripts/run-contract-sql-tests.mjs`, `scripts/audit/run-readonly-db-audit.mjs`, `scripts/e2e/seed-e2e-local.mjs`, `contracts/baseline-walls.json`, `contracts/approved-contracts.json`, `supabase/tests/fixtures/shared_test_tenants.sql`, `frontend/src/__tests__/architecture/ux-fitness.spec.ts`, `frontend/src/__tests__/architecture/code-walls-fitness.spec.ts`, `frontend/src/__tests__/architecture/contract-harness-fitness.spec.ts`, `frontend/src/__tests__/architecture/agent-docs-fitness.spec.ts`, `frontend/playwright.config.ts`, `frontend/e2e/fixtures/walls.ts`, `.github/workflows/architecture-guard.yml`, `.github/workflows/e2e-browser-guard.yml`, `.github/CODEOWNERS`) con cambios de código de producto (`frontend/src/views/**`, `components/**`, `stores/**`, `composables/**`, `data/**`, `router/**`, `App.vue`) en el mismo commit. La lista fuente de verdad es `GUARDRAIL_EXACT_FILES` y `GOVERNANCE_UX_FILES` en `scripts/verify-ux-governance.mjs`.
- **Protocolo para cambios estructurales UX:** (1) Commit arquitectónico exclusivo con nueva entrada `UX-ADR-XXX` y marcador `[UX-ARCH-APPROVED]`; (2) Commit de implementación alineado 1:1 con `ux-manifest.json`.
- **Prohibiciones absolutas:**
  - Prohibido usar `git commit --no-verify` o evadir `.githooks/pre-commit` / `.githooks/commit-msg`.
  - Prohibido debilitar `frontend/src/__tests__/architecture/ux-fitness.spec.ts` (`.skip`, `.only`, `.todo`, `xit`, `xdescribe` o eliminar aserciones).
  - Prohibido aumentar cualquier array de `baselineDebt` en `ux-manifest.json` (solo puede reducirse o mantenerse igual).
  - Prohibido introducir `alert()`, `confirm()`, `prompt()`, importaciones nuevas de `vue-toastification` o usos nuevos de `material-icons`.
- **Invariante Regla 11:** Las rutas y subvistas del Contexto `C8` marcadas como `blindada` (incluyendo `GatekeeperPending.vue`) no se modifican salvo autorización explícita del usuario.

### 12.3 Economía Verbal e Interfaz Intuitiva (Estándar POS)
- **Modelo de referencia (`POSView.vue`):** En estado operativo normal (sin error ni bloqueo), toda vista o modal muestra únicamente **Dato clave + Campo + Acción**. Queda prohibido incluir cajas o banners fijos de *"protocolo"*, manuales permanentes o textos que expliquen cómo funciona la pantalla.
- **1 Idea = 1 Lugar (Cero Repetición):** Si el título, pestaña o etiqueta del campo ya nombra el objeto o la acción, está prohibido repetirlo en subtítulos, párrafos introductorios, placeholders o dentro del botón.
- **Presupuesto de Palabras:**
  - Botones y pestañas: **1 a 3 palabras** (ej. `Cobrar`, `Cerrar Caja`, `Fuera de caja`).
  - Títulos de vista/modal y etiquetas de campo: **1 a 4 palabras** (ej. `Efectivo en Cajón`, `Cupo Inicial`).
  - Estados vacíos y alertas `N1`/`N3`: **máximo 1 oración directa** (`Causa + Acción`, máximo **25 palabras** estáticas por `<p>`).
- **Arquitectura Invisible:** Las reglas internas del servidor (`FIFO`, `P&L`, `OPEX`, `SQL`, `RPC`, `Kardex`, *"el servidor calcula/valida"*) gobiernan el código, **nunca** se narran en `<template>` al usuario (auditado automáticamente en `ux-fitness.spec.ts`).

## 13. Fidelidad Estricta 1:1 Stitch → Vue y Geometría Contenida de Modales

Toda pantalla o modal aprobado en Stitch (`projects/2378715863058578270`) constituye un **contrato visual y funcional exacto**, nunca una referencia aproximada sujeta a criterio del agente (auditado mecánicamente en `ux-fitness.spec.ts` #9):

1. **Cero Interpretación Libre (`+0 / -0` Controles):** Antes de codificar en Vue una pantalla validada en Stitch, es obligatorio descargar e inspeccionar su HTML real. Queda **terminantemente prohibido** agregar botones/secciones que no existan en Stitch, duplicar dentro de un modal una acción que ya vive en la tarjeta de la lista (ej. `Eliminar`), cambiar el orden/alineación de acciones del footer o sustituir dropdowns estilizados por `<select>` nativos del sistema operativo.
2. **Geometría Contenida Obligatoria en Todos los Modales (`BaseModal.vue` y custom):**
   - **Sheet (`variant="sheet"` — Formularios, Fichas y Subflujos):** Siempre acotado al chasis móvil centrado `w-full max-w-md mx-auto rounded-t-3xl` sobre backdrop con `backdrop-blur`, fondo `#fdf9e9` (`dark:#12161a`) y borde `#e6e3d3` (`dark:#333c48`). Prohibido renderizar modales a `100vw` sin restricción `max-w-md` o usar `max-w-lg/xl/2xl...`.
   - **Dialog (`variant="dialog"` — Confirmaciones, Eliminaciones y Alertas Puntuales):** Siempre centrado vertical y horizontalmente (`items-center justify-center p-4`), ancho `max-w-[340px]` (`dialogSize="sm"`) o `max-w-md` (`dialogSize="md"` únicamente cuando porta un Read Model), `rounded-3xl`, superficie `#ffffff` (`dark:#1e232a`). Prohibido abrir una ficha `sheet` detrás para montar encima un diálogo de confirmación.
3. **Gobierno Único del Modo Oscuro (`.dark`):** Prohibido usar `@media (prefers-color-scheme: dark)` en componentes `.vue`. Todo componente obedece exclusivamente al motor global de tema (`Mostrador Cálido` Claro/Oscuro) mediante la clase `.dark` en `<html>`.

## 14. Arnés Determinista, Contratos y LOCKFILE

El repositorio se protege con un arnés determinista de 6 verificadores ejecutados en `.githooks/pre-commit` (prohibido evadirlos con `git commit --no-verify`):

1. `scripts/verify-impact-hook.mjs` — Ecógrafo de impacto (Regla 10): sello de scan-impact en capas compartidas.
2. `scripts/verify-aduana.mjs` — Aduana Inmutable: Patrón A (verificador confiable vs diff candidato), anti-testwashing (Regla 6) e inmutabilidad de gobernanza (Regla 0).
3. `scripts/verify-ux-governance.mjs` — Gobernanza UX en 5 anillos: Reglas 1–4, monotonicidad de `baselineDebt` y fitness anti-debilitamiento.
4. `scripts/verify-code-walls.mjs` — Muros 1–3 y monotonicidad de `contracts/baseline-walls.json`.
5. `scripts/verify-contract-governance.mjs` — Candado de 3 commits e integridad SHA-256 de contratos.
6. `scripts/verify-contract-coverage.mjs` — Cobertura estructural de contratos (0% IA).

`.agent/LOCKFILE.md` registra los elementos bloqueados (`LF-001`..`LF-016`): tocarlos exige `[LOCKFILE-APPROVED]` en el mensaje de commit y, para cambios estructurales UX, `[UX-ARCH-APPROVED]` en commit separado. El Guardián de Docs de Agentes (`frontend/src/__tests__/architecture/agent-docs-fitness.spec.ts`) valida rutas, anclas de reglas y paridad de hooks de este documento y de los skills, y corre en `pre-commit` y en CI.


