/**
 * Baseline client/server text filter. This is a first line of defence, not a
 * complete moderation system — production should add a managed classifier and
 * the human review queue fed by `reports`.
 */
const BLOCKED_TERMS = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'cunt', 'whore', 'slut',
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'rape', 'rapist', 'pedophile',
  'kys', 'kill yourself', 'nazi', 'heil hitler',
];

export interface FilterResult {
  ok: boolean;
  reason?: string;
}

export function filterText(text: string): FilterResult {
  const normalized = text.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const term of BLOCKED_TERMS) {
    const pattern = new RegExp(`(^|\\s)${term.replace(/\s+/g, '\\s+')}($|\\s)`, 'i');
    if (pattern.test(normalized)) {
      return { ok: false, reason: 'That wording is not allowed. Please keep it friendly.' };
    }
  }
  if (/[<>]/.test(text)) {
    return { ok: false, reason: 'HTML is not allowed.' };
  }
  return { ok: true };
}

export function filterNickname(nickname: string): FilterResult {
  return filterText(nickname);
}
