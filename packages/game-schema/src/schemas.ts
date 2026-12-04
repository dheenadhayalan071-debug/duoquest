import { z } from 'zod';
import { LIMITS, MODES } from './constants';

/** Strict, versioned content contract (spec §11). Unknown fields are rejected. */

export const nicknameSchema = z
  .string()
  .trim()
  .min(LIMITS.nicknameMin, `Nickname must be at least ${LIMITS.nicknameMin} characters`)
  .max(LIMITS.nicknameMax, `Nickname must be at most ${LIMITS.nicknameMax} characters`)
  // \p{M} allows combining vowel signs (e.g. Tamil, Devanagari) in nicknames.
  .regex(/^[\p{L}\p{M}\p{N} _.'-]+$/u, 'Use letters, numbers, spaces, dots, dashes or apostrophes');

export const idSchema = z
  .string()
  .min(1)
  .max(48)
  .regex(/^[a-zA-Z0-9_-]+$/, 'Ids may contain letters, numbers, dashes and underscores');

const safeText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[<>]/.test(s), 'HTML is not allowed in content')
    // eslint-disable-next-line no-control-regex
    .refine((s) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s), 'Control characters are not allowed');

export const packSettingsSchema = z
  .object({
    revealPolicy: z.enum(['both_submitted', 'deadline']),
    allowEditBeforeLock: z.boolean(),
    roundTimerSeconds: z
      .number()
      .int()
      .min(LIMITS.timerMinSeconds)
      .max(LIMITS.timerMaxSeconds)
      .nullable(),
    scoring: z.enum(['completion', 'completion_plus_match']),
  })
  .strict();

export const roundOptionSchema = z
  .object({
    id: idSchema,
    label: safeText(LIMITS.optionLabelMax),
    cost: z.number().int().min(0).max(1000).optional(),
    consequence: safeText(LIMITS.consequenceMax).optional(),
  })
  .strict();

export const roundSpecSchema = z
  .object({
    id: idSchema,
    type: z.enum([
      'binary_choice', 'single_choice', 'ranked_choice', 'slider', 'short_text',
      'investigation', 'theory', 'budget_allocation',
    ]),
    prompt: safeText(LIMITS.promptMax),
    options: z.array(roundOptionSchema).min(1).max(LIMITS.maxOptions).optional(),
    explanation: safeText(LIMITS.explanationMax).optional(),
    sliderMin: z.number().int().min(0).max(1000).optional(),
    sliderMax: z.number().int().min(0).max(1000).optional(),
    sliderLabels: z.tuple([safeText(60), safeText(60)]).optional(),
    budget: z.number().int().min(1).max(1000).optional(),
    correctOptionId: idSchema.optional(),
  })
  .strict();

export const mysteryClueSchema = z
  .object({
    id: idSchema,
    title: safeText(80),
    body: safeText(LIMITS.clueBodyMax),
    requires: z.array(idSchema).max(8),
  })
  .strict();

export const mysteryCaseSchema = z
  .object({
    synopsis: safeText(LIMITS.synopsisMax),
    cast: z
      .array(z.object({ name: safeText(60), role: safeText(120) }).strict())
      .max(8),
    locations: z.array(safeText(80)).max(8),
  })
  .strict();

export const packContentSchema = z
  .object({
    schemaVersion: z.literal(1),
    mode: z.enum(MODES),
    title: safeText(LIMITS.packTitleMax).refine(
      (s) => s.length >= LIMITS.packTitleMin,
      `Title must be at least ${LIMITS.packTitleMin} characters`,
    ),
    description: safeText(LIMITS.packDescriptionMax).optional(),
    settings: packSettingsSchema,
    rounds: z.array(roundSpecSchema).min(LIMITS.minRounds).max(LIMITS.maxRounds),
    case: mysteryCaseSchema.optional(),
    clues: z.array(mysteryClueSchema).max(LIMITS.maxClues).optional(),
    solution: safeText(LIMITS.solutionMax).optional(),
  })
  .strict();

export const submissionPayloadSchema = z.union([
  z.object({ choiceId: idSchema }).strict(),
  z.object({ ranking: z.array(idSchema).min(2).max(LIMITS.maxOptions) }).strict(),
  z.object({ value: z.number().int().min(0).max(1000) }).strict(),
  z.object({ text: safeText(LIMITS.shortTextMax) }).strict(),
  z.object({ allocations: z.record(idSchema, z.number().int().min(0).max(1000)) }).strict(),
]);

export const roomSettingsSchema = packSettingsSchema;

export const createRoomInputSchema = z
  .object({
    nickname: nicknameSchema,
    avatarKey: z.string().max(24).optional(),
    title: z.string().trim().max(80).optional(),
    settings: packSettingsSchema.partial().optional(),
  })
  .strict();

export type PackContentInput = z.infer<typeof packContentSchema>;
export type SubmissionPayloadInput = z.infer<typeof submissionPayloadSchema>;
