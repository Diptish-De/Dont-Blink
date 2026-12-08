// Small presentational building blocks shared across screens.
import { useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode } from 'react';

export function Card({ className = '', children, as: As = 'div' }: { className?: string; children: ReactNode; as?: 'div' | 'section' | 'article' | 'li' }) {
  return <As className={`surface ${className}`}>{children}</As>;
}

type Tone = 'neutral' | 'red' | 'green' | 'amber' | 'outline';
const toneClass: Record<Tone, string> = {
  neutral: 'bg-white/[0.06] text-fog-300 ring-white/10',
  red: 'bg-blood-500/15 text-blood-300 ring-blood-500/30',
  green: 'bg-mint-400/12 text-mint-400 ring-mint-400/25',
  amber: 'bg-amber-400/12 text-amber-400 ring-amber-400/25',
  outline: 'bg-transparent text-fog-300 ring-white/20',
};

export function Badge({ tone = 'neutral', children, className = '' }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[0.68rem] font-medium uppercase tracking-[0.14em] ring-1 ${toneClass[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function StatusDot({ tone = 'green', pulse = false, className = '' }: { tone?: 'green' | 'red' | 'amber' | 'gray'; pulse?: boolean; className?: string }) {
  const color = { green: 'bg-mint-400', red: 'bg-blood-500', amber: 'bg-amber-400', gray: 'bg-fog-500' }[tone];
  return (
    <span className={`relative inline-flex size-2 shrink-0 ${className}`} aria-hidden>
      {pulse && <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 ${color}`} />}
      <span className={`relative inline-flex size-2 rounded-full ${color}`} />
    </span>
  );
}

export function Field({
  label,
  error,
  hint,
  className = '',
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string | null; hint?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-fog-300">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={!!error || undefined}
        aria-describedby={error || hint ? `${id}-msg` : undefined}
        className={`h-12 w-full rounded-xl bg-ink-900 px-4 text-fog-50 ring-1 transition placeholder:text-fog-500 focus:outline-none focus:ring-2 ${
          error ? 'ring-blood-500/70 focus:ring-blood-500' : 'ring-white/10 focus:ring-blood-500/70'
        }`}
        {...input}
      />
      {(error || hint) && (
        <p id={`${id}-msg`} className={`mt-1.5 text-sm ${error ? 'text-blood-300' : 'text-fog-500'}`} role={error ? 'alert' : undefined}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className = '',
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={`inline-flex rounded-xl bg-ink-900 p-1 ring-1 ring-white/[0.08] ${className}`}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
              active ? 'bg-ink-700 text-fog-50 shadow-sm ring-1 ring-white/10' : 'text-fog-400 hover:text-fog-50'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6 py-1">
      <div>
        <label htmlFor={id} className="font-medium text-fog-50">
          {label}
        </label>
        {description && <p className="mt-0.5 text-sm text-fog-400">{description}</p>}
      </div>
      <button
        id={id}
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition ${checked ? 'bg-blood-500' : 'bg-ink-600'} disabled:opacity-40`}
      >
        <span className={`absolute top-1 size-5 rounded-full bg-white shadow transition-[left] ${checked ? 'left-6' : 'left-1'}`} />
      </button>
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && <div className="mb-4 text-fog-500">{icon}</div>}
      <p className="font-display text-3xl text-fog-50">{title}</p>
      {children && <p className="mt-2 max-w-sm text-sm text-fog-400">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-white/[0.05] ${className}`} aria-hidden />;
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  className = '',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
      className={`surface m-auto w-[min(92vw,30rem)] p-0 text-fog-50 backdrop:bg-black/70 backdrop:backdrop-blur-sm open:animate-[dialog-in_180ms_ease-out] ${className}`}
    >
      <div className="p-6 sm:p-7">
        <h2 className="font-display text-4xl">{title}</h2>
        <div className="mt-4">{children}</div>
      </div>
    </dialog>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-md bg-ink-700 px-1.5 py-0.5 font-mono text-xs text-fog-300 ring-1 ring-white/10">{children}</kbd>;
}
