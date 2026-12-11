import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { dateTime, longDate, pct } from '../format.js';
import { RemoveReportDialog } from '../components/ConfirmDialog.jsx';

export default function History({ user, navigate }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  const load = () =>
    api('/reports')
      .then(setRows)
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const [removing, setRemoving] = useState(null);

  return (
    <div className="page">
      <RemoveReportDialog
        report={removing}
        onClose={() => setRemoving(null)}
        onDone={() => {
          setRemoving(null);
          load();
        }}
      />
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1 · CBM Utilization</p>
          <h1>Report history</h1>
          <p className="muted">Every uploaded Summary sheet, one report per date.</p>
        </div>
        <button className="btn primary" onClick={() => navigate('/upload')}>
          + New report
        </button>
      </div>

      {error && <div className="alert">{error}</div>}
      {!rows && !error && (
        <div className="panel center">
          <span className="spinner" /> Loading…
        </div>
      )}
      {rows && rows.length === 0 && (
        <div className="panel center empty">
          <p>No reports yet.</p>
          <button className="btn primary" onClick={() => navigate('/upload')}>
            Upload the first Summary sheet
          </button>
        </div>
      )}
      {rows && rows.length > 0 && (
        <div className="panel table-wrap">
          <table className="rtable hover">
            <thead>
              <tr>
                <th className="left">Report date</th>
                <th className="left">File</th>
                <th>Sri Lanka index</th>
                <th>India index</th>
                <th>Malaysia index</th>
                <th>Indonesia index</th>
                <th className="left">Uploaded</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => navigate(`/report/${r.id}`)}>
                  <td className="left strong">
                    {longDate(r.reportDate)}
                    {r.warnings > 0 && <span className="chip warn tiny">{r.warnings} to check</span>}
                  </td>
                  <td className="left muted">{r.fileName}</td>
                  <td>{pct(r.slIndex)}</td>
                  <td>{pct(r.indiaIndex)}</td>
                  <td>{pct(r.malaysiaIndex)}</td>
                  <td>{pct(r.indonesiaIndex)}</td>
                  <td className="left muted">
                    {r.uploadedBy} · {dateTime(r.uploadedAt)}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <button className="btn ghost sm" onClick={() => navigate(`/report/${r.id}`)}>
                      Open
                    </button>
                    {user.role === 'admin' && (
                      <button className="btn danger sm" onClick={() => setRemoving(r)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
