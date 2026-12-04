import { supabaseConfigured } from '../supabase/client';
import { LocalApi } from './localApi';
import { SupabaseApi } from './supabaseApi';
import type { BackendMode, DuoQuestApi } from './types';

const BACKEND_KEY = 'duoquest.backend';

export function resolveBackendMode(): BackendMode {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    // Persist the override in the SAME store we read below (localStorage),
    // so ?demo=1 survives navigation and refresh.
    if (params.get('demo') === '1') localStorage.setItem(BACKEND_KEY, 'demo');
    if (params.get('demo') === '0') localStorage.removeItem(BACKEND_KEY);
    const override = localStorage.getItem(BACKEND_KEY);
    if (override === 'demo') return 'demo';
    if (override === 'supabase' && supabaseConfigured) return 'supabase';
  }
  return supabaseConfigured ? 'supabase' : 'demo';
}

export function setBackendOverride(mode: BackendMode | 'auto'): void {
  if (mode === 'auto') localStorage.removeItem(BACKEND_KEY);
  else localStorage.setItem(BACKEND_KEY, mode);
}

let api: DuoQuestApi | null = null;

export function getApi(): DuoQuestApi {
  if (!api) {
    api = resolveBackendMode() === 'supabase' ? new SupabaseApi() : new LocalApi();
  }
  return api;
}

export type { DuoQuestApi, BackendMode } from './types';
