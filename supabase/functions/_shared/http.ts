// Shared helpers for DUOQUEST Edge Functions (Deno runtime).
// The authoritative logic lives in Postgres RPCs; these functions add edge
// orchestration, a stable response envelope and best-effort IP rate limiting.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.10';

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

export function clientFor(req: Request) {
  const authHeader = req.headers.get('Authorization') ?? '';
  return createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } },
  );
}

const SQLSTATE: Record<string, string> = {
  DQ001: 'ROOM_NOT_FOUND', DQ002: 'ROOM_FULL', DQ003: 'ROOM_EXPIRED', DQ004: 'NOT_ROOM_MEMBER',
  DQ005: 'NOT_HOST', DQ006: 'ROUND_NOT_ACTIVE', DQ007: 'ALREADY_SUBMITTED', DQ008: 'INVALID_PAYLOAD',
  DQ009: 'RATE_LIMITED', DQ010: 'VERSION_CONFLICT', DQ011: 'INTERNAL_ERROR', DQ012: 'NOT_AUTHENTICATED',
  DQ013: 'PACK_NOT_FOUND', DQ014: 'PACK_NOT_PUBLISHED', DQ015: 'INVALID_CONTENT', DQ016: 'GAME_NOT_ACTIVE',
  DQ017: 'FORBIDDEN', DQ018: 'ROOM_CLOSED', DQ019: 'NOT_READY',
};

export function errorEnvelope(error: { code?: string; message?: string } | null) {
  return {
    ok: false,
    error: {
      code: (error?.code && SQLSTATE[error.code]) || 'INTERNAL_ERROR',
      message: error?.message ?? 'Something went wrong.',
    },
  };
}

// Best-effort per-IP throttle (resets on cold start; RPCs also throttle per user).
const hits = new Map<string, { start: number; count: number }>();
export function ipThrottled(req: Request, max = 60, windowMs = 60_000): boolean {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  const now = Date.now();
  const rec = hits.get(ip);
  if (!rec || now - rec.start > windowMs) {
    hits.set(ip, { start: now, count: 1 });
    return false;
  }
  rec.count += 1;
  return rec.count > max;
}

export async function handle(
  req: Request,
  fn: (body: Record<string, unknown>, client: ReturnType<typeof clientFor>) => Promise<unknown>,
): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'POST only' } }, 405);
  if (!req.headers.get('Authorization')) {
    return json({ ok: false, error: { code: 'NOT_AUTHENTICATED', message: 'Missing access token' } }, 401);
  }
  if (ipThrottled(req)) {
    return json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, 429);
  }
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const data = await fn(body, clientFor(req));
    return json({ ok: true, data });
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return json(errorEnvelope(err), 400);
  }
}
