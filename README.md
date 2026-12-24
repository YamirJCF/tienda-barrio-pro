# Tienda Barrio Pro

Sistema POS/digital ledger para tiendas de barrio colombianas. Monorepo: `frontend/` (app principal), `landing/` (landing page) y backend Supabase.

## Documentos clave

- [PRODUCT.md](PRODUCT.md) — Producto y contexto de usuario
- [DESIGN.md](DESIGN.md) — Design system
- [.agent/AGENTS.md](.agent/AGENTS.md) — Reglas específicas del proyecto
- [UX_ARQUITECTURA_SISTEMA.md](documentation/03_ui_ux_design/UX_ARQUITECTURA_SISTEMA.md) — Gobernanza UX

## Comandos básicos

- `cd frontend && npm run dev` — servidor de desarrollo
- `npm run test` — suites Vitest; `npm run scan-impact` — ecógrafo de impacto
- `cd frontend && npx playwright test` — E2E (requiere Supabase local)