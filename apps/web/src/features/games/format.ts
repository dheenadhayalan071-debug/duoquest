import type { RoundSpec, SubmissionPayload } from '@duoquest/game-schema';

export function formatAnswer(payload: SubmissionPayload, round: RoundSpec): string {
  const label = (id: string) => round.options?.find((o) => o.id === id)?.label ?? id;
  if ('choiceId' in payload) return label(payload.choiceId);
  if ('ranking' in payload) return payload.ranking.map((id, i) => `${i + 1}. ${label(id)}`).join('  ·  ');
  if ('value' in payload) return String(payload.value);
  if ('text' in payload) return payload.text;
  if ('allocations' in payload) {
    return Object.entries(payload.allocations)
      .filter(([, v]) => v > 0)
      .map(([id, v]) => `${label(id)} ×${v}`)
      .join('  ·  ') || 'No points spent';
  }
  return '—';
}

export function consequenceFor(payload: SubmissionPayload, round: RoundSpec): string | null {
  if ('choiceId' in payload) {
    return round.options?.find((o) => o.id === payload.choiceId)?.consequence ?? null;
  }
  return null;
}
