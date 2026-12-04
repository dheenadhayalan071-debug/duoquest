/**
 * DUOQUEST demo engine — an in-browser implementation of the same API contract
 * as the Supabase backend, used when no Supabase project is configured (or when
 * the player opts into demo mode). It mirrors the SQL state machine, validation,
 * scoring, idempotency and redaction rules so the product is fully playable in
 * the live preview. Two browser tabs act as two devices; an optional practice
 * bot fills the second seat. NOT a security boundary — production uses Supabase.
 */
import {
  ApiError, AVATAR_KEYS, BUILTIN_PACKS, LIMITS, computeUnlockedClues, filterNickname,
  getChoiceId, payloadsMatch, redactRound, scoreRound, validatePack, validateSubmission,
  type MysteryClue, type PackContent, type PackDetail, type PackSettings, type PackSummary,
  type RoomEvent, type RoomState, type RoundSpec, type SessionRecap, type SubmissionPayload,
} from '@duoquest/game-schema';
import { uuid } from '../utils';
import type { AdminReport, AdminStats, DuoQuestApi, SubmitResult } from './types';

const DB_KEY = 'duoquest.demo.db.v1';
const UID_KEY = 'duoquest.demo.uid';
const CHANNEL = 'duoquest.demo.events';

type Presence = 'online' | 'away' | 'disconnected' | 'left';

interface PlayerRow {
  id: string; roomId: string; userId: string; seat: 1 | 2; nickname: string; avatarKey: string;
  presence: Presence; ready: boolean; joinedAt: string; lastSeenAt: string; leftAt: string | null;
  isBot?: boolean;
}
interface RoomRow {
  id: string; code: string; inviteToken: string; hostPlayerId: string | null; title: string | null;
  status: RoomState['room']['status']; settings: Partial<PackSettings>; selectedPackVersionId: string | null;
  eventSeq: number; expiresAt: string; createdAt: string;
}
interface PackRow {
  id: string; ownerUserId: string | null; title: string; description: string | null;
  mode: PackContent['mode']; visibility: 'private' | 'unlisted' | 'public';
  status: 'draft' | 'published' | 'archived'; roundCount: number; currentVersionId: string | null;
  createdAt: string; updatedAt: string;
}
interface VersionRow {
  id: string; packId: string; version: number; content: PackContent;
  checksum: string; publishedAt: string | null; createdAt: string;
}
interface SessionRow {
  id: string; roomId: string; packVersionId: string; status: 'active' | 'paused' | 'completed' | 'abandoned';
  currentRoundIndex: number; startedAt: string; pausedAt: string | null; completedAt: string | null;
}
interface RoundRow {
  id: string; sessionId: string; roundIndex: number; status: 'active' | 'revealed' | 'skipped' | 'expired';
  payloadSnapshot: RoundSpec; deadlineAt: string | null; revealedAt: string | null;
}
interface SubRow {
  id: string; roundId: string; playerId: string; payload: SubmissionPayload;
  idempotencyKey: string; submittedAt: string; acceptedAt: string;
}
interface LedgerRow {
  id: string; sessionId: string; playerId: string; eventType: string; pointsDelta: number;
  sourceEventId: string; createdAt: string;
}
interface Db {
  profiles: Record<string, { nickname: string; avatarKey: string }>;
  rooms: Record<string, RoomRow>;
  players: Record<string, PlayerRow>;
  packs: Record<string, PackRow>;
  versions: Record<string, VersionRow>;
  sessions: Record<string, SessionRow>;
  rounds: Record<string, RoundRow>;
  submissions: Record<string, SubRow>;
  ledger: LedgerRow[];
  events: RoomEvent[];
  reports: AdminReport[];
  flags: Record<string, boolean>;
  analytics: { name: string; props: Record<string, unknown>; at: string }[];
  rateLimits: Record<string, { start: number; count: number }>;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const listeners = new Map<string, Set<(ev: RoomEvent) => void>>();
let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (msg) => {
      const { roomId, event } = msg.data as { roomId: string; event: RoomEvent };
      listeners.get(roomId)?.forEach((cb) => cb(event));
    };
  }
  return channel;
}

function now(): string { return new Date().toISOString(); }

function emptyDb(): Db {
  const db: Db = {
    profiles: {}, rooms: {}, players: {}, packs: {}, versions: {}, sessions: {}, rounds: {},
    submissions: {}, ledger: [], events: [], reports: [], analytics: [], rateLimits: {},
    flags: {
      room_creation: true, content_publishing: true,
      mode_choice_battle: true, mode_mystery_files: true, mode_future_simulator: true,
    },
  };
  BUILTIN_PACKS.forEach((content, i) => {
    const packId = `system-${content.mode}`;
    const versionId = `${packId}-v1`;
    db.packs[packId] = {
      id: packId, ownerUserId: null, title: content.title, description: content.description ?? null,
      mode: content.mode, visibility: 'public', status: 'published', roundCount: content.rounds.length,
      currentVersionId: versionId, createdAt: now(), updatedAt: now(),
    };
    db.versions[versionId] = {
      id: versionId, packId, version: 1, content, checksum: `builtin-${i}`, publishedAt: now(), createdAt: now(),
    };
  });
  return db;
}

function readDb(): Db {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) return JSON.parse(raw) as Db;
  } catch { /* corrupted — reseed */ }
  const db = emptyDb();
  localStorage.setItem(DB_KEY, JSON.stringify(db));
  return db;
}

function writeDb(db: Db): void {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

async function withLock<T>(fn: () => T): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('duoquest-demo-db', fn) as Promise<T>;
  }
  return fn();
}

function genCode(db: Db): string {
  for (;;) {
    let code = '';
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    for (const b of bytes) code += CODE_ALPHABET[b % 32];
    if (!Object.values(db.rooms).some((r) => r.code === code)) return code;
  }
}

function emit(db: Db, roomId: string, actorId: string | null, type: string, payload: Record<string, unknown> = {}): RoomEvent {
  const room = db.rooms[roomId];
  if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
  room.eventSeq += 1;
  const ev: RoomEvent = {
    event_id: uuid(), room_id: roomId, sequence: room.eventSeq, type,
    actor_player_id: (payload.player_id as string) ?? null, occurred_at: now(), payload,
  };
  db.events.push(ev);
  if (db.events.length > 2000) db.events.splice(0, db.events.length - 2000);
  return ev;
}

function notify(roomId: string, ev: RoomEvent): void {
  listeners.get(roomId)?.forEach((cb) => cb(ev));
  getChannel()?.postMessage({ roomId, event: ev });
}

function checkNick(nickname: string): string {
  const nick = nickname.trim();
  if (nick.length < LIMITS.nicknameMin || nick.length > LIMITS.nicknameMax) {
    throw new ApiError('INVALID_PAYLOAD', `Nickname must be ${LIMITS.nicknameMin}-${LIMITS.nicknameMax} characters`);
  }
  const f = filterNickname(nick);
  if (!f.ok) throw new ApiError('INVALID_PAYLOAD', f.reason ?? 'Nickname not allowed');
  return nick;
}

function rateLimit(db: Db, userId: string, action: string, max: number, windowMs: number): void {
  const key = `${userId}:${action}`;
  const rec = db.rateLimits[key];
  const t = Date.now();
  if (!rec || t - rec.start > windowMs) {
    db.rateLimits[key] = { start: t, count: 1 };
    return;
  }
  if (rec.count >= max) throw new ApiError('RATE_LIMITED', 'Too many attempts. Try again later.');
  rec.count += 1;
}

function activePlayers(db: Db, roomId: string): PlayerRow[] {
  return Object.values(db.players).filter((p) => p.roomId === roomId && !p.leftAt);
}

function mergedSettings(pack: PackContent, room: RoomRow): PackSettings {
  return { ...pack.settings, ...room.settings };
}

function doReveal(db: Db, roundId: string): boolean {
  const round = db.rounds[roundId];
  if (!round || round.status !== 'active') return false;
  const session = db.sessions[round.sessionId];
  const version = db.versions[session.packVersionId];
  const content = version.content;
  const settings = mergedSettings(content, db.rooms[session.roomId]);
  const subs = Object.values(db.submissions).filter((s) => s.roundId === roundId);
  const deadlinePassed = round.deadlineAt !== null && Date.now() >= new Date(round.deadlineAt).getTime();

  if (settings.revealPolicy === 'deadline') {
    if (!deadlinePassed) return false;
  } else if (subs.length < 2 && !deadlinePassed) {
    return false;
  }

  round.status = 'revealed';
  round.revealedAt = now();

  const unlocked = content.mode === 'mystery_files'
    ? computeUnlockedClues(content.clues ?? [], Object.values(db.submissions).filter((s) => {
        const r = db.rounds[s.roundId];
        return r?.sessionId === session.id;
      }))
    : undefined;

  const events = scoreRound({
    mode: content.mode, settings, round: round.payloadSnapshot, roundId,
    submissions: subs.map((s) => ({ playerId: s.playerId, payload: s.payload })),
    unlockedClues: unlocked,
  });
  for (const e of events) {
    const exists = db.ledger.some((l) => l.sourceEventId === e.sourceRoundId && l.playerId === e.playerId && l.eventType === e.eventType);
    if (!exists) {
      db.ledger.push({
        id: uuid(), sessionId: session.id, playerId: e.playerId, eventType: e.eventType,
        pointsDelta: e.pointsDelta, sourceEventId: e.sourceRoundId, createdAt: now(),
      });
    }
  }
  emit(db, session.roomId, null, 'round.revealed', { round_id: roundId, round_index: round.roundIndex });
  return true;
}

function projectRoom(db: Db, roomId: string, userId: string): RoomState {
  const room = db.rooms[roomId];
  if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
  const me = Object.values(db.players).find((p) => p.roomId === roomId && p.userId === userId && !p.leftAt);
  if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');

  if (new Date(room.expiresAt).getTime() < Date.now() &&
      ['waiting', 'ready_check', 'in_game', 'paused'].includes(room.status)) {
    room.status = 'expired';
    emit(db, roomId, null, 'room.expired');
  }

  const players = Object.values(db.players)
    .filter((p) => p.roomId === roomId)
    .sort((a, b) => a.seat - b.seat)
    .map((p) => ({
      id: p.id, seat: p.seat, nickname: p.nickname, avatarKey: p.avatarKey, presence: p.presence,
      ready: p.ready, isHost: p.id === room.hostPlayerId, isYou: p.userId === userId, lastSeenAt: p.lastSeenAt,
      leftAt: p.leftAt,
    }));

  const session = Object.values(db.sessions)
    .filter((s) => s.roomId === roomId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;

  let sessionView: RoomState['session'] = null;
  let roundView: RoomState['round'] = null;
  let ownSubmission: RoomState['ownSubmission'] = null;
  let opponentSubmitted = false;
  let revealedSubmissions: RoomState['revealedSubmissions'] = null;
  let unlockedClues: MysteryClue[] | null = null;
  let caseBrief: RoomState['caseBrief'] = null;
  let theoryResult: RoomState['theoryResult'] = null;
  let scores: RoomState['scores'] = [];

  if (session) {
    const version = db.versions[session.packVersionId];
    const content = version.content;
    const pack = db.packs[version.packId];
    const total = content.rounds.length;
    sessionView = {
      id: session.id, status: session.status, currentRoundIndex: session.currentRoundIndex,
      packTitle: pack.title, mode: pack.mode, totalRounds: total, startedAt: session.startedAt,
    };
    const round = Object.values(db.rounds).find(
      (r) => r.sessionId === session.id && r.roundIndex === session.currentRoundIndex,
    );
    if (round) {
      roundView = {
        id: round.id, roundIndex: round.roundIndex, totalRounds: total, status: round.status,
        deadlineAt: round.deadlineAt, payload: redactRound(round.payloadSnapshot),
      };
      const mine = Object.values(db.submissions).find((s) => s.roundId === round.id && s.playerId === me.id);
      if (mine) ownSubmission = { payload: mine.payload, acceptedAt: mine.acceptedAt };
      opponentSubmitted = Object.values(db.submissions).some((s) => s.roundId === round.id && s.playerId !== me.id);
      if (round.status === 'revealed') {
        revealedSubmissions = Object.values(db.submissions)
          .filter((s) => s.roundId === round.id)
          .map((s) => ({ playerId: s.playerId, payload: s.payload }));
        if (round.payloadSnapshot.type === 'theory') {
          theoryResult = {
            correctOptionId: round.payloadSnapshot.correctOptionId ?? '',
            solution: content.solution ?? '',
          };
        }
      }
    }
    if (content.mode === 'mystery_files') {
      const sessionSubs = Object.values(db.submissions).filter((s) => db.rounds[s.roundId]?.sessionId === session.id);
      unlockedClues = computeUnlockedClues(content.clues ?? [], sessionSubs);
      caseBrief = content.case ?? null;
    }
    const totals = new Map<string, number>();
    for (const l of db.ledger.filter((l) => l.sessionId === session.id)) {
      totals.set(l.playerId, (totals.get(l.playerId) ?? 0) + l.pointsDelta);
    }
    scores = [...totals.entries()].map(([playerId, total]) => ({ playerId, total }));
  }

  return {
    room: {
      id: room.id, code: room.code, title: room.title, status: room.status,
      settings: {
        revealPolicy: 'both_submitted', allowEditBeforeLock: false, roundTimerSeconds: null,
        scoring: 'completion_plus_match', ...room.settings,
      },
      expiresAt: room.expiresAt, hostPlayerId: room.hostPlayerId,
      selectedPack: (() => {
        if (!room.selectedPackVersionId) return null;
        const v = db.versions[room.selectedPackVersionId];
        if (!v) return null;
        const p = db.packs[v.packId];
        return { versionId: v.id, title: p.title, mode: p.mode, roundCount: p.roundCount };
      })(),
    },
    players,
    you: { playerId: me.id, userId, seat: me.seat },
    session: sessionView,
    round: roundView,
    ownSubmission,
    opponentSubmitted,
    revealedSubmissions,
    unlockedClues,
    caseBrief,
    theoryResult,
    scores,
    sequence: room.eventSeq,
    serverTime: now(),
  };
}

function packSummary(db: Db, p: PackRow, userId: string | null): PackSummary {
  const v = p.currentVersionId ? db.versions[p.currentVersionId] : null;
  return {
    id: p.id, title: p.title, description: p.description, mode: p.mode, visibility: p.visibility,
    status: p.status, roundCount: p.roundCount, currentVersionId: p.currentVersionId,
    currentVersion: v?.version ?? null, isSystem: p.ownerUserId === null,
    isOwner: p.ownerUserId === userId, updatedAt: p.updatedAt,
  };
}

function botPayload(round: RoundSpec): SubmissionPayload {
  const opts = round.options ?? [];
  const pick = () => opts[Math.floor(Math.random() * opts.length)]?.id ?? 'a';
  switch (round.type) {
    case 'ranked_choice': {
      const ids = opts.map((o) => o.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j]!, ids[i]!];
      }
      return { ranking: ids };
    }
    case 'slider': {
      const min = round.sliderMin ?? 0;
      const max = round.sliderMax ?? 100;
      return { value: Math.round(min + Math.random() * (max - min)) };
    }
    case 'short_text':
      return { text: 'My pick feels right today!' };
    case 'budget_allocation': {
      const budget = round.budget ?? 10;
      const allocations: Record<string, number> = {};
      let left = budget;
      opts.forEach((o, i) => {
        const amount = i === opts.length - 1 ? left : Math.floor(Math.random() * (left + 1));
        allocations[o.id] = amount;
        left -= amount;
      });
      if (Object.values(allocations).every((v) => v === 0)) allocations[opts[0]!.id] = budget;
      return { allocations };
    }
    default:
      return { choiceId: pick() };
  }
}

export class LocalApi implements DuoQuestApi {
  readonly mode = 'demo' as const;
  private userId: string | null = null;
  private botTimers = new Map<string, ReturnType<typeof setInterval>>();
  private botDelayUntil = new Map<string, number>();

  async init(): Promise<void> {
    let uid = sessionStorage.getItem(UID_KEY);
    if (!uid) {
      uid = uuid();
      sessionStorage.setItem(UID_KEY, uid);
    }
    this.userId = uid;
    readDb();
    getChannel();
  }

  getUserId(): string | null { return this.userId; }

  private uid(): string {
    if (!this.userId) throw new ApiError('NOT_AUTHENTICATED', 'No guest session');
    return this.userId;
  }

  private async mutate<T>(fn: (db: Db) => { result: T; events: { roomId: string; ev: RoomEvent }[] }): Promise<T> {
    return withLock(() => {
      const db = readDb();
      const { result, events } = fn(db);
      writeDb(db);
      for (const { roomId, ev } of events) notify(roomId, ev);
      return result;
    });
  }

  async ensureProfile(nickname: string, avatarKey: string) {
    const uid = this.uid();
    const nick = checkNick(nickname);
    return this.mutate((db) => {
      db.profiles[uid] = { nickname: nick, avatarKey };
      return { result: { userId: uid, nickname: nick, avatarKey }, events: [] };
    });
  }

  async createRoom(input: {
    nickname: string; avatarKey: string; title?: string;
    settings?: Partial<PackSettings>; packVersionId?: string; withBot?: boolean;
  }) {
    const uid = this.uid();
    const nick = checkNick(input.nickname);
    const avatar = AVATAR_KEYS.includes(input.avatarKey as never) ? input.avatarKey : 'spark';
    const result = await this.mutate((db) => {
      rateLimit(db, uid, 'create_room', 30, 3_600_000);
      if (!db.flags.room_creation) throw new ApiError('FORBIDDEN', 'Room creation is disabled');
      const roomId = uuid();
      const playerId = uuid();
      const code = genCode(db);
      const inviteToken = uuid().replace(/-/g, '');
      db.profiles[uid] = { nickname: nick, avatarKey: avatar };
      db.rooms[roomId] = {
        id: roomId, code, inviteToken, hostPlayerId: playerId, title: input.title?.trim() || null,
        status: 'waiting', settings: input.settings ?? {}, selectedPackVersionId: input.packVersionId ?? null,
        eventSeq: 0, expiresAt: new Date(Date.now() + LIMITS.roomIdleHours * 3_600_000).toISOString(), createdAt: now(),
      };
      db.players[playerId] = {
        id: playerId, roomId, userId: uid, seat: 1, nickname: nick, avatarKey: avatar,
        presence: 'online', ready: false, joinedAt: now(), lastSeenAt: now(), leftAt: null,
      };
      const ev = emit(db, roomId, uid, 'room.created', { player_id: playerId });

      if (input.withBot) {
        const botUserId = `bot-${uuid()}`;
        const botPlayerId = uuid();
        db.profiles[botUserId] = { nickname: 'QuestBot', avatarKey: 'rocket' };
        db.players[botPlayerId] = {
          id: botPlayerId, roomId, userId: botUserId, seat: 2, nickname: 'QuestBot', avatarKey: 'rocket',
          presence: 'online', ready: true, joinedAt: now(), lastSeenAt: now(), leftAt: null, isBot: true,
        };
        db.rooms[roomId].status = 'ready_check';
        const ev2 = emit(db, roomId, botUserId, 'room.player_joined', { player_id: botPlayerId, seat: 2, nickname: 'QuestBot' });
        const ev3 = emit(db, roomId, botUserId, 'room.player_ready', { player_id: botPlayerId, ready: true });
        this.startBot(roomId, botPlayerId);
        return {
          result: { roomId, playerId, code, inviteToken },
          events: [{ roomId, ev }, { roomId, ev: ev2 }, { roomId, ev: ev3 }],
        };
      }
      return { result: { roomId, playerId, code, inviteToken }, events: [{ roomId, ev }] };
    });
    return result;
  }

  async joinRoom(codeOrToken: string, nickname: string, avatarKey: string) {
    const uid = this.uid();
    const nick = checkNick(nickname);
    const avatar = AVATAR_KEYS.includes(avatarKey as never) ? avatarKey : 'spark';
    const input = codeOrToken.trim();
    return this.mutate((db) => {
      rateLimit(db, uid, 'join_room', 60, 3_600_000);
      const room = Object.values(db.rooms).find(
        (r) => r.code === input.toUpperCase() || r.inviteToken === input,
      );
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const existing = Object.values(db.players).find((p) => p.roomId === room.id && p.userId === uid);
      if (existing && !existing.leftAt) {
        existing.lastSeenAt = now();
        existing.presence = 'online';
        return { result: { roomId: room.id, playerId: existing.id }, events: [] };
      }
      if (['closed', 'expired', 'completed'].includes(room.status)) {
        throw new ApiError('ROOM_CLOSED', 'This room is no longer active');
      }
      if (new Date(room.expiresAt).getTime() < Date.now()) {
        room.status = 'expired';
        throw new ApiError('ROOM_EXPIRED', 'This room has expired');
      }
      const active = activePlayers(db, room.id);
      if (active.length >= 2) throw new ApiError('ROOM_FULL', 'This room is full');
      db.profiles[uid] = { nickname: nick, avatarKey: avatar };
      let player: PlayerRow;
      if (existing?.leftAt) {
        existing.leftAt = null;
        existing.presence = 'online';
        existing.ready = false;
        existing.nickname = nick;
        existing.avatarKey = avatar;
        existing.lastSeenAt = now();
        player = existing;
      } else {
        const seat: 1 | 2 = active.some((p) => p.seat === 1) ? 2 : 1;
        player = {
          id: uuid(), roomId: room.id, userId: uid, seat, nickname: nick, avatarKey: avatar,
          presence: 'online', ready: false, joinedAt: now(), lastSeenAt: now(), leftAt: null,
        };
        db.players[player.id] = player;
      }
      if (room.status === 'waiting') room.status = 'ready_check';
      if (!room.hostPlayerId) room.hostPlayerId = player.id;
      const ev = emit(db, room.id, uid, 'room.player_joined', { player_id: player.id, seat: player.seat, nickname: nick });
      return { result: { roomId: room.id, playerId: player.id }, events: [{ roomId: room.id, ev }] };
    });
  }

  async getRoomState(roomId: string): Promise<RoomState> {
    const uid = this.uid();
    return withLock(() => {
      const db = readDb();
      const state = projectRoom(db, roomId, uid);
      writeDb(db);
      return state;
    });
  }

  async setReady(roomId: string, ready: boolean) {
    const uid = this.uid();
    await this.mutate((db) => {
      const room = db.rooms[roomId];
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const me = activePlayers(db, roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (!['waiting', 'ready_check'].includes(room.status)) throw new ApiError('NOT_READY', 'Ready check is closed');
      me.ready = ready;
      me.lastSeenAt = now();
      const ev = emit(db, roomId, uid, 'room.player_ready', { player_id: me.id, ready });
      return { result: undefined, events: [{ roomId, ev }] };
    });
  }

  async startGame(roomId: string, packVersionId?: string) {
    const uid = this.uid();
    return this.mutate((db) => {
      const room = db.rooms[roomId];
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const me = activePlayers(db, roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId !== me.id) throw new ApiError('NOT_HOST', 'Only the host can start');
      if (!['waiting', 'ready_check', 'completed'].includes(room.status)) throw new ApiError('NOT_READY', 'Room is not ready to start');
      const active = activePlayers(db, roomId);
      if (active.length !== 2 || active.some((p) => !p.ready)) throw new ApiError('NOT_READY', 'Both players must be ready');
      const versionId = packVersionId ?? room.selectedPackVersionId;
      if (!versionId) throw new ApiError('PACK_NOT_PUBLISHED', 'Choose a game pack first');
      const version = db.versions[versionId];
      if (!version?.publishedAt) throw new ApiError('PACK_NOT_PUBLISHED', 'Pack not published');
      const pack = db.packs[version.packId];
      if (!db.flags[`mode_${pack.mode}`]) throw new ApiError('FORBIDDEN', 'This mode is disabled');
      const content: PackContent = {
        ...version.content,
        settings: mergedSettings(version.content, room),
      };
      const sessionId = uuid();
      db.sessions[sessionId] = {
        id: sessionId, roomId, packVersionId: versionId, status: 'active', currentRoundIndex: 0,
        startedAt: now(), pausedAt: null, completedAt: null,
      };
      const timer = content.settings.roundTimerSeconds;
      const roundId = uuid();
      db.rounds[roundId] = {
        id: roundId, sessionId, roundIndex: 0, status: 'active',
        payloadSnapshot: content.rounds[0]!,
        deadlineAt: timer ? new Date(Date.now() + timer * 1000).toISOString() : null, revealedAt: null,
      };
      room.status = 'in_game';
      room.selectedPackVersionId = versionId;
      const ev = emit(db, roomId, uid, 'game.started', { session_id: sessionId, round_id: roundId });
      return { result: { sessionId }, events: [{ roomId, ev }] };
    });
  }

  async submitRound(roundId: string, payload: SubmissionPayload, idempotencyKey: string): Promise<SubmitResult> {
    const uid = this.uid();
    return this.mutate((db) => {
      const round = db.rounds[roundId];
      if (!round) throw new ApiError('ROUND_NOT_ACTIVE', 'Round not found');
      const session = db.sessions[round.sessionId];
      const room = db.rooms[session.roomId];
      const me = activePlayers(db, room.id).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (session.status !== 'active' || room.status !== 'in_game') throw new ApiError('GAME_NOT_ACTIVE', 'The game is not active');
      if (round.status !== 'active') throw new ApiError('ROUND_NOT_ACTIVE', 'This round is no longer accepting answers');

      const prior = Object.values(db.submissions).find((s) => s.playerId === me.id && s.idempotencyKey === idempotencyKey);
      if (prior) {
        return {
          result: {
            submissionStatus: 'accepted', ownSubmission: prior.payload,
            opponentSubmitted: Object.values(db.submissions).some((s) => s.roundId === roundId && s.playerId !== me.id),
            revealed: false,
          },
          events: [],
        };
      }

      const v = validateSubmission(payload, round.payloadSnapshot);
      if (!v.ok) throw new ApiError('INVALID_PAYLOAD', v.errors[0]?.message ?? 'Invalid answer');

      const version = db.versions[session.packVersionId];
      const settings = mergedSettings(version.content, room);
      const existing = Object.values(db.submissions).find((s) => s.roundId === roundId && s.playerId === me.id);
      if (existing) {
        if (!settings.allowEditBeforeLock) throw new ApiError('ALREADY_SUBMITTED', 'Already submitted');
        existing.payload = payload;
        existing.idempotencyKey = idempotencyKey;
        existing.acceptedAt = now();
      } else {
        const sub: SubRow = {
          id: uuid(), roundId, playerId: me.id, payload, idempotencyKey, submittedAt: now(), acceptedAt: now(),
        };
        db.submissions[sub.id] = sub;
      }
      const ev = emit(db, room.id, uid, 'round.submitted', { round_id: roundId, player_id: me.id });
      const events = [{ roomId: room.id, ev }];
      const before = db.events.length;
      const revealed = doReveal(db, round.id);
      // Collect any reveal event emitted inside doReveal.
      for (const e of db.events.slice(before)) {
        events.push({ roomId: e.room_id, ev: e });
      }
      return {
        result: {
          submissionStatus: 'accepted', ownSubmission: payload,
          opponentSubmitted: Object.values(db.submissions).some((s) => s.roundId === roundId && s.playerId !== me.id),
          revealed,
        },
        events,
      };
    });
  }

  async revealRound(roundId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const round = db.rounds[roundId];
      if (!round) throw new ApiError('ROUND_NOT_ACTIVE', 'Round not found');
      const session = db.sessions[round.sessionId];
      const me = activePlayers(db, session.roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (round.status === 'revealed') return { result: undefined, events: [] };
      const before = db.events.length;
      const ok = doReveal(db, roundId);
      if (!ok) throw new ApiError('NOT_READY', 'Reveal conditions are not met yet');
      const events = db.events.slice(before).map((e) => ({ roomId: e.room_id, ev: e as RoomEvent }));
      return { result: undefined, events };
    });
  }

  async advanceRound(sessionId: string) {
    const uid = this.uid();
    return this.mutate((db) => {
      const session = db.sessions[sessionId];
      if (!session) throw new ApiError('GAME_NOT_ACTIVE', 'Session not found');
      const room = db.rooms[session.roomId];
      const me = activePlayers(db, room.id).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId !== me.id) throw new ApiError('NOT_HOST', 'Only the host can advance');
      if (session.status !== 'active') throw new ApiError('GAME_NOT_ACTIVE', 'The game is not active');
      const round = Object.values(db.rounds).find((r) => r.sessionId === sessionId && r.roundIndex === session.currentRoundIndex);
      if (!round || round.status === 'active') throw new ApiError('NOT_READY', 'Reveal the current round first');
      const version = db.versions[session.packVersionId];
      const content: PackContent = { ...version.content, settings: mergedSettings(version.content, room) };
      const nextIndex = session.currentRoundIndex + 1;
      if (nextIndex >= content.rounds.length) {
        session.status = 'completed';
        session.completedAt = now();
        room.status = 'completed';
        const ev = emit(db, room.id, uid, 'game.completed', { session_id: sessionId });
        return { result: { completed: true, roundIndex: session.currentRoundIndex }, events: [{ roomId: room.id, ev }] };
      }
      const timer = content.settings.roundTimerSeconds;
      const newRound: RoundRow = {
        id: uuid(), sessionId, roundIndex: nextIndex, status: 'active',
        payloadSnapshot: content.rounds[nextIndex]!,
        deadlineAt: timer ? new Date(Date.now() + timer * 1000).toISOString() : null, revealedAt: null,
      };
      db.rounds[newRound.id] = newRound;
      session.currentRoundIndex = nextIndex;
      const ev = emit(db, room.id, uid, 'round.advanced', { session_id: sessionId, round_index: nextIndex, round_id: newRound.id });
      return { result: { completed: false, roundIndex: nextIndex }, events: [{ roomId: room.id, ev }] };
    });
  }

  async pauseGame(sessionId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const session = db.sessions[sessionId];
      if (!session) throw new ApiError('GAME_NOT_ACTIVE', 'Session not found');
      const room = db.rooms[session.roomId];
      const me = activePlayers(db, room.id).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId !== me.id) throw new ApiError('NOT_HOST', 'Host only');
      if (session.status !== 'active') throw new ApiError('GAME_NOT_ACTIVE', 'The game is not active');
      session.status = 'paused';
      session.pausedAt = now();
      room.status = 'paused';
      const ev = emit(db, room.id, uid, 'game.paused', { session_id: sessionId });
      return { result: undefined, events: [{ roomId: room.id, ev }] };
    });
  }

  async resumeGame(sessionId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const session = db.sessions[sessionId];
      if (!session) throw new ApiError('GAME_NOT_ACTIVE', 'Session not found');
      const room = db.rooms[session.roomId];
      const me = activePlayers(db, room.id).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId !== me.id) throw new ApiError('NOT_HOST', 'Host only');
      if (session.status !== 'paused') throw new ApiError('GAME_NOT_ACTIVE', 'The game is not paused');
      const round = Object.values(db.rounds).find((r) => r.sessionId === sessionId && r.roundIndex === session.currentRoundIndex);
      if (round?.deadlineAt && session.pausedAt) {
        const pausedMs = Date.now() - new Date(session.pausedAt).getTime();
        round.deadlineAt = new Date(new Date(round.deadlineAt).getTime() + pausedMs).toISOString();
      }
      session.status = 'active';
      session.pausedAt = null;
      room.status = 'in_game';
      const ev = emit(db, room.id, uid, 'game.resumed', { session_id: sessionId });
      return { result: undefined, events: [{ roomId: room.id, ev }] };
    });
  }

  async leaveRoom(roomId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const room = db.rooms[roomId];
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const me = activePlayers(db, roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      me.leftAt = now();
      me.presence = 'left';
      me.ready = false;
      const events: { roomId: string; ev: RoomEvent }[] = [];
      events.push({ roomId, ev: emit(db, roomId, uid, 'room.player_left', { player_id: me.id }) });
      if (['in_game', 'paused'].includes(room.status)) {
        for (const s of Object.values(db.sessions).filter((s) => s.roomId === roomId && ['active', 'paused'].includes(s.status))) {
          s.status = 'abandoned';
          s.completedAt = now();
        }
        room.status = 'closed';
        events.push({ roomId, ev: emit(db, roomId, uid, 'room.closed', { reason: 'player_left' }) });
      } else {
        const other = activePlayers(db, roomId).find((p) => p.id !== me.id);
        if (other && room.hostPlayerId === me.id) {
          room.hostPlayerId = other.id;
          events.push({ roomId, ev: emit(db, roomId, uid, 'room.host_changed', { host_player_id: other.id }) });
        } else if (!other) {
          room.status = 'closed';
          events.push({ roomId, ev: emit(db, roomId, uid, 'room.closed', { reason: 'empty' }) });
        }
      }
      this.stopBot(roomId);
      return { result: undefined, events };
    });
  }

  async closeRoom(roomId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const room = db.rooms[roomId];
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const me = activePlayers(db, roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId !== me.id) throw new ApiError('NOT_HOST', 'Only the host can close the room');
      for (const s of Object.values(db.sessions).filter((s) => s.roomId === roomId && ['active', 'paused'].includes(s.status))) {
        s.status = 'abandoned';
        s.completedAt = now();
      }
      room.status = 'closed';
      const ev = emit(db, roomId, uid, 'room.closed', { reason: 'host_closed' });
      this.stopBot(roomId);
      return { result: undefined, events: [{ roomId, ev }] };
    });
  }

  async claimHost(roomId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const room = db.rooms[roomId];
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const me = activePlayers(db, roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId === me.id) return { result: undefined, events: [] };
      const host = room.hostPlayerId ? db.players[room.hostPlayerId] : null;
      const grace = LIMITS.hostGraceSeconds * 1000;
      if (host && !host.leftAt && Date.now() - new Date(host.lastSeenAt).getTime() < grace) {
        throw new ApiError('FORBIDDEN', 'The host is still connected');
      }
      room.hostPlayerId = me.id;
      const ev = emit(db, roomId, uid, 'room.host_changed', { host_player_id: me.id });
      return { result: undefined, events: [{ roomId, ev }] };
    });
  }

  async revokeInvite(roomId: string) {
    const uid = this.uid();
    return this.mutate((db) => {
      const room = db.rooms[roomId];
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const me = activePlayers(db, roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId !== me.id) throw new ApiError('NOT_HOST', 'Only the host can manage invitations');
      room.inviteToken = uuid().replace(/-/g, '');
      const ev = emit(db, roomId, uid, 'room.invite_rotated');
      return { result: { inviteToken: room.inviteToken }, events: [{ roomId, ev }] };
    });
  }

  async setRoomPack(roomId: string, packVersionId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const room = db.rooms[roomId];
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const me = activePlayers(db, roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId !== me.id) throw new ApiError('NOT_HOST', 'Only the host can choose the pack');
      if (!['waiting', 'ready_check', 'completed'].includes(room.status)) throw new ApiError('NOT_READY', 'The game already started');
      const v = db.versions[packVersionId];
      if (!v?.publishedAt) throw new ApiError('PACK_NOT_PUBLISHED', 'Pack not published');
      room.selectedPackVersionId = packVersionId;
      const ev = emit(db, roomId, uid, 'room.pack_changed', { pack_version_id: packVersionId });
      return { result: undefined, events: [{ roomId, ev }] };
    });
  }

  async getInviteLink(roomId: string) {
    const uid = this.uid();
    return withLock(() => {
      const db = readDb();
      const room = db.rooms[roomId];
      if (!room) throw new ApiError('ROOM_NOT_FOUND', 'Room not found');
      const me = activePlayers(db, roomId).find((p) => p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      if (room.hostPlayerId !== me.id) throw new ApiError('NOT_HOST', 'Only the host can view the invitation link');
      return { inviteToken: room.inviteToken };
    });
  }

  async heartbeat(roomId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const room = db.rooms[roomId];
      const me = room ? activePlayers(db, roomId).find((p) => p.userId === uid) : null;
      if (!room || !me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      me.lastSeenAt = now();
      me.presence = 'online';
      if (['waiting', 'ready_check', 'in_game', 'paused'].includes(room.status)) {
        room.expiresAt = new Date(Date.now() + LIMITS.roomIdleHours * 3_600_000).toISOString();
      }
      return { result: undefined, events: [] };
    });
  }

  async getRecap(sessionId: string): Promise<SessionRecap> {
    const uid = this.uid();
    return withLock(() => {
      const db = readDb();
      const session = db.sessions[sessionId];
      if (!session) throw new ApiError('GAME_NOT_ACTIVE', 'Session not found');
      const me = Object.values(db.players).find((p) => p.roomId === session.roomId && p.userId === uid);
      if (!me) throw new ApiError('NOT_ROOM_MEMBER', 'You are not in this room');
      const version = db.versions[session.packVersionId];
      const content = version.content;
      const pack = db.packs[version.packId];
      const rounds = Object.values(db.rounds)
        .filter((r) => r.sessionId === sessionId)
        .sort((a, b) => a.roundIndex - b.roundIndex)
        .map((r) => {
          const subs = Object.values(db.submissions).filter((s) => s.roundId === r.id);
          const matched = r.status === 'revealed' && subs.length === 2 &&
            payloadsMatch(subs[0]!.payload, subs[1]!.payload, r.payloadSnapshot.type);
          return {
            roundIndex: r.roundIndex, status: r.status, prompt: r.payloadSnapshot.prompt,
            type: r.payloadSnapshot.type, options: r.payloadSnapshot.options,
            explanation: r.payloadSnapshot.explanation, matched,
            submissions: r.status === 'revealed'
              ? subs.map((s) => ({ playerId: s.playerId, payload: s.payload })) : [],
          };
        });
      const totals = new Map<string, number>();
      for (const l of db.ledger.filter((l) => l.sessionId === sessionId)) {
        totals.set(l.playerId, (totals.get(l.playerId) ?? 0) + l.pointsDelta);
      }
      const theoryRound = Object.values(db.rounds).find(
        (r) => r.sessionId === sessionId && r.payloadSnapshot.type === 'theory' && r.status === 'revealed',
      );
      return {
        sessionId, roomId: session.roomId, packId: pack.id, packTitle: pack.title, mode: pack.mode, status: session.status,
        players: Object.values(db.players).filter((p) => p.roomId === session.roomId)
          .sort((a, b) => a.seat - b.seat)
          .map((p) => ({ id: p.id, nickname: p.nickname, avatarKey: p.avatarKey, seat: p.seat })),
        scores: [...totals.entries()].map(([playerId, total]) => ({ playerId, total })),
        rounds,
        matchCount: rounds.filter((r) => r.matched).length,
        completedRounds: rounds.filter((r) => r.status === 'revealed').length,
        totalRounds: content.rounds.length,
        startedAt: session.startedAt, completedAt: session.completedAt,
        theoryResult: theoryRound
          ? { correctOptionId: theoryRound.payloadSnapshot.correctOptionId ?? '', solution: content.solution ?? '' }
          : null,
      };
    });
  }

  // ---------- studio ----------

  async listMyPacks(): Promise<PackSummary[]> {
    const uid = this.uid();
    return withLock(() => {
      const db = readDb();
      return Object.values(db.packs).filter((p) => p.ownerUserId === uid)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((p) => packSummary(db, p, uid));
    });
  }

  async listPlayablePacks(): Promise<PackSummary[]> {
    const uid = this.uid();
    return withLock(() => {
      const db = readDb();
      return Object.values(db.packs)
        .filter((p) => p.status === 'published' && p.currentVersionId && (p.visibility === 'public' || p.ownerUserId === uid))
        .sort((a, b) => Number(b.ownerUserId === null) - Number(a.ownerUserId === null) || a.title.localeCompare(b.title))
        .map((p) => packSummary(db, p, uid));
    });
  }

  async getPack(packId: string): Promise<PackDetail> {
    const uid = this.uid();
    return withLock(() => {
      const db = readDb();
      const p = db.packs[packId];
      if (!p) throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      const isOwner = p.ownerUserId === uid;
      if (!isOwner && !(p.status === 'published' && ['public', 'unlisted'].includes(p.visibility))) {
        throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      }
      const versions = Object.values(db.versions).filter((v) => v.packId === packId)
        .sort((a, b) => b.version - a.version);
      const content = isOwner ? (versions.find((v) => !v.publishedAt) ?? versions[0])?.content ?? null : null;
      return {
        ...packSummary(db, p, uid),
        content,
        versions: isOwner ? versions.map((v) => ({ id: v.id, version: v.version, publishedAt: v.publishedAt, createdAt: v.createdAt })) : [],
      };
    });
  }

  async createPack(content: PackContent) {
    const uid = this.uid();
    return this.mutate((db) => {
      rateLimit(db, uid, 'create_pack', 60, 3_600_000);
      const v = validatePack(content);
      if (!v.ok) throw new ApiError('INVALID_CONTENT', v.errors[0]?.message ?? 'Invalid pack');
      const packId = uuid();
      db.packs[packId] = {
        id: packId, ownerUserId: uid, title: content.title, description: content.description ?? null,
        mode: content.mode, visibility: 'private', status: 'draft', roundCount: content.rounds.length,
        currentVersionId: null, createdAt: now(), updatedAt: now(),
      };
      const versionId = uuid();
      db.versions[versionId] = { id: versionId, packId, version: 1, content, checksum: '', publishedAt: null, createdAt: now() };
      return { result: { packId }, events: [] };
    });
  }

  async savePackDraft(packId: string, content: PackContent) {
    const uid = this.uid();
    return this.mutate((db) => {
      const p = db.packs[packId];
      if (!p || p.ownerUserId !== uid) throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      if (p.status === 'archived') throw new ApiError('FORBIDDEN', 'Archived packs cannot be edited');
      const v = validatePack(content);
      if (!v.ok) throw new ApiError('INVALID_CONTENT', v.errors[0]?.message ?? 'Invalid pack');
      const versions = Object.values(db.versions).filter((x) => x.packId === packId).sort((a, b) => b.version - a.version);
      let draft = versions.find((x) => !x.publishedAt);
      if (draft) {
        draft.content = content;
      } else {
        draft = {
          id: uuid(), packId, version: (versions[0]?.version ?? 0) + 1, content,
          checksum: '', publishedAt: null, createdAt: now(),
        };
        db.versions[draft.id] = draft;
      }
      p.title = content.title;
      p.description = content.description ?? null;
      p.mode = content.mode;
      p.roundCount = content.rounds.length;
      p.updatedAt = now();
      return { result: { versionId: draft.id, version: draft.version }, events: [] };
    });
  }

  async publishPack(packId: string) {
    const uid = this.uid();
    return this.mutate((db) => {
      if (!db.flags.content_publishing) throw new ApiError('FORBIDDEN', 'Publishing is disabled');
      const p = db.packs[packId];
      if (!p || p.ownerUserId !== uid) throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      const draft = Object.values(db.versions).filter((x) => x.packId === packId && !x.publishedAt)
        .sort((a, b) => b.version - a.version)[0];
      if (!draft) throw new ApiError('INVALID_CONTENT', 'No draft to publish');
      const v = validatePack(draft.content);
      if (!v.ok) throw new ApiError('INVALID_CONTENT', v.errors[0]?.message ?? 'Invalid pack');
      draft.publishedAt = now();
      draft.checksum = `v${draft.version}-${draft.content.rounds.length}`;
      p.status = 'published';
      p.currentVersionId = draft.id;
      p.updatedAt = now();
      return { result: { versionId: draft.id, version: draft.version }, events: [] };
    });
  }

  async duplicatePack(packId: string) {
    const uid = this.uid();
    return this.mutate((db) => {
      const p = db.packs[packId];
      if (!p) throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      const isOwner = p.ownerUserId === uid;
      if (!isOwner && !(p.status === 'published' && ['public', 'unlisted'].includes(p.visibility))) {
        throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      }
      const versions = Object.values(db.versions).filter((x) => x.packId === packId).sort((a, b) => b.version - a.version);
      const src = isOwner ? (versions.find((x) => !x.publishedAt) ?? versions[0]) : versions.find((x) => x.id === p.currentVersionId);
      if (!src) throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      const newId = uuid();
      const title = `${p.title.slice(0, 70)} (copy)`;
      const content = { ...src.content, title };
      db.packs[newId] = {
        id: newId, ownerUserId: uid, title, description: p.description, mode: p.mode, visibility: 'private',
        status: 'draft', roundCount: content.rounds.length, currentVersionId: null, createdAt: now(), updatedAt: now(),
      };
      const newVersionId = uuid();
      db.versions[newVersionId] = { id: newVersionId, packId: newId, version: 1, content, checksum: '', publishedAt: null, createdAt: now() };
      return { result: { packId: newId }, events: [] };
    });
  }

  async archivePack(packId: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      const p = db.packs[packId];
      if (!p || p.ownerUserId !== uid) throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      p.status = 'archived';
      p.updatedAt = now();
      return { result: undefined, events: [] };
    });
  }

  async deletePack(packId: string) {
    const uid = this.uid();
    return this.mutate((db) => {
      const p = db.packs[packId];
      if (!p || p.ownerUserId !== uid) throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      const referenced = Object.values(db.sessions).some((s) => db.versions[s.packVersionId]?.packId === packId);
      if (referenced) {
        p.status = 'archived';
        p.ownerUserId = null;
        return { result: { deleted: false, archived: true }, events: [] };
      }
      for (const v of Object.values(db.versions).filter((x) => x.packId === packId)) delete db.versions[v.id];
      delete db.packs[packId];
      return { result: { deleted: true, archived: false }, events: [] };
    });
  }

  async setPackVisibility(packId: string, visibility: 'private' | 'unlisted') {
    const uid = this.uid();
    await this.mutate((db) => {
      const p = db.packs[packId];
      if (!p || p.ownerUserId !== uid) throw new ApiError('PACK_NOT_FOUND', 'Pack not found');
      p.visibility = visibility;
      p.updatedAt = now();
      return { result: undefined, events: [] };
    });
  }

  // ---------- safety / misc ----------

  async report(targetType: 'player' | 'pack' | 'room' | 'content', targetId: string, reason: string, details?: string) {
    const uid = this.uid();
    await this.mutate((db) => {
      rateLimit(db, uid, 'report', 20, 3_600_000);
      if (reason.trim().length < 3) throw new ApiError('INVALID_PAYLOAD', 'Please describe the issue');
      db.reports.push({
        id: uuid(), reporterId: uid, targetType, targetId, reason: reason.trim(),
        details: details?.trim() || null, status: 'open', createdAt: now(),
      });
      return { result: undefined, events: [] };
    });
  }

  track(name: string, props?: Record<string, unknown>): void {
    try {
      const db = readDb();
      const clean = { ...(props ?? {}) };
      for (const k of ['payload', 'answer', 'text', 'choiceId', 'ranking', 'allocations']) delete clean[k];
      db.analytics.push({ name, props: clean, at: now() });
      if (db.analytics.length > 500) db.analytics.splice(0, db.analytics.length - 500);
      writeDb(db);
    } catch { /* analytics are best-effort */ }
  }

  subscribeRoom(roomId: string, cb: (ev: RoomEvent) => void): () => void {
    getChannel();
    let set = listeners.get(roomId);
    if (!set) {
      set = new Set();
      listeners.set(roomId, set);
    }
    set.add(cb);
    return () => { set.delete(cb); };
  }

  async isAdmin(): Promise<boolean> { return false; }
  async adminListReports(): Promise<AdminReport[]> { throw new ApiError('FORBIDDEN', 'Admin console requires the Supabase backend'); }
  async adminResolveReport(): Promise<void> { throw new ApiError('FORBIDDEN', 'Admin console requires the Supabase backend'); }
  async adminSetFlag(): Promise<void> { throw new ApiError('FORBIDDEN', 'Admin console requires the Supabase backend'); }
  async adminStats(): Promise<AdminStats> { throw new ApiError('FORBIDDEN', 'Admin console requires the Supabase backend'); }

  async deleteMyData() {
    const uid = this.uid();
    await this.mutate((db) => {
      for (const p of Object.values(db.players).filter((p) => p.userId === uid)) {
        p.nickname = 'Deleted';
        p.presence = 'left';
        p.leftAt = p.leftAt ?? now();
        p.ready = false;
      }
      for (const p of Object.values(db.packs).filter((p) => p.ownerUserId === uid)) {
        const referenced = Object.values(db.sessions).some((s) => db.versions[s.packVersionId]?.packId === p.id);
        if (referenced) {
          p.status = 'archived';
          p.ownerUserId = null;
        } else {
          for (const v of Object.values(db.versions).filter((x) => x.packId === p.id)) delete db.versions[v.id];
          delete db.packs[p.id];
        }
      }
      delete db.profiles[uid];
      db.reports = db.reports.filter((r) => r.reporterId !== uid);
      return { result: undefined, events: [] };
    });
    sessionStorage.removeItem(UID_KEY);
    this.userId = null;
  }

  async signOut() {
    sessionStorage.removeItem(UID_KEY);
    this.userId = null;
  }

  // ---------- practice bot (demo only) ----------

  private startBot(roomId: string, botPlayerId: string): void {
    this.stopBot(roomId);
    const timer = setInterval(() => {
      void withLock(() => {
        const db = readDb();
        const room = db.rooms[roomId];
        const bot = db.players[botPlayerId];
        if (!room || !bot || bot.leftAt || ['closed', 'expired'].includes(room.status)) {
          this.stopBot(roomId);
          return;
        }
        bot.lastSeenAt = now();
        const events: { roomId: string; ev: RoomEvent }[] = [];
        const session = Object.values(db.sessions)
          .filter((s) => s.roomId === roomId)
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
        if (session?.status === 'active') {
          const round = Object.values(db.rounds).find(
            (r) => r.sessionId === session.id && r.roundIndex === session.currentRoundIndex,
          );
          if (round?.status === 'active') {
            const already = Object.values(db.submissions).some((s) => s.roundId === round.id && s.playerId === botPlayerId);
            if (!already) {
              const key = `${roomId}:${round.id}`;
              let until = this.botDelayUntil.get(key);
              if (until === undefined) {
                until = Date.now() + 1500 + Math.random() * 3000;
                this.botDelayUntil.set(key, until);
              }
              if (Date.now() >= until) {
                const payload = botPayload(round.payloadSnapshot);
                const sub: SubRow = {
                  id: uuid(), roundId: round.id, playerId: botPlayerId, payload,
                  idempotencyKey: uuid(), submittedAt: now(), acceptedAt: now(),
                };
                db.submissions[sub.id] = sub;
                events.push({ roomId, ev: emit(db, roomId, bot.userId, 'round.submitted', { round_id: round.id, player_id: botPlayerId }) });
                const before = db.events.length;
                doReveal(db, round.id);
                for (const e of db.events.slice(before)) events.push({ roomId: e.room_id, ev: e as RoomEvent });
              }
            }
          }
        }
        writeDb(db);
        for (const { roomId: rid, ev } of events) notify(rid, ev);
      }).catch(() => { /* bot is best-effort */ });
    }, 700);
    this.botTimers.set(roomId, timer);
  }

  private stopBot(roomId: string): void {
    const t = this.botTimers.get(roomId);
    if (t) clearInterval(t);
    this.botTimers.delete(roomId);
  }

  /** Re-attach the bot driver after a host refresh (demo only). */
  resumeBotIfNeeded(roomId: string): void {
    if (this.botTimers.has(roomId)) return;
    const db = readDb();
    const room = db.rooms[roomId];
    if (!room) return;
    const me = activePlayers(db, roomId).find((p) => p.userId === this.userId);
    if (!me || room.hostPlayerId !== me.id) return;
    const bot = activePlayers(db, roomId).find((p) => p.isBot);
    if (bot) this.startBot(roomId, bot.id);
  }
}
