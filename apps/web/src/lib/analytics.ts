import { getApi } from './api';

/** Essential product analytics only — never private answer content (spec §13). */
export function track(name: string, props?: Record<string, unknown>): void {
  try {
    const raw = localStorage.getItem('duoquest.prefs');
    if (raw && (JSON.parse(raw) as { analyticsOptOut?: boolean }).analyticsOptOut) return;
  } catch { /* default: allowed */ }
  getApi().track(name, props);
}
