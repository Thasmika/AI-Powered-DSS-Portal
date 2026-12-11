import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, apiBlob, saveBlob } from '../../api.js';
import { dateTime } from '../../format.js';

/* ---------- small editing helpers ---------- */
function AutoText({ value, onChange, className = '', placeholder, rows = 1 }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return <textarea ref={ref} rows={rows} className={`autotext ${className}`} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

const Icon = ({ d, size = 15 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const I = { up: 'M12 19V5M5 12l7-7 7 7', down: 'M12 5v14M19 12l-7 7-7-7', plus: 'M12 5v14M5 12h14', trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3' };

const titleCase = (s) =>
  String(s)
    .toLowerCase()
    .replace(/\b(kpi|erp|vas|fca|sop|asn|wms)\b/g, (w) => w.toUpperCase())
    .replace(/\bkpis\b/g, 'KPIs')
    .replace(/(^|[\s/(–-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

const SCOPE_NAMES = { inbound: 'Inbound Operation', outbound: 'Outbound Operation', inventory: 'Korber Inventory Management', vas: 'General VAS Operations', inspection: 'Inspection Procedure' };

/** Editable grid of strings (annexure tables, attribute tables). First row is the header. */
function GridEditor({ rows, onChange, numbered }) {
  const set = (r, c, v) => onChange(rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)));
  const addRow = () => onChange([...rows, rows[0].map(() => '')]);
  const delRow = (r) => onChange(rows.filter((_, i) => i !== r));
  return (
    <div className="grid-editor">
      <table className="doc-table">
        <thead>
          <tr>
            {numbered && <th className="sn">S/N</th>}
            {rows[0].map((h, j) => (
              <th key={j}>
                <input value={h} onChange={(e) => set(0, j, e.target.value)} />
              </th>
            ))}
            <th className="act" />
          </tr>
        </thead>
        <tbody>
          {rows.slice(1).map((row, i) => (
            <tr key={i}>
              {numbered && <td className="sn">{i + 1}</td>}
              {row.map((c, j) => (
                <td key={j}>
                  <AutoText value={c} onChange={(v) => set(i + 1, j, v)} />
                </td>
              ))}
              <td className="act">
                <button className="icon-btn danger" title="Remove row" onClick={() => delRow(i + 1)}>
                  <Icon d={I.trash} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn ghost sm" onClick={addRow}>
        <Icon d={I.plus} /> Add row
      </button>
    </div>
  );
}

function StepsEditor({ steps, onChange }) {
  const set = (i, k, v) => onChange(steps.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const move = (i, d) => {
    const next = [...steps];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  const insert = (i) => onChange([...steps.slice(0, i + 1), { activity: '', measurement: '', responsibility: '' }, ...steps.slice(i + 1)]);
  const remove = (i) => onChange(steps.filter((_, j) => j !== i));
  return (
    <div className="steps-editor">
      <table className="doc-table steps">
        <thead>
          <tr>
            <th className="sn">S/N</th>
            <th>Activity</th>
            <th className="meas">Measurement</th>
            <th className="resp">Responsibility</th>
            <th className="act" />
          </tr>
        </thead>
        <tbody>
          {steps.map((s, i) => (
            <tr key={i} className={/\bTBD\b/.test(`${s.activity} ${s.measurement} ${s.responsibility}`) ? 'has-tbd' : ''}>
              <td className="sn">{i + 1}</td>
              <td>
                <AutoText value={s.activity} onChange={(v) => set(i, 'activity', v)} placeholder="Describe the action, requirement and exception handling" />
                {s.table && (
                  <details className="nested">
                    <summary>Attribute table ({s.table.length - 1} rows)</summary>
                    <GridEditor rows={s.table} onChange={(t) => set(i, 'table', t)} />
                  </details>
                )}
              </td>
              <td>
                <AutoText value={s.measurement} onChange={(v) => set(i, 'measurement', v)} />
              </td>
              <td>
                <AutoText value={s.responsibility} onChange={(v) => set(i, 'responsibility', v)} />
              </td>
              <td className="act">
                <div className="row-actions">
                  <button className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                    <Icon d={I.up} />
                  </button>
                  <button className="icon-btn" title="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}>
                    <Icon d={I.down} />
                  </button>
                  <button className="icon-btn" title="Insert a step below" onClick={() => insert(i)}>
                    <Icon d={I.plus} />
                  </button>
                  <button className="icon-btn danger" title="Remove step" onClick={() => remove(i)}>
                    <Icon d={I.trash} />
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!steps.length && (
        <button className="btn ghost sm" onClick={() => insert(-1)}>
          <Icon d={I.plus} /> Add first step
        </button>
      )}
    </div>
  );
}

/* ---------- page ---------- */
export default function SopView({ id, navigate }) {
  const [rec, setRec] = useState(null);
  const [sop, setSop] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');

  useEffect(() => {
    api(`/sop/${id}`)
      .then((r) => {
        setRec(r);
        setSop(r.sop);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const update = (fn) => {
    setSop((s) => {
      const next = structuredClone(s);
      fn(next);
      return next;
    });
    setDirty(true);
  };

  const save = async () => {
    setBusy('save');
    setError('');
    try {
      const saved = await api(`/sop/${id}`, { method: 'PUT', body: { sop } });
      setRec(saved);
      setSop(saved.sop);
      setDirty(false);
      setFlash('Saved');
      setTimeout(() => setFlash(''), 2000);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy('');
    }
  };

  const download = async () => {
    if (dirty && !(await save())) return;
    setBusy('docx');
    setError('');
    try {
      const { blob, fileName } = await apiBlob(`/sop/${id}/docx`);
      saveBlob(blob, fileName);
    } catch (e) {
      setError(e.message);
    }
    setBusy('');
  };

  const jump = (field) => {
    const target = field.startsWith('section:') ? `sec-${field.slice(8)}` : { volume: 'ann-volume', supporting: 'ann-supporting', headName: 'resp', headEmail: 'resp', headPhone: 'resp', question: 'top' }[field] || 'meta';
    document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (error && !sop) return <div className="alert">{error}</div>;
  if (!sop)
    return (
      <div className="panel center">
        <span className="spinner" /> Loading SOP…
      </div>
    );

  const m = sop.meta;
  const metaField = (k, label, wide) => (
    <label className={`meta-cell ${wide ? 'wide' : ''}`}>
      <span>{label}</span>
      <input value={m[k] ?? ''} onChange={(e) => update((s) => (s.meta[k] = e.target.value))} />
    </label>
  );
  const scope = [
    ...sop.sections.map((s) => [SCOPE_NAMES[s.key] || titleCase(s.title), s.notRequired ? 'Not Required' : 'Yes']),
    ...sop.annexures.map((a, i) => [`Annexure ${String(i + 1).padStart(2, '0')} – ${titleCase(a.title)}`, a.notRequired ? 'Not Required' : 'Yes']),
  ];
  const ai = sop.ai || {};
  let n = 0;

  return (
    <div className="sop-view" id="top">
      <div className="sop-toolbar">
        <div className="rt-title">
          <button className="btn ghost sm" onClick={() => navigate('/list')}>
            ← Saved SOPs
          </button>
          <div>
            <h1>{m.client}</h1>
            <p className="muted">
              {m.docId} · Version {m.version} · updated {dateTime(rec.updatedAt)}
            </p>
          </div>
        </div>
        <div className="rt-actions">
          <span className={`save-state ${dirty ? 'dirty' : ''}`}>{flash || (dirty ? 'Unsaved changes' : 'All changes saved')}</span>
          <button className="btn ghost" onClick={save} disabled={!dirty || !!busy}>
            {busy === 'save' ? <span className="spinner" /> : null} Save
          </button>
          <button className="btn primary" onClick={download} disabled={!!busy}>
            {busy === 'docx' ? <span className="spinner light" /> : <span className="file-badge docx light">DOCX</span>} Download Word
          </button>
        </div>
      </div>
      {error && <div className="alert">{error}</div>}

      <div className="sop-layout">
        <aside className="sop-side">
          <div className="panel">
            <h3 className="panel-title">{sop.gaps?.length ? `Needs your input (${sop.gaps.length})` : 'Ready'}</h3>
            {sop.gaps?.length ? (
              <ul className="gap-list">
                {sop.gaps.map((g, i) => (
                  <li key={i}>
                    <button onClick={() => jump(g.field)} className={g.field === 'question' ? 'q' : ''}>
                      {g.label}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No missing values found. Review the steps, then download the Word file.</p>
            )}
            <p className="fine">The list updates when you save.</p>
          </div>

          <div className="panel">
            <h3 className="panel-title">AI agent</h3>
            {ai.used ? (
              <>
                <p className="muted small">
                  {ai.model} · {ai.changes?.length || 0} step edits
                </p>
                {ai.requirements?.length > 0 && (
                  <details className="reqs" open>
                    <summary>Requirements it applied ({ai.requirements.length})</summary>
                    <ul>
                      {ai.requirements.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            ) : (
              <p className="muted small">Built from the standard template (AI not used). Edit the steps here, or add the Claude API key and generate again.</p>
            )}
            {rec.warnings?.map((w, i) => (
              <div key={i} className="chat-warn">
                {w}
              </div>
            ))}
          </div>

          <nav className="panel sop-toc">
            <h3 className="panel-title">Contents</h3>
            {['Document control', 'Objective', 'Scope', 'Definitions', 'Responsibilities', 'Version control'].map((t, i) => (
              <button key={t} onClick={() => document.getElementById(['meta', 'obj', 'scope', 'defs', 'resp', 'ver'][i])?.scrollIntoView({ behavior: 'smooth' })}>
                {t}
              </button>
            ))}
            {sop.sections.map((s) => (
              <button key={s.key} onClick={() => jump(`section:${s.key}`)}>
                {titleCase(s.title)}
              </button>
            ))}
            {sop.annexures.map((a) => (
              <button key={a.key} onClick={() => document.getElementById(`ann-${a.key}`)?.scrollIntoView({ behavior: 'smooth' })}>
                Annexure – {titleCase(a.title)}
              </button>
            ))}
          </nav>
        </aside>

        <article className="doc">
          <div className="doc-header" id="meta">
            <div className="doc-bar">STANDARD OPERATING PROCEDURE</div>
            <div className="meta-grid">
              {metaField('entityName', 'Entity')}
              {metaField('client', 'Client', true)}
              {metaField('preparedDate', 'Date of Preparation')}
              {metaField('preparedBy', 'Prepared By')}
              {metaField('docId', 'Document ID')}
              {metaField('vertical', 'Business Vertical', true)}
              {metaField('reviewDate', 'Date of Review')}
              {metaField('reviewedBy', 'Reviewed By')}
              {metaField('effectiveDate', 'Effective Date')}
              {metaField('procedure', 'Procedure', true)}
              {metaField('approvalDate', 'Date of Approval')}
              {metaField('approvedBy', 'Approved By')}
              {metaField('version', 'Version No.')}
              {metaField('clientShort', 'Client short name', true)}
              <div className="meta-cell muted-cell">
                <span>Page</span>Page x of y
              </div>
              {metaField('ownedBy', 'Owned By')}
            </div>
          </div>

          <div className="doc-title">
            <p>Logistics Services for</p>
            <h2>{m.client}</h2>
            <p>Standard Operating Procedure</p>
            <span>Version {Number(m.version) || m.version}.0</span>
          </div>

          <h3 className="doc-h" id="obj">
            {++n}. OBJECTIVE
          </h3>
          <AutoText value={sop.objective} onChange={(v) => update((s) => (s.objective = v))} className="para" />

          <h3 className="doc-h" id="scope">
            {++n}. SCOPE
          </h3>
          <AutoText value={sop.scopeIntro} onChange={(v) => update((s) => (s.scopeIntro = v))} className="para" />
          <table className="doc-table scope">
            <thead>
              <tr>
                <th>Operations Scope</th>
                <th>Availability</th>
              </tr>
            </thead>
            <tbody>
              {scope.map(([a, b]) => (
                <tr key={a}>
                  <td>{a}</td>
                  <td>{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fine">The scope table follows the sections below. Switch a section to “Not required” to change it.</p>

          <h3 className="doc-h" id="defs">
            {++n}. DEFINITIONS
          </h3>
          <div className="defs">
            {sop.definitions.map((d, i) => (
              <div key={i} className="def-row">
                <input value={d} onChange={(e) => update((s) => (s.definitions[i] = e.target.value))} />
                <button className="icon-btn danger" title="Remove" onClick={() => update((s) => s.definitions.splice(i, 1))}>
                  <Icon d={I.trash} />
                </button>
              </div>
            ))}
            <button className="btn ghost sm" onClick={() => update((s) => s.definitions.push('ABBR : Meaning'))}>
              <Icon d={I.plus} /> Add definition
            </button>
          </div>

          <h3 className="doc-h" id="resp">
            {++n}. RESPONSIBILITIES
          </h3>
          <AutoText value={sop.responsibilities.text} onChange={(v) => update((s) => (s.responsibilities.text = v))} className="para" />
          <div className="form-grid head-grid">
            {[
              ['title', 'Title'],
              ['name', 'Name'],
              ['email', 'E-mail'],
              ['phone', 'Phone'],
            ].map(([k, l]) => (
              <label key={k} className="field">
                <span>{l}</span>
                <input value={sop.responsibilities[k] || ''} onChange={(e) => update((s) => (s.responsibilities[k] = e.target.value))} />
              </label>
            ))}
          </div>

          <h3 className="doc-h" id="ver">
            {++n}. VERSION CONTROL
          </h3>
          <GridEditor rows={[['Version', 'Date', 'Amendment', 'Amended By'], ...sop.versions]} onChange={(rows) => update((s) => (s.versions = rows.slice(1)))} />

          {sop.sections.map((sec, si) => (
            <section key={sec.key} id={`sec-${sec.key}`} className="doc-section">
              <div className="doc-h-row">
                <h3 className="doc-h">
                  {++n}. <input className="title-input" value={sec.title} onChange={(e) => update((s) => (s.sections[si].title = e.target.value.toUpperCase()))} />
                </h3>
                <label className="nr-toggle">
                  <input type="checkbox" checked={!!sec.notRequired} onChange={(e) => update((s) => (s.sections[si].notRequired = e.target.checked))} /> Not required
                </label>
              </div>
              {sec.notRequired ? <p className="not-req">NOT REQUIRED</p> : <StepsEditor steps={sec.steps} onChange={(steps) => update((s) => (s.sections[si].steps = steps))} />}
            </section>
          ))}

          {sop.annexures.map((a, ai2) => (
            <section key={a.key} id={`ann-${a.key}`} className="doc-section">
              <div className="doc-h-row">
                <h3 className="doc-h">
                  ANNEXURE {String(ai2 + 1).padStart(2, '0')} – {a.title}
                </h3>
                {['erp', 'supporting'].includes(a.key) && (
                  <label className="nr-toggle">
                    <input type="checkbox" checked={!!a.notRequired} onChange={(e) => update((s) => (s.annexures[ai2].notRequired = e.target.checked))} /> Not required
                  </label>
                )}
              </div>
              {a.notRequired ? (
                <p className="not-req">NOT REQUIRED</p>
              ) : (
                <>
                  <AutoText value={a.text || ''} onChange={(v) => update((s) => (s.annexures[ai2].text = v))} className="para" placeholder="Notes for this annexure (optional)" />
                  {a.table && <GridEditor numbered rows={a.table} onChange={(t) => update((s) => (s.annexures[ai2].table = t))} />}
                  {a.key === 'erp' && <StepsEditor steps={a.steps || []} onChange={(steps) => update((s) => (s.annexures[ai2].steps = steps))} />}
                </>
              )}
            </section>
          ))}

          <p className="doc-foot">This document is property of {m.entityLegal}</p>
        </article>
      </div>
    </div>
  );
}
