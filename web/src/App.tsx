import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, useParams } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppShell, FocusShell } from './components/layout/AppShell.tsx';
import { RequirePlayer } from './components/layout/RequirePlayer.tsx';
import { Spinner } from './components/ui/Spinner.tsx';
import { ToastProvider } from './components/ui/Toast.tsx';
import { SessionProvider } from './features/auth/session.tsx';
import { Landing } from './pages/Landing.tsx';
import { NotFound } from './pages/NotFound.tsx';

// Screens that pull in the computer-vision runtime are split out so the
// landing page stays light.
const QuickMatch = lazy(() => import('./pages/QuickMatch.tsx'));
const FriendRoom = lazy(() => import('./pages/FriendRoom.tsx'));
const Room = lazy(() => import('./pages/Room.tsx'));
const Practice = lazy(() => import('./pages/Practice.tsx'));
const Settings = lazy(() => import('./pages/Settings.tsx'));
const Privacy = lazy(() => import('./pages/Privacy.tsx'));

function Loading() {
  return (
    <div className="flex min-h-[50dvh] items-center justify-center">
      <Spinner className="size-7 text-blood-500" label="Loading" />
    </div>
  );
}

const lazyEl = (node: ReactNode) => <Suspense fallback={<Loading />}>{node}</Suspense>;
/** Multiplayer screens: ask for a name first. */
const named = (node: ReactNode) => lazyEl(<RequirePlayer>{node}</RequirePlayer>);

function RoomRoute() {
  const { code = '' } = useParams();
  // Remount per room so state never leaks between rooms.
  return <Room key={code} code={code} />;
}

const router = createBrowserRouter([
  { path: '/', element: <Landing /> },
  { path: '/how-to-play', element: <Navigate to="/#how" replace /> },
  {
    element: <AppShell />,
    children: [
      { path: '/settings', element: lazyEl(<Settings />) },
      { path: '/privacy', element: lazyEl(<Privacy />) },
      { path: '*', element: <NotFound /> },
    ],
  },
  {
    element: <FocusShell />,
    children: [
      { path: '/play', element: named(<QuickMatch />) },
      { path: '/friend', element: named(<FriendRoom />) },
      { path: '/room/:code', element: named(<RoomRoute />) },
      { path: '/practice', element: lazyEl(<Practice />) },
    ],
  },
]);

export function App() {
  return (
    <SessionProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </SessionProvider>
  );
}
