import type { GameMode } from './constants';

export type RoomStatus =
  | 'waiting' | 'ready_check' | 'in_game' | 'paused' | 'completed' | 'closed' | 'expired';
export type SessionStatus = 'active' | 'paused' | 'completed' | 'abandoned';
export type RoundStatus = 'active' | 'revealed' | 'skipped' | 'expired';
export type PresenceState = 'online' | 'away' | 'disconnected' | 'left';
export type RevealPolicy = 'both_submitted' | 'deadline';
export type ScoringProfile = 'completion' | 'completion_plus_match';

export interface PackSettings {
  revealPolicy: RevealPolicy;
  allowEditBeforeLock: boolean;
  roundTimerSeconds: number | null;
  scoring: ScoringProfile;
}

export interface RoundOption {
  id: string;
  label: string;
  /** future_simulator budget rounds */
  cost?: number;
  /** authored, playful consequence shown at reveal */
  consequence?: string;
}

export type ChoiceRoundType =
  | 'binary_choice' | 'single_choice' | 'ranked_choice' | 'slider' | 'short_text';
export type MysteryRoundType = 'investigation' | 'theory';
export type FutureRoundType = 'single_choice' | 'budget_allocation';
export type RoundType = ChoiceRoundType | MysteryRoundType | FutureRoundType;

export interface RoundSpec {
  id: string;
  type: RoundType;
  prompt: string;
  options?: RoundOption[];
  explanation?: string;
  /** slider rounds */
  sliderMin?: number;
  sliderMax?: number;
  sliderLabels?: [string, string];
  /** future_simulator budget rounds */
  budget?: number;
  /** mystery theory round — SECRET, redacted from clients until reveal */
  correctOptionId?: string;
}

export interface MysteryClue {
  id: string;
  title: string;
  body: string;
  /** option ids that unlock this clue; empty = visible from the start */
  requires: string[];
}

export interface MysteryCase {
  synopsis: string;
  cast: { name: string; role: string }[];
  locations: string[];
}

export interface PackContent {
  schemaVersion: 1;
  mode: GameMode;
  title: string;
  description?: string;
  settings: PackSettings;
  rounds: RoundSpec[];
  /** mystery_files only */
  case?: MysteryCase;
  clues?: MysteryClue[];
  /** mystery debrief — SECRET until the theory round reveals */
  solution?: string;
}

export interface PackSummary {
  id: string;
  title: string;
  description: string | null;
  mode: GameMode;
  visibility: 'private' | 'unlisted' | 'public';
  status: 'draft' | 'published' | 'archived';
  roundCount: number;
  currentVersionId: string | null;
  currentVersion: number | null;
  isSystem: boolean;
  isOwner: boolean;
  updatedAt: string;
}

export interface PackDetail extends PackSummary {
  /** present for the owner (studio) */
  content: PackContent | null;
  versions: { id: string; version: number; publishedAt: string | null; createdAt: string }[];
}

export type SubmissionPayload =
  | { choiceId: string }
  | { ranking: string[] }
  | { value: number }
  | { text: string }
  | { allocations: Record<string, number> };

export interface PlayerView {
  id: string;
  seat: 1 | 2;
  nickname: string;
  avatarKey: string;
  presence: PresenceState;
  ready: boolean;
  isHost: boolean;
  isYou: boolean;
  lastSeenAt: string;
  leftAt: string | null;
}

/** Public round projection — secrets are stripped server-side. */
export interface RoundView {
  id: string;
  roundIndex: number;
  totalRounds: number;
  status: RoundStatus;
  deadlineAt: string | null;
  payload: RoundSpec;
}

export interface RevealedSubmission {
  playerId: string;
  payload: SubmissionPayload;
}

export interface ScoreView {
  playerId: string;
  total: number;
}

export interface SessionView {
  id: string;
  status: SessionStatus;
  currentRoundIndex: number;
  packTitle: string;
  mode: GameMode;
  totalRounds: number;
  startedAt: string;
}

export interface RoomState {
  room: {
    id: string;
    code: string;
    title: string | null;
    status: RoomStatus;
    settings: PackSettings;
    expiresAt: string;
    hostPlayerId: string | null;
    selectedPack: { versionId: string; title: string; mode: GameMode; roundCount: number } | null;
  };
  players: PlayerView[];
  you: { playerId: string; userId: string; seat: 1 | 2 };
  session: SessionView | null;
  round: RoundView | null;
  ownSubmission: { payload: SubmissionPayload; acceptedAt: string } | null;
  opponentSubmitted: boolean;
  revealedSubmissions: RevealedSubmission[] | null;
  /** mystery_files: clues unlocked so far (server-computed) */
  unlockedClues: MysteryClue[] | null;
  /** mystery_files: public case brief (synopsis, cast, locations) */
  caseBrief: MysteryCase | null;
  /** mystery_files: revealed at the theory round only */
  theoryResult: { correctOptionId: string; solution: string } | null;
  scores: ScoreView[];
  sequence: number;
  serverTime: string;
}

export interface RoomEvent {
  event_id: string;
  room_id: string;
  sequence: number;
  type: string;
  actor_player_id: string | null;
  occurred_at: string;
  payload: Record<string, unknown>;
}

export interface RecapRound {
  roundIndex: number;
  status: RoundStatus;
  prompt: string;
  type: RoundType;
  options?: RoundOption[];
  submissions: RevealedSubmission[];
  matched: boolean;
  explanation?: string;
}

export interface SessionRecap {
  sessionId: string;
  roomId: string;
  packId: string;
  packTitle: string;
  mode: GameMode;
  status: SessionStatus;
  players: { id: string; nickname: string; avatarKey: string; seat: 1 | 2 }[];
  scores: ScoreView[];
  rounds: RecapRound[];
  matchCount: number;
  completedRounds: number;
  totalRounds: number;
  startedAt: string;
  completedAt: string | null;
  theoryResult: { correctOptionId: string; solution: string } | null;
}

export interface CreateRoomResult {
  roomId: string;
  playerId: string;
  code: string;
  inviteToken: string;
}

export interface JoinRoomResult {
  roomId: string;
  playerId: string;
}

export type ApiErrorCode =
  | 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'ROOM_EXPIRED' | 'NOT_ROOM_MEMBER' | 'NOT_HOST'
  | 'ROUND_NOT_ACTIVE' | 'ALREADY_SUBMITTED' | 'INVALID_PAYLOAD' | 'RATE_LIMITED'
  | 'VERSION_CONFLICT' | 'INTERNAL_ERROR' | 'NOT_AUTHENTICATED' | 'PACK_NOT_FOUND'
  | 'PACK_NOT_PUBLISHED' | 'INVALID_CONTENT' | 'GAME_NOT_ACTIVE' | 'FORBIDDEN'
  | 'ROOM_CLOSED' | 'NOT_READY';

export class ApiError extends Error {
  code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'ApiError';
  }
}

export interface ValidationError {
  path: string;
  message: string;
}
export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
}
