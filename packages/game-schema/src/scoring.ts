import { LIMITS, POINTS, type GameMode } from './constants';
import type {
  MysteryClue, PackSettings, RoundSpec, SubmissionPayload,
} from './types';

/**
 * Deterministic scoring. The SQL backend implements the identical rules and is
 * authoritative; this mirror powers the demo engine, previews and unit tests.
 * Shared test vectors keep the two implementations honest.
 */

export interface ScoreEvent {
  playerId: string;
  eventType: 'completion' | 'match_bonus' | 'theory_correct' | 'evidence_bonus';
  pointsDelta: number;
  sourceRoundId: string;
}

export function getChoiceId(p: SubmissionPayload): string | null {
  return 'choiceId' in p ? p.choiceId : null;
}

/** Playful "match" heuristic — never a compatibility assessment. */
export function payloadsMatch(a: SubmissionPayload, b: SubmissionPayload, roundType: string): boolean {
  if ('choiceId' in a && 'choiceId' in b) {
    if (['binary_choice', 'single_choice', 'investigation', 'theory'].includes(roundType)) {
      return a.choiceId === b.choiceId;
    }
    return false;
  }
  if ('ranking' in a && 'ranking' in b) {
    return a.ranking.length === b.ranking.length && a.ranking.every((v, i) => v === b.ranking[i]);
  }
  if ('value' in a && 'value' in b) {
    return Math.abs(a.value - b.value) <= LIMITS.sliderMatchTolerance;
  }
  return false;
}

export interface RoundScoreInput {
  mode: GameMode;
  settings: PackSettings;
  round: RoundSpec;
  roundId: string;
  submissions: { playerId: string; payload: SubmissionPayload }[];
  /** mystery: clues unlocked at the time of the theory reveal */
  unlockedClues?: MysteryClue[];
}

export function scoreRound(input: RoundScoreInput): ScoreEvent[] {
  const { mode, settings, round, roundId, submissions } = input;
  const events: ScoreEvent[] = [];
  const allowMatch = settings.scoring === 'completion_plus_match';

  for (const sub of submissions) {
    events.push({
      playerId: sub.playerId,
      eventType: 'completion',
      pointsDelta: POINTS.completion,
      sourceRoundId: roundId,
    });
  }

  if (mode === 'mystery_files') {
    if (round.type === 'theory' && round.correctOptionId) {
      const correct = submissions.filter((s) => getChoiceId(s.payload) === round.correctOptionId);
      for (const sub of correct) {
        events.push({
          playerId: sub.playerId,
          eventType: 'theory_correct',
          pointsDelta: POINTS.theoryCorrect,
          sourceRoundId: roundId,
        });
      }
      const clueCount = input.unlockedClues?.length ?? 0;
      if (clueCount > 0) {
        // Cooperative evidence bonus: both detectives share the coverage reward.
        for (const sub of submissions) {
          events.push({
            playerId: sub.playerId,
            eventType: 'evidence_bonus',
            pointsDelta: POINTS.evidencePerClue * clueCount,
            sourceRoundId: roundId,
          });
        }
      }
    }
    return events;
  }

  if (allowMatch && submissions.length === 2) {
    const [a, b] = submissions;
    if (a && b && payloadsMatch(a.payload, b.payload, round.type)) {
      for (const sub of submissions) {
        events.push({
          playerId: sub.playerId,
          eventType: 'match_bonus',
          pointsDelta: POINTS.matchBonus,
          sourceRoundId: roundId,
        });
      }
    }
  }
  return events;
}

/** Clues whose prerequisites are satisfied by any accepted choice in the session. */
export function computeUnlockedClues(
  clues: MysteryClue[],
  submissions: { payload: SubmissionPayload }[],
): MysteryClue[] {
  const chosen = new Set<string>();
  for (const s of submissions) {
    const id = getChoiceId(s.payload);
    if (id) chosen.add(id);
  }
  return clues.filter((c) => c.requires.length === 0 || c.requires.some((r) => chosen.has(r)));
}

export function totalsFromEvents(events: ScoreEvent[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const e of events) {
    totals.set(e.playerId, (totals.get(e.playerId) ?? 0) + e.pointsDelta);
  }
  return totals;
}
