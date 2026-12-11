import { useEffect, useState } from 'react';
import { recon } from '../../recon/api.js';
import { dateTime, longDate } from '../../format.js';
import { fmtQty } from '../../recon/format.js';
import { RemoveReportDialog } from '../../components/ConfirmDialog.jsx';
import '../../recon/recon.css';

/** Remove dialog for a saved week (admins). */
export function RemoveWeekDialog({ run, onClose, onDone }) {
  return (
    <RemoveReportDialog
      report={run}
      onClose={onClose}
      onDone={onDone}
      path={run ? `/recon/runs/${run.year}/${run.week}` : undefined}
      title="Remove this saved week?"
      confirmLabel="Remove week"
      message={
        run && (
          <>
            The saved reconciliation for <strong>Week {run.week} {run.year}</strong> (its summary, variance lines and remarks) will be removed. This
            cannot be undone. You can make it again by running that week's reports.
          </>
        )
      }
    />
  );
}

/** Module 1.4 · Saved weeks: one saved reconciliation per year and week number. */
export default function ReconHistory({ user, navigate }) {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);

  const load = () => recon.runs().then((r) => setRuns(r.runs || []), (e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  return (
    <div className="page recon">
      <RemoveWeekDialog
        run={removing}
        onClose={() => setRemoving(null)}
        onDone={() => {
          setRemoving(null);
          load();
        }}
      />
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1.4 · Weekly Inventory Reconciliation</p>
          <h1>Saved weeks</h1>
          <p className="muted">Every finished reconciliation, one per week number. Running a week again replaces its saved copy.</p>
        </div>
        <button className="btn primary" onClick={() => navigate('/new')}>
          + Reconcile a week
        </button>
      </div>

      {error && <div className="alert">{error}</div>}
      {!runs && !error && <div className="spinner center">Loading…</div>}
      {runs && !runs.length && (
        <section className="card">
          <p className="muted">No week has been saved yet. Reconcile a week and it is saved here automatically.</p>
        </section>
      )}
      {runs && runs.length > 0 && (
        <section className="card">
          <div className="scroll">
            <table className="files saved-list">
              <thead>
                <tr>
                  <th>Week</th>
                  <th>Report date</th>
                  <th className="r">Variance qty</th>
                  <th className="r">Variance lines</th>
                  <th className="r">Reports not received</th>
                  <th className="r">Files</th>
                  <th>Run on</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="click" onClick={() => navigate(`/week/${r.year}-${r.week}`)}>
                    <td>
                      <strong>
                        Week {r.week} · {r.year}
                      </strong>
                    </td>
                    <td>{r.report_date ? longDate(r.report_date) : '–'}</td>
                    <td className="n">{fmtQty(r.total_qty ?? 0)}</td>
                    <td className="n">{(r.total_lines ?? 0).toLocaleString()}</td>
                    <td className="n">{r.not_received || '–'}</td>
                    <td className="n">{r.files}</td>
                    <td className="muted">{dateTime(r.ran_at)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {user?.role === 'admin' && (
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
        </section>
      )}
    </div>
  );
}
