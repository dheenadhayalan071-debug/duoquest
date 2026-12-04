import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AVATAR_KEYS, type AvatarKey } from '@duoquest/game-schema';

export interface Preferences {
  nickname: string;
  avatarKey: AvatarKey;
  reducedMotion: 'system' | 'on' | 'off';
  textScale: number;
  theme: 'light' | 'dark';
  analyticsOptOut: boolean;
}

const DEFAULTS: Preferences = {
  nickname: '',
  avatarKey: 'spark',
  reducedMotion: 'system',
  textScale: 1,
  theme: 'light',
  analyticsOptOut: false,
};

const KEY = 'duoquest.prefs';

interface PrefsContext {
  prefs: Preferences;
  update: (patch: Partial<Preferences>) => void;
  motionReduced: boolean;
}

const Ctx = createContext<PrefsContext | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Preferences>(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Preferences>;
        return {
          ...DEFAULTS,
          ...parsed,
          avatarKey: AVATAR_KEYS.includes(parsed.avatarKey as AvatarKey) ? parsed.avatarKey as AvatarKey : 'spark',
        };
      }
    } catch { /* use defaults */ }
    return DEFAULTS;
  });

  const update = (patch: Partial<Preferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  };

  const motionReduced = useMemo(() => {
    if (prefs.reducedMotion === 'on') return true;
    if (prefs.reducedMotion === 'off') return false;
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, [prefs.reducedMotion]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.reducedMotion = String(motionReduced);
    root.dataset.theme = prefs.theme;
    root.style.setProperty('--text-scale', String(prefs.textScale));
  }, [motionReduced, prefs.theme, prefs.textScale]);

  return <Ctx.Provider value={{ prefs, update, motionReduced }}>{children}</Ctx.Provider>;
}

export function usePreferences(): PrefsContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('usePreferences must be used within PreferencesProvider');
  return ctx;
}
