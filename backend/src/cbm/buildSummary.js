/**
 * Module 1.1 - Step 3 "Analyse": builds the daily Summary from the 9 CBM reports and the
 * Minimum Billable Commitment list. Same layout and logic as the hand-made Summary sheet
 * (and its "Data Base" workbook):
 *
 *  Site rows (NUGE, KFC, LPPL, EGF):
 *    Actual CBM = total CBM of the site's report
 *    Occupied with Min bill Commit = sum over clients of max(client total CBM, client minimum)
 *      client minimum = Below 25 + Ambient + 2-8 minimums. A client with a minimum but no stock today
 *      still counts its minimum. If the result is below Actual CBM, Actual CBM is used.
 *  KFC   : the excluded clients (EDOTCO / ESLP) are taken out of both figures, and the figure used for
 *          utilization is capped at the KFC capacity (the real figure is kept as `uncapped`).
 *  LPPL  : the Cold Room (2-8) is taken out of both figures and HOLD CBM is added.
 *  EGF   : the EGF_CW clients and the other excluded clients (REIMA OY) are taken out of both figures.
 *  LPSP  : Occupied with Min bill Commit = max(Actual CBM, the site's minimum in the commitment list).
 *  Cold Room table : LPPL clients' 2-8 CBM, each max(CBM, 2-8 minimum).
 *  Below 25 table  : LPPL clients' Below 25 CBM, each max(CBM, Below 25 minimum); the line under the
 *                    total leaves out SUNSMD and DRDNS and is what the report uses.
 *  EGF_CW          : CBM of the EGF_CW clients at EGDC.
 *  Overseas        : total CBM of each overseas report (no minimums).
 *
 * `inputs` has the same shape parseSummary() returns, so buildReport() works unchanged.
 */
const { SITES } = require('./readFiles');

const DEFAULT_RULES = {
  kfcExclude: ['ESLP'],
  egfCwClients: ['ACIS', 'DYSPL', 'STHLD', 'ESC', 'ASONS', 'ATGC'],
  egfExclude: ['REIFG'],
  below25Exclude: ['SUNSMD', 'DRDNS'],
  infoClients: [
    { label: 'Mercury plant', site: 'EGDC', code: 'HIMER' },
    { label: 'Woven', site: 'EGDC', code: 'HGKPL' },
  ],
};

const OVERSEAS = [
  { key: 'INDIA', label: 'India Bhiwandi Warehouse', site: 'INMM01', table: 'Client Code (India-WH)' },
  { key: 'ID_MARUNDA', label: 'Indonesia Marunda Warehouse', site: null, table: 'Client Code (Indonesia -Marunda-WH)' },
  { key: 'ID_BATAM', label: 'Indonesia Batam Warehouse', site: 'IDBTH', table: 'Client Code (Indonesia - Batam WH)' },
  { key: 'ID_TOPJAYA', label: 'Indonesia Top Jaya Warehouse', site: null, table: 'Client Code (Indonesia-Topjaya WH)' },
  { key: 'MY_BR', label: 'Malaysia Bukit Raja Warehouse', site: 'MYBR', table: 'Client Code (Malaysia Bukit Raja WH)' },
  { key: 'MY_JB', label: 'Malaysia Johor Bahru Warehouse', site: 'MYJB', table: 'Client Code (Malaysia Johor bahru WH)' },
];

const list = (v, fallback) => {
  const a = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : fallback;
  return a.map((s) => String(s).trim().toUpperCase()).filter(Boolean);
};
const rulesFrom = (settings) => {
  const r = settings?.summaryRules || {};
  return {
    kfcExclude: list(r.kfcExclude, DEFAULT_RULES.kfcExclude),
    egfCwClients: list(r.egfCwClients, DEFAULT_RULES.egfCwClients),
    egfExclude: list(r.egfExclude, DEFAULT_RULES.egfExclude),
    below25Exclude: list(r.below25Exclude, DEFAULT_RULES.below25Exclude),
    infoClients: DEFAULT_RULES.infoClients,
  };
};

const sumOf = (rows, f) => rows.reduce((t, r) => t + (Number(r[f]) || 0), 0);
const z = (v) => Number(v) || 0;

/**
 * @param reports      readCbmReport() results, one per site (all 9 required)
 * @param commitments  { fileName, uploadedAt, rows: [{ site, code, client, below25, ambient, cold }] }
 * @param settings     report settings (KFC capacity, summaryRules)
 * @param holdCbm      HOLD CBM added to LPPL
 */
function buildSummary(reports, commitments, settings, holdCbm = 0) {
  const rules = rulesFrom(settings);
  const hold = Number(holdCbm) || 0;
  const warnings = [];

  const bySite = {};
  for (const rep of reports) bySite[rep.site] = rep;
  const missing = SITES.filter((s) => !bySite[s.code]).map((s) => s.code);
  if (missing.length) throw new Error(`Upload the CBM report for: ${missing.join(', ')}.`);

  const dates = [...new Set(reports.map((r) => r.date).filter(Boolean))].sort();
  if (dates.length > 1) warnings.push(`The CBM reports have different snapshot dates (${dates.join(', ')}). The latest one is used as the report date.`);

  /* ---- minimums ---- */
  const minRows = commitments?.rows || [];
  const mins = new Map(minRows.map((m) => [`${m.site}|${m.code}`, m]));
  const nameOf = new Map(minRows.map((m) => [m.code, m.client]));
  const minOf = (site, code) => mins.get(`${site}|${code}`) || null;
  const totalMin = (m) => (m ? z(m.below25) + z(m.ambient) + z(m.cold) : 0);
  const clientMap = (site) => new Map(bySite[site].clients.map((c) => [c.code, c]));
  const cbmOf = (site, code) => clientMap(site).get(code) || { code, c28: 0, b25: 0, tnc: 0, total: 0 };

  /** Every client of a site (from the report, plus clients with a minimum but no stock today). */
  function clientDetail(site) {
    const codes = new Set(bySite[site].clients.map((c) => c.code));
    for (const m of minRows) if (m.site === site && totalMin(m) > 0) codes.add(m.code);
    return [...codes]
      .map((code) => {
        const c = cbmOf(site, code);
        const min = totalMin(minOf(site, code));
        return { code, name: nameOf.get(code) || '', total: c.total, min, utilized: Math.max(c.total, min) };
      })
      .sort((a, b) => a.code.localeCompare(b.code));
  }
  const pick = (site, codes) => codes.map((code) => ({ code, name: nameOf.get(code) || '', cbm: cbmOf(site, code).total }));

  /* ---- Cold Room (LPPL 2-8) ---- */
  const coldRows = [];
  {
    const codes = new Set(bySite.LPPL.clients.filter((c) => c.c28 > 0).map((c) => c.code));
    for (const m of minRows) if (m.site === 'LPPL' && z(m.cold) > 0) codes.add(m.code);
    for (const code of [...codes].sort()) {
      const actual = cbmOf('LPPL', code).c28;
      const min = z(minOf('LPPL', code)?.cold);
      coldRows.push({ code, name: nameOf.get(code) || '', actual, min, cbm: Math.max(actual, min) });
    }
  }
  const cold = { rows: coldRows, actual: sumOf(coldRows, 'actual'), commit: sumOf(coldRows, 'cbm') };

  /* ---- Below 25 (LPPL) ---- */
  const b25Rows = [];
  {
    const codes = new Set(bySite.LPPL.clients.filter((c) => c.b25 > 0).map((c) => c.code));
    for (const m of minRows) if (m.site === 'LPPL' && z(m.below25) > 0) codes.add(m.code);
    for (const code of [...codes].sort()) {
      const inventory = cbmOf('LPPL', code).b25;
      const min = z(minOf('LPPL', code)?.below25);
      b25Rows.push({ code, name: nameOf.get(code) || '', inventory, min, cbm: Math.max(inventory, min) });
    }
  }
  const b25Total = { inventory: sumOf(b25Rows, 'inventory'), min: sumOf(b25Rows, 'min'), cbm: sumOf(b25Rows, 'cbm') };
  const b25Out = b25Rows.filter((r) => rules.below25Exclude.includes(r.code));
  const below25 = {
    rows: b25Rows,
    total: b25Total,
    excluded: rules.below25Exclude,
    excl: { inventory: b25Total.inventory - sumOf(b25Out, 'inventory'), cbm: b25Total.cbm - sumOf(b25Out, 'cbm') },
  };

  /* ---- site rows ---- */
  const detail = { NUGE: clientDetail('NUGE'), ESKD: clientDetail('ESKD'), LPPL: clientDetail('LPPL'), EGDC: clientDetail('EGDC') };
  const sys = (site) => bySite[site].total;
  const withMin = (site) => sumOf(detail[site], 'utilized');
  const siteRows = [];
  const row = (key, label, system, actual, commit, extra = {}) => {
    const used = Math.max(commit, actual); // rule: if actual is higher than the commitment figure, use actual
    siteRows.push({ key, label, system, actual, commit: used, ...extra });
  };

  row('PFC', 'NUGE', sys('NUGE'), sys('NUGE'), withMin('NUGE'));

  const kfcOut = pick('ESKD', rules.kfcExclude);
  const kfcOutCbm = sumOf(kfcOut, 'cbm');
  const kfcOutUtil = rules.kfcExclude.reduce((t, c) => t + (detail.ESKD.find((d) => d.code === c)?.utilized || 0), 0);
  {
    const actual = sys('ESKD') - kfcOutCbm;
    const uncapped = Math.max(withMin('ESKD') - kfcOutUtil, actual);
    const cap = Number(settings?.srilanka?.find((s) => s.key === 'KFC')?.capacity) || 0;
    const capped = cap > 0 ? Math.min(uncapped, cap) : uncapped;
    siteRows.push({ key: 'KFC', label: 'KFC', system: sys('ESKD'), actual, commit: capped, uncapped, cap });
    if (cap > 0 && uncapped > cap) warnings.push(`KFC: occupied with minimum commitments is ${uncapped.toFixed(2)} CBM, more than its ${cap} CBM capacity, so ${cap} CBM is used for utilization.`);
  }

  {
    const actual = sys('LPPL') - cold.actual + hold;
    const commit = withMin('LPPL') - cold.commit + hold;
    row('OFC', 'LPPL', sys('LPPL'), actual, commit);
  }

  const egfCw = { clients: pick('EGDC', rules.egfCwClients) };
  egfCw.total = sumOf(egfCw.clients, 'cbm');
  const egfOut = pick('EGDC', rules.egfExclude);
  {
    const out = egfCw.total + sumOf(egfOut, 'cbm');
    row('EGF', 'EGF', sys('EGDC'), sys('EGDC') - out, withMin('EGDC') - out);
  }

  {
    const actual = sys('LPSP');
    const siteMin = minRows.filter((m) => m.site === 'LPSP').reduce((t, m) => t + totalMin(m), 0);
    row('LPSP', 'LPSP', actual, actual, Math.max(actual, siteMin));
  }

  const info = rules.infoClients.map((c) => ({ ...c, cbm: bySite[c.site] ? cbmOf(c.site, c.code).total : 0 }));

  /* ---- overseas ---- */
  const overseas = OVERSEAS.map((o) => {
    const rep = o.site ? bySite[o.site] : null;
    const clients = rep ? rep.clients.map((c) => ({ code: c.code, cbm: c.total })) : [];
    return { key: o.key, label: o.label, table: o.table, site: o.site, clients, cbm: rep ? rep.total : 0 };
  });

  /* ---- inputs for buildReport() + the audit list ---- */
  const siteBy = Object.fromEntries(siteRows.map((r) => [r.key, r]));
  const inputs = {
    PFC: { actual: siteBy.PFC.actual, commit: siteBy.PFC.commit },
    KFC: { actual: siteBy.KFC.actual, commit: siteBy.KFC.commit },
    OFC: { actual: siteBy.OFC.actual, commit: siteBy.OFC.commit },
    EGF: { actual: siteBy.EGF.actual, commit: siteBy.EGF.commit },
    LPSP: { actual: siteBy.LPSP.actual, commit: siteBy.LPSP.commit },
    COLD: { actual: cold.actual, commit: cold.commit },
    EGF_CW: { actual: egfCw.total, commit: egfCw.total },
    BELOW25: { actual: below25.excl.inventory, commit: below25.excl.cbm },
  };
  for (const o of overseas) inputs[o.key] = { actual: o.cbm, commit: o.cbm };

  const LABEL = { PFC: 'NUGE', KFC: 'KFC', OFC: 'LPPL', EGF: 'EGF', LPSP: 'LPSP', COLD: 'Cold Room', EGF_CW: 'EGF_CW', BELOW25: 'Below 25 (excl. ' + rules.below25Exclude.join(' & ') + ')' };
  const sources = [];
  for (const [key, v] of Object.entries(inputs)) {
    const label = LABEL[key] || overseas.find((o) => o.key === key)?.label || key;
    sources.push({ key, label, field: 'Actual CBM', cell: 'generated', value: v.actual });
    if (v.commit !== v.actual || ['PFC', 'KFC', 'OFC', 'EGF', 'LPSP', 'COLD', 'BELOW25'].includes(key)) {
      sources.push({ key, label, field: 'Occupied CBM with Min bill Commit', cell: 'generated', value: v.commit });
    }
  }

  return {
    date: dates[dates.length - 1] || null,
    files: SITES.map((s) => ({ site: s.code, siteName: s.name, fileName: bySite[s.code].fileName, clients: bySite[s.code].clients.length, total: bySite[s.code].total, date: bySite[s.code].date })),
    commitments: commitments ? { fileName: commitments.fileName, uploadedAt: commitments.uploadedAt, uploadedBy: commitments.uploadedBy, count: minRows.length } : null,
    minRows,
    holdCbm: hold,
    rules: { kfcExclude: rules.kfcExclude, egfCwClients: rules.egfCwClients, egfExclude: rules.egfExclude, below25Exclude: rules.below25Exclude },
    kfcExcluded: kfcOut,
    egfExcluded: egfOut,
    sites: siteRows,
    info,
    cold,
    below25,
    egfCw,
    overseas,
    detail,
    inputs,
    sources,
    warnings,
  };
}

module.exports = { buildSummary, DEFAULT_RULES, OVERSEAS };
