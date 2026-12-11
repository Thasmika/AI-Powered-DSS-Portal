import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { NotificationListView, NotificationView } from '@dss/shared';
import { api } from '../api/client.ts';
import { toApiError, useApi } from '../api/use-api.ts';
import { FormMessage } from '../components/Field.tsx';
import { formatDateTime } from '../format.ts';
import { noticesChanged } from '../layout/notices-changed.ts';

/** The latest notices of the person signed in (Step 8). Opening one marks it read. */
export function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, error, reload } = useApi<NotificationListView>(
    `/notifications${unreadOnly ? '?unread=1' : ''}`,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const navigate = useNavigate();

  async function markRead(notice: NotificationView) {
    if (notice.readAt) return;
    await api(`/notifications/${notice.id}/read`, { method: 'POST' });
    noticesChanged();
  }

  async function open(notice: NotificationView) {
    setActionError(null);
    try {
      await markRead(notice);
      if (notice.link) navigate(notice.link);
      else reload();
    } catch (caught) {
      setActionError(toApiError(caught).message);
    }
  }

  async function markAll() {
    setActionError(null);
    try {
      await api('/notifications/read-all', { method: 'POST' });
      noticesChanged();
      reload();
    } catch (caught) {
      setActionError(toApiError(caught).message);
    }
  }

  return (
    <section>
      <div className="page-header">
        <h1>Notices</h1>
        <button
          type="button"
          className="button-secondary"
          onClick={markAll}
          disabled={!data || data.unread === 0}
        >
          Mark all as read
        </button>
      </div>
      <label className="toolbar-filter">
        <input
          type="checkbox"
          checked={unreadOnly}
          onChange={(e) => setUnreadOnly(e.target.checked)}
        />{' '}
        <span>Unread only</span>
      </label>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      {actionError && <FormMessage kind="error">{actionError}</FormMessage>}
      {!data && !error && <p>Loading…</p>}
      {data?.items.length === 0 && <p>No notices.</p>}
      <ul className="notice-list">
        {data?.items.map((notice) => (
          <li key={notice.id} className={notice.readAt ? 'notice' : 'notice notice-unread'}>
            <div className="notice-head">
              <strong>{notice.title}</strong>
              <span className="field-hint">{formatDateTime(notice.createdAt)}</span>
            </div>
            <p className="notice-body">{notice.body}</p>
            <div className="form-actions">
              {notice.link && (
                <button type="button" className="button-secondary" onClick={() => open(notice)}>
                  Open
                </button>
              )}
              {!notice.readAt && (
                <button
                  type="button"
                  className="button-quiet"
                  onClick={() =>
                    markRead(notice).then(reload, (caught: unknown) =>
                      setActionError(toApiError(caught).message),
                    )
                  }
                >
                  Mark as read
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {data && data.items.length >= 30 && (
        <p className="field-hint">The latest 30 notices are shown.</p>
      )}
    </section>
  );
}
