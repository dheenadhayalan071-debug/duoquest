# DUOQUEST — Operations

## Environment variables
| Var | Where | Secret? |
|---|---|---|
| `VITE_SUPABASE_URL` | Vercel (build) + local `.env` | public |
| `VITE_SUPABASE_ANON_KEY` | Vercel (build) + local `.env` | public (RLS protects) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Edge Function secrets only | **server-only** |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Edge Function runtime | server |
| `SENTRY_DSN` | optional | server |

`ROOM_CODE_HMAC_SECRET` / `INVITE_TOKEN_PEPPER` are realized as the server-only
row in `app_private.join_secret()` (no client grants), generated at migration
time with `gen_random_bytes`. Rotate by updating that row; existing codes/tokens
invalidate (rooms can re-issue invites).

## Deploy checklist
1. Create Supabase project (Postgres 17, region closest to users).
2. Apply migrations in order: `supabase/migrations/0001…0008`.
3. Enable **Anonymous sign-ins** (Auth → Providers). The client falls back to
   email/password guests if anonymous auth is disabled.
4. Deploy Edge Functions: `supabase functions deploy create-room join-room submit-round reveal-round moderate-content`.
5. Set Edge secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, service key if used).
6. Vercel: import repo, framework Vite, build `npm run build`, output
   `apps/web/dist`; set the two `VITE_` vars; `vercel.json` handles SPA rewrites
   and security headers.
7. Smoke: create room → join from a second device → play one round → recap.

## Rollback
- Frontend: Vercel instant rollback to previous deployment.
- Database: migrations are additive; to roll back a release, redeploy the prior
  frontend. Destructive schema changes require a new forward migration.
- Kill switches (admin): `room_creation_disabled`, `pack_publish_disabled`,
  `maintenance_mode` — toggle from `/admin` without a deploy.

## Data lifecycle
- Rooms expire after `expires_at` (default 6h); expired rooms reject joins.
- `delete_my_data` (Settings) removes identity; shared history is archived, not
  erased, to preserve the partner's recap.
- Reports are reviewed in `/admin`; resolve actions: dismiss / warning /
  suspend (flag) / remove content.

## Monitoring
- `room_events` is the durable event log (also the Realtime source).
- `audit_logs` records admin actions.
- Client analytics (`track_event`) is a whitelist of ~24 event names; answer
  content is stripped server-side.
