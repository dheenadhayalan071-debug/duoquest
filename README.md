# DUOQUEST — Two minds. One game.

A private, two-player social gaming platform. Join by room code or invite link,
answer privately, reveal together. Three modes: **Choice Battle**, **Mystery
Files**, and **Future Simulator** — plus a creator studio for custom packs.

Built to the `DUOQUEST_Full_Product_Engineering_Specification.pdf` (v1.0), which
lives in [`docs/`](docs/) and is the single source of truth.

## Stack
- **Frontend:** React + TypeScript + Vite, React Router, TanStack Query,
  Tailwind (tokenized CSS variables), Zod schemas shared client/server.
- **Backend:** Supabase — Auth (anonymous guests), Postgres (RLS + `SECURITY
  DEFINER` RPCs), Realtime, Edge Functions.
- **Hosting:** Vercel. **Tests:** Vitest + RTL + Playwright + embedded-Postgres
  SQL harness. **CI:** lint / typecheck / test / build.

## Quick start
```bash
npm install
npm run dev          # http://localhost:5173
```
With no Supabase env configured the app runs a faithful **in-browser demo
engine** (same rules, redaction and scoring as production) with an optional
QuestBot practice partner. Force it with `?demo=1`.

To use a real backend, copy `apps/web/.env.example` → `apps/web/.env` and set
`VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`, then apply the migrations
(see [`docs/OPERATIONS.md`](docs/OPERATIONS.md)).

## Commands
| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server (0.0.0.0:5173) |
| `npm run build` | Production build → `apps/web/dist` |
| `npm run typecheck` | Strict TS across workspaces |
| `npm test` | Schema (29) + web integration/component (16) tests |
| `npm run test:sql` | 52 assertions on embedded Postgres (PGlite) |
| `npm run test:e2e` | Playwright two-device flows (needs browsers) |
| `npm run generate:seed` | Regenerate the built-in pack seed migration |
| `npm run lint` | ESLint |

## Layout
```
apps/web/            React app (routes, features, demo + Supabase API adapters)
packages/game-schema/ Shared Zod schemas, types, scoring, content validation
supabase/migrations/ 0001–0008: core, private helpers, RLS, RPCs, seed
supabase/functions/  Thin Deno Edge Functions over the same RPCs
scripts/             Seed generator + PGlite SQL test harness
e2e/                 Playwright acceptance flows
docs/                Spec + architecture decisions + operations + testing
```

## Security model (summary)
- Every exposed table is **default-deny** under RLS; all mutations go through
  `SECURITY DEFINER` RPCs with pinned `search_path`.
- Opponent answers, correct options and mystery solutions **never** reach the
  client before reveal — `get_room_state` returns redacted projections.
- Room codes and invite tokens are stored only as peppered SHA-256 hashes.
- One accepted submission per player/round; idempotency keys make retries safe;
  reveal is atomic (`SELECT … FOR UPDATE`) and scores are ledger-idempotent.
- The service-role key is server-only and never appears in client / `VITE_` vars.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full decision records.

## Status
Feature-complete and green: typecheck, 45 client tests, 52 SQL backend tests and
a production build all pass. Realtime, RLS isolation, answer privacy, all three
modes, the studio, reports/admin and safety/lifecycle edges are verified by the
SQL harness. Deployment requires a Supabase project (see OPERATIONS).
