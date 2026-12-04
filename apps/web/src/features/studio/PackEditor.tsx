import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ChevronLeft, Eye, Plus, Rocket, Save, Trash2, Wand2 } from 'lucide-react';
import {
  ApiError, LIMITS, MODE_LABELS, blankPack, validatePack,
  type GameMode, type MysteryClue, type PackContent, type RoundOption, type RoundSpec, type RoundType,
} from '@duoquest/game-schema';
import { Badge, Button, Card, Input, PageLoader, Select, Textarea, Toggle } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { getApi } from '@/lib/api';
import { cn, timeAgo } from '@/lib/utils';
import { track } from '@/lib/analytics';
import { PackPreview } from './PackPreview';

const TYPES_BY_MODE: Record<GameMode, RoundType[]> = {
  choice_battle: ['binary_choice', 'single_choice', 'ranked_choice', 'slider', 'short_text'],
  mystery_files: ['investigation', 'theory'],
  future_simulator: ['single_choice', 'budget_allocation'],
};

const TYPE_LABELS: Record<string, string> = {
  binary_choice: 'Binary choice (2 options)',
  single_choice: 'Single choice',
  ranked_choice: 'Rank the options',
  slider: 'Slider',
  short_text: 'Short text',
  investigation: 'Investigation action',
  theory: 'Final theory',
  budget_allocation: 'Budget allocation',
};

let idCounter = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

export default function PackEditor() {
  const { packId } = useParams<{ packId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const api = getApi();

  const packQuery = useQuery({ queryKey: ['pack', packId], queryFn: () => api.getPack(packId!), enabled: !!packId });
  const [content, setContent] = useState<PackContent | null>(null);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<'build' | 'preview' | 'publish'>('build');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (packQuery.data?.content && !content) {
      setContent(structuredClone(packQuery.data.content));
    }
  }, [packQuery.data, content]);

  const validation = useMemo(() => (content ? validatePack(content) : null), [content]);

  const patch = (p: Partial<PackContent>) => {
    setContent((c) => (c ? { ...c, ...p } : c));
    setDirty(true);
  };
  const patchRound = (index: number, p: Partial<RoundSpec>) => {
    setContent((c) => {
      if (!c) return c;
      const rounds = [...c.rounds];
      rounds[index] = { ...rounds[index]!, ...p };
      return { ...c, rounds };
    });
    setDirty(true);
  };

  const saveDraft = async (): Promise<boolean> => {
    if (!content || !packId) return false;
    if (!validation?.ok) {
      push(`Fix ${validation?.errors.length ?? 0} validation issue(s) before saving`, 'error');
      return false;
    }
    setBusy('save');
    try {
      await api.savePackDraft(packId, content);
      setDirty(false);
      push('Draft saved', 'success');
      await queryClient.invalidateQueries({ queryKey: ['pack', packId] });
      await queryClient.invalidateQueries({ queryKey: ['my-packs'] });
      return true;
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Could not save', 'error');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const publish = async () => {
    if (!(await saveDraft())) return;
    setBusy('publish');
    try {
      const { version } = await api.publishPack(packId!);
      track('pack_published', { mode: content?.mode });
      push(`Published version ${version} — it's now playable!`, 'success');
      await queryClient.invalidateQueries({ queryKey: ['pack', packId] });
      await queryClient.invalidateQueries({ queryKey: ['playable-packs'] });
      await queryClient.invalidateQueries({ queryKey: ['my-packs'] });
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Could not publish', 'error');
    } finally {
      setBusy(null);
    }
  };

  if (packQuery.isLoading || !content) return <PageLoader label="Opening the editor…" />;
  if (packQuery.error || !packQuery.data) {
    return (
      <div className="py-16 text-center">
        <h1 className="font-display text-2xl font-extrabold">Pack not found</h1>
        <Button className="mt-5" onClick={() => navigate('/studio')}>Back to Studio</Button>
      </div>
    );
  }
  const pack = packQuery.data;
  const mode = content.mode;
  const allOptionIds = content.rounds.flatMap((r) => (r.options ?? []).map((o) => o.id));

  const addRound = () => {
    const type: RoundType = mode === 'mystery_files' ? 'investigation' : mode === 'future_simulator' ? 'single_choice' : 'binary_choice';
    const round: RoundSpec = {
      id: nextId('round'), type, prompt: 'New prompt',
      options: [{ id: nextId('opt'), label: 'Option A' }, { id: nextId('opt'), label: 'Option B' }],
    };
    patch({ rounds: [...content.rounds, round] });
  };

  return (
    <div className="flex flex-col gap-5 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button onClick={() => navigate('/studio')} className="inline-flex items-center gap-1 text-sm font-extrabold text-muted hover:text-ink min-h-[40px]">
            <ChevronLeft className="h-4 w-4" aria-hidden /> Studio
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold flex items-center gap-2">
            <Wand2 className="h-6 w-6 text-violet" aria-hidden /> {content.title || 'Untitled pack'}
          </h1>
          <p className="text-sm text-muted font-semibold">
            {MODE_LABELS[mode]} · {pack.status === 'published' ? `published v${pack.currentVersion}` : 'draft'}
            {dirty && <span className="text-sunny"> · unsaved changes</span>}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" loading={busy === 'save'} onClick={saveDraft} icon={<Save className="h-4 w-4" aria-hidden />}>Save draft</Button>
          <Button loading={busy === 'publish'} onClick={publish} icon={<Rocket className="h-4 w-4" aria-hidden />}>Publish</Button>
        </div>
      </div>

      <div className="flex gap-2" role="tablist" aria-label="Editor sections">
        {(['build', 'preview', 'publish'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); if (t === 'preview') track('pack_previewed', { mode }); }}
            className={cn('rounded-xl px-4 py-2 text-sm font-extrabold min-h-[44px] capitalize', tab === t ? 'bg-violet/15 text-violet' : 'text-muted hover:bg-violet/10')}>
            {t === 'preview' ? <span className="inline-flex items-center gap-1.5"><Eye className="h-4 w-4" aria-hidden /> Preview</span> : t}
          </button>
        ))}
      </div>

      {tab === 'build' && (
        <div className="flex flex-col gap-5">
          <Card>
            <h2 className="font-display text-lg font-extrabold mb-3">Pack details</h2>
            <div className="flex flex-col gap-3">
              <Input label="Title" name="title" value={content.title} onChange={(e) => patch({ title: e.target.value })} maxLength={LIMITS.packTitleMax} />
              <Textarea label="Description" name="description" value={content.description ?? ''} onChange={(e) => patch({ description: e.target.value })} maxLength={LIMITS.packDescriptionMax} />
            </div>
          </Card>

          <Card>
            <h2 className="font-display text-lg font-extrabold mb-3">Round settings</h2>
            <div className="flex flex-col gap-3">
              <Select label="Reveal policy" name="revealPolicy" value={content.settings.revealPolicy}
                onChange={(e) => patch({ settings: { ...content.settings, revealPolicy: e.target.value as 'both_submitted' | 'deadline' } })}>
                <option value="both_submitted">Reveal when both players submit</option>
                <option value="deadline">Reveal at the timer deadline</option>
              </Select>
              <div className="flex items-center gap-3">
                <Toggle checked={content.settings.roundTimerSeconds !== null}
                  onChange={(v) => patch({ settings: { ...content.settings, roundTimerSeconds: v ? 60 : null } })}
                  label="Round timer" description="Seconds per round (10–600)." />
              </div>
              {content.settings.roundTimerSeconds !== null && (
                <Input label="Timer seconds" name="timer" type="number" min={10} max={600}
                  value={content.settings.roundTimerSeconds}
                  onChange={(e) => patch({ settings: { ...content.settings, roundTimerSeconds: Number(e.target.value) } })} />
              )}
              <Toggle checked={content.settings.allowEditBeforeLock}
                onChange={(v) => patch({ settings: { ...content.settings, allowEditBeforeLock: v } })}
                label="Allow answer changes before reveal" />
              <Select label="Scoring" name="scoring" value={content.settings.scoring}
                onChange={(e) => patch({ settings: { ...content.settings, scoring: e.target.value as 'completion' | 'completion_plus_match' } })}>
                <option value="completion_plus_match">Completion + match bonus</option>
                <option value="completion">Completion only</option>
              </Select>
            </div>
          </Card>

          {mode === 'mystery_files' && (
            <Card>
              <h2 className="font-display text-lg font-extrabold mb-3">Case file</h2>
              <div className="flex flex-col gap-3">
                <Textarea label="Synopsis (shown to players)" name="synopsis" value={content.case?.synopsis ?? ''}
                  onChange={(e) => patch({ case: { ...(content.case ?? { cast: [], locations: [] }), synopsis: e.target.value } })} maxLength={LIMITS.synopsisMax} />
                <Input label="Locations (comma separated, fictional)" name="locations"
                  value={(content.case?.locations ?? []).join(', ')}
                  onChange={(e) => patch({ case: { ...(content.case ?? { synopsis: '', cast: [] }), locations: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8) } })} />
                <div>
                  <p className="dq-label">Cast</p>
                  {(content.case?.cast ?? []).map((c, i) => (
                    <div key={i} className="flex gap-2 mb-2">
                      <Input aria-label={`Cast name ${i + 1}`} placeholder="Name" value={c.name}
                        onChange={(e) => {
                          const cast = [...(content.case?.cast ?? [])];
                          cast[i] = { ...cast[i]!, name: e.target.value };
                          patch({ case: { ...(content.case ?? { synopsis: '', locations: [] }), cast } });
                        }} />
                      <Input aria-label={`Cast role ${i + 1}`} placeholder="Role" value={c.role}
                        onChange={(e) => {
                          const cast = [...(content.case?.cast ?? [])];
                          cast[i] = { ...cast[i]!, role: e.target.value };
                          patch({ case: { ...(content.case ?? { synopsis: '', locations: [] }), cast } });
                        }} />
                      <Button size="sm" variant="ghost" aria-label="Remove cast member" onClick={() => {
                        const cast = (content.case?.cast ?? []).filter((_, j) => j !== i);
                        patch({ case: { ...(content.case ?? { synopsis: '', locations: [] }), cast } });
                      }} icon={<Trash2 className="h-4 w-4" aria-hidden />} />
                    </div>
                  ))}
                  <Button size="sm" variant="secondary" onClick={() => patch({ case: { ...(content.case ?? { synopsis: '', locations: [] }), cast: [...(content.case?.cast ?? []), { name: '', role: '' }] } })} icon={<Plus className="h-3.5 w-3.5" aria-hidden />}>
                    Add person
                  </Button>
                </div>
                <Textarea label="Solution debrief (hidden until the theory reveal)" name="solution" value={content.solution ?? ''}
                  onChange={(e) => patch({ solution: e.target.value })} maxLength={LIMITS.solutionMax} />
                <ClueEditor clues={content.clues ?? []} optionIds={allOptionIds} onChange={(clues) => patch({ clues })} />
              </div>
            </Card>
          )}

          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-extrabold">Rounds ({content.rounds.length}/{LIMITS.maxRounds})</h2>
            <Button size="sm" variant="secondary" onClick={addRound} disabled={content.rounds.length >= LIMITS.maxRounds} icon={<Plus className="h-3.5 w-3.5" aria-hidden />}>Add round</Button>
          </div>

          {content.rounds.map((round, i) => (
            <RoundEditor
              key={round.id}
              round={round} index={i} total={content.rounds.length} mode={mode}
              onChange={(p) => patchRound(i, p)}
              onRemove={() => patch({ rounds: content.rounds.filter((_, j) => j !== i) })}
              onMove={(dir) => {
                const rounds = [...content.rounds];
                const j = i + dir;
                if (j < 0 || j >= rounds.length) return;
                [rounds[i], rounds[j]] = [rounds[j]!, rounds[i]!];
                patch({ rounds });
              }}
            />
          ))}

          {validation && !validation.ok && (
            <Card className="border-coral/50 bg-coral/5" role="alert">
              <h3 className="font-display font-extrabold text-coral mb-2">Fix before publishing ({validation.errors.length})</h3>
              <ul className="flex flex-col gap-1 text-sm font-semibold">
                {validation.errors.slice(0, 12).map((e, i) => (
                  <li key={i}><span className="text-muted">{e.path}:</span> {e.message}</li>
                ))}
              </ul>
            </Card>
          )}
          {validation?.ok && (
            <p className="flex items-center gap-2 text-sm font-extrabold text-mint"><Check className="h-4 w-4" aria-hidden /> Pack validates — ready to preview and publish.</p>
          )}
        </div>
      )}

      {tab === 'preview' && <PackPreview content={content} />}

      {tab === 'publish' && (
        <div className="flex flex-col gap-5">
          <Card>
            <h2 className="font-display text-lg font-extrabold mb-2">Publishing</h2>
            <p className="text-sm text-muted font-semibold mb-4">
              Publishing freezes this draft into an immutable version. Active games keep their version even if you edit later.
              Editing a published pack creates a new draft.
            </p>
            <Button loading={busy === 'publish'} onClick={publish} icon={<Rocket className="h-4 w-4" aria-hidden />}>
              {pack.status === 'published' ? 'Publish new version' : 'Publish pack'}
            </Button>
          </Card>

          <Card>
            <h2 className="font-display text-lg font-extrabold mb-3">Sharing</h2>
            <Toggle
              checked={pack.visibility === 'unlisted'}
              onChange={(v) => {
                setBusy('vis');
                api.setPackVisibility(pack.id, v ? 'unlisted' : 'private')
                  .then(() => {
                    push(v ? 'Unlisted sharing on — anyone with the link can play' : 'Pack is private again', 'success');
                    track('pack_shared', { visibility: v ? 'unlisted' : 'private' });
                    return queryClient.invalidateQueries({ queryKey: ['pack', packId] });
                  })
                  .catch((e: unknown) => push(e instanceof ApiError ? e.message : 'Could not change visibility', 'error'))
                  .finally(() => setBusy(null));
              }}
              label="Share by unlisted link"
              description="Private by default. Unlisted packs are playable by anyone you send the link to — never listed publicly."
            />
            {pack.visibility === 'unlisted' && (
              <div className="mt-3 flex gap-2">
                <Input readOnly aria-label="Share link" value={`${window.location.origin}/studio/packs/${pack.id}`} onFocus={(e) => e.target.select()} />
              </div>
            )}
          </Card>

          <Card>
            <h2 className="font-display text-lg font-extrabold mb-3">Version history</h2>
            {pack.versions.length === 0 ? <p className="text-sm text-muted">No versions yet.</p> : (
              <ul className="flex flex-col gap-2">
                {pack.versions.map((v) => (
                  <li key={v.id} className="flex items-center justify-between rounded-2xl border-2 border-line px-4 py-3">
                    <span className="font-extrabold">v{v.version}</span>
                    <span className="text-sm text-muted font-semibold">
                      {v.publishedAt ? `Published ${timeAgo(v.publishedAt)}` : 'Draft (editable)'}
                    </span>
                    {v.publishedAt ? <Badge tone="mint">immutable</Badge> : <Badge tone="sunny">draft</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {/* Sticky save bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card/95 backdrop-blur px-4 py-3">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <p className="text-sm font-bold text-muted">
            {dirty ? 'Unsaved changes' : validation?.ok ? 'All changes saved' : `${validation?.errors.length ?? 0} issue(s)`}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" loading={busy === 'save'} onClick={saveDraft} icon={<Save className="h-3.5 w-3.5" aria-hidden />}>Save</Button>
            <Button size="sm" loading={busy === 'publish'} onClick={publish} icon={<Rocket className="h-3.5 w-3.5" aria-hidden />}>Publish</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function RoundEditor({ round, index, total, mode, onChange, onRemove, onMove }: {
  round: RoundSpec; index: number; total: number; mode: GameMode;
  onChange: (p: Partial<RoundSpec>) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const needsOptions = !['slider', 'short_text'].includes(round.type);
  const options = round.options ?? [];

  const setOption = (i: number, p: Partial<RoundOption>) => {
    const next = [...options];
    next[i] = { ...next[i]!, ...p };
    onChange({ options: next });
  };

  return (
    <Card className="relative">
      <div className="flex items-center justify-between gap-2 mb-3">
        <Badge tone="violet">Round {index + 1}</Badge>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" aria-label="Move round up" disabled={index === 0} onClick={() => onMove(-1)} icon={<ArrowUp className="h-4 w-4" aria-hidden />} />
          <Button size="sm" variant="ghost" aria-label="Move round down" disabled={index === total - 1} onClick={() => onMove(1)} icon={<ArrowDown className="h-4 w-4" aria-hidden />} />
          <Button size="sm" variant="ghost" className="text-coral" aria-label="Remove round" disabled={total <= 1} onClick={onRemove} icon={<Trash2 className="h-4 w-4" aria-hidden />} />
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <Select label="Round type" name={`type-${round.id}`} value={round.type}
          onChange={(e) => {
            const type = e.target.value as RoundType;
            const patch: Partial<RoundSpec> = { type };
            if (type === 'binary_choice' && options.length > 2) patch.options = options.slice(0, 2);
            if (type === 'slider') { patch.sliderMin = 0; patch.sliderMax = 100; }
            if (type === 'budget_allocation') patch.budget = round.budget ?? 10;
            onChange(patch);
          }}>
          {TYPES_BY_MODE[mode].map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
        </Select>
        <Textarea label="Prompt" name={`prompt-${round.id}`} value={round.prompt} onChange={(e) => onChange({ prompt: e.target.value })} maxLength={LIMITS.promptMax} />

        {needsOptions && (
          <div>
            <p className="dq-label">Options ({options.length}/{LIMITS.maxOptions})</p>
            <div className="flex flex-col gap-2">
              {options.map((opt, i) => (
                <div key={opt.id} className="rounded-2xl border-2 border-line p-3 flex flex-col gap-2">
                  <div className="flex gap-2">
                    <Input aria-label={`Option ${i + 1} label`} placeholder={`Option ${i + 1}`} value={opt.label} onChange={(e) => setOption(i, { label: e.target.value })} maxLength={LIMITS.optionLabelMax} />
                    <Button size="sm" variant="ghost" className="text-coral" aria-label={`Remove option ${i + 1}`} disabled={options.length <= 2}
                      onClick={() => onChange({ options: options.filter((_, j) => j !== i) })} icon={<Trash2 className="h-4 w-4" aria-hidden />} />
                  </div>
                  {mode === 'future_simulator' && round.type === 'single_choice' && (
                    <Input aria-label={`Option ${i + 1} consequence`} placeholder="Playful consequence (shown at reveal)" value={opt.consequence ?? ''} onChange={(e) => setOption(i, { consequence: e.target.value })} maxLength={LIMITS.consequenceMax} />
                  )}
                  {round.type === 'budget_allocation' && (
                    <Input aria-label={`Option ${i + 1} cost`} type="number" min={0} placeholder="Cost per point" value={opt.cost ?? 1} onChange={(e) => setOption(i, { cost: Number(e.target.value) })} />
                  )}
                </div>
              ))}
            </div>
            <Button size="sm" variant="secondary" className="mt-2" disabled={options.length >= LIMITS.maxOptions || (round.type === 'binary_choice' && options.length >= 2)}
              onClick={() => onChange({ options: [...options, { id: nextId('opt'), label: `Option ${String.fromCharCode(65 + options.length)}` }] })}
              icon={<Plus className="h-3.5 w-3.5" aria-hidden />}>
              Add option
            </Button>
          </div>
        )}

        {round.type === 'slider' && (
          <div className="grid grid-cols-2 gap-3">
            <Input label="Min" type="number" value={round.sliderMin ?? 0} onChange={(e) => onChange({ sliderMin: Number(e.target.value) })} />
            <Input label="Max" type="number" value={round.sliderMax ?? 100} onChange={(e) => onChange({ sliderMax: Number(e.target.value) })} />
            <Input label="Left label" value={round.sliderLabels?.[0] ?? ''} onChange={(e) => onChange({ sliderLabels: [e.target.value, round.sliderLabels?.[1] ?? ''] })} />
            <Input label="Right label" value={round.sliderLabels?.[1] ?? ''} onChange={(e) => onChange({ sliderLabels: [round.sliderLabels?.[0] ?? '', e.target.value] })} />
          </div>
        )}

        {round.type === 'budget_allocation' && (
          <Input label="Budget points" type="number" min={1} max={1000} value={round.budget ?? 10} onChange={(e) => onChange({ budget: Number(e.target.value) })} />
        )}

        {round.type === 'theory' && (
          <Select label="Correct answer (secret until reveal)" name={`correct-${round.id}`} value={round.correctOptionId ?? ''}
            onChange={(e) => onChange({ correctOptionId: e.target.value })}>
            <option value="" disabled>Pick the correct option…</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        )}

        <Textarea label="Explanation (optional, shown at reveal)" name={`explanation-${round.id}`} value={round.explanation ?? ''} onChange={(e) => onChange({ explanation: e.target.value })} maxLength={LIMITS.explanationMax} />
      </div>
    </Card>
  );
}

function ClueEditor({ clues, optionIds, onChange }: { clues: MysteryClue[]; optionIds: string[]; onChange: (c: MysteryClue[]) => void }) {
  return (
    <div>
      <p className="dq-label">Clues ({clues.length}/{LIMITS.maxClues})</p>
      <p className="text-xs text-muted font-semibold mb-2">Clues unlock when any player picks a linked action. Empty prerequisites = visible from the start.</p>
      <div className="flex flex-col gap-3">
        {clues.map((clue, i) => (
          <div key={clue.id} className="rounded-2xl border-2 border-cyan/30 p-3 flex flex-col gap-2">
            <div className="flex gap-2">
              <Input aria-label={`Clue ${i + 1} title`} placeholder="Clue title" value={clue.title}
                onChange={(e) => onChange(clues.map((c, j) => (j === i ? { ...c, title: e.target.value } : c)))} />
              <Button size="sm" variant="ghost" className="text-coral" aria-label={`Remove clue ${i + 1}`}
                onClick={() => onChange(clues.filter((_, j) => j !== i))} icon={<Trash2 className="h-4 w-4" aria-hidden />} />
            </div>
            <Textarea aria-label={`Clue ${i + 1} body`} placeholder="What the detectives discover…" value={clue.body}
              onChange={(e) => onChange(clues.map((c, j) => (j === i ? { ...c, body: e.target.value } : c)))} maxLength={LIMITS.clueBodyMax} />
            <fieldset>
              <legend className="text-xs font-bold text-muted mb-1">Unlocked by action option:</legend>
              <div className="flex flex-wrap gap-1.5">
                {optionIds.map((id) => (
                  <label key={id} className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold cursor-pointer min-h-[32px]', clue.requires.includes(id) ? 'bg-cyan/20 text-ink' : 'bg-surface text-muted')}>
                    <input type="checkbox" className="accent-[rgb(var(--c-cyan))]" checked={clue.requires.includes(id)}
                      onChange={(e) => onChange(clues.map((c, j) => (j === i ? { ...c, requires: e.target.checked ? [...c.requires, id] : c.requires.filter((r) => r !== id) } : c)))} />
                    {id}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        ))}
      </div>
      <Button size="sm" variant="secondary" className="mt-2" disabled={clues.length >= LIMITS.maxClues}
        onClick={() => onChange([...clues, { id: nextId('clue'), title: '', body: '', requires: [] }])}
        icon={<Plus className="h-3.5 w-3.5" aria-hidden />}>
        Add clue
      </Button>
    </div>
  );
}
