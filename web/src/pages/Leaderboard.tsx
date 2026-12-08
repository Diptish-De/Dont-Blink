import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { LeaderboardBoard, LeaderboardEntry, LeaderboardResponse } from '#shared/api.ts';
import { Avatar } from '../components/brand/Avatar.tsx';
import { Page } from '../components/layout/AppShell.tsx';
import { Button, ButtonLink } from '../components/ui/Button.tsx';
import { IconRefresh } from '../components/ui/icons.tsx';
import { Segmented, Skeleton } from '../components/ui/primitives.tsx';
import { useSession } from '../features/auth/session.tsx';
import { api, ApiError } from '../lib/api.ts';
import { formatNumber, formatStare } from '../lib/format.ts';

const BOARDS: { value: LeaderboardBoard; label: string }[] = [
  { value: 'wins', label: 'Most wins' },
  { value: 'duration', label: 'Longest stare' },
];

const MEDAL = ['text-amber-300', 'text-fog-200', 'text-amber-600'];

function Row({ e, board }: { e: LeaderboardEntry; board: LeaderboardBoard }) {
  return (
    <li className={`flex items-center gap-4 px-5 py-3 ${e.isSelf ? 'bg-blood-500/[0.08]' : ''}`}>
      <span className={`font-display tabular w-8 text-2xl ${MEDAL[e.position - 1] ?? 'text-fog-500'}`}>{e.position}</span>
      <Avatar avatar={e.avatar} size={32} />
      <span className="min-w-0 flex-1 truncate font-medium">
        {e.username}
        {e.isSelf && <span className="ml-2 text-xs font-normal text-blood-300">you</span>}
      </span>
      <span className="font-mono tabular text-fog-50">{board === 'duration' ? formatStare(e.value) : formatNumber(e.value)}</span>
    </li>
  );
}

export default function Leaderboard() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const board: LeaderboardBoard = params.get('board') === 'duration' ? 'duration' : 'wins';
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    api.leaderboard(board, 50).then(
      (d) => !cancelled && setData(d),
      (e: unknown) => !cancelled && setError(e instanceof ApiError ? e.message : 'Couldn’t load the leaderboard.'),
    );
    return () => {
      cancelled = true;
    };
  }, [board, nonce]);

  return (
    <Page className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="font-display text-6xl">Leaderboard</h1>
        <Segmented label="Board" value={board} onChange={(v) => setParams({ board: v }, { replace: true })} options={BOARDS} />
      </div>

      <section className="surface mt-6 overflow-hidden" aria-live="polite" aria-busy={!data && !error}>
        {error ? (
          <div className="flex flex-col items-center gap-4 p-10 text-center">
            <p className="text-fog-300">{error}</p>
            <Button variant="secondary" icon={<IconRefresh size={18} />} onClick={() => setNonce((n) => n + 1)}>
              Retry
            </Button>
          </div>
        ) : !data ? (
          <div className="space-y-1 p-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : data.entries.length === 0 ? (
          <div className="flex flex-col items-center gap-5 px-6 py-14 text-center">
            <p className="text-fog-400">Nobody’s on the board yet. The top spot is yours to take.</p>
            <ButtonLink to="/play">Play a match</ButtonLink>
          </div>
        ) : (
          <ol className="divide-y divide-white/[0.05]">
            {data.entries.map((e) => (
              <Row key={e.username} e={e} board={board} />
            ))}
          </ol>
        )}
        {data?.self && (
          <ol className="border-t-2 border-white/[0.08]">
            <Row e={data.self} board={board} />
          </ol>
        )}
      </section>

      {user && !user.showOnLeaderboard && (
        <p className="mt-4 text-sm text-fog-500">
          You’re hidden from the leaderboard.{' '}
          <Link to="/settings" className="text-fog-300 underline-offset-4 hover:underline">
            Change in settings
          </Link>
        </p>
      )}
    </Page>
  );
}
