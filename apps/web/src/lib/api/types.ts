import type {
  CreateRoomResult, JoinRoomResult, PackContent, PackDetail, PackSummary,
  RoomEvent, RoomState, SessionRecap, SubmissionPayload,
} from '@duoquest/game-schema';

export type BackendMode = 'supabase' | 'demo';

export interface AdminReport {
  id: string;
  reporterId: string | null;
  targetType: string;
  targetId: string;
  reason: string;
  details: string | null;
  status: string;
  createdAt: string;
}

export interface AdminStats {
  rooms: number;
  activeRooms: number;
  sessions: number;
  completedSessions: number;
  packs: number;
  openReports: number;
  flags: Record<string, boolean>;
}

export interface SubmitResult {
  submissionStatus: 'accepted';
  ownSubmission: SubmissionPayload;
  opponentSubmitted: boolean;
  revealed: boolean;
}

export interface DuoQuestApi {
  readonly mode: BackendMode;
  init(): Promise<void>;
  getUserId(): string | null;
  ensureProfile(nickname: string, avatarKey: string): Promise<{ userId: string; nickname: string; avatarKey: string }>;
  createRoom(input: {
    nickname: string; avatarKey: string; title?: string;
    settings?: Partial<PackContent['settings']>; packVersionId?: string; withBot?: boolean;
  }): Promise<CreateRoomResult>;
  joinRoom(codeOrToken: string, nickname: string, avatarKey: string): Promise<JoinRoomResult>;
  getRoomState(roomId: string): Promise<RoomState>;
  setReady(roomId: string, ready: boolean): Promise<void>;
  startGame(roomId: string, packVersionId?: string): Promise<{ sessionId: string }>;
  submitRound(roundId: string, payload: SubmissionPayload, idempotencyKey: string): Promise<SubmitResult>;
  revealRound(roundId: string): Promise<void>;
  advanceRound(sessionId: string): Promise<{ completed: boolean; roundIndex: number }>;
  pauseGame(sessionId: string): Promise<void>;
  resumeGame(sessionId: string): Promise<void>;
  leaveRoom(roomId: string): Promise<void>;
  closeRoom(roomId: string): Promise<void>;
  claimHost(roomId: string): Promise<void>;
  setRoomPack(roomId: string, packVersionId: string): Promise<void>;
  revokeInvite(roomId: string): Promise<{ inviteToken: string }>;
  getInviteLink(roomId: string): Promise<{ inviteToken: string }>;
  heartbeat(roomId: string): Promise<void>;
  getRecap(sessionId: string): Promise<SessionRecap>;
  listMyPacks(): Promise<PackSummary[]>;
  listPlayablePacks(): Promise<PackSummary[]>;
  getPack(packId: string): Promise<PackDetail>;
  createPack(content: PackContent): Promise<{ packId: string }>;
  savePackDraft(packId: string, content: PackContent): Promise<{ versionId: string; version: number }>;
  publishPack(packId: string): Promise<{ versionId: string; version: number }>;
  duplicatePack(packId: string): Promise<{ packId: string }>;
  archivePack(packId: string): Promise<void>;
  deletePack(packId: string): Promise<{ deleted: boolean; archived: boolean }>;
  setPackVisibility(packId: string, visibility: 'private' | 'unlisted'): Promise<void>;
  report(targetType: 'player' | 'pack' | 'room' | 'content', targetId: string, reason: string, details?: string): Promise<void>;
  track(name: string, props?: Record<string, unknown>): void;
  subscribeRoom(roomId: string, cb: (ev: RoomEvent) => void): () => void;
  isAdmin(): Promise<boolean>;
  adminListReports(status: string): Promise<AdminReport[]>;
  adminResolveReport(id: string, status: string, note?: string): Promise<void>;
  adminSetFlag(key: string, enabled: boolean): Promise<void>;
  adminStats(): Promise<AdminStats>;
  deleteMyData(): Promise<void>;
  signOut(): Promise<void>;
}
