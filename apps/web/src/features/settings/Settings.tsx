import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Database, Moon, RefreshCw, Shield, Sun, Trash2, UserRound } from 'lucide-react';
import { ApiError, nicknameSchema, type AvatarKey } from '@duoquest/game-schema';
import { Badge, Button, Card, Input, Modal, Select, Toggle } from '@/components/ui';
import { IdentityFields } from '@/components/IdentityFields';
import { useToast } from '@/components/Toast';
import { getApi, resolveBackendMode, setBackendOverride } from '@/lib/api';
import { supabaseConfigured } from '@/lib/supabase/client';
import { usePreferences } from '@/lib/preferences';

export default function Settings() {
  const { prefs, update } = usePreferences();
  const { push } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const api = getApi();

  const [nickname, setNickname] = useState(prefs.nickname);
  const [avatarKey, setAvatarKey] = useState<AvatarKey>(prefs.avatarKey);
  const [nickError, setNickError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const saveIdentity = async () => {
    const parsed = nicknameSchema.safeParse(nickname);
    if (!parsed.success) {
      setNickError(parsed.error.issues[0]?.message ?? 'Invalid nickname');
      return;
    }
    setNickError('');
    setBusy('identity');
    try {
      await api.ensureProfile(parsed.data, avatarKey);
      update({ nickname: parsed.data, avatarKey });
      push('Identity saved', 'success');
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Could not save', 'error');
    } finally {
      setBusy(null);
    }
  };

  const switchBackend = (mode: 'auto' | 'demo' | 'supabase') => {
    setBackendOverride(mode);
    window.location.reload();
  };

  return (
    <div className="mx-auto max-w-2xl flex flex-col gap-5">
      <h1 className="font-display text-3xl font-extrabold">Settings</h1>

      <Card>
        <h2 className="font-display text-lg font-extrabold mb-4 flex items-center gap-2">
          <UserRound className="h-5 w-5 text-violet" aria-hidden /> Your identity
        </h2>
        <IdentityFields nickname={nickname} avatarKey={avatarKey} onNickname={setNickname} onAvatar={setAvatarKey} error={nickError} />
        <Button className="mt-4" loading={busy === 'identity'} onClick={saveIdentity}>Save identity</Button>
        <p className="mt-3 text-xs text-muted font-semibold">
          You play as a guest — no email or account required. Your guest session lives in this browser; clearing site data starts a fresh identity.
        </p>
      </Card>

      <Card>
        <h2 className="font-display text-lg font-extrabold mb-4">Accessibility & appearance</h2>
        <div className="flex flex-col gap-3">
          <Select label="Motion" name="motion" value={prefs.reducedMotion} onChange={(e) => update({ reducedMotion: e.target.value as 'system' | 'on' | 'off' })}>
            <option value="system">Follow system preference</option>
            <option value="on">Reduce motion (no confetti/animations)</option>
            <option value="off">Full motion</option>
          </Select>
          <Select label="Text size" name="textScale" value={String(prefs.textScale)} onChange={(e) => update({ textScale: Number(e.target.value) })}>
            <option value="0.9">Compact</option>
            <option value="1">Default</option>
            <option value="1.15">Large</option>
            <option value="1.3">Extra large</option>
          </Select>
          <div className="flex gap-2">
            <Button variant={prefs.theme === 'light' ? 'primary' : 'secondary'} className="flex-1" onClick={() => update({ theme: 'light' })} icon={<Sun className="h-4 w-4" aria-hidden />}>Light</Button>
            <Button variant={prefs.theme === 'dark' ? 'primary' : 'secondary'} className="flex-1" onClick={() => update({ theme: 'dark' })} icon={<Moon className="h-4 w-4" aria-hidden />}>Dark</Button>
          </div>
        </div>
      </Card>

      <Card>
        <h2 className="font-display text-lg font-extrabold mb-4 flex items-center gap-2">
          <Shield className="h-5 w-5 text-mint" aria-hidden /> Privacy
        </h2>
        <div className="flex flex-col gap-3">
          <Toggle checked={prefs.analyticsOptOut} onChange={(v) => update({ analyticsOptOut: v })}
            label="Opt out of essential analytics"
            description="We only record funnel events (room created, round revealed…). Never your answers." />
          <div className="rounded-2xl border-2 border-line px-4 py-3">
            <p className="font-bold flex items-center gap-2"><Database className="h-4 w-4 text-muted" aria-hidden /> Backend</p>
            <p className="text-xs text-muted font-semibold mt-1">
              Current: <Badge tone={api.mode === 'demo' ? 'sunny' : 'mint'}>{api.mode === 'demo' ? 'Demo engine (this browser)' : 'Supabase (live server)'}</Badge>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => switchBackend('auto')}>Auto</Button>
              <Button size="sm" variant="secondary" onClick={() => switchBackend('demo')}>Demo mode</Button>
              {supabaseConfigured && <Button size="sm" variant="secondary" onClick={() => switchBackend('supabase')}>Supabase</Button>}
            </div>
            {!supabaseConfigured && (
              <p className="mt-2 text-xs text-muted font-semibold">
                No Supabase project is configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to go live — see docs/deployment.md.
              </p>
            )}
          </div>
        </div>
      </Card>

      <Card className="border-coral/30">
        <h2 className="font-display text-lg font-extrabold mb-2 text-coral">Session & data</h2>
        <p className="text-sm text-muted font-semibold mb-4">
          Resetting starts a new guest identity (you may lose access to active rooms). Deletion removes your profile, packs and reports from the server.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => setConfirmReset(true)} icon={<RefreshCw className="h-4 w-4" aria-hidden />}>Reset guest session</Button>
          <Button variant="danger" onClick={() => setConfirmDelete(true)} icon={<Trash2 className="h-4 w-4" aria-hidden />}>Delete my data</Button>
        </div>
      </Card>

      <p className="text-center text-xs text-muted font-semibold">DUOQUEST v1.0 · Built from the Full Product & Engineering Specification.</p>

      <Modal open={confirmReset} onClose={() => setConfirmReset(false)} title="Reset guest session?">
        <p className="text-sm text-muted font-semibold">You'll get a fresh identity. Active rooms may no longer recognize you.</p>
        <div className="mt-5 flex gap-3">
          <Button variant="danger" className="flex-1" loading={busy === 'reset'} onClick={async () => {
            setBusy('reset');
            await api.signOut();
            queryClient.clear();
            window.location.href = '/';
          }}>Reset</Button>
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmReset(false)}>Cancel</Button>
        </div>
      </Modal>

      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete all my data?">
        <p className="text-sm text-muted font-semibold">
          This removes your guest identity, custom packs and reports. Games you played keep their immutable content for the other player's recap. This cannot be undone.
        </p>
        <div className="mt-5 flex gap-3">
          <Button variant="danger" className="flex-1" loading={busy === 'delete'} onClick={async () => {
            setBusy('delete');
            try {
              await api.deleteMyData();
              queryClient.clear();
              window.location.href = '/';
            } catch (e) {
              push(e instanceof ApiError ? e.message : 'Could not delete data', 'error');
              setBusy(null);
            }
          }}>Delete everything</Button>
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmDelete(false)}>Cancel</Button>
        </div>
      </Modal>
    </div>
  );
}
