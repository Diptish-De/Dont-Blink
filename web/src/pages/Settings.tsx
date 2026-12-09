import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AVATAR_STYLES, PLAYER_NAME_MAX, type Avatar as AvatarLook } from '#shared/game.ts';
import { Avatar } from '../components/brand/Avatar.tsx';
import { Page } from '../components/layout/AppShell.tsx';
import { Button } from '../components/ui/Button.tsx';
import { IconCamera, IconCameraOff, IconRefresh } from '../components/ui/icons.tsx';
import { Field, Toggle } from '../components/ui/primitives.tsx';
import { useToast } from '../components/ui/Toast.tsx';
import { checkName, useSession } from '../features/auth/session.tsx';
import { camera, cameraSupport } from '../features/camera/camera.ts';
import { LocalVideo } from '../features/camera/CameraPanel.tsx';
import { ApiError } from '../lib/api.ts';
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

const randomAvatar = (): AvatarLook => ({ hue: Math.floor(Math.random() * 360), style: Math.floor(Math.random() * AVATAR_STYLES) });

function PlayerSection() {
  const { user, setPlayer } = useSession();
  const toast = useToast();
  const [name, setName] = useState(() => user?.username ?? prefs.get().playerName);
  const [avatar, setAvatar] = useState<AvatarLook>(() => user?.avatar ?? randomAvatar());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // The session can arrive after first paint.
  useEffect(() => {
    if (!user) return;
    setName((n) => n || user.username);
    setAvatar(user.avatar);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = !user || name.trim() !== user.username || avatar.hue !== user.avatar.hue || avatar.style !== user.avatar.style;
  const save = async () => {
    const checked = checkName(name);
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const u = await setPlayer(checked.name, avatar);
      setName(u.username);
      toast({ title: 'Saved', tone: 'success', durationMs: 2000 });
    } catch (e) {
      if (e instanceof ApiError && e.field === 'name') setError(e.message);
      else toast({ title: e instanceof ApiError ? e.message : 'Couldn’t save.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title="Player">
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
        <div className="flex flex-col items-center gap-2">
          <Avatar avatar={avatar} size={88} ring />
          <button className="flex items-center gap-1.5 text-sm text-fog-400 hover:text-fog-50" onClick={() => setAvatar(randomAvatar())}>
            <IconRefresh size={14} /> New look
          </button>
        </div>
        <form
          className="w-full flex-1 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field
            label="Name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            maxLength={PLAYER_NAME_MAX}
            autoComplete="nickname"
            placeholder="Your name"
            hint="Opponents see this. It doesn’t need to be unique."
            error={error}
          />
          <Button type="submit" disabled={!dirty} loading={saving}>
            Save
          </Button>
        </form>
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
  const p = useStore(prefs);
  return (
    <Section title="Preferences">
      <div className="space-y-5">
        <Toggle
          checked={p.shareVideo}
          onChange={(v) => prefs.patch({ shareVideo: v })}
          label="Show my video to opponents"
          description="Sent directly to them, encrypted. When off, they see your avatar."
        />
        <Toggle checked={p.soundOn} onChange={(v) => prefs.patch({ soundOn: v })} label="Sound effects" />
      </div>
      <p className="mt-5 text-sm text-fog-500">
        See{' '}
        <Link to="/privacy" className="text-fog-300 underline-offset-4 hover:underline">
          what is sent and kept
        </Link>
        .
      </p>
    </Section>
  );
}

export default function Settings() {
  return (
    <Page className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="font-display text-6xl">Settings</h1>
      <div className="mt-8 space-y-4">
        <PlayerSection />
        <PreferencesSection />
        <CameraSection />
      </div>
    </Page>
  );
}
