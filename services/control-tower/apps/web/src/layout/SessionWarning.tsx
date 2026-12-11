import { useEffect, useRef, useState } from 'react';
import { SESSION_WARNING_MINUTES, type CurrentUser, type SessionTiming } from '@dss/shared';
import { api } from '../api/client.ts';
import { formatDateTime } from '../format.ts';

const CHECK_EVERY_MS = 60_000;

/**
 * Warns a few minutes before the session ends and lets the person stay signed in.
 * Checking is passive on the server, so the check itself never keeps a session open.
 * When the maximum length is reached, staying is not possible; the warning says when it ends.
 */
export function SessionWarning() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [timing, setTiming] = useState<SessionTiming | null>(null);
  const [staying, setStaying] = useState(false);

  useEffect(() => {
    let stopped = false;
    async function check() {
      try {
        const next = await api<SessionTiming>('/auth/session');
        if (!stopped) setTiming(next);
      } catch {
        // A 401 is handled by the API client; other errors wait for the next check.
      }
    }
    void check();
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, []);

  const minutesLeft = timing
    ? (Date.parse(timing.endsAt) - Date.parse(timing.now)) / 60_000
    : Number.POSITIVE_INFINITY;
  const open = minutesLeft <= SESSION_WARNING_MINUTES;
  const atMaximum = timing !== null && timing.endsAt === timing.expiresAt;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  async function stay() {
    setStaying(true);
    try {
      await api<CurrentUser>('/auth/me');
      setTiming(await api<SessionTiming>('/auth/session'));
    } finally {
      setStaying(false);
    }
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby="session-warning-title">
      <h2 id="session-warning-title">Your session is about to end</h2>
      {timing && atMaximum ? (
        <p>
          You have been signed in for the longest time allowed. The session ends at{' '}
          {formatDateTime(timing.endsAt)}. Save your work, then sign in again.
        </p>
      ) : (
        <p>
          You will be signed out at {timing ? formatDateTime(timing.endsAt) : 'any moment'} because
          the system has not been used for a while.
        </p>
      )}
      <div className="dialog-actions">
        {!atMaximum && (
          <button type="button" className="button-primary" onClick={stay} disabled={staying}>
            {staying ? 'Keeping you signed in...' : 'Stay signed in'}
          </button>
        )}
        <button type="button" className="button-secondary" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}
