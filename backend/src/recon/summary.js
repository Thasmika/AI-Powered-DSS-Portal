/** Module 1.4 - summary rows (main table + Intimo), week labels, and rebuilding a saved week for the screen. */
const { variance, varianceLines } = require('./engine');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function remarkFor(r) {
  return { client_missing: 'Client System Issue', korber_missing: 'Korber Report Not Received', both_missing: 'Reports Not Received' }[r.status] || '';
}

function mainRows(results, prev) {
  return results.map((r) => {
    const p = prev?.rows?.[r.rid];
    const ok = r.status === 'ok';
    return {
      rid: r.rid, site: r.site, customer: r.customer, status: r.status, client_label: r.client_label,
      client_qty: ok ? r.client_qty : null, client_lines: ok ? r.client_lines : null,
      hj_qty: ok ? r.hj_qty : null, hj_lines: ok ? r.hj_lines : null,
      client_plus: ok ? r.client_plus : null, client_plus_lines: ok ? r.client_plus_lines : null,
      hj_plus: ok ? r.hj_plus : null, hj_plus_lines: ok ? r.hj_plus_lines : null,
      prev_qty: p && p.status === 'ok' ? p.qty : p ? 'Report Not Received' : null,
      prev_lines: p && p.status === 'ok' ? p.lines : null,
      cur_qty: ok ? variance(r) : 'Report Not Received', cur_lines: ok ? varianceLines(r) : null,
      remark: remarkFor(r), notes: r.notes,
      check_ok: ok ? Math.abs(r.hj_qty - r.client_qty - (r.hj_plus - r.client_plus)) < 0.01 : null,
    };
  });
}

function intimoRows(intimo, prev) {
  const pv = prev?.intimo || {};
  if (intimo.status !== 'ok')
    return [{ category: 'Without SO-LINE mapping', site: intimo.site, customer: intimo.customer, status: intimo.status, cur_qty: 'Report Not Received', remark: remarkFor(intimo) }];
  return intimo.extra_rows.map(([name, cp, cpl, hp, hpl]) => {
    const p = pv[name];
    return {
      category: name, site: intimo.site, customer: intimo.customer, status: 'ok',
      client_qty: intimo.client_qty, client_lines: intimo.client_lines, hj_qty: intimo.hj_qty, hj_lines: intimo.hj_lines,
      client_plus: cp, client_plus_lines: cpl, hj_plus: hp, hj_plus_lines: hpl,
      prev_qty: p ? p.qty : null, prev_lines: p ? p.lines : null,
      cur_qty: cp + hp, cur_lines: cpl + hpl, remark: '', notes: intimo.notes,
    };
  });
}

function weekMeta(year, week, reportDate, prev, warnings) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(reportDate || '');
  const label = m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : reportDate || '';
  const [pw, py] = prev ? [prev.week, prev.year] : week > 1 ? [week - 1, year] : [52, year - 1];
  return { year, week, report_date: reportDate, report_date_label: label, prev_week: pw, year_prev: py, prev_found: !!prev, warnings };
}

/** A saved week in the same shape as a live run (rows / intimo for the screen). */
function savedRows(run, prev) {
  const pv = prev?.rows || {};
  const pi = prev?.intimo || {};
  const rows = [];
  const irows = [];
  for (const s of run.summary) {
    const ok = s.status === 'ok';
    const base = {
      site: s.site, customer: s.customer, status: s.status, client_label: s.client_label,
      client_qty: s.client_qty, client_lines: s.client_lines, hj_qty: s.korber_qty, hj_lines: s.korber_lines,
      client_plus: s.client_plus, client_plus_lines: s.client_plus_lines, hj_plus: s.korber_plus, hj_plus_lines: s.korber_plus_lines,
      cur_qty: ok ? s.variance_qty : 'Report Not Received', cur_lines: ok ? s.variance_lines : null, remark: s.remark || '', notes: s.notes,
    };
    if (s.section === 'main') {
      const p = pv[s.rid];
      rows.push({
        ...base, rid: s.rid,
        prev_qty: p && p.status === 'ok' ? p.qty : p ? 'Report Not Received' : null,
        prev_lines: p && p.status === 'ok' ? p.lines : null,
        check_ok: ok ? Math.abs(s.korber_qty - s.client_qty - (s.korber_plus - s.client_plus)) < 0.01 : null,
      });
    } else {
      const p = pi[s.category];
      irows.push({ ...base, category: s.category, prev_qty: p ? p.qty : null, prev_lines: p ? p.lines : null });
    }
  }
  return { rows, irows };
}

module.exports = { mainRows, intimoRows, weekMeta, savedRows };
