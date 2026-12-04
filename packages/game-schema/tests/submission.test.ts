import { describe, expect, it } from 'vitest';
import { BUILTIN_PACKS, filterNickname, redactRound, validateSubmission, type RoundSpec } from '../src';

const choice = BUILTIN_PACKS[0].rounds[0]!;
const ranked = BUILTIN_PACKS[0].rounds.find((r) => r.type === 'ranked_choice')!;
const slider = BUILTIN_PACKS[0].rounds.find((r) => r.type === 'slider')!;
const budget = BUILTIN_PACKS[2].rounds.find((r) => r.type === 'budget_allocation')!;

describe('validateSubmission', () => {
  it('accepts valid choices and rejects unknown options', () => {
    expect(validateSubmission({ choiceId: 'a' }, choice).ok).toBe(true);
    expect(validateSubmission({ choiceId: 'zzz' }, choice).ok).toBe(false);
    expect(validateSubmission({ ranking: ['a', 'b'] }, choice).ok).toBe(false);
  });

  it('requires a full permutation for rankings', () => {
    expect(validateSubmission({ ranking: ['a', 'b', 'c'] }, ranked).ok).toBe(true);
    expect(validateSubmission({ ranking: ['a', 'b'] }, ranked).ok).toBe(false);
    expect(validateSubmission({ ranking: ['a', 'a', 'b'] }, ranked).ok).toBe(false);
  });

  it('enforces slider bounds', () => {
    expect(validateSubmission({ value: 50 }, slider).ok).toBe(true);
    expect(validateSubmission({ value: 101 }, slider).ok).toBe(false);
    expect(validateSubmission({ value: -1 }, slider).ok).toBe(false);
  });

  it('enforces budget totals and known options', () => {
    expect(validateSubmission({ allocations: { food: 4, sights: 3, comfort: 3 } }, budget).ok).toBe(true);
    expect(validateSubmission({ allocations: { food: 11 } }, budget).ok).toBe(false);
    expect(validateSubmission({ allocations: { ghost: 5 } }, budget).ok).toBe(false);
    expect(validateSubmission({ allocations: {} }, budget).ok).toBe(false);
  });

  it('filters short text', () => {
    const textRound: RoundSpec = { id: 't', type: 'short_text', prompt: 'Say something' };
    expect(validateSubmission({ text: 'A lovely answer' }, textRound).ok).toBe(true);
    expect(validateSubmission({ text: '<img src=x>' }, textRound).ok).toBe(false);
    expect(validateSubmission({ text: 'x'.repeat(201) }, textRound).ok).toBe(false);
  });
});

describe('redactRound', () => {
  it('strips the secret correctOptionId', () => {
    const theory = BUILTIN_PACKS[1].rounds.find((r) => r.type === 'theory')!;
    const redacted = redactRound(theory);
    expect(redacted.correctOptionId).toBeUndefined();
    expect(redacted.prompt).toBe(theory.prompt);
  });
});

describe('filterNickname', () => {
  it('blocks abusive terms but allows normal names', () => {
    expect(filterNickname('FriendlyFox').ok).toBe(true);
    expect(filterNickname('fuck').ok).toBe(false);
    expect(filterNickname('Fag123').ok).toBe(false);
    expect(filterNickname('Scunthorpe').ok).toBe(true);
  });
});
