import { useEffect, useRef, useState } from 'react';
import { api, saveBlob } from '../api.js';
import { cbm, dateTime, longDate, todayIso } from '../format.js';
import '../cbm/cbm.css';

/**
 * Module 1.1 - Generate the Utilization Report in 4 steps:
 *   1. upload the 9 Client_Temperature-Wise_CBM_Report files (every day)
 *   2. Minimum Billable Commitment (kept; upload only when it changes)
 *   3. Analyse -> the Summary (preview + Excel)
 *   4. Proceed -> the Utilization Report
 */
const EXCEL = /\.(xlsx|xlsm|xls)$/i;

function Drop({ multiple, onFiles, children, compact }) {
  const [over, setOver] = useState(false);
  const input = useRef(null);
  return (
    <div
      className={`gen-drop ${over ? 'over' : ''} ${compact ? 'compact' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFiles(Array.from(e.dataTransfer.files || []));
      }}
    >
      <input
        ref={input}
        type="file"
        accept=".xlsx,.xlsm,.xls"
        multiple={multiple}
        hidden
        onChange={(e) => {
          onFiles(Array.from(e.target.files || []));
          e.target.value = '';
        }}
      />
      {children}
    </div>
  );
}

function Step({ n, done, title, text, children }) {
  return (
    <section className={`panel gen-step ${done ? 'done' : ''}`}>
      <div className="gen-step-head">
        <span className="gen-num">{done ? '✓' : n}</span>
        <div>
          <h3>{title}</h3>
          {text && <p>{text}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export default function Generate({ navigate }) {
  const [sites, setSites] = useState([]); // the 9 sites expected
  const [files, setFiles] = useState({}); // site code -> { file, info }
  const filesRef = useRef({}); // same as `files`, readable while several uploads are being checked
  const [checking, setChecking] = useState(0);
  const [fileErrors, setFileErrors] = useState([]);
  const [fileNotes, setFileNotes] = useState([]);

  const [commit, setCommit] = useState(undefined); // current commitment list (null = none yet)
  const [commitBusy, setCommitBusy] = useState(false);
  const [commitError, setCommitError] = useState('');
  const [showList, setShowList] = useState(false);

  const [hold, setHold] = useState('0');
  const [analysing, setAnalysing] = useState(false);
  const [analyseError, setAnalyseError] = useState('');
  const [draft, setDraft] = useState(null); // { draftId, summary }

  const [reportDate, setReportDate] = useState('');
  const [existing, setExisting] = useState([]);
  const [proceeding, setProceeding] = useState(false);
  const [proceedError, setProceedError] = useState('');

  useEffect(() => {
    api('/cbm/commitments')
      .then((d) => {
        setCommit(d.current);
        setSites(d.sites || []);
        setHold(String(d.state?.holdCbm ?? 0));
      })
      .catch((e) => {
        setCommit(null);
        setCommitError(e.message);
      });
    api('/reports')
      .then((r) => setExisting(r.map((x) => x.reportDate)))
      .catch(() => {});
  }, []);

  /* ---- step 1 ---- */
  const addCbmFiles = async (list) => {
    setFileErrors([]);
    setFileNotes([]);
    const excel = list.filter((f) => EXCEL.test(f.name));
    const errs = list.filter((f) => !EXCEL.test(f.name)).map((f) => `${f.name}: not an Excel file.`);
    setChecking((c) => c + excel.length);
    const notes = [];
    for (const f of excel) {
      const form = new FormData();
      form.append('file', f);
      try {
        const info = await api('/cbm/check', { method: 'POST', form });
        const prev = filesRef.current[info.site];
        if (prev && prev.file.name !== f.name) notes.push(`${f.name} replaced ${prev.file.name} for ${info.site}.`);
        filesRef.current = { ...filesRef.current, [info.site]: { file: f, info } };
        setFiles(filesRef.current);
      } catch (e) {
        errs.push(e.message);
      } finally {
        setChecking((c) => c - 1);
      }
    }
    setFileErrors(errs);
    setFileNotes(notes);
    setDraft(null);
  };
  const removeSite = (code) => {
    const { [code]: _, ...rest } = filesRef.current;
    filesRef.current = rest;
    setFiles(rest);
    setDraft(null);
  };
  const loaded = sites.filter((s) => files[s.code]).length;
  const step1Done = sites.length > 0 && loaded === sites.length;
  const dates = [...new Set(Object.values(files).map((f) => f.info.date).filter(Boolean))].sort();

  /* ---- step 2 ---- */
  const uploadCommitments = async (list) => {
    const f = list.find((x) => EXCEL.test(x.name));
    if (!f) return setCommitError('Choose the Minimum Billable Commitment Excel file.');
    setCommitBusy(true);
    setCommitError('');
    const form = new FormData();
    form.append('file', f);
    try {
      const d = await api('/cbm/commitments', { method: 'POST', form });
      setCommit(d.current);
      setDraft(null);
    } catch (e) {
      setCommitError(e.message);
    } finally {
      setCommitBusy(false);
    }
  };
  const step2Done = !!commit;

  /* ---- step 3 ---- */
  const analyse = async () => {
    setAnalysing(true);
    setAnalyseError('');
    setDraft(null);
    const form = new FormData();
    for (const s of sites) if (files[s.code]) form.append('files', files[s.code].file);
    form.append('holdCbm', String(Number(hold) || 0));
    try {
      const d = await api('/cbm/analyse', { method: 'POST', form });
      setDraft(d);
      setReportDate(d.summary.date || todayIso());
    } catch (e) {
      setAnalyseError(e.message);
    } finally {
      setAnalysing(false);
    }
  };
  const downloadSummary = async () => {
    const { buildSummaryExcel, summaryFileName } = await import('../cbm/summaryExcel.js'); // ExcelJS loads only when needed
    const blob = await buildSummaryExcel(draft.summary);
    saveBlob(blob, summaryFileName(draft.summary));
  };

  /* ---- step 4 ---- */
  const proceed = async () => {
    setProceeding(true);
    setProceedError('');
    try {
      const { id } = await api(`/cbm/drafts/${draft.draftId}/proceed`, { method: 'POST', body: { reportDate } });
      navigate(`/report/${id}`);
    } catch (e) {
      setProceedError(e.message);
      setProceeding(false);
    }
  };

  const s = draft?.summary;

  return (
    <div className="page gen">
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1 · CBM Utilization</p>
          <h1>Generate Utilization Report</h1>
          <p className="muted">Upload today’s 9 CBM reports, check the minimum commitments, build the Summary and get the Utilization Report.</p>
        </div>
        <button className="btn ghost" onClick={() => navigate('/upload')}>
          Have a Summary sheet? Upload it
        </button>
      </div>

      {/* STEP 1 */}
      <Step
        n={1}
        done={step1Done}
        title="Upload the 9 Client Temperature-Wise CBM Reports"
        text="Drop them one by one or all together. Each file is recognised by its Site column."
      >
        <Drop multiple onFiles={addCbmFiles}>
          <strong>{checking ? `Checking ${checking} file${checking > 1 ? 's' : ''}…` : 'Drop Client_Temperature-Wise_CBM_Report files here'}</strong>
          <span className="muted">or click to browse (.xlsx) · {loaded} of {sites.length || 9} uploaded</span>
        </Drop>
        <div className="gen-sites">
          {sites.map((site) => {
            const f = files[site.code];
            return (
              <div key={site.code} className={`gen-site ${f ? 'ok' : ''}`}>
                <span className="gen-tick" aria-hidden="true">
                  {f ? '✓' : ''}
                </span>
                <div className="gen-site-text">
                  <strong>{site.name}</strong>
                  <span className="muted">
                    {f ? `${f.file.name} · ${f.info.clients} clients · ${cbm(f.info.total)} CBM · ${f.info.date ? longDate(f.info.date) : 'no date'}` : 'Waiting for the file'}
                  </span>
                </div>
                {f && (
                  <button className="btn ghost sm" onClick={() => removeSite(site.code)}>
                    Remove
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {dates.length > 1 && <div className="note">The files have different snapshot dates: {dates.map(longDate).join(', ')}. Check that they are all from the same day.</div>}
        {fileNotes.map((n) => (
          <div className="note" key={n}>
            {n}
          </div>
        ))}
        {fileErrors.map((e) => (
          <div className="alert" key={e}>
            {e}
          </div>
        ))}
      </Step>

      {/* STEP 2 */}
      <Step
        n={2}
        done={step2Done}
        title="Minimum Billable Commitment"
        text="The last uploaded list is used every day. Upload a new file only when the commitments change; it then replaces the old one."
      >
        {commit === undefined ? (
          <p className="muted">
            <span className="spinner" /> Loading…
          </p>
        ) : commit ? (
          <div className="gen-commit">
            <div>
              <strong>{commit.fileName}</strong>
              <span className="muted">
                {commit.rows.length} clients · sheet “{commit.sheetName}” · uploaded by {commit.uploadedBy} on {dateTime(commit.uploadedAt)}
              </span>
              {commit.warnings?.map((w) => (
                <span className="muted" key={w}>
                  {w}
                </span>
              ))}
            </div>
            <button className="btn ghost sm" onClick={() => setShowList((v) => !v)}>
              {showList ? 'Hide list' : 'View list'}
            </button>
          </div>
        ) : (
          <p className="muted">No commitment list yet. Upload the Minimum Billable Commitment file once.</p>
        )}
        {showList && commit && (
          <div className="table-wrap gen-list">
            <table className="rtable">
              <thead>
                <tr>
                  <th className="left">Site</th>
                  <th className="left">Client code</th>
                  <th className="left">Client name</th>
                  <th>Below 25C</th>
                  <th>Ambient</th>
                  <th>2C-8C</th>
                </tr>
              </thead>
              <tbody>
                {commit.rows.map((m) => (
                  <tr key={`${m.site}|${m.code}`}>
                    <td className="left">{m.site}</td>
                    <td className="left">{m.code}</td>
                    <td className="left">{m.client}</td>
                    <td>{m.below25 == null ? '' : cbm(m.below25)}</td>
                    <td>{m.ambient == null ? '' : cbm(m.ambient)}</td>
                    <td>{m.cold == null ? '' : cbm(m.cold)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Drop compact onFiles={uploadCommitments}>
          <strong>{commitBusy ? 'Reading…' : commit ? 'Commitments changed? Drop the new file here' : 'Drop the Minimum Billable Commitment file here'}</strong>
          <span className="muted">or click to browse (.xlsx) · the “DSS sheet” is read</span>
        </Drop>
        {commitError && <div className="alert">{commitError}</div>}
      </Step>

      {/* STEP 3 */}
      <Step
        n={3}
        done={!!s}
        title="Analyse: build the Summary"
        text={
          !step1Done
            ? `Still needed: ${sites.length - loaded} CBM report${sites.length - loaded === 1 ? '' : 's'}.`
            : !step2Done
              ? 'Still needed: the Minimum Billable Commitment file.'
              : 'Ready. The Summary uses the same layout and rules as the hand-made Summary sheet.'
        }
      >
        <div className="gen-actions">
          <label className="field gen-hold">
            <span>HOLD CBM (added to LPPL)</span>
            <input type="number" min="0" step="0.001" value={hold} onChange={(e) => setHold(e.target.value)} />
          </label>
          <button className="btn primary" onClick={analyse} disabled={!step1Done || !step2Done || analysing}>
            {analysing ? (
              <>
                <span className="spinner light" /> Analysing…
              </>
            ) : (
              'Analyse'
            )}
          </button>
          {s && (
            <button className="btn ghost" onClick={downloadSummary}>
              Download Summary (Excel)
            </button>
          )}
        </div>
        {analyseError && <div className="alert">{analyseError}</div>}
        {s && <SummaryPreview s={s} />}
      </Step>

      {/* STEP 4 */}
      <Step n={4} title="Proceed: get the Utilization Report" text={s ? 'The report is saved under its date in Reports.' : 'Run Analyse first.'}>
        <div className="gen-actions">
          <label className="field">
            <span>Report date</span>
            <input type="date" value={reportDate} max={todayIso()} disabled={!s} onChange={(e) => setReportDate(e.target.value)} />
          </label>
          <button className="btn primary lg" onClick={proceed} disabled={!s || !reportDate || proceeding}>
            {proceeding ? (
              <>
                <span className="spinner light" /> Building report…
              </>
            ) : (
              'Proceed'
            )}
          </button>
        </div>
        {s && existing.includes(reportDate) && <div className="note">A report for {longDate(reportDate)} already exists. Proceeding will replace it.</div>}
        {proceedError && <div className="alert">{proceedError}</div>}
      </Step>
    </div>
  );
}

function SummaryPreview({ s }) {
  return (
    <div className="gen-preview">
      {s.warnings?.map((w) => (
        <div className="note" key={w}>
          {w}
        </div>
      ))}
      <div className="table-wrap">
        <table className="rtable">
          <thead>
            <tr>
              <th className="left">Site</th>
              <th>System Figure</th>
              <th>Actual CBM</th>
              <th>Occupied CBM with Min bill Commit</th>
              <th>Difference</th>
            </tr>
          </thead>
          <tbody>
            {s.sites.map((r) => (
              <tr key={r.key}>
                <td className="left">
                  <strong>{r.label}</strong>
                  {r.uncapped != null && r.uncapped > r.commit && <span className="gen-sub">before capacity cap: {cbm(r.uncapped)}</span>}
                </td>
                <td>{cbm(r.system)}</td>
                <td>{cbm(r.actual)}</td>
                <td>{cbm(r.commit)}</td>
                <td>{cbm(r.commit - r.actual)}</td>
              </tr>
            ))}
            <tr>
              <td className="left">
                <strong>Cold Room</strong>
              </td>
              <td />
              <td>{cbm(s.cold.actual)}</td>
              <td>{cbm(s.cold.commit)}</td>
              <td>{cbm(s.cold.commit - s.cold.actual)}</td>
            </tr>
            <tr>
              <td className="left">
                <strong>Below 25</strong>
                <span className="gen-sub">excluding {s.below25.excluded.join(' & ')}</span>
              </td>
              <td />
              <td>{cbm(s.below25.excl.inventory)}</td>
              <td>{cbm(s.below25.excl.cbm)}</td>
              <td>{cbm(s.below25.excl.cbm - s.below25.excl.inventory)}</td>
            </tr>
            <tr>
              <td className="left">
                <strong>EGF_CW</strong>
              </td>
              <td />
              <td>{cbm(s.egfCw.total)}</td>
              <td>{cbm(s.egfCw.total)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      <div className="gen-grid">
        <div className="table-wrap">
          <table className="rtable">
            <thead>
              <tr>
                <th className="left">Overseas</th>
                <th>CBM</th>
              </tr>
            </thead>
            <tbody>
              {s.overseas.map((o) => (
                <tr key={o.key}>
                  <td className="left">{o.label}</td>
                  <td>{cbm(o.cbm)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="table-wrap">
          <table className="rtable">
            <thead>
              <tr>
                <th className="left">Cold Room client</th>
                <th>Actual</th>
                <th>Commitment</th>
                <th>CBM</th>
              </tr>
            </thead>
            <tbody>
              {s.cold.rows.map((c) => (
                <tr key={c.code}>
                  <td className="left">{c.code}</td>
                  <td>{cbm(c.actual)}</td>
                  <td>{cbm(c.min)}</td>
                  <td>{cbm(c.cbm)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <details className="gen-details">
        <summary>Below 25 table ({s.below25.rows.length} clients)</summary>
        <div className="table-wrap">
          <table className="rtable">
            <thead>
              <tr>
                <th className="left">Client Code Below 25</th>
                <th>Inventory CBM</th>
                <th>Min. billable commitment</th>
                <th>CBM</th>
              </tr>
            </thead>
            <tbody>
              {s.below25.rows.map((b) => (
                <tr key={b.code}>
                  <td className="left">{b.code}</td>
                  <td>{cbm(b.inventory)}</td>
                  <td>{cbm(b.min)}</td>
                  <td>{cbm(b.cbm)}</td>
                </tr>
              ))}
              <tr className="gen-total">
                <td className="left">Total</td>
                <td>{cbm(s.below25.total.inventory)}</td>
                <td>{cbm(s.below25.total.min)}</td>
                <td>{cbm(s.below25.total.cbm)}</td>
              </tr>
              <tr className="gen-total">
                <td className="left">Excluding {s.below25.excluded.join(' & ')}</td>
                <td>{cbm(s.below25.excl.inventory)}</td>
                <td />
                <td>{cbm(s.below25.excl.cbm)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>

      <details className="gen-details">
        <summary>Clients with a minimum commitment (site rows)</summary>
        <div className="table-wrap">
          <table className="rtable">
            <thead>
              <tr>
                <th className="left">Site</th>
                <th className="left">Client</th>
                <th>Total CBM</th>
                <th>Minimum</th>
                <th>CBM used</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(s.detail).flatMap(([site, rows]) =>
                rows
                  .filter((d) => d.min > 0)
                  .map((d) => (
                    <tr key={`${site}|${d.code}`}>
                      <td className="left">{site}</td>
                      <td className="left">
                        {d.code}
                        {d.name && <span className="gen-sub">{d.name}</span>}
                      </td>
                      <td>{cbm(d.total)}</td>
                      <td>{cbm(d.min)}</td>
                      <td>{cbm(d.utilized)}</td>
                    </tr>
                  ))
              )}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
