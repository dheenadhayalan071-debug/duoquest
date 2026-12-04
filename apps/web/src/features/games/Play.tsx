import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import confetti from 'canvas-confetti';
import { ArrowRight, Check, Flag, Hourglass, Lock, LogOut, Pause, Play as PlayIcon, RefreshCw, Timer } from 'lucide-react';
import { ApiError, MODE_LABELS, validateSubmission, type PlayerView, type SubmissionPayload } from '@duoquest/game-schema';
import { Avatar, Badge, Button, Card, PageLoader, ProgressBar } from '@/components/ui';
import { ReportModal } from '@/components/ReportModal';
import { useToast } from '@/components/Toast';
import { getApi } from '@/lib/api';
import { usePreferences } from '@/lib/preferences';
import { useRoomRealtime } from '@/lib/realtime';
import { formatCountdown, uuid } from '@/lib/utils';
import { track } from '@/lib/analytics';
import { RoundInput } from './inputs';
import { RevealView } from './RevealView';
import { MysteryPanel } from './MysteryPanel';
import { formatAnswer } from './format';

export default function Play() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const [params] = useSearchParams();
  const roomId = params.get('room') ?? undefined;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const { motionReduced } = usePreferences();
  const api = getApi();
  const { connection } = useRoomRealtime(roomId);

  const stateQuery = useQuery({
    queryKey: ['room', roomId],
    queryFn: () => api.getRoomState(roomId!),
    enabled: !!roomId,
  });
  const state = stateQuery.data;

  const [draft, setDraft] = useState<SubmissionPayload | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const idempotencyKey = useRef(uuid());
  const revealAttempted = useRef<string | null>(null);
  const celebratedRound = useRef<string | null>(null);
  const draftRound = useRef<string | null>(null);

  const round = state?.round ?? null;
  const me = state?.players.find((p) => p.isYou);
  const opponent = state?.players.find((p) => !p.isYou && !p.leftAt);
  const isHost = !!me?.isHost;

  // Server-time offset so countdowns never trust the device clock (spec §4).
  const serverOffset = useMemo(() => {
    if (!state?.serverTime) return 0;
    return new Date(state.serverTime).getTime() - Date.now();
  }, [state?.serverTime]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  // Reset draft + idempotency key when the round changes.
  useEffect(() => {
    if (round && draftRound.current !== round.id) {
      draftRound.current = round.id;
      idempotencyKey.current = uuid();
      revealAttempted.current = null;
      setDraft(state?.ownSubmission?.payload ?? null);
      track('round_viewed', { round_index: round.roundIndex, mode: state?.session?.mode });
    }
  }, [round, state?.ownSubmission, state?.session?.mode]);

  // Celebrate reveal once per round (respect reduced motion).
  useEffect(() => {
    if (round?.status === 'revealed' && celebratedRound.current !== round.id) {
      celebratedRound.current = round.id;
      track('round_revealed', { round_index: round.roundIndex });
      if (!motionReduced) {
        void confetti({ particleCount: 90, spread: 75, origin: { y: 0.7 }, colors: ['#8b5cf6', '#22c5eb', '#fb7185', '#facc15'] });
      }
    }
  }, [round, motionReduced]);

  // Deadline reached → request reveal (server validates; idempotent).
  useEffect(() => {
    if (!round || round.status !== 'active' || !round.deadlineAt) return;
    const remaining = new Date(round.deadlineAt).getTime() - (now + serverOffset);
    if (remaining <= 0 && revealAttempted.current !== round.id) {
      revealAttempted.current = round.id;
      api.revealRound(round.id).catch(() => {});
    }
  }, [round, now, serverOffset, api]);

  // Route guards: completed → recap; wrong session → correct one; closed → exit.
  useEffect(() => {
    if (!state) return;
    if (state.session && state.session.id !== sessionId) {
      if (state.session.status === 'completed') {
        navigate(`/recap/${state.session.id}?room=${state.room.id}`, { replace: true });
      } else {
        navigate(`/play/${state.session.id}?room=${state.room.id}`, { replace: true });
      }
      return;
    }
    if (state.session?.status === 'completed') {
      track('game_completed', { mode: state.session.mode });
      navigate(`/recap/${state.session.id}?room=${state.room.id}`, { replace: true });
    }
  }, [state, sessionId, navigate]);

  const submit = useCallback(async () => {
    if (!round || !draft || submitting) return;
    const validation = validateSubmission(draft, round.payload);
    if (!validation.ok) {
      push(validation.errors[0]?.message ?? 'Check your answer', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.submitRound(round.id, draft, idempotencyKey.current);
      track('answer_submitted', { round_index: round.roundIndex });
      if (result.revealed) {
        await queryClient.invalidateQueries({ queryKey: ['room', roomId] });
      } else {
        push('Answer locked in 🔒', 'success');
        await queryClient.invalidateQueries({ queryKey: ['room', roomId] });
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ALREADY_SUBMITTED') {
        await queryClient.invalidateQueries({ queryKey: ['room', roomId] });
      } else {
        // Recoverable failure: keep the draft so the player can retry.
        push(e instanceof ApiError ? e.message : 'Could not submit — your draft is saved', 'error');
      }
    } finally {
      setSubmitting(false);
    }
  }, [round, draft, submitting, api, push, queryClient, roomId]);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      await queryClient.invalidateQueries({ queryKey: ['room', roomId] });
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Something went wrong', 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!roomId) {
    return (
      <div className="py-16 text-center">
        <h1 className="font-display text-2xl font-extrabold">Missing room reference</h1>
        <Button className="mt-5" onClick={() => navigate('/')}>Back home</Button>
      </div>
    );
  }
  if (stateQuery.isLoading) return <PageLoader label="Syncing the game…" />;
  if (stateQuery.error || !state || !state.session || !round) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <div className="text-4xl" aria-hidden>📡</div>
        <h1 className="mt-3 font-display text-2xl font-extrabold">Can't load this game</h1>
        <p className="mt-2 text-sm text-muted font-semibold">
          {stateQuery.error instanceof ApiError ? stateQuery.error.message : 'The session may have ended.'}
        </p>
        <Button className="mt-6" onClick={() => navigate('/')}>Back home</Button>
      </div>
    );
  }

  if (['closed', 'expired'].includes(state.room.status)) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <div className="text-4xl" aria-hidden>👋</div>
        <h1 className="mt-3 font-display text-2xl font-extrabold">The room closed</h1>
        <p className="mt-2 text-sm text-muted font-semibold">Thanks for playing — your recap is saved if the game finished.</p>
        <Button className="mt-6" onClick={() => navigate('/')}>Back home</Button>
      </div>
    );
  }

  const session = state.session;
  const revealed = round.status === 'revealed';
  const locked = !!state.ownSubmission;
  const allowEdit = state.room.settings.allowEditBeforeLock;
  const canEdit = !revealed && (!locked || allowEdit);
  const remaining = round.deadlineAt ? new Date(round.deadlineAt).getTime() - (now + serverOffset) : null;
  const isLastRound = round.roundIndex >= session.totalRounds - 1;
  const players = state.players;

  return (
    <div className="mx-auto max-w-3xl flex flex-col gap-4">
      {connection !== 'connected' && (
        <div role="status" className="flex items-center gap-2 rounded-2xl bg-sunny/20 px-4 py-3 text-sm font-extrabold">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
          Reconnecting — your answers are safe on the server.
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-extrabold uppercase tracking-widest text-muted">{MODE_LABELS[session.mode]}</p>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold truncate">{session.packTitle}</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {remaining !== null && !revealed && (
            <Badge tone={remaining < 10_000 ? 'coral' : 'sunny'}>
              <Timer className="h-3.5 w-3.5" aria-hidden /> {formatCountdown(remaining)}
            </Badge>
          )}
          {isHost && session.status === 'active' && (
            <Button size="sm" variant="ghost" loading={busy === 'pause'} onClick={() => act('pause', () => api.pauseGame(session.id))} aria-label="Pause game" icon={<Pause className="h-4 w-4" aria-hidden />}>
              <span className="hidden sm:inline">Pause</span>
            </Button>
          )}
        </div>
      </div>

      <div>
        <div className="flex justify-between text-xs font-extrabold text-muted mb-1.5">
          <span>Round {round.roundIndex + 1} of {session.totalRounds}</span>
          <span>{revealed ? 'Revealed' : locked ? 'Answer locked' : 'Answer privately'}</span>
        </div>
        <ProgressBar value={round.roundIndex + (revealed ? 1 : 0)} max={session.totalRounds} />
      </div>

      {/* Scores */}
      <div className="flex gap-2">
        {players.filter((p) => !p.leftAt).map((p) => {
          const score = state.scores.find((s) => s.playerId === p.id)?.total ?? 0;
          return (
            <div key={p.id} className="flex flex-1 items-center gap-2 rounded-2xl border-2 border-line bg-card px-3 py-2">
              <Avatar avatarKey={p.avatarKey} seat={p.seat} size="sm" label={`${p.nickname} avatar`} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-extrabold leading-tight">{p.nickname}{p.isYou ? ' (you)' : ''}</p>
                <Badge tone={p.seat === 1 ? 'violet' : 'cyan'} className="mt-0.5">P{p.seat}</Badge>
              </div>
              <span className="font-display text-xl font-extrabold text-violet" aria-label={`${score} points`}>{score}</span>
            </div>
          );
        })}
      </div>

      {/* Paused overlay */}
      {session.status === 'paused' && (
        <Card className="text-center bg-sunny/10 border-sunny/40">
          <Pause className="mx-auto h-8 w-8 text-sunny" aria-hidden />
          <h2 className="mt-2 font-display text-xl font-extrabold">Game paused</h2>
          <p className="mt-1 text-sm text-muted font-semibold">Timers are frozen. {isHost ? 'Resume when you are both back.' : 'Waiting for the host to resume…'}</p>
          {isHost && (
            <Button className="mt-4" loading={busy === 'resume'} onClick={() => act('resume', () => api.resumeGame(session.id))} icon={<PlayIcon className="h-4 w-4" aria-hidden />}>
              Resume game
            </Button>
          )}
        </Card>
      )}

      {/* Mystery evidence board */}
      {session.mode === 'mystery_files' && <MysteryPanel state={state} caseBrief={state.caseBrief} />}

      {/* Round */}
      {session.status !== 'paused' && (
        <Card className="relative overflow-hidden">
          <div className="absolute right-0 top-0 h-24 w-24 rounded-full bg-violet/10 blur-2xl" aria-hidden />
          <p className="text-xs font-extrabold uppercase tracking-widest text-violet mb-2">
            {round.payload.type === 'theory' ? 'Final theory' : round.payload.type === 'investigation' ? 'Investigative action' : `Round ${round.roundIndex + 1}`}
          </p>
          <h2 className="font-display text-xl sm:text-2xl font-extrabold leading-snug">{round.payload.prompt}</h2>

          <div className="mt-5">
            {revealed ? (
              <RevealView state={state} round={round} submissions={state.revealedSubmissions ?? []} players={players} />
            ) : (
              <>
                <RoundInput round={round.payload} draft={draft} onChange={setDraft} disabled={submitting || (locked && !allowEdit)} />
                {locked && !allowEdit && (
                  <div className="mt-4 flex items-center gap-2 rounded-2xl bg-mint/15 px-4 py-3 text-sm font-extrabold" role="status">
                    <Lock className="h-4 w-4 text-mint" aria-hidden />
                    Locked in: {formatAnswer(state.ownSubmission!.payload, round.payload)}
                  </div>
                )}
                <div className="mt-5 flex flex-col gap-3">
                  {(!locked || allowEdit) && (
                    <Button size="lg" className="w-full" loading={submitting} disabled={!draft} onClick={submit} icon={<Check className="h-5 w-5" aria-hidden />}>
                      {locked && allowEdit ? 'Update my answer' : 'Lock in my answer'}
                    </Button>
                  )}
                  <div className="flex items-center justify-center gap-2 text-sm font-bold text-muted" role="status" aria-live="polite">
                    {state.opponentSubmitted ? (
                      <><Check className="h-4 w-4 text-mint" aria-hidden /> {opponent?.nickname ?? 'Player 2'} locked in — answer hidden until reveal</>
                    ) : (
                      <><Hourglass className="h-4 w-4 animate-pulse" aria-hidden /> {opponent?.nickname ?? 'Player 2'} is thinking…</>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </Card>
      )}

      {/* Next / recap controls */}
      {revealed && session.status === 'active' && (
        <div className="flex flex-col items-center gap-2">
          {isHost ? (
            <Button size="lg" className="w-full sm:w-auto" loading={busy === 'next'} onClick={() => act('next', () => api.advanceRound(session.id))} icon={<ArrowRight className="h-5 w-5" aria-hidden />}>
              {isLastRound ? 'Finish & see recap' : 'Next round'}
            </Button>
          ) : (
            <p className="text-sm font-bold text-muted" role="status">Waiting for the host to continue…</p>
          )}
        </div>
      )}

      {/* Footer controls */}
      <div className="flex items-center justify-between gap-2 pt-2">
        <Button size="sm" variant="ghost" onClick={() => setReportOpen(true)} icon={<Flag className="h-3.5 w-3.5" aria-hidden />}>
          Report
        </Button>
        <Button size="sm" variant="ghost" loading={busy === 'leave'} onClick={() => act('leave', async () => {
          await api.leaveRoom(roomId);
          navigate('/');
        })} icon={<LogOut className="h-3.5 w-3.5" aria-hidden />}>
          Leave game
        </Button>
      </div>

      {opponent && (
        <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} targetType="player" targetId={opponent.id} targetLabel={opponent.nickname} />
      )}
    </div>
  );
}
