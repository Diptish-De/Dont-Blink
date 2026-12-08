import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { MatchSummary, MeResponse } from '#shared/api.ts';
import { Avatar } from '../components/brand/Avatar.tsx';
import { Page } from '../components/layout/AppShell.tsx';
import { Button } from '../components/ui/Button.tsx';
import { IconPlay, IconRefresh, IconTarget, IconUsers } from '../components/ui/icons.tsx';
import { Skeleton } from '../components/ui/primitives.tsx';
import { useSession } from '../features/auth/session.tsx';
import { preloadLandmarker } from '../features/detection/landmarker.ts';
import { api, ApiError } from '../lib/api.ts';
import { END_REASON_LABEL, formatStare, relativeTime } from '../lib/format.ts';
import { unlockAudio } from '../lib/sound.ts';

export default function Home() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [data, setData] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api.me().then(setData, (e: unknown) => setError(e instanceof ApiError ? e.message : 'Couldn’t load your stats.'));
  }, []);

  useEffect(() => {
    load();
    // Warm up the vision runtime so the camera check is instant.
    const idle = setTimeout(() => preloadLandmarker(), 1500);
    return () => clearTimeout(idle);
  }, [load]);

  const go = (to: string) => {
    unlockAudio();
    navigate(to);
  };

  const me = data?.user ?? user;

  return (
    <Page className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      {/* ─── Play ─── */}
      <section className="surface relative overflow-hidden px-6 py-10 text-center sm:px-10 sm:py-14">
        <div className="vignette-red pointer-events-none absolute inset-0" />
        <div className="relative">
          <p className="text-fog-400">
            Hey, <span className="font-semibold text-fog-50">{me?.username ?? '…'}</span>
          </p>
          <h1 className="font-display mt-3 text-6xl sm:text-7xl">Ready to stare?</h1>
          <Button size="xl" className="mt-8 w-full sm:w-auto" onClick={() => go('/play')} icon={<IconPlay size={22} />}>
            Play now
          </Button>
          <div className="mt-4 flex justify-center gap-2">
            <Button variant="ghost" onClick={() => go('/friend')} icon={<IconUsers size={18} />}>
              Play a friend
            </Button>
            <Button variant="ghost" onClick={() => go('/practice')} icon={<IconTarget size={18} />}>
              Practice
            </Button>
          </div>
        </div>
      </section>

      {me?.isGuest && (
        <p className="mt-4 text-center text-sm text-fog-400">
          You’re playing as a guest.{' '}
          <Link to="/signup" className="font-medium text-fog-50 underline decoration-white/30 underline-offset-4 hover:decoration-white">
            Create an account
          </Link>{' '}
          to keep your stats.
        </p>
      )}

      {error ? (
        <div className="surface mt-8 flex flex-col items-center gap-4 p-8 text-center">
          <p className="text-fog-300">{error}</p>
          <Button variant="secondary" onClick={load} icon={<IconRefresh size={18} />}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          {/* ─── Stats ─── */}
          <dl className="mt-8 grid grid-cols-3 gap-px overflow-hidden rounded-[var(--radius-card)] bg-white/[0.07] ring-1 ring-white/[0.07]">
            <Stat label="Wins" value={data ? String(data.stats.wins) : null} />
            <Stat label="Losses" value={data ? String(data.stats.losses) : null} />
            <Stat label="Best stare" value={data ? (data.stats.bestDurationMs ? formatStare(data.stats.bestDurationMs) : '—') : null} />
          </dl>

          {/* ─── Recent matches ─── */}
          <section className="mt-8">
            <h2 className="mb-3 text-sm font-semibold text-fog-400">Recent matches</h2>
            {!data ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-14 rounded-xl" />
                ))}
              </div>
            ) : data.recentMatches.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/10 px-5 py-8 text-center text-sm text-fog-500">
                No matches yet. Hit Play and see how long you last.
              </p>
            ) : (
              <ul className="surface divide-y divide-white/[0.05] overflow-hidden">
                {data.recentMatches.slice(0, 6).map((m) => (
                  <MatchRow key={m.matchId} match={m} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </Page>
  );
}

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="bg-ink-850 px-4 py-5 text-center">
      <dt className="text-xs text-fog-500">{label}</dt>
      <dd className="font-mono tabular mt-1.5 text-2xl font-semibold sm:text-3xl">
        {value ?? <Skeleton className="mx-auto h-8 w-14" />}
      </dd>
    </div>
  );
}

const OUTCOME = {
  win: { label: 'Won', className: 'text-mint-400' },
  loss: { label: 'Lost', className: 'text-blood-400' },
  draw: { label: 'Draw', className: 'text-fog-300' },
} as const;

function MatchRow({ match }: { match: MatchSummary }) {
  const o = OUTCOME[match.outcome];
  // Only mention how it ended when it wasn't a plain blink.
  const how = match.endReason === 'blink' ? null : END_REASON_LABEL[match.endReason];
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <span className={`w-12 shrink-0 text-sm font-semibold ${o.className}`}>{o.label}</span>
      {match.opponent ? <Avatar avatar={match.opponent.avatar} size={28} /> : <span className="size-7 shrink-0 rounded-full bg-ink-700" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{match.opponent?.username ?? 'Deleted player'}</span>
        <span className="block truncate text-xs text-fog-500">
          {match.kind === 'private' ? 'Friend' : 'Quick match'}
          {how && ` · ${how}`}
        </span>
      </span>
      <span className="text-right">
        <span className="font-mono tabular block text-sm">{formatStare(match.durationMs)}</span>
        <span className="block text-xs text-fog-500">{relativeTime(match.endedAt)}</span>
      </span>
    </li>
  );
}
