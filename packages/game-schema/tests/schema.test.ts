import { describe, expect, it } from 'vitest';
import { BUILTIN_PACKS, blankPack, nicknameSchema, validatePack } from '../src';

describe('nicknameSchema', () => {
  it('accepts friendly nicknames', () => {
    expect(nicknameSchema.safeParse('CosmicFox').success).toBe(true);
    expect(nicknameSchema.safeParse('Ana Maria').success).toBe(true);
    expect(nicknameSchema.safeParse('ரவி').success).toBe(true);
  });
  it('rejects too short, too long and markup', () => {
    expect(nicknameSchema.safeParse('A').success).toBe(false);
    expect(nicknameSchema.safeParse('x'.repeat(25)).success).toBe(false);
    expect(nicknameSchema.safeParse('<script>').success).toBe(false);
  });
});

describe('validatePack', () => {
  it('accepts every built-in pack', () => {
    for (const pack of BUILTIN_PACKS) {
      const result = validatePack(pack);
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
    }
  });

  it('accepts every blank studio template', () => {
    for (const mode of ['choice_battle', 'mystery_files', 'future_simulator'] as const) {
      const result = validatePack(blankPack(mode));
      expect(result.ok, `${mode}: ${JSON.stringify(result.errors)}`).toBe(true);
    }
  });

  it('rejects unknown fields (strict schema)', () => {
    const pack = { ...BUILTIN_PACKS[0], bonus: true };
    expect(validatePack(pack).ok).toBe(false);
  });

  it('rejects mode/type mismatches', () => {
    const pack = structuredClone(BUILTIN_PACKS[0]);
    pack.rounds[0]!.type = 'investigation';
    const result = validatePack(pack);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.message.includes('not valid for'))).toBe(true);
  });

  it('requires the theory round to be last and have a valid correct option', () => {
    const pack = structuredClone(BUILTIN_PACKS[1]);
    const theory = pack.rounds.pop()!;
    pack.rounds.unshift(theory);
    expect(validatePack(pack).ok).toBe(false);

    const pack2 = structuredClone(BUILTIN_PACKS[1]);
    pack2.rounds[pack2.rounds.length - 1]!.correctOptionId = 'nope';
    expect(validatePack(pack2).ok).toBe(false);
  });

  it('rejects HTML and duplicate ids', () => {
    const pack = structuredClone(BUILTIN_PACKS[0]);
    pack.rounds[0]!.prompt = 'Click <b>here</b>';
    expect(validatePack(pack).ok).toBe(false);

    const pack2 = structuredClone(BUILTIN_PACKS[0]);
    pack2.rounds[1]!.id = pack2.rounds[0]!.id;
    expect(validatePack(pack2).ok).toBe(false);
  });

  it('rejects clue prerequisites that reference unknown options', () => {
    const pack = structuredClone(BUILTIN_PACKS[1]);
    pack.clues![0]!.requires = ['ghost-action'];
    expect(validatePack(pack).ok).toBe(false);
  });

  it('rejects packs over the round limit', () => {
    const pack = structuredClone(BUILTIN_PACKS[0]);
    pack.rounds = Array.from({ length: 31 }, (_, i) => ({
      ...pack.rounds[0]!, id: `r-${i}`,
    }));
    expect(validatePack(pack).ok).toBe(false);
  });

  it('rejects packs over the byte-size cap', () => {
    const pack = structuredClone(BUILTIN_PACKS[0]);
    pack.rounds = Array.from({ length: 30 }, (_, i) => ({
      id: `r-${i}`, type: 'single_choice' as const, prompt: 'y'.repeat(280),
      explanation: 'z'.repeat(280),
      options: Array.from({ length: 6 }, (_, j) => ({
        id: `o-${j}`, label: 'x'.repeat(120), consequence: 'c'.repeat(200),
      })),
    }));
    expect(validatePack(pack).ok).toBe(false);
  });
});
