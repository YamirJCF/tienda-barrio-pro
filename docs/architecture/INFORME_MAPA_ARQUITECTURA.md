# INFORME MAPA ARQUITECTURA — Tienda Barrio Pro

> **Rama:** `architecture-map` · **Commit base de generación:** `eb44a62` (2026-12-13T09:35:32-05:00)
> **Herramientas (versiones exactas, `manifest.json → tools`):** node v24.12.0 · ts-morph 28.0.0 · @vue/compiler-sfc 3.5.47 · mmdc 12.2.0 · PostgreSQL 17.6 (contenedor efímero local `supabase_db_prueba`, puerto 54322)
> **Portón (gate):** `node docs/architecture/scripts/verify-architecture-map.mjs` → **exit 0, dos corridas consecutivas idénticas** (145/145 comprobaciones OK, 0 FAIL; 144 previas + 1 checksum de este informe).
> Documento generado a partir de artefactos verificables en `docs/architecture/`; ninguna afirmación depende de este texto como evidencia (material a verificar, no evidencia propia).

---

## 1. Tabla de los 9 Criterios de Aceptación

| # | Criterio | Veredicto | Evidencia verificable (artefacto + comando + conteo) |
|---|---|---|---|
| 1 | Cobertura de archivos 100 % (con `layer`, `domain`, `LOC`) | **CUMPLE** | `nodes.json`: 306/306 nodos con `layer`+`domain`+`loc`/`sloc`; `unclassified = 0`, `sin domain = 0`; 23 capas. Comando: `node docs/architecture/scripts/verify-architecture-map.mjs` (check `nodes.json: 0 sin clasificar`). |
| 2 | Cero aristas sin evidencia (`archivo:línea` + hash) | **CUMPLE** | `edges.json`: 2417 aristas; `sin evidence = 0`, `sin evidence_hash = 0` (formato 12 hex, `sha256(línea).slice(0,12)`). Comando: `verify-architecture-map.mjs` (check `toda arista tiene from/kind/evidence/evidence_hash`). |
| 3 | Trazabilidad diagrama↔JSON bidireccional | **CUMPLE** | `verify-architecture-map.mjs`: 24 pares `.mmd`↔JSON (L0 + L1 + 12 L2 + 3 L3 + 7 transversales) verificados recalculando nodos/aristas/conteos desde las fuentes; `.mmd` exactos, sin sobrantes ni faltantes. |
| 4 | Idempotencia verificada (2 corridas idénticas byte a byte) | **CUMPLE** | `manifest.json → idempotency_check`: `{ checked_files: 86, identical_byte_for_byte: true, diffs: [] }`. Comando: `node docs/architecture/scripts/run-idempotency-ab.mjs` (pipeline completo ×2, SHA-256 de 86 artefactos, 0 diffs, exit 0). |
| 5 | Muestreo 30/30 correcto | **CUMPLE** | `edge-verification.json`: `{ verified: 30, pass: 30, fail: 0 }` (20 internas + 10 externas, muestra determinista). Comando: `node docs/architecture/scripts/verify-edge-sample.mjs`. |
| 6 | Verificador ciego sin aristas faltantes | **CUMPLE** | `blind-verification-report.json`: `missing_in_edges = 0`, 112/112 hallazgos exactos (0 cercanos), recall informativo 100 %, gate `OK`. Sesión ciega independiente (subagente sin acceso a `docs/architecture/`), muestra de 10 archivos con semilla 20261212. Comandos: `select-blind-sample.mjs`, `compare-blind-verifier.mjs`. |
| 7 | Hallazgos contrastados con `baseline-walls.json` | **CUMPLE** | `findings.json → reconciliation_status: OK` — 28 hallazgos F-001..F-028; 29 aserciones contra `findings.md` (F-003/F-004/F-005/F-012/F-017/F-027) y `contracts/baseline-walls.json` pasaron. Comando: `node docs/architecture/scripts/extract-findings.mjs`. |
| 8 | Los 72 contratos cruzados con llamadas del frontend y `pg_proc` | **CUMPLE** | `backend-inventory.json → summary`: `contracts = 72` (= 71 con llamador frontend + 1 backend-only), `called_without_contract = 0`, `contract_orphan = 0`, `db_rpcs = 101`. `persistence-matrix.json → summary.rpc_contracts = 72`, `distinct_rpcs_invoked = 71`. Paridad DB verificada dentro de `extract-backend.mjs` (`verify-db-parity.mjs` sobre Postgres efímero). |
| 9 | Todos los `.mmd` renderizan sin errores | **CUMPLE** | 24/24 `.mmd` → 24 `.svg` con `mmdc -b transparent` exit 0 en cada uno (mmdc 12.2.0). Renderizado determinista: re-render byte-idéntico verificado (Fase 5 + corrida A/B). |

**Resultado: 9/9 CUMPLE.**

---

## 2. Hechos verificados (evidencia `archivo:línea` / `pg_proc:...`, reconciliados con el conteo total N)

Conteo principal del mapa: **N = 2417 aristas** (`edges.json → total_edges`). Reconciliación exacta:

- **N = 2417 = 1316 (import) + 618 (runtime) + 483 (backend).**
- Imports: 1316 = 1198 `static` + 53 `type_only` + 65 `dynamic`; por clasificación: 889 internas + 414 externas + 13 `unclassified_module` (889+414+13 = 1316).
- Runtime (frontend, `is_runtime`): 618 = 314 `store_use` + 76 `supabase_rpc` + 35 `supabase_from` + 67 `local_storage` + 54 `indexeddb` + 28 `sync_queue` + 21 `network_event` + 23 `route`.
- Backend (`is_backend`): 483 = 358 `rpc_to_table` + 125 `rpc_to_rpc`.

Hechos individuales con evidencia:

1. **Cobertura de nodos:** 306 nodos = 152 producción alcanzables + 1 huérfano de producción + 1 no alcanzable de producción + 47 tests + 101 migraciones Supabase + 4 puntos de entrada (`nodes.json`; totales en `findings.json → orphan_nodes.totals`; 152+1+1+47+101+4 = 306).
2. **Cadena de venta FE→RPC→tabla:** `frontend/src/data/repositories/saleRepository.ts:343` invoca `supabase.rpc('rpc_procesar_venta_v3', …)` → `pg_proc:public.rpc_procesar_venta_v3` existe → aristas `rpc_to_table` a `sales` con lectura en `pg_proc:public.rpc_procesar_venta_v3:L78` y escritura en `pg_proc:public.rpc_procesar_venta_v3:L225`; tabla `sales` con `rls_enabled = true` y 2 políticas (`backend-inventory.json → tables`).
3. **Venta offline:** `frontend/src/data/repositories/saleRepository.ts:454` encola `addToSyncQueue('CREATE_SALE', enrichedPayload)` → consumidor `frontend/src/data/syncQueue.ts:574` (`case 'CREATE_SALE'`); persistencia local vía `idb` (`frontend/src/data/syncQueue.ts:15`) (F-024).
4. **Apertura de caja:** `pg_proc:public.abrir_caja:L20` lee/escribe `cash_sessions`; llamadores frontend en `frontend/src/data/repositories/cashRepository.ts:364` (escritura) según `write-path-matrix.json` (127/127 comprobaciones en `--verify`).
5. **RLS y superficie backend:** 32 tablas con `tables_without_rls = 0`, 53 políticas, 101 funciones públicas (95 `security_definer`), 595 grants de tablas + 172 de rutinas (`backend-inventory.json → summary`).
6. **Ciclos:** 180 SCCs (Tarjan), 2 no triviales (18 nodos/28 ciclos elementales + 2 nodos/1 ciclo); 28 de 29 ciclos pasan por `stores/auth.ts` (F-001/F-027; `cycles-by-component.json`). Base de detección: imports `static`+`type_only` (las `dynamic` quedan excluidas de la base de ciclos, F-022).
7. **Contratos RPC:** 72 contratos = 71 invocados desde frontend + 1 backend-only (F-009); 0 llamadas frontend sin contrato; 0 contratos huérfanos (`backend-inventory.json → summary`).
8. **Persistencia:** 117 referencias de producción en 203 archivos escaneados; 15 tablas distintas referenciadas; 71 RPCs distintos invocados; 68 discrepancias documentadas (tipos generados vs migraciones vs base real) — no ocultas, volcadas en `persistence-matrix.json → discrepancies` (F-006/F-007/F-008/F-010).
9. **Verificación ciega:** muestra determinista de 10 archivos (semilla 20261212, 10 capas distintas); 112 hallazgos de la sesión ciega → 112 coincidencias exactas con `edges.json` tras corregir dos brechas genuinas del extractor (referencias desnudas a `localStorage`; operaciones idb sobre handles rastreados por dataflow local). Primera pasada: 15 faltantes → FALLO → corrección → `missing_in_edges = 0`.
10. **Idempotencia:** pipeline de generación completo ejecutado dos veces (corridas A y B); 86 artefactos comparados SHA-256 byte-a-byte; 0 diferencias (`idempotency-check.json`). Los timestamps de los artefactos se anclan al commit base (`git show HEAD`), nunca al reloj.

**No se incluyen recomendaciones de refactor:** las violaciones de capa (27 bypass UI→repos, 23 puntos de acceso directo a Supabase F-005, 7 imports inversos + 3 dinámicos + 7 runtime) son hechos documentados en `findings.json`/`findings.md`, no recomendaciones.

---

## 3. No resueltos (`unresolved.json`)

**Volcado exacto:** `docs/architecture/unresolved.json` = `[]` — **0 entradas**.

Motivo de cada categoría potencial de no-resolución (todas verificadas en vacío o con tratamiento explícito):

- **RPC con nombre no literal:** 0 entradas. Los `.rpc('literal')` se resuelven directo; los no literales se resuelven por dataflow local de asignaciones; si no hay literal, la arista lleva `resolution: 'non_literal'` explícita (nunca un target inventado) y queda registrada como tal, no como pendiente.
- **`.from()` con tabla no literal / receptor no Supabase:** 0 entradas (`from_other_receiver = []`, `from_unknown_op = 0`; 16 `Array.from` descartados por diseño).
- **Módulos de import sin resolver:** `edges.summary.unresolved_files = 0` (los 13 `unclassified_module` son módulos de librería externos clasificados como externos/no-internos, no archivos faltantes).
- **Backend:** `backend-inventory.json → summary.unresolved_entries = 0`.
- **Cobertura de imports:** `coverage-check.json`: muestra de 10 archivos, 57/57 imports presentes en `edges.json`, `coverage_ratio = 1.0`, 0 ausentes.

---

## 4. Limitaciones de las herramientas

1. **SQL dinámico en PL/pgSQL:** la resolución `rpc_to_table` (358 aristas) es análisis estático de `prosrc` (pg_proc) con SQL literal. Un `EXECUTE` con cadena construida dinámicamente no es trazable; las 358 aristas son un **piso**, no un techo.
2. **`mmdc` (mermaid-cli 12.2.0):** renderiza con navegador headless. Para `.mmd` idénticos el SVG es byte-idéntico (verificado en Fase 5 y en la corrida A/B), pero entre máquinas/entornos distintas el render podría variar (fuentes/métricas). La fuente de verdad verificable es el `.mmd`, contrastado contra JSON por `verify-architecture-map.mjs`.
3. **Alcance de `scripts/verify-code-walls.mjs` (auditoría de gobernanza, distinta de este mapa):** verifica 3 muros (fallos silenciosos, frontera de capas, higiene de migraciones) + monotonicidad de `contracts/baseline-walls.json`, sobre AST de TS/Vue y migraciones. Su alcance difiere del mapa: F-012 documenta, frente a los 23 puntos F-005, 4 puntos ciegos de su AST y 4 puntos fuera de los directorios vigilados (15 en baseline, 1 legado).
4. **Verificador ciego:** cubre 10 de 204 archivos de producción (muestra con semilla, no exhaustivo). El gate estricto es `missing_in_edges = 0` (faltantes del mapa); el recall de la sesión ciega es informativo, no gate.
5. **Aristas runtime:** extraídas por AST (ts-morph/@vue/compiler-sfc), **no por ejecución**. El dataflow de handles idb y de literales RPC es local al archivo (sin análisis interprocedural entre módulos más allá de lo documentado); las opciones de `openDB` se reconocen como `MethodDeclaration`/`PropertyAssignment` con funciones.
6. **Base de ciclos:** detección sobre imports `static`+`type_only`; las aristas `dynamic` (65) y las runtime quedan fuera de la base de ciclos (F-022), aunque se enumeran por SCC Tarjan sobre la base de imports (180 SCCs).
7. **`manifest.json → base_commit`:** se ancla al HEAD en el momento de la generación (`eb44a62`). Un commit posterior no reescribe los artefactos ya registrados (problema del huevo y la gallina inherente); la idempotencia se prueba ejecutando el pipeline dos veces sobre el **mismo** HEAD (corridas A y B de `run-idempotency-ab.mjs`).
8. **Este informe** es un documento manuscrito: no es salida del pipeline de generación y por tanto no forma parte de la instantánea A/B (86 archivos); su checksum sí queda registrado en `manifest.json → artifacts`.

---

## Auto-chequeo Anti-Sesgo (cierre)

- **Conteo N reconciliado:** 2417 aristas descompuestas y sumadas (1316+618+483; 1198+53+65; 889+414+13; 618 y 483 por kind); 306 nodos sumados (152+1+1+47+101+4); 72 contratos sumados (71+1). Sin residuos sin contabilizar.
- **No-fusión de dimensiones:** cada criterio de la tabla se evaluó contra su artefacto específico; la existencia de un artefacto no justifica el cumplimiento de otro (p. ej., criterio 2 = evidencia por arista, no trazabilidad de diagramas).
- **Evidencia independiente:** ningún hecho de este informe se apoya en este documento; todos remiten a `docs/architecture/*` verificables por comando reproducible. Los hallazgos negativos (68 discrepancias de persistencia, 13 módulos no clasificados, 1 huérfano + 1 no alcanzable de producción, 1 contrato backend-only, 101 migraciones huérfanas, 5 tests huérfanos, violaciones F-003/F-004/F-005) están declarados explícitamente en las secciones 2 y 4 y en `findings.json`, sin silenciar.