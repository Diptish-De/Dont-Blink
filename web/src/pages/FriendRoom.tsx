import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { normalizeRoomCode, ROOM_CODE_LENGTH, ROOM_CODE_RE } from '#shared/game.ts';
import { Logo } from '../components/brand/Logo.tsx';
import { Button } from '../components/ui/Button.tsx';
import { IconArrowLeft, IconArrowRight, IconPlus } from '../components/ui/icons.tsx';
import { useToast } from '../components/ui/Toast.tsx';
import { game } from '../features/realtime/socket.ts';
import { useStore } from '../lib/store.ts';

export default function FriendRoom() {
  const g = useStore(game.store);
  const navigate = useNavigate();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  // A freshly created private room → go to it.
  useEffect(() => {
    if (creating && g.room?.kind === 'private') navigate(`/room/${g.room.code}`);
  }, [creating, g.room]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () =>
      game.on('error', (e) => {
        if (e.context !== 'room:create') return;
        setCreating(false);
        toast({ title: e.message, tone: 'error' });
      }),
    [toast],
  );

  const create = () => {
    if (g.room) {
      navigate(`/room/${g.room.code}`);
      return;
    }
    setCreating(true);
    if (!game.send({ type: 'room:create' })) {
      setCreating(false);
      toast({ title: 'Not connected yet', description: 'Give it a second and try again.', tone: 'warning' });
    }
  };

  const normalized = normalizeRoomCode(code);
  const valid = ROOM_CODE_RE.test(normalized);

  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-10 sm:px-6">
      <header className="flex h-16 items-center justify-between">
        <button onClick={() => navigate('/home')} className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-fog-400 hover:text-fog-50">
          <IconArrowLeft size={18} /> Back
        </button>
        <Logo to={null} className="!text-xl" />
        <span className="w-16" />
      </header>

      <div className="flex flex-1 flex-col justify-center py-8">
        <p className="eyebrow text-center">Play with a friend</p>
        <h1 className="font-display mt-3 text-center text-[clamp(3.2rem,10vw,6.5rem)]">Settle it.</h1>
        <p className="mx-auto mt-3 max-w-md text-center text-fog-400">Share the code or link. Rematch as many times as you like.</p>

        <div className="mt-12 grid gap-5 md:grid-cols-2">
          <section className="surface flex flex-col p-7">
            <span className="grid size-12 place-items-center rounded-2xl bg-blood-500/12 text-blood-500">
              <IconPlus size={24} />
            </span>
            <h2 className="font-display mt-6 text-4xl">Create a room</h2>
            <p className="mt-2 flex-1 text-fog-400">Get a code and an invite link to send to your rival.</p>
            <Button size="lg" className="mt-8" onClick={create} loading={creating}>
              Create room
            </Button>
          </section>

          <section className="surface flex flex-col p-7">
            <h2 className="font-display text-4xl">Join with a code</h2>
            <p className="mt-2 text-fog-400">Got a code from a friend? Enter it here.</p>
            <form
              className="mt-6 flex flex-1 flex-col justify-end gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (valid) navigate(`/room/${normalized}`);
              }}
            >
              <label htmlFor="room-code" className="sr-only">
                Room code
              </label>
              <input
                id="room-code"
                ref={inputRef}
                value={code}
                onChange={(e) => setCode(normalizeRoomCode(e.target.value).slice(0, ROOM_CODE_LENGTH))}
                placeholder="K7Q2XM"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                inputMode="text"
                className="h-16 w-full rounded-2xl bg-ink-900 text-center font-mono text-3xl font-semibold tracking-[0.4em] text-fog-50 ring-1 ring-white/10 placeholder:text-fog-500/50 focus:outline-none focus:ring-2 focus:ring-blood-500/70"
              />
              <Button type="submit" size="lg" variant="secondary" disabled={!valid} icon={<IconArrowRight size={18} />}>
                Join room
              </Button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
