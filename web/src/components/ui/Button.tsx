import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Spinner } from './Spinner.tsx';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type Size = 'sm' | 'md' | 'lg' | 'xl';

const base =
  'relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-semibold transition-[background-color,box-shadow,transform,color,border-color] duration-150 ease-out active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45';

const variants: Record<Variant, string> = {
  primary:
    'bg-blood-500 text-white shadow-[0_8px_30px_-10px_rgb(255_52_52/0.8)] hover:bg-blood-400 hover:shadow-[0_10px_40px_-8px_rgb(255_52_52/0.9)]',
  secondary: 'bg-ink-800 text-fog-50 ring-1 ring-white/10 hover:bg-ink-700 hover:ring-white/20',
  outline: 'bg-transparent text-fog-50 ring-1 ring-white/20 hover:ring-white/45 hover:bg-white/[0.03]',
  ghost: 'bg-transparent text-fog-300 hover:text-fog-50 hover:bg-white/[0.05]',
  danger: 'bg-transparent text-blood-400 ring-1 ring-blood-500/40 hover:bg-blood-500/10 hover:ring-blood-500/70',
};

const sizes: Record<Size, string> = {
  sm: 'h-9 rounded-lg px-3 text-sm',
  md: 'h-11 rounded-xl px-5 text-[0.95rem]',
  lg: 'h-14 rounded-2xl px-7 text-base tracking-wide',
  xl: 'h-16 rounded-2xl px-10 text-lg font-display-wide tracking-[0.12em] sm:h-[4.5rem] sm:px-12',
};

interface CommonProps {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export type ButtonProps = CommonProps & ButtonHTMLAttributes<HTMLButtonElement>;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, className = '', children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...rest}
    >
      {loading ? <Spinner className="size-4" /> : icon}
      {children}
    </button>
  );
});

export function ButtonLink({
  to,
  variant = 'primary',
  size = 'md',
  icon,
  className = '',
  children,
  ...rest
}: CommonProps & { to: string; onClick?: () => void; 'aria-label'?: string }) {
  return (
    <Link to={to} className={`${base} ${variants[variant]} ${sizes[size]} ${className}`} {...rest}>
      {icon}
      {children}
    </Link>
  );
}
