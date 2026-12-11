import { useEffect, useMemo, useRef, useState } from 'react';
import { api, saveBlob } from '../api.js';
import { C, GroupedBars, TrendChart, occupancySeries, toOccupancyData } from '../components/Charts.jsx';
import { cbm, dateTime, level, lkr, longDate, pct, pct0 } from '../format.js';
import logo from '../assets/logo.jpg';
import { RemoveReportDialog } from '../components/ConfirmDialog.jsx';
import ShareDialog from '../components/ShareDialog.jsx';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

const PAGES = [
  { key: 'all', label: 'All pages' },
  { key: 'sl', label: 'Sri Lanka' },
  { key: 'india', label: 'India' },
  { key: 'other', label: 'Other (Indonesia & Malaysia)' },
];

const RANGES = [
  { key: 'all', label: 'All history', days: null },
  { key: '2y', label: 'Last 2 years', days: 730 },
  { key: '1y', label: 'Last 12 months', days: 365 },
  { key: '6m', label: 'Last 6 months', days: 182 },
  { key: '3m', label: 'Last 3 months', days: 91 },
];

const SL_TRENDS = [
  { key: 'KFC', title: 'KFC', sub: 'Kandana DC' },
  { key: 'OFC', title: 'OFC', sub: 'Orugodawatta DC' },
  { key: 'PFC', title: 'PFC', sub: 'Peliyagoda DC' },
  { key: 'EGF', title: 'EGF', sub: 'Expo Global Freeport' },
  { key: 'LPSP', title: 'LPSP', sub: 'SPAR Warehouse' },
];

function IndexCard({ label, value, hint }) {
  return (
    <div className="index-card">
      <div className="index-label">{label}</div>
      <div className="index-value">{pct(value, 1)}</div>
      <div className="index-bar">
        <span style={{ width: `${Math.min(100, Math.max(0, (value || 0) * 100))}%` }} />
      </div>
      <div className="index-hint">{hint || 'Available Sellable Space / Total Sellable Space'}</div>
    </div>
  );
}

function ChartCard({ title, sub, children, className = '' }) {
  return (
    <div className={`chart-card ${className}`}>
      <div className="chart-head">
        <h4>{title}</h4>
        {sub && <span>{sub}</span>}
      </div>
      {children}
    </div>
  );
}

function UtilChip({ value }) {
  return <span className={`chip ${level(value)}`}>{pct(value, 1)}</span>;
}

function PageHeader({ title, scope, date }) {
  return (
    <header className="rpage-head">
      <div>
        <div className="rpage-eyebrow">EFL 3PL · Space Utilization</div>
        <h2>{title}</h2>
        <p className="rpage-date">As at {longDate(date)}</p>
      </div>
      <img className="rpage-logo" src={logo} alt="3PL EFL" />
      <div className="rpage-letter">
        <p>Dear All,</p>
        <p>Please find the EFL 3PL {scope} - Space Utilization status for your reference.</p>
      </div>
    </header>
  );
}

function OverseasTable({ rows }) {
  return (
    <table className="rtable">
      <thead>
        <tr>
          <th className="left">Site</th>
          <th>Measurement</th>
          <th>DC Capacity</th>
          <th>Occupied Volume</th>
          <th>Utilization %</th>
          <th>Actual Sellable</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="left strong">{r.name}</td>
            <td>CBM</td>
            <td>{cbm(r.capacity)}</td>
            <td>{cbm(r.commit)}</td>
            <td>
              <UtilChip value={r.utilization} />
            </td>
            <td>{cbm(r.sellable)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Report({ id, user, navigate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState('all');
  const [range, setRange] = useState('all');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [exporting, setExporting] = useState('');
  const [sharing, setSharing] = useState(false);
  const reportRef = useRef(null);

  useEffect(() => {
    setData(null);
    setError('');
    api(`/reports/${id}`).then(setData).catch((e) => setError(e.message));
  }, [id]);

  const trends = useMemo(() => {
    if (!data) return {};
    const days = RANGES.find((r) => r.key === range)?.days;
    if (!days) return data.trends;
    const end = new Date(`${data.report.reportDate}T00:00:00Z`);
    const from = new Date(end.getTime() - days * 86400000).toISOString().slice(0, 10);
    return Object.fromEntries(Object.entries(data.trends).map(([k, pts]) => [k, pts.filter(([d]) => d >= from)]));
  }, [data, range]);

  if (error)
    return (
      <div className="panel">
        <div className="alert">{error}</div>
        <button className="btn ghost" onClick={() => navigate('/history')}>
          Back to reports
        </button>
      </div>
    );
  if (!data)
    return (
      <div className="panel center">
        <span className="spinner" /> Loading report…
      </div>
    );

  const { report } = data;
  const res = report.result;
  const sl = res.srilanka;
  const show = (k) => page === 'all' || page === k || (k === 'other' && page === 'asia') || (k === 'asia' && page === 'other');
  const allWarnings = [...(report.warnings || []), ...(res.warnings || [])];
  const slTotalRows = sl.rows.filter((r) => r.inTotal);
  const slExtraRows = sl.rows.filter((r) => !r.inTotal);
  const below25 = slExtraRows.filter((r) => r.key === 'BELOW25');
  const otherExtra = slExtraRows.filter((r) => r.key !== 'BELOW25');

  const recalc = async () => {
    if (!confirm('Recalculate this report with the current Settings (capacities, margins, rates)?')) return;
    setBusy(true);
    try {
      const { id: newId } = await api(`/reports/${id}/recalculate`, { method: 'POST' });
      navigate(`/report/${newId}`);
    } catch (e) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const fileName = (ext) => `Result Report ${report.reportDate}.${ext}`;

  /** Shows all report pages while `fn` captures them (the PDF and Excel include every page). */
  const withAllPages = async (label, fn) => {
    const before = page;
    setExporting(label);
    try {
      if (before !== 'all') {
        setPage('all');
        await nextFrame();
        await wait(350);
      }
      await nextFrame();
      return await fn([...reportRef.current.querySelectorAll('.rpage')]);
    } finally {
      if (before !== 'all') setPage(before);
      setExporting('');
    }
  };

  const makePdf = () =>
    withAllPages('Preparing PDF…', async (sections) => {
      const { buildReportPdf } = await import('../exportPdf.js');
      const blob = await buildReportPdf(
        sections,
        { title: `Result Report ${report.reportDate}`, footer: `EFL 3PL · Space Utilization · Result Report as at ${longDate(report.reportDate)}` },
        (done, total) => setExporting(done < total ? `Creating PDF… page ${done + 1} of ${total}` : 'Finishing PDF…'),
      );
      return new File([blob], fileName('pdf'), { type: 'application/pdf' });
    });

  const makeExcel = () =>
    withAllPages('Preparing Excel…', async (sections) => {
      const { buildReportExcel } = await import('../exportExcel.js');
      const blob = await buildReportExcel({ report, trends: data.trends, sections, logoUrl: logo, onProgress: setExporting });
      return new File([blob], fileName('xlsx'), { type: blob.type });
    });

  const download = async (format) => {
    try {
      const file = format === 'pdf' ? await makePdf() : await makeExcel();
      saveBlob(file, file.name);
    } catch (e) {
      alert(e.message || 'Download failed.');
    }
  };

  return (
    <div className="report" ref={reportRef}>
      <ShareDialog report={report} open={sharing} onClose={() => setSharing(false)} getFile={(f) => (f === 'pdf' ? makePdf() : makeExcel())} />
      {exporting && (
        <div className="export-overlay no-print">
          <div className="export-card">
            <span className="spinner" /> {exporting}
          </div>
        </div>
      )}
      <RemoveReportDialog report={removing} onClose={() => setRemoving(null)} onDone={() => navigate('/history')} />
      <div className="report-toolbar no-print">
        <div className="rt-title">
          <button className="btn ghost sm" onClick={() => navigate('/history')}>
            ← Reports
          </button>
          <div>
            <h1>Result Report · {longDate(report.reportDate)}</h1>
            <p className="muted">
              {report.fileName} · uploaded by {report.uploadedBy} on {dateTime(report.uploadedAt)}
              {report.recalculatedAt && ` · recalculated ${dateTime(report.recalculatedAt)}`}
            </p>
          </div>
        </div>
        <div className="rt-actions">
          <select value={range} onChange={(e) => setRange(e.target.value)} title="Trend chart period">
            {RANGES.map((r) => (
              <option key={r.key} value={r.key}>
                Trends: {r.label}
              </option>
            ))}
          </select>
          {user.role === 'admin' && (
            <>
              <button className="btn ghost" onClick={recalc} disabled={busy}>
                Recalculate
              </button>
              <button className="btn danger" onClick={() => setRemoving(report)} disabled={busy}>
                Remove report
              </button>
            </>
          )}
          <button className="btn ghost" onClick={() => window.print()} disabled={!!exporting} title="Print the report">
            Print
          </button>
          {report.summary && (
            <button
              className="btn ghost"
              title="The Summary this report was built from"
              onClick={async () => {
                const { buildSummaryExcel, summaryFileName } = await import('../cbm/summaryExcel.js');
                saveBlob(await buildSummaryExcel(report.summary), summaryFileName(report.summary));
              }}
            >
              <span className="file-badge xlsx">XLS</span> Summary
            </button>
          )}
          <button className="btn ghost" onClick={() => download('xlsx')} disabled={!!exporting}>
            <span className="file-badge xlsx">XLS</span> Download Excel
          </button>
          <button className="btn ghost" onClick={() => download('pdf')} disabled={!!exporting}>
            <span className="file-badge pdf">PDF</span> Download PDF
          </button>
          <button className="btn primary" onClick={() => setSharing(true)} disabled={!!exporting}>
            Share
          </button>
        </div>
      </div>

      <div className="tabs no-print">
        {PAGES.map((p) => (
          <button key={p.key} className={`tab ${page === p.key ? 'on' : ''}`} onClick={() => setPage(p.key)}>
            {p.label}
          </button>
        ))}
      </div>

      {allWarnings.length > 0 && (
        <div className="warn-box no-print">
          <strong>Check before sending</strong>
          <ul>
            {allWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* ---------------- Section 1: Sri Lanka ---------------- */}
      {show('sl') && (
        <section className="rpage">
          <PageHeader title="DC Utilization Report - Sri Lanka" scope="Sri Lanka" date={report.reportDate} />
          <div className="index-row">
            <IndexCard label="Sellable Space Index" value={sl.index} />
            {sl.note && (
              <div className="index-card note-card">
                <div className="index-label">Note</div>
                <div className="note-text">{sl.note}</div>
              </div>
            )}
          </div>
          <div className="grid-sl">
            <ChartCard title="Actual Sellable Space" sub="Distribution Center · CBM">
              <GroupedBars
                data={sl.rows.map((r) => ({ label: r.chartName, sellable: r.sellable }))}
                series={[{ key: 'sellable', name: 'Actual Sellable (CBM)', color: C.sellable }]}
                height={300}
                wrap={18}
              />
            </ChartCard>
            <ChartCard title="DC Occupancy" sub="Distribution Center · CBM">
              <GroupedBars
                data={sl.rows.map((r) => ({ label: `${r.chartName} ${pct0(r.utilization)}`, capacity: r.capacity, actual: r.actual, commit: r.commit }))}
                series={[
                  { key: 'capacity', name: 'Capacity (CBM)', color: C.capacity },
                  { key: 'actual', name: 'Actual Occupancy (CBM)', color: C.actual },
                  { key: 'commit', name: 'Commitment Occupancy (CBM)', color: C.commit },
                ]}
                height={340}
                wrap={18}
              />
            </ChartCard>
          </div>
          <div className="grid-trends">
            {SL_TRENDS.map((t) => (
              <ChartCard key={t.key} title={t.title} sub={`DC Utilization % · ${t.sub}`}>
                <TrendChart points={trends[t.key]} height={200} />
              </ChartCard>
            ))}
          </div>

          <h3 className="section-title">Summary</h3>
          <div className="table-wrap">
            <table className="rtable">
              <thead>
                <tr>
                  <th className="left" rowSpan={2}>Site</th>
                  <th rowSpan={2}>Measurement</th>
                  <th rowSpan={2}>DC Capacity</th>
                  <th rowSpan={2}>Occupied Volume with Min Bill Commitment</th>
                  <th rowSpan={2}>Actual Occupied Volume</th>
                  <th rowSpan={2}>Utilization %</th>
                  <th rowSpan={2}>Actual Sellable</th>
                  <th colSpan={2}>Opportunity Cost For the Day</th>
                </tr>
                <tr>
                  <th>Revenue (LKR)</th>
                  <th>Net Profit (LKR)</th>
                </tr>
              </thead>
              <tbody>
                {[...slTotalRows, ...otherExtra].map((r) => (
                  <tr key={r.key} className={r.inTotal ? '' : 'muted-row'}>
                    <td className="left strong">{r.name}</td>
                    <td>CBM</td>
                    <td>{cbm(r.capacity)}</td>
                    <td>{cbm(r.commit)}</td>
                    <td>{cbm(r.actual)}</td>
                    <td>
                      <UtilChip value={r.utilization} />
                    </td>
                    <td>{cbm(r.sellable)}</td>
                    <td>{r.hasMoney ? lkr(r.revenue) : '–'}</td>
                    <td>{r.hasMoney ? lkr(r.profit) : '–'}</td>
                  </tr>
                ))}
                <tr className="total-row">
                  <td className="left">Total</td>
                  <td>CBM</td>
                  <td>{cbm(sl.total.capacity)}</td>
                  <td>{cbm(sl.total.commit)}</td>
                  <td>{cbm(sl.total.actual)}</td>
                  <td>
                    <UtilChip value={sl.total.utilization} />
                  </td>
                  <td>{cbm(sl.total.sellable)}</td>
                  <td>{lkr(sl.total.revenue)}</td>
                  <td>{lkr(sl.total.profit)}</td>
                </tr>
                {below25.map((r) => (
                  <tr key={r.key}>
                    <td className="left strong">{r.name}</td>
                    <td>CBM</td>
                    <td>{cbm(r.capacity)}</td>
                    <td>{cbm(r.commit)}</td>
                    <td>{cbm(r.actual)}</td>
                    <td>
                      <UtilChip value={r.utilization} />
                    </td>
                    <td>{cbm(r.sellable)}</td>
                    <td>–</td>
                    <td>–</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {otherExtra.length > 0 && <p className="fine">Rows in grey are not included in the Total.</p>}

          <h3 className="section-title">Minimum Billable Commitment CBM</h3>
          <div className="table-wrap">
            <table className="rtable compact">
              <thead>
                <tr>
                  <th className="left" rowSpan={2}>Site</th>
                  <th className="left" rowSpan={2}>Client Code</th>
                  <th className="left" rowSpan={2}>Client Name</th>
                  <th colSpan={3}>Min. Billable Commitment CBM</th>
                </tr>
                <tr>
                  <th>Below 25</th>
                  <th>Ambient</th>
                  <th>2C-8C</th>
                </tr>
              </thead>
              <tbody>
                {(res.minCommitments || []).map((m, i) => (
                  <tr key={i}>
                    <td className="left">{m.site}</td>
                    <td className="left strong">{m.code}</td>
                    <td className="left">{m.client}</td>
                    <td>{m.below25 ?? ''}</td>
                    <td>{m.ambient ?? ''}</td>
                    <td>{m.cold ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="note-block">
            <strong>Note:</strong> The Utilized CBM of the Clients who have agreed to a Minimum billable commitment storage CBM is considered as follows.
            <br />If In housed CBM &gt; Minimum Billable Commitment Storage CBM, Utilization CBM = In housed CBM.
            <br />If In housed CBM &lt; Minimum Billable Commitment Storage CBM, Utilization CBM = Minimum Billable Commitment CBM.
          </div>
        </section>
      )}

      {/* ---------------- Section 2: India (VIP) ---------------- */}
      {show('india') && (
        <section className="rpage">
          <PageHeader title="VIP DC Utilization - India" scope="India" date={report.reportDate} />
          <div className="index-row">
            <IndexCard label="Sellable Space Index" value={res.india.index} />
          </div>
          <div className="grid-2">
            <ChartCard title="DC Occupancy" sub="Distribution Center · CBM">
              <GroupedBars data={toOccupancyData(res.india.rows)} series={occupancySeries} height={300} wrap={22} />
            </ChartCard>
            <ChartCard title="DC Utilization % - India">
              <TrendChart points={trends.INDIA} height={300} />
            </ChartCard>
          </div>
          <h3 className="section-title">Summary</h3>
          <OverseasTable rows={res.india.rows} />
        </section>
      )}

      {/* ---------------- Section 3: Other (Indonesia & Malaysia) ---------------- */}
      {show('other') && (
        <section className="rpage">
          <PageHeader title="Other DC Utilization - Malaysia & Indonesia" scope="Malaysia & Indonesia" date={report.reportDate} />
          <div className="index-row">
            <IndexCard label="Malaysia Sellable Space Index" value={res.malaysia.index} />
            <IndexCard label="Indonesia Sellable Space Index" value={res.indonesia.index} />
          </div>
          <div className="grid-2">
            <ChartCard title="DC Occupancy - Indonesia" sub="Distribution Center · CBM">
              <GroupedBars data={toOccupancyData(res.indonesia.rows)} series={occupancySeries} height={300} wrap={22} />
            </ChartCard>
            <ChartCard title="DC Occupancy - Malaysia" sub="Distribution Center · CBM">
              <GroupedBars data={toOccupancyData(res.malaysia.rows)} series={occupancySeries} height={300} wrap={22} />
            </ChartCard>
          </div>
          <div className="grid-3">
            <ChartCard title="DC Utilization - Indonesia Batam">
              <TrendChart points={trends.ID_BATAM} />
            </ChartCard>
            <ChartCard title="Malaysia Bukit Raja DC Utilization">
              <TrendChart points={trends.MY_BR} />
            </ChartCard>
            <ChartCard title="Malaysia Johor Bahru DC Utilization">
              <TrendChart points={trends.MY_JB} />
            </ChartCard>
          </div>
          <h3 className="section-title">Summary</h3>
          <OverseasTable rows={[...res.malaysia.rows, ...res.indonesia.rows]} />
        </section>
      )}

      <details className="panel sources no-print">
        <summary>
          {report.source === 'generated' ? 'Values from the generated Summary' : 'Values read from the uploaded Summary sheet'} ({report.sources?.length || 0})
        </summary>
        <table className="rtable compact">
          <thead>
            <tr>
              <th className="left">Item</th>
              <th className="left">Field</th>
              <th>Cell</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {(report.sources || []).map((s, i) => (
              <tr key={i}>
                <td className="left strong">{s.label}</td>
                <td className="left">{s.field}</td>
                <td>{s.cell}</td>
                <td>{cbm(s.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
