import { useEffect, useState } from 'react';
import { api } from '../api.js';

const GROUPS = [
  { key: 'srilanka', title: 'Sri Lanka sites', money: true },
  { key: 'malaysia', title: 'Malaysia sites' },
  { key: 'indonesia', title: 'Indonesia sites' },
  { key: 'india', title: 'India sites' },
];

const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

export default function Settings({ user }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const admin = user.role === 'admin';

  useEffect(() => {
    api('/settings')
      .then(setS)
      .catch((e) => setError(e.message));
  }, []);

  if (!s)
    return (
      <div className="panel center">
        {error ? <div className="alert">{error}</div> : <><span className="spinner" /> Loading…</>}
      </div>
    );

  const setSite = (g, i, field, value) => {
    setSaved('');
    setS((p) => ({ ...p, [g]: p[g].map((r, j) => (j === i ? { ...r, [field]: value } : r)) }));
  };
  const setMin = (i, field, value) => {
    setSaved('');
    setS((p) => ({ ...p, minCommitments: p.minCommitments.map((r, j) => (j === i ? { ...r, [field]: value } : r)) }));
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const clean = { ...s, daysPerMonth: Number(s.daysPerMonth) };
      for (const g of GROUPS) {
        clean[g.key] = s[g.key].map((r) => ({
          ...r,
          capacity: Number(r.capacity) || 0,
          margin: Number(r.margin) || 0,
          ...(g.money ? { revenuePerCbmMonth: Number(r.revenuePerCbmMonth) || 0, profitPerCbmMonth: Number(r.profitPerCbmMonth) || 0 } : {}),
        }));
      }
      clean.minCommitments = s.minCommitments
        .filter((m) => m.code || m.client)
        .map((m) => ({ ...m, below25: numOrNull(m.below25), ambient: numOrNull(m.ambient), cold: numOrNull(m.cold) }));
      setS(await api('/settings', { method: 'PUT', body: clean }));
      setSaved('Settings saved. New uploads use them; use “Recalculate” on a report to update an older one.');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const ro = !admin;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1 · CBM Utilization</p>
          <h1>Report settings</h1>
          <p className="muted">
            Capacities, demand fluctuation + Honeycomb rates and revenue rates used in the calculations. Actual Sellable = Capacity − Occupied − Capacity × rate.
            {!admin && ' Only an admin can change these.'}
          </p>
        </div>
        {admin && (
          <button className="btn primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        )}
      </div>
      {error && <div className="alert">{error}</div>}
      {saved && <div className="note">{saved}</div>}

      <div className="panel">
        <div className="form-row">
          <label className="field">
            <span>Days per month (for daily opportunity cost)</span>
            <input type="number" step="0.5" value={s.daysPerMonth} disabled={ro} onChange={(e) => setS({ ...s, daysPerMonth: e.target.value })} />
          </label>
          <label className="field grow">
            <span>Sri Lanka page note</span>
            <input value={s.cssOpenCapacity || ''} disabled={ro} onChange={(e) => setS({ ...s, cssOpenCapacity: e.target.value })} />
          </label>
        </div>
      </div>

      {GROUPS.map((g) => (
        <div className="panel table-wrap" key={g.key}>
          <h3 className="panel-title">{g.title}</h3>
          <table className="rtable edit">
            <thead>
              <tr>
                <th className="left">Site</th>
                <th>Capacity (CBM)</th>
                <th>Demand fluctuation + Honeycomb %</th>
                {g.money && (
                  <>
                    <th>Revenue / CBM / month (LKR)</th>
                    <th>Net profit / CBM / month (LKR)</th>
                    <th>In total</th>
                    <th>In index</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {s[g.key].map((r, i) => (
                <tr key={r.key}>
                  <td className="left">
                    <input className="wide" value={r.name} disabled={ro} onChange={(e) => setSite(g.key, i, 'name', e.target.value)} />
                  </td>
                  <td>
                    <input type="number" value={r.capacity} disabled={ro} onChange={(e) => setSite(g.key, i, 'capacity', e.target.value)} />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="1"
                      value={Math.round(Number(r.margin) * 10000) / 100}
                      disabled={ro}
                      onChange={(e) => setSite(g.key, i, 'margin', Number(e.target.value) / 100)}
                    />
                  </td>
                  {g.money && (
                    <>
                      <td>
                        <input type="number" value={r.revenuePerCbmMonth} disabled={ro} onChange={(e) => setSite(g.key, i, 'revenuePerCbmMonth', e.target.value)} />
                      </td>
                      <td>
                        <input type="number" value={r.profitPerCbmMonth} disabled={ro} onChange={(e) => setSite(g.key, i, 'profitPerCbmMonth', e.target.value)} />
                      </td>
                      <td>
                        <input type="checkbox" checked={!!r.inTotal} disabled={ro} onChange={(e) => setSite(g.key, i, 'inTotal', e.target.checked)} />
                      </td>
                      <td>
                        <input type="checkbox" checked={r.inIndex !== false} disabled={ro} onChange={(e) => setSite(g.key, i, 'inIndex', e.target.checked)} />
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {g.key !== 'srilanka' && <p className="fine">A site with capacity 0 is hidden from the report.</p>}
        </div>
      ))}

      <div className="panel">
        <h3 className="panel-title">Summary rules (Generate report)</h3>
        <p className="fine">Client codes as written in the CBM reports, separated by commas. Used when the Summary is built from the 9 CBM reports.</p>
        <div className="form-row">
          {[
            ['kfcExclude', 'Taken out of Kandana DC (KFC)'],
            ['egfCwClients', 'Clients that make up Expo Global Freeport CW'],
            ['egfExclude', 'Also taken out of Expo Global Freeport (EGF)'],
            ['below25Exclude', 'Left out of the Below 25 figure'],
          ].map(([field, label]) => (
            <label className="field grow" key={field}>
              <span>{label}</span>
              <input
                value={Array.isArray(s.summaryRules?.[field]) ? s.summaryRules[field].join(', ') : s.summaryRules?.[field] || ''}
                disabled={ro}
                onChange={(e) => {
                  setSaved('');
                  setS({ ...s, summaryRules: { ...(s.summaryRules || {}), [field]: e.target.value } });
                }}
              />
            </label>
          ))}
        </div>
      </div>

      <div className="panel table-wrap">
        <div className="panel-row">
          <h3 className="panel-title">Minimum Billable Commitment CBM (for uploaded Summary sheets)</h3>
          {admin && (
            <button
              className="btn ghost sm"
              onClick={() => setS({ ...s, minCommitments: [...s.minCommitments, { site: '', code: '', client: '', below25: null, ambient: null, cold: null }] })}
            >
              + Add client
            </button>
          )}
        </div>
        <table className="rtable edit">
          <thead>
            <tr>
              <th className="left">Site</th>
              <th className="left">Client code</th>
              <th className="left">Client name</th>
              <th>Below 25</th>
              <th>Ambient</th>
              <th>2C-8C</th>
              {admin && <th />}
            </tr>
          </thead>
          <tbody>
            {s.minCommitments.map((m, i) => (
              <tr key={i}>
                <td className="left">
                  <input value={m.site} disabled={ro} onChange={(e) => setMin(i, 'site', e.target.value)} />
                </td>
                <td className="left">
                  <input value={m.code} disabled={ro} onChange={(e) => setMin(i, 'code', e.target.value)} />
                </td>
                <td className="left">
                  <input className="wide" value={m.client} disabled={ro} onChange={(e) => setMin(i, 'client', e.target.value)} />
                </td>
                {['below25', 'ambient', 'cold'].map((f) => (
                  <td key={f}>
                    <input type="number" value={m[f] ?? ''} disabled={ro} onChange={(e) => setMin(i, f, e.target.value)} />
                  </td>
                ))}
                {admin && (
                  <td>
                    <button className="btn danger sm" onClick={() => setS({ ...s, minCommitments: s.minCommitments.filter((_, j) => j !== i) })}>
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
