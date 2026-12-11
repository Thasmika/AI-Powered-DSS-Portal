import React from "react";
import { Cube, Ring, CountUp, fmtTime } from "./fx.jsx";
import { fmtQty } from "./format.js";

/** Live view of the reconciliation job: one 3D tile per client, lit up as it is processed. */
export default function Pipeline({ job }) {
  if (!job) return null;
  const steps = job.steps || [];
  const done = steps.filter((s) => s.state === "done" || s.state === "missing").length;
  const pct = steps.length ? done / steps.length : 0;
  const finished = job.state === "done";
  return (
    <section className={"card pipeline" + (finished ? " finished" : "")}>
      <div className="pipe-head">
        <Ring pct={finished ? 1 : pct}>
          <strong>{Math.round((finished ? 1 : pct) * 100)}%</strong>
        </Ring>
        <div className="pipe-text">
          <h2>{finished ? "Reconciliation complete" : job.state === "error" ? "Reconciliation failed" : "Reconciling…"}</h2>
          <p className="muted">
            {job.state === "error" ? job.error : finished ? `${steps.length} reports processed in ${fmtTime(job.elapsed || 0)}` : job.phase}
          </p>
          <div className="flow">
            {["Load reports", "Build Unique keys", "Sum per key", "Korber − Client", "Classify HJ+ / Client+", "Summary"].map((s, i) => (
              <span key={s} className={"flow-step" + (finished || pct * 6 > i ? " lit" : "")}>
                {s}
              </span>
            ))}
          </div>
        </div>
        {!finished && job.state !== "error" && <Cube size={46} label="DSS" />}
      </div>
      <div className="tiles">
        {steps.map((s, i) => (
          <div key={s.rid} className={"tile " + s.state} style={{ "--i": i }}>
            <div className="tile-inner">
              <div className="tile-front">
                <span className="site">{s.site}</span>
                <span className="cust">{s.customer}</span>
                <span className="state">
                  {s.state === "running" ? <span className="dots">Processing</span> : s.state === "pending" ? "Waiting" : ""}
                </span>
              </div>
              <div className="tile-back">
                <span className="site">
                  {s.site} · {s.customer}
                </span>
                {s.state === "missing" ? (
                  <span className="nr">Report Not Received</span>
                ) : (
                  <>
                    <span className="big">
                      <CountUp value={s.qty ?? 0} format={(v) => fmtQty(v)} />
                    </span>
                    <span className="muted small">variance · {(s.lines ?? 0).toLocaleString()} lines</span>
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
