import React, { useEffect, useRef, useState } from "react";
import { recon as api } from "./api.js";
import { fmtNum } from "./format.js";
import { Cube, Progress, Tilt, fmtTime } from "./fx.jsx";

const STAGES = [
  ["upload", "Upload"],
  ["read", "Read rows"],
  ["detect", "Recognise"],
];

function LiveItem({ it, onDismiss }) {
  const idx = STAGES.findIndex(([k]) => k === it.stage);
  const elapsed = (Date.now() - it.t0) / 1000;
  const label = it.error
    ? "⚠ " + it.error
    : it.stage === "queued"
    ? "Waiting in queue…"
    : it.stage === "upload"
    ? `Uploading… ${Math.round((it.pct || 0) * 100)}%`
    : it.stage === "read"
    ? it.total
      ? `Reading rows ${(it.rows || 0).toLocaleString()} / ${it.total.toLocaleString()}`
      : it.rows
      ? `Reading rows ${it.rows.toLocaleString()}…`
      : "Opening workbook…"
    : "Recognising report type…";
  return (
    <div className={"live-item" + (it.error ? " error" : "")}>
      {!it.error && (it.stage === "queued" ? <div className="queued-box" /> : <Cube size={26} />)}
      <div className="live-body">
        <div className="live-top">
          <strong title={it.name}>{it.name}</strong>
          <span className="muted small">
            {(it.size / 1048576).toFixed(1)} MB{it.stage !== "queued" && ` · ${fmtTime(elapsed)}`}
          </span>
        </div>
        <div className="stages">
          {STAGES.map(([k, l], i) => (
            <span key={k} className={"stage" + (i < idx ? " done" : i === idx ? " now" : "")}>
              <i>{i < idx ? "✓" : i + 1}</i>
              {l}
            </span>
          ))}
        </div>
        {!it.error && it.stage !== "queued" && (
          <Progress pct={it.stage === "detect" || (it.stage === "read" && !it.total && it.rows) ? null : it.pct || 0} />
        )}
        <div className="live-label">{label}</div>
      </div>
      {it.error && (
        <button className="icon" onClick={onDismiss}>
          ×
        </button>
      )}
    </div>
  );
}

/** One upload step (client reports or Korber reports). */
export default function UploadStep({ kind, title, hint, files, typeOptions, requirements, onChange, onBusy }) {
  const input = useRef(null);
  const [drag, setDrag] = useState(false);
  const [live, setLive] = useState([]); // in-flight files
  const [fresh, setFresh] = useState(new Set()); // ids that just arrived (for the pop-in)
  const [, tick] = useState(0);

  useEffect(() => {
    onBusy && onBusy(kind, live.filter((x) => !x.error).length);
    if (!live.length) return;
    const t = setInterval(() => tick((n) => n + 1), 1000); // keeps the elapsed timers moving
    return () => clearInterval(t);
  }, [live]);

  const mine = files.filter((f) => f.kind === kind);
  const have = new Set(mine.map((f) => f.type).filter(Boolean));
  const upd = (key, patch) => setLive((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  async function addFiles(list) {
    const arr = [...list].filter((f) => /\.(xlsx|xlsm|xls|csv)$/i.test(f.name) && !f.name.startsWith("~$"));
    if (!arr.length) return;
    // small files first so results start appearing quickly
    const items = arr
      .sort((a, b) => a.size - b.size)
      .map((f) => ({ key: f.name + Math.random(), name: f.name, size: f.size, file: f, stage: "queued", pct: 0, t0: Date.now() }));
    setLive((p) => [...p, ...items]);
    const queue = [...items];
    const worker = async () => {
      while (queue.length) {
        const it = queue.shift();
        upd(it.key, { t0: Date.now(), stage: "upload" });
        try {
          const info = await api.upload(kind, it.file, (s) => upd(it.key, s));
          setLive((l) => l.filter((x) => x.key !== it.key));
          setFresh((s) => new Set([...s, info.id]));
          setTimeout(() => setFresh((s) => new Set([...s].filter((x) => x !== info.id))), 1600);
        } catch (e) {
          upd(it.key, { error: e.message });
        }
        onChange();
      }
    };
    await Promise.all([worker(), worker()]);
  }

  return (
    <section className="card enter">
      <div className="card-head">
        <div>
          <h2>{title}</h2>
          <p className="muted">{hint}</p>
        </div>
        {mine.length > 0 && (
          <button className="btn ghost" onClick={() => api.clear(kind).then(onChange)}>
            Clear all
          </button>
        )}
      </div>

      <div className="upload-grid">
        <div>
          <Tilt
            max={4}
            className={"dropzone" + (drag ? " drag" : "")}
            onClick={() => input.current.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              addFiles(e.dataTransfer.files);
            }}
          >
            <div className="drop-3d">
              <div className="sheet s1" />
              <div className="sheet s2" />
              <div className="sheet s3">⬆</div>
            </div>
            <strong>Drop Excel or CSV files here</strong>
            <span className="muted">or click to choose · several files at once</span>
            <input ref={input} type="file" multiple accept=".xlsx,.xlsm,.xls,.csv" hidden onChange={(e) => addFiles(e.target.files)} />
          </Tilt>

          {live.length > 0 && (
            <div className="live-list">
              {live.map((it) => (
                <LiveItem key={it.key} it={it} onDismiss={() => setLive((l) => l.filter((x) => x.key !== it.key))} />
              ))}
            </div>
          )}

          {mine.length > 0 && (
            <table className="files">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Detected as</th>
                  <th className="r">Rows</th>
                  <th className="r">Total qty</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {mine.map((f) => (
                  <tr key={f.id} className={fresh.has(f.id) ? "pop" : ""}>
                    <td className="fname" title={f.name}>
                      <span className="ok-dot">✓</span>
                      {f.name}
                    </td>
                    <td>
                      <select
                        className={f.type ? "" : "warn"}
                        value={f.type || ""}
                        onChange={(e) => api.setType(f.id, e.target.value).then(onChange)}
                      >
                        <option value="">— not recognised —</option>
                        {Object.entries(typeOptions).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="r">{f.rows.toLocaleString()}</td>
                    <td className="r">{fmtNum(f.qty, 0)}</td>
                    <td>
                      <button className="icon" title="Remove" onClick={() => api.remove(f.id).then(onChange)}>
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <aside className="checklist">
          <h3>
            Expected reports{" "}
            <span className="count">
              {requirements.filter((r) => have.has(r.type)).length}/{requirements.length}
            </span>
          </h3>
          <Progress pct={requirements.length ? requirements.filter((r) => have.has(r.type)).length / requirements.length : 0} tone="green" />
          <ul>
            {requirements.map((r) => (
              <li key={r.type} className={have.has(r.type) ? "ok" : ""}>
                <span className="tick">{have.has(r.type) ? "✓" : ""}</span>
                <div>
                  <div>{r.label}</div>
                  <div className="muted small">{r.report}</div>
                </div>
              </li>
            ))}
          </ul>
          <p className="muted small">Missing reports are shown as “Report Not Received” in the summary.</p>
        </aside>
      </div>
    </section>
  );
}
