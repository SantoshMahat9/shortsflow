import React, { useState } from 'react';
import { KeyRound, Loader2, LogOut, UserRound, X } from 'lucide-react';
import { changePassword } from '../api';
import { useAuth } from './AuthGate';

/** Header button: log out, or change the password (which signs every other device out). */
export const AccountMenu: React.FC = () => {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (!auth) return null;

  const close = () => {
    setOpen(false);
    setChanging(false);
    setCurrent('');
    setNext('');
    setConfirm('');
    setMessage(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) {
      setMessage({ ok: false, text: 'The new passwords do not match.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await changePassword(current, next);
      setMessage({ ok: true, text: 'Password changed. Other devices must log in again.' });
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err: unknown) {
      setMessage({ ok: false, text: err instanceof Error ? err.message.replace(/ \(HTTP \d+\)$/, '') : 'Could not change it' });
    } finally {
      setBusy(false);
    }
  };

  const field =
    'w-full rounded-lg border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface focus:border-primary focus:outline-none';

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-label="Account"
        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-outline-variant/25 bg-surface-container text-on-surface-variant hover:text-on-surface cursor-pointer"
      >
        <UserRound className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-72 space-y-2 rounded-xl border border-outline-variant/30 bg-surface-container-low p-3 shadow-2xl">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface">Account</span>
            <button type="button" onClick={close} aria-label="Close" className="text-outline hover:text-on-surface cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
          {changing ? (
            auth.status.password_from_env ? (
              <p className="text-[11px] text-on-surface-variant">
                This password is set by APP_PASSWORD in shortsflow/.env. Change it there and restart ShortsFlow.
              </p>
            ) : (
              <form onSubmit={submit} className="space-y-2">
                <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" aria-label="Current password" className={field} />
                <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password (8+ characters)" aria-label="New password" className={field} />
                <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="New password again" aria-label="Confirm new password" className={field} />
                {message && <p className={`text-[11px] ${message.ok ? 'text-tertiary' : 'text-red-300'}`}>{message.text}</p>}
                <button type="submit" disabled={busy || !current || !next || !confirm} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary-container py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer">
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Change password
                </button>
              </form>
            )
          ) : (
            <button type="button" onClick={() => setChanging(true)} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-on-surface hover:bg-surface-container-high cursor-pointer">
              <KeyRound className="h-4 w-4 text-primary" /> Change password
            </button>
          )}
          <button type="button" onClick={auth.signOut} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-red-300 hover:bg-red-500/10 cursor-pointer">
            <LogOut className="h-4 w-4" /> Log out
          </button>
        </div>
      )}
    </div>
  );
};
