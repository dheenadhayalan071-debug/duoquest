import type { PackContent } from '../types';

/**
 * Curated built-in packs. Seeded into Supabase as system packs (public,
 * published, immutable versions) and bundled with the demo engine.
 * All content is fictional, playful and teen-safe.
 */

export const choiceBattlePack: PackContent = {
  schemaVersion: 1,
  mode: 'choice_battle',
  title: 'Impossible Choices: Starter',
  description: 'Ten playful either-or dilemmas. Answer privately, reveal together.',
  settings: {
    revealPolicy: 'both_submitted',
    allowEditBeforeLock: false,
    roundTimerSeconds: null,
    scoring: 'completion_plus_match',
  },
  rounds: [
    {
      id: 'cb-1', type: 'binary_choice',
      prompt: 'A free weekend appears. What do you do?',
      options: [
        { id: 'a', label: 'Explore a new city' },
        { id: 'b', label: 'Relax by the sea' },
      ],
      explanation: 'Adventurer or relaxer? Compare your picks after the reveal.',
    },
    {
      id: 'cb-2', type: 'binary_choice',
      prompt: 'Your superpower for one day:',
      options: [
        { id: 'a', label: 'Fly anywhere instantly' },
        { id: 'b', label: 'Pause time for a nap' },
      ],
    },
    {
      id: 'cb-3', type: 'single_choice',
      prompt: 'Pick the meal you would eat forever:',
      options: [
        { id: 'a', label: 'Street-food tacos' },
        { id: 'b', label: 'Cozy ramen bowl' },
        { id: 'c', label: 'Wood-fired pizza' },
        { id: 'd', label: 'Grandma-style curry' },
      ],
    },
    {
      id: 'cb-4', type: 'slider',
      prompt: 'How spontaneous are you? 0 = plan everything, 100 = pure chaos.',
      sliderMin: 0, sliderMax: 100,
      sliderLabels: ['Planner', 'Chaos'],
      explanation: 'Within 10 points counts as a match.',
    },
    {
      id: 'cb-5', type: 'binary_choice',
      prompt: 'Ideal movie night:',
      options: [
        { id: 'a', label: 'Packed cinema, big screen' },
        { id: 'b', label: 'Blanket fort at home' },
      ],
    },
    {
      id: 'cb-6', type: 'ranked_choice',
      prompt: 'Rank these dream pets from most to least wanted:',
      options: [
        { id: 'a', label: 'Sleepy cat' },
        { id: 'b', label: 'Goofy dog' },
        { id: 'c', label: 'Chatty parrot' },
      ],
      explanation: 'Identical rankings earn a match bonus.',
    },
    {
      id: 'cb-7', type: 'single_choice',
      prompt: 'You can only keep one app forever:',
      options: [
        { id: 'a', label: 'Maps' },
        { id: 'b', label: 'Music' },
        { id: 'c', label: 'Camera' },
        { id: 'd', label: 'Notes' },
      ],
    },
    {
      id: 'cb-8', type: 'binary_choice',
      prompt: 'Time travel destination:',
      options: [
        { id: 'a', label: '100 years into the past' },
        { id: 'b', label: '100 years into the future' },
      ],
    },
    {
      id: 'cb-9', type: 'slider',
      prompt: 'Morning person or night owl? 0 = sunrise, 100 = midnight.',
      sliderMin: 0, sliderMax: 100,
      sliderLabels: ['Sunrise', 'Midnight'],
    },
    {
      id: 'cb-10', type: 'binary_choice',
      prompt: 'The last slice of cake is yours. You:',
      options: [
        { id: 'a', label: 'Eat it proudly' },
        { id: 'b', label: 'Split it in half' },
      ],
      explanation: 'No wrong answers — only delicious ones.',
    },
  ],
};

export const mysteryFilesPack: PackContent = {
  schemaVersion: 1,
  mode: 'mystery_files',
  title: 'The Vanished Violin',
  description: 'A cooperative case: the star violin disappeared before the gala. Find it.',
  settings: {
    revealPolicy: 'both_submitted',
    allowEditBeforeLock: false,
    roundTimerSeconds: null,
    scoring: 'completion_plus_match',
  },
  case: {
    synopsis:
      'At the Moonlight Conservatory, the priceless Aurora violin vanished from its locked display case an hour before the winter gala. No alarms sounded, no windows broke. The case was opened with a key — and only three people have keys. Interview, inspect and deduce together. Everything here is fictional.',
    cast: [
      { name: 'Maestro Silva', role: 'Conductor — holds the master key' },
      { name: 'Pip', role: 'Stagehand — holds the storage key' },
      { name: 'Dr. Frost', role: 'Restorer — holds the workshop key' },
    ],
    locations: ['Grand Hall', 'Backstage Storage', 'Restoration Workshop'],
  },
  clues: [
    {
      id: 'clue-case', title: 'The display case',
      body: 'The lock is untouched — no scratches, no force. Whoever opened it used a key and closed it gently.',
      requires: [],
    },
    {
      id: 'clue-roster', title: 'Key roster',
      body: 'Three keys exist: master (Silva), storage (Pip), workshop (Frost). The display case accepts the master key only.',
      requires: ['act-keys'],
    },
    {
      id: 'clue-silva', title: "Silva's rehearsal",
      body: 'Silva rehearsed on stage until 7pm with twenty witnesses. The violin vanished at 7:15pm. His key never left his pocket — the stage manager watched it the whole time.',
      requires: ['act-silva'],
    },
    {
      id: 'clue-workshop', title: 'Workshop log',
      body: 'Dr. Frost signed the violin OUT at 6:50pm for a humidity check, and signed it back IN at 7:05pm. The return signature is smudged — written in a hurry.',
      requires: ['act-workshop'],
    },
    {
      id: 'clue-glitter', title: 'Silver glitter',
      body: 'A trail of silver stage glitter leads from the workshop to the display case. Only one prop box uses silver glitter: the gala finale confetti, stored in the workshop.',
      requires: ['act-hall'],
    },
    {
      id: 'clue-note', title: 'A folded note',
      body: 'Behind the case: a note reading "It sings better in the dark. Back before the applause." The handwriting matches the workshop log.',
      requires: ['act-note'],
    },
    {
      id: 'clue-polish', title: 'Fresh polish',
      body: 'The violin case smells of fresh cedar polish — the same polish Dr. Frost uses. Someone handled the violin very recently with polished gloves.',
      requires: ['act-storage'],
    },
  ],
  rounds: [
    {
      id: 'm-1', type: 'investigation',
      prompt: 'First move, detectives. Where do you start?',
      options: [
        { id: 'act-hall', label: 'Inspect the Grand Hall display case' },
        { id: 'act-keys', label: 'Request the key roster from security' },
      ],
      explanation: 'Different actions unlock different clues — you can split up.',
    },
    {
      id: 'm-2', type: 'investigation',
      prompt: 'Follow a lead:',
      options: [
        { id: 'act-silva', label: 'Check Maestro Silva’s rehearsal alibi' },
        { id: 'act-workshop', label: 'Read the restoration workshop log' },
      ],
    },
    {
      id: 'm-3', type: 'investigation',
      prompt: 'One more sweep before your theory:',
      options: [
        { id: 'act-storage', label: 'Search backstage storage' },
        { id: 'act-note', label: 'Look behind the display case' },
      ],
    },
    {
      id: 'm-4', type: 'theory',
      prompt: 'Who took the Aurora violin — and why?',
      options: [
        { id: 't-silva', label: 'Silva staged a publicity stunt' },
        { id: 't-frost', label: 'Dr. Frost hid it for a secret midnight repair' },
        { id: 't-pip', label: 'Pip moved it to storage by mistake' },
      ],
      correctOptionId: 't-frost',
      explanation: 'Weigh the key roster, the smudged log and the glitter trail.',
    },
  ],
  solution:
    'Dr. Frost discovered a hairline crack in the violin’s bridge during the humidity check. Afraid the gala would be cancelled, she quietly moved it to the workshop for a secret repair, leaving the note "It sings better in the dark." The smudged return signature, cedar polish and silver glitter from the workshop prop box give her away. The violin is safe — and back on stage just before the applause. Case closed!',
};

export const futureSimulatorPack: PackContent = {
  schemaVersion: 1,
  mode: 'future_simulator',
  title: 'The 48-Hour Dream Trip',
  description: 'Plan a fictional getaway together. Choices have playful consequences.',
  settings: {
    revealPolicy: 'both_submitted',
    allowEditBeforeLock: false,
    roundTimerSeconds: null,
    scoring: 'completion_plus_match',
  },
  rounds: [
    {
      id: 'f-1', type: 'single_choice',
      prompt: 'Choose the destination for your imaginary 48-hour trip:',
      options: [
        { id: 'tokyo', label: 'Tokyo', consequence: 'Neon nights and vending-machine hot cocoa.' },
        { id: 'rome', label: 'Rome', consequence: 'Every corner is a postcard; gelato is a food group.' },
        { id: 'bali', label: 'Bali', consequence: 'Sunrise surf lessons and very smug sunsets.' },
      ],
    },
    {
      id: 'f-2', type: 'single_choice',
      prompt: 'Pick the trip’s pace:',
      options: [
        { id: 'explore', label: 'Explore all day', consequence: '20,000 steps and a story for every one.' },
        { id: 'slow', label: 'Relax and wander', consequence: 'Long lunches, short plans, zero regrets.' },
      ],
    },
    {
      id: 'f-3', type: 'budget_allocation',
      prompt: 'Split 10 dream-points between the trip’s priorities:',
      budget: 10,
      options: [
        { id: 'food', label: 'Food adventures', cost: 1 },
        { id: 'sights', label: 'Sights & tours', cost: 1 },
        { id: 'comfort', label: 'Comfy stay', cost: 1 },
        { id: 'souvenirs', label: 'Souvenirs', cost: 1 },
      ],
      explanation: 'There is no wrong split — only different trips.',
    },
    {
      id: 'f-4', type: 'single_choice',
      prompt: 'One souvenir to bring home:',
      options: [
        { id: 'photo', label: 'A framed photo of the two of you' },
        { id: 'snack', label: 'A mysterious local snack' },
        { id: 'mug', label: 'A gloriously tacky mug' },
      ],
    },
    {
      id: 'f-5', type: 'single_choice',
      prompt: 'The trip’s official soundtracks:',
      options: [
        { id: 'upbeat', label: 'Upbeat pop playlist' },
        { id: 'chill', label: 'Lo-fi & acoustic' },
        { id: 'local', label: 'Whatever the locals play' },
      ],
      explanation: 'Your shared trip is complete — check the recap for your combined plan.',
    },
  ],
};

export const BUILTIN_PACKS: PackContent[] = [choiceBattlePack, mysteryFilesPack, futureSimulatorPack];

/** Blank templates for the creator studio. */
export function blankPack(mode: PackContent['mode']): PackContent {
  const base = {
    schemaVersion: 1 as const,
    title: '',
    settings: {
      revealPolicy: 'both_submitted' as const,
      allowEditBeforeLock: false,
      roundTimerSeconds: null,
      scoring: 'completion_plus_match' as const,
    },
  };
  if (mode === 'choice_battle') {
    return {
      ...base, mode, title: 'My choice pack',
      rounds: [{
        id: 'round-1', type: 'binary_choice', prompt: 'Your first question goes here',
        options: [{ id: 'a', label: 'Option A' }, { id: 'b', label: 'Option B' }],
      }],
    };
  }
  if (mode === 'future_simulator') {
    return {
      ...base, mode, title: 'My future scenario',
      rounds: [{
        id: 'round-1', type: 'single_choice', prompt: 'Your first scenario goes here',
        options: [
          { id: 'a', label: 'Option A', consequence: 'A playful outcome for option A.' },
          { id: 'b', label: 'Option B', consequence: 'A playful outcome for option B.' },
        ],
      }],
    };
  }
  return {
    ...base, mode, title: 'My mystery case',
    case: { synopsis: 'Describe your fictional case here. Keep it imaginary and friendly.', cast: [], locations: [] },
    clues: [],
    solution: 'Reveal what really happened in your fictional case here.',
    rounds: [
      {
        id: 'round-1', type: 'investigation', prompt: 'What do the detectives do first?',
        options: [{ id: 'a', label: 'Search the scene' }, { id: 'b', label: 'Interview a witness' }],
      },
      {
        id: 'theory', type: 'theory', prompt: 'Who is responsible?',
        options: [{ id: 'a', label: 'Suspect A' }, { id: 'b', label: 'Suspect B' }],
        correctOptionId: 'a',
      },
    ],
  };
}
