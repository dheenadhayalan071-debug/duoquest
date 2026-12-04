import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Copy, Flag, Home, RotateCcw, Sparkles, Trophy } from 'lucide-react';
import { ApiError, MODE_LABELS, type SessionRecap } from '@duoquest/game-schema';
import { Avatar, Badge, Button, Card, PageLoader } from '@/components/ui';
import { ReportModal } from '@/components/ReportModal';
import { useToast } from '@/components/Toast';
import { getApi } from '@/lib/api';
import { copyText } from '@/lib/utils';
import { track } from '@/lib/analytics';
import { formatAnswer } from '../games/format';

export default function Recap() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const [params] = useSearchParams();
  const roomId = params.get('room') ?? undefined;
  const navigate = useNavigate();
  const { push } = useToast();
  const api = getApi();
  const [busy, setBusy] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  const recapQuery = useQuery({
    queryKey: ['recap', sessionId],
    queryFn: () => api.getRecap(sessionId!),
    enabled: !!sessionId,
  });
  const recap = recapQuery.data;

  useEffect(() => {
    if (recap) track('game_completed', { mode: recap.mode, matches: recap.matchCount });
  }, [recap?.sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (recapQuery.isLoading) return <PageLoader label="Building your recap…" />;
  if (recapQuery.error || !recap) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <div className="text-4xl" aria-hidden>📜</div>
        <h1 className="mt-3 font-display text-2xl font-extrabold">Recap unavailable</h1>
        <p className="mt-2 text-sm text-muted font-semibold">This session may have expired or you're not a participant.</p>
        <Button className="mt-6" onClick={() => navigate('/')}>Back home</Button>
      </div>
    );
  }

  const sortedScores = [...recap.scores].sort((a, b) => b.total - a.total);
  const topScore = sortedScores[0]?.total ?? 0;
  const tied = sortedScores.length === 2 && sortedScores[0]!.total === sortedScores[1]!.total;
  const matchRate = recap.completedRounds > 0 ? Math.round((recap.matchCount / recap.completedRounds) * 100) : 0;

  const rematch = async () => {
    if (!roomId) return;
    setBusy('rematch');
    try {
      const { sessionId: newSession } = await api.startGame(roomId);
      track('rematch_started', { mode: recap.mode });
      navigate(`/play/${newSession}?room=${roomId}`);
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Could not start a rematch', 'error');
    } finally {
      setBusy(null);
    }
  };

  const shareRecap = async () => {
    // Share card: scores and match count only — never private answer text.
    const lines = [
      `DUOQUEST · ${recap.packTitle}`,
      `${recap.players.map((p) => p.nickname).join(' & ')} completed ${recap.completedRounds}/${recap.totalRounds} rounds`,
      `${recap.matchCount} matches (${matchRate}% sync) · playful results, not science ✨`,
    ];
    if (await copyText(lines.join('\n'))) push('Recap summary copied (no private answers)', 'success');
  };

  return (
    <div className="mx-auto max-w-3xl flex flex-col gap-5">
      <div className="text-center">
        <div className="text-5xl animate-float-y" aria-hidden>🏆</div>
        <h1 className="mt-2 font-display text-3xl font-extrabold">Session recap</h1>
        <p className="text-muted font-semibold">{MODE_LABELS[recap.mode]} · {recap.packTitle}</p>
        {recap.status !== 'completed' && <Badge tone="muted" className="mt-2">Ended early</Badge>}
      </div>

      {/* Podium */}
      <div className="grid gap-3 sm:grid-cols-2">
        {recap.players.map((p) => {
          const total = recap.scores.find((s) => s.playerId === p.id)?.total ?? 0;
          const isTop = total === topScore && topScore > 0;
          return (
            <Card key={p.id} className={isTop ? 'border-sunny ring-2 ring-sunny/40' : ''}>
              <div className="flex items-center gap-3">
                <Avatar avatarKey={p.avatarKey} seat={p.seat} size="lg" label={`${p.nickname} avatar`} />
                <div className="flex-1">
                  <p className="font-display text-lg font-extrabold">{p.nickname}</p>
                  <Badge tone={p.seat === 1 ? 'violet' : 'cyan'}>P{p.seat}</Badge>
                </div>
                <div className="text-right">
                  <p className="font-display text-3xl font-extrabold text-violet">{total}</p>
                  <p className="text-xs font-bold text-muted">points</p>
                </div>
              </div>
              {isTop && (
                <Badge tone="sunny" className="mt-3">
                  <Trophy className="h-3.5 w-3.5" aria-hidden /> {tied ? 'Perfectly tied!' : 'Top score'}
                </Badge>
              )}
            </Card>
          );
        })}
      </div>

      {/* Shared moments */}
      <Card className="bg-gradient-to-br from-violet/10 to-cyan/10">
        <div className="grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="font-display text-3xl font-extrabold">{recap.completedRounds}/{recap.totalRounds}</p>
            <p className="text-xs font-bold text-muted">rounds revealed</p>
          </div>
          <div>
            <p className="font-display text-3xl font-extrabold text-cyan">{recap.matchCount}</p>
            <p className="text-xs font-bold text-muted">matches</p>
          </div>
          <div>
            <p className="font-display text-3xl font-extrabold text-coral">{matchRate}%</p>
            <p className="text-xs font-bold text-muted">sync rate*</p>
          </div>
        </div>
        <p className="mt-3 text-center text-[0.7rem] text-muted font-semibold">
          *A playful game metric — never a compatibility or relationship assessment.
        </p>
      </Card>

      {recap.theoryResult && (
        <Card className="border-sunny/40 bg-sunny/10">
          <h2 className="font-display text-lg font-extrabold flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-sunny" aria-hidden /> Case solved
          </h2>
          <p className="mt-2 text-sm font-semibold leading-relaxed">{recap.theoryResult.solution}</p>
        </Card>
      )}

      {/* Round by round */}
      <section aria-labelledby="rounds-title">
        <h2 id="rounds-title" className="font-display text-xl font-extrabold mb-3">Round by round</h2>
        <div className="flex flex-col gap-3">
          {recap.rounds.map((r) => (
            <Card key={r.roundIndex} className="p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <p className="font-extrabold leading-snug">
                  <span className="text-muted mr-1.5">{r.roundIndex + 1}.</span>{r.prompt}
                </p>
                {r.status === 'revealed'
                  ? r.matched
                    ? <Badge tone="mint">Match</Badge>
                    : <Badge tone="cyan">Different</Badge>
                  : <Badge tone="muted">Skipped</Badge>}
              </div>
              {r.submissions.length > 0 && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {r.submissions.map((s) => {
                    const player = recap.players.find((p) => p.id === s.playerId);
                    return (
                      <div key={s.playerId} className="rounded-xl bg-surface px-3 py-2">
                        <p className="text-xs font-extrabold text-muted flex items-center gap-1.5">
                          <Avatar avatarKey={player?.avatarKey ?? 'spark'} seat={player?.seat} size="sm" label="" />
                          {player?.nickname ?? 'Player'}
                        </p>
                        <p className="mt-1 text-sm font-bold">
                          {formatAnswer(s.payload, { id: `r${r.roundIndex}`, type: r.type, prompt: r.prompt, options: r.options })}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          ))}
        </div>
      </section>

      {/* Actions */}
      <div className="flex flex-wrap justify-center gap-3">
        {roomId && (
          <Button loading={busy === 'rematch'} onClick={rematch} icon={<RotateCcw className="h-4 w-4" aria-hidden />}>
            Rematch
          </Button>
        )}
        <Button variant="secondary" onClick={shareRecap} icon={<Copy className="h-4 w-4" aria-hidden />}>
          Copy summary
        </Button>
        {roomId && (
          <Button variant="secondary" onClick={() => navigate(`/room/${roomId}`)} icon={<Sparkles className="h-4 w-4" aria-hidden />}>
            Back to lobby
          </Button>
        )}
        <Button variant="ghost" onClick={() => navigate('/')} icon={<Home className="h-4 w-4" aria-hidden />}>
          Home
        </Button>
        <Button variant="ghost" onClick={() => setReportOpen(true)} icon={<Flag className="h-4 w-4" aria-hidden />}>
          Report content
        </Button>
      </div>

      <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} targetType="pack" targetId={recap.packId} targetLabel="this game's content" />
    </div>
  );
}
