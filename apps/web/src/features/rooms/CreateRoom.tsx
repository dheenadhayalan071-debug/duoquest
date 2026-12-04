import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bot, ChevronLeft, Clock, Lock, Zap } from 'lucide-react';
import { ApiError, MODE_LABELS, nicknameSchema, type AvatarKey, type GameMode, type PackSummary } from '@duoquest/game-schema';
import { Badge, Button, Card, Input, PageLoader, Select, Toggle } from '@/components/ui';
import { IdentityFields } from '@/components/IdentityFields';
import { useToast } from '@/components/Toast';
import { getApi } from '@/lib/api';
import { usePreferences } from '@/lib/preferences';
import { track } from '@/lib/analytics';

const MODE_ICONS: Record<string, string> = { choice_battle: '⚔️', mystery_files: '🕵️', future_simulator: '🚀' };

export default function CreateRoom() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { prefs, update } = usePreferences();
  const { push } = useToast();
  const api = getApi();

  const [nickname, setNickname] = useState(prefs.nickname);
  const [avatarKey, setAvatarKey] = useState<AvatarKey>(prefs.avatarKey);
  const [title, setTitle] = useState('');
  const [nickError, setNickError] = useState('');
  const [selectedPack, setSelectedPack] = useState<string>('');
  const [timerOn, setTimerOn] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState(60);
  const [scoring, setScoring] = useState<'completion' | 'completion_plus_match'>('completion_plus_match');
  const [allowEdit, setAllowEdit] = useState(false);
  const [withBot, setWithBot] = useState(false);
  const [creating, setCreating] = useState(false);

  const packsQuery = useQuery({ queryKey: ['playable-packs'], queryFn: () => api.listPlayablePacks() });
  const packs = packsQuery.data ?? [];
  const modeFilter = params.get('mode') as GameMode | null;

  useEffect(() => {
    if (!selectedPack && packs.length > 0) {
      const preferred = modeFilter ? packs.find((p) => p.mode === modeFilter) : undefined;
      setSelectedPack((preferred ?? packs[0])!.currentVersionId ?? '');
    }
  }, [packs, selectedPack, modeFilter]);

  const grouped = useMemo(() => {
    const g: Record<string, PackSummary[]> = {};
    for (const p of packs) (g[p.mode] ??= []).push(p);
    return g;
  }, [packs]);

  const create = async () => {
    const parsed = nicknameSchema.safeParse(nickname);
    if (!parsed.success) {
      setNickError(parsed.error.issues[0]?.message ?? 'Invalid nickname');
      return;
    }
    setNickError('');
    if (!selectedPack) {
      push('Pick a game pack first', 'error');
      return;
    }
    setCreating(true);
    try {
      update({ nickname: parsed.data, avatarKey });
      const result = await api.createRoom({
        nickname: parsed.data,
        avatarKey,
        title: title.trim() || undefined,
        packVersionId: selectedPack,
        settings: {
          scoring,
          allowEditBeforeLock: allowEdit,
          roundTimerSeconds: timerOn ? timerSeconds : null,
          revealPolicy: 'both_submitted',
        },
        withBot: api.mode === 'demo' ? withBot : undefined,
      });
      sessionStorage.setItem(`duoquest.invite.${result.roomId}`, result.inviteToken);
      track('room_created', { mode: packs.find((p) => p.currentVersionId === selectedPack)?.mode, bot: withBot });
      navigate(`/room/${result.roomId}`);
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Could not create the room', 'error');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl">
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1 text-sm font-extrabold text-muted hover:text-ink min-h-[44px]">
        <ChevronLeft className="h-4 w-4" aria-hidden /> Back
      </button>
      <h1 className="font-display text-3xl font-extrabold mt-1">Create a room</h1>
      <p className="text-muted font-semibold mt-1">Private by default. Share the code or link with one friend.</p>

      <div className="mt-6 flex flex-col gap-5">
        <Card>
          <h2 className="font-display text-lg font-extrabold mb-4">Who's playing?</h2>
          <IdentityFields nickname={nickname} avatarKey={avatarKey} onNickname={setNickname} onAvatar={setAvatarKey} error={nickError} />
          <Input label="Room title (optional)" name="title" className="mt-4" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Friday night showdown" maxLength={80} />
        </Card>

        <Card>
          <h2 className="font-display text-lg font-extrabold mb-1">Choose a game</h2>
          <p className="text-sm text-muted font-semibold mb-4">Built-in packs plus anything you've published in the Studio.</p>
          {packsQuery.isLoading ? <PageLoader label="Loading packs…" /> : (
            <div className="flex flex-col gap-4">
              {Object.entries(grouped).map(([mode, modePacks]) => (
                <div key={mode}>
                  <p className="dq-label">{MODE_ICONS[mode]} {MODE_LABELS[mode as GameMode]}</p>
                  <div className="grid gap-2">
                    {modePacks.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedPack(p.currentVersionId ?? '')}
                        aria-pressed={selectedPack === p.currentVersionId}
                        className={`flex items-center justify-between gap-3 rounded-2xl border-2 px-4 py-3 text-left min-h-[48px] transition-colors ${
                          selectedPack === p.currentVersionId ? 'border-violet bg-violet/10' : 'border-line bg-card hover:border-violet/50'
                        }`}
                      >
                        <span>
                          <span className="block font-extrabold">{p.title}</span>
                          <span className="block text-xs text-muted font-semibold">{p.roundCount} rounds{p.isSystem ? ' · built-in' : ' · yours'}</span>
                        </span>
                        {selectedPack === p.currentVersionId && <Badge tone="violet">Selected</Badge>}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {packs.length === 0 && <p className="text-sm text-muted">No packs available yet.</p>}
            </div>
          )}
        </Card>

        <Card>
          <h2 className="font-display text-lg font-extrabold mb-4">Round settings</h2>
          <div className="flex flex-col gap-3">
            <Toggle checked={timerOn} onChange={setTimerOn} label="Round timer" description="Reveal automatically when time runs out." />
            {timerOn && (
              <div className="flex items-center gap-3 pl-1">
                <Clock className="h-5 w-5 text-muted" aria-hidden />
                <input
                  type="range" min={10} max={300} step={5} value={timerSeconds}
                  onChange={(e) => setTimerSeconds(Number(e.target.value))}
                  className="flex-1 accent-[rgb(var(--c-violet))]"
                  aria-label="Round timer seconds"
                />
                <span className="font-extrabold w-14 text-right">{timerSeconds}s</span>
              </div>
            )}
            <Toggle checked={allowEdit} onChange={setAllowEdit} label="Allow answer changes before reveal" description="Players can update their pick until the round reveals." />
            <Select label="Scoring" name="scoring" value={scoring} onChange={(e) => setScoring(e.target.value as typeof scoring)}>
              <option value="completion_plus_match">Completion + match bonus (playful)</option>
              <option value="completion">Completion only</option>
            </Select>
            <p className="text-xs text-muted font-semibold flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" aria-hidden /> Answers stay private until both players submit{timerOn ? ' or the timer ends' : ''}.
            </p>
          </div>
        </Card>

        {api.mode === 'demo' && (
          <Card className="bg-sunny/10 border-sunny/40">
            <Toggle checked={withBot} onChange={setWithBot} label="Add QuestBot (practice partner)" description="Demo only — a friendly bot fills seat 2 so you can try the full loop solo." />
            <p className="mt-2 text-xs text-muted font-semibold flex items-center gap-1.5">
              <Bot className="h-3.5 w-3.5" aria-hidden /> Or leave this off and open a second browser tab to join with the room code.
            </p>
          </Card>
        )}

        <Button size="lg" loading={creating} onClick={create} icon={<Zap className="h-5 w-5" aria-hidden />}>
          Create room
        </Button>
      </div>
    </div>
  );
}
