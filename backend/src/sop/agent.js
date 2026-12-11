/**
 * SOP Generator agent (Module 2), built with LangGraph.
 *
 *   START → prepare → analyse ─┬→ customize ⟲ (one section per pass) → review → END
 *                  └───────────┴────────────────────────────────────────↗
 *
 * prepare   (code) builds the SOP draft from the vertical's template and the form (no AI).
 * analyse   (AI)   reads the user's free-text details: requirements, volumes, KPIs, definitions,
 *                  which procedure sections must change, and open questions.
 * customize (AI)   adapts one procedure section per pass by returning edit operations
 *                  (update / insert / delete steps). Loops until every flagged section is done;
 *                  a section whose answer cannot be read is retried once.
 * review    (code) renumbers, checks every step has an owner and lists missing values (gaps).
 *
 * The AI is Claude, through the official Anthropic SDK with structured outputs.
 * backend/.env: ANTHROPIC_API_KEY (required for AI), ANTHROPIC_MODEL (default claude-opus-5-5),
 * ANTHROPIC_EFFORT (low | medium | high, default medium).
 * Without a key, or with no free-text details, the graph skips the AI nodes and returns the template-based SOP.
 */
const { StateGraph, Annotation, START, END } = require('@langchain/langgraph');
const Anthropic = require('@anthropic-ai/sdk').default;
const { betaZodOutputFormat } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { z } = require('zod');
const { buildBaseSop, findGaps, titleCase } = require('./library');

const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const aiReady = () => !!process.env.ANTHROPIC_API_KEY;
const providerLabel = () => `Claude (${MODEL()})`;

const replace = (fallback) => Annotation({ reducer: (_, b) => b, default: () => fallback });
const append = () => Annotation({ reducer: (a, b) => a.concat(b), default: () => [] });

const SopState = Annotation.Root({
  form: replace(null),
  sop: replace(null),
  queue: replace([]),
  retried: replace([]),
  questions: replace([]),
  changes: append(),
  log: append(),
  aiUsed: replace(false),
  warnings: append(),
});

/* ---------------- models ---------------- */
let claude = null;
let claudeKey = '';
function claudeClient() {
  if (!claude || claudeKey !== process.env.ANTHROPIC_API_KEY) {
    claudeKey = process.env.ANTHROPIC_API_KEY;
    claude = new Anthropic({ apiKey: claudeKey, maxRetries: 4 });
  }
  return claude;
}

/**
 * Claude with structured outputs: the answer is guaranteed to match `outSchema`.
 * Server-side fallbacks re-run the request on another model if the first one declines.
 */
async function askClaude(system, user, outSchema) {
  const res = await claudeClient().beta.messages.parse({
    model: MODEL(),
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    messages: [{ role: 'user', content: user }],
    output_config: { effort: process.env.ANTHROPIC_EFFORT || 'medium', format: betaZodOutputFormat(outSchema) },
  });
  if (res.stop_reason === 'refusal') throw Object.assign(new Error('Claude declined this request.'), { refusal: true });
  if (res.stop_reason === 'max_tokens') throw new Error('The answer was too long and was cut off.');
  if (!res.parsed_output) throw new Error('The answer could not be read.');
  return res.parsed_output;
}

/**
 * Asks Claude for JSON in the strict `outSchema` shape, then checks it against `schema`
 * (which fills defaults the rest of the agent relies on).
 */
async function askJson(system, user, schema, outSchema) {
  return schema.parse(await askClaude(system, user, outSchema));
}

const RULES = `You write client Standard Operating Procedures (SOPs) for a 3PL warehousing company in Sri Lanka
(entities: LPPL – Logistics Park (Pvt) Ltd with the OFC and PFC fulfilment centres, and EGF – Expo Global Freeport).
House style for procedure steps:
- Each step = one action with one owner. Responsibility is "Role - Party", e.g. "OIU Account Coordinator - LPPL", "Account In Charge – <Client>", "Security - EGF".
- Activity states the requirement or specification (documents, data fields, checks, photographs) and the action for any exception, with the escalation contact.
- Measurement states the time standard (lead time, cut-off, turnaround, frequency). Leave it empty when no time standard applies.
- Deemed acceptance wording: "If not addressed within <time>, it is considered as confirmed."
- Dates DD-Mon-YYYY. Systems: Korber WMS (or HighJump at PFC), JMS, Job Portal, Auradocs.
- Never invent client-specific numbers. If a value is needed but not given, write TBD.`;

/* ---------------- nodes ---------------- */

async function prepare(state) {
  const sop = buildBaseSop(state.form);
  const notes = String(state.form.notes || '').trim();
  const steps = sop.sections.reduce((n, s) => n + s.steps.length, 0);
  return {
    sop,
    log: [{ node: 'prepare', text: `Built the ${titleCase(sop.meta.vertical)} SOP skeleton from the template: ${sop.sections.length} sections, ${steps} steps.` }],
    warnings: !aiReady() && notes ? ['The AI is not set up (ANTHROPIC_API_KEY is empty in backend/.env), so your extra details were not applied. The SOP uses the standard template.'] : [],
  };
}

const AnalyseSchema = z.object({
  clientFullName: z.string().optional().nullable(),
  requirements: z.array(z.string()).default([]),
  sectionsToChange: z.array(z.string()).default([]),
  volumes: z.array(z.object({ activity: z.string(), unit: z.string().optional().nullable(), daily: z.string().optional().nullable(), monthly: z.string().optional().nullable() })).default([]),
  kpis: z.array(z.object({ activity: z.string(), measurement: z.string() })).default([]),
  definitions: z.array(z.string()).default([]),
  questions: z.array(z.string()).default([]),
});

/* Strict shapes for Claude structured outputs: every field required, null when not given. */
const AnalyseOut = z.object({
  clientFullName: z.string().nullable(),
  requirements: z.array(z.string()),
  sectionsToChange: z.array(z.string()),
  volumes: z.array(z.object({ activity: z.string(), unit: z.string().nullable(), daily: z.string().nullable(), monthly: z.string().nullable() })),
  kpis: z.array(z.object({ activity: z.string(), measurement: z.string() })),
  definitions: z.array(z.string()),
  questions: z.array(z.string()),
});
const PatchOut = z.object({
  ops: z.array(
    z.object({
      op: z.enum(['update', 'insert', 'delete']),
      sn: z.number().int(),
      activity: z.string().nullable(),
      measurement: z.string().nullable(),
      responsibility: z.string().nullable(),
      reason: z.string().nullable(),
    })
  ),
});

async function analyse(state) {
  const { sop, form } = state;
  const sections = sop.sections.filter((s) => !s.notRequired).map((s) => s.key);
  const user = `CLIENT: ${sop.meta.client} (code ${sop.meta.clientCode}), entity ${sop.meta.entityName} / ${sop.meta.site}, vertical: ${sop.meta.vertical}.
SOP sections present: ${sections.join(', ')}.
Current volume matrix rows: ${JSON.stringify(sop.annexures.find((a) => a.key === 'volume').table.slice(1).map((r) => r.slice(0, 2)))}
Current KPIs: ${JSON.stringify(sop.annexures.find((a) => a.key === 'kpis').table.slice(1))}

DETAILS TYPED BY THE USER:
"""
${String(form.notes).slice(0, 12000)}
"""

Return JSON with:
- clientFullName: legal client name if stated, else null
- requirements: every concrete operational requirement from the details, one short sentence each (cut-off times, lead times, document rules, handling rules, exception rules, OT rules, systems, temperature, VAS, returns, etc.)
- sectionsToChange: which of [${sections.join(', ')}] must be edited to reflect the requirements (only the ones affected)
- volumes: agreed volumes stated in the details (activity, unit, daily, monthly) – only values actually given
- kpis: KPI targets stated in the details (activity, measurement), incl. TTT and working hours if given
- definitions: extra abbreviations used, as "ABBR : Meaning"
- questions: important values the SOP still needs that the details do not give (max 6, short)`;
  const out = await askJson(RULES, user, AnalyseSchema, AnalyseOut);

  // Apply the data that maps directly onto the SOP (code, not AI).
  const next = structuredClone(sop);
  if (out.clientFullName && !form.clientName) next.meta.client = out.clientFullName;
  // Put each value in the column whose header matches (templates have Daily + Monthly, Monthly only, or Weekly + other).
  const vol = next.annexures.find((a) => a.key === 'volume');
  const head = vol.table[0].map((h) => h.toLowerCase());
  const valueCols = head.map((h, i) => i).filter((i) => i >= 2);
  const dailyCol = valueCols.find((i) => /daily|day/.test(head[i]));
  const monthlyCol = valueCols.find((i) => /month/.test(head[i])) ?? valueCols[valueCols.length - 1];
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
  for (const v of out.volumes) {
    let row = vol.table.slice(1).find((r) => norm(r[0]) === norm(v.activity));
    if (!row) {
      row = vol.table[0].map(() => '');
      [row[0], row[1]] = [v.activity, v.unit || ''];
      vol.table.push(row);
    }
    if (v.daily && dailyCol != null) row[dailyCol] = v.daily;
    if (v.monthly && monthlyCol != null) row[monthlyCol] = v.monthly;
    else if (v.daily && dailyCol == null && monthlyCol != null && !row[monthlyCol]) row[monthlyCol] = `${v.daily} per day`;
  }
  const kpi = next.annexures.find((a) => a.key === 'kpis');
  for (const k of out.kpis) {
    const key = k.activity.toLowerCase().replace(/[^a-z]/g, '');
    const row = kpi.table.slice(1).find((r) => {
      const rk = r[0].toLowerCase().replace(/[^a-z]/g, '');
      return rk.includes(key) || key.includes(rk) || (/turnaround|ttt/.test(key) && /turnaround|ttt/.test(rk));
    });
    if (row) row[1] = k.measurement;
    else kpi.table.push([k.activity, k.measurement]);
  }
  for (const d of out.definitions) {
    const abbr = d.split(':')[0].trim().toUpperCase();
    if (abbr && !next.definitions.some((x) => x.split(':')[0].trim().toUpperCase() === abbr)) next.definitions.push(d);
  }

  const queue = out.sectionsToChange.filter((k) => sections.includes(k));
  // Sections that are switched on but empty always need writing.
  for (const s of next.sections) if (!s.notRequired && !s.steps.length && !queue.includes(s.key)) queue.push(s.key);

  return {
    sop: { ...next, requirements: out.requirements },
    queue,
    questions: out.questions,
    aiUsed: true,
    log: [
      {
        node: 'analyse',
        text: `Read your details: ${out.requirements.length} requirements, ${out.volumes.length} volume values, ${out.kpis.length} KPIs. Sections to adapt: ${queue.length ? queue.map((k) => titleCase(k)).join(', ') : 'none'}.`,
      },
    ],
  };
}

const PatchSchema = z.object({
  ops: z
    .array(
      z.object({
        op: z.enum(['update', 'insert', 'delete']),
        sn: z.coerce.number().int().min(0),
        activity: z.string().optional().nullable(),
        measurement: z.string().optional().nullable(),
        responsibility: z.string().optional().nullable(),
        reason: z.string().optional().nullable(),
      })
    )
    .default([]),
});

/** Applies update / insert / delete operations that refer to the original step numbers (1-based). */
function applyOps(steps, ops) {
  const slots = steps.map((s) => ({ step: { ...s }, deleted: false, after: [] }));
  const head = [];
  for (const o of ops) {
    const slot = slots[o.sn - 1];
    if (o.op === 'update' && slot) {
      for (const k of ['activity', 'measurement', 'responsibility']) if (o[k] != null && String(o[k]).trim()) slot.step[k] = String(o[k]).trim();
    } else if (o.op === 'delete' && slot) slot.deleted = true;
    else if (o.op === 'insert' && o.activity) {
      const step = { activity: String(o.activity).trim(), measurement: String(o.measurement || '').trim(), responsibility: String(o.responsibility || 'TBD').trim() };
      (o.sn === 0 || !slot ? head : slot.after).push(step);
    }
  }
  return [...head, ...slots.flatMap((s) => [...(s.deleted ? [] : [s.step]), ...s.after])];
}

async function customize(state) {
  const [key, ...rest] = state.queue;
  const sop = structuredClone(state.sop);
  const section = sop.sections.find((s) => s.key === key);
  if (!section) return { queue: rest };

  const list = section.steps
    .map((s, i) => `S${i + 1} | ${s.activity.replace(/\n/g, ' / ')}${s.table ? ' [+ attribute table, keep]' : ''} | ${s.measurement.replace(/\n/g, ' / ')} | ${s.responsibility}`)
    .join('\n');
  const user = `CLIENT: ${sop.meta.client} (short name "${sop.meta.clientShort}", code ${sop.meta.clientCode}); site ${sop.meta.site}; vertical ${sop.meta.vertical}.
SECTION: ${section.title}
${section.steps.length ? `CURRENT STEPS (S<n> | activity | measurement | responsibility):\n${list}` : 'CURRENT STEPS: none – write the full section from scratch (insert with sn 0, in order).'}

CLIENT REQUIREMENTS TO APPLY:
${(sop.requirements || []).map((r) => `- ${r}`).join('\n') || '- (none)'}

USER DETAILS (original text):
"""
${String(state.form.notes || '').slice(0, 6000)}
"""

Adapt this section so it matches the client requirements. Change only what the requirements affect; keep all other steps as they are.
Return JSON: {"ops":[{"op":"update"|"insert"|"delete","sn":<step number; for insert = insert AFTER this step, 0 = at the top>,"activity":"...","measurement":"...","responsibility":"...","reason":"short reason"}]}
For "update" give the full new text of the fields you change. Return {"ops":[]} if nothing in this section must change.`;

  try {
    const out = await askJson(RULES, user, PatchSchema, PatchOut);
    section.steps = applyOps(section.steps, out.ops);
    const n = { update: 0, insert: 0, delete: 0 };
    out.ops.forEach((o) => (n[o.op] += 1));
    return {
      sop,
      queue: rest,
      changes: out.ops.map((o) => ({ section: key, op: o.op, sn: o.sn, reason: o.reason || '' })),
      log: [{ node: 'customize', text: `${titleCase(section.title)}: ${n.update} steps updated, ${n.insert} added, ${n.delete} removed.` }],
    };
  } catch (e) {
    // API errors (key, rate limit, model, network) stop the run; the SDK has already retried them.
    if (e instanceof Anthropic.APIError) throw e;
    // Unreadable or declined answer: retry this section once, then keep it unchanged.
    if (!state.retried.includes(key)) {
      return { queue: [key, ...rest], retried: [...state.retried, key], log: [{ node: 'customize', text: `${titleCase(section.title)}: answer could not be read, trying again.` }] };
    }
    return { queue: rest, warnings: [`${titleCase(section.title)} could not be adapted by the AI and was kept as the standard template. Check it in the editor.`], log: [{ node: 'customize', text: `${titleCase(section.title)}: kept the template steps.` }] };
  }
}

async function review(state) {
  const sop = structuredClone(state.sop);
  let fixed = 0;
  for (const s of sop.sections) {
    s.steps = s.steps.filter((st) => String(st.activity || '').trim() || st.table);
    for (const st of s.steps) {
      if (!String(st.responsibility || '').trim()) {
        st.responsibility = 'TBD';
        fixed += 1;
      }
    }
  }
  const gaps = findGaps(sop);
  for (const q of state.questions || []) gaps.push({ field: 'question', label: q });
  sop.gaps = gaps;
  sop.ai = { used: state.aiUsed, model: state.aiUsed ? providerLabel() : null, changes: state.changes, requirements: sop.requirements || [] };
  delete sop.requirements;
  return {
    sop,
    log: [{ node: 'review', text: `Checked every step${fixed ? ` (${fixed} without an owner marked TBD)` : ''}. ${gaps.length ? `${gaps.length} item(s) still need your input.` : 'Nothing missing.'}` }],
  };
}

/* ---------------- graph ---------------- */
const graph = new StateGraph(SopState)
  .addNode('prepare', prepare)
  .addNode('analyse', analyse)
  .addNode('customize', customize)
  .addNode('review', review)
  .addEdge(START, 'prepare')
  .addConditionalEdges('prepare', (s) => (aiReady() && String(s.form.notes || '').trim() ? 'analyse' : 'review'), ['analyse', 'review'])
  .addConditionalEdges('analyse', (s) => (s.queue.length ? 'customize' : 'review'), ['customize', 'review'])
  .addConditionalEdges('customize', (s) => (s.queue.length ? 'customize' : 'review'), ['customize', 'review'])
  .addEdge('review', END)
  .compile();

const NODE_LABELS = { prepare: 'Building SOP skeleton', analyse: 'Reading your details', customize: 'Adapting procedure steps', review: 'Checking & listing gaps' };

/**
 * Runs the agent. onEvent receives {type:'step', node, label, text} as each node finishes.
 * Resolves with { sop, warnings }.
 */
async function runSopAgent(form, onEvent = () => {}, signal) {
  let state = { form };
  const warnings = [];
  const stream = await graph.stream({ form }, { streamMode: 'updates', recursionLimit: 40, signal });
  for await (const update of stream) {
    for (const [node, patch] of Object.entries(update)) {
      if (!patch) continue;
      state = { ...state, ...patch };
      if (patch.warnings) warnings.push(...patch.warnings);
      for (const l of patch.log || []) onEvent({ type: 'step', node, label: NODE_LABELS[node] || node, text: l.text });
    }
  }
  return { sop: state.sop, warnings };
}

/** Friendly message for Claude API errors (typed SDK error classes, most specific first). */
function aiErrorMessage(e) {
  if (e instanceof Anthropic.AuthenticationError) return 'The Claude API key was rejected. Check ANTHROPIC_API_KEY in backend/.env and restart the portal.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This Claude API key is not allowed to use this model. Check the key or set ANTHROPIC_MODEL in backend/.env.';
  if (e instanceof Anthropic.NotFoundError) return `The Claude model "${MODEL()}" was not found. Set ANTHROPIC_MODEL in backend/.env to a current model.`;
  if (e instanceof Anthropic.RateLimitError) return 'The Claude API rate limit was reached. Wait a minute and try again.';
  if (e instanceof Anthropic.BadRequestError) return `Claude rejected the request: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return 'Cannot reach the Claude API. Check the internet connection.';
  if (e instanceof Anthropic.APIError) return `Claude API error (${e.status ?? 'unknown'}). Please try again.`;
  return e?.message || 'The SOP could not be generated.';
}

module.exports = { runSopAgent, aiErrorMessage, aiReady, providerLabel, applyOps, graph, NODE_LABELS };
