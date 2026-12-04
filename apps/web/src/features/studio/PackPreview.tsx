import { useMemo, useState } from 'react';
import { ArrowRight, Eye, RotateCcw } from 'lucide-react';
import { computeUnlockedClues, type PackContent, type SubmissionPayload } from '@duoquest/game-schema';
import { Badge, Button, Card, ProgressBar } from '@/components/ui';
import { RoundInput } from '../games/inputs';
import { formatAnswer } from '../games/format';

/**
 * Local, single-player preview of a pack. No server calls, no scoring writes —
 * purely a creator walkthrough of prompts, inputs, clues and reveals.
 */
export function PackPreview({ content }: { content: PackContent }) {
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<SubmissionPayload | null>(null);
  const [answers, setAnswers] = useState<{ roundIndex: number; payload: SubmissionPayload }[]>([]);
  const [revealed, setRevealed] = useState(false);

  const round = content.rounds[index];
  const unlocked = useMemo(() => {
    if (content.mode !== 'mystery_files') return [];
    return computeUnlockedClues(content.clues ?? [], answers.map((a) => ({ payload: a.payload })));
  }, [content, answers]);

  if (!round) return null;
  const isLast = index >= content.rounds.length - 1;

  const reveal = () => {
    if (!draft) return;
    setAnswers((a) => [...a.filter((x) => x.roundIndex !== index), { roundIndex: index, payload: draft }]);
    setRevealed(true);
  };
  const next = () => {
    setRevealed(false);
    setDraft(null);
    setIndex((i) => Math.min(i + 1, content.rounds.length - 1));
  };
  const restart = () => {
    setIndex(0); setDraft(null); setAnswers([]); setRevealed(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="bg-cyan/10 border-cyan/30">
        <p className="flex items-center gap-2 text-sm font-extrabold">
          <Eye className="h-4 w-4 text-cyan" aria-hidden /> Preview mode — answers stay on this device. Nothing is saved or shared.
        </p>
      </Card>

      <div>
        <div className="flex justify-between text-xs font-extrabold text-muted mb-1.5">
          <span>Round {index + 1} of {content.rounds.length}</span>
          <span>{content.title}</span>
        </div>
        <ProgressBar value={index + (revealed ? 1 : 0)} max={content.rounds.length} />
      </div>

      {content.mode === 'mystery_files' && content.case && (
        <Card>
          <h3 className="font-display font-extrabold mb-1">Case brief</h3>
          <p className="text-sm font-semibold text-muted">{content.case.synopsis}</p>
          {unlocked.length > 0 && (
            <div className="mt-3 flex flex-col gap-2">
              <p className="dq-label">Evidence unlocked ({unlocked.length})</p>
              {unlocked.map((c) => (
                <div key={c.id} className="rounded-xl bg-cyan/10 px-3 py-2">
                  <p className="text-sm font-extrabold">🔎 {c.title}</p>
                  <p className="text-xs font-semibold text-muted">{c.body}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card>
        <h2 className="font-display text-xl font-extrabold leading-snug">{round.prompt}</h2>
        <div className="mt-4">
          {revealed ? (
            <div className="flex flex-col gap-3 animate-pop-in">
              <Badge tone="mint">Your answer</Badge>
              <p className="font-display text-lg font-extrabold">{formatAnswer(answers.find((a) => a.roundIndex === index)?.payload ?? draft!, round)}</p>
              {round.type === 'theory' && round.correctOptionId && (
                <p className="text-sm font-bold">
                  Correct answer: <span className="text-mint">{round.options?.find((o) => o.id === round.correctOptionId)?.label}</span>
                </p>
              )}
              {round.type === 'theory' && content.solution && (
                <p className="text-sm font-semibold text-muted">{content.solution}</p>
              )}
              {round.explanation && <p className="text-sm font-semibold text-muted">{round.explanation}</p>}
            </div>
          ) : (
            <RoundInput round={round} draft={draft} onChange={setDraft} />
          )}
        </div>
      </Card>

      <div className="flex justify-center gap-3">
        {revealed ? (
          isLast ? (
            <Button onClick={restart} icon={<RotateCcw className="h-4 w-4" aria-hidden />}>Restart preview</Button>
          ) : (
            <Button onClick={next} icon={<ArrowRight className="h-4 w-4" aria-hidden />}>Next round</Button>
          )
        ) : (
          <Button disabled={!draft} onClick={reveal}>Reveal (preview)</Button>
        )}
      </div>
    </div>
  );
}
