import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { AVATAR_STYLES, USERNAME_RE } from '#shared/game.ts';
import { Avatar } from '../components/brand/Avatar.tsx';
import { Page } from '../components/layout/AppShell.tsx';
import { Button, ButtonLink } from '../components/ui/Button.tsx';
import { IconCamera, IconCameraOff, IconLogout, IconRefresh } from '../components/ui/icons.tsx';
import { Dialog, Field, Toggle } from '../components/ui/primitives.tsx';
import { useToast } from '../components/ui/Toast.tsx';
import { useSession } from '../features/auth/session.tsx';
import { camera, cameraSupport } from '../features/camera/camera.ts';
import { LocalVideo } from '../features/camera/CameraPanel.tsx';
import { api, ApiError } from '../lib/api.ts';
import { prefs } from '../lib/prefs.ts';
import { useStore } from '../lib/store.ts';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="surface p-5 sm:p-6">
      <h2 className="mb-5 text-sm font-semibold text-fog-400">{title}</h2>
      {children}
    </section>
  );
}

const randomAvatar = () => ({ hue: Math.floor(Math.random() * 360), style: Math.floor(Math.random() * AVATAR_STYLES) });

function ProfileSection() {
  const { user, setUser } = useSession();
  const toast = useToast();
  const [username, setUsername] = useState(user?.username ?? '');
  const [avatar, setAvatar] = useState(user?.avatar ?? { hue: 0, style: 0 });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!user) return null;

  const dirty = username.trim() !== user.username || avatar.hue !== user.avatar.hue || avatar.style !== user.avatar.style;
  const save = async () => {
    const name = username.trim();
    if (!USERNAME_RE.test(name)) {
      setError('Use 3–20 letters, numbers or underscores.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { user: u } = await api.updateMe({ username: name !== user.username ? name : undefined, avatar });
      setUser(u);
      toast({ title: 'Saved', tone: 'success', durationMs: 2000 });
    } catch (e) {
      if (e instanceof ApiError && e.field === 'username') setError(e.message);
      else toast({ title: e instanceof ApiError ? e.message : 'Couldn’t save.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title="Profile">
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
        <div className="flex flex-col items-center gap-2">
          <Avatar avatar={avatar} size={88} ring />
          <button className="flex items-center gap-1.5 text-sm text-fog-400 hover:text-fog-50" onClick={() => setAvatar(randomAvatar())}>
            <IconRefresh size={14} /> New look
          </button>
        </div>
        <div className="w-full flex-1 space-y-4">
          <Field
            label="Name"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              setError(null);
            }}
            maxLength={20}
            autoComplete="username"
            error={error}
          />
          <Button onClick={save} disabled={!dirty} loading={saving}>
            Save
          </Button>
        </div>
      </div>
    </Section>
  );
}

function CameraSection() {
  const cam = useStore(camera.store);
  const support = cameraSupport();

  // The preview is only for this page, so turn the camera off when leaving.
  useEffect(() => () => camera.stop(), []);

  return (
    <Section title="Camera">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-ink-900 ring-1 ring-white/[0.06]">
          {cam.status === 'active' ? (
            <LocalVideo process={false} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-fog-500">
              <IconCameraOff size={28} />
              {cam.status === 'requesting' ? 'Waiting for permission…' : cam.error ? `Camera error: ${cam.error}` : 'Camera is off'}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-4">
          {support && <p className="text-sm text-blood-300">{support === 'insecure' ? 'The camera needs a secure (HTTPS) connection.' : 'This browser doesn’t support camera access.'}</p>}
          {cam.permission === 'denied' && (
            <p className="text-sm text-blood-300">Camera access is blocked. Allow it from the camera icon in your address bar.</p>
          )}
          {cam.devices.length > 1 && (
            <div>
              <label htmlFor="camera-select" className="mb-1.5 block text-sm font-medium text-fog-300">
                Device
              </label>
              <select
                id="camera-select"
                value={cam.deviceId ?? ''}
                onChange={(e) => void camera.switchTo(e.target.value)}
                className="h-11 w-full rounded-xl bg-ink-900 px-3 text-fog-50 ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-blood-500/70"
              >
                {cam.devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {cam.status === 'active' ? (
            <Button variant="secondary" onClick={() => camera.stop()} icon={<IconCameraOff size={18} />}>
              Turn off
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => void camera.start()} disabled={!!support} loading={cam.status === 'requesting'} icon={<IconCamera size={18} />}>
              Test camera
            </Button>
          )}
          <p className="text-xs text-fog-500">Nothing is recorded. Blink detection runs on your device.</p>
        </div>
      </div>
    </Section>
  );
}

function PreferencesSection() {
  const { user, setUser } = useSession();
  const toast = useToast();
  const p = useStore(prefs);
  if (!user) return null;

  const setLeaderboard = async (showOnLeaderboard: boolean) => {
    try {
      const { user: u } = await api.updateMe({ showOnLeaderboard });
      setUser(u);
    } catch (e) {
      toast({ title: e instanceof ApiError ? e.message : 'Couldn’t save.', tone: 'error' });
    }
  };

  return (
    <Section title="Preferences">
      <div className="space-y-5">
        <Toggle
          checked={p.shareVideo}
          onChange={(v) => prefs.patch({ shareVideo: v })}
          label="Show my video to opponents"
          description="Sent directly to them, encrypted. When off, they see your avatar."
        />
        <Toggle checked={user.showOnLeaderboard} onChange={(v) => void setLeaderboard(v)} label="Appear on the leaderboard" />
        <Toggle checked={p.soundOn} onChange={(v) => prefs.patch({ soundOn: v })} label="Sound effects" />
      </div>
      <p className="mt-5 text-sm text-fog-500">
        See{' '}
        <Link to="/privacy" className="text-fog-300 underline-offset-4 hover:underline">
          what we send and store
        </Link>
        .
      </p>
    </Section>
  );
}

function AccountSection() {
  const { user, logout } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  if (!user) return null;

  const doLogout = async () => {
    camera.stop();
    await logout();
    navigate('/');
  };

  const doDelete = async () => {
    setDeleting(true);
    try {
      await api.deleteMe();
      camera.stop();
      await logout();
      toast({ title: 'Your account was deleted', tone: 'info' });
      navigate('/');
    } catch (e) {
      toast({ title: e instanceof ApiError ? e.message : 'Couldn’t delete your account.', tone: 'error' });
      setDeleting(false);
    }
  };

  return (
    <Section title="Account">
      {user.isGuest ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-fog-400">You’re a guest. Your stats live in this browser only, and logging out loses them.</p>
          <ButtonLink to="/signup" size="sm" className="shrink-0">
            Create account
          </ButtonLink>
        </div>
      ) : (
        <p className="text-sm text-fog-400">
          Signed in as <span className="font-medium text-fog-50">{user.email ?? user.username}</span>
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <Button variant="secondary" size="sm" onClick={doLogout} icon={<IconLogout size={16} />}>
          Log out
        </Button>
        <Button variant="ghost" size="sm" className="text-blood-400 hover:text-blood-300" onClick={() => setConfirmDelete(true)}>
          Delete account
        </Button>
      </div>

      <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete account?">
        <p className="text-fog-400">This permanently deletes your profile, stats and match history. Opponents will see “Deleted player” in their history. This can’t be undone.</p>
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={doDelete} loading={deleting}>
            Delete
          </Button>
        </div>
      </Dialog>
    </Section>
  );
}

export default function Settings() {
  return (
    <Page className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="font-display text-6xl">Settings</h1>
      <div className="mt-8 space-y-4">
        <ProfileSection />
        <PreferencesSection />
        <CameraSection />
        <AccountSection />
      </div>
    </Page>
  );
}
