import { useEffect, useState } from 'react';
import { recon } from '../../recon/api.js';
import { dateTime } from '../../format.js';
import Results from '../../recon/Results.jsx';
import { RemoveWeekDialog } from './ReconHistory.jsx';
import '../../recon/recon.css';

/** Module 1.4 · one saved week, reopened from the database: summary, drill-down, remarks, Excel. */
export default function ReconSaved({ id, user, navigate }) {
  const [year, week] = String(id).split('-').map(Number);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [remarks, setRemarks] = useState({});
  const [remarkSave, setRemarkSave] = useState('');
  const [removing, setRemoving] = useState(null);

  useEffect(() => {
    if (!year || !week) {
      setError('This address does not name a saved week.');
      return;
    }
    recon.savedRun(year, week).then(setResult, (e) => setError(e.message));
  }, [year, week]);

  // remarks are saved a moment after typing stops
  useEffect(() => {
    if (!result || !Object.keys(remarks).length) return;
    setRemarkSave('saving');
    const t = setTimeout(() => recon.saveSavedRemarks(year, week, remarks).then(() => setRemarkSave('saved'), () => setRemarkSave('error')), 700);
    return () => clearTimeout(t);
  }, [remarks, result, year, week]);

  const clients = result?.files?.filter((f) => f.kind === 'client') || [];
  const korber = result?.files?.filter((f) => f.kind === 'korber') || [];

  return (
    <div className="page recon">
      <RemoveWeekDialog run={removing} onClose={() => setRemoving(null)} onDone={() => navigate('/history')} />
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1.4 · Weekly Inventory Reconciliation</p>
          <h1>
            Week {week || '–'} · {year || '–'}
          </h1>
          {result && (
            <p className="muted">
              Saved reconciliation, run on {dateTime(result.ran_at)}. Remarks you type here are saved to this week.
            </p>
          )}
        </div>
        <div className="row">
          <button className="btn ghost" onClick={() => navigate('/history')}>
            ← Saved weeks
          </button>
          {result && user?.role === 'admin' && (
            <button className="btn danger" onClick={() => setRemoving({ year, week })}>
              Remove week
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert">{error}</div>}
      {!result && !error && <div className="spinner center">Loading…</div>}
      {result && (
        <div className="recon-main">
          <Results
            result={result}
            remarks={remarks}
            setRemarks={setRemarks}
            remarkSave={remarkSave}
            loadVariance={(rid) => recon.savedVariance(year, week, rid)}
            onExport={(r) => recon.exportSaved(year, week, r)}
            savedNote={`Saved week ${week} ${year}`}
          />
          {result.files?.length > 0 && (
            <section className="card">
              <h2>Reports used</h2>
              <p className="muted small">
                {clients.length} client report{clients.length === 1 ? '' : 's'} and {korber.length} Korber report{korber.length === 1 ? '' : 's'}. Only
                the names are kept; the files themselves were never stored.
              </p>
              <ul className="files-used">
                {result.files.map((f) => (
                  <li key={f.kind + f.file_name}>
                    {f.file_name} <span className="muted">· {f.report_type || 'not recognised'} · {Number(f.row_count || 0).toLocaleString()} rows</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
