import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabaseConfigured = Boolean(url && anonKey);

export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'duoquest.auth',
      },
    })
  : null;

const GUEST_CREDS_KEY = 'duoquest.guest-creds';

interface GuestCreds { email: string; password: string }

function randomId(): string {
  return crypto.randomUUID();
}

/**
 * Guest identity (spec §9): a real, server-verifiable auth.uid().
 * Primary path is Supabase anonymous sign-in. If the project has anonymous
 * sign-ins disabled, we fall back to an auto-generated, auto-confirmed
 * email/password guest account — still nickname-only from the user's view.
 * Credentials live only in this browser's local storage.
 */
export async function ensureGuestSession(): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) return session.user.id;

  const anon = await supabase.auth.signInAnonymously();
  if (anon.data?.user) return anon.data.user.id;

  // Fallback: generated guest credentials (anonymous provider disabled).
  let creds: GuestCreds | null = null;
  try {
    creds = JSON.parse(localStorage.getItem(GUEST_CREDS_KEY) ?? 'null');
  } catch { creds = null; }

  if (!creds) {
    creds = {
      email: `guest.${randomId()}@duoquest.invalid`,
      password: `${randomId()}.${randomId()}`,
    };
    localStorage.setItem(GUEST_CREDS_KEY, JSON.stringify(creds));
  }

  const signIn = await supabase.auth.signInWithPassword(creds);
  if (signIn.data?.user) return signIn.data.user.id;

  const signUp = await supabase.auth.signUp({
    email: creds.email,
    password: creds.password,
    options: { data: { guest: true } },
  });
  if (signUp.data?.user) {
    if (!signUp.data.session) {
      const again = await supabase.auth.signInWithPassword(creds);
      if (again.data?.user) return again.data.user.id;
    }
    return signUp.data.user.id;
  }
  throw new Error(signUp.error?.message ?? anon.error?.message ?? 'Could not start a guest session');
}

export async function signOutGuest(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
  localStorage.removeItem(GUEST_CREDS_KEY);
}
