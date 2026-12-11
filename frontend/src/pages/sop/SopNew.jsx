import { useEffect, useRef, useState } from 'react';
import { api, streamApi } from '../../api.js';
import { todayIso } from '../../format.js';
import AgentFlow from './AgentFlow.jsx';

const EXAMPLE = `Example – type in your own words, as much as you know:
• Client sends the weekly inbound plan every Friday before 12 noon; packing list 24 hours before arrival.
• Vehicles received before 3 pm on weekdays; OT agreed case by case.
• Products are Below 25°C and 2–8°C; temperature report weekly.
• Damaged stock removed by the client within 2 days. No returns accepted.
• Orders before 2 pm dispatched same day; urgent orders max 3 per day.
• Monthly volume 300 CBM in / 300 CBM out, 10 inbound vehicles, 40 orders.
• TTT 40ft 6 hrs, 20ft 4 hrs, LCL 3 hrs. Working hours Mon–Fri 8.00 a.m.–5.00 p.m.`;

const TIPS = ['Plan & cut-off times', 'Documents & lead times', 'Temperature / storage rules', 'Damage, returns & expiry rules', 'VAS details', 'Volumes', 'KPIs & working hours', 'Client systems'];

const empty = {
  entity: '',
  templateKey: '',
  clientName: '',
  clientShort: '',
  clientCode: '',
  procedure: 'Warehouse Inbound, Outbound & Storage',
  version: '01',
  preparedDate: todayIso(),
  effectiveDate: '',
  preparedBy: '',
  headName: '',
  headEmail: '',
  headPhone: '',
  notes: '',
  options: {},
};

export default function SopNew({ user, navigate }) {
  const [opts, setOpts] = useState(null);
  const [form, setForm] = useState({ ...empty, preparedBy: user.fullName || '' });
  const [error, setError] = useState('');
  const [run, setRun] = useState(null); // { events: [], done, error }
  const abort = useRef(null);

  useEffect(() => {
    api('/sop/options')
      .then(setOpts)
      .catch((e) => setError(e.message));
    return () => abort.current?.abort();
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const vertical = opts?.verticals.find((v) => v.key === form.templateKey);

  const pickVertical = (v) =>
    setForm((f) => ({
      ...f,
      templateKey: v.key,
      entity: f.entity && (v.entity === 'EGF') === (f.entity === 'EGF') ? f.entity : v.entity,
      options: Object.fromEntries((opts?.options || []).map((o) => [o.key, !!v.defaults[o.key]])),
    }));

  const generate = async () => {
    setError('');
    if (!form.templateKey) return setError('Choose the business vertical.');
    if (!form.clientName.trim()) return setError('Enter the client name.');
    abort.current = new AbortController();
    const events = [];
    setRun({ events: [], done: false });
    const started = Date.now();
    try {
      await streamApi(
        '/sop/generate',
        form,
        (ev) => {
          if (ev.type === 'step') {
            events.push(ev);
            setRun({ events: [...events], done: false });
          } else if (ev.type === 'done') {
            setTimeout(() => navigate(`/sop/${ev.id}`), Math.max(600, 1800 - (Date.now() - started)));
            setRun({ events: [...events], done: true, warnings: ev.warnings });
          } else if (ev.type === 'error') {
            setRun({ events: [...events], done: false, error: ev.error });
          }
        },
        abort.current.signal
      );
    } catch (e) {
      setRun(null);
      setError(e.message);
    }
  };

  const busy = run && !run.error;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 2 · SOP Generator</p>
          <h1>Create a client SOP</h1>
          <p className="muted">
            Fill in the client and type the agreed operating details. The AI agent builds the SOP in the standard format, then you review it and download the Word file.
          </p>
        </div>
        <button className="btn ghost" onClick={() => navigate('/list')}>
          Saved SOPs
        </button>
      </div>

      {opts && !opts.ai.configured && (
        <div className="warn-box">
          <strong>AI is not set up yet.</strong> The SOP will be built from the standard template only, and your typed details will not be applied. Add your Claude key as <code>ANTHROPIC_API_KEY</code> in{' '}
          <code>backend\.env</code> and restart the portal to turn the AI agent on.
        </div>
      )}

      {run ? (
        <div className="panel">
          <AgentFlow events={run.events} done={run.done} error={run.error} ai={opts?.ai.configured && !!form.notes.trim()} model={opts?.ai.model} />
          {run.error && (
            <div className="form-row">
              <button className="btn primary" onClick={generate}>
                Try again
              </button>
              <button className="btn ghost" onClick={() => setRun(null)}>
                Back to the form
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <section className="panel">
            <h3 className="panel-title">
              <span className="step-n">1</span> Business vertical
            </h3>
            {!opts && !error && (
              <p className="muted">
                <span className="spinner" /> Loading…
              </p>
            )}
            <div className="vertical-grid">
              {opts?.verticals.map((v) => (
                <button key={v.key} type="button" className={`vertical-card ${form.templateKey === v.key ? 'on' : ''}`} onClick={() => pickVertical(v)}>
                  <strong>{v.label}</strong>
                  <span>{opts.entities.find((e) => e.key === v.entity)?.short} template</span>
                </button>
              ))}
            </div>
          </section>

          <section className="panel">
            <h3 className="panel-title">
              <span className="step-n">2</span> Client &amp; document control
            </h3>
            <div className="form-grid">
              <label className="field">
                <span>Entity / site *</span>
                <select value={form.entity} onChange={set('entity')}>
                  <option value="">Choose…</option>
                  {opts?.entities.map((e) => (
                    <option key={e.key} value={e.key}>
                      {e.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field span-2">
                <span>Client legal name *</span>
                <input value={form.clientName} onChange={set('clientName')} placeholder="e.g. Sunshine Healthcare Lanka Ltd." />
              </label>
              <label className="field">
                <span>Short name (used in steps)</span>
                <input value={form.clientShort} onChange={set('clientShort')} placeholder="e.g. Sunshine Healthcare" />
              </label>
              <label className="field">
                <span>Client code</span>
                <input value={form.clientCode} onChange={(e) => setForm((f) => ({ ...f, clientCode: e.target.value.toUpperCase() }))} placeholder="e.g. SUNSB" maxLength={20} />
              </label>
              <label className="field span-2">
                <span>Procedure</span>
                <input value={form.procedure} onChange={set('procedure')} />
              </label>
              <label className="field">
                <span>Version</span>
                <input value={form.version} onChange={set('version')} maxLength={6} />
              </label>
              <label className="field">
                <span>Date of preparation</span>
                <input type="date" value={form.preparedDate} onChange={set('preparedDate')} />
              </label>
              <label className="field">
                <span>Effective date</span>
                <input type="date" value={form.effectiveDate} onChange={set('effectiveDate')} />
              </label>
              <label className="field">
                <span>Prepared by</span>
                <input value={form.preparedBy} onChange={set('preparedBy')} />
              </label>
              <label className="field">
                <span>Business Head name</span>
                <input value={form.headName} onChange={set('headName')} />
              </label>
              <label className="field">
                <span>Business Head e-mail</span>
                <input type="email" value={form.headEmail} onChange={set('headEmail')} />
              </label>
              <label className="field">
                <span>Business Head phone</span>
                <input value={form.headPhone} onChange={set('headPhone')} />
              </label>
            </div>
          </section>

          <section className="panel">
            <h3 className="panel-title">
              <span className="step-n">3</span> Sections to include
            </h3>
            <p className="muted small">Inbound, Outbound, Inventory Management, Volume Matrix and KPIs are always included.{vertical ? ' Defaults are set for the chosen vertical.' : ''}</p>
            <div className="toggle-grid">
              {opts?.options.map((o) => (
                <label key={o.key} className={`toggle-card ${form.options[o.key] ? 'on' : ''}`}>
                  <input type="checkbox" checked={!!form.options[o.key]} onChange={(e) => setForm((f) => ({ ...f, options: { ...f.options, [o.key]: e.target.checked } }))} />
                  <div>
                    <strong>{o.label}</strong>
                    <span>{o.hint}</span>
                  </div>
                </label>
              ))}
            </div>
          </section>

          <section className="panel">
            <h3 className="panel-title">
              <span className="step-n">4</span> Operating details
            </h3>
            <p className="muted small">The AI reads this and adapts the procedure steps, volumes and KPIs. Anything you leave out stays as the standard practice or is marked TBD.</p>
            <div className="tips">
              {TIPS.map((t) => (
                <span key={t} className="chip">
                  {t}
                </span>
              ))}
            </div>
            <textarea className="notes" rows={11} value={form.notes} onChange={set('notes')} placeholder={EXAMPLE} />
            <div className="fine">{form.notes.length.toLocaleString()} / 15,000 characters</div>
          </section>

          {error && <div className="alert">{error}</div>}
          <div className="generate-bar">
            <span className="muted">
              {vertical ? (
                <>
                  <b>{vertical.label}</b> · {form.clientName || 'client name missing'}
                </>
              ) : (
                'Choose a vertical to start'
              )}
            </span>
            <button className="btn primary lg" onClick={generate} disabled={busy || !form.templateKey || !form.clientName.trim()}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
              </svg>
              Generate SOP
            </button>
          </div>
        </>
      )}
    </div>
  );
}
