import type { EndReason } from '#shared/game.ts';

/** 12.34 s style, for stare durations. */
export function formatStare(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.00s';
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const m = Math.floor(ms / 60_000);
  const s = ((ms % 60_000) / 1000).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

/** Live match clock: 00:12.3 */
export function formatClock(ms: number): string {
  const safe = Math.max(0, ms);
  const m = Math.floor(safe / 60_000);
  const s = Math.floor((safe % 60_000) / 1000);
  const t = Math.floor((safe % 1000) / 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${t}`;
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat().format(n);
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 60_000) return 'just now';
  if (abs < 3_600_000) return rtf.format(-Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(-Math.round(diff / 3_600_000), 'hour');
  if (abs < 7 * 86_400_000) return rtf.format(-Math.round(diff / 86_400_000), 'day');
  return new Date(iso).toLocaleDateString();
}

export const END_REASON_LABEL: Record<EndReason, string> = {
  blink: 'Blink',
  'double-blink': 'Double blink',
  'tracking-lost': 'Tracking lost',
  disconnect: 'Disconnected',
  forfeit: 'Forfeit',
  'time-limit': 'Time limit',
};

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}
