# DUOQUEST — Testing

## Commands
```bash
npm test                 # schema (29) + web integration/component (16)
npm run test:sql         # 52 assertions on embedded Postgres (PGlite)
npm run typecheck        # strict TS across workspaces
npm run build            # production build
npm run test:e2e         # Playwright two-device flows (needs browsers)
```

## Layers
1. **Schema/unit** (`packages/game-schema/tests`): content validation limits,
   nickname Unicode + profanity filter, scoring parity, submission validation.
2. **Client integration** (`apps/web/src/lib/api/localApi.test.ts`): room
   lifecycle/capacity/reconnect, answer secrecy, idempotency, edit-before-lock,
   invalid payloads, full 10-round session, deadline reveal, host-only actions,
   mystery redaction + clue graph, studio publish/visibility.
3. **Component** (`apps/web/src/components/ui.test.tsx`): RTL a11y smoke.
4. **SQL backend** (`scripts/sql-test.mjs`): real migrations on PGlite with
   Supabase auth stubs; RLS role isolation, redaction, clue prerequisites,
   budget enforcement, studio, reports/admin, pause/close/delete.
5. **E2E** (`e2e/two-player.spec.ts`): two browser pages join by code, private
   answers, reveal, full session → recap; third-player rejection. Runs on
   desktop + mobile viewports.

## Acceptance mapping (spec §14)
| Criterion | Covered by |
|---|---|
| Two contexts join via code/link | e2e + SQL harness (invite rejoin) |
| Session survives refresh | demo localStorage + SQL `get_room_state` resume |
| Third user blocked | e2e + SQL `ROOM_FULL` |
| Answers secret pre-reveal | SQL harness + web integration |
| Concurrent submits → one accept + one reveal | unique constraints + `do_reveal` lock (SQL) |
| Reconnect without dupes | client seq-dedupe + idempotency keys |
| All 3 modes end-to-end | SQL harness (choice/mystery/future) |
| Custom pack create→preview→publish→play | studio tests + SQL harness |
| RLS isolation | SQL harness role switches |
| Report/leave/close/revoke | SQL harness + UI flows |
| Mobile + desktop | Playwright projects |
| A11y smoke | RTL + ≥44px targets + reduced motion |
