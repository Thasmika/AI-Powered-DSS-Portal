/**
 * Turns the figures read from the Summary sheet into the Result Report:
 * utilization %, actual sellable space, opportunity cost and the Sellable Space Index
 * for every site, using the capacities / margins / rates in settings.
 *
 * Formulas (they reproduce the figures in the existing Result Report.xlsx):
 *   Utilization %     = Occupied / Capacity, at most 100%
 *   Actual Sellable   = max(0, Capacity x (1 - margin) - Occupied)
 *                       margin = demand fluctuation + Honeycomb rate (Capacity x rate is kept out of sellable space)
 *   Revenue (day)     = Actual Sellable x revenuePerCbmMonth / daysPerMonth
 *   Net Profit (day)  = Actual Sellable x profitPerCbmMonth  / daysPerMonth
 *   Sellable Index    = sum(Actual Sellable) / sum(Capacity x (1 - margin))  over the index sites
 * Sri Lanka "Occupied" is the volume with the minimum billable commitment applied.
 */

const sum = (rows, f) => rows.reduce((t, r) => t + (Number(r[f]) || 0), 0);

function siteRow(cfg, input, settings, { withMoney }) {
  const capacity = Number(cfg.capacity) || 0;
  const margin = Number(cfg.margin) || 0;
  const actual = input?.actual ?? 0;
  const commit = input?.commit ?? actual;
  const sellableCapacity = capacity * (1 - margin);
  const sellable = Math.max(0, sellableCapacity - commit);
  const row = {
    key: cfg.key,
    name: cfg.name,
    chartName: cfg.chartName || cfg.name,
    capacity,
    margin,
    actual,
    commit,
    // Capped at 100% as in the DC Utilization Report (=IF(occupied/capacity>1,1,...)); over-capacity is reported as a warning.
    utilization: capacity ? Math.min(1, commit / capacity) : null,
    actualUtilization: capacity ? actual / capacity : null,
    sellable,
    sellableCapacity,
    inTotal: !!cfg.inTotal,
    inIndex: cfg.inIndex !== false,
  };
  if (withMoney) {
    const days = Number(settings.daysPerMonth) || 30.5;
    const rev = Number(cfg.revenuePerCbmMonth) || 0;
    const pro = Number(cfg.profitPerCbmMonth) || 0;
    row.hasMoney = rev > 0 || pro > 0;
    row.revenue = row.hasMoney ? (sellable * rev) / days : null;
    row.profit = row.hasMoney ? (sellable * pro) / days : null;
  }
  const basis = cfg.trendBasis === 'actual' ? row.actualUtilization : row.utilization;
  row.trendValue = basis;
  return row;
}

const indexOf = (rows) => {
  const idx = rows.filter((r) => r.inIndex && r.capacity > 0);
  const cap = sum(idx, 'sellableCapacity');
  return cap ? sum(idx, 'sellable') / cap : null;
};

function overseasGroup(list, inputs, settings) {
  const rows = list.filter((c) => Number(c.capacity) > 0).map((c) => siteRow({ ...c, inIndex: true }, inputs[c.key], settings, { withMoney: false }));
  return { rows, index: indexOf(rows) };
}

function buildReport(inputs, settings) {
  const sl = settings.srilanka.map((c) => siteRow(c, inputs[c.key], settings, { withMoney: true }));
  const totalRows = sl.filter((r) => r.inTotal);
  const total = {
    capacity: sum(totalRows, 'capacity'),
    commit: sum(totalRows, 'commit'),
    actual: sum(totalRows, 'actual'),
    sellable: sum(totalRows, 'sellable'),
    revenue: sum(totalRows, 'revenue'),
    profit: sum(totalRows, 'profit'),
  };
  total.utilization = total.capacity ? total.commit / total.capacity : null;

  const malaysia = overseasGroup(settings.malaysia, inputs, settings);
  const indonesia = overseasGroup(settings.indonesia, inputs, settings);
  const india = overseasGroup(settings.india, inputs, settings);

  const warnings = [];
  const all = [...sl, ...malaysia.rows, ...indonesia.rows, ...india.rows];
  for (const r of all) {
    if (r.capacity && r.actual > r.capacity) {
      warnings.push(`${r.name}: occupied ${r.actual.toFixed(2)} CBM is more than its capacity of ${r.capacity} CBM (${(r.actualUtilization * 100).toFixed(1)}%).`);
    } else if (r.capacity && r.commit > r.capacity) {
      warnings.push(`${r.name}: occupied with minimum commitments ${r.commit.toFixed(2)} CBM is more than its capacity of ${r.capacity} CBM, so utilization shows 100%.`);
    }
  }

  const trendPoints = {};
  for (const r of all) if (r.trendValue != null) trendPoints[r.key] = r.trendValue;

  return {
    srilanka: { rows: sl, total, index: indexOf(sl), note: settings.cssOpenCapacity },
    malaysia,
    indonesia,
    india,
    minCommitments: settings.minCommitments,
    trendPoints,
    warnings,
  };
}

module.exports = { buildReport };
