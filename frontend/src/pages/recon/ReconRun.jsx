import { useEffect, useMemo, useState } from 'react';
import { recon } from '../../recon/api.js';
import UploadStep from '../../recon/UploadStep.jsx';
import Results from '../../recon/Results.jsx';
import Pipeline from '../../recon/Pipeline.jsx';
import { isoWeek, longDate, parseDownloaded } from '../../recon/format.js';
import '../../recon/recon.css';

const STEPS = ['Client Reports', 'Korber Inventory Reports', 'Reconcile & Summary'];

/** Module 1.4 · Reconcile: upload client + Korber reports, run, check the summary, download Excel. */
export default function ReconRun({ navigate }) {
  const [st, setSt] = useState(null);
  const [step, setStep] = useState(0);
  const [err, setErr] = useState('');
  const [params, setParams] = useState({ year: new Date().getFullYear(), week: '', report_date: '', tol: 0.000001 });
  const [touched, setTouched] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [remarks, setRemarks] = useState({});
  const [remarkSave, setRemarkSave] = useState('');
  const [mapMsg, setMapMsg] = useState('');
  const [runJob, setRunJob] = useState(null);
  const [busy, setBusy] = useState({ client: 0, korber: 0 });
  const onBusy = (kind, n) => setBusy((b) => (b[kind] === n ? b : { ...b, [kind]: n }));
  const reading = busy.client + busy.korber;

  // remarks are saved to the database a moment after typing stops
  useEffect(() => {
    if (!result?.saved || !Object.keys(remarks).length) return;
    setRemarkSave('saving');
    const t = setTimeout(() => recon.saveRemarks(remarks).then(() => setRemarkSave('saved'), () => setRemarkSave('error')), 700);
    return () => clearTimeout(t);
  }, [remarks, result]);

  const refresh = () => recon.state().then(setSt, (e) => setErr(e.message));
  useEffect(() => {
    refresh();
  }, []);

  const files = st?.files || [];
  const clientFiles = files.filter((f) => f.kind === 'client');
  const korberFiles = files.filter((f) => f.kind === 'korber');

  // default week/date from the Korber "Downloaded Date" (report week = ISO week of download - 1)
  const suggested = useMemo(() => {
    const d = korberFiles.map((f) => parseDownloaded(f.downloaded)).find(Boolean);
    if (!d) return null;
    const w = isoWeek(d) - 1;
    return { report_date: d, week: w > 0 ? w : 52, year: Number(d.slice(0, 4)) };
  }, [korberFiles]);
  useEffect(() => {
    if (suggested && !touched) setParams((p) => ({ ...p, ...suggested }));
  }, [suggested, touched]);

  const korberOptions = useMemo(() => Object.fromEntries((st?.korber_codes || []).map((c) => [c, `Korber 3PL ${c}`])), [st]);
  const alreadySaved = st?.history?.includes(`${params.year}-W${String(params.week).padStart(2, '0')}`);

  async function runRecon() {
    setRunning(true);
    setErr('');
    setResult(null);
    setRunJob({ state: 'running', phase: 'Starting', steps: [] });
    try {
      const r = await recon.run({ ...params, week: Number(params.week), year: Number(params.year), tol: Number(params.tol) }, setRunJob);
      setResult(r);
      setRemarks({});
      setRemarkSave('');
      refresh();
    } catch (e) {
      setErr(e.message);
      setRunJob((j) => (j ? { ...j, state: 'error', error: e.message } : j));
    } finally {
      setRunning(false);
    }
  }

  /** Next week: last week is already saved, so drop its uploaded files and start again at Step 1. */
  const [resetting, setResetting] = useState(false);
  async function startNewWeek() {
    setResetting(true);
    setErr('');
    try {
      await recon.newWeek();
      setResult(null);
      setRunJob(null);
      setRemarks({});
      setRemarkSave('');
      setMapMsg('');
      setTouched(false);
      setParams((p) => ({ ...p, week: '', report_date: '' }));
      setStep(0);
      await refresh();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setErr(e.message);
    } finally {
      setResetting(false);
    }
  }

  // uploads still loaded from a week that was already reconciled (e.g. the page was opened again later)
  const leftover = !result && st?.last_run && files.length > 0 ? st.last_run : null;

  const set = (k) => (e) => {
    setTouched(true);
    setParams({ ...params, [k]: e.target.value });
  };

  return (
    <div className="page recon">
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1.4 · Weekly Inventory Reconciliation</p>
          <h1>Reconcile a week</h1>
          <p className="muted">
            Korber (HJ) warehouse stock against each client's own system (SAP · IFS · AX). Uploaded files are only read for the analysis and never
            stored; the finished result is saved under its week number.
          </p>
          {(reading > 0 || running) && (
            <div className="activity">
              <span className="pulse" />
              {running ? runJob?.phase || 'Reconciling…' : `Reading ${reading} file${reading === 1 ? '' : 's'}…`}
            </div>
          )}
        </div>
        <button className="btn ghost" onClick={() => navigate('/history')}>
          Saved weeks
        </button>
      </div>

      <nav className="stepper">
        {STEPS.map((s, i) => {
          const count = i === 0 ? clientFiles.length : i === 1 ? korberFiles.length : null;
          return (
            <button key={s} className={'step' + (i === step ? ' active' : '') + (i < step ? ' done' : '')} onClick={() => setStep(i)}>
              <span className="num">{i < step ? '✓' : i + 1}</span>
              <span className="label">
                <small>Step {i + 1}</small>
                {s}
                {count !== null && (
                  <em>
                    {count} file{count === 1 ? '' : 's'}
                  </em>
                )}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="recon-main">
        {err && (
          <div className="alert error" onClick={() => setErr('')}>
            {err}
          </div>
        )}
        {!st && !err && <div className="spinner center">Connecting…</div>}

        {leftover && (
          <section className="card new-week enter">
            <div>
              <h2>
                Week {leftover.week} · {leftover.year} is {leftover.saved ? 'already saved' : 'already reconciled'}
              </h2>
              <p className="muted">
                The {files.length} report{files.length === 1 ? '' : 's'} below are still loaded from that week. Start a new week to upload the next
                week's reports{leftover.saved ? '; the saved week stays in Saved weeks' : ''}.
              </p>
            </div>
            <div className="row">
              {leftover.saved && (
                <button className="btn ghost" onClick={() => navigate(`/week/${leftover.year}-${leftover.week}`)}>
                  Open Week {leftover.week}
                </button>
              )}
              <button className="btn primary" disabled={resetting || reading > 0} onClick={startNewWeek}>
                {resetting ? 'Clearing…' : 'Start a new week →'}
              </button>
            </div>
          </section>
        )}

        {st && (
          <div hidden={step !== 0}>
            <UploadStep
              kind="client"
              title="Step 1 · Upload client system reports"
              hint="SAP stock reports, the IFS Inventory Part In Stock report (Amante), the AX reports (Hirdaramani) and the Expo Lanka SAP WM stock report (OMEGA). Excel or CSV; file and sheet names don't matter — each file is recognised from its contents."
              files={files}
              typeOptions={st.client_types}
              requirements={st.requirements.client.filter((r, i, a) => a.findIndex((x) => x.type === r.type) === i)}
              onChange={refresh}
              onBusy={onBusy}
            />
          </div>
        )}
        {st && (
          <div hidden={step !== 1}>
            <UploadStep
              kind="korber"
              title="Step 2 · Upload Korber inventory reports"
              hint="The Search_Inventory_Report-3PL exports from Korber (HJ). Each file is matched by its Client Code (MASKRE, MASKTR, MKOO, HIES, OMEGA …), whatever it is called."
              files={files}
              typeOptions={korberOptions}
              requirements={st.requirements.korber}
              onChange={refresh}
              onBusy={onBusy}
            />
          </div>
        )}
        {st && step === 2 && (
          <>
            <section className="card enter">
              <div className="card-head">
                <div>
                  <h2>Step 3 · Reconcile</h2>
                  <p className="muted">
                    {clientFiles.length} client report{clientFiles.length === 1 ? '' : 's'} and {korberFiles.length} Korber report
                    {korberFiles.length === 1 ? '' : 's'} loaded. Each client is matched on its unique key, quantities are summed per key and compared
                    (Korber − Client).
                  </p>
                </div>
              </div>
              <div className="params">
                <label>
                  Year
                  <input type="number" value={params.year} onChange={set('year')} />
                </label>
                <label>
                  Week no.
                  <input type="number" value={params.week} onChange={set('week')} placeholder="e.g. 48" />
                  {alreadySaved && <small className="muted">Week {params.week} is already saved: running it again replaces it.</small>}
                </label>
                <label>
                  Report generation date
                  <input type="date" value={params.report_date} onChange={set('report_date')} />
                  <small className="muted">{longDate(params.report_date)}</small>
                </label>
                <label>
                  Tolerance
                  <input type="number" step="any" value={params.tol} onChange={set('tol')} />
                  <small className="muted">differences at or below this count as “No Issue”</small>
                </label>
                <label className="mapping">
                  Intimo SO-LI mapping
                  <span className="muted small">{st.mapping_pairs.toLocaleString()} pairs in master list</span>
                  <input
                    type="file"
                    accept=".xlsx,.xlsm,.csv"
                    onChange={(e) =>
                      e.target.files[0] &&
                      recon
                        .uploadMapping(e.target.files[0])
                        .then((r) => {
                          setMapMsg(`Master list now has ${r.pairs.toLocaleString()} pairs`);
                          refresh();
                        })
                        .catch((x) => setMapMsg(x.message))
                    }
                  />
                  {mapMsg && <small className="muted">{mapMsg}</small>}
                </label>
                <button className="btn primary big" disabled={running || reading > 0 || !params.week || !files.length} onClick={runRecon}>
                  {running ? 'Reconciling…' : result ? '↻ Run again' : '▶ Run reconciliation'}
                </button>
              </div>
              {reading > 0 && (
                <p className="muted small wait-note">
                  ⏳ {reading} report{reading === 1 ? ' is' : 's are'} still being read — you can run once they finish.
                </p>
              )}
            </section>
            <Pipeline job={runJob} />
            {result && (
              <section className={'card new-week enter' + (result.saved ? ' saved' : ' unsaved')}>
                <div>
                  <h2>
                    {result.saved ? '✓ ' : ''}Week {result.meta.week} · {result.meta.year} {result.saved ? 'saved automatically' : 'was not saved'}
                  </h2>
                  <p className="muted">
                    {result.saved
                      ? 'The full result is in Saved weeks. Remarks you type below are saved as you type. When you are done, start the next week.'
                      : 'See the message above. The result is shown below and can still be downloaded as Excel.'}
                  </p>
                </div>
                <div className="row">
                  {result.saved && (
                    <button className="btn ghost" onClick={() => navigate(`/week/${result.meta.year}-${result.meta.week}`)}>
                      Open in Saved weeks
                    </button>
                  )}
                  <button className="btn primary" disabled={resetting || running} onClick={startNewWeek}>
                    {resetting ? 'Clearing…' : 'Start a new week →'}
                  </button>
                </div>
              </section>
            )}
            {result && (
              <Results
                result={result}
                remarks={remarks}
                setRemarks={setRemarks}
                remarkSave={remarkSave}
                loadVariance={recon.variance}
                onExport={recon.exportXlsx}
              />
            )}
          </>
        )}

        {step < 2 && (
          <footer className="actions">
            {step > 0 && (
              <button className="btn ghost" onClick={() => setStep(step - 1)}>
                ← Back
              </button>
            )}
            <button className="btn primary" onClick={() => setStep(step + 1)}>
              Next: {STEPS[step + 1]} →
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
