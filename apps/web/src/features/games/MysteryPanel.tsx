import { useState } from 'react';
import { BookOpen, ChevronDown, MapPin, Search, Users } from 'lucide-react';
import type { MysteryClue, RoomState } from '@duoquest/game-schema';
import { Badge, Card } from '@/components/ui';
import { cn } from '@/lib/utils';

/**
 * Case brief + evidence board. The client only ever receives clues the server
 * has unlocked; locked clue bodies never reach the browser (spec §4/§9).
 */
export function MysteryPanel({ state, caseBrief }: {
  state: RoomState;
  caseBrief: { synopsis: string; cast: { name: string; role: string }[]; locations: string[] } | null;
}) {
  const [open, setOpen] = useState(false);
  const clues = state.unlockedClues ?? [];

  return (
    <div className="flex flex-col gap-3">
      {caseBrief && (
        <Card className="bg-gradient-to-br from-ink/5 to-violet/10 p-0 overflow-hidden">
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="flex w-full items-center justify-between gap-3 px-5 py-4 min-h-[52px] text-left"
          >
            <span className="flex items-center gap-2 font-display font-extrabold">
              <BookOpen className="h-5 w-5 text-violet" aria-hidden /> Case brief
            </span>
            <ChevronDown className={cn('h-5 w-5 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
          {open && (
            <div className="px-5 pb-5 flex flex-col gap-3 animate-slide-up">
              <p className="text-sm font-semibold leading-relaxed">{caseBrief.synopsis}</p>
              {caseBrief.cast.length > 0 && (
                <div>
                  <p className="dq-label flex items-center gap-1.5"><Users className="h-3.5 w-3.5" aria-hidden /> Persons of interest</p>
                  <ul className="flex flex-col gap-1">
                    {caseBrief.cast.map((c) => (
                      <li key={c.name} className="text-sm font-semibold"><span className="font-extrabold">{c.name}</span> — {c.role}</li>
                    ))}
                  </ul>
                </div>
              )}
              {caseBrief.locations.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {caseBrief.locations.map((l) => (
                    <Badge key={l} tone="muted"><MapPin className="h-3 w-3" aria-hidden /> {l}</Badge>
                  ))}
                </div>
              )}
              <p className="text-[0.7rem] text-muted font-semibold">Everything in this case is fictional.</p>
            </div>
          )}
        </Card>
      )}

      <Card>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-display font-extrabold flex items-center gap-2">
            <Search className="h-5 w-5 text-cyan" aria-hidden /> Evidence board
          </h3>
          <Badge tone="cyan">{clues.length} clue{clues.length === 1 ? '' : 's'}</Badge>
        </div>
        {clues.length === 0 ? (
          <p className="text-sm text-muted font-semibold">Choose investigative actions to uncover clues. Different actions reveal different evidence — split up!</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {clues.map((clue: MysteryClue) => (
              <li key={clue.id} className="rounded-2xl border-2 border-cyan/30 bg-cyan/5 px-4 py-3 animate-pop-in">
                <p className="font-extrabold text-sm flex items-center gap-1.5">
                  <span aria-hidden>🔎</span> {clue.title}
                </p>
                <p className="mt-1 text-sm font-semibold text-muted leading-relaxed">{clue.body}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
