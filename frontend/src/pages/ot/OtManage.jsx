import { useEffect, useState } from 'react';
import { otApi as api } from '../../api.js';
import { dateTime } from '../../format.js';
import OTR from '../../ot/shared.js';
import '../../ot/ot.css';

/** Module 1.3 admin page: the link for the site users, site user accounts, the sites of a month, change history. */
export default function OtManage({ user, navigate }) {
  const [tab, setTab] = useState('users');
  const [months, setMonths] = useState(null);
  const [period, setPeriod] = useState('');
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    api('/ot/months')
      .then((list) => {
        setMonths(list);
        setPeriod((list.find((m) => !m.locked) || list[0])?.period || '');
      })
      .catch((e) => setMsg({ err: true, text: e.message }));
  }, []);

  if (user.role !== 'admin') return <div className="page ot"><div className="alert">Only an admin can manage this module.</div></div>;

  const say = (text, err = false) => setMsg({ text, err });

  return (
    <div className="page ot ot-manage">
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1.3 · OT Recovery, Claim &amp; Demurrage</p>
          <h1>Manage</h1>
          <p className="muted">The link for the site users, their accounts, the sites in each month and the change history.</p>
        </div>
        <button className="btn ghost" onClick={() => navigate('/report')}>
          Back to the report
        </button>
      </div>

      <div className="tabs" role="tablist">
        {[
          ['users', 'Link & site users'],
          ['sites', 'Sites in a month'],
          ['history', 'Change history'],
        ].map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {msg && <div className={msg.err ? 'alert' : 'note'}>{msg.text}</div>}

      {(tab === 'sites' || tab === 'history') && months && (
        <label className="field" style={{ maxWidth: 280 }}>
          <span>Month</span>
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            {months.map((m) => (
              <option key={m.period} value={m.period}>
                {m.label}
                {m.locked ? ' (locked)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}

      {tab === 'users' && <UsersTab say={say} />}
      {tab === 'sites' && period && <SitesTab key={period} period={period} say={say} onNewMonth={(m) => { setMonths((l) => [{ period: m.period, reportDate: m.reportDate, locked: m.locked, label: m.label }, ...l]); setPeriod(m.period); }} latest={months?.[0]?.period} />}
      {tab === 'history' && period && <HistoryTab key={period} period={period} />}
    </div>
  );
}

function UsersTab({ say }) {
  const [users, setUsers] = useState(null);
  const [link, setLink] = useState('');
  const [sites, setSites] = useState([]);
  const [add, setAdd] = useState({ fullName: '', username: '', password: '', site: '' });
  const [pw, setPw] = useState({});

  const load = () =>
    api('/ot/users')
      .then(setUsers)
      .catch((e) => say(e.message, true));
  useEffect(() => {
    load();
    api('/ot/link').then((r) => setLink(r.url)).catch(() => setLink(`${window.location.origin}/ot`));
    api('/ot/months')
      .then((list) => list[0] && api(`/ot/months/${list[0].period}`))
      .then((m) => m && setSites(m.sites.map((s) => s.code)))
      .catch(() => {});
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      say('Link copied. Send it to the site users with their username and password.');
    } catch {
      document.getElementById('otLink')?.select();
      say('Select the link and press Ctrl+C to copy it.');
    }
  };

  const siteOptions = (current) => {
    const all = [...new Set([...sites, current].filter(Boolean))];
    return [<option key="" value="">— choose —</option>, ...all.map((c) => <option key={c} value={c}>{c}</option>)];
  };

  return (
    <>
      <div className="panel">
        <h3 className="panel-title">Link for the site users</h3>
        <p className="muted" style={{ marginTop: -4 }}>
          This link opens the OT Recovery sign-in page. After signing in, each person goes straight to the report and can fill in only their own column.
        </p>
        <div className="ot-link">
          <input id="otLink" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link for the site users" />
          <button className="btn primary" onClick={copy}>
            Copy link
          </button>
        </div>
        <p className="fine">The portal must be running and reachable from their computers (same network, or the server address).</p>
      </div>

      <div className="panel table-wrap">
        <h3 className="panel-title">Site users</h3>
        {!users ? (
          <p className="muted">
            <span className="spinner" /> Loading…
          </p>
        ) : (
          <table className="rtable">
            <thead>
              <tr>
                <th className="left">Name</th>
                <th className="left">Username</th>
                <th className="left">Column (site)</th>
                <th className="left">New password</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <UserRow
                  key={u.username}
                  u={u}
                  siteOptions={siteOptions}
                  pw={pw[u.username] || ''}
                  setPw={(v) => setPw((p) => ({ ...p, [u.username]: v }))}
                  say={say}
                  reload={load}
                />
              ))}
              {users.length === 0 && (
                <tr>
                  <td className="left muted" colSpan={5}>
                    No site users yet. Add the first one below.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}

        <form
          className="ot-add"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api('/ot/users', { method: 'POST', body: add });
              say(`${add.fullName || add.username} added. Send them the link with their username and password.`);
              setAdd({ fullName: '', username: '', password: '', site: '' });
              load();
            } catch (err) {
              say(err.message, true);
            }
          }}
        >
          <label className="field">
            <span>Name</span>
            <input value={add.fullName} onChange={(e) => setAdd({ ...add, fullName: e.target.value })} placeholder="e.g. Kasun Perera" required />
          </label>
          <label className="field">
            <span>Username</span>
            <input value={add.username} onChange={(e) => setAdd({ ...add, username: e.target.value })} placeholder="e.g. kasun" autoComplete="off" required />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" value={add.password} onChange={(e) => setAdd({ ...add, password: e.target.value })} autoComplete="new-password" minLength={8} required />
          </label>
          <label className="field">
            <span>Column (site)</span>
            <select value={add.site} onChange={(e) => setAdd({ ...add, site: e.target.value })} required>
              {siteOptions('')}
            </select>
          </label>
          <button className="btn primary" type="submit">
            Add site user
          </button>
        </form>
      </div>
    </>
  );
}

function UserRow({ u, siteOptions, pw, setPw, say, reload }) {
  const [name, setName] = useState(u.fullName);
  const [site, setSite] = useState(u.site);
  const [confirm, setConfirm] = useState(false);
  return (
    <tr>
      <td className="left">
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" />
      </td>
      <td className="left">{u.username}</td>
      <td className="left">
        <select value={site} onChange={(e) => setSite(e.target.value)} aria-label="Site">
          {siteOptions(u.site)}
        </select>
      </td>
      <td className="left">
        <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Leave empty to keep" autoComplete="new-password" aria-label="New password" />
      </td>
      <td>
        <div className="row-actions">
          <button
            className="btn primary sm"
            onClick={async () => {
              try {
                await api(`/ot/users/${encodeURIComponent(u.username)}`, { method: 'PUT', body: { fullName: name, site } });
                if (pw) await api(`/ot/users/${encodeURIComponent(u.username)}/password`, { method: 'POST', body: { password: pw } });
                setPw('');
                say(`${name} saved${pw ? ' with the new password' : ''}.`);
                reload();
              } catch (e) {
                say(e.message, true);
              }
            }}
          >
            Save
          </button>
          {confirm ? (
            <>
              <button
                className="btn danger-solid sm"
                onClick={async () => {
                  try {
                    await api(`/ot/users/${encodeURIComponent(u.username)}`, { method: 'DELETE' });
                    say(`${u.fullName} can no longer sign in.`);
                    reload();
                  } catch (e) {
                    say(e.message, true);
                  }
                }}
              >
                Yes, remove
              </button>
              <button className="btn ghost sm" onClick={() => setConfirm(false)}>
                Keep
              </button>
            </>
          ) : (
            <button className="btn danger sm" onClick={() => setConfirm(true)}>
              Remove
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function SitesTab({ period, say, onNewMonth, latest }) {
  const [month, setMonth] = useState(null);
  const [rows, setRows] = useState([]);
  useEffect(() => {
    api(`/ot/months/${period}`)
      .then((m) => {
        setMonth(m);
        setRows(m.sites.map((s) => ({ ...s })));
      })
      .catch((e) => say(e.message, true));
  }, [period]);
  if (!month) return <div className="panel center"><span className="spinner" /> Loading…</div>;

  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i, d) => setRows((r) => {
    const n = r.slice();
    [n[i], n[i + d]] = [n[i + d], n[i]];
    return n;
  });
  const next = latest ? OTR.monthLabel(OTR.nextPeriod(latest)) : '';

  return (
    <div className="panel table-wrap">
      <h3 className="panel-title">Columns in {month.label}</h3>
      <p className="muted" style={{ marginTop: -4 }}>
        Changes apply to this month only. Each new month copies the sites of the month before it and is created automatically on the last day of the month. Tick
        “Service” for columns such as CSS, which are not counted as sites in the email sentence.
      </p>
      {month.locked ? (
        <div className="note">{month.label} is locked. Unlock it on the report page to change its sites.</div>
      ) : (
        <>
          <table className="rtable">
            <thead>
              <tr>
                <th className="left">Code</th>
                <th className="left">Person above the column</th>
                <th className="left">Service</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((s, i) => (
                <tr key={i}>
                  <td className="left">
                    <input type="text" value={s.code} maxLength={12} onChange={(e) => set(i, { code: e.target.value.toUpperCase() })} aria-label="Site code" />
                  </td>
                  <td className="left">
                    <input type="text" value={s.person} onChange={(e) => set(i, { person: e.target.value })} aria-label="Person" />
                  </td>
                  <td className="left">
                    <input type="checkbox" checked={!!s.service} onChange={(e) => set(i, { service: e.target.checked })} aria-label="Service, not a site" />
                  </td>
                  <td>
                    <div className="row-actions">
                      <button className="btn ghost sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move left">↑</button>
                      <button className="btn ghost sm" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move right">↓</button>
                      <button className="btn danger sm" onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>Remove</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="form-row">
            <button className="btn ghost" onClick={() => setRows((r) => [...r, { code: '', person: '', service: false }])}>
              + Add site
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                try {
                  const m = await api(`/ot/months/${period}/sites`, { method: 'PUT', body: { sites: rows } });
                  setMonth(m);
                  setRows(m.sites.map((s) => ({ ...s })));
                  say(`Sites saved for ${m.label}.`);
                } catch (e) {
                  say(e.message, true);
                }
              }}
            >
              Save sites for {month.label}
            </button>
          </div>
        </>
      )}
      {next && (
        <div className="form-row">
          <button
            className="btn ghost"
            onClick={async () => {
              try {
                const m = await api('/ot/months', { method: 'POST' });
                say(`${m.label} created.`);
                onNewMonth(m);
              } catch (e) {
                say(e.message, true);
              }
            }}
          >
            Start {next} now
          </button>
          <span className="fine" style={{ margin: 0 }}>Only needed to create it before the last day of the month.</span>
        </div>
      )}
    </div>
  );
}

const ACTIONS = { cell_changed: 'Changed', month_locked: 'Locked month', month_unlocked: 'Unlocked month', sites_changed: 'Changed sites', month_created: 'Month created' };
const fieldLabel = (key) => OTR.SECTIONS.flatMap((s) => s.rows).find((r) => r.key === key)?.label || key || '';

function HistoryTab({ period }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    api(`/ot/months/${period}/audit`).then(setRows).catch(() => setRows([]));
  }, [period]);
  if (!rows) return <div className="panel center"><span className="spinner" /> Loading…</div>;
  if (!rows.length) return <div className="panel center empty"><p>No changes recorded for this month yet.</p></div>;
  return (
    <div className="panel table-wrap">
      <table className="rtable compact">
        <thead>
          <tr>
            <th className="left">When</th>
            <th className="left">Who</th>
            <th className="left">What</th>
            <th className="left">Site</th>
            <th className="left">Cell</th>
            <th>Before</th>
            <th>After</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="left">{dateTime(r.at)}</td>
              <td className="left">{r.who}</td>
              <td className="left">{ACTIONS[r.action] || r.action}</td>
              <td className="left">{r.site || ''}</td>
              <td className="left">{fieldLabel(r.field)}</td>
              <td>{r.old ?? ''}</td>
              <td>{r.new ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
