/**
 * SOP knowledge library for Module 2 (SOP Generator).
 *
 * - ENTITIES: the service-provider entities / sites that own an SOP.
 * - templates.json: one template per business vertical, built from the real sample SOPs
 *   (client names replaced by {CLIENT}, client code by {CODE}).
 * - buildBaseSop(): turns a template + the user's form into a complete SOP draft
 *   (the fixed skeleton from the SOP reference spec). The AI agent then adapts it.
 */
const TEMPLATES = require('./templates.json');

const ENTITIES = {
  LPPL_OFC: {
    key: 'LPPL_OFC',
    label: 'LPPL – OFC (Orugodawatta Fulfilment Centre)',
    name: 'Logistics Park (Pvt) Limited',
    legal: 'Logistics Park (PVT) Limited',
    short: 'LPPL',
    docPrefix: 'LPPL',
    owner: 'LPPL',
    head: 'Business Head – LPPL',
    warehouse: 'LPPL OFC warehouse',
    abbr: 'LPPL : Logistics Park (PVT) Ltd',
  },
  LPPL_PFC: {
    key: 'LPPL_PFC',
    label: 'LPPL – PFC (Peliyagoda Fulfilment Centre)',
    name: 'Logistics Park (Pvt) Limited',
    legal: 'Logistics Park (PVT) Limited',
    short: 'PFC',
    docPrefix: 'PFC',
    owner: 'LPPL - PFC',
    head: 'Business Head – PFC',
    warehouse: 'PFC warehouse',
    abbr: 'PFC : Peliyagoda Fulfilment Center',
  },
  EGF: {
    key: 'EGF',
    label: 'EGF – Expo Global Freeport',
    name: 'Expo Global Freeport (Pvt) Limited',
    legal: 'Expo Global Freeport (PVT) Limited',
    short: 'EGF',
    docPrefix: 'EGF',
    owner: 'EGF',
    head: 'Business Head – EGF',
    warehouse: 'EGF warehouse',
    abbr: 'EGF : Expo Global Freeport',
  },
};

/** Optional sections / annexures the user can switch on. */
const OPTIONS = [
  { key: 'inspection', label: 'Inspection Procedure', hint: 'Client QA / buyer audits or FCA inspection in the warehouse' },
  { key: 'vas', label: 'General VAS Operations', hint: 'Labelling, EDI stickers, palletisation, repacking, packing & pricing' },
  { key: 'erp', label: 'Annexure – Client ERP Management', hint: 'Steps done in the client’s or buyer’s own system' },
  { key: 'supporting', label: 'Annexure – Other Supporting Details', hint: 'Document formats, sticker formats, pallet scenarios, customs documents' },
];

/** Which template each vertical uses, and its default optional sections (reference spec, Table 16). */
const VERTICAL_DEFAULTS = {
  pharma: { inspection: false, vas: false, erp: false, supporting: false, temperature: 'controlled' },
  apparel: { inspection: false, vas: true, erp: false, supporting: false, temperature: 'TNC' },
  apparel_vas: { inspection: true, vas: true, erp: false, supporting: true, temperature: 'TNC' },
  food: { inspection: true, vas: false, erp: false, supporting: false, temperature: 'recorded' },
  general: { inspection: false, vas: false, erp: false, supporting: true, temperature: 'TNC' },
  freeport_apparel: { inspection: false, vas: false, erp: false, supporting: false, temperature: 'TNC' },
  freeport_general: { inspection: false, vas: false, erp: false, supporting: true, temperature: 'TNC' },
};

const verticals = () =>
  Object.values(TEMPLATES).map((t) => ({
    key: t.key,
    label: t.label,
    entity: t.entity,
    vertical: t.vertical,
    defaults: VERTICAL_DEFAULTS[t.key] || {},
  }));

/* ---------- default steps used when a template has no such section ---------- */
const DEFAULT_INVENTORY = [
  { activity: 'Give access to {CLIENT} to view the inventory report through the WMS.', measurement: 'Weekly', responsibility: 'Account In Charge - {SITE}' },
  { activity: 'A cycle count should be conducted daily, covering a percentage of the inventory to ensure that all items are counted within 90 days.', measurement: 'Daily', responsibility: 'Inventory Control team' },
  { activity: '{CLIENT} should share the inventory report for the weekly system inventory reconciliation. Any variance is investigated and reported to {CLIENT}.', measurement: 'Weekly', responsibility: 'Account In Charge – {CLIENT}' },
];

const DEFAULT_VAS = [
  { activity: '{CLIENT} shares the VAS requirement (labelling, sticker pasting, palletisation, repacking) with the quantities, specifications and required completion date.', measurement: 'At least 24 working hours before the required completion time', responsibility: 'Account In Charge – {CLIENT}' },
  { activity: 'OIU Coordinator creates the VAS job in the Job Portal and confirms the plan, manpower and any OT cost with {CLIENT}.', measurement: 'Within 1 hour of receiving the requirement', responsibility: 'OIU Account Coordinator - {SITE}' },
  { activity: 'Materials required for VAS (labels, stickers, cartons, wrap, corner boards) are supplied as agreed. VAS does not start until all materials are received.', measurement: 'Before VAS start', responsibility: 'Account In Charge – {CLIENT}' },
  { activity: 'Move the cargo to the VAS area while scanning, perform the VAS as per the specification and keep a record of completed quantities.', measurement: 'As per the agreed daily output', responsibility: 'VAS In-Charge - {SITE}' },
  { activity: 'Complete the VAS quality check, move cargo back to the rack / staging location while scanning and share the VAS completion report with {CLIENT}.', measurement: 'Same day', responsibility: 'VAS In-Charge - {SITE}' },
];

const DEFAULT_INSPECTION = [
  { activity: '{CLIENT} requests an inspection with the PO / batch details, number of cartons and the inspection date.', measurement: 'At least 24 working hours before the inspection', responsibility: 'Account In Charge – {CLIENT}' },
  { activity: 'Arrange the inspection area and lay out the cartons as requested, up to the agreed daily limit.', measurement: 'Before the inspection start time', responsibility: 'Inventory Supervisor - {SITE}' },
  { activity: 'Present the cargo to the inspector, unpack and repack cartons as required and replace any damaged labels.', measurement: 'During the inspection', responsibility: 'Inventory Supervisor - {SITE}' },
  { activity: '{CLIENT} confirms the inspection result (pass / fail) by e-mail. Failed or rejected items are moved to a separate labelled location until {CLIENT} gives direction.', measurement: 'Within 24 hours of the inspection', responsibility: 'Account In Charge – {CLIENT}' },
  { activity: 'Update the inspection status in the WMS and move inspected cargo back to the rack locations while scanning.', measurement: 'Same day', responsibility: 'CSS Data Entry Operator - {SITE}' },
];

const BASE_DEFINITIONS = [
  'WMS : Warehouse Management System',
  'PO : Purchase Order',
  'PL : Packing List',
  'ASN : Advance Shipment Notice',
  'GRN : Goods Receipt Note',
  'GDN : Goods Delivery Note',
  'SKU : Stock Keeping Unit',
  'TTT : Truck Turnaround Time',
  'WH : Warehouse',
];

const SECTION_TITLES = {
  inbound: 'INBOUND PROCEDURE',
  inspection: 'INSPECTION PROCEDURE',
  outbound: 'OUTBOUND PROCEDURE',
  inventory: 'KORBER INVENTORY MANAGEMENT',
  vas: 'GENERAL VAS OPERATIONS',
};

/* ---------- helpers ---------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** ISO yyyy-mm-dd -> DD-Mon-YYYY (the SOP date format). Anything else is returned as is. */
function sopDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return v ? String(v) : '';
  return `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}`;
}

const clone = (x) => JSON.parse(JSON.stringify(x));

function fillText(s, vars) {
  return String(s || '')
    .replace(/\{CLIENT\}/g, vars.client)
    .replace(/\{CODE\}/g, vars.code)
    .replace(/\{SITE\}/g, vars.site);
}

function fillStep(step, vars, entityKey) {
  const out = { activity: fillText(step.activity, vars), measurement: fillText(step.measurement, vars), responsibility: fillText(step.responsibility, vars) };
  // EGF steps must never name LPPL roles and vice versa.
  if (entityKey === 'EGF') for (const k of ['activity', 'measurement', 'responsibility']) out[k] = out[k].replace(/\bLPPL\b/g, 'EGF');
  if (step.table) out.table = step.table.map((r) => r.map((c) => fillText(c, vars)));
  return out;
}

/**
 * Builds a full SOP draft from the template for the chosen vertical and the form values.
 * No AI: every value comes from the template or the form. Missing values are left as TBD.
 */
function buildBaseSop(form) {
  const tpl = TEMPLATES[form.templateKey];
  if (!tpl) throw new Error('Choose the business vertical.');
  const entity = ENTITIES[form.entity] || ENTITIES[tpl.entity];
  const client = (form.clientShort || form.clientName || '').trim() || 'the Client';
  const code = (form.clientCode || '').trim().toUpperCase() || 'TBD';
  const vars = { client, code, site: entity.short };
  const opts = { ...(VERTICAL_DEFAULTS[tpl.key] || {}), ...(form.options || {}) };

  const steps = (key, fallback) => {
    const src = tpl.sections[key] && tpl.sections[key].length ? tpl.sections[key] : fallback || [];
    return src.map((s) => fillStep(s, vars, entity.key));
  };

  const sections = [{ key: 'inbound', title: SECTION_TITLES.inbound, steps: steps('inbound') }];
  if (opts.inspection) sections.push({ key: 'inspection', title: tpl.sections.inspection ? 'FCA / INSPECTION PROCEDURE' : SECTION_TITLES.inspection, steps: steps('inspection', DEFAULT_INSPECTION) });
  sections.push({ key: 'outbound', title: SECTION_TITLES.outbound, steps: steps('outbound') });
  sections.push({ key: 'inventory', title: SECTION_TITLES.inventory, steps: steps('inventory', DEFAULT_INVENTORY) });
  sections.push({ key: 'vas', title: SECTION_TITLES.vas, notRequired: !opts.vas, steps: opts.vas ? steps('vas', DEFAULT_VAS) : [] });

  const kpis = (tpl.kpis || []).map((r) => [r[1] || r[0], r[2] || ''].map((c) => fillText(c, vars)));
  const hasSn = tpl.volume && tpl.volume[0][0] === 'S/N';
  const volumeHead = hasSn ? tpl.volume[0] : ['S/N', 'Activity', 'Measurement', 'Daily Volume', 'Monthly Volume'];
  const volumeRows = hasSn
    ? tpl.volume.slice(1).map((r) => {
        // values are client-specific: keep activity + unit, clear the numbers (the user / AI fills them in)
        const row = r.slice(1).map((c) => fillText(c, vars));
        return row.map((c, i) => (i >= 2 ? '' : c));
      })
    : [
        ['Inbound Volume', 'CBM', '', ''],
        ['Outbound Volume', 'CBM', '', ''],
        ['No of Inbound Vehicles', 'No of Vehicles', '', ''],
        ['No of Invoice / Packing list', 'No of packing lists', '', ''],
        ['No of Outbound Orders', 'No of orders', '', ''],
        ['No of Outbound Vehicles', 'No of Vehicles', '', ''],
      ];

  const annexures = [
    { key: 'erp', title: 'CLIENT ERP MANAGEMENT', notRequired: !opts.erp, text: opts.erp ? `Steps performed in the ${client} system are listed below.` : '', steps: opts.erp ? [] : undefined },
    {
      key: 'volume',
      title: 'VOLUME MATRIX',
      text: `${entity.short} will provide storage and handling services based on the agreed volumes below. Any volumes exceeding the agreed limits will be handled by mutual agreement with the operations team, subject to warehouse capacity.`,
      table: [volumeHead.slice(1), ...volumeRows],
    },
    { key: 'kpis', title: 'KPIs', table: [['Activity', 'Measurement'], ...kpis] },
  ];
  if (opts.supporting) annexures.push({ key: 'supporting', title: 'OTHER SUPPORTING DETAILS', text: 'TBD – attach document formats, sticker formats, sample documents or palletisation scenarios agreed with the client.' });

  const definitions = [...new Set([entity.abbr, `${code} : ${form.clientName || client}`, ...(tpl.definitions || []).map((d) => fillText(d, vars)), ...BASE_DEFINITIONS])]
    .filter((d) => !/^TBD :/.test(d))
    .filter((d, i, all) => all.findIndex((x) => x.split(':')[0].trim().toUpperCase() === d.split(':')[0].trim().toUpperCase()) === i);

  const temp = opts.temperature === 'controlled' ? 'temperature-controlled warehousing operation' : 'warehousing operation';
  const sop = {
    templateKey: tpl.key,
    entity: entity.key,
    meta: {
      entityName: entity.name,
      entityLegal: entity.legal,
      client: form.clientName || client,
      clientShort: client,
      clientCode: code,
      docId: `${entity.docPrefix}-${code}-WH-001`,
      vertical: form.verticalText || tpl.vertical,
      procedure: form.procedure || 'Warehouse Inbound, Outbound & Storage',
      effectiveDate: sopDate(form.effectiveDate) || 'TBD',
      version: form.version || '01',
      preparedDate: sopDate(form.preparedDate) || sopDate(new Date().toISOString().slice(0, 10)),
      reviewDate: sopDate(form.reviewDate) || 'TBD',
      approvalDate: sopDate(form.approvalDate) || 'TBD',
      preparedBy: form.preparedBy || 'TBD',
      reviewedBy: `${entity.short} & ${client}`,
      approvedBy: `${entity.short} & ${client}`,
      ownedBy: entity.owner,
      site: entity.short,
    },
    objective: `Objective of this standard operating procedure (SOP) is to explain the management of the ${temp} carried out for ${form.clientName || client}${opts.temperature === 'TNC' && tpl.key.startsWith('apparel') ? ' (temperature not controlled)' : ''} at ${entity.short}.`,
    scopeIntro: `This SOP will cover operations carried out at ${entity.short} as follows:`,
    definitions,
    responsibilities: {
      text: `Overall responsibility of ensuring this process is implemented from ${entity.short} lies with ${entity.head.replace(/ – .*/, '')} – ${entity.warehouse} along with responsibility for performing related operational level activities.`,
      title: entity.head,
      name: form.headName || 'TBD',
      email: form.headEmail || '',
      phone: form.headPhone || '',
    },
    versions: [[form.version || '01', sopDate(form.preparedDate) || sopDate(new Date().toISOString().slice(0, 10)), 'Initial SOP', form.preparedBy || 'TBD']],
    sections,
    annexures,
  };
  return sop;
}

/** Scope table rows, always derived from the sections / annexures actually in the SOP. */
function scopeRows(sop) {
  const rows = [];
  for (const s of sop.sections) {
    const name = { inbound: 'Inbound Operation', outbound: 'Outbound Operation', inventory: 'Korber Inventory Management', vas: 'General VAS Operations', inspection: 'Inspection Procedure' }[s.key] || titleCase(s.title);
    rows.push([name, s.notRequired ? 'Not Required' : 'Yes']);
  }
  sop.annexures.forEach((a, i) => rows.push([`Annexure ${String(i + 1).padStart(2, '0')} – ${titleCase(a.title)}`, a.notRequired ? 'Not Required' : 'Yes']));
  return rows;
}

function titleCase(s) {
  return String(s)
    .toLowerCase()
    .replace(/\b(kpi|erp|vas|fca|sop|asn|wms)\b/g, (w) => w.toUpperCase())
    .replace(/\bkpis\b/g, 'KPIs')
    .replace(/(^|[\s/(–-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
}

/** Fields the SOP still needs from the user (reference spec 7.2). */
function findGaps(sop) {
  const gaps = [];
  const m = sop.meta;
  const need = (ok, field, label) => !ok && gaps.push({ field, label });
  need(m.clientCode && m.clientCode !== 'TBD', 'clientCode', 'Client code (used in the Document ID and ASN CLIENT_CODE)');
  need(m.effectiveDate && m.effectiveDate !== 'TBD', 'effectiveDate', 'Effective date');
  need(m.preparedBy && m.preparedBy !== 'TBD', 'preparedBy', 'Prepared by');
  need(sop.responsibilities.name && sop.responsibilities.name !== 'TBD', 'headName', `${sop.responsibilities.title} name`);
  need(sop.responsibilities.email, 'headEmail', 'Business Head e-mail');
  need(sop.responsibilities.phone, 'headPhone', 'Business Head phone number');
  const vol = sop.annexures.find((a) => a.key === 'volume');
  if (vol && vol.table.slice(1).every((r) => r.slice(2).every((c) => !String(c).trim()))) gaps.push({ field: 'volume', label: 'Agreed volumes (Annexure – Volume Matrix)' });
  for (const s of sop.sections) {
    if (!s.notRequired && !s.steps.length) gaps.push({ field: `section:${s.key}`, label: `${titleCase(s.title)} has no steps` });
    s.steps.forEach((st, i) => {
      if (/\bTBD\b/.test(`${st.activity} ${st.measurement}`)) gaps.push({ field: `section:${s.key}`, label: `${titleCase(s.title)} – step ${i + 1} has a TBD value` });
    });
  }
  const sup = sop.annexures.find((a) => a.key === 'supporting');
  if (sup && /^TBD/.test(sup.text || '')) gaps.push({ field: 'supporting', label: 'Other Supporting Details annexure content' });
  return gaps;
}

module.exports = { TEMPLATES, ENTITIES, OPTIONS, VERTICAL_DEFAULTS, verticals, buildBaseSop, scopeRows, findGaps, titleCase, sopDate };
