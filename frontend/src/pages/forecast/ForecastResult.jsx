import { useState } from 'react';
import Report from '../../forecast/report.js';
import { buildForecastPicture, forecastFileName } from '../../forecast/picture.js';
import { saveBlob } from '../../api.js';
import { longDate } from '../../format.js';
import ShareDialog from '../../components/ShareDialog.jsx';

const sum = (a) => a.reduce((x, y) => x + y, 0);

/** The Summary Report (.xlsx) as a File, the same file the stand-alone page made. */
export async function forecastExcelFile(result, meta, includeDetails = false) {
  const buf = await Report.exportExcel(result, meta, { includeDetails });
  return new File([buf], forecastFileName(result, 'xlsx'), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** The coloured Summary Report tables as one picture (PNG File). */
export async function forecastPictureFile(result) {
  return new File([await buildForecastPicture(result)], forecastFileName(result, 'png'), { type: 'image/png' });
}

export async function downloadForecastExcel(result, meta, includeDetails) {
  const file = await forecastExcelFile(result, meta, includeDetails);
  saveBlob(file, file.name);
}

/** "Download picture" button: the coloured Summary Report as a PNG. */
export function DownloadPicture({ result }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      const file = await forecastPictureFile(result);
      saveBlob(file, file.name);
    } catch (e) {
      setError(`Picture failed: ${e.message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className="btn ghost" onClick={go} disabled={!result || busy}>
        {busy ? (
          <>
            <span className="spinner" /> Preparing…
          </>
        ) : (
          '🖼 Download picture (.png)'
        )}
      </button>
      {error && <div className="alert">{error}</div>}
    </>
  );
}

const SHARE_FORMATS = [
  { key: 'png', label: 'Picture (PNG)', hint: 'The coloured Summary Report tables as one image' },
  { key: 'xlsx', label: 'Excel workbook', hint: 'The Summary Report sheet (.xlsx)' },
];

/** "Share" button + dialog for a saved forecast: picture or Excel, via the share menu or a download link. */
export function ShareForecast({ id, result, meta, primary = false }) {
  const [open, setOpen] = useState(false);
  const date = longDate(result.inventory.date);
  return (
    <>
      <button className={`btn ${primary ? 'primary' : 'ghost'}`} onClick={() => setOpen(true)}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" />
        </svg>
        Share
      </button>
      <ShareDialog
        report={{ id }}
        open={open}
        onClose={() => setOpen(false)}
        apiBase={`/forecast/${id}`}
        formats={SHARE_FORMATS}
        subtitle={`KFC Activewear Volume Forecast · as at ${date}`}
        describe={`KFC Activewear Volume Forecast - Summary Report as at ${date}`}
        getFile={(f) => (f === 'png' ? forecastPictureFile(result) : forecastExcelFile(result, meta))}
      />
    </>
  );
}

/** "Download Excel" button + "Include detail sheets" option. */
export function DownloadExcel({ result, meta, primary = false }) {
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await downloadForecastExcel(result, meta, details);
    } catch (e) {
      setError(`Download failed: ${e.message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className={`btn ${primary ? 'primary' : 'ghost'}`} onClick={go} disabled={!result || busy}>
        {busy ? (
          <>
            <span className={`spinner ${primary ? 'light' : ''}`} /> Preparing…
          </>
        ) : (
          '⬇ Download Summary Report (.xlsx)'
        )}
      </button>
      <label className="fc-check">
        <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} /> Include detail sheets (inputs, long term, MS/DP/LB, outbound, notes)
      </label>
      {error && <div className="alert">{error}</div>}
    </>
  );
}

const Tile = ({ k, v, s }) => (
  <div className="fc-tile">
    <div className="k">{k}</div>
    <div className="v">{v}</div>
    <div className="s">{s}</div>
  </div>
);

/** Tiles, warnings, the Summary Report tables and the Notes of one calculated forecast. */
export default function ForecastResult({ result: r }) {
  const s = r.storage;
  const last = r.horizon.length - 1;
  let peakI = 0;
  s.storageCbm.forEach((v, i) => {
    if (v > s.storageCbm[peakI]) peakI = i;
  });
  const f0 = (v) => Report.fmtNum(v, 0);
  const warnings = r.notes.filter((n) => n.type === 'warning');

  return (
    <>
      <div className="fc-tiles">
        <Tile k="Opening storage (MKRE)" v={`${f0(s.opening)} CBM`} s={`PFC ${f0(r.inventory.pfc)} + KFC ${f0(r.inventory.kfc)}`} />
        <Tile k="Total inbound" v={`${f0(sum(s.inboundCbm))} CBM`} s={`${r.horizon[0].label} – ${r.horizon[last].label}`} />
        <Tile k="Total outbound" v={`${f0(sum(s.outboundCbm))} CBM`} s={`MoM months: ${(r.sources?.momMonths || []).join(', ')}`} />
        <Tile k="Peak storage" v={`${f0(s.storageCbm[peakI])} CBM`} s={`in ${r.horizon[peakI].label} · ${r.horizon[last].label}: ${f0(s.storageCbm[last])}`} />
      </div>

      {warnings.length > 0 && (
        <div className="fc-warns">
          {warnings.map((n, i) => (
            <div key={i} className="fc-warn">
              ⚠ {n.reason}
            </div>
          ))}
        </div>
      )}

      {/* report.js escapes every label, so this HTML is safe to insert. */}
      <div className="panel fc-report" dangerouslySetInnerHTML={{ __html: Report.renderHTML(r) }} />

      <details className="panel fc-notes">
        <summary>Notes: quantities not included in the report</summary>
        <div dangerouslySetInnerHTML={{ __html: Report.renderNotes(r) }} />
      </details>
    </>
  );
}
