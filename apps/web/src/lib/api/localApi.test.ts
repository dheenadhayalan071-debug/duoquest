import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@duoquest/game-schema';
import { uuid } from '@/lib/utils';
import { LocalApi } from './localApi';

/**
 * Integration tests for the demo engine — it mirrors the Supabase RPC contract,
 * so these verify the same invariants: private answers, one accepted submission
 * per player/round, idempotent retries, atomic reveal, deterministic scoring,
 * capacity, membership and mystery redaction.
 */

const CHOICE_VERSION = 'system-choice_battle-v1';
const MYSTERY_VERSION = 'system-mystery_files-v1';
const UID_KEY = 'duoquest.demo.uid';

async function makeUser(): Promise<LocalApi> {
  sessionStorage.setItem(UID_KEY, uuid());
  const api = new LocalApi();
  await api.init();
  return api;
}

async function twoPlayerRoom(packVersionId = CHOICE_VERSION, settings = {}) {
  const host = await makeUser();
  const room = await host.createRoom({ nickname: 'Hosty', avatarKey: 'spark', packVersionId, settings });
  const guest = await makeUser();
  await guest.joinRoom(room.code, 'Guesty', 'wave');
  await host.setReady(room.roomId, true);
  await guest.setReady(room.roomId, true);
  return { host, guest, room };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('room lifecycle', () => {
  it('creates, joins by code and by invite link, and enforces capacity', async () => {
    const host = await makeUser();
    const room = await host.createRoom({ nickname: 'Hosty', avatarKey: 'spark', packVersionId: CHOICE_VERSION });
    expect(room.code).toHaveLength(6);

    const guest = await makeUser();
    const joined = await guest.joinRoom(room.inviteToken, 'Guesty', 'wave');
    expect(joined.roomId).toBe(room.roomId);

    const third = await makeUser();
    await expect(third.joinRoom(room.code, 'Third', 'gem')).rejects.toMatchObject({ code: 'ROOM_FULL' });

    const stranger = await makeUser();
    await expect(stranger.getRoomState(room.roomId)).rejects.toMatchObject({ code: 'NOT_ROOM_MEMBER' });
  });

  it('rejoining resumes the same seat (reconnect)', async () => {
    const { host, guest, room } = await twoPlayerRoom();
    const state1 = await guest.getRoomState(room.roomId);
    const again = await guest.joinRoom(room.code, 'Guesty', 'wave');
    expect(again.playerId).toBe(state1.you.playerId);
    expect(host).toBeDefined();
  });

  it('rejects unknown codes with a generic error', async () => {
    const user = await makeUser();
    await expect(user.joinRoom('ZZZZZZ', 'Nobody', 'moon')).rejects.toMatchObject({ code: 'ROOM_NOT_FOUND' });
  });
});

describe('choice battle engine', () => {
  it('keeps answers private until both submit, then reveals once with scores', async () => {
    const { host, guest, room } = await twoPlayerRoom();
    const { sessionId } = await host.startGame(room.roomId);
    const hostState = await host.getRoomState(room.roomId);
    const roundId = hostState.round!.id;

    await host.submitRound(roundId, { choiceId: 'a' }, uuid());

    // Guest must NOT see the host's payload before reveal.
    const guestView = await guest.getRoomState(room.roomId);
    expect(guestView.opponentSubmitted).toBe(true);
    expect(guestView.ownSubmission).toBeNull();
    expect(guestView.revealedSubmissions).toBeNull();
    expect(guestView.round!.status).toBe('active');

    const result = await guest.submitRound(roundId, { choiceId: 'a' }, uuid());
    expect(result.revealed).toBe(true);

    const revealed = await host.getRoomState(room.roomId);
    expect(revealed.round!.status).toBe('revealed');
    expect(revealed.revealedSubmissions).toHaveLength(2);
    expect(revealed.scores.find((s) => s.playerId === revealed.you.playerId)?.total).toBe(15);

    // Reveal is idempotent.
    await expect(host.revealRound(roundId)).resolves.toBeUndefined();
    expect(sessionId).toBeTruthy();
  });

  it('enforces one accepted submission per player and idempotent retries', async () => {
    const { host, room } = await twoPlayerRoom();
    await host.startGame(room.roomId);
    const state = await host.getRoomState(room.roomId);
    const roundId = state.round!.id;
    const key = uuid();

    await host.submitRound(roundId, { choiceId: 'a' }, key);
    const retry = await host.submitRound(roundId, { choiceId: 'a' }, key);
    expect(retry.submissionStatus).toBe('accepted');

    await expect(host.submitRound(roundId, { choiceId: 'b' }, uuid())).rejects.toMatchObject({ code: 'ALREADY_SUBMITTED' });

    const after = await host.getRoomState(room.roomId);
    expect(after.ownSubmission?.payload).toEqual({ choiceId: 'a' });
  });

  it('allows edits before lock only when enabled', async () => {
    const { host, room } = await twoPlayerRoom(CHOICE_VERSION, { allowEditBeforeLock: true });
    await host.startGame(room.roomId);
    const state = await host.getRoomState(room.roomId);
    const roundId = state.round!.id;
    await host.submitRound(roundId, { choiceId: 'a' }, uuid());
    await host.submitRound(roundId, { choiceId: 'b' }, uuid());
    const after = await host.getRoomState(room.roomId);
    expect(after.ownSubmission?.payload).toEqual({ choiceId: 'b' });
  });

  it('rejects invalid payloads and preserves the round', async () => {
    const { host, room } = await twoPlayerRoom();
    await host.startGame(room.roomId);
    const state = await host.getRoomState(room.roomId);
    await expect(host.submitRound(state.round!.id, { choiceId: 'ghost' }, uuid())).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
    const after = await host.getRoomState(room.roomId);
    expect(after.round!.status).toBe('active');
    expect(after.ownSubmission).toBeNull();
  });

  it('plays a full session to completion and produces a recap', async () => {
    const { host, guest, room } = await twoPlayerRoom();
    const { sessionId } = await host.startGame(room.roomId);

    for (let i = 0; i < 10; i++) {
      const hs = await host.getRoomState(room.roomId);
      const round = hs.round!;
      expect(round.roundIndex).toBe(i);
      const payload = round.payload.type === 'slider' ? { value: 42 }
        : round.payload.type === 'ranked_choice' ? { ranking: (round.payload.options ?? []).map((o) => o.id) }
        : { choiceId: (round.payload.options ?? [])[0]!.id };
      await host.submitRound(round.id, payload, uuid());
      await guest.submitRound(round.id, payload, uuid());
      const revealed = await host.getRoomState(room.roomId);
      expect(revealed.round!.status).toBe('revealed');
      await host.advanceRound(sessionId);
    }

    const finalState = await host.getRoomState(room.roomId);
    expect(finalState.session!.status).toBe('completed');
    expect(finalState.room.status).toBe('completed');

    const recap = await host.getRecap(sessionId);
    expect(recap.completedRounds).toBe(10);
    expect(recap.matchCount).toBe(10);
    expect(recap.rounds).toHaveLength(10);
    expect(recap.scores.every((s) => s.total === 150)).toBe(true);
  });

  it('reveals at the deadline even with one submission (timeout policy)', async () => {
    const { host, guest, room } = await twoPlayerRoom(CHOICE_VERSION, { roundTimerSeconds: 10 });
    await host.startGame(room.roomId);
    const state = await host.getRoomState(room.roomId);
    const roundId = state.round!.id;
    await host.submitRound(roundId, { choiceId: 'a' }, uuid());

    // Force the deadline into the past (server-time semantics).
    const db = JSON.parse(localStorage.getItem('duoquest.demo.db.v1')!);
    db.rounds[roundId].deadlineAt = new Date(Date.now() - 1000).toISOString();
    localStorage.setItem('duoquest.demo.db.v1', JSON.stringify(db));

    await guest.revealRound(roundId);
    const after = await host.getRoomState(room.roomId);
    expect(after.round!.status).toBe('revealed');
    expect(after.revealedSubmissions).toHaveLength(1);
    const guestView = await guest.getRoomState(room.roomId);
    const guestScore = after.scores.find((s) => s.playerId === guestView.you.playerId);
    expect(guestScore?.total ?? 0).toBe(0);
  });

  it('only the host can start and advance', async () => {
    const { host, guest, room } = await twoPlayerRoom();
    await expect(guest.startGame(room.roomId)).rejects.toMatchObject({ code: 'NOT_HOST' });
    await host.startGame(room.roomId);
    const state = await host.getRoomState(room.roomId);
    await host.submitRound(state.round!.id, { choiceId: 'a' }, uuid());
    await guest.submitRound(state.round!.id, { choiceId: 'b' }, uuid());
    await expect(guest.advanceRound(state.session!.id)).rejects.toMatchObject({ code: 'NOT_HOST' });
  });
});

describe('mystery files engine', () => {
  it('redacts the solution, unlocks clues from actions, and scores the theory', async () => {
    const { host, guest, room } = await twoPlayerRoom(MYSTERY_VERSION);
    const { sessionId } = await host.startGame(room.roomId);

    let state = await host.getRoomState(room.roomId);
    expect(state.caseBrief?.synopsis).toBeTruthy();
    // The correct option must never reach the client before reveal.
    expect(state.round!.payload.correctOptionId).toBeUndefined();
    expect(state.unlockedClues!.map((c) => c.id)).toEqual(['clue-case']);

    // Round 1: host inspects hall, guest requests keys → two clues unlock.
    await host.submitRound(state.round!.id, { choiceId: 'act-hall' }, uuid());
    await guest.submitRound(state.round!.id, { choiceId: 'act-keys' }, uuid());
    await host.advanceRound(sessionId);
    state = await host.getRoomState(room.roomId);
    const unlocked = state.unlockedClues!.map((c) => c.id);
    expect(unlocked).toContain('clue-glitter');
    expect(unlocked).toContain('clue-roster');

    // Round 2
    await host.submitRound(state.round!.id, { choiceId: 'act-workshop' }, uuid());
    await guest.submitRound(state.round!.id, { choiceId: 'act-silva' }, uuid());
    await host.advanceRound(sessionId);
    state = await host.getRoomState(room.roomId);

    // Round 3
    await host.submitRound(state.round!.id, { choiceId: 'act-note' }, uuid());
    await guest.submitRound(state.round!.id, { choiceId: 'act-storage' }, uuid());
    await host.advanceRound(sessionId);
    state = await host.getRoomState(room.roomId);

    // Theory round: still redacted.
    expect(state.round!.payload.type).toBe('theory');
    expect(state.round!.payload.correctOptionId).toBeUndefined();
    expect(state.theoryResult).toBeNull();

    await host.submitRound(state.round!.id, { choiceId: 't-frost' }, uuid());
    await guest.submitRound(state.round!.id, { choiceId: 't-frost' }, uuid());
    state = await host.getRoomState(room.roomId);
    expect(state.round!.status).toBe('revealed');
    expect(state.theoryResult?.correctOptionId).toBe('t-frost');
    expect(state.theoryResult?.solution).toContain('Dr. Frost');

    const recap = await host.getRecap(sessionId);
    expect(recap.theoryResult).toBeTruthy();
    // Both correct: 10 completion + 25 theory + evidence bonus each round.
    const totals = recap.scores.map((s) => s.total);
    expect(totals[0]).toBe(totals[1]);
    expect(totals[0]).toBeGreaterThan(35);
  });
});

describe('studio', () => {
  it('creates, validates, publishes and lists a custom pack', async () => {
    const user = await makeUser();
    const content = {
      schemaVersion: 1 as const, mode: 'choice_battle' as const, title: 'Test pack',
      settings: { revealPolicy: 'both_submitted' as const, allowEditBeforeLock: false, roundTimerSeconds: null, scoring: 'completion_plus_match' as const },
      rounds: [{ id: 'r1', type: 'binary_choice' as const, prompt: 'Pick one', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }],
    };
    const { packId } = await user.createPack(content);
    let mine = await user.listMyPacks();
    expect(mine.find((p) => p.id === packId)?.status).toBe('draft');

    await expect(user.publishPack(packId)).resolves.toMatchObject({ version: 1 });
    mine = await user.listMyPacks();
    expect(mine.find((p) => p.id === packId)?.status).toBe('published');

    const playable = await user.listPlayablePacks();
    expect(playable.some((p) => p.id === packId)).toBe(true);

    // A private pack is invisible to other users entirely.
    const other = await makeUser();
    await expect(other.getPack(packId)).rejects.toMatchObject({ code: 'PACK_NOT_FOUND' });

    // Unlisted sharing exposes metadata but never the raw content payload.
    await user.setPackVisibility(packId, 'unlisted');
    const detail = await other.getPack(packId);
    expect(detail.content).toBeNull();
    expect(detail.title).toBe('Test pack');
  });

  it('rejects invalid content at creation', async () => {
    const user = await makeUser();
    await expect(user.createPack({
      schemaVersion: 1, mode: 'choice_battle', title: 'Bad',
      settings: { revealPolicy: 'both_submitted', allowEditBeforeLock: false, roundTimerSeconds: null, scoring: 'completion' },
      rounds: [{ id: 'r1', type: 'theory', prompt: 'nope', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }],
    } as never)).rejects.toBeInstanceOf(ApiError);
  });
});
