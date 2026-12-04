import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PACKS, computeUnlockedClues, payloadsMatch, scoreRound, totalsFromEvents,
  type PackSettings,
} from '../src';

const settings: PackSettings = {
  revealPolicy: 'both_submitted', allowEditBeforeLock: false, roundTimerSeconds: null,
  scoring: 'completion_plus_match',
};

describe('payloadsMatch', () => {
  it('matches identical choices', () => {
    expect(payloadsMatch({ choiceId: 'a' }, { choiceId: 'a' }, 'binary_choice')).toBe(true);
    expect(payloadsMatch({ choiceId: 'a' }, { choiceId: 'b' }, 'binary_choice')).toBe(false);
  });
  it('matches identical rankings only', () => {
    expect(payloadsMatch({ ranking: ['a', 'b'] }, { ranking: ['a', 'b'] }, 'ranked_choice')).toBe(true);
    expect(payloadsMatch({ ranking: ['a', 'b'] }, { ranking: ['b', 'a'] }, 'ranked_choice')).toBe(false);
  });
  it('matches sliders within tolerance 10', () => {
    expect(payloadsMatch({ value: 50 }, { value: 60 }, 'slider')).toBe(true);
    expect(payloadsMatch({ value: 50 }, { value: 61 }, 'slider')).toBe(false);
  });
  it('never matches free text', () => {
    expect(payloadsMatch({ text: 'same' }, { text: 'same' }, 'short_text')).toBe(false);
  });
});

describe('scoreRound', () => {
  const round = BUILTIN_PACKS[0].rounds[0]!;
  const subs = [
    { playerId: 'p1', payload: { choiceId: 'a' } },
    { playerId: 'p2', payload: { choiceId: 'a' } },
  ];

  it('awards completion + match bonus deterministically', () => {
    const events = scoreRound({ mode: 'choice_battle', settings, round, roundId: 'r1', submissions: subs });
    expect(events).toHaveLength(4);
    const totals = totalsFromEvents(events);
    expect(totals.get('p1')).toBe(15);
    expect(totals.get('p2')).toBe(15);
  });

  it('awards completion only when picks differ', () => {
    const events = scoreRound({
      mode: 'choice_battle', settings, round, roundId: 'r1',
      submissions: [subs[0]!, { playerId: 'p2', payload: { choiceId: 'b' } }],
    });
    expect(events).toHaveLength(2);
    expect(totalsFromEvents(events).get('p1')).toBe(10);
  });

  it('respects the completion-only profile', () => {
    const events = scoreRound({
      mode: 'choice_battle', settings: { ...settings, scoring: 'completion' }, round, roundId: 'r1', submissions: subs,
    });
    expect(events.every((e) => e.eventType === 'completion')).toBe(true);
  });

  it('scores mystery theory: correct + cooperative evidence bonus', () => {
    const mystery = BUILTIN_PACKS[1];
    const theory = mystery.rounds[mystery.rounds.length - 1]!;
    const clues = mystery.clues!.slice(0, 3);
    const events = scoreRound({
      mode: 'mystery_files', settings, round: theory, roundId: 'r4',
      submissions: [
        { playerId: 'p1', payload: { choiceId: theory.correctOptionId! } },
        { playerId: 'p2', payload: { choiceId: 't-silva' } },
      ],
      unlockedClues: clues,
    });
    const totals = totalsFromEvents(events);
    // p1: 10 completion + 25 correct + 6 evidence; p2: 10 + 6 evidence
    expect(totals.get('p1')).toBe(41);
    expect(totals.get('p2')).toBe(16);
  });

  it('gives no points for a missing submission', () => {
    const events = scoreRound({ mode: 'choice_battle', settings, round, roundId: 'r1', submissions: [subs[0]!] });
    expect(totalsFromEvents(events).get('p1')).toBe(10);
    expect(totalsFromEvents(events).has('p2')).toBe(false);
  });
});

describe('computeUnlockedClues', () => {
  const clues = BUILTIN_PACKS[1].clues!;
  it('always includes prerequisite-free clues', () => {
    const unlocked = computeUnlockedClues(clues, []);
    expect(unlocked.map((c) => c.id)).toContain('clue-case');
  });
  it('unlocks clues when a linked action was chosen by either player', () => {
    const unlocked = computeUnlockedClues(clues, [{ payload: { choiceId: 'act-workshop' } }]);
    expect(unlocked.map((c) => c.id)).toContain('clue-workshop');
    expect(unlocked.map((c) => c.id)).not.toContain('clue-silva');
  });
});
