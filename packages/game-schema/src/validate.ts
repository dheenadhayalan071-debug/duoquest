import { LIMITS } from './constants';
import { filterText } from './moderation';
import { packContentSchema, submissionPayloadSchema } from './schemas';
import type {
  PackContent, RoundSpec, SubmissionPayload, ValidationError, ValidationResult,
} from './types';

const CHOICE_TYPES = ['binary_choice', 'single_choice', 'ranked_choice', 'slider', 'short_text'];
const MYSTERY_TYPES = ['investigation', 'theory'];
const FUTURE_TYPES = ['single_choice', 'budget_allocation'];

function err(path: string, message: string): ValidationError {
  return { path, message };
}

/** Full pack validation: schema + cross-field rules + safety filter. */
export function validatePack(input: unknown): ValidationResult {
  const errors: ValidationError[] = [];
  const parsed = packContentSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(err(issue.path.join('.') || 'content', issue.message));
    }
    return { ok: false, errors };
  }
  const content = parsed.data as PackContent;

  if (new TextEncoder().encode(JSON.stringify(content)).length > LIMITS.maxPackBytes) {
    errors.push(err('content', `Pack is too large (max ${Math.round(LIMITS.maxPackBytes / 1024)} KB)`));
  }

  const allowedTypes =
    content.mode === 'choice_battle' ? CHOICE_TYPES
    : content.mode === 'mystery_files' ? MYSTERY_TYPES
    : FUTURE_TYPES;

  const roundIds = new Set<string>();
  const optionIdsByRound = new Map<string, Set<string>>();
  const allOptionIds = new Set<string>();

  content.rounds.forEach((round, i) => {
    const at = `rounds.${i}`;
    if (roundIds.has(round.id)) errors.push(err(`${at}.id`, `Duplicate round id "${round.id}"`));
    roundIds.add(round.id);

    if (!allowedTypes.includes(round.type)) {
      errors.push(err(`${at}.type`, `Type "${round.type}" is not valid for ${content.mode}`));
    }

    const needsOptions = !['slider', 'short_text'].includes(round.type);
    if (needsOptions) {
      const opts = round.options ?? [];
      if (opts.length < LIMITS.minOptions) {
        errors.push(err(`${at}.options`, `Provide at least ${LIMITS.minOptions} options`));
      }
      if (round.type === 'binary_choice' && opts.length !== 2) {
        errors.push(err(`${at}.options`, 'Binary choice needs exactly 2 options'));
      }
      const ids = new Set<string>();
      for (const o of opts) {
        if (ids.has(o.id)) errors.push(err(`${at}.options`, `Duplicate option id "${o.id}"`));
        ids.add(o.id);
        allOptionIds.add(o.id);
      }
      optionIdsByRound.set(round.id, ids);
    }

    if (round.type === 'slider') {
      const min = round.sliderMin ?? 0;
      const max = round.sliderMax ?? 100;
      if (min >= max) errors.push(err(`${at}.slider`, 'Slider min must be below max'));
    }

    if (round.type === 'budget_allocation') {
      if (!round.budget || round.budget <= 0) {
        errors.push(err(`${at}.budget`, 'Budget rounds need a positive budget'));
      }
      for (const o of round.options ?? []) {
        if (o.cost === undefined) {
          errors.push(err(`${at}.options.${o.id}.cost`, 'Budget options need a cost'));
        }
      }
    }

    if (round.type === 'theory') {
      if (i !== content.rounds.length - 1) {
        errors.push(err(`${at}`, 'The theory round must be the final round'));
      }
      if (!round.correctOptionId || !optionIdsByRound.get(round.id)?.has(round.correctOptionId)) {
        errors.push(err(`${at}.correctOptionId`, 'Theory needs a correct option id from its options'));
      }
    }

    for (const field of [round.prompt, round.explanation ?? '']) {
      if (field) {
        const f = filterText(field);
        if (!f.ok) errors.push(err(`${at}.prompt`, f.reason ?? 'Text not allowed'));
      }
    }
    for (const o of round.options ?? []) {
      const f = filterText(`${o.label} ${o.consequence ?? ''}`);
      if (!f.ok) errors.push(err(`${at}.options.${o.id}`, f.reason ?? 'Text not allowed'));
    }
  });

  if (content.mode === 'mystery_files') {
    if (!content.case) errors.push(err('case', 'Mystery packs need a case brief'));
    if (!content.solution) errors.push(err('solution', 'Mystery packs need a solution debrief'));
    const theories = content.rounds.filter((r) => r.type === 'theory');
    if (theories.length !== 1) errors.push(err('rounds', 'Mystery packs need exactly one theory round'));
    const clueIds = new Set<string>();
    for (const clue of content.clues ?? []) {
      if (clueIds.has(clue.id)) errors.push(err(`clues.${clue.id}`, 'Duplicate clue id'));
      clueIds.add(clue.id);
      for (const req of clue.requires) {
        if (!allOptionIds.has(req)) {
          errors.push(err(`clues.${clue.id}.requires`, `Unknown option id "${req}"`));
        }
      }
      const f = filterText(`${clue.title} ${clue.body}`);
      if (!f.ok) errors.push(err(`clues.${clue.id}`, f.reason ?? 'Text not allowed'));
    }
    if (content.case) {
      const f = filterText(content.case.synopsis);
      if (!f.ok) errors.push(err('case.synopsis', f.reason ?? 'Text not allowed'));
    }
    if (content.solution) {
      const f = filterText(content.solution);
      if (!f.ok) errors.push(err('solution', f.reason ?? 'Text not allowed'));
    }
  } else {
    if (content.case || content.clues || content.solution) {
      errors.push(err('content', 'Case, clues and solution are only valid for mystery_files'));
    }
    if (content.rounds.some((r) => r.correctOptionId)) {
      errors.push(err('rounds', 'correctOptionId is only valid on mystery theory rounds'));
    }
  }

  const titleFilter = filterText(`${content.title} ${content.description ?? ''}`);
  if (!titleFilter.ok) errors.push(err('title', titleFilter.reason ?? 'Text not allowed'));

  return { ok: errors.length === 0, errors };
}

/** Validate a submission against the round it answers. */
export function validateSubmission(payload: unknown, round: RoundSpec): ValidationResult {
  const errors: ValidationError[] = [];
  const parsed = submissionPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(err(issue.path.join('.') || 'payload', issue.message));
    }
    return { ok: false, errors };
  }
  const p = parsed.data as SubmissionPayload;
  const optionIds = new Set((round.options ?? []).map((o) => o.id));

  switch (round.type) {
    case 'binary_choice':
    case 'single_choice':
    case 'investigation':
    case 'theory': {
      if (!('choiceId' in p) || !optionIds.has(p.choiceId)) {
        errors.push(err('choiceId', 'Pick one of the available options'));
      }
      break;
    }
    case 'ranked_choice': {
      if (!('ranking' in p)) {
        errors.push(err('ranking', 'Rank all options'));
        break;
      }
      const seen = new Set(p.ranking);
      if (p.ranking.length !== optionIds.size || [...optionIds].some((id) => !seen.has(id))) {
        errors.push(err('ranking', 'Rank each option exactly once'));
      }
      break;
    }
    case 'slider': {
      const min = round.sliderMin ?? 0;
      const max = round.sliderMax ?? 100;
      if (!('value' in p) || p.value < min || p.value > max) {
        errors.push(err('value', `Choose a value between ${min} and ${max}`));
      }
      break;
    }
    case 'short_text': {
      if (!('text' in p)) {
        errors.push(err('text', 'Write a short answer'));
        break;
      }
      const f = filterText(p.text);
      if (!f.ok) errors.push(err('text', f.reason ?? 'Text not allowed'));
      break;
    }
    case 'budget_allocation': {
      if (!('allocations' in p)) {
        errors.push(err('allocations', 'Allocate your budget'));
        break;
      }
      const entries = Object.entries(p.allocations);
      let total = 0;
      for (const [id, amount] of entries) {
        if (!optionIds.has(id)) errors.push(err(`allocations.${id}`, 'Unknown option'));
        total += amount;
      }
      const budget = round.budget ?? 0;
      if (total > budget) errors.push(err('allocations', `Total exceeds the budget of ${budget}`));
      if (total <= 0) errors.push(err('allocations', 'Allocate at least one point'));
      break;
    }
    default:
      errors.push(err('type', 'Unsupported round type'));
  }
  return { ok: errors.length === 0, errors };
}

/** Strip secret fields from a round before it reaches a client. */
export function redactRound(round: RoundSpec): RoundSpec {
  const { correctOptionId: _secret, ...rest } = round;
  return rest;
}
