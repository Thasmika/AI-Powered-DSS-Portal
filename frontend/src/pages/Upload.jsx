import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { longDate, pct, shortDate, todayIso } from '../format.js';
import Processing from '../components/Processing.jsx';
import { RemoveReportDialog } from '../components/ConfirmDialog.jsx';

export default function Upload({ user, navigate }) {
  const [removing, setRemoving] = useState(null);
  const [file, setFile] = useState(null);
  const [date, setDate] = useState(todayIso());
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [recent, setRecent] = useState([]);
  const input = useRef(null);

  const loadRecent = () =>
    api('/reports')
      .then((r) => setRecent(r.slice(0, 5)))
      .catch(() => {});
  useEffect(() => {
    loadRecent();
  }, []);

  const pick = (f) => {
    setError('');
    if (!f) return;
    if (!/\.(xlsx|xlsm|xls)$/i.test(f.name)) {
      setError('Please choose the Summary Excel file (.xlsx).');
      return;
    }
    setFile(f);
  };

  const existing = recent.find((r) => r.reportDate === date);

  const submit = async () => {
    if (!file) return setError('Choose the Summary Excel file first.');
    setBusy(true);
    setDone(false);
    setError('');
    const form = new FormData();
    form.append('file', file);
    form.append('reportDate', date);
    const started = Date.now();
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const { id } = await api('/reports', { method: 'POST', form });
      // Let the processing animation play through its steps before opening the report.
      await wait(Math.max(0, 2900 - (Date.now() - started)));
      setDone(true);
      await wait(700);
      navigate(`/report/${id}`);
    } catch (e) {
      await wait(Math.max(0, 900 - (Date.now() - started)));
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="page">
      {busy && <Processing done={done} fileName={file?.name} />}
      <RemoveReportDialog
        report={removing}
        onClose={() => setRemoving(null)}
        onDone={() => {
          setRemoving(null);
          loadRecent();
        }}
      />
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1 · CBM Utilization</p>
          <h1>Generate Result Report</h1>
          <p className="muted">Upload today’s Summary Excel sheet. The portal reads the CBM figures and builds the full report with every chart.</p>
        </div>
      </div>

      <div className="upload-grid">
        <div className="panel">
          <div
            className={`drop ${drag ? 'over' : ''} ${file ? 'has' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              pick(e.dataTransfer.files?.[0]);
            }}
            onClick={() => input.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
          >
            <input ref={input} type="file" accept=".xlsx,.xlsm,.xls" hidden onChange={(e) => pick(e.target.files?.[0])} />
            <div className="drop-icon">
              <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                <path d="M14 3v5h5M9 13l2 2 4-4" />
              </svg>
            </div>
            {file ? (
              <>
                <strong>{file.name}</strong>
                <span className="muted">{(file.size / 1024).toFixed(0)} KB · click to choose another file</span>
              </>
            ) : (
              <>
                <strong>Drop the Summary Excel file here</strong>
                <span className="muted">or click to browse (.xlsx)</span>
              </>
            )}
          </div>

          <div className="form-row">
            <label className="field">
              <span>Report date</span>
              <input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
            </label>
            <button className="btn primary lg" onClick={submit} disabled={busy || !file}>
              {busy ? (
                <>
                  <span className="spinner light" /> Generating…
                </>
              ) : (
                'Generate report'
              )}
            </button>
          </div>
          {existing && !error && <div className="note">A report for {longDate(date)} already exists. Generating again will replace it.</div>}
          {error && <div className="alert">{error}</div>}
        </div>

        <div className="panel">
          <h3 className="panel-title">What the report includes</h3>
          <ul className="checklist">
            <li>Indonesia &amp; Malaysia: Sellable Space Index, occupancy charts, 3 trend lines, summary</li>
            <li>India (VIP): Sellable Space Index, occupancy chart, trend line, summary</li>
            <li>Sri Lanka: Sellable Space Index, sellable space and occupancy charts, 5 trend lines, summary with opportunity cost, minimum commitment table</li>
          </ul>
          <p className="fine">
            Save the Summary sheet in Excel after its links refresh. The portal reads the values Excel last calculated.
          </p>
        </div>
      </div>

      {recent.length > 0 && (
        <div className="panel">
          <div className="panel-row">
            <h3 className="panel-title">Recent reports</h3>
            <button className="btn ghost sm" onClick={() => navigate('/history')}>
              View all
            </button>
          </div>
          <div className="recent">
            {recent.map((r) => (
              <div key={r.id} className="recent-row">
                <button className="recent-item" onClick={() => navigate(`/report/${r.id}`)}>
                  <span className="recent-date">{shortDate(r.reportDate)}</span>
                  <span className="recent-kpi">
                    Sri Lanka <b>{pct(r.slIndex)}</b>
                  </span>
                  <span className="recent-kpi">
                    India <b>{pct(r.indiaIndex)}</b>
                  </span>
                  <span className="recent-kpi">
                    Malaysia <b>{pct(r.malaysiaIndex)}</b>
                  </span>
                </button>
                {user?.role === 'admin' && (
                  <button className="icon-remove" title={`Remove report for ${longDate(r.reportDate)}`} aria-label={`Remove report for ${longDate(r.reportDate)}`} onClick={() => setRemoving(r)}>
                    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
                    </svg>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
