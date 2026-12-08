import { motion } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useSession } from '../../features/auth/session.tsx';
import { camera } from '../../features/camera/camera.ts';
import { game } from '../../features/realtime/socket.ts';
import { useStore } from '../../lib/store.ts';
import { Avatar } from '../brand/Avatar.tsx';
import { Logo } from '../brand/Logo.tsx';
import { Button } from '../ui/Button.tsx';
import { IconHome, IconPlay, IconSettings, IconTrophy } from '../ui/icons.tsx';

const NAV = [
  { to: '/home', label: 'Home', icon: IconHome },
  { to: '/play', label: 'Play', icon: IconPlay },
  { to: '/leaderboard', label: 'Leaderboard', icon: IconTrophy },
];
const MOBILE_NAV = [...NAV, { to: '/settings', label: 'Settings', icon: IconSettings }];

/** Fade/slide-in wrapper for page content. */
export function Page({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <motion.main
      id="main"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.2, 0.7, 0.2, 1] }}
      className={className}
    >
      {children}
    </motion.main>
  );
}

/** Watches the realtime connection for app-wide situations (another tab, a room left open). */
function RealtimeWatcher() {
  const g = useStore(game.store);
  const navigate = useNavigate();
  const location = useLocation();
  const [showResume, setShowResume] = useState(false);

  // Seated in a room but looking at another page (e.g. after typing a URL or
  // reopening the app). Offer a way back instead of yanking the player there.
  // The delay skips normal transitions such as "match found → arena".
  // (Quick match shows its own version of this.)
  const elsewhere = !location.pathname.startsWith('/room/') && location.pathname !== '/play';
  const strandedCode = elsewhere && !g.found ? (g.room?.code ?? g.resumeRoom) : null;
  useEffect(() => {
    setShowResume(false);
    if (!strandedCode) return;
    const t = setTimeout(() => setShowResume(true), 1200);
    return () => clearTimeout(t);
  }, [strandedCode]);

  if (g.status === 'superseded') {
    return (
      <div className="fixed inset-x-0 top-0 z-50 flex flex-wrap items-center justify-center gap-3 bg-amber-400 px-4 py-2.5 text-sm font-medium text-ink-950">
        STARE OFF is open in another tab, so this one is paused.
        <button className="rounded-md bg-ink-950 px-3 py-1 text-fog-50" onClick={() => game.takeOver()}>
          Play here instead
        </button>
      </div>
    );
  }

  if (showResume && strandedCode) {
    const live = g.room?.phase === 'countdown' || g.room?.phase === 'live';
    return (
      <div
        role="status"
        className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-2xl bg-ink-800/95 p-4 shadow-2xl ring-1 ring-white/10 backdrop-blur md:bottom-6"
      >
        <p className="text-sm">
          <span className="font-semibold text-fog-50">{live ? 'Your match is live!' : 'You’re still in a room'}</span>{' '}
          <span className="font-mono text-fog-400">{strandedCode}</span>
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => game.send({ type: 'room:leave' })}>
            Leave room
          </Button>
          <Button size="sm" onClick={() => navigate(`/room/${strandedCode}`)}>
            {live ? 'Back to match' : 'Rejoin'}
          </Button>
        </div>
      </div>
    );
  }
  return null;
}

export function AppShell() {
  const { user } = useSession();
  // Coming back from a game screen: make sure the camera light goes off.
  useEffect(() => camera.stop(), []);
  return (
    <div className="grain min-h-dvh pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink-800 focus:px-4 focus:py-2">
        Skip to content
      </a>
      <RealtimeWatcher />
      <header className="sticky top-0 z-40 border-b hairline bg-ink-950/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Logo to={user ? '/home' : '/'} />
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) =>
                  `rounded-lg px-3.5 py-2 text-sm font-medium transition ${isActive ? 'bg-white/[0.07] text-fog-50' : 'text-fog-400 hover:text-fog-50'}`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {user ? (
              <Link to="/settings" className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-3 transition hover:bg-white/[0.05]" aria-label="Settings">
                <Avatar avatar={user.avatar} size={32} />
                <span className="hidden max-w-[10rem] truncate text-sm font-medium sm:block">{user.username}</span>
              </Link>
            ) : (
              <Link to="/login">
                <Button variant="secondary" size="sm">
                  Sign in
                </Button>
              </Link>
            )}
          </div>
        </div>
      </header>

      <Outlet />

      {/* Mobile tab bar */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t hairline bg-ink-950/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
      >
        <div className="grid grid-cols-4">
          {MOBILE_NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                `flex h-16 flex-col items-center justify-center gap-1 text-[0.68rem] font-medium uppercase tracking-wider ${isActive ? 'text-blood-500' : 'text-fog-500'}`
              }
            >
              <n.icon size={22} />
              {n.label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

/** Minimal chrome for focused screens (arena, matchmaking). */
export function FocusShell() {
  return (
    <div className="grain min-h-dvh">
      <RealtimeWatcher />
      <Outlet />
    </div>
  );
}
