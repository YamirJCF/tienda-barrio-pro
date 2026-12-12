# Diagramas de Arquitectura — Tienda Barrio Pro

> Generado: 2026-12-12 · Rama `architecture-map` · Base `ec2a781`
> Origen de los datos: `nodes.json` (306 nodos), `edges.json` (1311 aristas), `persistence-matrix.json`, `write-path-matrix.json`, `cycles-by-component.json`, `findings.md`.
> Los diagramas L2/L3 resumen flujos representativos; los 7 diagramas completos generados desde datos viven en `docs/architecture/diagrams/*.mmd` y `*.svg`.

---

## L0 — Contexto del sistema

Quiénes interactúan con el sistema y qué sistemas externos dependen de él.

```mermaid
flowchart LR
    subgraph Usuarios
        Owner["Dueño de tienda<br/>(rol owner)"]
        Employee["Empleado<br/>(rol employee, PIN)"]
    end

    SPA["Tienda Barrio Pro<br/>(SPA Android-first)"]

    subgraph Supabase["Supabase (ihtjocmhzuliwwvdzfnz)"]
        Auth["GoTrue Auth"]
        PG["PostgreSQL 17<br/>33 tablas aplicadas"]
        RPC["79 funciones RPC<br/>(72 con contrato)"]
        RT["Realtime"]
    end

    Owner --> SPA
    Employee --> SPA
    SPA -->|"sesión / PIN"| Auth
    SPA -->|"CRUD + RPC"| PG
    SPA -->|"lógica atómica"| RPC
    PG -.->|"triggers internos<br/>(consume_stock_fifo)"| PG
    SPA <-->|"suscripciones"| RT
```

Evidencia de conteos: `persistence-matrix.json` (`backend_inventory`).

---

## L1 — Contenedores

```mermaid
flowchart TB
    subgraph Repo["Monorepo (sin shared package)"]
        FE["frontend/<br/>Vue 3 + Vite + Pinia + Tailwind<br/>(tienda-de-barrio v1.9.0)"]
        Landing["landing/<br/>Vue 3 standalone"]
        Scripts["scripts/<br/>extract-*.mjs · verify-*.mjs"]
        Contracts["contracts/<br/>rpc/*.contract.json (72)<br/>baseline-walls.json"]
    end

    subgraph SB["Supabase"]
        DB[("PostgreSQL<br/>RLS + RPC")]
        GO["GoTrue"]
        REAL["Realtime"]
    end

    subgraph Cliente["Runtime del dispositivo"]
        IDB[("IndexedDB<br/>sync_queue · dead_letter_queue<br/>corrupted_items · caché productos")]
        LS[("localStorage<br/>fallback repositorios")]
        WK["Web Worker<br/>heartbeat.worker.ts"]
    end

    FE -->|"HTTPS (anon key)"| SB
    FE <--> IDB
    FE <--> LS
    FE --- WK
    Scripts -.->|"verificación"| Contracts
    Contracts -.->|"paridad de esquema"| DB
    Landing -.->|"independiente"| SB
```

Notas verificadas:
- `.env.local` es el archivo de entorno activo (commit intencional).
- El build de `landing/` ejecuta `vue-tsc` antes de `vite build`.
- `heartbeat.worker?worker` se importa en `composables/useHeartbeat.ts:4` (resolución con query string, ver F-014).

---

## L2 — Componentes del frontend (capas)

Flujo esperado de arriba hacia abajo. Las aristas marcadas son violaciones verificadas: rojo = F-003 (reverse), ámbar = F-004 (bypass stores), azul = F-005 (cliente Supabase directo o vía `lib/supabase`).

```mermaid
flowchart TB
    subgraph PRESENTACION["Presentación"]
        ROUTER["router/index.ts<br/>(1 nodo)"]
        VIEWS["views/ (25 totales · 24 en prod)<br/>POSView · LoginView · SystemAuditView [DEV] …"]
        COMPS["components/ (52)<br/>domain: 38 · shared: 14"]
    end

    subgraph LOGICA["Lógica de aplicación"]
        COMPOS["composables/ (18)<br/>usePOS · useSaleProcessor · useHistory …"]
        STORES["stores/ Pinia (17)<br/>auth · cart · sales · inventory<br/>cashRegister · clients …"]
        SERVICES["services/ (3)<br/>syncInterceptor · schemaValidator …"]
        UTILS["utils/ (10, transversal)"]
    end

    subgraph DATOS["Capa de datos"]
        REPOS["repositories/ (12)<br/>sale · product · cash · client<br/>auth · employee · expense · audit · legal …"]
        ADAPTER["supabaseAdapter.ts<br/>createSupabaseRepository()<br/>.from(tableName) ×5 sitios"]
        CLIENT["data/supabaseClient.ts<br/>singleton getSupabaseClient/requireSupabase"]
        PROXY["lib/supabase.ts<br/>Proxy lazy → requireSupabase()"]
        SYNC["data/syncQueue.ts<br/>MAX_QUEUE_SIZE=50 · backoff 2s/6s/15s"]
        SER["data/serializers/ (6)"]
    end

    subgraph BACKEND["Supabase (externo)"]
        RPCX["RPC functions"]
        TABLES[("tablas")]
    end

    ROUTER --> VIEWS
    VIEWS --> COMPS
    VIEWS --> COMPOS
    VIEWS --> STORES
    COMPS --> STORES
    STORES --> REPOS
    STORES --> ADAPTER
    REPOS --> ADAPTER
    REPOS --> CLIENT
    ADAPTER --> CLIENT
    REPOS --> RPCX
    ADAPTER --> TABLES
    CLIENT --> RPCX
    SYNC -->|"flush: rpc_procesar_venta_v3 (syncQueue.ts:621)"| RPCX

    %% Violaciones verificadas
    VIEWS -.->|"F-004: 12 vistas (static/type-only)"| REPOS
    COMPS -.->|"F-004: 9 componentes"| REPOS
    COMPOS -.->|"F-004: 4 aristas (2 composables)"| REPOS
    UTILS -.->|"F-004: 2 utilidades (no UI)"| REPOS
    REPOS -.->|"F-003: 5 aristas runtime (saleRepository ×3, syncQueue ×2)"| STORES
    REPOS -.->|"F-003: 2 aristas type-only (authRepository, productRepository)"| STORES
    STORES -->|"F-005: 9 stores directos"| CLIENT
    STORES -->|"F-005: 4 stores vía proxy"| PROXY
    VIEWS -->|"F-005: 3 vistas vía proxy"| PROXY
    ROUTER -->|"F-005: router vía proxy"| PROXY
    COMPS -->|"F-005: GlobalNetworkHandler"| CLIENT
    COMPOS -->|"F-005: 2 composables"| CLIENT
    UTILS -->|"F-005: 3 utilidades"| CLIENT
    PROXY -->|"F-005 puente"| CLIENT

    classDef violation stroke:#dc2626,stroke-width:2px
    class VIEWS,STORES,REPOS,SYNC violation
```

Conteos de nodos por capa: `layer-classification.json`. Tests (47) y migraciones (101) excluidos del diagrama por no participar en el flujo de runtime.

---

## L3 — Flujos de datos críticos

### L3.1 — Venta online (camino principal)

```mermaid
sequenceDiagram
    participant POS as POSView
    participant Cart as stores/cart
    participant SaleRepo as saleRepository
    participant SB as Supabase RPC

    POS->>Cart: agregar ítems (carrito local)
    POS->>SaleRepo: createSale(payload)
    SaleRepo->>SB: rpc_procesar_venta_v3 (saleRepository.ts:343)
    Note over SB: atómico: sales + sale_items<br/>+ trigger consume_stock_fifo<br/>(cuentas_por_pagar.sql:116,129)
    SB-->>SaleRepo: venta persistida / error estructurado
    SaleRepo-->>POS: resultado
```

Variante fuerza de venta: `rpc_force_sale` (`saleRepository.ts:513`). Anulación: `rpc_anular_venta` (`:545`).

### L3.2 — Venta offline (sync queue)

```mermaid
sequenceDiagram
    participant SaleRepo as saleRepository
    participant SQ as syncQueue (IndexedDB)
    participant SB as Supabase RPC
    participant DLQ as dead_letter_queue / corrupted_items

    SaleRepo->>SaleRepo: navigator.onLine == false
    SaleRepo->>SQ: addToSyncQueue('CREATE_SALE', payload) (saleRepository.ts:454)
    Note over SQ: persiste en IndexedDB<br/>límite 50 ítems (syncQueue.ts:29)
    Note over SQ: reconexión → flush
    SQ->>SB: rpc_procesar_venta_v3 (syncQueue.ts:621)
    alt éxito
        SB-->>SQ: OK → ítem eliminado de la cola
    else error recuperable
        SQ->>SQ: reintentos con backoff [2s, 6s, 15s] (syncQueue.ts:31)
    else error permanente / ítem corrupto
        SQ->>DLQ: cuarentena (syncQueue.ts:461)
    end
```

### L3.3 — Apertura/cierre de caja (dispatch dinámico)

```mermaid
sequenceDiagram
    participant Store as stores/cashRegister
    participant CashRepo as cashRepository
    participant SB as Supabase RPC
    participant Audit as auditRepository

    Store->>CashRepo: procesarEventoCaja(event)
    CashRepo->>CashRepo: guarda online (cashRepository.ts:340-346)
    CashRepo->>CashRepo: rpcName = 'abrir_caja' | 'cerrar_caja' (:364/:371)
    CashRepo->>SB: supabase.rpc(rpcName as any, rpcArgs) (:386)
    alt SHIFT_OWNERSHIP_VIOLATION
        CashRepo->>Audit: rpc_log_security_event UNAUTHORIZED_SHIFT_CLOSE (:395)
    end
    Note over Store: chequeo automático de turnos:<br/>rpc_check_and_force_close_shifts<br/>(cashRegister.ts:140)
```

### L3.4 — Mapa tabla ↔ repositorio (resumen)

Mapeos verificados en `persistence-matrix.json` (`by_module`):

```mermaid
flowchart LR
    subgraph Frontend
        saleR["saleRepository"]
        prodR["productRepository"]
        cashR["cashRepository"]
        clientR["clientRepository"]
        expenseR["expenseRepository"]
        empR["employeeRepository"]
        auditR["auditRepository"]
        legalR["legalRepository"]
        authR["authRepository"]
        storesDirect["stores con acceso directo<br/>(13, ver F-005)"]
    end

    subgraph Tablas["Tablas Supabase"]
        sales[("sales")]
        products[("products")]
        cashMov[("cash_movements")]
        cashSess[("cash_sessions")]
        clients[("clients")]
        employees[("employees")]
        auditSeg[("audit_seguridad<br/>audit_precios")]
        legalDoc[("legal_document_versions<br/>⚠ fuera de database.types.ts")]
        adminProf[("admin_profiles")]
        dailyPass[("daily_passes")]
        stores[("stores")]
        invBatches[("inventory_batches")]
        notif[("notifications")]
        suppliers[("suppliers")]
    end

    saleR --> sales
    prodR --> products
    prodR --> invBatches
    cashR --> cashMov
    cashR --> cashSess
    clientR --> clients
    clientR --> stores
    expenseR --> cashMov
    empR --> employees
    auditR --> auditSeg
    legalR --> legalDoc
    authR --> adminProf
    authR --> dailyPass
    authR --> cashSess
    storesDirect --> notif
    storesDirect --> suppliers
```

Advertencia: `legal_document_versions` no está en `database.types.ts` (F-006); el acceso se realiza sin tipado generado.

---

## Trazabilidad

| Diagrama | Fuente de datos verificada |
|---|---|
| L0 | `persistence-matrix.json` → `backend_inventory` |
| L1 | `nodes.json` (capas), lecturas de fuente citadas |
| L2 | `edges.json` (transiciones de capa), F-003/F-004/F-005 en `findings.md` |
| L3.1–L3.3 | aristas con evidencia `archivo:línea` en `edges.json` y lecturas directas |
| L3.4 | `persistence-matrix.json` → `by_module` |
| `diagrams/layers.{mmd,svg}` | `edges.json` + `nodes.json` (static vs type-only, F-003/F-004/F-005, leyenda interna) |
| `diagrams/violations.{mmd,svg}` | `edges.json` + `nodes.json` (F-003 rojo, F-004 ámbar, F-005 azul, type-only aparte) |
| `diagrams/view-reachability.{mmd,svg}` | `edges.json` (25 vistas totales, 24 de 25 en producción, un solo nodo `LoginView`) |
| `diagrams/persistence.{mmd,svg}` | `persistence-matrix.json` (tablas deduplicadas con conteo, F-006) |
| `diagrams/persistence-rpcs.{mmd,svg}` | `persistence-matrix.json` (RPCs deduplicadas con conteo, F-007/F-011) |
| `diagrams/write-paths.{mmd,svg}` | `write-path-matrix.json` (17 entidades × caminos de escritura + `CREATE_SALE` + solo-local `notifications`) |
| `diagrams/cycles.{mmd,svg}` | `cycles-by-component.json` (2 SCCs no triviales, 29 ciclos elementales, ablación `auth.ts` / F-003) |