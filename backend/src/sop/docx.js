/**
 * Builds the SOP Word document (.docx) in the house format of the sample SOPs:
 * - header on every page: "STANDARD OPERATING PROCEDURE" bar, efl logo, document-control grid, Page x of y
 * - footer: "This document is property of <entity>"
 * - title block, numbered sections, procedure tables (S/N | Activity | Measurement | Responsibility),
 *   ASN attribute tables inside their step, annexures.
 */
const fs = require('fs');
const path = require('path');
const {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} = require('docx');
const { scopeRows } = require('./library');

const FONT = 'Aptos Narrow';
const SIZE = 20; // half-points = 10 pt
const ORANGE = 'ED7D31';
const GREY = 'D9D9D9';
const LOGO = fs.readFileSync(path.join(__dirname, 'efl-logo.png'));
const FULL = 9350; // table width in twips (6.5 in)

const border = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
const borders = { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border };

/** Paragraphs from text with line breaks. */
function paras(text, opts = {}) {
  const lines = String(text ?? '').split(/\n/);
  return lines.map(
    (line) =>
      new Paragraph({
        alignment: opts.align,
        spacing: { after: opts.after ?? 40, line: 252 },
        children: [new TextRun({ text: line, bold: opts.bold, size: opts.size || SIZE, font: FONT, color: opts.color })],
      })
  );
}

function cell(content, { width, fill, bold, align, span, size, vMerge, valign } = {}) {
  const children = Array.isArray(content) ? content : paras(content, { bold, align, size, after: 20 });
  return new TableCell({
    children: children.length ? children : [new Paragraph('')],
    width: width ? { size: width, type: WidthType.DXA } : undefined,
    shading: fill ? { fill, type: ShadingType.CLEAR, color: 'auto' } : undefined,
    columnSpan: span,
    verticalMerge: vMerge,
    verticalAlign: valign || VerticalAlign.TOP,
    margins: { top: 50, bottom: 50, left: 90, right: 90 },
  });
}

function table(rows, widths, { header = true, headerFill = ORANGE } = {}) {
  return new Table({
    width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    borders,
    rows: rows.map(
      (r, i) =>
        new TableRow({
          tableHeader: header && i === 0,
          cantSplit: false,
          children: r.map((c, j) =>
            c instanceof TableCell ? c : cell(c, { width: widths[j], fill: header && i === 0 ? headerFill : undefined, bold: header && i === 0 })
          ),
        })
    ),
  });
}

/** Label + value in one header-grid cell, e.g. "Client" / "Sunshine Healthcare". */
const labelled = (label, value, width) =>
  cell(
    [
      new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: label, bold: true, size: 17, font: FONT })] }),
      new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: value || '', size: 19, font: FONT })] }),
    ],
    { width }
  );

function headerGrid(sop) {
  const m = sop.meta;
  const W = [2335, 3600, 1620, 1795];
  const pageCell = cell(
    [
      new Paragraph({
        spacing: { after: 0 },
        children: [new TextRun({ size: 19, font: FONT, children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES] })],
      }),
    ],
    { width: W[2] }
  );
  const entityCell = cell(
    [
      new Paragraph({
        spacing: { after: 20 },
        children: [new ImageRun({ type: 'png', data: LOGO, transformation: { width: 34, height: 34 } })],
      }),
      new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: m.entityName, bold: true, size: 19, font: FONT })] }),
    ],
    { width: W[0] }
  );
  return new Table({
    width: { size: FULL, type: WidthType.DXA },
    columnWidths: W,
    layout: TableLayoutType.FIXED,
    borders,
    rows: [
      new TableRow({
        children: [cell('STANDARD OPERATING PROCEDURE', { span: 4, fill: GREY, bold: true, align: AlignmentType.CENTER, size: 28 })],
      }),
      new TableRow({ children: [entityCell, labelled('Client', m.client, W[1]), labelled('Date of Preparation', m.preparedDate, W[2]), labelled('Prepared By:', m.preparedBy, W[3])] }),
      new TableRow({ children: [labelled('Document ID', m.docId, W[0]), labelled('Business Vertical', m.vertical, W[1]), labelled('Date of Review', m.reviewDate, W[2]), labelled('Reviewed By:', m.reviewedBy, W[3])] }),
      new TableRow({ children: [labelled('Effective Date', m.effectiveDate, W[0]), labelled('Procedure', m.procedure, W[1]), labelled('Date of Approval', m.approvalDate, W[2]), labelled('Approved By:', m.approvedBy, W[3])] }),
      new TableRow({ children: [labelled('Version No.', m.version, W[0]), cell('', { width: W[1] }), pageCell, labelled('Owned By:', m.ownedBy, W[3])] }),
    ],
  });
}

const heading = (text) =>
  new Paragraph({
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 240, after: 120 },
    children: [new TextRun({ text, bold: true, size: 24, font: FONT, color: '000000' })],
  });

const notRequired = () => paras('NOT REQUIRED', { bold: true, after: 120 })[0];

/** S/N | Activity | Measurement | Responsibility table; a step may carry its own attribute table. */
function stepsTable(steps) {
  const W = [555, 5650, 1633, 1512];
  const rows = [['S/N', 'Activity', 'Measurement', 'Responsibility']];
  steps.forEach((s, i) => {
    const activity = paras(s.activity, { after: 30 });
    if (s.table && s.table.length) {
      activity.push(table(s.table, s.table[0].length === 2 ? [2400, 2900] : s.table[0].map(() => Math.floor(5300 / s.table[0].length)), { headerFill: ORANGE }));
      activity.push(new Paragraph({ spacing: { after: 30 }, children: [] }));
    }
    rows.push([String(i + 1), cell(activity, { width: W[1] }), s.measurement || '', s.responsibility || '']);
  });
  return table(rows, W);
}

async function buildSopDocx(sop) {
  const m = sop.meta;
  const body = [];

  /* title block */
  const title = (text, extra = {}) =>
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text, bold: true, size: 36, font: FONT, ...extra })] });
  body.push(new Paragraph({ spacing: { after: 480 }, children: [] }));
  body.push(title('Logistics Services for'));
  body.push(title(m.client));
  body.push(title('Standard Operating Procedure'));
  body.push(new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 120, after: 360 }, children: [new TextRun({ text: `Version ${Number(m.version) || m.version}.0`, bold: true, size: 24, font: FONT })] }));

  let n = 0;
  const num = (t) => heading(`${++n}. ${t}`);

  body.push(num('OBJECTIVE'), ...paras(sop.objective, { after: 120 }));

  body.push(num('SCOPE'), ...paras(sop.scopeIntro, { after: 80 }));
  body.push(table([['Operations Scope', 'Availability'], ...scopeRows(sop)], [5600, 2400]));

  body.push(num('DEFINITIONS'));
  for (const d of sop.definitions) {
    const [k, ...rest] = String(d).split(':');
    body.push(
      new Paragraph({
        indent: { left: 360 },
        spacing: { after: 20 },
        children: [new TextRun({ text: k.trim(), bold: true, size: SIZE, font: FONT }), new TextRun({ text: rest.length ? ` : ${rest.join(':').trim()}` : '', size: SIZE, font: FONT })],
      })
    );
  }

  const r = sop.responsibilities;
  body.push(num('RESPONSIBILITIES'), ...paras(r.text, { after: 80 }));
  for (const [t, bold] of [[`${r.title}:   ${r.name}`, true], [r.email, false], [r.phone, false]]) {
    if (t) body.push(new Paragraph({ indent: { left: 360 }, spacing: { after: 20 }, children: [new TextRun({ text: t, bold, size: SIZE, font: FONT })] }));
  }

  body.push(num('VERSION CONTROL'));
  const versions = [...sop.versions];
  while (versions.length < 6) versions.push(['', '', '', '']);
  body.push(table([['Version', 'Date', 'Amendment', 'Amended By'], ...versions], [1200, 1700, 4000, 2450]));

  for (const s of sop.sections) {
    body.push(num(s.title));
    if (s.notRequired) body.push(notRequired());
    else if (s.steps.length) body.push(stepsTable(s.steps));
    else body.push(...paras('TBD', { after: 120 }));
  }

  sop.annexures.forEach((a, i) => {
    body.push(new Paragraph({ spacing: { before: 120 }, pageBreakBefore: a.key === 'volume' || undefined, children: [] }));
    body.push(heading(`ANNEXURE ${String(i + 1).padStart(2, '0')} – ${a.title}`));
    if (a.notRequired) return body.push(notRequired());
    if (a.text) body.push(...paras(a.text, { after: 100 }));
    if (a.steps && a.steps.length) body.push(stepsTable(a.steps));
    if (a.table && a.table.length) {
      const [head, ...rows] = a.table;
      // S/N column, a wide first column (activity), the rest shared equally
      const firstW = head.length > 2 ? 3400 : 4400;
      const otherW = Math.floor((FULL - 600 - firstW) / Math.max(1, head.length - 1));
      const widths = [600, firstW, ...head.slice(1).map(() => otherW)];
      body.push(table([['S/N', ...head], ...rows.map((row, k) => [String(k + 1), ...head.map((_, j) => row[j] ?? '')])], widths));
    }
  });

  const doc = new Document({
    creator: 'DSS Portal – SOP Generator',
    title: `SOP – ${m.client}`,
    description: `${m.docId} version ${m.version}`,
    styles: {
      default: { document: { run: { font: FONT, size: SIZE } } },
      paragraphStyles: [{ id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', run: { font: FONT, size: 24, bold: true, color: '000000' } }],
    },
    sections: [
      {
        properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440, header: 720, footer: 720 } } },
        headers: { default: new Header({ children: [headerGrid(sop), new Paragraph({ spacing: { after: 120 }, children: [] })] }) },
        footers: {
          default: new Footer({
            children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `This document is property of ${m.entityLegal}`, size: 18, font: FONT, italics: true })] })],
          }),
        },
        children: body,
      },
    ],
  });
  return Packer.toBuffer(doc);
}

/** File name like the samples: "OFC-SUNSB-19.10.2026-V01 - Pharmaceuticals.docx". */
function sopFileName(sop) {
  const m = sop.meta;
  const d = new Date();
  const date = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
  const site = m.site === 'LPPL' ? 'OFC' : m.site;
  const safe = (s) => String(s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${safe(site)}-${safe(m.clientCode)}-${date}-V${safe(m.version)} - ${safe(m.clientShort)}.docx`;
}

module.exports = { buildSopDocx, sopFileName };
