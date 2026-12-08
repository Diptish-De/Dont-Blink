import { Link } from 'react-router';

/** Wordmark: "STARE OFF." with the O drawn as an eye. */
export function Logo({ className = '', to = '/' }: { className?: string; to?: string | null }) {
  const mark = (
    <span className={`inline-flex items-center font-display text-[1.65rem] leading-none tracking-tight ${className}`} aria-label="STARE OFF">
      <span aria-hidden>STARE&nbsp;</span>
      <span aria-hidden className="relative mx-[0.04em] inline-block h-[0.74em] w-[0.74em] rounded-full bg-fog-50">
        <span className="absolute inset-[18%] rounded-full bg-blood-500">
          <span className="absolute inset-[30%] rounded-full bg-ink-950" />
        </span>
      </span>
      <span aria-hidden>FF</span>
      <span aria-hidden className="text-blood-500">.</span>
    </span>
  );
  if (to === null) return mark;
  return (
    <Link to={to} className="rounded-md">
      {mark}
    </Link>
  );
}
