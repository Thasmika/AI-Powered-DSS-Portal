import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { longDate } from '../format.js';

/**
 * Confirmation dialog for removing a generated report.
 * report: { id, reportDate, fileName } | null (null = closed)
 * onDone(): called after the report was removed.
 * Other modules can pass their own `path` (API to DELETE), `title`, `message` and `confirmLabel`.
 */
export function RemoveReportDialog({ report, onClose, onDone, path, title = 'Remove this report?', message, confirmLabel = 'Remove report' }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    setBusy(false);
    if (!report) return undefined;
    const onKey = (e) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [report]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!report) return null;

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await api(path || `/reports/${report.id}`, { method: 'DELETE' });
      onDone(report);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop no-print" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="rm-title">
        <div className="dialog-icon">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
          </svg>
        </div>
        <h3 id="rm-title">{title}</h3>
        {message ? <p>{message}</p> : <p>
          The Result Report for <strong>{longDate(report.reportDate)}</strong>
          {report.fileName ? <> ({report.fileName})</> : null} will be removed, and its point is taken out of the trend lines.
          This cannot be undone. You can generate it again by uploading the Summary sheet.
        </p>}
        {error && <div className="alert">{error}</div>}
        <div className="dialog-actions">
          <button className="btn ghost" onClick={onClose} disabled={busy} autoFocus>
            Cancel
          </button>
          <button className="btn danger-solid" onClick={remove} disabled={busy}>
            {busy ? (
              <>
                <span className="spinner light" /> Removing…
              </>
            ) : (
              confirmLabel
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
