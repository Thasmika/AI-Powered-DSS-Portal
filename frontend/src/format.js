const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export const cbm = (v) => (v == null || Number.isNaN(v) ? '–' : nf2.format(v));
export const int = (v) => (v == null || Number.isNaN(v) ? '–' : nf0.format(v));
export const lkr = (v) => (v == null || Number.isNaN(v) ? '–' : nf2.format(v));
export const pct = (v, d = 1) => (v == null || Number.isNaN(v) ? '–' : `${(v * 100).toFixed(d)}%`);
export const pct0 = (v) => (v == null || Number.isNaN(v) ? '–' : `${Math.round(v * 100)}%`);

export const longDate = (iso) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
export const shortDate = (iso) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' }) : '';
export const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Utilization level → colour class (used for chips and bars). */
export const level = (u) => (u == null ? '' : u >= 0.95 ? 'crit' : u >= 0.8 ? 'warn' : 'ok');
