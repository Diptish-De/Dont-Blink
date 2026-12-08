import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, useParams } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppShell, FocusShell } from './components/layout/AppShell.tsx';
import { RequireUser } from './components/layout/RequireUser.tsx';
import { Spinner } from './components/ui/Spinner.tsx';
import { ToastProvider } from './components/ui/Toast.tsx';
import { SessionProvider } from './features/auth/session.tsx';
import { Landing } from './pages/Landing.tsx';
import { NotFound } from './pages/NotFound.tsx';

// Screens that pull in the computer-vision runtime are split out so the
// landing page stays light.
const Home = lazy(() => import('./pages/Home.tsx'));
const AuthPage = lazy(() => import('./pages/AuthPage.tsx'));
const QuickMatch = lazy(() => import('./pages/QuickMatch.tsx'));
const FriendRoom = lazy(() => import('./pages/FriendRoom.tsx'));
const Room = lazy(() => import('./pages/Room.tsx'));
const Practice = lazy(() => import('./pages/Practice.tsx'));
const Leaderboard = lazy(() => import('./pages/Leaderboard.tsx'));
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
const gated = (node: ReactNode) => lazyEl(<RequireUser>{node}</RequireUser>);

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
      { path: '/login', element: lazyEl(<AuthPage mode="login" />) },
      { path: '/signup', element: lazyEl(<AuthPage mode="signup" />) },
      { path: '/home', element: gated(<Home />) },
      { path: '/leaderboard', element: lazyEl(<Leaderboard />) },
      { path: '/settings', element: gated(<Settings />) },
      { path: '/privacy', element: lazyEl(<Privacy />) },
      { path: '*', element: <NotFound /> },
    ],
  },
  {
    element: <FocusShell />,
    children: [
      { path: '/play', element: gated(<QuickMatch />) },
      { path: '/friend', element: gated(<FriendRoom />) },
      { path: '/room/:code', element: gated(<RoomRoute />) },
      { path: '/practice', element: gated(<Practice />) },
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
