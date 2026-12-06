---
name: fase2-contrato-rpc
description: Ejecuta de extremo a extremo la metodología Fase 2 (contrato caja negra, contraste/alineación documental, test SQL y cierre de PRs) para RPCs P1 en clones aislados, avanzando de forma continua y deteniéndose únicamente ante bugs, ambigüedades de negocio o fallos de verificación.
---

# Skill: Metodología Continua Fase 2 — Contratos RPC P1

Esta skill encapsula el flujo completo probado entre los PRs `#25` y `#31` para cerrar RPCs P1 en Fase 2 sin paradas manuales entre cada compuerta, reservando los frenos únicamente para anomalías reales, decisiones de negocio ambiguas o fallos de verificación.

---

## 1. Reglas Inviolables de Entorno y Gobernanza

1. **Intangibilidad local y de producción:**
   - Nunca modificar la rama local principal (`chore/pin-stitch-project`) ni su working tree.
   - Nunca modificar producción (solo consultas `SELECT` de solo lectura si se requiere verificar `pg_proc`, privilegios, índices o triggers).
2. **Clones aislados (prohibido `git worktree`):**
   - `scan-impact.mjs` falla en worktrees porque `.git` es un archivo y no un directorio. Usar siempre `git clone --branch master --single-branch https://github.com/YamirJCF/tienda-barrio-pro.git <ruta>`.
   - Configurar en cada clon: `git config core.hooksPath .githooks`, copiar `user.name` y `user.email` del repo local, y ejecutar `npm ci` en `<clon>/frontend` para que `verify-code-walls.mjs` y los hooks locales corran sin `--no-verify`.
   - **Prohibido** usar `git commit --no-verify`.
3. **Candado de 3 Commits (`LF-016`) y separación documental:**
   - **Commit 1** (rama `feat/contract-<rpc>`): únicamente `contracts/rpc/<rpc>.contract.json` + SHA-256 en `contracts/approved-contracts.json` con marcador `[LOCKFILE-APPROVED]`.
   - **PR de Docs** (rama `docs/align-<rpc>`): únicamente archivos bajo `documentation/`. Si se edita `RVC_registro_vivo_contratos.md`, ejecutar `node scripts/scan-impact.mjs <entidad>` antes de commitear.
   - **Commit 2** (rama `feat/contract-<rpc>`): únicamente `supabase/tests/contracts/<rpc>.test.sql` (prohibido modificar el contrato, `approved-contracts.json` o `shared_test_tenants.sql`, y prohibido hacer `rebase` sobre Commit 1).
   - **Commit 3** (solo si se autoriza corregir un bug del RPC real): migración SQL.
4. **Regla 11:** Si el RPC o cualquier hallazgo toca `auth`, envío de correos, `handle_new_user_atomic` o datos iniciales de tienda, **DETENERSE** y pedir autorización explícita.

---

## 2. Condiciones Taxativas de Parada (Hard Stops)

Avanza de forma continua entre fases **sin pedir confirmación intermedia**, y detente **únicamente** si ocurre alguno de los siguientes eventos:

1. **Ambigüedad de negocio / conflicto real:** La documentación contradice al código vigente y no hay una decisión previa documentada (ej. duda sobre quién debe tener permiso o qué fórmula financiera es la correcta).
2. **Bug o comportamiento anómalo del RPC real:** Al inspeccionar o al ejecutar `run-contract-sql-tests.mjs`, alguna regla falla por comportamiento real del RPC. No parches el RPC ni hagas push; reporta el hallazgo exacto y espera decisión.
3. **Fallo en validadores o CI:** Falla `verify-contract-coverage.mjs`, `verify-contract-governance.mjs`, `verify-code-walls.mjs`, algún hook `.githooks/*` o `architecture-guard` en GitHub.
4. **Regla 11 o conflicto no trivial de Branch Protection.**
5. **Cierre del RPC:** Al completar la Compuerta 5 (ambos PRs fusionados y clones eliminados), reporta el resultado final y espera la instrucción para el siguiente RPC (a menos que el usuario haya pedido explícitamente procesar varios en lote).

---

## 3. Flujo Continuo de Ejecución por RPC

### Fase A — Diagnóstico + Commit 1 (Contrato y Lockfile)
1. `git fetch origin` y verificar `origin/master:contracts/approved-contracts.json`.
2. Inspeccionar el RPC en `origin/master` (migración vigente + `20261203145835_revoke_internal_and_anon_rpc_privileges.sql` post-Pista B) y, si hace falta confirmar paridad, consultar `pg_proc` / privilegios / triggers en producción en **solo lectura**.
   - Verificar: firma exacta, `DEFAULT`s, tipo de retorno, sobrecargas duplicadas, `SECURITY DEFINER`, `SET search_path = public, pg_temp`, revocación de `PUBLIC`/`anon`, `assert_store_access`, permiso/rol específico, parámetros ignorados vs validados, códigos de error y SQLSTATEs, tablas tocadas/intactas, triggers y rollback atómico.
3. Crear clon `..\tienda-barrio-pro-fase2-<rpc>` en rama `feat/contract-<rpc>` desde `master`. Configurar `core.hooksPath`, autor git y `npm ci` en `frontend`.
4. Redactar `contracts/rpc/<rpc>.contract.json` cubriendo 100% de permisos, errores e invariantes.
5. Calcular SHA-256 y registrarlo en `contracts/approved-contracts.json`.
6. Crear **Commit 1**: `chore(contracts): aprobar contrato <rpc> [LOCKFILE-APPROVED]` pasando todos los hooks.

### Fase B — Contraste y Alineación Documental (PR de Docs)
1. Crear clon `..\tienda-barrio-pro-docs-<rpc>` en rama `docs/align-<rpc>` desde `master`. Configurar `core.hooksPath`, autor git y `npm ci` en `frontend`.
2. Contrastar **100% de las reglas** del contrato + migración vigente contra `documentation/01_requirements/` (FRD/SDD del módulo, `SDD_003_01`, `SDD_011`, `SDD_017`, `SDD_027_01`, `RVC_registro_vivo_contratos.md`).
3. Evaluar hallazgos:
   - Si solo hay deuda documental pura o desfaces donde el código vigente + contrato ya son fuente de verdad clara (firmas, `DEFAULT`s, payloads, revocación `anon` post-Pista B, códigos/SQLSTATEs en `SDD_011`, invariantes y rollback atómico): aplicar ajustes con `doc-aligner` (o edición directa en `documentation/`) dentro del clon de docs.
   - Si hay una contradicción de negocio genuina sin respaldo previo → **Hard Stop #1**.
4. Verificar en disco con `git status --short` (solo `documentation/`) y `git grep` (0 residuales de códigos viejos en el flujo del RPC). Si se modificó `RVC_registro_vivo_contratos.md`, correr `node scripts/scan-impact.mjs <entidad>`.
5. Crear commit `docs(<modulo>): alinear FRDs y SDDs con contrato <rpc> (<N>/<N> reglas)`, hacer `git push -u origin docs/align-<rpc>` y abrir PR hacia `master` con `gh pr create`.
6. Esperar checks (`gh pr checks <PR_DOCS> --watch`). Si todo pasa en verde:
   - Fusionar con `gh pr merge <PR_DOCS> --merge --delete-branch`.
   - Eliminar `..\tienda-barrio-pro-docs-<rpc>` (`Remove-Item -Recurse -Force`) y confirmar `Test-Path` = `False`.

### Fase C — Test SQL Caja Negra + PR de Código
1. Volver al clon `..\tienda-barrio-pro-fase2-<rpc>`. Si `master` avanzó (por el PR de docs), actualizar con `git fetch origin master; git merge origin/master` (**nunca rebase** sobre Commit 1).
2. Crear `supabase/tests/contracts/<rpc>.test.sql` cubriendo el 100% de las reglas del contrato dentro de `BEGIN; ... ROLLBACK;`:
   - Reutilizar `shared_test_tenants.sql` (`pg_temp.set_jwt_claims`, `pg_temp.assert_*`).
   - Preparar datos adicionales dentro del mismo `BEGIN ... ROLLBACK` usando `RESET ROLE` antes de insertar fixtures y restaurando `SET LOCAL ROLE authenticated` (o `anon`) antes de invocar el RPC.
   - Para consultar tablas protegidas por RLS (ej. `cash_sessions`) después de una llamada como empleado, cambiar los claims JWT a `owner_a` antes del `SELECT`.
3. Ejecutar las 4 validaciones contra `supabase_db_prueba`:
   - `node scripts/run-contract-sql-tests.mjs --docker-container supabase_db_prueba`
   - `node scripts/verify-contract-coverage.mjs --check-all`
   - `node scripts/verify-contract-governance.mjs --check-all`
   - `node scripts/verify-code-walls.mjs`
4. Si falla alguna regla por comportamiento real del RPC → **Hard Stop #2**.
5. Si las 4 validaciones pasan al 100% en verde:
   - Crear **Commit 2**: `test(contracts): agregar test caja negra <rpc>` pasando todos los hooks.
   - Hacer `git push -u origin feat/contract-<rpc>` y abrir PR hacia `master`.
   - Esperar checks (`gh pr checks <PR_CODE> --watch`).

### Fase D — Cierre Atómico Final
1. Con todos los checks en verde: ejecutar `gh pr merge <PR_CODE> --merge --delete-branch` (si requiere actualización por Branch Protection, correr `gh pr update-branch <PR_CODE>` y esperar checks nuevamente).
2. Eliminar `..\tienda-barrio-pro-fase2-<rpc>` y confirmar `Test-Path` = `False`.
3. Ejecutar `git worktree prune` y verificar `git worktree list` (únicamente `chore/pin-stitch-project` en su hash original).
4. Ejecutar `git fetch origin` y reportar al usuario:
   - Números de ambos PRs fusionados (Docs y Código) y checks en verde.
   - Conteo de reglas cubiertas (`N/N`), suite SQL (`K/K PASS`) y validadores en verde.
   - Hash final en `origin/master` y confirmación de que `chore/pin-stitch-project` y producción permanecen intactas.
