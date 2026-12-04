import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Copy, Download, FileUp, Pencil, Plus, Trash2, Wand2 } from 'lucide-react';
import { ApiError, MODE_LABELS, blankPack, validatePack, type GameMode, type PackContent, type PackSummary } from '@duoquest/game-schema';
import { Badge, Button, Card, EmptyState, Input, Modal, PageLoader, Select } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { getApi } from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { track } from '@/lib/analytics';

const MODE_ICONS: Record<string, string> = { choice_battle: '⚔️', mystery_files: '🕵️', future_simulator: '🚀' };

export default function Studio() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const api = getApi();
  const fileRef = useRef<HTMLInputElement>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newMode, setNewMode] = useState<GameMode>('choice_battle');
  const [newTitle, setNewTitle] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'draft' | 'published' | 'archived'>('all');
  const [confirmDelete, setConfirmDelete] = useState<PackSummary | null>(null);

  const packsQuery = useQuery({ queryKey: ['my-packs'], queryFn: () => api.listMyPacks() });
  const packs = (packsQuery.data ?? []).filter((p) => filter === 'all' || p.status === filter);

  const createPack = async () => {
    if (newTitle.trim().length < 3) {
      push('Give your pack a title (at least 3 characters)', 'error');
      return;
    }
    setBusy('create');
    try {
      const content = { ...blankPack(newMode), title: newTitle.trim() };
      const { packId } = await api.createPack(content);
      track('pack_created', { mode: newMode });
      await queryClient.invalidateQueries({ queryKey: ['my-packs'] });
      setCreateOpen(false);
      setNewTitle('');
      navigate(`/studio/packs/${packId}`);
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Could not create the pack', 'error');
    } finally {
      setBusy(null);
    }
  };

  const importJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as PackContent;
      const validation = validatePack(parsed);
      if (!validation.ok) {
        push(`Import failed: ${validation.errors[0]?.message}`, 'error');
        return;
      }
      const { packId } = await api.createPack(parsed);
      track('pack_created', { mode: parsed.mode, imported: true });
      await queryClient.invalidateQueries({ queryKey: ['my-packs'] });
      push('Pack imported as a draft', 'success');
      navigate(`/studio/packs/${packId}`);
    } catch {
      push('That file is not valid DUOQUEST JSON', 'error');
    }
  };

  const exportPack = async (pack: PackSummary) => {
    try {
      const detail = await api.getPack(pack.id);
      if (!detail.content) throw new Error('no content');
      const blob = new Blob([JSON.stringify(detail.content, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${pack.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.duoquest.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      push('Could not export this pack', 'error');
    }
  };

  const act = async (key: string, fn: () => Promise<unknown>, msg?: string) => {
    setBusy(key);
    try {
      await fn();
      if (msg) push(msg, 'success');
      await queryClient.invalidateQueries({ queryKey: ['my-packs'] });
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Something went wrong', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-extrabold flex items-center gap-2">
            <Wand2 className="h-7 w-7 text-violet" aria-hidden /> Content Studio
          </h1>
          <p className="text-muted font-semibold mt-1">Create custom packs. Private by default; publish when you're happy.</p>
        </div>
        <div className="flex gap-2">
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import pack JSON"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importJson(f); e.target.value = ''; }} />
          <Button variant="secondary" onClick={() => fileRef.current?.click()} icon={<FileUp className="h-4 w-4" aria-hidden />}>Import</Button>
          <Button onClick={() => setCreateOpen(true)} icon={<Plus className="h-4 w-4" aria-hidden />}>New pack</Button>
        </div>
      </div>

      <div className="flex gap-2" role="tablist" aria-label="Filter packs">
        {(['all', 'draft', 'published', 'archived'] as const).map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
            className={`rounded-xl px-4 py-2 text-sm font-extrabold min-h-[44px] capitalize transition-colors ${filter === f ? 'bg-violet/15 text-violet' : 'text-muted hover:bg-violet/10'}`}>
            {f}
          </button>
        ))}
      </div>

      {packsQuery.isLoading ? <PageLoader label="Loading your packs…" /> : packs.length === 0 ? (
        <Card>
          <EmptyState
            icon="🎨"
            title={filter === 'all' ? 'No packs yet' : `No ${filter} packs`}
            body="Create your first custom pack — questions, a fictional mystery, or a dream-future scenario. You can preview everything before publishing."
            action={<Button onClick={() => setCreateOpen(true)} icon={<Plus className="h-4 w-4" aria-hidden />}>Create a pack</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {packs.map((p) => (
            <Card key={p.id} className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-2xl" aria-hidden>{MODE_ICONS[p.mode]}</p>
                  <h2 className="font-display text-lg font-extrabold leading-tight mt-1">{p.title}</h2>
                  <p className="text-xs text-muted font-semibold">{MODE_LABELS[p.mode]} · {p.roundCount} rounds · {timeAgo(p.updatedAt)}</p>
                </div>
                <Badge tone={p.status === 'published' ? 'mint' : p.status === 'draft' ? 'sunny' : 'muted'}>{p.status}</Badge>
              </div>
              {p.description && <p className="text-sm text-muted font-semibold line-clamp-2">{p.description}</p>}
              <div className="mt-auto flex flex-wrap gap-1.5">
                <Button size="sm" onClick={() => navigate(`/studio/packs/${p.id}`)} icon={<Pencil className="h-3.5 w-3.5" aria-hidden />}>
                  {p.status === 'published' ? 'Edit / new version' : 'Edit'}
                </Button>
                <Button size="sm" variant="ghost" loading={busy === `dup-${p.id}`} onClick={() => act(`dup-${p.id}`, async () => {
                  const { packId } = await api.duplicatePack(p.id);
                  navigate(`/studio/packs/${packId}`);
                })} icon={<Copy className="h-3.5 w-3.5" aria-hidden />} aria-label={`Duplicate ${p.title}`}>Copy</Button>
                <Button size="sm" variant="ghost" onClick={() => exportPack(p)} icon={<Download className="h-3.5 w-3.5" aria-hidden />} aria-label={`Export ${p.title}`}>JSON</Button>
                {p.status !== 'archived' && (
                  <Button size="sm" variant="ghost" loading={busy === `arc-${p.id}`} onClick={() => act(`arc-${p.id}`, () => api.archivePack(p.id), 'Pack archived')} icon={<Archive className="h-3.5 w-3.5" aria-hidden />} aria-label={`Archive ${p.title}`}>Archive</Button>
                )}
                <Button size="sm" variant="ghost" className="text-coral" onClick={() => setConfirmDelete(p)} icon={<Trash2 className="h-3.5 w-3.5" aria-hidden />} aria-label={`Delete ${p.title}`}>Delete</Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create a new pack">
        <div className="flex flex-col gap-4">
          <Select label="Game mode" name="mode" value={newMode} onChange={(e) => setNewMode(e.target.value as GameMode)}>
            <option value="choice_battle">⚔️ Choice Battle — private picks, shared reveal</option>
            <option value="mystery_files">🕵️ Mystery Files — cooperative fictional case</option>
            <option value="future_simulator">🚀 Future Simulator — imaginary plans</option>
          </Select>
          <Input label="Pack title" name="title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Our impossible choices" maxLength={80} />
          <p className="text-xs text-muted font-semibold">You'll start with a editable template. Nothing is shared until you publish.</p>
          <Button loading={busy === 'create'} onClick={createPack} icon={<Plus className="h-4 w-4" aria-hidden />}>Create draft</Button>
        </div>
      </Modal>

      <Modal open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title={`Delete "${confirmDelete?.title}"?`}>
        <p className="text-sm text-muted font-semibold">
          Packs used by past or active games are archived instead of deleted, so replays keep working. This cannot be undone.
        </p>
        <div className="mt-5 flex gap-3">
          <Button variant="danger" className="flex-1" loading={busy === 'delete'} onClick={() => act('delete', async () => {
            if (!confirmDelete) return;
            const result = await api.deletePack(confirmDelete.id);
            push(result.deleted ? 'Pack deleted' : 'Pack archived (it is used by a game)', 'success');
            setConfirmDelete(null);
          })}>
            Delete
          </Button>
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmDelete(null)}>Cancel</Button>
        </div>
      </Modal>
    </div>
  );
}
