import { useEffect, useRef, useState } from 'react';
import Engine from '../../forecast/engine.js';
import { api } from '../../api.js';
import { longDate } from '../../format.js';
import ForecastResult, { DownloadExcel, DownloadPicture, ShareForecast } from './ForecastResult.jsx';
import '../../forecast/forecast.css';

const SLOTS = {
  material: { title: 'Consolidated Supplier Material Forecast', hint: '…Warehouse volume forecast_WE#44.xlsb', icon: '📄' },
  mom: { title: 'MoM Projection', hint: 'MoM Projection ’26 as at 2026.11.02.xlsx', icon: '📊' },
  pfc: { title: 'MASK inventory export → PFC', hint: 'Corber Current Inventory Report · MASK.xlsx', icon: '🏬' },
  kfc: { title: 'MASKRE inventory export → KFC', hint: 'Corber Current Inventory Report · MASKRE.xlsx', icon: '🏬' },
};
const ACCEPT = '.xlsx,.xlsb,.xls,.xlsm';
const INV_SLOTS = ['pfc', 'kfc'];
// Summing thousands of rows leaves float noise (394.875 comes out as 394.87499999…), so clean it before rounding like Excel.
const round2 = (v) => Math.round(Math.round(v * 1e6) / 1e4) / 100;
const fmt2 = (v) => round2(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const EMPTY_MSG = 'Drop file here or click to browse';

const ASSUMPTIONS = [
  ['ydsPerRollNonFleece', 'Yards per non-fleece roll', 'number'],
  ['ydsPerRollFleece', 'Yards per fleece roll', 'number'],
  ['cbmPerRollNonFleece', 'CBM per non-fleece roll', 'number'],
  ['cbmPerRollFleece', 'CBM per fleece roll', 'number'],
  ['ydsPerGarment', 'Yards per garment', 'number'],
  ['horizonMonths', 'Months in report', 'number'],
  ['outboundPlantPrefix', 'Outbound plants start with', 'text'],
  ['outboundExcludeGroups', 'Exclude customer groups', 'text'],
];
const defaultAssumptions = () => Object.fromEntries(ASSUMPTIONS.map(([k]) => [k, String(Engine.DEFAULT_ASSUMPTIONS[k])]));
const numVal = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Reads an Excel file in the browser (in a background worker, so a large MASKRE export doesn't freeze the page).
 * The file is never uploaded. Resolves { kind: 'inventory', inv } or { kind: 'workbook', sheets, sheetNames }.
 */
async function readFile(file) {
  const buf = await file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../forecast/readFile.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      worker.terminate();
      if (e.data.error) reject(new Error(`${file.name} could not be read: ${e.data.error}`));
      else resolve(e.data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(`${file.name} could not be read${e.message ? `: ${e.message}` : '.'}`));
    };
    worker.postMessage({ buf, name: file.name }, [buf]);
  });
}

function loadedMsg(slot, d) {
  if (!INV_SLOTS.includes(slot)) return `✓ ${d.name} · sheets: ${d.sheetNames.join(', ')}`;
  const other = Object.entries(d.otherCbm)
    .filter(([, v]) => Math.abs(v) >= 0.005)
    .map(([k, v]) => `${k} ${fmt2(v)}`);
  return (
    `✓ ${d.name} · ${d.rows.toLocaleString('en-US')} rows · fabric (FB) ${fmt2(d.fabricCbm)} CBM` +
    (other.length ? ` · not counted: ${other.join(', ')} CBM` : '') +
    (d.date ? ` · downloaded ${longDate(d.date)}` : '')
  );
}

function DropZone({ slot, file, status, onFiles }) {
  const [over, setOver] = useState(false);
  const input = useRef(null);
  const s = SLOTS[slot];
  const cls = status.kind === 'loaded' ? 'loaded' : status.kind === 'bad' ? 'bad' : '';
  return (
    <div
      className={`fc-drop ${over ? 'over' : ''} ${cls}`}
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
      onDragEnter={(e) => {
        e.preventDefault();
        setOver(true);
      }}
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
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          onFiles(Array.from(e.target.files || []));
          e.target.value = '';
        }}
      />
      <span aria-hidden="true">{s.icon}</span>
      <span className="fc-drop-title">{s.title}</span>
      <span className="fc-drop-hint">
        e.g. <em>{s.hint}</em>
      </span>
      <span className="fc-drop-status">{status.msg || (file ? `✓ ${file.name}` : EMPTY_MSG)}</span>
    </div>
  );
}

export default function ForecastNew({ navigate }) {
  const [files, setFiles] = useState({ material: null, mom: null });
  const [status, setStatus] = useState({ material: {}, mom: {}, pfc: {}, kfc: {} });
  const [pending, setPending] = useState({}); // slot → files dropped on that box that are still being read
  const [invDate, setInvDate] = useState('');
  const [pfc, setPfc] = useState('');
  const [kfc, setKfc] = useState('');
  const [startMonth, setStartMonth] = useState('');
  const [startTouched, setStartTouched] = useState(false);
  const [assump, setAssump] = useState(defaultAssumptions);
  const [calculated, setCalculated] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [list, setList] = useState([]);
  const resultsRef = useRef(null);

  useEffect(() => {
    api('/forecast')
      .then((r) => setList(Array.isArray(r) ? r : []))
      .catch(() => {});
  }, []);

  // Read inside async file handlers, so kept in a ref as well as in state.
  const startTouchedRef = useRef(false);
  startTouchedRef.current = startTouched;

  /* ---------- Step 2: inventory ---------- */
  const total = numVal(pfc) + numVal(kfc);
  const onDate = (v) => {
    setInvDate(v);
    if (!startTouchedRef.current && v) setStartMonth(v.slice(0, 7));
  };

  /* ---------- Files: client files (step 1) and MASK / MASKRE exports (step 2) ----------
   * Every file is recognised by its content, so a file dropped in the wrong box (or several files
   * dropped together) goes to the right place. An inventory export fills in PFC / KFC and the date. */
  const handleFile = async (file, slot) => {
    if (!file) return;
    const job = { name: file.name, big: file.size > 3 * 1024 * 1024 };
    setPending((p) => ({ ...p, [slot]: [...(p[slot] || []), job] }));
    try {
      const res = await readFile(file);
      let type;
      let data;
      if (res.kind === 'inventory') {
        const inv = res.inv;
        if (!inv.slot) throw new Error(`${file.name} is an inventory export, but for client ${inv.client || '?'} / warehouse ${inv.wh || '?'}, not MASK (PFC) or MASKRE (KFC).`);
        type = inv.slot;
        data = { name: file.name, ...inv };
      } else {
        type = Engine.detectFileType(res.sheets);
        if (!type) throw new Error(`${file.name} isn't one of the expected files (Material Forecast, MoM Projection, or the MASK / MASKRE inventory export).`);
        data = { name: file.name, sheets: res.sheets, sheetNames: res.sheetNames };
      }
      setFiles((f) => ({ ...f, [type]: data }));
      setStatus((s) => ({ ...s, [type]: { kind: 'loaded', msg: loadedMsg(type, data) } }));
      if (INV_SLOTS.includes(type)) {
        const v = String(round2(data.fabricCbm));
        if (type === 'pfc') setPfc(v);
        else setKfc(v);
        if (data.date) onDate(data.date);
      }
      setError('');
    } catch (e) {
      // Keep a file that was already loaded in this box; just report the one that failed.
      setStatus((s) => ({ ...s, [slot]: { kind: 'bad', msg: `✗ ${e.message}` } }));
    } finally {
      setPending((p) => {
        const list = [...(p[slot] || [])];
        list.splice(list.indexOf(job), 1);
        return { ...p, [slot]: list };
      });
    }
  };
  /** What a box shows: "Reading …" while files dropped on it are being read, otherwise its own status. */
  const boxStatus = (slot) => {
    const jobs = pending[slot] || [];
    if (!jobs.length) return status[slot];
    const big = jobs.some((j) => j.big) ? ' Large file: this takes a few seconds.' : '';
    return { msg: `Reading ${jobs.map((j) => j.name).join(', ')}…${big}` };
  };
  const onFiles = (slot) => (list) => (list.length > 1 ? list.forEach((f) => handleFile(f, slot)) : handleFile(list[0], slot));

  // Things to check when the inventory comes from the exports.
  const invNotes = [];
  const fileDates = INV_SLOTS.map((k) => files[k]?.date).filter(Boolean);
  if (new Set(fileDates).size > 1) invNotes.push(`The MASK and MASKRE exports were downloaded on different dates (${fileDates.map(longDate).join(' and ')}).`);
  else if (fileDates.length && invDate && invDate !== fileDates[0]) invNotes.push(`The inventory date (${longDate(invDate)}) is not the exports’ download date (${longDate(fileDates[0])}).`);
  for (const k of INV_SLOTS) {
    const f = files[k];
    const typed = k === 'pfc' ? pfc : kfc;
    if (f && Math.abs(numVal(typed) - round2(f.fabricCbm)) > 0.005) invNotes.push(`${k.toUpperCase()} was changed by hand: ${f.name} gives ${fmt2(f.fabricCbm)} CBM.`);
  }

  /* ---------- Step 3: calculate ---------- */
  const missing = [];
  if (!files.material) missing.push('the Material Forecast file');
  if (!files.mom) missing.push('the MoM Projection file');
  if (!startMonth) missing.push('the inventory date');

  const calculate = () => {
    setError('');
    setSaved(null);
    setSaveError('');
    try {
      const [y, mo] = startMonth.split('-').map(Number);
      const assumptions = Object.fromEntries(ASSUMPTIONS.map(([k, , t]) => [k, t === 'number' ? parseFloat(assump[k]) : assump[k]]));
      const r = Engine.run({
        materialSheets: files.material.sheets,
        momSheets: files.mom.sheets,
        inventory: { date: invDate, pfc: numVal(pfc), kfc: numVal(kfc) },
        start: { y, m: mo - 1 },
        assumptions,
      });
      const first = !result;
      setResult(r);
      setCalculated(true);
      if (first) setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    } catch (e) {
      setResult(null);
      setError(e.message);
    }
  };

  // After the first Calculate, the report updates automatically when an input changes.
  useEffect(() => {
    if (calculated && !missing.length) calculate();
  }, [files, invDate, pfc, kfc, startMonth, assump]); // eslint-disable-line react-hooks/exhaustive-deps

  const meta = { materialName: files.material?.name, momName: files.mom?.name, maskName: files.pfc?.name, maskreName: files.kfc?.name };
  const existing = invDate && list.find((f) => f.inventoryDate === invDate);

  const saveForecast = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const res = await api('/forecast', { method: 'POST', body: { result, ...meta } });
      setSaved(res);
      api('/forecast')
        .then((r) => setList(Array.isArray(r) ? r : []))
        .catch(() => {});
    } catch (e) {
      setSaveError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page fc">
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1.2 · KFC Activewear Volume Forecast</p>
          <h1>Generate Summary Report</h1>
          <p className="muted">
            Kreeda · MKRE warehouse. Upload the client’s two weekly files and enter the MKRE inventory to get the CBM, Yards and Storage forecast. The files are read in your
            browser and are not uploaded.
          </p>
        </div>
        <button className="btn ghost" onClick={() => navigate('/history')}>
          Saved forecasts
        </button>
      </div>

      {/* STEP 1 */}
      <section className={`panel fc-step ${files.material && files.mom ? 'done' : ''}`}>
        <div className="fc-step-head">
          <span className="fc-num">1</span>
          <div>
            <h3>Upload the client files</h3>
            <p>Both files from the client’s weekly report. You can drop all four files (with MASK and MASKRE) together in any box.</p>
          </div>
        </div>
        <div className="fc-drops">
          {['material', 'mom'].map((slot) => (
            <DropZone key={slot} slot={slot} file={files[slot]} status={boxStatus(slot)} onFiles={onFiles(slot)} />
          ))}
        </div>
      </section>

      {/* STEP 2 */}
      <section className={`panel fc-step ${invDate && total > 0 ? 'done' : ''}`}>
        <div className="fc-step-head">
          <span className="fc-num">2</span>
          <div>
            <h3>Enter the MKRE inventory</h3>
            <p>Upload the MASK and MASKRE exports from the Corber site and the fabric CBM and date are filled in, or type them.</p>
          </div>
        </div>
        <div className="fc-drops fc-inv-drops">
          {INV_SLOTS.map((slot) => (
            <DropZone key={slot} slot={slot} file={files[slot]} status={boxStatus(slot)} onFiles={onFiles(slot)} />
          ))}
        </div>
        {invNotes.length > 0 && (
          <div className="fc-warns fc-inv-notes">
            {invNotes.map((n) => (
              <div key={n} className="fc-warn">
                ⚠ {n}
              </div>
            ))}
          </div>
        )}
        <div className="fc-inv">
          <div className="fc-inv-grid">
            <div className="fc-inv-label hl">MKRE inventory</div>
            <input className="fc-inv-input" type="date" aria-label="Inventory date" value={invDate} onChange={(e) => onDate(e.target.value)} />
            <div className="fc-inv-label">Total (CBM)</div>
            <output className="fc-inv-total" aria-label="MKRE total CBM">
              {total.toLocaleString('en-US', { maximumFractionDigits: 2 })}
            </output>
            <label className="fc-inv-label" htmlFor="fc-pfc">
              PFC
            </label>
            <input id="fc-pfc" className="fc-inv-input" type="number" min="0" step="any" placeholder="0" inputMode="decimal" value={pfc} onChange={(e) => setPfc(e.target.value)} />
            <label className="fc-inv-label" htmlFor="fc-kfc">
              KFC
            </label>
            <input id="fc-kfc" className="fc-inv-input" type="number" min="0" step="any" placeholder="0" inputMode="decimal" value={kfc} onChange={(e) => setKfc(e.target.value)} />
          </div>
          <div className="fc-inv-side">
            <label className="field">
              <span>First report month</span>
              <input
                type="month"
                value={startMonth}
                onChange={(e) => {
                  setStartMonth(e.target.value);
                  setStartTouched(!!e.target.value);
                }}
              />
              <small>Set automatically from the inventory date.</small>
            </label>
            <details className="fc-assump">
              <summary>Assumptions</summary>
              <div className="fc-assump-grid">
                {ASSUMPTIONS.map(([k, label, type]) => (
                  <label key={k}>
                    {label}
                    <input type={type} step="any" value={assump[k]} onChange={(e) => setAssump((a) => ({ ...a, [k]: e.target.value }))} />
                  </label>
                ))}
              </div>
              <button type="button" className="fc-link" onClick={() => setAssump(defaultAssumptions())}>
                Reset to defaults
              </button>
            </details>
          </div>
        </div>
      </section>

      {/* STEP 3 */}
      <section className="panel fc-step">
        <div className="fc-step-head">
          <span className="fc-num">3</span>
          <div>
            <h3>Generate the Summary Report</h3>
            <p>{missing.length ? `Still needed: ${missing.join(', ')}.` : 'Ready. The report updates automatically when you change an input.'}</p>
          </div>
        </div>
        <div className="fc-actions">
          <button className="btn primary" onClick={calculate} disabled={missing.length > 0}>
            Calculate
          </button>
          <DownloadPicture result={result} />
          <DownloadExcel result={result} meta={meta} />
        </div>
        {error && <div className="alert">{error}</div>}
      </section>

      {/* RESULTS */}
      {result && (
        <>
          <div ref={resultsRef} className="panel">
            <div className="fc-actions">
              <button className="btn primary" onClick={saveForecast} disabled={saving || !invDate || !!saved}>
                {saving ? (
                  <>
                    <span className="spinner light" /> Saving…
                  </>
                ) : saved ? (
                  '✓ Saved'
                ) : (
                  'Save to Saved forecasts'
                )}
              </button>
              {saved && (
                <>
                  <ShareForecast id={saved.id} result={result} meta={meta} />
                  <button className="btn ghost" onClick={() => navigate(`/report/${saved.id}`)}>
                    Open saved forecast
                  </button>
                </>
              )}
              <span className="muted">
                {!invDate
                  ? 'Enter the inventory date to save this forecast.'
                  : saved
                    ? saved.replaced
                      ? `Saved. It replaced the earlier forecast for ${longDate(invDate)}.`
                      : 'Saved. The AI Assistant can now answer questions about it.'
                    : existing
                      ? `A forecast for ${longDate(invDate)} is already saved. Saving again will replace it.`
                      : 'Save it to share it (picture or Excel). Saving keeps the calculated report (not the client files) so you and the AI Assistant can open it later.'}
              </span>
            </div>
            {saveError && <div className="alert">{saveError}</div>}
          </div>
          <ForecastResult result={result} />
        </>
      )}
    </div>
  );
}
