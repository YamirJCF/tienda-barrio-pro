# Índice de diagramas — Tienda Barrio Pro

> GENERADO por `docs/architecture/scripts/gen-diagrams.mjs` — no editar a mano.
> Generated: 2026-12-13T09:35:32-05:00 · Fuentes: `edges.json`, `nodes.json`, `backend-inventory.json`, `persistence-matrix.json`, `write-path-matrix.json`, `cycles-by-component.json`.
> Regeneración: `node docs/architecture/scripts/gen-diagrams.mjs` y luego `mmdc -i docs/architecture/diagrams/<nombre>.mmd -o docs/architecture/diagrams/<nombre>.svg -b transparent` por cada `.mmd`.

## Leyenda obligatoria (todos los diagramas)

- Sólido (`-->`) = import estático / escritura / interacción directa confirmada.
- Punteado (`-.->`) = llamada runtime / RPC / type-only / dynamic / suscripción (según la leyenda interna de cada diagrama).
- Rojo (`stroke:#dc2626`) = violación de capas (F-003 reverse / F-004 bypass / F-005 cliente Supabase).
- Etiquetas siempre entrecomilladas (Muro M8: los paréntesis sin comillas rompen `mmdc`).

## Transversales (7 pares .mmd/.svg)

| Diagrama | Fuente de datos | Contenido verificado |
|---|---|---|
| `diagrams/layers` | edges.json + nodes.json | 105 flechas agregadas por par de capas y tipo (static/type-only), F-003/F-004/F-005 marcadas |
| `diagrams/violations` | edges.json + nodes.json | 58 aristas de violación (F-003 rojo, F-004 ámbar, F-005 azul) |
| `diagrams/view-reachability` | edges.json | 25 vistas, 25 aristas entrantes desde no-tests (F-017) |
| `diagrams/persistence` | persistence-matrix.json | 15 tablas, 21 aristas deduplicadas con conteo (F-006) |
| `diagrams/persistence-rpcs` | persistence-matrix.json | 72 RPCs, 76 aristas deduplicadas (F-007/F-011) |
| `diagrams/write-paths` | write-path-matrix.json | 17 entidades × caminos de escritura + CREATE_SALE + solo-local |
| `diagrams/cycles` | cycles-by-component.json | 2 SCCs no triviales, 29 ciclos elementales |

## Niveles L0–L3 (generados en Fase 5)

### L0 — Contexto del sistema (`diagrams/L0-context.mmd`)

8 nodos (límite ≤ 8): Operador, PWA/SPA, Supabase Auth, Supabase Postgres, Supabase RPC, Supabase Realtime, IndexedDB, localStorage.
Conteos embebidos: 32 tablas (RLS ON 32/32), 101 funciones RPC (71 invocadas desde frontend), 358 aristas rpc-a-tabla, 125 aristas rpc-a-rpc (no representadas en L0 por legibilidad).

### L1 — Capas agregadas (`diagrams/L1-layers.mmd`)

7 grupos de capas (límite ≤ 15 nodos), 23 flechas agregadas — una por par de grupos con conteo exacto desde edges.json.
Invariantes: suma de conteos = 889 = `edges.summary.internal`; toda capa de nodes.json pertenece a exactamente un grupo (aserción del script).

### L2 — Dominios funcionales (12 diagramas)

| Dominio | Archivo | Archivos (nodos, ≤ 25) | Aristas intra-dominio |
|---|---|---|---|
| auth | `diagrams/L2-auth.mmd` | 22 | 35 |
| pos | `diagrams/L2-pos.mmd` | 15 | 18 |
| caja | `diagrams/L2-caja.mmd` | 7 | 9 |
| inventario | `diagrams/L2-inventario.mmd` | 15 | 26 |
| clientes | `diagrams/L2-clientes.mmd` | 6 | 9 |
| proveedores | `diagrams/L2-proveedores.mmd` | 6 | 8 |
| reportes | `diagrams/L2-reportes.mmd` | 13 | 15 |
| empleados | `diagrams/L2-empleados.mmd` | 4 | 4 |
| offline | `diagrams/L2-offline.mmd` | 9 | 3 |
| auditoria | `diagrams/L2-auditoria.mmd` | 4 | 1 |
| legal | `diagrams/L2-legal.mmd` | 4 | 3 |
| notificaciones | `diagrams/L2-notificaciones.mmd` | 5 | 4 |

Base de aristas L2: imports internos (static/type-only/dynamic) con ambos extremos dentro del dominio; tests excluidos (Muro M8); violaciones de capa pintadas en rojo.

Excluidos de L2 (documentado, no omisión):
- `infraestructura` (56 nodos): código compartido transversal (lib/, utils/, types/, cliente Supabase) — no es dominio funcional; su estructura se representa en L1 y `diagrams/layers`.
- `backend_migration` (101 nodos): migraciones SQL — no son código de runtime; su efecto se verifica vía `backend-inventory.json` y el bucket de huérfanos de `findings.json`.

### L3 — Flujos críticos (3 diagramas)

| Flujo | Entidades (write-path-matrix) | RPCs write | Archivos frontend | Tablas | Aristas FE→RPC | Aristas RPC→tabla |
|---|---|---|---|---|---|---|
| dinero | sales, cash_sessions, cash_movements | 9 | 5 | 14 | 11 | 51 |
| stock | products, inventory_batches, inventory_movements | 9 | 2 | 11 | 10 | 42 |
| permisos | employees, admin_profiles, daily_passes | 7 | 2 | 8 | 7 | 25 |

Selección determinista de RPCs: unión de `rpc_directa` (operación write, rpc no nulo) de las entidades del flujo. Aristas FE→RPC desde `edges.json` (`supabase-rpc`); RPC→tabla desde `backend-inventory.json` (`rpc_to_table`); estado RLS por tabla desde `backend-inventory.json` (`tables[].rls_enabled` / `policy_count`).

## Trazabilidad

Cada arista de estos diagramas es trazable contra las fuentes JSON citadas (chequeos automáticos en `verify-architecture-map.mjs`, sección de diagramas: existencia de cada arista individual y coincidencia de conteos agregados).
