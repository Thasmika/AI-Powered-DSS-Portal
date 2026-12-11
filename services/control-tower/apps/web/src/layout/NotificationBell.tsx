import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { api } from '../api/client.ts';
import { NOTICES_CHANGED } from './notices-changed.ts';

/** The bell asks for the count this often (Step 8). The call is not counted as activity. */
const REFRESH_MS = 60_000;

/** Top bar link to the notices, with the unread count. */
export function NotificationBell() {
  const [unread, setUnread] = useState(0);
  const { pathname } = useLocation();

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api<{ unread: number }>('/notifications/unread-count').then(
        (r) => !cancelled && setUnread(r.unread),
        () => undefined,
      );
    void load();
    const timer = setInterval(load, REFRESH_MS);
    const refresh = () => void load();
    window.addEventListener(NOTICES_CHANGED, refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener(NOTICES_CHANGED, refresh);
    };
  }, [pathname]);

  const label = unread === 0 ? 'Notices, none unread' : `Notices, ${unread} unread`;
  return (
    <NavLink to="/notifications" className="bell" aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path
          d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6zm-2 15a2 2 0 0 0 4 0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
      {unread > 0 && <span className="bell-count">{unread > 99 ? '99+' : unread}</span>}
    </NavLink>
  );
}
