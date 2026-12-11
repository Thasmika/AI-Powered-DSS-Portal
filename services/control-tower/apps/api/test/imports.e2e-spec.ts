import type { INestApplication } from '@nestjs/common';
import {
  LocalFileStore,
  readImportWorkbook,
  runImportDryRun,
  writeImportWorkbook,
} from '@dss/server';
import {
  type ImportBatchDetail,
  type ImportColumnKey,
  type ObsoleteListResponse,
  totalsBalance,
} from '@dss/shared';
import type { App } from 'supertest/types.js';
import { createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;
type Row = Partial<Record<ImportColumnKey, string>>;

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const WAREHOUSES = ['WH01', 'WH02', 'WH03', 'WH04', 'WH05', 'WH06'];
const USED = ['WH02', 'WH03', 'WH04', 'WH05', 'WH06'];
const FILES = ['Rehearsal 1.pdf', 'Rehearsal 2.pdf', 'Rehearsal 3.pdf'];

/** An .xlsx file is a zip archive. */
function isZip(body: Buffer): boolean {
  return Buffer.from(body)
    .subarray(0, 4)
    .equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
}

/**
 * 300 made-up rows (A-19): a General SOP at WH02 to WH06, and 59 new clients (IC001 to IC059)
 * each with a client SOP at those five warehouses. WH01 is left alone for the SOP tests.
 */
function rehearsalRows(): Row[] {
  const common = {
    ownerEmail: 'dss.member1@example.com',
    versionNo: '2',
    effectiveDate: '2024-01-15',
  };
  const rows: Row[] = USED.map((warehouseCode) => ({
    ...common,
    warehouseCode,
    level: 'General',
    title: `General warehouse rules ${warehouseCode} (made-up)`,
  }));
  for (let n = 1; n <= 59; n++) {
    const clientCode = `IC${String(n).padStart(3, '0')}`;
    for (const warehouseCode of USED) {
      rows.push({
        ...common,
        warehouseCode,
        level: 'Client',
        clientCode,
        clientName: `Import Client ${n} (made-up)`,
        mbdOwnerEmail: 'mbd.member@example.com',
        title: `Client handling ${clientCode} at ${warehouseCode}`,
        agreementClauseRef: `Clause ${n}.1`,
      });
    }
  }
  FILES.forEach((fileName, i) => (rows[i].fileName = fileName));
  return rows;
}

/**
 * Step 5 "done when" (Decision Log section 11): a 300-row made-up register is checked,
 * committed, reconciled and signed off; running it again creates nothing.
 */
describe('SOP register import (e2e)', () => {
  let app: INestApplication<App>;
  let member: Agent;
  let manager: Agent;
  let ops: Agent;
  let workbook: Buffer;
  let batch: ImportBatchDetail;

  const dryRun = (batchId: number) =>
    runImportDryRun({ prisma: prismaOf(app), store: app.get(LocalFileStore), batchId });

  beforeAll(async () => {
    app = await createTestApp();
    member = await signIn(app, 'dss.member1@example.com');
    manager = await signIn(app, 'dss.manager@example.com');
    ops = await signIn(app, 'ops.supervisor@example.com');
    workbook = await writeImportWorkbook(rehearsalRows(), WAREHOUSES);
  });

  afterAll(async () => {
    const db = prismaOf(app);
    const sops = await db.sop.findMany({
      where: { warehouse: { code: { in: USED } } },
      select: { id: true },
    });
    const sopIds = sops.map((s) => s.id);
    await db.importFile.deleteMany({});
    await db.importBatch.deleteMany({});
    await db.storedFile.deleteMany({ where: { sopId: { in: sopIds } } });
    await db.sop.updateMany({
      where: { id: { in: sopIds } },
      data: { currentActiveVersionId: null },
    });
    await db.sopDraft.deleteMany({ where: { version: { sopId: { in: sopIds } } } });
    await db.sopVersion.deleteMany({ where: { sopId: { in: sopIds } } });
    await db.sop.deleteMany({ where: { id: { in: sopIds } } });
    await db.clientWarehouse.deleteMany({ where: { client: { code: { startsWith: 'IC' } } } });
    await db.client.deleteMany({ where: { code: { startsWith: 'IC' } } });
    await app.close();
  });

  it('gives the template to the DSS team only', async () => {
    const template = await member.get('/api/imports/template').responseType('blob').expect(200);
    expect(template.headers['content-type']).toContain('spreadsheetml');
    expect(template.headers['content-disposition']).toContain('SOP%20import%20template.xlsx');
    expect(isZip(template.body as Buffer)).toBe(true);

    await ops.get('/api/imports/template').expect(403);
    await ops.get('/api/imports').expect(403);
  });

  it('refuses a workbook that is not an .xlsx file', async () => {
    const response = await member
      .upload('/api/imports', {}, PDF, 'register.pdf', 'workbook')
      .expect(400);
    expect(response.body.issues[0].field).toBe('workbook');
  });

  it('done when: the dry run of 300 rows finds no problems', async () => {
    const created = await member
      .upload('/api/imports', {}, workbook, 'Register rehearsal.xlsx', 'workbook')
      .expect(201);
    expect(created.body.status).toBe('DRY_RUN');
    batch = created.body;

    for (const name of FILES) {
      await member.upload(`/api/imports/${batch.id}/files`, {}, PDF, name).expect(201);
    }
    await member
      .upload(`/api/imports/${batch.id}/files`, {}, PDF, FILES[0].toUpperCase())
      .expect(409);

    expect(await dryRun(batch.id)).toBe('VALIDATED');
    const checked = (await member.get(`/api/imports/${batch.id}`).expect(200))
      .body as ImportBatchDetail;
    expect(checked.status).toBe('VALIDATED');
    expect(checked.needsRecheck).toBe(false);
    expect(checked.issueCount).toBe(0);
    expect(checked.dryRun).toMatchObject({
      rowsIn: 300,
      created: 300,
      unchanged: 0,
      rejected: 0,
      newClients: 59,
      newLinks: 295,
      files: 3,
    });
    expect(checked.dryRun!.lines).toHaveLength(10);
    expect(totalsBalance(checked.dryRun!)).toBe(true);
  });

  it('done when: the commit creates 300 Active SOPs and the totals reconcile', async () => {
    const committed = (await member.post(`/api/imports/${batch.id}/commit`).expect(200))
      .body as ImportBatchDetail;
    expect(committed.status).toBe('COMMITTED');
    expect(committed.result).toMatchObject({
      rowsIn: 300,
      created: 300,
      unchanged: 0,
      rejected: 0,
      newClients: 59,
      newLinks: 295,
      files: 3,
    });
    expect(totalsBalance(committed.result!)).toBe(true);
    expect(committed.files.every((f) => f.used)).toBe(true);

    const db = prismaOf(app);
    const general = await db.sop.findUniqueOrThrow({
      where: { code: 'WH02-General' },
      include: { currentActiveVersion: { include: { drafts: true } }, files: true },
    });
    expect(general.currentActiveVersion).toMatchObject({
      code: 'WH02-General-V2',
      documentStatus: 'ACTIVE',
      reason: 'IMPORTED',
    });
    expect(general.currentActiveVersion!.drafts.map((d) => d.code)).toEqual(['WH02-General-V2-D1']);
    expect(general.files).toHaveLength(1);
    expect(general.files[0].storageKey).toMatch(/\/WH02\/.*\/Current\/[^/]*_v2-d1\.pdf$/i);
    expect(await app.get(LocalFileStore).exists(general.files[0].storageKey)).toBe(true);

    const client = await db.client.findUniqueOrThrow({
      where: { code: 'IC007' },
      include: { warehouses: true, mbdOwner: true },
    });
    expect(client.warehouses).toHaveLength(5);
    expect(client.mbdOwner?.email).toBe('mbd.member@example.com');
    expect(await db.sop.count({ where: { warehouse: { code: { in: USED } } } })).toBe(300);

    await member.post(`/api/imports/${batch.id}/commit`).expect(409);
  }, 120_000);

  it('done when: only a DSS Manager signs off', async () => {
    await member.post(`/api/imports/${batch.id}/sign-off`, {}).expect(403);
    const signed = (
      await manager
        .post(`/api/imports/${batch.id}/sign-off`, { note: 'Matches the source register' })
        .expect(200)
    ).body as ImportBatchDetail;
    expect(signed.signedOffBy).toBeTruthy();
    expect(signed.signOffNote).toBe('Matches the source register');
    await manager.post(`/api/imports/${batch.id}/sign-off`, {}).expect(409);

    const actions = (
      await prismaOf(app).auditLog.findMany({
        where: { entityType: 'ImportBatch', entityId: String(batch.id) },
        select: { action: true },
      })
    ).map((a) => a.action);
    for (const action of [
      'IMPORT_UPLOADED',
      'IMPORT_FILE_UPLOADED',
      'IMPORT_CHECKED',
      'IMPORT_COMMITTED',
      'IMPORT_SIGNED_OFF',
    ]) {
      expect(actions).toContain(action);
    }
  });

  it('done when: importing the same workbook again changes nothing', async () => {
    const again = (
      await member
        .upload('/api/imports', {}, workbook, 'Register rehearsal.xlsx', 'workbook')
        .expect(201)
    ).body as ImportBatchDetail;
    expect(await dryRun(again.id)).toBe('VALIDATED');
    const checked = (await member.get(`/api/imports/${again.id}`).expect(200))
      .body as ImportBatchDetail;
    expect(checked.dryRun).toMatchObject({ rowsIn: 300, created: 0, unchanged: 300, rejected: 0 });

    const committed = (await member.post(`/api/imports/${again.id}/commit`).expect(200))
      .body as ImportBatchDetail;
    expect(committed.result).toMatchObject({ created: 0, unchanged: 300, newClients: 0 });
    expect(await prismaOf(app).sop.count({ where: { warehouse: { code: { in: USED } } } })).toBe(
      300,
    );
  }, 120_000);

  it('adds an older version as Obsolete and lists it in the Obsolete SOPs library', async () => {
    const old = await writeImportWorkbook(
      [
        {
          status: 'Obsolete',
          warehouseCode: 'WH02',
          level: 'General',
          versionNo: '1',
          effectiveDate: '2023-03-01',
          fileName: 'General rules old.pdf',
        },
      ],
      WAREHOUSES,
    );
    const created = (
      await member.upload('/api/imports', {}, old, 'Old versions.xlsx', 'workbook').expect(201)
    ).body as ImportBatchDetail;
    await member
      .upload(`/api/imports/${created.id}/files`, {}, PDF, 'General rules old.pdf')
      .expect(201);
    expect(await dryRun(created.id)).toBe('VALIDATED');
    const committed = (await member.post(`/api/imports/${created.id}/commit`).expect(200))
      .body as ImportBatchDetail;
    expect(committed.result).toMatchObject({ rowsIn: 1, created: 1, rejected: 0, oldVersions: 1 });

    const db = prismaOf(app);
    const version = await db.sopVersion.findUniqueOrThrow({
      where: { code: 'WH02-General-V1' },
      include: { files: true, sop: { select: { currentActiveVersion: true } } },
    });
    expect(version).toMatchObject({ documentStatus: 'OBSOLETE', reason: 'IMPORTED' });
    expect(version.sop.currentActiveVersion?.code).toBe('WH02-General-V2');
    expect(version.files).toHaveLength(1);
    expect(version.files[0]).toMatchObject({ kind: 'SOP_DOCUMENT', isArchived: true });
    expect(version.files[0].storageKey).toMatch(/\/WH02\/.*\/Obsolete\/[^/]*_v1-d1/i);
    expect(await app.get(LocalFileStore).exists(version.files[0].storageKey)).toBe(true);

    const library = (
      await member.get('/api/sops/obsolete').query({ search: 'WH02-General' }).expect(200)
    ).body as ObsoleteListResponse;
    expect(library.total).toBe(1);
    expect(library.items[0]).toMatchObject({
      code: 'WH02-General-V1',
      source: 'IMPORTED',
      obsoleteSince: new Date('2024-01-15T00:00:00+05:30').toISOString(),
      document: { originalName: 'General rules old.pdf' },
    });
    await member.get('/api/sops/obsolete').query({ sort: 'code' }).expect(400);

    const again = (
      await member.upload('/api/imports', {}, old, 'Old versions.xlsx', 'workbook').expect(201)
    ).body as ImportBatchDetail;
    await member
      .upload(`/api/imports/${again.id}/files`, {}, PDF, 'General rules old.pdf')
      .expect(201);
    expect(await dryRun(again.id)).toBe('VALIDATED');
    const checked = (await member.get(`/api/imports/${again.id}`).expect(200))
      .body as ImportBatchDetail;
    expect(checked.dryRun).toMatchObject({ created: 0, unchanged: 1 });
  });

  it('lists every problem, gives the error report, and asks for a new check after files change', async () => {
    const bad = await writeImportWorkbook(
      [
        {
          warehouseCode: 'WH99',
          level: 'General',
          title: 'Unknown warehouse',
          ownerEmail: 'dss.member1@example.com',
          versionNo: '1',
          effectiveDate: '2024-01-01',
        },
        {
          warehouseCode: 'WH03',
          level: 'Client',
          clientCode: 'IC900',
          title: 'No client name',
          ownerEmail: 'dss.member1@example.com',
          versionNo: '1',
          effectiveDate: '2024-01-01',
        },
        {
          warehouseCode: 'WH04',
          level: 'Client',
          clientCode: 'IC901',
          clientName: 'Future (made-up)',
          title: 'Future date',
          ownerEmail: 'dss.member1@example.com',
          versionNo: '1',
          effectiveDate: '2999-01-01',
        },
        {
          warehouseCode: 'WH05',
          level: 'Client',
          clientCode: 'IC902',
          clientName: 'Missing file (made-up)',
          title: 'Missing file',
          ownerEmail: 'ops.supervisor@example.com',
          versionNo: '1',
          effectiveDate: '2024-01-01',
          fileName: 'Not uploaded.pdf',
        },
      ],
      WAREHOUSES,
    );
    const created = (
      await member.upload('/api/imports', {}, bad, 'Bad rows.xlsx', 'workbook').expect(201)
    ).body as ImportBatchDetail;
    await member.get(`/api/imports/${created.id}/error-report`).expect(404);
    expect(await dryRun(created.id)).toBe('VALIDATED');

    const checked = (await member.get(`/api/imports/${created.id}`).expect(200))
      .body as ImportBatchDetail;
    expect(checked.dryRun).toMatchObject({ rowsIn: 4, created: 0, rejected: 4 });
    const columns = checked.issues.map((i) => `${i.rowNumber}:${i.column}`);
    expect(columns).toEqual(
      expect.arrayContaining([
        '2:warehouseCode',
        '3:clientName',
        '4:effectiveDate',
        '5:ownerEmail',
        '5:fileName',
      ]),
    );

    const report = await member
      .get(`/api/imports/${created.id}/error-report`)
      .responseType('blob')
      .expect(200);
    expect(report.headers['content-disposition']).toContain(`error%20report%20${created.id}.xlsx`);
    expect(isZip(report.body as Buffer)).toBe(true);

    await member
      .upload(`/api/imports/${created.id}/files`, {}, PDF, 'Not uploaded.pdf')
      .expect(201);
    const stale = (await member.get(`/api/imports/${created.id}`).expect(200))
      .body as ImportBatchDetail;
    expect(stale.needsRecheck).toBe(true);
    await member.post(`/api/imports/${created.id}/commit`).expect(409);
    const recheck = await member.post(`/api/imports/${created.id}/dry-run`).expect(200);
    expect(recheck.body.status).toBe('DRY_RUN');
    await member.post(`/api/imports/${created.id}/dry-run`).expect(409);

    expect(await dryRun(created.id)).toBe('VALIDATED');
    const after = (await member.get(`/api/imports/${created.id}`).expect(200))
      .body as ImportBatchDetail;
    expect(after.issues.some((i) => i.column === 'fileName')).toBe(false);
  });

  it('marks a workbook that cannot be read as failed', async () => {
    const empty = await writeImportWorkbook([], WAREHOUSES);
    await expect(readImportWorkbook(empty)).rejects.toThrow();
    const created = (
      await member.upload('/api/imports', {}, empty, 'Empty.xlsx', 'workbook').expect(201)
    ).body as ImportBatchDetail;
    expect(await dryRun(created.id)).toBe('FAILED');
    const failed = (await member.get(`/api/imports/${created.id}`).expect(200))
      .body as ImportBatchDetail;
    expect(failed.status).toBe('FAILED');
    expect(failed.failureReason).toBeTruthy();
    await member.post(`/api/imports/${created.id}/commit`).expect(409);
  });
});
