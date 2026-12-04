/** Shared, versioned limits. The SQL backend enforces the same values. */
export const LIMITS = {
  nicknameMin: 2,
  nicknameMax: 24,
  roomCodeLength: 6,
  packTitleMin: 3,
  packTitleMax: 80,
  packDescriptionMax: 300,
  promptMax: 280,
  optionLabelMax: 120,
  explanationMax: 280,
  consequenceMax: 200,
  shortTextMax: 200,
  minRounds: 1,
  maxRounds: 30,
  minOptions: 2,
  maxOptions: 6,
  maxClues: 12,
  clueBodyMax: 400,
  synopsisMax: 1200,
  solutionMax: 800,
  timerMinSeconds: 10,
  timerMaxSeconds: 600,
  maxPackBytes: 64 * 1024,
  roomIdleHours: 6,
  hostGraceSeconds: 90,
  heartbeatSeconds: 25,
  sliderMatchTolerance: 10,
} as const;

export const POINTS = {
  completion: 10,
  matchBonus: 5,
  theoryCorrect: 25,
  evidencePerClue: 2,
} as const;

export const MODES = ['choice_battle', 'mystery_files', 'future_simulator'] as const;
export type GameMode = (typeof MODES)[number];

export const MODE_LABELS: Record<GameMode, string> = {
  choice_battle: 'Choice Battle',
  mystery_files: 'Mystery Files',
  future_simulator: 'Future Simulator',
};

export const MODE_TAGLINES: Record<GameMode, string> = {
  choice_battle: 'Answer privately. Reveal together. See where you match.',
  mystery_files: 'Crack a fictional case as a team of two detectives.',
  future_simulator: 'Plan an imaginary future — trips, homes and big dreams.',
};

export const AVATAR_KEYS = [
  'spark', 'comet', 'clover', 'flame', 'wave', 'bolt',
  'moon', 'leaf', 'gem', 'rocket', 'puzzle', 'heart',
] as const;
export type AvatarKey = (typeof AVATAR_KEYS)[number];

export const AVATAR_EMOJI: Record<AvatarKey, string> = {
  spark: '✨', comet: '☄️', clover: '🍀', flame: '🔥', wave: '🌊', bolt: '⚡',
  moon: '🌙', leaf: '🌿', gem: '💎', rocket: '🚀', puzzle: '🧩', heart: '💜',
};

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
