/**
 * DSS AI Assistant: a chatbot available in every module, powered by Claude (official Anthropic SDK).
 *
 * Each module supplies a "context" builder that turns its own data into compact text
 * (current report, history, trends, settings, saved SOPs). The model answers only from that context.
 * Replies are streamed to the browser as Server-Sent Events.
 *
 * backend/.env: ANTHROPIC_API_KEY (required), ANTHROPIC_MODEL (default claude-opus-5-5),
 * ANTHROPIC_CHAT_EFFORT (default low - quick answers).
 */
const Anthropic = require('@anthropic-ai/sdk').default;
const store = require('./store');

const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';

let client = null;
let clientKey = null;
const getClient = () => {
  if (!client || clientKey !== process.env.ANTHROPIC_API_KEY) {
    clientKey = process.env.ANTHROPIC_API_KEY;
    client = new Anthropic({ apiKey: clientKey });
  }
  return client;
};

const r2 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 100) / 100);
const pct = (v) => (v == null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

/* ---------------- Stable instructions (cached prefix) ---------------- */
const BASE_PROMPT = `You are the DSS AI Assistant inside the DSS Portal of 3PL EFL, a third-party logistics (3PL) company.
The DSS (Decision Support System) team analyses logistics data: warehouse space, CBM utilization, sellable capacity, client commitments and trends.

How to answer:
- Answer only from the DATA section below. Never invent figures. If something is not in the data, say so plainly and say which upload or setting would provide it.
- Quote figures with units (CBM, %, LKR) and the report date they come from.
- Be concise and practical. Use short paragraphs, bullet points, and a small markdown table when comparing sites.
- When useful, add a short "Suggestion" with an actionable logistics recommendation (e.g. where free sellable space is, which DC is near or over capacity, where to move overflow stock, which sites have opportunity revenue). Label it as a suggestion, not a fact.
- Utilization of 95% or more is critical, 80-95% is high, under 80% is healthy.

Definitions used by the portal:
- Utilization % = Occupied CBM / DC Capacity. In Sri Lanka, "Occupied" includes the minimum billable commitment (if a client's in-housed CBM is below its commitment, the commitment is counted).
- Actual Sellable = Capacity x (1 - safety margin) - Occupied (never below 0).
- Sellable Space Index = total Actual Sellable / total sellable capacity for the sites in the index.
- Opportunity Cost For the Day = Actual Sellable x rate per CBM per month / days per month (revenue and net profit, LKR).
- Site codes: PFC = Peliyagoda DC (Summary row NUGE), KFC = Kandana DC, OFC = Orugodawatta DC (row LPPL), EGF = Expo Global Freeport, EGF_CW = Expo Global Freeport CW, LPSP = SPAR WH (Batapotha - Ekala), COLD = Cold Room Orugodawatta, BELOW25 = Orugodawatta Below 25, MY_BR = Malaysia Bukit Raja, MY_JB = Malaysia Johor Bahru, ID_BATAM = Indonesia Batam, INDIA = India (VIP) warehouse.`;

/* ---------------- Module context builders ---------------- */

function trendSummary(series, days = 30) {
  const lines = [];
  for (const [key, pts] of Object.entries(series)) {
    if (!pts.length) continue;
    const recent = pts.slice(-days);
    const vals = recent.map(([, v]) => v);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const first = recent[0];
    const last = recent[recent.length - 1];
    lines.push(
      `${key}: last ${recent.length} points ${first[0]} to ${last[0]} | latest ${pct(last[1])} | start ${pct(first[1])} | avg ${pct(avg)} | min ${pct(Math.min(...vals))} | max ${pct(Math.max(...vals))}`
    );
  }
  return lines.join('\n');
}

function reportBlock(rep) {
  const res = rep.result;
  const sl = res.srilanka;
  const slRows = sl.rows.map((r) => ({
    site: r.name,
    key: r.key,
    capacity: r2(r.capacity),
    occupied_with_min_commit: r2(r.commit),
    actual_occupied: r2(r.actual),
    utilization: pct(r.utilization),
    actual_sellable: r2(r.sellable),
    opportunity_revenue_lkr_day: r2(r.revenue),
    opportunity_net_profit_lkr_day: r2(r.profit),
    in_total: r.inTotal,
  }));
  const overseas = (g) =>
    g.rows.map((r) => ({ site: r.name, key: r.key, capacity: r2(r.capacity), occupied: r2(r.commit), utilization: pct(r.utilization), actual_sellable: r2(r.sellable) }));
  return [
    `REPORT DATE: ${rep.reportDate} (file "${rep.fileName}", uploaded by ${rep.uploadedBy})`,
    `Sri Lanka Sellable Space Index: ${pct(sl.index)}`,
    `Sri Lanka total (sites in total): capacity ${r2(sl.total.capacity)} CBM, occupied with min commit ${r2(sl.total.commit)}, actual ${r2(sl.total.actual)}, utilization ${pct(sl.total.utilization)}, sellable ${r2(sl.total.sellable)}, opportunity revenue ${r2(sl.total.revenue)} LKR/day, net profit ${r2(sl.total.profit)} LKR/day`,
    `Sri Lanka sites: ${JSON.stringify(slRows)}`,
    `Malaysia Sellable Space Index: ${pct(res.malaysia.index)}; sites: ${JSON.stringify(overseas(res.malaysia))}`,
    `Indonesia Sellable Space Index: ${pct(res.indonesia.index)}; sites: ${JSON.stringify(overseas(res.indonesia))}`,
    `India Sellable Space Index: ${pct(res.india.index)}; sites: ${JSON.stringify(overseas(res.india))}`,
    `Warnings: ${[...(rep.warnings || []), ...(res.warnings || [])].join(' | ') || 'none'}`,
    `Minimum billable commitments (CBM): ${JSON.stringify(res.minCommitments)}`,
  ].join('\n');
}

function m1Context(reportId) {
  const list = store.listReports();
  const rep = (reportId && store.getReport(reportId)) || (list[0] && store.getReport(list[0].id));
  const settings = store.getSettings();
  const parts = ['MODULE: 1 - CBM Utilization Report (warehouse space utilization for Sri Lanka, India, Malaysia, Indonesia).'];

  if (!rep) {
    parts.push('No report has been uploaded yet. Tell the user to upload the daily Summary Excel sheet on the Upload Summary page.');
  } else {
    parts.push(reportId ? 'The user is viewing this report:' : 'Latest report:');
    parts.push(reportBlock(rep));
    parts.push(`TRENDS (DC utilization %, up to ${rep.reportDate}, last 30 data points per site):\n${trendSummary(store.getTrends(rep.reportDate))}`);
  }
  parts.push(
    `REPORT HISTORY (${list.length} reports, newest first): ` +
      JSON.stringify(
        list.slice(0, 30).map((r) => ({ date: r.reportDate, sl_index: pct(r.slIndex), india_index: pct(r.indiaIndex), malaysia_index: pct(r.malaysiaIndex), indonesia_index: pct(r.indonesiaIndex) }))
      )
  );
  const siteCfg = ['srilanka', 'malaysia', 'indonesia', 'india'].flatMap((g) =>
    settings[g].map((s) => ({ key: s.key, capacity: s.capacity, safety_margin: `${r2(s.margin * 100)}%`, revenue_per_cbm_month: s.revenuePerCbmMonth, profit_per_cbm_month: s.profitPerCbmMonth }))
  );
  parts.push(`SETTINGS: days per month ${settings.daysPerMonth}; sites ${JSON.stringify(siteCfg)}`);
  return parts.join('\n\n');
}

function m2Context(sopId) {
  const sopStore = require('./sop/store');
  const list = sopStore.listSops();
  const parts = [
    'MODULE: 2 - SOP Generator. Users type client details; an AI agent (LangGraph + Claude) builds a client Standard Operating Procedure for 3PL warehousing from the vertical template, then the user edits it and downloads it as a Word (.docx) file.',
    'SOP structure: header grid, Objective, Scope, Definitions, Responsibilities, Version Control, Inbound Procedure, (Inspection), Outbound Procedure, Korber Inventory Management, General VAS Operations, Annexures (Client ERP Management, Volume Matrix, KPIs, Other Supporting Details). Procedure steps are S/N | Activity | Measurement | Responsibility.',
    `SAVED SOPS (${list.length}, newest first): ${JSON.stringify(list.slice(0, 30).map((s) => ({ client: s.client, docId: s.docId, vertical: s.vertical, version: s.version, open_items: s.gaps, updated: s.updatedAt.slice(0, 10) })))}`,
  ];
  const rec = sopId && sopStore.getSop(sopId);
  if (rec) {
    const s = rec.sop;
    const sec = (x) => `${x.title}${x.notRequired ? ' (not required)' : ''}:\n${x.steps.map((st, i) => `${i + 1}. ${st.activity.replace(/\n/g, ' ').slice(0, 300)} | ${st.measurement.replace(/\n/g, ' ')} | ${st.responsibility}`).join('\n')}`;
    parts.push(`THE USER IS VIEWING THIS SOP: ${JSON.stringify(s.meta)}\nObjective: ${s.objective}\nOpen items: ${JSON.stringify((s.gaps || []).map((g) => g.label))}`);
    parts.push(s.sections.map(sec).join('\n\n').slice(0, 14000));
    parts.push(`Annexures: ${JSON.stringify(s.annexures.map((a) => ({ title: a.title, notRequired: !!a.notRequired, table: a.table })))}`.slice(0, 4000));
  }
  return parts.join('\n\n');
}

function forecastBlock(rec) {
  const r = rec.result;
  const months = r.horizon.map((h) => h.label);
  const row = (arr) => months.map((m, i) => `${m} ${r2(arr[i])}`).join(', ');
  const pair = (p, unit) => `Fleece [${row(p.F)}] | Non-fleece [${row(p.NF)}] ${unit}`;
  const c = r.cbm;
  const y = r.yards;
  const a = r.assumptions;
  return [
    `FORECAST AS AT ${r.inventory.date} (months ${months[0]} to ${months[months.length - 1]}; files "${rec.materialName}" and "${rec.momName}"; saved by ${rec.savedBy} on ${rec.savedAt.slice(0, 10)})`,
    `MKRE opening inventory (${r.openingLabel} column): PFC ${r2(r.inventory.pfc)} CBM + KFC ${r2(r.inventory.kfc)} CBM = ${r2(r.inventory.total)} CBM`,
    `Assumptions: ${a.ydsPerRollNonFleece} yds per non-fleece roll, ${a.ydsPerRollFleece} yds per fleece roll, ${a.cbmPerRollNonFleece} CBM per non-fleece roll, ${a.cbmPerRollFleece} CBM per fleece roll, ${a.ydsPerGarment} yds per garment, outbound plants starting "${a.outboundPlantPrefix}", excluded customer groups "${a.outboundExcludeGroups}"`,
    `STORAGE (CBM): total inbound [${row(r.storage.inboundCbm)}]; total outbound [${row(r.storage.outboundCbm)}]; total fabric storage [${row(r.storage.storageCbm)}]`,
    `Total inbound YDS (FS) [${row(r.storage.inboundYdsFS)}]; total outbound YDS [${row(r.storage.outboundYds)}]`,
    `CBM - Inbound MS/DP/LB Full Service: ${pair(c.ms.FS, 'CBM')}`,
    `CBM - Inbound Long Term Full Service: ${pair(c.lt.FS, 'CBM')}; Break Bulk: ${pair(c.lt.BB, 'CBM')}`,
    `CBM - Outbound: ${pair(c.out, 'CBM')}`,
    `YARDS - Inbound MS/DP/LB Full Service: ${pair(y.ms.FS, 'yds')}`,
    `YARDS - Inbound Long Term Full Service: ${pair(y.lt.FS, 'yds')}; Break Bulk: ${pair(y.lt.BB, 'yds')}`,
    `YARDS - Outbound: ${pair(y.out, 'yds')}`,
    `Inbound Short Term Forecast is 0 (neither client file has this data).`,
    `MoM file months: ${(r.sources?.momMonths || []).join(', ')}`,
    `NOTES (warnings and quantities left out): ${JSON.stringify((r.notes || []).map((n) => ({ type: n.type, area: n.source, detail: n.reason, qty: r2(n.qty), unit: n.unit })))}`,
  ].join('\n');
}

function forecastContext(id) {
  const fStore = require('./forecast/store');
  const list = fStore.listForecasts();
  const rec = (id && fStore.getForecast(id)) || (list[0] && fStore.getForecast(list[0].id));
  const parts = [
    'MODULE: 1.2 - KFC Activewear Volume Forecast (Kreeda, MKRE warehouse = PFC + KFC fabric stores). It forecasts fabric inbound, outbound and storage CBM for the next months from two client files: the Consolidated Supplier Material Forecast (long-term inbound by FAB I/H date, plus MS/DP/LB short-term programs) and the MoM Projection (outbound garment pieces for S_ plants, CMP Sales excluded).',
    'Rules: outbound yards = pieces x yards per garment. Non-fleece CBM = yards / yds per roll x CBM per roll (same for fleece with fleece values). Storage CBM(month) = previous storage + total inbound CBM (Full Service only) - total outbound CBM; the opening is the MKRE inventory (PFC + KFC). Months with no MoM data have 0 outbound, so storage there is overstated. In this module, PFC and KFC are the MKRE fabric stock in those warehouses, not DC utilization.',
  ];
  if (!rec) {
    parts.push('No forecast has been saved yet. Tell the user to upload the two client files on the New forecast page, enter the MKRE inventory, click Calculate and then Save.');
  } else {
    parts.push(id ? 'The user is viewing this saved forecast:' : 'Latest saved forecast (the user may also have an unsaved forecast open on the New forecast page; you can only see saved ones):');
    parts.push(forecastBlock(rec));
  }
  parts.push(
    `SAVED FORECASTS (${list.length}, newest inventory date first, CBM): ` +
      JSON.stringify(
        list.slice(0, 20).map((f) => ({ as_at: f.inventoryDate, months: `${f.firstMonth}-${f.lastMonth}`, opening: r2(f.opening), inbound: r2(f.inboundCbm), outbound: r2(f.outboundCbm), peak_storage: r2(f.peakStorage), peak_month: f.peakMonth, closing_storage: r2(f.closingStorage) }))
      )
  );
  return parts.join('\n\n');
}

/* Module 1.3 - OT Recovery, Claim & Demurrage: the month being viewed (reportId = 'YYYY-MM') or the latest one with figures, plus a 12-month trend. */
function otContext(period) {
  const ot = require('./ot/store');
  const { calc } = require('./ot/shared');
  const months = ot.listMonths();
  const hasData = (m) => Object.keys(m.entries).length > 0;
  const chosen = (period && ot.getMonth(period)) || months.map((m) => ot.getMonth(m.period)).find(hasData);
  const monthBlock = (m) =>
    JSON.stringify(
      m.sites.map((s) => {
        const e = m.entries[s.code] || {};
        const k = calc(e);
        return {
          site: s.code, person: s.person || undefined, ot_cost: r2(k.total), approved_revenue: e.revenue ?? e.revenue_note ?? null,
          ot_recovery: e.revenue == null ? null : pct(k.recovery), status: k.status, reason_note: e.reason_note,
          breakdown: { staff_manpower_ot: e.staff_ot, css_ot: e.css_ot, electricity: e.electricity, meal: e.meal, transport: e.transport, security: e.security },
          claim: e.claim_client || e.claim_cost ? { client: e.claim_client, cost: e.claim_cost, reason: e.claim_reason, capa: e.claim_capa } : undefined,
          demurrage: e.demurrage ? { cost: e.demurrage, recoverable: e.demurrage_rec, recovery: pct(k.demurrage_pct) } : undefined,
        };
      })
    );
  const parts = [
    'MODULE: 1.3 - OT Recovery, Claim & Demurrage (monthly). Each site person fills in their own site column; grey rows are calculated. All money in LKR.',
    'Rules: Total OT cost = Staff & Manpower OT + CSS OT + Electricity + Meal + Transport + Security. OT Recovery % = client approved revenue for OT / total OT cost; "Recovered" when 100% or more. Demurrage recovery % = recoverable / demurrage cost. A site with OT cost but no approved revenue yet shows 0% / Not Recovered: say the revenue may not be entered yet. Months share no figures. CSS is a service, not a site.',
  ];
  if (!chosen) parts.push('No month has figures yet.');
  else parts.push(`${period ? 'The user is viewing' : 'Latest month with figures'}: ${chosen.label} (report date ${chosen.reportDate}, ${chosen.locked ? 'locked' : 'open for changes'}). Sites: ${monthBlock(chosen)}`);
  const trend = months.slice(0, 13).reverse().map((m) => {
    const full = ot.getMonth(m.period);
    const row = { month: m.label };
    for (const s of full.sites) {
      const e = full.entries[s.code];
      if (!e) continue;
      const k = calc(e);
      row[s.code] = e.revenue == null ? `cost ${r2(k.total)}` : `${pct(k.recovery)} of ${r2(k.total)}`;
    }
    return row;
  });
  parts.push(`LAST 13 MONTHS (OT recovery % of OT cost per site): ${JSON.stringify(trend)}`);
  return parts.join('\n\n');
}

/* Module 1.4 - Weekly Inventory Reconciliation: the saved week being viewed, or the latest one. */
function reconContext(weekId) {
  const intro =
    "MODULE: 1.4 - Weekly Inventory Reconciliation. Every week the DSS team compares the Korber (HJ) warehouse stock with each client's own system (SAP, IFS, AX). Variance = Korber - Client per unique key (e.g. Plant-StLoc + Material, SO-LI, GTIN, fabric roll number); Korber+ when positive, Client+ (SAP+ / IFS+ / AX+) when negative; variance qty = Client+ + Korber+. 'Report Not Received' means that week's client or Korber report was not uploaded. Intimo has three rows: without SO-line mapping, tallied SO-lines (shipping / production lines that net to zero) and the actual variance with SO-line mapping. The user may also have an unsaved run open; you can only see saved weeks.";
  try {
    const [, year, week] = String(weekId || '').match(/^(\d{4})-(\d{1,2})$/) || [];
    return `${intro}\n\n${require('./recon/routes').contextText(Number(year), Number(week))}`;
  } catch (e) {
    return `${intro}\n\nThe saved weeks could not be read (${e.message}), so no figures are available.`;
  }
}

function homeContext() {
  return [
    'MODULE: Portal home (module selection). Available modules: Module 1 - Routine Reports (sub-modules: 1.1 CBM Utilization Report (live), 1.2 KFC Activewear Volume Forecast (live: fabric inbound / outbound / storage CBM forecast for the Kreeda MKRE warehouse), 1.3 OT Recovery, Claim & Demurrage (live: monthly OT cost, approved revenue, claims and demurrage per site, filled in by each site person), 1.4 Weekly Inventory Reconciliation (live: weekly Korber stock vs client SAP / IFS / AX stock per client, with variance quantity and lines)), Module 2 - SOP Generator (live), Module 3 - Operations Control Tower (live: SOP Workflow Management for every warehouse - the SOP library, reviews and approvals, tasks with owners and due dates, notifications, dashboards and weekly reports; it opens as its own screens at /m3/ with the same portal sign-in, and its data is not shown in this chat). Module 4 is planned and not available yet.',
    'Help the user choose a module and answer questions using the latest Module 1 data below.',
    m1Context(null),
    forecastContext(null),
  ].join('\n\n');
}

const CONTEXTS = {
  home: () => homeContext(),
  m1: (reportId) => m1Context(reportId),
  forecast: (forecastId) => forecastContext(forecastId),
  ot: (period) => otContext(period),
  recon: (weekId) => reconContext(weekId),
  m2: (sopId) => m2Context(sopId),
};

/* ---------------- Express handler (SSE) ---------------- */

async function chatHandler(req, res) {
  const { module = 'home', reportId = null, messages } = req.body || {};
  const build = Object.hasOwn(CONTEXTS, module) ? CONTEXTS[module] : null;
  if (!build) return res.status(400).json({ error: 'Unknown module.' });
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'Ask a question first.' });

  // Keep only well-formed user/assistant text turns, last 20, starting with a user turn.
  let history = messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));
  while (history.length && history[0].role !== 'user') history.shift();
  if (!history.length || history[history.length - 1].role !== 'user') return res.status(400).json({ error: 'Ask a question first.' });

  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(503).json({ error: 'The AI assistant is not set up yet. Add your Claude key as ANTHROPIC_API_KEY in backend/.env and restart the portal.' });
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  const abort = new AbortController();
  res.on('close', () => abort.abort());

  try {
    const data = await build(reportId);
    const stream = getClient().beta.messages.stream(
      {
        model: MODEL(),
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: process.env.ANTHROPIC_CHAT_EFFORT || 'low' },
        cache_control: { type: 'ephemeral' }, // caches the conversation prefix for follow-up questions
        system: [
          { type: 'text', text: BASE_PROMPT },
          { type: 'text', text: `DATA:\n${data}` },
        ],
        messages: history,
      },
      { signal: abort.signal }
    );
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') send({ type: 'text', text: event.delta.text });
    }
    const final = await stream.finalMessage();
    if (final.stop_reason === 'max_tokens') send({ type: 'text', text: '\n\n_(Answer was cut short.)_' });
    if (final.stop_reason === 'refusal') send({ type: 'text', text: '\n\n_(The assistant could not answer this question. Try asking it another way.)_' });
    send({ type: 'done' });
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError || abort.signal.aborted) return res.end();
    let msg = 'The AI assistant is unavailable right now. Please try again.';
    if (e instanceof Anthropic.AuthenticationError) {
      msg = 'The Claude API key was rejected. Check ANTHROPIC_API_KEY in backend/.env and restart the portal.';
    } else if (e instanceof Anthropic.NotFoundError) {
      msg = `The Claude model "${MODEL()}" was not found. Set ANTHROPIC_MODEL in backend/.env to a current model.`;
    } else if (e instanceof Anthropic.RateLimitError) {
      msg = 'The AI assistant is busy (Claude rate limit). Wait a moment and try again.';
    } else if (e instanceof Anthropic.BadRequestError) {
      msg = `Claude rejected the request: ${e.message}`;
    } else if (e instanceof Anthropic.APIConnectionError) {
      msg = 'Cannot reach the Claude API. Check the internet connection.';
    } else if (e instanceof Anthropic.APIError) {
      msg = `AI service error (${e.status ?? 'unknown'}). Please try again.`;
    }
    console.error('Chat failed:', e?.message || e);
    send({ type: 'error', error: msg });
  }
  res.end();
}

const chatStatus = (req, res) => res.json({ configured: !!process.env.ANTHROPIC_API_KEY, model: MODEL() });

module.exports = { chatHandler, chatStatus, m1Context, forecastContext };
