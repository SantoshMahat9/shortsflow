import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { KeyRound, Loader2, Lock, LogIn } from 'lucide-react';
import { AUTH_REQUIRED_EVENT, AuthStatus, getAuthStatus, login, logout, setupPassword } from '../api';
import { BrandLogo } from './BrandLogo';

interface AuthContextValue {
  status: AuthStatus;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

/** Shows the login (or first-time password) screen until the backend accepts this browser's session. */
export const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await getAuthStatus());
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'ShortsFlow is not reachable');
    }
  }, []);

  useEffect(() => {
    refresh();
    // Any API call answered with 401 (session expired, password changed elsewhere) returns here.
    const onRequired = () => setStatus((s) => (s ? { ...s, authenticated: false } : s));
    window.addEventListener(AUTH_REQUIRED_EVENT, onRequired);
    // Coming back to the tab (e.g. after the password was changed on another device) re-checks the login,
    // so screens that show already-loaded data do not stay open.
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.removeEventListener(AUTH_REQUIRED_EVENT, onRequired);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refresh]);

  const signOut = useCallback(async () => {
    await logout().catch(() => {});
    await refresh();
  }, [refresh]);

  if (!status) {
    return (
      <Screen>
        {loadError ? (
          <div className="space-y-3 text-center">
            <p className="text-sm text-red-300">{loadError}</p>
            <button type="button" onClick={refresh} className="rounded-lg bg-primary-container px-4 py-2 text-xs font-semibold text-white cursor-pointer">
              Try again
            </button>
          </div>
        ) : (
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" />
        )}
      </Screen>
    );
  }

  if (!status.authenticated) {
    return <LoginScreen status={status} onDone={setStatus} />;
  }

  return <AuthContext.Provider value={{ status, signOut }}>{children}</AuthContext.Provider>;
};

const Screen: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="min-h-screen bg-surface-container-lowest text-on-surface flex items-center justify-center p-4">
    <div className="w-full max-w-sm space-y-6 rounded-2xl border border-outline-variant/25 bg-surface-container-low p-6 shadow-2xl">
      <div className="flex items-center justify-center gap-2.5">
        <BrandLogo className="h-9 w-9" />
        <span className="font-headline text-xl font-bold">ShortsFlow</span>
      </div>
      {children}
    </div>
  </div>
);

const LoginScreen: React.FC<{ status: AuthStatus; onDone: (s: AuthStatus) => void }> = ({ status, onDone }) => {
  const creating = !status.password_set;
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (creating && !status.can_setup) {
    return (
      <Screen>
        <div className="space-y-2 text-center">
          <Lock className="mx-auto h-6 w-6 text-primary" />
          <p className="text-sm font-semibold">No password yet</p>
          <p className="text-xs text-on-surface-variant">
            For safety, the password can only be created on the PC that runs ShortsFlow: open
            <span className="font-code"> http://localhost:8010 </span>
            there, create it, then log in here. With Docker or on a server, set APP_PASSWORD in .env instead.
          </p>
        </div>
      </Screen>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (creating && password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      onDone(creating ? await setupPassword(password) : await login(password));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message.replace(/ \(HTTP \d+\)$/, '') : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const field =
    'w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none';

  return (
    <Screen>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-1 text-center">
          <p className="text-sm font-semibold">{creating ? 'Create your password' : 'Log in'}</p>
          <p className="text-xs text-on-surface-variant">
            {creating
              ? 'Only people with this password can open ShortsFlow, from this PC or any other device.'
              : 'Enter your ShortsFlow password.'}
          </p>
        </div>
        <input
          type="password"
          autoFocus
          autoComplete={creating ? 'new-password' : 'current-password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={creating ? 'New password (8+ characters)' : 'Password'}
          aria-label="Password"
          className={field}
        />
        {creating && (
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Type it again"
            aria-label="Confirm password"
            className={field}
          />
        )}
        {error && <p className="text-xs text-red-300">{error}</p>}
        <button
          type="submit"
          disabled={busy || !password || (creating && !confirm)}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary-container py-2.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : creating ? <KeyRound className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
          {creating ? 'Create password' : 'Log in'}
        </button>
        {creating && (
          <p className="text-[11px] text-outline">
            Forgot it later? On this PC run <span className="font-code">python -m app.reset_password</span> in
            shortsflow/backend; your videos stay.
          </p>
        )}
      </form>
    </Screen>
  );
};
