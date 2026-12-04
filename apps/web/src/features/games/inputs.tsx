import { ChevronDown, ChevronUp, GripVertical, Minus, Plus } from 'lucide-react';
import type { RoundSpec, SubmissionPayload } from '@duoquest/game-schema';
import { cn } from '@/lib/utils';

export interface InputProps {
  round: RoundSpec;
  draft: SubmissionPayload | null;
  onChange: (p: SubmissionPayload) => void;
  disabled?: boolean;
}

export function ChoiceInput({ round, draft, onChange, disabled }: InputProps) {
  const selected = draft && 'choiceId' in draft ? draft.choiceId : null;
  const options = round.options ?? [];
  const binary = round.type === 'binary_choice';
  return (
    <div className={cn('grid gap-3', binary ? 'sm:grid-cols-2' : 'grid-cols-1')} role="radiogroup" aria-label="Answer options">
      {options.map((opt, i) => (
        <button
          key={opt.id}
          type="button"
          role="radio"
          aria-checked={selected === opt.id}
          disabled={disabled}
          onClick={() => onChange({ choiceId: opt.id })}
          className={cn(
            'relative rounded-2xl border-2 px-5 py-4 text-left font-extrabold transition-all min-h-[56px]',
            'disabled:opacity-60 disabled:cursor-not-allowed',
            selected === opt.id
              ? 'border-violet bg-violet/15 shadow-pop scale-[1.01]'
              : 'border-line bg-card hover:border-violet/50',
            binary && 'text-center text-lg py-8',
          )}
        >
          {binary && <span className="block text-2xl mb-1" aria-hidden>{i === 0 ? '🅰️' : '🅱️'}</span>}
          {opt.label}
          {selected === opt.id && (
            <span className="absolute right-3 top-3 rounded-full bg-violet text-white text-xs px-2 py-0.5" aria-hidden>✓</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function RankedInput({ round, draft, onChange, disabled }: InputProps) {
  const options = round.options ?? [];
  const ranking = draft && 'ranking' in draft ? draft.ranking : options.map((o) => o.id);
  const byId = new Map(options.map((o) => [o.id, o]));

  const move = (index: number, dir: -1 | 1) => {
    const next = [...ranking];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange({ ranking: next });
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-bold text-muted">Use the arrows to rank from most wanted (top) to least.</p>
      <ol className="flex flex-col gap-2">
        {ranking.map((id, i) => (
          <li key={id} className="flex items-center gap-3 rounded-2xl border-2 border-line bg-card px-4 py-3 min-h-[52px]">
            <GripVertical className="h-4 w-4 text-muted shrink-0" aria-hidden />
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-violet/15 text-violet font-extrabold text-sm shrink-0">{i + 1}</span>
            <span className="flex-1 font-bold">{byId.get(id)?.label ?? id}</span>
            <div className="flex gap-1">
              <button type="button" disabled={disabled || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${byId.get(id)?.label} up`}
                className="rounded-lg p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center bg-surface hover:bg-violet/15 disabled:opacity-30">
                <ChevronUp className="h-4 w-4" aria-hidden />
              </button>
              <button type="button" disabled={disabled || i === ranking.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${byId.get(id)?.label} down`}
                className="rounded-lg p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center bg-surface hover:bg-violet/15 disabled:opacity-30">
                <ChevronDown className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SliderInput({ round, draft, onChange, disabled }: InputProps) {
  const min = round.sliderMin ?? 0;
  const max = round.sliderMax ?? 100;
  const value = draft && 'value' in draft ? draft.value : Math.round((min + max) / 2);
  const labels = round.sliderLabels ?? [String(min), String(max)];
  return (
    <div className="flex flex-col gap-3 px-1">
      <div className="text-center">
        <span className="font-display text-5xl font-extrabold text-violet" aria-live="polite">{value}</span>
      </div>
      <input
        type="range" min={min} max={max} value={value} disabled={disabled}
        onChange={(e) => onChange({ value: Number(e.target.value) })}
        className="w-full accent-[rgb(var(--c-violet))] h-3"
        aria-label={round.prompt}
        aria-valuetext={`${value} between ${labels[0]} and ${labels[1]}`}
      />
      <div className="flex justify-between text-sm font-extrabold text-muted">
        <span>{labels[0]}</span>
        <span>{labels[1]}</span>
      </div>
    </div>
  );
}

export function TextInput({ round, draft, onChange, disabled }: InputProps) {
  const text = draft && 'text' in draft ? draft.text : '';
  return (
    <div>
      <textarea
        value={text}
        disabled={disabled}
        onChange={(e) => onChange({ text: e.target.value.slice(0, 200) })}
        className="dq-input min-h-[110px] resize-y"
        placeholder="Write a short answer…"
        maxLength={200}
        aria-label={round.prompt}
      />
      <p className="mt-1 text-right text-xs font-bold text-muted">{text.length}/200</p>
    </div>
  );
}

export function BudgetInput({ round, draft, onChange, disabled }: InputProps) {
  const options = round.options ?? [];
  const budget = round.budget ?? 10;
  const allocations = draft && 'allocations' in draft ? draft.allocations : {};
  const total = Object.values(allocations).reduce((a, b) => a + b, 0);
  const left = budget - total;

  const setAmount = (id: string, amount: number) => {
    const clamped = Math.max(0, Math.min(amount, budget));
    const next = { ...allocations, [id]: clamped };
    const nextTotal = Object.values(next).reduce((a, b) => a + b, 0);
    if (nextTotal > budget) return;
    onChange({ allocations: next });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between rounded-2xl bg-sunny/20 px-4 py-3">
        <span className="font-extrabold">Dream-points left</span>
        <span className={cn('font-display text-2xl font-extrabold', left === 0 ? 'text-mint' : 'text-ink')} aria-live="polite">{left}</span>
      </div>
      {options.map((opt) => {
        const amount = allocations[opt.id] ?? 0;
        return (
          <div key={opt.id} className="flex items-center gap-3 rounded-2xl border-2 border-line bg-card px-4 py-3">
            <span className="flex-1 font-bold">{opt.label}</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={disabled || amount === 0} onClick={() => setAmount(opt.id, amount - 1)}
                aria-label={`Remove a point from ${opt.label}`}
                className="rounded-full bg-surface p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center hover:bg-coral/15 disabled:opacity-30">
                <Minus className="h-4 w-4" aria-hidden />
              </button>
              <span className="w-8 text-center font-display text-xl font-extrabold" aria-label={`${amount} points`}>{amount}</span>
              <button type="button" disabled={disabled || left === 0} onClick={() => setAmount(opt.id, amount + 1)}
                aria-label={`Add a point to ${opt.label}`}
                className="rounded-full bg-surface p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center hover:bg-mint/20 disabled:opacity-30">
                <Plus className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>
        );
      })}
      <p className="text-xs font-bold text-muted">Allocate up to {budget} points. Unspent points are fine.</p>
    </div>
  );
}

export function RoundInput(props: InputProps) {
  switch (props.round.type) {
    case 'binary_choice':
    case 'single_choice':
    case 'investigation':
    case 'theory':
      return <ChoiceInput {...props} />;
    case 'ranked_choice':
      return <RankedInput {...props} />;
    case 'slider':
      return <SliderInput {...props} />;
    case 'short_text':
      return <TextInput {...props} />;
    case 'budget_allocation':
      return <BudgetInput {...props} />;
    default:
      return null;
  }
}
