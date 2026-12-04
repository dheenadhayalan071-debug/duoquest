import { forwardRef, useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Loader2, X } from 'lucide-react';
import { AVATAR_EMOJI, type AvatarKey } from '@duoquest/game-schema';
import { cn } from '@/lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'sunny' | 'cyan';
type ButtonSize = 'sm' | 'md' | 'lg';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-gradient-to-br from-violet to-primary text-white shadow-pop hover:brightness-110 active:scale-[0.98]',
  secondary: 'bg-card border-2 border-line text-ink hover:border-violet/60 active:scale-[0.98]',
  ghost: 'bg-transparent text-muted hover:bg-violet/10 hover:text-ink',
  danger: 'bg-coral/15 text-coral border-2 border-coral/40 hover:bg-coral/25',
  sunny: 'bg-sunny text-ink shadow-card hover:brightness-105 active:scale-[0.98]',
  cyan: 'bg-cyan text-ink shadow-card hover:brightness-105 active:scale-[0.98]',
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: 'min-h-[40px] px-3.5 text-sm rounded-xl gap-1.5',
  md: 'min-h-[48px] px-5 text-base rounded-2xl gap-2',
  lg: 'min-h-[56px] px-7 text-lg rounded-2xl gap-2.5',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center font-extrabold font-display transition-all select-none',
        'disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100',
        buttonVariants[variant], buttonSizes[size], className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('dq-card p-5 sm:p-6', className)} {...rest}>
      {children}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string; error?: string }>(
  function Input({ label, hint, error, id, className, ...rest }, ref) {
    const inputId = id ?? rest.name;
    return (
      <div className={className}>
        {label && <label htmlFor={inputId} className="dq-label">{label}</label>}
        <input ref={ref} id={inputId} className={cn('dq-input', error && 'border-coral')} aria-invalid={!!error} aria-describedby={error ? `${inputId}-error` : undefined} {...rest} />
        {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
        {error && <p id={`${inputId}-error`} role="alert" className="mt-1 text-xs font-bold text-coral">{error}</p>}
      </div>
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; error?: string }>(
  function Textarea({ label, error, id, className, ...rest }, ref) {
    const inputId = id ?? rest.name;
    return (
      <div className={className}>
        {label && <label htmlFor={inputId} className="dq-label">{label}</label>}
        <textarea ref={ref} id={inputId} className={cn('dq-input min-h-[96px] resize-y', error && 'border-coral')} aria-invalid={!!error} {...rest} />
        {error && <p role="alert" className="mt-1 text-xs font-bold text-coral">{error}</p>}
      </div>
    );
  },
);

export function Select({ label, id, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label?: string }) {
  const selectId = id ?? rest.name;
  return (
    <div className={className}>
      {label && <label htmlFor={selectId} className="dq-label">{label}</label>}
      <select id={selectId} className="dq-input appearance-none" {...rest}>{children}</select>
    </div>
  );
}

export function Badge({ tone = 'violet', children, className }: { tone?: 'violet' | 'cyan' | 'coral' | 'sunny' | 'mint' | 'muted'; children: ReactNode; className?: string }) {
  const tones: Record<string, string> = {
    violet: 'bg-violet/15 text-violet',
    cyan: 'bg-cyan/15 text-cyan',
    coral: 'bg-coral/15 text-coral',
    sunny: 'bg-sunny/25 text-ink',
    mint: 'bg-mint/20 text-ink',
    muted: 'bg-muted/15 text-muted',
  };
  return <span className={cn('dq-chip', tones[tone], className)}>{children}</span>;
}

export function Avatar({ avatarKey, seat, size = 'md', label }: { avatarKey: string; seat?: 1 | 2; size?: 'sm' | 'md' | 'lg'; label?: string }) {
  const emoji = AVATAR_EMOJI[avatarKey as AvatarKey] ?? '✨';
  const sizes = { sm: 'h-9 w-9 text-lg', md: 'h-12 w-12 text-2xl', lg: 'h-16 w-16 text-3xl' };
  const ring = seat === 1 ? 'ring-violet/70 bg-violet/10' : seat === 2 ? 'ring-cyan/70 bg-cyan/10' : 'ring-line bg-surface';
  return (
    <span
      className={cn('inline-flex items-center justify-center rounded-full ring-4 shrink-0', sizes[size], ring)}
      role="img"
      aria-label={label ?? `Avatar ${emoji}`}
    >
      {emoji}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-6 w-6 animate-spin text-violet', className)} aria-label="Loading" />;
}

export function PageLoader({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-24" role="status">
      <Spinner className="h-9 w-9" />
      <p className="font-bold text-muted">{label}</p>
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-center">
      {icon && <div className="text-4xl" aria-hidden>{icon}</div>}
      <h3 className="font-display text-xl font-extrabold">{title}</h3>
      {body && <p className="max-w-sm text-sm text-muted">{body}</p>}
      {action}
    </div>
  );
}

export function ProgressBar({ value, max, label }: { value: number; max: number; label?: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      className="h-2.5 w-full overflow-hidden rounded-full bg-line"
      role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}
      aria-label={label ?? `Round ${value} of ${max}`}
    >
      <div className="h-full rounded-full bg-gradient-to-r from-cyan to-violet transition-all duration-500" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 rounded-2xl border-2 border-line bg-card px-4 py-3 text-left min-h-[48px] hover:border-violet/50 transition-colors"
    >
      <span>
        <span className="block font-bold">{label}</span>
        {description && <span className="block text-xs text-muted">{description}</span>}
      </span>
      <span className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', checked ? 'bg-violet' : 'bg-line')} aria-hidden>
        <span className={cn('absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all', checked ? 'left-6' : 'left-1')} />
      </span>
    </button>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-ink/50 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div className={cn('relative w-full dq-card rounded-b-3xl sm:rounded-blob max-h-[90dvh] overflow-y-auto animate-slide-up', wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}>
        <div className="sticky top-0 flex items-center justify-between gap-4 border-b border-line bg-card/95 backdrop-blur px-5 py-4 rounded-t-3xl sm:rounded-t-blob">
          <h2 className="font-display text-lg font-extrabold">{title}</h2>
          <button ref={closeRef} onClick={onClose} aria-label="Close dialog" className="rounded-full p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center hover:bg-violet/10">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function StatusDot({ state }: { state: 'online' | 'away' | 'disconnected' | 'left' }) {
  const map = {
    online: { cls: 'bg-mint', label: 'Online' },
    away: { cls: 'bg-sunny', label: 'Away' },
    disconnected: { cls: 'bg-coral', label: 'Disconnected' },
    left: { cls: 'bg-muted', label: 'Left' },
  } as const;
  const { cls, label } = map[state];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-muted">
      <span className={cn('h-2.5 w-2.5 rounded-full', cls)} aria-hidden />
      {label}
    </span>
  );
}
