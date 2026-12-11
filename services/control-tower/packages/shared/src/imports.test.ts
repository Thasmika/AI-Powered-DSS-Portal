import { describe, expect, it } from 'vitest';
import {
  checkImportRows,
  type ImportContext,
  type ImportRawRow,
  levelFromText,
  totalsBalance,
} from './imports.js';

function context(overrides: Partial<ImportContext> = {}): ImportContext {
  return {
    warehouses: new Map([
      ['WH01', { isActive: true }],
      ['WH02', { isActive: true }],
      ['WH09', { isActive: false }],
    ]),
    clients: new Map([
      [
        'ABC',
        {
          name: 'Alpha Co (made-up)',
          isActive: true,
          mbdOwnerEmail: 'mbd@example.com',
          warehouseCodes: new Set(['WH01']),
        },
      ],
    ]),
    users: new Map([
      ['owner@example.com', { isActive: true, teamKey: 'DSS', roleKeys: ['DSS_MEMBER'] }],
      ['mbd@example.com', { isActive: true, teamKey: 'MBD', roleKeys: ['MBD_MEMBER'] }],
      ['ops@example.com', { isActive: true, teamKey: 'OPS', roleKeys: ['OPS_MEMBER'] }],
    ]),
    existingSops: new Map(),
    fileNames: new Set(['receiving.pdf']),
    today: '2026-11-17',
    ...overrides,
  };
}

/** An SOP already in the system, with its versions and the one in use. */
function sopIn(
  title: string,
  versionNos: number[] = [3],
  active: { versionNo: number; effectiveDate: string | null } | null = {
    versionNo: 3,
    effectiveDate: '2026-01-15',
  },
) {
  return { title, versionNos: new Set(versionNos), active };
}

let nextRow = 2;
function row(values: Partial<ImportRawRow> = {}): ImportRawRow {
  return {
    rowNumber: nextRow++,
    warehouseCode: 'WH01',
    level: 'Client',
    clientCode: 'ABC',
    clientName: '',
    mbdOwnerEmail: '',
    title: 'Inbound receiving',
    ownerEmail: 'owner@example.com',
    versionNo: '3',
    effectiveDate: '2026-01-15',
    agreementClauseRef: '',
    fileName: '',
    status: '',
    ...values,
  };
}

const messages = (result: ReturnType<typeof checkImportRows>) =>
  result.issues.map((i) => `${i.rowNumber} ${i.column} ${i.severity}: ${i.message}`);

describe('checkImportRows', () => {
  it('plans a client SOP and a General SOP with their codes', () => {
    const result = checkImportRows(
      [row({ fileName: 'Receiving.PDF' }), row({ level: 'General', clientCode: '' })],
      context(),
    );
    expect(result.issues).toEqual([]);
    expect(result.planned.map((p) => p.code)).toEqual(['WH01-ABC', 'WH01-General']);
    expect(result.planned[0]).toMatchObject({
      versionNo: 3,
      fileName: 'Receiving.PDF',
      newLink: false,
    });
    expect(result.totals).toMatchObject({
      rowsIn: 2,
      created: 2,
      unchanged: 0,
      rejected: 0,
      files: 1,
    });
  });

  it('leaves a row unchanged when its SOP already exists, so a rerun changes nothing', () => {
    const existing = context({ existingSops: new Map([['WH01-ABC', sopIn('Old title')]]) });
    const result = checkImportRows([row()], existing);
    expect(result.totals).toMatchObject({ created: 0, unchanged: 1, rejected: 0, warnings: 1 });
    expect(result.issues[0].message).toContain('left unchanged');
  });

  it('creates a new client once and links an existing client to a new warehouse', () => {
    const result = checkImportRows(
      [
        row({ clientCode: 'new1', clientName: 'New One', mbdOwnerEmail: 'MBD@example.com' }),
        row({ warehouseCode: 'WH02', clientCode: 'NEW1', clientName: 'New One' }),
        row({ warehouseCode: 'WH02' }),
      ],
      context(),
    );
    expect(result.issues).toEqual([]);
    expect(result.planned[0].newClient).toEqual({
      name: 'New One',
      mbdOwnerEmail: 'mbd@example.com',
    });
    expect(result.planned[2]).toMatchObject({ code: 'WH02-ABC', newLink: true, newClient: null });
    expect(result.totals).toMatchObject({ newClients: 1, newLinks: 3 });
  });

  it('rejects rows with wrong references and reports every problem of the row', () => {
    const result = checkImportRows(
      [
        row({ warehouseCode: 'WH77', ownerEmail: 'ops@example.com' }),
        row({ warehouseCode: 'WH09' }),
        row({ level: 'Department' }),
        row({ clientCode: 'ZZZ' }),
        row({ clientCode: 'ZZZ', clientName: 'Z', mbdOwnerEmail: 'owner@example.com' }),
        row({ level: 'General', clientCode: 'ABC' }),
      ],
      context(),
    );
    expect(result.totals.rejected).toBe(6);
    const text = messages(result).join('\n');
    expect(text).toContain('warehouseCode ERROR: Warehouse WH77 does not exist');
    expect(text).toContain('ownerEmail ERROR: Not an active member of the DSS team');
    expect(text).toContain('Warehouse WH09 is switched off');
    expect(text).toContain('Write Client or General');
    expect(text).toContain('Client ZZZ is new, so its name is needed');
    expect(text).toContain('Not an active user with the MBD member role');
    expect(text).toContain('A General SOP has no client');
  });

  it('rejects a second row for the same SOP and a file used twice', () => {
    const result = checkImportRows(
      [
        row({ fileName: 'receiving.pdf' }),
        row(),
        row({ warehouseCode: 'WH02', fileName: 'receiving.pdf' }),
      ],
      context(),
    );
    expect(result.outcomes.get(result.planned[0].rowNumber)).toBe('CREATE');
    expect(messages(result).join('\n')).toMatch(/WH01-ABC is already on row \d+/);
    expect(messages(result).join('\n')).toMatch(/receiving\.pdf is already used on row \d+/);
    expect(result.totals.rejected).toBe(2);
  });

  it('checks values: title, version, date, clause and file', () => {
    const result = checkImportRows(
      [
        row({ title: 'ab' }),
        row({ warehouseCode: 'WH02', versionNo: '1.5' }),
        row({ level: 'General', clientCode: '', effectiveDate: '15/01/2026' }),
        row({
          warehouseCode: 'WH02',
          level: 'General',
          clientCode: '',
          effectiveDate: '2026-12-01',
        }),
        row({ clientCode: 'DEF', clientName: 'Def', agreementClauseRef: 'x'.repeat(201) }),
        row({ clientCode: 'GHI', clientName: 'Ghi', fileName: 'scan.jpg' }),
        row({ clientCode: 'JKL', clientName: 'Jkl', fileName: 'missing.pdf' }),
        row({ clientCode: 'MNO', clientName: 'Mno', title: '', versionNo: '' }),
      ],
      context(),
    );
    const text = messages(result).join('\n');
    expect(text).toContain('title ERROR: Use 3 to 200 characters');
    expect(text).toContain('versionNo ERROR: Enter a whole number from 1 to 99');
    expect(text).toContain('effectiveDate ERROR: Use a date cell or YYYY-MM-DD');
    expect(text).toContain('The effective date is in the future');
    expect(text).toContain('agreementClauseRef ERROR: Use at most 200 characters');
    expect(text).toContain('SOP documents must be .pdf or .docx');
    expect(text).toContain('missing.pdf has not been uploaded with this import');
    expect(text).toContain('SOP title is empty');
    expect(text).toContain('Current version number is empty');
    expect(result.totals.rejected).toBe(8);
  });

  it('warns but keeps the system values for an existing client', () => {
    const result = checkImportRows(
      [row({ clientName: 'Another name', mbdOwnerEmail: 'someone@example.com' })],
      context(),
    );
    expect(result.totals).toMatchObject({ created: 1, warnings: 2 });
  });

  it('adds up per warehouse and level', () => {
    const result = checkImportRows(
      [row(), row({ level: 'General', clientCode: '' }), row({ warehouseCode: 'WH77' })],
      context({ existingSops: new Map([['WH01-General', sopIn('Inbound receiving')]]) }),
    );
    expect(result.totals.lines).toEqual([
      { warehouseCode: 'WH01', level: 'CLIENT', rowsIn: 1, created: 1, unchanged: 0, rejected: 0 },
      {
        warehouseCode: 'WH01',
        level: 'WAREHOUSE',
        rowsIn: 1,
        created: 0,
        unchanged: 1,
        rejected: 0,
      },
      { warehouseCode: 'WH77', level: 'CLIENT', rowsIn: 1, created: 0, unchanged: 0, rejected: 1 },
    ]);
    expect(totalsBalance(result.totals)).toBe(true);
    expect(totalsBalance({ ...result.totals, created: 5 })).toBe(false);
  });

  describe('Obsolete rows', () => {
    const files = new Set(['receiving.pdf', 'v1.pdf', 'v2.pdf', 'v2b.pdf']);
    const old = (values: Partial<ImportRawRow> = {}) =>
      row({ status: 'Obsolete', title: '', ownerEmail: '', fileName: 'v1.pdf', ...values });

    it('adds older versions to an SOP on another row or in the system', () => {
      const result = checkImportRows(
        [
          old({ versionNo: '1', effectiveDate: '2024-03-01' }),
          row({ status: 'Current' }),
          old({
            level: 'General',
            clientCode: '',
            versionNo: '2',
            effectiveDate: '2025-02-01',
            fileName: 'v2.pdf',
          }),
        ],
        context({
          fileNames: files,
          existingSops: new Map([['WH01-General', sopIn('Yard rules', [1, 3])]]),
        }),
      );
      expect(result.issues).toEqual([]);
      const obsolete = result.planned.filter((p) => p.obsolete);
      expect(obsolete.map((p) => [p.code, p.versionNo, p.title])).toEqual([
        ['WH01-ABC', 1, 'Inbound receiving'],
        ['WH01-General', 2, 'Yard rules'],
      ]);
      expect(result.totals).toMatchObject({ created: 3, unchanged: 0, oldVersions: 2 });
      expect(totalsBalance(result.totals)).toBe(true);
    });

    it('leaves an older version unchanged when the SOP already has it', () => {
      const result = checkImportRows(
        [old({ versionNo: '1', effectiveDate: '2024-03-01' })],
        context({
          fileNames: files,
          existingSops: new Map([['WH01-ABC', sopIn('Inbound receiving', [1, 3])]]),
        }),
      );
      expect(result.totals).toMatchObject({ created: 0, unchanged: 1, rejected: 0 });
    });

    it('rejects an Obsolete row that is not older, has no current version or is incomplete', () => {
      const result = checkImportRows(
        [
          row(),
          old({ versionNo: '3', effectiveDate: '2024-03-01' }),
          old({ versionNo: '2', effectiveDate: '2026-02-01', fileName: 'v2.pdf' }),
          old({ warehouseCode: 'WH02', versionNo: '1', effectiveDate: '2024-03-01' }),
          old({ versionNo: '', effectiveDate: '', fileName: '' }),
          old({ versionNo: '1', effectiveDate: '2024-03-01', fileName: 'v2b.pdf' }),
          old({ versionNo: '1', effectiveDate: '2024-04-01', fileName: 'v2b.pdf' }),
          row({ warehouseCode: 'WH02', status: 'Old' }),
        ],
        context({ fileNames: files }),
      );
      const text = messages(result).join('\n');
      expect(text).toContain('must be older than the current version, 3');
      expect(text).toContain('must have come into use before the current one');
      expect(text).toContain('WH02-ABC has no current version on another row or in the system');
      expect(text).toContain('Version number is empty; an Obsolete row needs it');
      expect(text).toContain('File name is empty; an Obsolete row needs it');
      expect(text).toMatch(/WH01-ABC-V1 is already on row \d+/);
      expect(text).toContain('Write Current or Obsolete');
      expect(result.totals).toMatchObject({ created: 2, rejected: 6, oldVersions: 1 });
      expect(totalsBalance(result.totals)).toBe(true);
    });
  });

  it('reads the level words', () => {
    expect(levelFromText(' client ')).toBe('CLIENT');
    expect(levelFromText('General')).toBe('WAREHOUSE');
    expect(levelFromText('Warehouse')).toBe('WAREHOUSE');
    expect(levelFromText('team')).toBeNull();
  });
});
