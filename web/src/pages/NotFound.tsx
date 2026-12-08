import { Eye } from '../components/brand/Eye.tsx';
import { Page } from '../components/layout/AppShell.tsx';
import { ButtonLink } from '../components/ui/Button.tsx';

export function NotFound() {
  return (
    <Page className="mx-auto flex min-h-[70dvh] max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex gap-3">
        <Eye closed={0.85} className="w-20" />
        <Eye closed={0.85} className="w-20" />
      </div>
      <p className="eyebrow mt-8">404</p>
      <h1 className="font-display mt-2 text-6xl sm:text-7xl">Nothing to see here</h1>
      <p className="mt-3 text-fog-400">This page doesn’t exist — or it blinked and vanished.</p>
      <div className="mt-8 flex gap-3">
        <ButtonLink to="/">Go home</ButtonLink>
        <ButtonLink to="/leaderboard" variant="secondary">
          Leaderboard
        </ButtonLink>
      </div>
    </Page>
  );
}
