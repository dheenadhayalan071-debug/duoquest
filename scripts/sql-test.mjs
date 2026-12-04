/**
 * SQL backend validation harness.
 * Runs every migration against an embedded Postgres (PGlite) with Supabase
 * auth/role stubs, then exercises the RPC contract end-to-end: room lifecycle,
 * private answers, atomic reveal, idempotency, scoring, RLS isolation, studio,
 * reports and admin. pgcrypto is shimmed (Supabase provides it natively).
 *
 * Run: npm run test:sql
 */
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS_DIR = new URL('../supabase/migrations/', import.meta.url);
let passed = 0;
let failed = 0;

function reportFatal(e) {
  console.error('\nHARNESS ERROR:', e?.message ?? e);
  if (e?.internalQuery) console.error('Query:', e.internalQuery);
  if (e?.where) console.error('Where:', e.where);
  process.exit(1);
}
process.on('unhandledRejection', reportFatal);
process.on('uncaughtException', reportFatal);

function ok(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name} ${extra}`); }
}

async function expectError(name, fn, substr) {
  try {
    await fn();
    ok(name, false, '(expected an error, got success)');
  } catch (e) {
    ok(name, String(e.message ?? e).includes(substr), `(got: ${String(e.message ?? e).slice(0, 120)})`);
  }
}

const db = new PGlite();

// ---- Supabase environment stubs (test only) ----
await db.exec(`
  create schema if not exists auth;
  create table auth.users (id uuid primary key, email text);
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  end $$;
  create publication supabase_realtime;
  grant usage on schema public to anon, authenticated;
  grant usage on schema auth to anon, authenticated;
  grant select on auth.users to authenticated;

  -- pgcrypto shims (test only; Supabase ships the real extension)
  create or replace function digest(data text, type text) returns bytea language sql immutable as
    $$ select decode(md5(data), 'hex') $$;
  create or replace function gen_random_bytes(n int) returns bytea language plpgsql volatile as $$
  declare result bytea := ''::bytea;
  begin
    while length(result) < n loop
      result := result || uuid_send(gen_random_uuid());
    end loop;
    return substring(result from 1 for n);
  end;
  $$;
`);

// ---- apply migrations in order ----
const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
for (const file of files) {
  let sql = readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8');
  sql = sql.replace(/create extension if not exists pgcrypto;/i, '-- pgcrypto shimmed in harness');
  try {
    await db.exec(sql);
    console.log(`migration ${file}: applied`);
  } catch (e) {
    console.error(`migration ${file} FAILED:`, e.message);
    process.exit(1);
  }
}

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
await db.query(`insert into auth.users(id, email) values ($1,'u1@t'),($2,'u2@t'),($3,'u3@t')`, [U1, U2, U3]);

async function asUser(uid, sql, params = []) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  const res = await db.query(sql, params);
  return res.rows;
}
async function rpc(uid, fn, params = []) {
  const rows = await asUser(uid, `select ${fn} as r`, params);
  return rows[0].r;
}

const CHOICE_V = '00000000-0000-4000-9000-000000000001';
const MYSTERY_V = '00000000-0000-4000-9000-000000000002';
const FUTURE_V = '00000000-0000-4000-9000-000000000003';

console.log('\n— Room lifecycle —');
const created = await rpc(U1, `public.create_room('Hosty','spark','SQL test room','{}'::jsonb,$1)`, [CHOICE_V]);
ok('create_room returns code + invite', /^[A-Z2-9]{6}$/.test(created.code) && created.inviteToken.length > 10);
const roomId = created.roomId;

const joined = await rpc(U2, `public.join_room($1,'Guesty','wave')`, [created.code]);
ok('join by code', joined.roomId === roomId);
const rejoin = await rpc(U2, `public.join_room($1,'Guesty','wave')`, [created.inviteToken]);
ok('rejoin by invite resumes seat', rejoin.playerId === joined.playerId);
await expectError('third player blocked', () => rpc(U3, `public.join_room($1,'Third','gem')`, [created.code]), 'full');
await expectError('stranger cannot read state', () => rpc(U3, `public.get_room_state($1)`, [roomId]), 'member');

await rpc(U1, `public.set_player_ready($1,true)`, [roomId]);
await rpc(U2, `public.set_player_ready($1,true)`, [roomId]);
await expectError('guest cannot start', () => rpc(U2, `public.start_game($1)`, [roomId]), 'host');
const started = await rpc(U1, `public.start_game($1)`, [roomId]);
ok('host starts game', !!started.sessionId);
const sessionId = started.sessionId;

console.log('\n— Private answers, reveal, scoring, idempotency —');
let state = await rpc(U1, `public.get_room_state($1)`, [roomId]);
const roundId = state.round.id;
const key1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
await rpc(U1, `public.submit_round($1,'{"choiceId":"a"}'::jsonb,$2)`, [roundId, key1]);

const retry = await rpc(U1, `public.submit_round($1,'{"choiceId":"a"}'::jsonb,$2)`, [roundId, key1]);
ok('idempotent retry accepted', retry.submissionStatus === 'accepted');
await expectError('duplicate with new key rejected', () => rpc(U1, `public.submit_round($1,'{"choiceId":"b"}'::jsonb,'cccccccc-cccc-4ccc-8ccc-cccccccccccc')`, [roundId]), 'Already submitted');
await expectError('invalid payload rejected', () => rpc(U2, `public.submit_round($1,'{"choiceId":"ghost"}'::jsonb,'dddddddd-dddd-4ddd-8ddd-dddddddddddd')`, [roundId]), 'options');

const guestView = await rpc(U2, `public.get_room_state($1)`, [roomId]);
ok('opponent submission hidden pre-reveal', guestView.ownSubmission === null && guestView.revealedSubmissions === null);
ok('opponent submitted flag visible', guestView.opponentSubmitted === true);

const key2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const sub2 = await rpc(U2, `public.submit_round($1,'{"choiceId":"a"}'::jsonb,$2)`, [roundId, key2]);
ok('second submission triggers reveal', sub2.revealed === true);

state = await rpc(U1, `public.get_room_state($1)`, [roomId]);
ok('round revealed with both payloads', state.round.status === 'revealed' && state.revealedSubmissions.length === 2);
ok('match scoring 15 each', state.scores.every((s) => s.total === 15));
const retryAfterReveal = await rpc(U1, `public.submit_round($1,'{"choiceId":"a"}'::jsonb,$2)`, [roundId, key1]);
ok('idempotent retry still safe after reveal', retryAfterReveal.submissionStatus === 'accepted');

console.log('\n— RLS isolation (authenticated role) —');
await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [U1]);
await db.exec('set role authenticated;');
await expectError('round_submissions not directly readable', () => db.query('select count(*) from public.round_submissions'), 'permission denied');
await expectError('game_rounds not directly readable (secrets)', () => db.query('select count(*) from public.game_rounds'), 'permission denied');
const roomsCount = await db.query('select count(*)::int as n from public.rooms');
ok('member can read own room metadata', roomsCount.rows[0].n === 1);
const eventsCount = await db.query('select count(*)::int as n from public.room_events');
ok('member can read room events (realtime source)', eventsCount.rows[0].n > 0);
const versionsCount = await db.query('select count(*)::int as n from public.game_pack_versions');
ok('system pack content not readable by non-owners', versionsCount.rows[0].n === 0);
await expectError('direct score write denied', () => db.query(`insert into public.score_ledger(session_id, player_id, event_type, points_delta, source_event_id) values ('${sessionId}','${created.playerId}','hack',999,gen_random_uuid())`), 'permission denied');
await expectError('direct room status write denied', () => db.query(`update public.rooms set status='closed' where id='${roomId}'`), 'permission denied');
await db.exec('reset role;');

console.log('\n— Full choice session + recap —');
for (let i = 1; i < 10; i++) {
  await rpc(U1, `public.advance_round($1)`, [sessionId]);
  const s = await rpc(U1, `public.get_room_state($1)`, [roomId]);
  const r = s.round;
  const payload = r.payload.type === 'slider' ? '{"value":42}'
    : r.payload.type === 'ranked_choice' ? JSON.stringify({ ranking: r.payload.options.map((o) => o.id) })
    : JSON.stringify({ choiceId: r.payload.options[0].id });
  await rpc(U1, `public.submit_round($1,$2::jsonb,$3)`, [r.id, payload, `eeeeeeee-eeee-4eee-8eee-${String(i).padStart(12, '0')}`]);
  await rpc(U2, `public.submit_round($1,$2::jsonb,$3)`, [r.id, payload, `ffffffff-ffff-4fff-8fff-${String(i).padStart(12, '0')}`]);
}
await rpc(U1, `public.advance_round($1)`, [sessionId]);
const finalState = await rpc(U1, `public.get_room_state($1)`, [roomId]);
ok('session completes', finalState.session.status === 'completed' && finalState.room.status === 'completed');
const recap = await rpc(U1, `public.get_session_recap($1)`, [sessionId]);
ok('recap has 10 revealed rounds', recap.completedRounds === 10 && recap.rounds.length === 10);
ok('recap scores 150 each', recap.scores.every((s) => s.total === 150));

console.log('\n— Mystery files: redaction + clue graph —');
const mRoom = await rpc(U1, `public.create_room('Detective','gem',null,'{}'::jsonb,$1)`, [MYSTERY_V]);
await rpc(U2, `public.join_room($1,'Watson','moon')`, [mRoom.code]);
await rpc(U1, `public.set_player_ready($1,true)`, [mRoom.roomId]);
await rpc(U2, `public.set_player_ready($1,true)`, [mRoom.roomId]);
const mSess = await rpc(U1, `public.start_game($1)`, [mRoom.roomId]);
let ms = await rpc(U1, `public.get_room_state($1)`, [mRoom.roomId]);
ok('case brief projected', !!ms.caseBrief?.synopsis);
ok('theory answer redacted early', ms.round.payload.correctOptionId === undefined);
ok('only starter clue unlocked', ms.unlockedClues.length === 1 && ms.unlockedClues[0].id === 'clue-case');
const mActions = [['act-hall', 'act-keys'], ['act-workshop', 'act-silva'], ['act-note', 'act-storage']];
for (let i = 0; i < 3; i++) {
  const s = await rpc(U1, `public.get_room_state($1)`, [mRoom.roomId]);
  await rpc(U1, `public.submit_round($1,$2::jsonb,$3)`, [s.round.id, JSON.stringify({ choiceId: mActions[i][0] }), `11111111-2222-4333-8444-${String(i).padStart(12, '0')}`]);
  await rpc(U2, `public.submit_round($1,$2::jsonb,$3)`, [s.round.id, JSON.stringify({ choiceId: mActions[i][1] }), `55555555-6666-4777-8888-${String(i).padStart(12, '0')}`]);
  await rpc(U1, `public.advance_round($1)`, [mSess.sessionId]);
}
ms = await rpc(U1, `public.get_room_state($1)`, [mRoom.roomId]);
ok('clues unlocked from both players actions', ms.unlockedClues.length === 7);
ok('theory round still redacted', ms.round.payload.type === 'theory' && ms.round.payload.correctOptionId === undefined && ms.theoryResult === null);
await rpc(U1, `public.submit_round($1,'{"choiceId":"t-frost"}'::jsonb,'99999999-9999-4999-8999-999999999999')`, [ms.round.id]);
await rpc(U2, `public.submit_round($1,'{"choiceId":"t-frost"}'::jsonb,'99999999-9999-4999-8999-999999999998')`, [ms.round.id]);
ms = await rpc(U1, `public.get_room_state($1)`, [mRoom.roomId]);
ok('theory reveal exposes solution', ms.theoryResult?.correctOptionId === 't-frost' && ms.theoryResult.solution.includes('Frost'));
const mRecap = await rpc(U1, `public.get_session_recap($1)`, [mSess.sessionId]);
ok('mystery scoring includes theory + evidence', mRecap.scores.every((s) => s.total > 35));

console.log('\n— Future simulator budget round —');
const fRoom = await rpc(U1, `public.create_room('Planner','rocket',null,'{}'::jsonb,$1)`, [FUTURE_V]);
await rpc(U2, `public.join_room($1,'Dreamer','leaf')`, [fRoom.code]);
await rpc(U1, `public.set_player_ready($1,true)`, [fRoom.roomId]);
await rpc(U2, `public.set_player_ready($1,true)`, [fRoom.roomId]);
const fSess = await rpc(U1, `public.start_game($1)`, [fRoom.roomId]);
for (let i = 0; i < 2; i++) {
  const s = await rpc(U1, `public.get_room_state($1)`, [fRoom.roomId]);
  const choice = JSON.stringify({ choiceId: s.round.payload.options[0].id });
  await rpc(U1, `public.submit_round($1,$2::jsonb,$3)`, [s.round.id, choice, `abcdabcd-abcd-4abc-8abc-${String(i).padStart(12, '0')}`]);
  await rpc(U2, `public.submit_round($1,$2::jsonb,$3)`, [s.round.id, choice, `dcbadcba-dcba-4dcb-8dcb-${String(i).padStart(12, '0')}`]);
  await rpc(U1, `public.advance_round($1)`, [fSess.sessionId]);
}
let fs = await rpc(U1, `public.get_room_state($1)`, [fRoom.roomId]);
ok('budget round reached', fs.round.payload.type === 'budget_allocation');
await expectError('over-budget allocation rejected', () => rpc(U1, `public.submit_round($1,'{"allocations":{"food":11}}'::jsonb,'eeeeeeee-1111-4111-8111-111111111111')`, [fs.round.id]), 'budget');
await rpc(U1, `public.submit_round($1,'{"allocations":{"food":4,"sights":3,"comfort":3}}'::jsonb,'eeeeeeee-1111-4111-8111-111111111112')`, [fs.round.id]);
await rpc(U2, `public.submit_round($1,'{"allocations":{"food":5,"souvenirs":5}}'::jsonb,'eeeeeeee-1111-4111-8111-111111111113')`, [fs.round.id]);
fs = await rpc(U1, `public.get_room_state($1)`, [fRoom.roomId]);
ok('budget round reveals', fs.round.status === 'revealed');

console.log('\n— Studio, reports, admin —');
const packContent = JSON.stringify({
  schemaVersion: 1, mode: 'choice_battle', title: 'SQL custom pack',
  settings: { revealPolicy: 'both_submitted', allowEditBeforeLock: false, roundTimerSeconds: null, scoring: 'completion_plus_match' },
  rounds: [{ id: 'r1', type: 'binary_choice', prompt: 'Pick', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }],
});
const pack = await rpc(U1, `public.create_pack($1::jsonb)`, [packContent]);
ok('create_pack', !!pack.packId);
await expectError('invalid content rejected', () => rpc(U1, `public.create_pack('{"schemaVersion":1,"mode":"choice_battle","title":"x","rounds":[]}'::jsonb)`), 'Title');
const pub = await rpc(U1, `public.publish_pack($1)`, [pack.packId]);
ok('publish_pack v1', pub.version === 1);
const playable = await rpc(U2, `public.list_playable_packs()`);
ok('private pack not listed to others', !playable.some((p) => p.id === pack.packId));
await rpc(U1, `public.set_pack_visibility($1,'unlisted')`, [pack.packId]);
const otherView = await rpc(U2, `public.get_pack($1)`, [pack.packId]);
ok('unlisted pack readable without content', otherView.title === 'SQL custom pack' && otherView.content === null);

const report = await rpc(U2, `public.report_target('player',$1,'harassment','test detail')`, [created.playerId]);
ok('report created', !!report.reportId);
await expectError('non-admin blocked', () => rpc(U2, `public.admin_list_reports('open')`), 'Admin');
await db.query(`insert into app_private.admin_users(user_id) values ($1)`, [U1]);
const reports = await rpc(U1, `public.admin_list_reports('open')`);
ok('admin sees report', reports.length >= 1);
await rpc(U1, `public.admin_resolve_report($1,'resolved','handled')`, [report.reportId]);
const stats = await rpc(U1, `public.admin_stats()`);
ok('admin stats', stats.rooms >= 3 && stats.flags.room_creation === true);
await rpc(U1, `public.admin_set_flag('room_creation', false)`);
await expectError('kill switch blocks room creation', () => rpc(U1, `public.create_room('Blocked','spark',null,'{}'::jsonb,$1)`, [CHOICE_V]), 'disabled');
await rpc(U1, `public.admin_set_flag('room_creation', true)`);

console.log('\n— Safety & lifecycle edges —');
await expectError('bad nickname rejected', () => rpc(U3, `public.create_room('<b>','spark',null,'{}'::jsonb,null)`), 'Nickname');
const paused = await rpc(U1, `public.pause_game($1)`, [fSess.sessionId]);
ok('pause works', paused.paused === true);
await expectError('submission blocked while paused', () => rpc(U1, `public.submit_round($1,'{"choiceId":"photo"}'::jsonb,'0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a')`, [fs.round.id]), 'not active');
await rpc(U1, `public.resume_game($1)`, [fSess.sessionId]);
const closed = await rpc(U1, `public.close_room($1)`, [fRoom.roomId]);
ok('host closes room', closed.closed === true);
const del = await rpc(U3, `public.delete_my_data()`);
ok('data deletion', del.deleted === true);
const u3gone = await db.query(`select count(*)::int as n from auth.users where id=$1`, [U3]);
ok('auth identity removed', u3gone.rows[0].n === 0);

await db.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
