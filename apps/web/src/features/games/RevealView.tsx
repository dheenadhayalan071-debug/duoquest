import { CheckCircle2, Sparkles, Split } from 'lucide-react';
import { payloadsMatch, type PlayerView, type RoundView, type RevealedSubmission, type RoomState } from '@duoquest/game-schema';
import { Avatar, Badge, Card } from '@/components/ui';
import { cn } from '@/lib/utils';
import { consequenceFor, formatAnswer } from './format';

export function RevealView({ state, round, submissions, players }: {
  state: RoomState;
  round: RoundView;
  submissions: RevealedSubmission[];
  players: PlayerView[];
}) {
  const spec = round.payload;
  const isTheory = spec.type === 'theory';
  const matched = submissions.length === 2 && payloadsMatch(submissions[0]!.payload, submissions[1]!.payload, spec.type);
  const allowMatch = state.room.settings.scoring === 'completion_plus_match';
  const correctId = state.theoryResult?.correctOptionId;

  return (
    <div className="flex flex-col gap-4 animate-pop-in">
      <div className="text-center" role="status" aria-live="polite">
        {isTheory ? (
          <Badge tone="sunny" className="text-sm px-4 py-1.5"><Sparkles className="h-4 w-4" aria-hidden /> The truth is revealed</Badge>
        ) : matched && allowMatch ? (
          <Badge tone="mint" className="text-sm px-4 py-1.5"><CheckCircle2 className="h-4 w-4" aria-hidden /> You matched! +5 bonus each</Badge>
        ) : (
          <Badge tone="cyan" className="text-sm px-4 py-1.5"><Split className="h-4 w-4" aria-hidden /> Different picks — that's the fun</Badge>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {players.filter((p) => !p.leftAt).map((player) => {
          const sub = submissions.find((s) => s.playerId === player.id);
          const isCorrect = isTheory && sub && 'choiceId' in sub.payload && sub.payload.choiceId === correctId;
          const consequence = sub ? consequenceFor(sub.payload, spec) : null;
          return (
            <Card key={player.id} className={cn('relative', isCorrect && 'border-mint ring-2 ring-mint/40')}>
              <div className="flex items-center gap-2.5 mb-3">
                <Avatar avatarKey={player.avatarKey} seat={player.seat} size="sm" label={`${player.nickname} avatar`} />
                <div>
                  <p className="font-extrabold leading-tight">{player.nickname}</p>
                  <Badge tone={player.seat === 1 ? 'violet' : 'cyan'} className="mt-0.5">P{player.seat}</Badge>
                </div>
                {isCorrect && <Badge tone="mint" className="ml-auto">Correct!</Badge>}
              </div>
              {sub ? (
                <>
                  <p className="font-display text-lg font-extrabold leading-snug">{formatAnswer(sub.payload, spec)}</p>
                  {consequence && <p className="mt-2 text-sm text-muted font-semibold italic">“{consequence}”</p>}
                </>
              ) : (
                <p className="text-sm text-muted font-bold italic">No answer before the reveal</p>
              )}
            </Card>
          );
        })}
      </div>

      {isTheory && state.theoryResult && (
        <Card className="bg-gradient-to-br from-sunny/15 to-coral/10 border-sunny/40">
          <h3 className="font-display text-lg font-extrabold flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-sunny" aria-hidden /> Case debrief
          </h3>
          <p className="mt-2 text-sm font-semibold leading-relaxed">{state.theoryResult.solution}</p>
        </Card>
      )}

      {spec.explanation && !isTheory && (
        <p className="text-center text-sm text-muted font-semibold">{spec.explanation}</p>
      )}
      <p className="text-center text-[0.7rem] text-muted/80 font-semibold">
        Playful game result — not a compatibility or psychological assessment.
      </p>
    </div>
  );
}
