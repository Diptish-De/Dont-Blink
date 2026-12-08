import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { USERNAME_RE } from '#shared/game.ts';
import { Page } from '../components/layout/AppShell.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Field } from '../components/ui/primitives.tsx';
import { useToast } from '../components/ui/Toast.tsx';
import { useSession } from '../features/auth/session.tsx';
import { api, ApiError } from '../lib/api.ts';

export default function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { user, setUser } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [username, setUsername] = useState(user?.isGuest ? user.username : '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isSignup = mode === 'signup';

  useEffect(() => {
    setErrors({});
    setFormError(null);
  }, [mode]);

  // The session may arrive after first render (fresh page load): offer the
  // guest's current name once it does, unless something was already typed.
  useEffect(() => {
    if (user?.isGuest) setUsername((current) => current || user.username);
  }, [user]);

  // Registered players have nothing to do here.
  useEffect(() => {
    if (user && !user.isGuest) navigate('/home', { replace: true });
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (isSignup && !USERNAME_RE.test(username.trim())) next.username = 'Use 3–20 letters, numbers or underscores.';
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) next.email = 'Enter a valid email address.';
    if (isSignup ? password.length < 8 : password.length === 0) next.password = isSignup ? 'Use at least 8 characters.' : 'Enter your password.';
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length) return;

    setBusy(true);
    try {
      const { user: u } = isSignup
        ? await api.signup({ username: username.trim(), email: email.trim(), password })
        : await api.login({ email: email.trim(), password });
      setUser(u);
      toast({ title: isSignup ? `Welcome, ${u.username}` : `Welcome back, ${u.username}`, tone: 'success' });
      navigate('/home', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.field) setErrors({ [err.field]: err.message });
      else setFormError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page className="mx-auto flex min-h-[80dvh] max-w-md flex-col justify-center px-5 py-12">
      <h1 className="font-display text-6xl">{isSignup ? 'Create account' : 'Welcome back'}</h1>
      <p className="mt-3 text-fog-400">
        {isSignup ? (user?.isGuest ? 'Your guest stats come with you.' : 'Keep your stats on any device.') : 'Sign in to keep playing.'}
      </p>

      <form onSubmit={submit} noValidate className="mt-8 space-y-4">
        {formError && (
          <p role="alert" className="rounded-xl bg-blood-500/10 p-3 text-sm text-blood-300 ring-1 ring-blood-500/25">
            {formError}
          </p>
        )}
        {isSignup && (
          <Field label="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" maxLength={20} error={errors.username} />
        )}
        <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" error={errors.email} />
        <Field
          label="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={isSignup ? 'new-password' : 'current-password'}
          error={errors.password}
          hint={isSignup ? 'At least 8 characters.' : undefined}
        />
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          {isSignup ? 'Create account' : 'Sign in'}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-fog-400">
        {isSignup ? (
          <>
            Already have an account?{' '}
            <Link to="/login" className="font-medium text-fog-50 underline-offset-4 hover:underline">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New here?{' '}
            <Link to="/signup" className="font-medium text-fog-50 underline-offset-4 hover:underline">
              Create an account
            </Link>{' '}
            or{' '}
            <Link to="/play" className="font-medium text-fog-50 underline-offset-4 hover:underline">
              play as a guest
            </Link>
          </>
        )}
      </p>
      {!isSignup && user?.isGuest && (
        <p className="mt-3 text-center text-xs text-fog-500">Signing in switches away from your current guest profile ({user.username}).</p>
      )}
    </Page>
  );
}
