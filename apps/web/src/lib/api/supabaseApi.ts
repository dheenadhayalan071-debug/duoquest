import {
  ApiError, type ApiErrorCode, type PackContent, type PackDetail, type PackSummary,
  type RoomEvent, type RoomState, type SessionRecap, type SubmissionPayload,
} from '@duoquest/game-schema';
import { ensureGuestSession, signOutGuest, supabase } from '../supabase/client';
import type { AdminReport, AdminStats, DuoQuestApi, SubmitResult } from './types';

const SQLSTATE_TO_CODE: Record<string, ApiErrorCode> = {
  DQ001: 'ROOM_NOT_FOUND', DQ002: 'ROOM_FULL', DQ003: 'ROOM_EXPIRED', DQ004: 'NOT_ROOM_MEMBER',
  DQ005: 'NOT_HOST', DQ006: 'ROUND_NOT_ACTIVE', DQ007: 'ALREADY_SUBMITTED', DQ008: 'INVALID_PAYLOAD',
  DQ009: 'RATE_LIMITED', DQ010: 'VERSION_CONFLICT', DQ011: 'INTERNAL_ERROR', DQ012: 'NOT_AUTHENTICATED',
  DQ013: 'PACK_NOT_FOUND', DQ014: 'PACK_NOT_PUBLISHED', DQ015: 'INVALID_CONTENT', DQ016: 'GAME_NOT_ACTIVE',
  DQ017: 'FORBIDDEN', DQ018: 'ROOM_CLOSED', DQ019: 'NOT_READY',
};

function toApiError(error: { code?: string; message?: string } | null | undefined): ApiError {
  const code = (error?.code && SQLSTATE_TO_CODE[error.code]) || 'INTERNAL_ERROR';
  return new ApiError(code, error?.message ?? 'Something went wrong. Please try again.');
}

export class SupabaseApi implements DuoQuestApi {
  readonly mode = 'supabase' as const;
  private userId: string | null = null;

  private get client() {
    if (!supabase) throw new ApiError('INTERNAL_ERROR', 'Supabase is not configured');
    return supabase;
  }

  async init(): Promise<void> {
    this.userId = await ensureGuestSession();
  }

  getUserId(): string | null {
    return this.userId;
  }

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!this.userId) await this.init();
    const { data, error } = await this.client.rpc(fn, args);
    if (error) throw toApiError(error);
    return data as T;
  }

  async ensureProfile(nickname: string, avatarKey: string) {
    return this.rpc<{ userId: string; nickname: string; avatarKey: string }>('ensure_profile', {
      p_nickname: nickname, p_avatar_key: avatarKey,
    });
  }

  async createRoom(input: {
    nickname: string; avatarKey: string; title?: string;
    settings?: Partial<PackContent['settings']>; packVersionId?: string;
  }) {
    return this.rpc<{ roomId: string; playerId: string; code: string; inviteToken: string }>('create_room', {
      p_nickname: input.nickname, p_avatar_key: input.avatarKey, p_title: input.title ?? null,
      p_settings: input.settings ?? {}, p_pack_version_id: input.packVersionId ?? null,
    });
  }

  async joinRoom(codeOrToken: string, nickname: string, avatarKey: string) {
    return this.rpc<{ roomId: string; playerId: string }>('join_room', {
      p_code_or_token: codeOrToken, p_nickname: nickname, p_avatar_key: avatarKey,
    });
  }

  async getRoomState(roomId: string): Promise<RoomState> {
    return this.rpc<RoomState>('get_room_state', { p_room_id: roomId });
  }

  async setReady(roomId: string, ready: boolean) {
    await this.rpc('set_player_ready', { p_room_id: roomId, p_ready: ready });
  }

  async startGame(roomId: string, packVersionId?: string) {
    return this.rpc<{ sessionId: string }>('start_game', {
      p_room_id: roomId, p_pack_version_id: packVersionId ?? null,
    });
  }

  async submitRound(roundId: string, payload: SubmissionPayload, idempotencyKey: string): Promise<SubmitResult> {
    return this.rpc<SubmitResult>('submit_round', {
      p_round_id: roundId, p_payload: payload, p_idempotency_key: idempotencyKey,
    });
  }

  async revealRound(roundId: string) {
    await this.rpc('reveal_round', { p_round_id: roundId });
  }

  async advanceRound(sessionId: string) {
    return this.rpc<{ completed: boolean; roundIndex: number }>('advance_round', { p_session_id: sessionId });
  }

  async pauseGame(sessionId: string) {
    await this.rpc('pause_game', { p_session_id: sessionId });
  }

  async resumeGame(sessionId: string) {
    await this.rpc('resume_game', { p_session_id: sessionId });
  }

  async leaveRoom(roomId: string) {
    await this.rpc('leave_room', { p_room_id: roomId });
  }

  async closeRoom(roomId: string) {
    await this.rpc('close_room', { p_room_id: roomId });
  }

  async claimHost(roomId: string) {
    await this.rpc('claim_host', { p_room_id: roomId });
  }

  async setRoomPack(roomId: string, packVersionId: string) {
    await this.rpc('set_room_pack', { p_room_id: roomId, p_pack_version_id: packVersionId });
  }

  async revokeInvite(roomId: string) {
    return this.rpc<{ inviteToken: string }>('revoke_invite', { p_room_id: roomId });
  }

  async getInviteLink(roomId: string) {
    return this.rpc<{ inviteToken: string }>('get_invite_link', { p_room_id: roomId });
  }

  async heartbeat(roomId: string) {
    await this.rpc('heartbeat', { p_room_id: roomId });
  }

  async getRecap(sessionId: string): Promise<SessionRecap> {
    return this.rpc<SessionRecap>('get_session_recap', { p_session_id: sessionId });
  }

  async listMyPacks(): Promise<PackSummary[]> {
    return this.rpc<PackSummary[]>('list_my_packs');
  }

  async listPlayablePacks(): Promise<PackSummary[]> {
    return this.rpc<PackSummary[]>('list_playable_packs');
  }

  async getPack(packId: string): Promise<PackDetail> {
    return this.rpc<PackDetail>('get_pack', { p_pack_id: packId });
  }

  async createPack(content: PackContent) {
    return this.rpc<{ packId: string }>('create_pack', { p_content: content });
  }

  async savePackDraft(packId: string, content: PackContent) {
    return this.rpc<{ versionId: string; version: number }>('save_pack_draft', {
      p_pack_id: packId, p_content: content,
    });
  }

  async publishPack(packId: string) {
    return this.rpc<{ versionId: string; version: number }>('publish_pack', { p_pack_id: packId });
  }

  async duplicatePack(packId: string) {
    return this.rpc<{ packId: string }>('duplicate_pack', { p_pack_id: packId });
  }

  async archivePack(packId: string) {
    await this.rpc('archive_pack', { p_pack_id: packId });
  }

  async deletePack(packId: string) {
    return this.rpc<{ deleted: boolean; archived: boolean }>('delete_pack', { p_pack_id: packId });
  }

  async setPackVisibility(packId: string, visibility: 'private' | 'unlisted') {
    await this.rpc('set_pack_visibility', { p_pack_id: packId, p_visibility: visibility });
  }

  async report(targetType: 'player' | 'pack' | 'room' | 'content', targetId: string, reason: string, details?: string) {
    await this.rpc('report_target', {
      p_target_type: targetType, p_target_id: targetId, p_reason: reason, p_details: details ?? null,
    });
  }

  track(name: string, props?: Record<string, unknown>): void {
    void this.client.rpc('track_event', { p_name: name, p_props: props ?? {} }).then(() => {}, () => {});
  }

  subscribeRoom(roomId: string, cb: (ev: RoomEvent) => void): () => void {
    const channel = this.client
      .channel(`room:${roomId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'room_events', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const row = payload.new as {
            id: string; room_id: string; sequence: number; event_type: string;
            actor_id: string | null; payload: Record<string, unknown>; created_at: string;
          };
          cb({
            event_id: row.id, room_id: row.room_id, sequence: Number(row.sequence),
            type: row.event_type, actor_player_id: (row.payload?.player_id as string) ?? null,
            occurred_at: row.created_at, payload: row.payload ?? {},
          });
        },
      )
      .subscribe();
    return () => { void this.client.removeChannel(channel); };
  }

  async isAdmin(): Promise<boolean> {
    return this.rpc<boolean>('is_admin');
  }

  async adminListReports(status: string): Promise<AdminReport[]> {
    return this.rpc<AdminReport[]>('admin_list_reports', { p_status: status });
  }

  async adminResolveReport(id: string, status: string, note?: string) {
    await this.rpc('admin_resolve_report', { p_report_id: id, p_status: status, p_note: note ?? null });
  }

  async adminSetFlag(key: string, enabled: boolean) {
    await this.rpc('admin_set_flag', { p_key: key, p_enabled: enabled });
  }

  async adminStats(): Promise<AdminStats> {
    return this.rpc<AdminStats>('admin_stats');
  }

  async deleteMyData() {
    await this.rpc('delete_my_data');
    await signOutGuest();
    this.userId = null;
  }

  async signOut() {
    await signOutGuest();
    this.userId = null;
  }
}
