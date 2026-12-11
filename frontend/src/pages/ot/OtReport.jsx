import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { otApi as api, saveBlob } from '../../api.js';
import { dateTime } from '../../format.js';
import OTR from '../../ot/shared.js';
import '../../ot/ot.css';

const fmtNum = (v) => (v == null || v === '' ? '' : Math.round(Number(v)).toLocaleString('en-US'));
const fmtPct = (v) => `${Math.round(Number(v) * 100)}%`;
const looksNumeric = (v) => typeof v === 'string' && /^[\d,.\s]+$/.test(v);
function fmtAuto(row, v) {
  if (v == null) return '';
  if (row.fmt === 'pct') return fmtPct(v);
  if (row.fmt === 'pctdash') return v ? fmtPct(v) : '-';
  if (row.fmt === 'numdash') return v ? fmtNum(v) : '-';
  if (row.fmt === 'num') return fmtNum(v);
  return String(v);
}
function fmtStored(row, v) {
  if (v == null) return '';
  if (row.kind === 'num') return fmtNum(v);
  if (row.numeric && looksNumeric(v)) return fmtNum(String(v).replace(/[,\s]/g, ''));
  return String(v);
}
const rawNum = (v) => (v == null ? '' : String(Math.round(Number(v) * 100) / 100));
const labelOf = (key) => OTR.SECTIONS.flatMap((s) => s.rows).find((r) => r.key === key)?.label || key;
const replay = (node, cls) => {
  if (!node) return;
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
};

/** The report being filled now is last month's (figures come in during the first week of the next month). */
function defaultPeriod(months) {
  const d = new Date();
  const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  const p = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  return months.some((m) => m.period === p) ? p : months[0]?.period;
}

/** Cells (white and grey) whose value differs between two loads of the same month. */
function changedCells(a, b) {
  const out = [];
  if (!a || !b || a.period !== b.period) return out;
  for (const s of b.sites) {
    const ea = a.entries[s.code] || {};
    const eb = b.entries[s.code] || {};
    const ka = OTR.calc(ea);
    const kb = OTR.calc(eb);
    for (const row of OTR.SECTIONS.flatMap((x) => x.rows)) {
      if (row.spacer) continue;
      const differs = row.kind === 'auto' ? ka[row.key] !== kb[row.key] : (ea[row.key] ?? null) !== (eb[row.key] ?? null);
      if (differs) out.push({ site: s.code, key: row.key, who: eb.updatedByName, by: eb.updatedBy });
    }
  }
  return out;
}

/** One white cell. Keeps what is typed until it is saved, then shows the saved value. */
function InputCell({ row, site, stored, onSave }) {
  const [draft, setDraft] = useState(null); // null = not editing
  const [state, setState] = useState(''); // saving | saved | failed
  const ref = useRef(null);
  const isNum = row.kind === 'num';
  const shown = draft != null ? draft : isNum ? fmtNum(stored) : stored ?? '';

  useLayoutEffect(() => {
    if (row.kind === 'long' && ref.current) {
      ref.current.style.height = 'auto';
      ref.current.style.height = `${Math.max(27, ref.current.scrollHeight)}px`;
    }
  });

  const commit = async () => {
    if (draft == null) return;
    let value = draft.trim();
    const before = isNum ? rawNum(stored) : stored ?? '';
    if (isNum) value = value.replace(/,/g, '');
    if (value === String(before)) {
      setDraft(null);
      return;
    }
    if (isNum && value !== '' && !Number.isFinite(Number(value))) {
      setState('failed');
      onSave(null, `${site}: enter a number in "${row.label}", for example 125000.50`);
      return;
    }
    setState('saving');
    const ok = await onSave(value);
    if (ok) {
      setDraft(null);
      setState('saved');
      setTimeout(() => setState(''), 1000);
    } else setState('failed');
  };

  const keys = (e) => {
    if (e.key === 'Enter' && !(row.kind === 'long' && e.altKey)) {
      e.preventDefault();
      const list = [...document.querySelectorAll(`.ot-in[data-site="${CSS.escape(site)}"]`)];
      const next = list[list.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)];
      if (next) next.focus();
      else e.currentTarget.blur();
    } else if (e.key === 'Enter' && row.kind === 'long' && e.altKey) {
      e.preventDefault();
      const t = e.currentTarget;
      const s = t.selectionStart;
      setDraft(`${t.value.slice(0, s)}\n${t.value.slice(t.selectionEnd)}`);
    } else if (e.key === 'Escape') {
      setDraft(null);
      setState('');
    }
  };

  const props = {
    ref,
    className: `ot-in ${isNum ? '' : 'text'} ${state}`,
    'data-site': site,
    'data-field': row.key,
    'aria-label': `${site} ${row.label}`,
    value: shown,
    maxLength: 2000,
    onFocus: () => setDraft(isNum ? rawNum(stored) : stored ?? ''),
    onChange: (e) => setDraft(e.target.value),
    onBlur: commit,
    onKeyDown: keys,
  };
  return row.kind === 'long' ? <textarea rows={1} {...props} /> : <input type="text" inputMode={isNum ? 'decimal' : undefined} autoComplete="off" {...props} />;
}

export default function OtReport({ user, period: wanted, navigate }) {
  const [months, setMonths] = useState(null);
  const [month, setMonth] = useState(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);
  const [live, setLive] = useState(true);
  const [animKey, setAnimKey] = useState(0);
  const monthRef = useRef(null);
  const flashRef = useRef([]);
  const tableRef = useRef(null);
  const toastTimer = useRef(null);
  monthRef.current = month;

  const say = useCallback((text, err = false) => {
    setToast({ text, err });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), err ? 6000 : 2800);
  }, []);

  useEffect(() => {
    api('/ot/months')
      .then(setMonths)
      .catch((e) => setError(e.message));
  }, []);

  const period = months && (months.some((m) => m.period === wanted) ? wanted : defaultPeriod(months));

  const loadMonth = useCallback(
    (p, animate) =>
      api(`/ot/months/${p}`).then((m) => {
        setMonth(m);
        if (animate) setAnimKey((k) => k + 1);
      }),
    []
  );

  useEffect(() => {
    if (!period) return;
    setMonth(null);
    loadMonth(period, true).catch((e) => setError(e.message));
  }, [period, loadMonth]);

  // Live refresh every 15 s (paused while typing or when the tab is hidden).
  useEffect(() => {
    if (!period) return undefined;
    const id = setInterval(async () => {
      if (document.hidden || document.activeElement?.classList.contains('ot-in')) return;
      try {
        const fresh = await api(`/ot/months/${period}`);
        setLive(true);
        const old = monthRef.current;
        if (old && JSON.stringify(fresh) !== JSON.stringify(old)) {
          const changed = changedCells(old, fresh).filter((c) => c.by !== user.username);
          flashRef.current = changed.map((c) => ({ ...c, cls: 'remote' }));
          setMonth(fresh);
          const people = [...new Set(changed.map((c) => `${c.who || 'Someone'} (${c.site})`))];
          if (people.length) say(`Updated just now by ${people.join(', ')}`);
        }
      } catch {
        setLive(false);
      }
    }, 15000);
    return () => clearInterval(id);
  }, [period, user.username, say]);

  // Flash cells that changed (after the table has re-rendered).
  useEffect(() => {
    if (!flashRef.current.length || !tableRef.current) return;
    for (const c of flashRef.current) replay(tableRef.current.querySelector(`td[data-cell="${CSS.escape(`${c.site}|${c.key}`)}"]`), c.cls);
    flashRef.current = [];
  });

  if (error) return <div className="page ot"><div className="alert">{error}</div></div>;
  if (!months || !month) {
    return (
      <div className="page ot">
        <div className="panel center">
          <span className="spinner" /> Loading…
        </div>
      </div>
    );
  }

  const isAdmin = user.role === 'admin';
  const canEdit = (code) => !month.locked && (isAdmin || (user.role === 'site' && user.site === code));
  const isMine = (code) => user.role === 'site' && user.site === code;
  const mySite = month.sites.find((s) => s.code === user.site);
  const calcs = Object.fromEntries(month.sites.map((s) => [s.code, OTR.calc(month.entries[s.code])]));

  const save = async (site, field, value, problem) => {
    if (problem) {
      say(problem, true);
      return false;
    }
    try {
      const { entry } = await api(`/ot/months/${month.period}/entries/${encodeURIComponent(site)}`, { method: 'PUT', body: { field, value } });
      const before = monthRef.current;
      const next = { ...before, entries: { ...before.entries, [site]: entry } };
      flashRef.current = changedCells(before, next)
        .filter((c) => OTR.SECTIONS.flatMap((s) => s.rows).find((r) => r.key === c.key)?.kind === 'auto')
        .map((c) => ({ ...c, cls: 'bump' }));
      setMonth(next);
      return true;
    } catch (e) {
      say(e.message, true);
      if (/locked|only fill/i.test(e.message)) loadMonth(month.period).catch(() => {});
      return false;
    }
  };

  const toggleLock = async () => {
    try {
      const m = await api(`/ot/months/${month.period}/lock`, { method: 'POST', body: { locked: !month.locked } });
      setMonth(m);
      setMonths((list) => list.map((x) => (x.period === m.period ? { ...x, locked: m.locked } : x)));
      say(m.locked ? `${m.label} is locked.` : `${m.label} is open for changes.`);
    } catch (e) {
      say(e.message, true);
    }
  };

  const download = async () => {
    try {
      const { monthWorkbook } = await import('../../ot/excel.js');
      const { blob, fileName } = await monthWorkbook(month);
      saveBlob(blob, fileName);
    } catch (e) {
      say(`Could not make the Excel file: ${e.message}`, true);
    }
  };

  const copyForEmail = async () => {
    const html = emailHtml(month, calcs);
    try {
      if (!window.isSecureContext || !window.ClipboardItem) throw new Error('fallback');
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([tableRef.current?.innerText || ''], { type: 'text/plain' }) })]);
      say('Copied. Paste it into your Outlook email.');
    } catch {
      // Works on plain http too: copy a rendered copy of the email.
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:-10000px;top:0;background:#fff';
      box.innerHTML = html;
      document.body.append(box);
      const range = document.createRange();
      range.selectNodeContents(box);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const ok = document.execCommand('copy');
      sel.removeAllRanges();
      box.remove();
      say(ok ? 'Copied. Paste it into your Outlook email.' : 'Copy did not work in this browser. Select the report and press Ctrl+C.', !ok);
    }
  };

  let notice;
  if (month.locked) notice = `${month.label} is locked. The figures are saved and can no longer be changed.`;
  else if (isAdmin) notice = 'You can fill in every column. Grey rows are calculated automatically. Each cell saves when you leave it.';
  else if (user.role === 'site' && mySite) notice = `Fill in the white cells in your column, ${mySite.code} (outlined in orange). Grey rows are calculated automatically. Each cell saves when you leave it.`;
  else if (user.role === 'site') notice = `${user.site} is not part of ${month.label}. There is nothing for you to fill in this month.`;
  else notice = 'You can view and download this report. Each site fills in its own column.';

  const years = [...new Set(months.map((m) => m.period.slice(0, 4)))];
  let rowIndex = 0;

  const cell = (row, s) => {
    const e = month.entries[s.code] || {};
    const k = calcs[s.code];
    const mine = isMine(s.code) ? ' mine' : '';
    const key = `${s.code}|${row.key}`;
    if (row.kind === 'auto') {
      if (row.key === 'breakdown_total' && k.breakdown_total == null) return <td key={key} data-cell={key} className={`num${mine}`} />;
      if (row.key === 'recovery' && e.revenue == null && e.revenue_note) return <td key={key} data-cell={key} className={`num${mine}`}>-</td>;
      if (row.fmt === 'status') {
        return (
          <td key={key} data-cell={key} className={`mid${mine}${k.status === 'Not Recovered' ? ' bad' : ''}`}>
            {k.status}
            {e.reason_note && <span className="sub">{e.reason_note}</span>}
          </td>
        );
      }
      return <td key={key} data-cell={key} className={`num${mine}`}>{fmtAuto(row, k[row.key])}</td>;
    }
    const stored = e[row.key];
    if (!canEdit(s.code)) {
      if (row.key === 'revenue' && stored == null && e.revenue_note) return <td key={key} data-cell={key} className={`txt note${mine}`}>{e.revenue_note}</td>;
      const numeric = row.kind === 'num' || (row.numeric && looksNumeric(stored));
      return (
        <td key={key} data-cell={key} className={`${numeric ? 'num' : 'txt'}${mine}`} title={month.locked ? 'This month is locked' : `Only ${s.person || s.code} fills in this column`}>
          {fmtStored(row, stored)}
        </td>
      );
    }
    return (
      <td key={key} data-cell={key} className={mine.trim()}>
        <InputCell row={row} site={s.code} stored={stored} onSave={(value, problem) => save(s.code, row.key, value, problem)} />
      </td>
    );
  };

  return (
    <div className="page ot">
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1.3 · OT Recovery, Claim &amp; Demurrage</p>
          <h1>Monthly report</h1>
        </div>
      </div>

      <div className="ot-toolbar">
        <select aria-label="Month" value={month.period} onChange={(e) => navigate(`/report/${e.target.value}`)}>
          {years.map((y) => (
            <optgroup key={y} label={y}>
              {months
                .filter((m) => m.period.startsWith(y))
                .map((m) => (
                  <option key={m.period} value={m.period}>
                    {m.label}
                    {m.locked ? '' : '  · open'}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <span className={`ot-state ${month.locked ? 'locked' : ''}`}>{month.locked ? 'Locked' : 'Open'}</span>
        <span className={`ot-live ${live ? '' : 'off'}`} title={live ? 'The report refreshes by itself every 15 seconds.' : 'Cannot reach the portal. Your last change may not be saved.'}>
          <i /> {live ? 'Live' : 'Offline'}
        </span>
        <div className="ot-actions">
          <button className="btn ghost" onClick={copyForEmail}>
            Copy for email
          </button>
          <button className="btn ghost" onClick={download}>
            Download Excel
          </button>
          {isAdmin && (
            <button className="btn primary" onClick={toggleLock}>
              {month.locked ? `Unlock ${month.label}` : `Lock ${month.label}`}
            </button>
          )}
        </div>
      </div>

      <div className={`note`} style={{ margin: 0 }}>
        {notice}
      </div>

      <section key={animKey} className="ot-sheet enter" aria-label="Report">
        <p className="ot-letter">Dear All,</p>
        <p className="ot-letter">{OTR.introText(month)}</p>
        <h2 className="ot-title">OT Recovery, Claim &amp; Demurrage Report</h2>
        <div className="table-wrap">
          <table ref={tableRef} className="ot-table enter">
            <thead>
              <tr className="people">
                <th className="lbl" />
                {month.sites.map((s) => (
                  <th key={s.code}>
                    {s.person}
                    {isMine(s.code) && <span className="you">YOU</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {OTR.SECTIONS.map((section, si) => (
                <Fragment key={si}>
                  {si > 0 && (
                    <tr className="gap" style={{ '--i': rowIndex++ }}>
                      <td colSpan={month.sites.length + 1} />
                    </tr>
                  )}
                  <tr className="band" style={{ '--i': rowIndex++ }}>
                    <th className="lbl">{section.title || OTR.reportDateLabel(month.reportDate)}</th>
                    {month.sites.map((s) => (
                      <th key={s.code} className={isMine(s.code) ? 'mine' : undefined}>
                        {s.code}
                      </th>
                    ))}
                  </tr>
                  {section.rows.map((row, ri) =>
                    row.spacer ? (
                      <tr key={`sp${ri}`} className="spacer" style={{ '--i': rowIndex++ }}>
                        <th className="lbl" />
                        {month.sites.map((s) => (
                          <td key={s.code} className={isMine(s.code) ? 'mine' : undefined} />
                        ))}
                      </tr>
                    ) : (
                      <tr key={row.key} className={row.kind === 'auto' ? 'auto' : 'input'} style={{ '--i': rowIndex++ }}>
                        <th className="lbl" scope="row">
                          {row.label}
                        </th>
                        {month.sites.map((s) => cell(row, s))}
                      </tr>
                    )
                  )}
                </Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="lbl" />
                {month.sites.map((s) => {
                  const e = month.entries[s.code];
                  return <td key={s.code}>{e?.updatedAt ? `Saved by ${e.updatedByName || 'someone'}, ${dateTime(e.updatedAt)}` : ''}</td>;
                })}
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="ot-legend">
          <span className="ot-sw" /> Filled in by each site &nbsp; <span className="ot-sw grey" /> Calculated automatically
        </p>
      </section>

      {toast && (
        <div className={`ot-toast ${toast.err ? 'err' : ''}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}

/** The report as an HTML email body (inline styles, for Outlook). */
function emailHtml(m, calcs) {
  const td = 'border:1px solid #808080;padding:2px 6px;font:11pt Calibri,Arial,sans-serif;';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  let h = `<p style="font:11pt Calibri,Arial,sans-serif">Dear All,</p><p style="font:11pt Calibri,Arial,sans-serif">${esc(OTR.introText(m))}</p>`;
  h += '<p style="font:bold 11pt Calibri,Arial,sans-serif;margin:12px 0 4px">OT Recovery, Claim &amp; Demurrage Report</p><table style="border-collapse:collapse">';
  h += `<tr><td></td>${m.sites.map((s) => `<td style="font:11pt Calibri,Arial,sans-serif;padding:2px 6px">${esc(s.person)}</td>`).join('')}</tr>`;
  OTR.SECTIONS.forEach((section, si) => {
    if (si > 0) h += `<tr><td colspan="${m.sites.length + 1}" style="height:14px"></td></tr>`;
    const band = `${td}background:#FFC000;font-weight:bold;text-align:center;`;
    h += `<tr><td style="${band}">${esc(section.title || OTR.reportDateLabel(m.reportDate))}</td>${m.sites.map((s) => `<td style="${band}min-width:110px">${esc(s.code)}</td>`).join('')}</tr>`;
    for (const row of section.rows) {
      if (row.spacer) {
        h += `<tr><td style="${td}">&nbsp;</td>${m.sites.map(() => `<td style="${td}"></td>`).join('')}</tr>`;
        continue;
      }
      const bg = row.kind === 'auto' ? 'background:#D9D9D9;' : '';
      const cells = m.sites
        .map((s) => {
          const e = m.entries[s.code] || {};
          const k = calcs[s.code];
          let v;
          let align = 'right';
          if (row.kind === 'auto') {
            v = row.key === 'breakdown_total' && k.breakdown_total == null ? '' : fmtAuto(row, k[row.key]);
            if (row.fmt === 'status') align = 'center';
          } else if (row.key === 'revenue' && e.revenue == null && e.revenue_note) {
            v = e.revenue_note;
            align = 'left';
          } else {
            v = fmtStored(row, e[row.key]);
            if (row.kind !== 'num' && !(row.numeric && looksNumeric(e[row.key]))) align = 'left';
          }
          return `<td style="${td}${bg}text-align:${align}">${esc(v)}</td>`;
        })
        .join('');
      h += `<tr><td style="${td}${bg}white-space:nowrap">${esc(row.label)}</td>${cells}</tr>`;
    }
  });
  return `${h}</table>`;
}
