import React, { useEffect, useState } from "react";
import { fmtLines, fmtQty, fmtNum } from "./format.js";
import { CountUp, Progress, Tilt } from "./fx.jsx";

const NUM_KEYS = [
  ["client_qty", "client_lines"],
  ["hj_qty", "hj_lines"],
  ["client_plus", "client_plus_lines"],
  ["hj_plus", "hj_plus_lines"],
  ["prev_qty", "prev_lines"],
  ["cur_qty", "cur_lines"],
];

function HeaderRows({ lead, meta }) {
  return (
    <thead>
      <tr>
        {lead.map((l) => (
          <th key={l} rowSpan={3}>
            {l}
          </th>
        ))}
        <th colSpan={8}>Inventory on Report Generation Date: {meta.report_date_label || "—"}</th>
        <th colSpan={2} rowSpan={2}>
          Stock Variance on Week {meta.prev_week}- {meta.year_prev}
        </th>
        <th colSpan={2} rowSpan={2}>
          Stock Variance on Week {meta.week}- {meta.year}
        </th>
        <th rowSpan={3} className="remarks-h">
          Remarks
        </th>
      </tr>
      <tr>
        <th colSpan={2}>Client's System Inventory</th>
        <th colSpan={2}>Korber Inventory</th>
        <th colSpan={2}>Client System +</th>
        <th colSpan={2}>Korber +</th>
      </tr>
      <tr>
        {NUM_KEYS.map(([q, l]) => (
          <React.Fragment key={q}>
            <th>Quantity</th>
            <th>Lines</th>
          </React.Fragment>
        ))}
      </tr>
    </thead>
  );
}

function NumCells({ row }) {
  return NUM_KEYS.map(([q, l], i) => {
    const notReceived = row[q] === "Report Not Received";
    return (
      <React.Fragment key={q}>
        <td className={"n" + (notReceived ? " nr" : "") + (i === 5 ? " cur" : "")} colSpan={notReceived ? 2 : 1}>
          {typeof row[q] === "number" ? <CountUp value={row[q]} format={(v) => fmtQty(v)} /> : fmtQty(row[q])}
        </td>
        {!notReceived && (
          <td className={"n" + (i === 5 ? " cur" : "")}>
            {typeof row[l] === "number" ? <CountUp value={row[l]} format={(v) => fmtLines(Math.round(v))} /> : fmtLines(row[l])}
          </td>
        )}
      </React.Fragment>
    );
  });
}

function RemarkCell({ id, remarks, setRemarks, fallback }) {
  return (
    <td className="remark">
      <input
        value={remarks[id] ?? fallback ?? ""}
        placeholder="Add remark"
        onChange={(e) => setRemarks({ ...remarks, [id]: e.target.value })}
      />
    </td>
  );
}

function VariancePanel({ rid, title, label, onClose, loadVariance }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState("");
  useEffect(() => {
    setData(null);
    loadVariance(rid).then(setData, (e) => setErr(e.message));
  }, [rid]);
  const rows = data ? data.rows.filter((r) => !filter || String(r[0]).toLowerCase().includes(filter.toLowerCase())) : [];
  return (
    <section className="card drill enter">
      <div className="card-head">
        <div>
          <h2>Variance lines · {title}</h2>
          {data && (
            <p className="muted">
              {data.issues.toLocaleString()} lines with a difference out of {data.total.toLocaleString()} unique codes
              {data.issues > data.rows.length ? ` (largest ${data.rows.length} shown — all are in the Excel export)` : ""}
            </p>
          )}
        </div>
        <div className="row">
          <input className="search" placeholder="Search unique code" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button className="btn ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      {err && <div className="alert">{err}</div>}
      {!data && !err && (
        <div className="loading-lines">
          <Progress pct={null} />
          <span className="muted small">Loading variance lines…</span>
        </div>
      )}
      {data && data.notes.length > 0 && (
        <ul className="notes">
          {data.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {data && (
        <div className="scroll">
          <table className="grid">
            <thead>
              <tr>
                {data.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="line-in" style={{ "--i": Math.min(i, 30) }}>
                  {r.map((v, j) => (
                    <td
                      key={j}
                      className={
                        typeof v === "number"
                          ? "n"
                          : v === "HJ+"
                          ? "tag hj"
                          : v === label + "+"
                          ? "tag cl"
                          : v === "TALLIED SO LINE"
                          ? "tag ok"
                          : ""
                      }
                    >
                      {typeof v === "number" ? fmtNum(v) : v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * The two summary tables (main + Intimo), KPIs and the variance-line drill-down.
 * Used for the week that was just run and for a saved week: the caller passes how to load variance lines
 * (loadVariance) and how to download the Excel (onExport).
 */
export default function Results({ result, remarks, setRemarks, remarkSave, loadVariance, onExport, savedNote }) {
  const { meta, rows, intimo, warnings } = result;
  const [drill, setDrill] = useState(null);
  const [exporting, setExporting] = useState(false);
  const totalVar = rows.reduce((s, r) => s + (typeof r.cur_qty === "number" ? r.cur_qty : 0), 0);
  const totalLines = rows.reduce((s, r) => s + (r.cur_lines || 0), 0);
  const missing = rows.filter((r) => r.status !== "ok").length + (intimo[0]?.status !== "ok" ? 1 : 0);
  const badCheck = rows.filter((r) => r.check_ok === false);
  const mapped = intimo.find((r) => r.category?.startsWith("Actual"));

  return (
    <>
      <div className="kpis">
        <Tilt className="kpi" style={{ "--i": 0 }}>
          <span>Total variance qty (week {meta.week})</span>
          <strong>
            <CountUp value={totalVar} format={(v) => fmtQty(v)} duration={1300} />
          </strong>
        </Tilt>
        <Tilt className="kpi" style={{ "--i": 1 }}>
          <span>Variance lines</span>
          <strong>
            <CountUp value={totalLines} format={(v) => Math.round(v).toLocaleString()} duration={1300} />
          </strong>
        </Tilt>
        <Tilt className="kpi" style={{ "--i": 2 }}>
          <span>Intimo after SO-line mapping</span>
          <strong>{mapped ? `${fmtQty(mapped.cur_qty)} / ${fmtLines(mapped.cur_lines)}` : "—"}</strong>
        </Tilt>
        <Tilt className={"kpi" + (missing ? " warn" : "")} style={{ "--i": 3 }}>
          <span>Reports not received</span>
          <strong>{missing}</strong>
        </Tilt>
        <button
          className="btn primary big"
          disabled={exporting}
          onClick={() => {
            setExporting(true);
            Promise.resolve(onExport(remarks)).catch((e) => alert(e.message)).finally(() => setExporting(false));
          }}
        >
          {exporting ? "Building Excel…" : "⬇ Download Excel"}
          {exporting && <Progress pct={null} tone="white" />}
        </button>
      </div>

      {(warnings.length > 0 || badCheck.length > 0 || !meta.prev_found) && (
        <div className="alert">
          <ul>
            {!meta.prev_found && (
              <li>
                No saved run for an earlier week yet, so the “Week {meta.prev_week}” column is empty. It fills in automatically
                from next week.
              </li>
            )}
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
            {badCheck.map((r) => (
              <li key={r.rid}>
                Check failed for {r.site} {r.customer}: Korber − Client ≠ Korber+ − Client+.
              </li>
            ))}
          </ul>
        </div>
      )}

      <section className="card enter report-card">
        <h2 className="report-title">Weekly Inventory Reconciliation Report {meta.year}</h2>
        <p className="muted small">
          Click a row to see its variance lines.
          {result.saved && (
            <span className="db-saved">
              {" "}· {savedNote || `Saved to database as Week ${meta.week} ${meta.year}`}
              {remarkSave === "saving" && " · saving remarks…"}
              {remarkSave === "saved" && " · remarks saved"}
              {remarkSave === "error" && " · remarks could not be saved"}
            </span>
          )}
        </p>
        <div className="scroll">
          <table className="report">
            <HeaderRows lead={["Site", "Customer Name"]} meta={meta} />
            <tbody>
              {rows.map((r, idx) => (
                <tr
                  key={r.rid}
                  style={{ "--i": idx }}
                  className={"row-in " + (r.status === "ok" ? "click" : "") + (drill?.rid === r.rid ? " sel" : "")}
                  onClick={(e) => {
                    if (e.target.tagName !== "INPUT" && r.status === "ok")
                      setDrill({ rid: r.rid, title: `${r.site} ${r.customer} (${r.rid.replace("_", " ")})`, label: r.client_label });
                  }}
                  title={r.notes?.join("\n")}
                >
                  <td>{r.site}</td>
                  <td className="cust">{r.customer}</td>
                  <NumCells row={r} />
                  <RemarkCell id={r.rid} remarks={remarks} setRemarks={setRemarks} fallback={r.remark} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card enter report-card">
        <h2 className="report-title">Weekly Inventory Reconciliation Report {meta.year} - Intimo</h2>
        <div className="scroll">
          <table className="report">
            <HeaderRows lead={["Category", "Site", "Customer Name"]} meta={meta} />
            <tbody>
              {intimo.map((r, i) => (
                <tr
                  key={r.category}
                  style={{ "--i": i + 3 }}
                  className={"row-in " + (i === intimo.length - 1 && intimo.length > 1 ? "strong " : "") + (r.status === "ok" ? "click" : "")}
                  onClick={(e) => {
                    if (e.target.tagName !== "INPUT" && r.status === "ok")
                      setDrill({ rid: "OFC_MACTFG", title: "OFC Linea Intimo FG (MACTFG)", label: "SAP" });
                  }}
                >
                  <td>{r.category}</td>
                  <td>{r.site}</td>
                  <td className="cust">{r.customer}</td>
                  <NumCells row={r} />
                  <RemarkCell id={r.category} remarks={remarks} setRemarks={setRemarks} fallback={r.remark} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {drill && <VariancePanel {...drill} loadVariance={loadVariance} onClose={() => setDrill(null)} />}
    </>
  );
}
