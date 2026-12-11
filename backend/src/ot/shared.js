// Module 1.3 OT Recovery (server side). Same logic as frontend/src/ot/shared.js (keep the two in step):
// the report's rows, the auto-calculations, and month helpers.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OTR = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BREAKDOWN = ['staff_ot', 'css_ot', 'electricity', 'meal', 'transport', 'security'];
  const FIELDS_NUM = ['revenue', 'demurrage', 'demurrage_rec', ...BREAKDOWN];
  const FIELDS_TXT = ['claim_client', 'claim_cost', 'claim_reason', 'claim_capa'];

  // kind: 'auto' = grey, calculated, nobody types; 'num' / 'text' / 'long' = white input cells.
  const SECTIONS = [
    {
      title: null, // first section's header is the report date
      rows: [
        { key: 'total', label: 'Total OT cost (LKR)', kind: 'auto', fmt: 'num' },
        { key: 'revenue', label: 'Total Client Approved Revenue for OT (LKR)', kind: 'num' },
        { key: 'recovery', label: 'OT Recovery %', kind: 'auto', fmt: 'pct' },
        { key: 'status', label: 'Reason for OT non-recovery', kind: 'auto', fmt: 'status' },
        { spacer: true },
        { key: 'claim_client', label: 'Client Claims - Client Name', kind: 'text' },
        { key: 'claim_cost', label: 'Total Client Claim Cost (LKR)', kind: 'text', numeric: true },
        { key: 'claim_reason', label: 'Reason for Client Claim', kind: 'long' },
        { key: 'claim_capa', label: 'CAPA taken for Client Claims', kind: 'long' },
        { spacer: true },
        { key: 'demurrage', label: 'Total Demurrage Cost (LKR)', kind: 'num' },
        { key: 'demurrage_rec', label: 'Total Demurrage Cost Recoverable (LKR)', kind: 'num' },
        { key: 'demurrage_pct', label: 'Demurrage Cost Recovery %', kind: 'auto', fmt: 'pctdash' },
      ],
    },
    {
      title: 'OT Cost Breakdown',
      rows: [
        { key: 'staff_ot', label: 'Staff & Manpower OT', kind: 'num' },
        { key: 'css_ot', label: 'CSS OT Cost - Staff & Manpower', kind: 'num' },
        { key: 'electricity', label: 'Electricity Cost', kind: 'num' },
        { key: 'meal', label: 'Meal Cost', kind: 'num' },
        { key: 'transport', label: 'Transport Cost', kind: 'num' },
        { key: 'security', label: 'Security Cost', kind: 'num' },
        { key: 'breakdown_total', label: 'Total OT cost (LKR)', kind: 'auto', fmt: 'num' },
        { key: 'deviation', label: 'Deviation (LKR)', kind: 'auto', fmt: 'numdash' },
      ],
    },
  ];

  // The same formulas the Excel sheet uses.
  function calc(e) {
    e = e || {};
    const hasBreakdown = BREAKDOWN.some(f => e[f] != null);
    const breakdownTotal = BREAKDOWN.reduce((s, f) => s + (Number(e[f]) || 0), 0);
    const total = e.reported_total != null ? Number(e.reported_total) : breakdownTotal;
    const revenue = e.revenue != null ? Number(e.revenue) : null;
    const recovery = total ? (revenue || 0) / total : 0;
    const dem = Number(e.demurrage) || 0;
    const demRec = Number(e.demurrage_rec) || 0;
    return {
      total,
      recovery,
      status: recovery >= 1 ? 'Recovered' : 'Not Recovered',
      demurrage_pct: dem ? demRec / dem : 0,
      breakdown_total: hasBreakdown || e.reported_total == null ? breakdownTotal : null,
      deviation: hasBreakdown ? Math.round((breakdownTotal - total) * 100) / 100 : 0,
    };
  }

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const SHORT = MONTHS.map(m => m.slice(0, 3));
  function monthLabel(period) {
    const [y, m] = period.split('-').map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  }
  function nextPeriod(period) {
    const [y, m] = period.split('-').map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  }
  function monthEnd(period) {
    const [y, m] = period.split('-').map(Number);
    const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${period}-${String(d).padStart(2, '0')}`;
  }
  function reportDateLabel(iso) { // 2026-10-31 -> 31-Oct-26
    const [y, m, d] = iso.split('-');
    return `${d}-${SHORT[Number(m) - 1]}-${y.slice(2)}`;
  }
  function introText(month) {
    const sites = month.sites.filter(s => !s.service).length;
    const services = month.sites.filter(s => s.service).map(s => s.code);
    const extra = services.length ? ` & ${services.join(' & ')}` : '';
    return `Please find below the OT recovery, claim, and demurrage cost details of ${monthLabel(month.period)} for all ${sites} site${sites === 1 ? '' : 's'}${extra}.`;
  }

  return { BREAKDOWN, FIELDS_NUM, FIELDS_TXT, SECTIONS, calc, monthLabel, nextPeriod, monthEnd, reportDateLabel, introText };
});
