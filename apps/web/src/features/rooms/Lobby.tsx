import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Crown, Flag, Link2, LogOut, Play, RefreshCw, Share2, ShieldAlert, Users, X } from 'lucide-react';
import { ApiError, MODE_LABELS, type PlayerView } from '@duoquest/game-schema';
import { Avatar, Badge, Button, Card, Modal, PageLoader, Select, StatusDot } from '@/components/ui';
import { ReportModal } from '@/components/ReportModal';
import { useToast } from '@/components/Toast';
import { getApi, type DuoQuestApi } from '@/lib/api';
import { LocalApi } from '@/lib/api/localApi';
import { useRoomRealtime } from '@/lib/realtime';
import { copyText, inviteUrl, shareOrCopy } from '@/lib/utils';
import { track } from '@/lib/analytics';

export default function Lobby() {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const api = getApi();
  const { connection } = useRoomRealtime(roomId);

  const stateQuery = useQuery({
    queryKey: ['room', roomId],
    queryFn: () => api.getRoomState(roomId!),
    enabled: !!roomId,
  });

  const packsQuery = useQuery({ queryKey: ['playable-packs'], queryFn: () => api.listPlayablePacks() });

  const [inviteToken, setInviteToken] = useState<string>(() =>
    roomId ? sessionStorage.getItem(`duoquest.invite.${roomId}`) ?? '' : '');
  const [busy, setBusy] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<PlayerView | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  const state = stateQuery.data;
  const me = state?.players.find((p) => p.isYou);
  const isHost = !!me?.isHost;
  const activePlayers = useMemo(() => state?.players.filter((p) => !p.leftAt) ?? [], [state]);
  const opponent = state?.players.find((p) => !p.isYou && p.presence !== 'left');

  // Demo: re-attach the practice bot driver after a refresh.
  useEffect(() => {
    if (roomId && api instanceof LocalApi) api.resumeBotIfNeeded(roomId);
  }, [roomId, api]);

  // Host: fetch the invite link if we don't have it cached.
  useEffect(() => {
    if (!roomId || !isHost || inviteToken) return;
    api.getInviteLink(roomId)
      .then(({ inviteToken: t }) => {
        setInviteToken(t);
        sessionStorage.setItem(`duoquest.invite.${roomId}`, t);
      })
      .catch(() => {});
  }, [roomId, isHost, inviteToken, api]);

  // Both players move to the game canvas when the host starts.
  useEffect(() => {
    if (state?.session && state.room.status === 'in_game' && state.session.status === 'active') {
      navigate(`/play/${state.session.id}?room=${state.room.id}`, { replace: true });
    }
    if (state?.session && state.room.status === 'paused') {
      navigate(`/play/${state.session.id}?room=${state.room.id}`, { replace: true });
    }
  }, [state, navigate]);

  if (stateQuery.isLoading) return <PageLoader label="Opening the lobby…" />;
  if (stateQuery.error || !state) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <div className="text-4xl" aria-hidden>🚪</div>
        <h1 className="mt-3 font-display text-2xl font-extrabold">Can't open this room</h1>
        <p className="mt-2 text-sm text-muted font-semibold">
          {stateQuery.error instanceof ApiError ? stateQuery.error.message : 'The room may have closed or your session expired.'}
        </p>
        <Button className="mt-6" onClick={() => navigate('/')}>Back home</Button>
      </div>
    );
  }

  const closed = ['closed', 'expired'].includes(state.room.status);
  const bothReady = activePlayers.length === 2 && activePlayers.every((p) => p.ready);
  const selectedVersion = state.room.selectedPack?.versionId ?? '';

  const act = async (key: string, fn: () => Promise<unknown>, successMsg?: string) => {
    setBusy(key);
    try {
      await fn();
      if (successMsg) push(successMsg, 'success');
      await queryClient.invalidateQueries({ queryKey: ['room', roomId] });
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Something went wrong', 'error');
    } finally {
      setBusy(null);
    }
  };

  const copyCode = async () => {
    if (await copyText(state.room.code)) {
      push('Room code copied', 'success');
      track('invite_copied', { kind: 'code' });
    }
  };
  const copyLink = async () => {
    if (!inviteToken) return;
    if (await copyText(inviteUrl(inviteToken))) {
      push('Invite link copied', 'success');
      track('invite_copied', { kind: 'link' });
    }
  };
  const shareLink = async () => {
    if (!inviteToken) return;
    const result = await shareOrCopy('Join my DUOQUEST room', 'Two minds. One game. Join my private room!', inviteUrl(inviteToken));
    if (result !== 'failed') {
      push(result === 'shared' ? 'Shared!' : 'Invite link copied', 'success');
      track('invite_copied', { kind: 'share' });
    }
  };

  if (closed) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <div className="text-4xl" aria-hidden>{state.room.status === 'expired' ? '⏰' : '👋'}</div>
        <h1 className="mt-3 font-display text-2xl font-extrabold">
          {state.room.status === 'expired' ? 'This room expired' : 'This room is closed'}
        </h1>
        <p className="mt-2 text-sm text-muted font-semibold">Rooms close after inactivity or when the host ends them.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Button onClick={() => navigate('/create')}>Create a new room</Button>
          <Button variant="secondary" onClick={() => navigate('/')}>Home</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl flex flex-col gap-5">
      {connection !== 'connected' && (
        <div role="status" className="flex items-center gap-2 rounded-2xl bg-sunny/20 px-4 py-3 text-sm font-extrabold">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
          {connection === 'offline' ? 'You are offline — reconnecting…' : 'Reconnecting to the room…'}
        </div>
      )}

      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-extrabold">{state.room.title ?? 'Game lobby'}</h1>
          <p className="text-muted font-semibold text-sm mt-0.5">
            {state.room.selectedPack ? `${MODE_LABELS[state.room.selectedPack.mode]} · ${state.room.selectedPack.title}` : 'Choose a game below'}
          </p>
        </div>
        <Badge tone="violet"><Users className="h-3.5 w-3.5" aria-hidden /> {activePlayers.length}/2</Badge>
      </div>

      {/* Seats */}
      <div className="grid gap-4 sm:grid-cols-2">
        {[1, 2].map((seat) => {
          const player = state.players.find((p) => p.seat === seat && p.presence !== 'left');
          return (
            <Card key={seat} className={player ? '' : 'border-dashed opacity-80'}>
              {player ? (
                <div className="flex items-center gap-3">
                  <Avatar avatarKey={player.avatarKey} seat={seat as 1 | 2} size="lg" label={`${player.nickname} avatar`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="font-display text-lg font-extrabold truncate">{player.nickname}</p>
                      {player.isHost && <Crown className="h-4 w-4 text-sunny shrink-0" aria-label="Host" />}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <Badge tone={seat === 1 ? 'violet' : 'cyan'}>P{seat}</Badge>
                      <StatusDot state={player.presence} />
                    </div>
                    <div className="mt-2">
                      {player.ready
                        ? <Badge tone="mint"><Check className="h-3.5 w-3.5" aria-hidden /> Ready</Badge>
                        : <Badge tone="muted">Not ready</Badge>}
                    </div>
                  </div>
                  {!player.isYou && (
                    <button
                      onClick={() => setReportTarget(player)}
                      aria-label={`Report ${player.nickname}`}
                      className="rounded-xl p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-muted hover:text-coral hover:bg-coral/10"
                    >
                      <Flag className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 py-4 text-center">
                  <div className="text-3xl" aria-hidden>🪑</div>
                  <p className="font-extrabold text-muted">Seat {seat} is open</p>
                  <p className="text-xs text-muted font-semibold">Share the code or link below</p>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {/* Invite */}
      <Card className="bg-gradient-to-br from-violet/10 to-cyan/10">
        <h2 className="font-display text-lg font-extrabold mb-3">Invite your player two</h2>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            onClick={copyCode}
            className="flex-1 rounded-2xl bg-card border-2 border-line px-5 py-3 text-center hover:border-violet/60 transition-colors min-h-[56px]"
            aria-label={`Copy room code ${state.room.code.split('').join(' ')}`}
          >
            <span className="block text-[0.65rem] font-extrabold uppercase tracking-widest text-muted">Room code</span>
            <span className="font-display text-3xl font-extrabold tracking-[0.3em]">{state.room.code}</span>
          </button>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={copyCode} icon={<Copy className="h-4 w-4" aria-hidden />} aria-label="Copy code">Code</Button>
            {isHost && inviteToken && (
              <>
                <Button variant="secondary" onClick={copyLink} icon={<Link2 className="h-4 w-4" aria-hidden />} aria-label="Copy invite link">Link</Button>
                <Button variant="cyan" onClick={shareLink} icon={<Share2 className="h-4 w-4" aria-hidden />}>Share</Button>
              </>
            )}
          </div>
        </div>
        {isHost && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm" variant="ghost"
              loading={busy === 'rotate'}
              onClick={() => act('rotate', async () => {
                const { inviteToken: t } = await api.revokeInvite(roomId!);
                setInviteToken(t);
                sessionStorage.setItem(`duoquest.invite.${roomId}`, t);
              }, 'Old link revoked — new link ready')}
              icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden />}
            >
              Reset invite link
            </Button>
            <span className="text-xs text-muted font-semibold self-center">Resetting revokes the previous link instantly.</span>
          </div>
        )}
      </Card>

      {/* Pack selection (host) */}
      {isHost && ['waiting', 'ready_check', 'completed'].includes(state.room.status) && (
        <Card>
          <h2 className="font-display text-lg font-extrabold mb-3">Game pack</h2>
          <Select
            label="What shall you play?"
            name="pack"
            value={selectedVersion}
            onChange={(e) => act('pack', () => api.setRoomPack(roomId!, e.target.value))}
          >
            <option value="" disabled>Choose a pack…</option>
            {(packsQuery.data ?? []).map((p) => (
              <option key={p.id} value={p.currentVersionId ?? ''}>
                {MODE_LABELS[p.mode]} — {p.title} ({p.roundCount} rounds){p.isOwner && !p.isSystem ? ' · yours' : ''}
              </option>
            ))}
          </Select>
          {state.room.selectedPack && (
            <p className="mt-2 text-xs text-muted font-semibold">
              {state.room.selectedPack.roundCount} rounds · answers reveal when both submit
              {state.room.settings.roundTimerSeconds ? ` or after ${state.room.settings.roundTimerSeconds}s` : ''}.
            </p>
          )}
        </Card>
      )}

      {/* Ready + start */}
      <Card>
        <div className="flex flex-col sm:flex-row gap-3">
          <Button
            size="lg"
            variant={me?.ready ? 'secondary' : 'sunny'}
            className="flex-1"
            loading={busy === 'ready'}
            onClick={() => act('ready', async () => {
              await api.setReady(roomId!, !me?.ready);
              if (!me?.ready) track('lobby_ready');
            })}
            icon={me?.ready ? <X className="h-5 w-5" aria-hidden /> : <Check className="h-5 w-5" aria-hidden />}
          >
            {me?.ready ? 'Not ready yet' : "I'm ready!"}
          </Button>
          {isHost && (
            <Button
              size="lg"
              className="flex-1"
              disabled={!bothReady || !selectedVersion}
              loading={busy === 'start'}
              onClick={() => act('start', async () => {
                const { sessionId } = await api.startGame(roomId!, selectedVersion || undefined);
                track('game_started', { mode: state.room.selectedPack?.mode });
                navigate(`/play/${sessionId}?room=${roomId}`);
              })}
              icon={<Play className="h-5 w-5" aria-hidden />}
            >
              Start game
            </Button>
          )}
        </div>
        {!bothReady && (
          <p className="mt-3 text-sm text-muted font-semibold text-center" role="status">
            {activePlayers.length < 2
              ? 'Waiting for player two to join…'
              : 'Waiting for both players to be ready…'}
          </p>
        )}
        {isHost && bothReady && selectedVersion && (
          <p className="mt-3 text-sm text-mint font-extrabold text-center" role="status">Both ready — start when you are!</p>
        )}
      </Card>

      {/* Host-away recovery + room controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {!isHost && opponent?.isHost && Date.now() - new Date(opponent.lastSeenAt).getTime() > 90_000 && (
            <Button size="sm" variant="secondary" loading={busy === 'claim'} onClick={() => act('claim', () => api.claimHost(roomId!), 'You are now the host')} icon={<Crown className="h-3.5 w-3.5" aria-hidden />}>
              Host seems away — take over
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" loading={busy === 'leave'} onClick={() => act('leave', async () => {
            await api.leaveRoom(roomId!);
            navigate('/');
          })} icon={<LogOut className="h-3.5 w-3.5" aria-hidden />}>
            Leave room
          </Button>
          {isHost && (
            <Button size="sm" variant="danger" onClick={() => setConfirmClose(true)} icon={<ShieldAlert className="h-3.5 w-3.5" aria-hidden />}>
              Close room
            </Button>
          )}
        </div>
      </div>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} title="Close this room?">
        <p className="text-sm text-muted font-semibold">Both players will be returned home. Any game in progress ends.</p>
        <div className="mt-5 flex gap-3">
          <Button variant="danger" className="flex-1" loading={busy === 'close'} onClick={() => act('close', async () => {
            await api.closeRoom(roomId!);
            setConfirmClose(false);
            navigate('/');
          })}>
            Close room
          </Button>
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmClose(false)}>Keep playing</Button>
        </div>
      </Modal>

      {reportTarget && (
        <ReportModal
          open={!!reportTarget}
          onClose={() => setReportTarget(null)}
          targetType="player"
          targetId={reportTarget.id}
          targetLabel={reportTarget.nickname}
        />
      )}
    </div>
  );
}
