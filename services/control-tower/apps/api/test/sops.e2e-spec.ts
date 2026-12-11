import type { INestApplication } from '@nestjs/common';
import { LocalFileStore } from '@dss/server';
import type { App } from 'supertest/types.js';
import { createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const XLSX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(60, 1)]);
const PROGRAM = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(60, 0)]);

/**
 * Step 4 "done when" (Decision Log section 11): an SOP is registered with V1 and D1,
 * a document is uploaded, checked and downloaded, and the register filters and
 * scopes work. One SOP per client per warehouse plus one General SOP (A-32).
 */
describe('SOP library (e2e)', () => {
  let app: INestApplication<App>;
  let admin: Agent;
  let ids: { WH01: number; WH02: number; SCA: number; SCB: number; owner: number; mbd: number };
  let sca: { id: number; code: string };
  let general: { id: number; code: string };
  let documentId: number;

  beforeAll(async () => {
    app = await createTestApp();
    const db = prismaOf(app);
    const warehouses = await db.warehouse.findMany({ where: { code: { in: ['WH01', 'WH02'] } } });
    const clients = await db.client.findMany({ where: { code: { in: ['SCA', 'SCB'] } } });
    const users = await db.user.findMany({
      where: { email: { in: ['dss.member1@example.com', 'mbd.member@example.com'] } },
    });
    const byCode = (list: { code: string; id: number }[], code: string) =>
      list.find((row) => row.code === code)!.id;
    ids = {
      WH01: byCode(warehouses, 'WH01'),
      WH02: byCode(warehouses, 'WH02'),
      SCA: byCode(clients, 'SCA'),
      SCB: byCode(clients, 'SCB'),
      owner: users.find((u) => u.email === 'dss.member1@example.com')!.id,
      mbd: users.find((u) => u.email === 'mbd.member@example.com')!.id,
    };
    admin = await signIn(app, 'dss.manager@example.com');
  });

  afterAll(async () => {
    await app.close();
  });

  it('done when: registers WH01-SCA with version 1 and draft 1', async () => {
    const created = await admin
      .post('/api/sops', {
        level: 'CLIENT',
        warehouseId: ids.WH01,
        clientId: ids.SCA,
        title: 'Inbound receiving (made-up)',
        ownerUserId: ids.owner,
        agreementClauseRef: 'Clause 4.2',
      })
      .expect(201);
    expect(created.body.code).toBe('WH01-SCA');
    expect(created.body.openVersion).toEqual({
      code: 'WH01-SCA-V1',
      versionNo: 1,
      documentStatus: 'DRAFT',
    });
    expect(created.body.activeVersion).toBeNull();
    expect(created.body.versions[0].reason).toBe('NEW_SOP');
    expect(created.body.versions[0].drafts.map((d: { code: string }) => d.code)).toEqual([
      'WH01-SCA-V1-D1',
    ]);
    sca = created.body;
  });

  it('allows one SOP per client and warehouse, and one General SOP per warehouse', async () => {
    const again = { level: 'CLIENT', warehouseId: ids.WH01, clientId: ids.SCA, title: 'Again' };
    await admin.post('/api/sops', { ...again, ownerUserId: ids.owner }).expect(409);

    const notLinked = await admin
      .post('/api/sops', { ...again, clientId: ids.SCB, ownerUserId: ids.owner })
      .expect(400);
    expect(notLinked.body.issues[0].field).toBe('clientId');

    const mbdOwner = await admin
      .post('/api/sops', { ...again, warehouseId: ids.WH02, ownerUserId: ids.mbd })
      .expect(400);
    expect(mbdOwner.body.issues[0].field).toBe('ownerUserId');

    await admin
      .post('/api/sops', {
        level: 'WAREHOUSE',
        warehouseId: ids.WH01,
        clientId: ids.SCA,
        title: 'X',
        ownerUserId: ids.owner,
      })
      .expect(400);

    const created = await admin
      .post('/api/sops', {
        level: 'WAREHOUSE',
        warehouseId: ids.WH01,
        title: 'Warehouse safety (made-up)',
        ownerUserId: ids.owner,
      })
      .expect(201);
    expect(created.body.code).toBe('WH01-General');
    expect(created.body.client).toBeNull();
    general = created.body;
    await admin
      .post('/api/sops', {
        level: 'WAREHOUSE',
        warehouseId: ids.WH01,
        title: 'Second',
        ownerUserId: ids.owner,
      })
      .expect(409);
  });

  it('done when: uploads an SOP document to the current draft and queues the virus check', async () => {
    const uploaded = await admin
      .upload(`/api/sops/${sca.id}/files`, { kind: 'SOP_DOCUMENT' }, PDF, 'Receiving.pdf')
      .expect(201);
    expect(uploaded.body).toMatchObject({
      kind: 'SOP_DOCUMENT',
      originalName: 'Receiving.pdf',
      scanStatus: 'PENDING',
      draftCode: 'WH01-SCA-V1-D1',
      versionCode: 'WH01-SCA-V1',
    });
    documentId = uploaded.body.id;

    const db = prismaOf(app);
    const name = async (email: string) =>
      (await db.user.findUniqueOrThrow({ where: { email } })).fullName;
    const clients = await admin.get('/api/clients?search=SCA').expect(200);
    expect(clients.body.items[0].dssAssignment).toMatchObject({
      owners: [await name('dss.member1@example.com')],
      lastEditedBy: await name('dss.manager@example.com'),
    });

    const row = await db.storedFile.findUniqueOrThrow({ where: { id: documentId } });
    expect(row.storageKey).toMatch(
      /^SOP Library\/WH01\/.+\/Current\/Inbound receiving \(made-up\)_v1-d1\.pdf$/,
    );
    expect(row.sha256).toHaveLength(64);
    expect(await app.get(LocalFileStore).exists(row.storageKey)).toBe(true);

    const jobs = await db.job.findMany({ where: { type: 'files.scan' } });
    expect(jobs.map((j) => j.payload)).toContainEqual({ fileId: documentId });
  });

  it('refuses programs, disguised files, wrong types and files over the size limit', async () => {
    const url = `/api/sops/${sca.id}/files`;
    const exe = await admin.upload(url, { kind: 'REFERENCE' }, PROGRAM, 'tool.exe').expect(400);
    expect(exe.body.issues[0].field).toBe('file');
    await admin.upload(url, { kind: 'REFERENCE' }, PROGRAM, 'looks-fine.pdf').expect(400);
    await admin.upload(url, { kind: 'SOP_DOCUMENT' }, XLSX, 'sheet.xlsx').expect(400);
    await admin.upload(url, { kind: 'SOP_DOCUMENT' }, XLSX, 'fake.pdf').expect(400);
    await admin.upload(url, { kind: 'EVIDENCE' }, PDF, 'evidence.pdf').expect(400);
    await admin.post(url).expect(400);

    const reference = await admin
      .upload(url, { kind: 'REFERENCE' }, XLSX, 'Rates.xlsx')
      .expect(201);
    expect(reference.body.draftCode).toBeNull();

    await admin.patch('/api/settings/files.maxSizeMb', { value: 1 }).expect(200);
    try {
      const big = Buffer.concat([PDF, Buffer.alloc(1024 * 1024 + 1, 32)]);
      const tooBig = await admin.upload(url, { kind: 'SOP_DOCUMENT' }, big, 'big.pdf').expect(400);
      expect(tooBig.body.message).toBe('The file is larger than 1 MB');
    } finally {
      await admin.patch('/api/settings/files.maxSizeMb', { value: 25 }).expect(200);
    }
  });

  it('done when: blocks downloads until the virus check passes, then audits each download', async () => {
    const url = `/api/sops/${sca.id}/files/${documentId}/download`;
    await admin.get(url).expect(409);

    const db = prismaOf(app);
    await db.storedFile.update({ where: { id: documentId }, data: { scanStatus: 'INFECTED' } });
    await admin.get(url).expect(409);
    await db.storedFile.update({ where: { id: documentId }, data: { scanStatus: 'SKIPPED' } });

    const download = await admin.get(url).responseType('blob').expect(200);
    expect(download.headers['content-disposition']).toContain('Receiving.pdf');
    expect(Buffer.from(download.body as Buffer).equals(PDF)).toBe(true);
    await admin.get(`/api/sops/${general.id}/files/${documentId}/download`).expect(404);

    const view = await admin
      .get(`/api/sops/${sca.id}/files/${documentId}/view`)
      .responseType('blob')
      .expect(200);
    expect(view.headers['content-disposition']).toMatch(/^inline;/);
    expect(view.headers['content-type']).toContain('application/pdf');

    const detail = await admin.get(`/api/sops/${sca.id}`).expect(200);
    const actions = detail.body.history.map((h: { action: string }) => h.action);
    expect(actions).toEqual(
      expect.arrayContaining(['SOP_CREATED', 'FILE_UPLOADED', 'FILE_DOWNLOADED', 'FILE_VIEWED']),
    );
    expect(detail.body.files).toHaveLength(2);
  });

  it('searches and filters the register', async () => {
    const codes = async (query: string) =>
      (await admin.get(`/api/sops?${query}`).expect(200)).body.items.map(
        (s: { code: string }) => s.code,
      );
    expect(await codes('')).toEqual(['WH01-General', 'WH01-SCA']);
    expect(await codes('search=receiving')).toEqual(['WH01-SCA']);
    expect(await codes('level=WAREHOUSE')).toEqual(['WH01-General']);
    expect(await codes(`clientId=${ids.SCA}`)).toEqual(['WH01-SCA']);
    expect(await codes(`warehouseId=${ids.WH02}`)).toEqual([]);
    expect(await codes('documentStatus=DRAFT&sort=updated&order=desc')).toEqual([
      'WH01-SCA',
      'WH01-General',
    ]);
    expect(await codes('documentStatus=ACTIVE')).toEqual([]);
    expect(await codes('updatedFrom=2020-01-01&updatedTo=2020-12-31')).toEqual([]);
    await admin.get('/api/sops?updatedFrom=yesterday').expect(400);
  });

  it('changes the title and owner, and audits it', async () => {
    await admin.patch(`/api/sops/${general.id}`, { ownerUserId: ids.mbd }).expect(400);
    const changed = await admin
      .patch(`/api/sops/${general.id}`, { title: 'Warehouse safety rules (made-up)' })
      .expect(200);
    expect(changed.body.title).toBe('Warehouse safety rules (made-up)');
    expect(changed.body.history[0].action).toBe('SOP_UPDATED');
  });

  describe('SOP scope', () => {
    it('an OPS supervisor sees the SOPs of their warehouse but cannot change them', async () => {
      const ops = await signIn(app, 'ops.supervisor@example.com');
      const list = await ops.get('/api/sops').expect(200);
      expect(list.body.total).toBe(2);
      await ops
        .post('/api/sops', {
          level: 'WAREHOUSE',
          warehouseId: ids.WH01,
          title: 'No',
          ownerUserId: ids.owner,
        })
        .expect(403);
    });

    it('a Site Head of another warehouse gets 404', async () => {
      const head = await signIn(app, 'sitehead.wh02@example.com');
      expect((await head.get('/api/sops').expect(200)).body.total).toBe(0);
      await head.get(`/api/sops/${sca.id}`).expect(404);
      await head.get(`/api/sops/${sca.id}/files/${documentId}/download`).expect(404);
    });

    it('an MBD member sees their own client SOPs and the General SOPs where those clients are served', async () => {
      const mbd = await signIn(app, 'mbd.member@example.com');
      const list = await mbd.get('/api/sops').expect(200);
      expect(list.body.items.map((s: { code: string }) => s.code)).toEqual([
        'WH01-General',
        'WH01-SCA',
      ]);
      await mbd.get(`/api/sops/${general.id}`).expect(200);
      await mbd.patch(`/api/sops/${general.id}`, { title: 'No' }).expect(403);

      const db = prismaOf(app);
      const link = { clientId: ids.SCA, warehouseId: ids.WH01 };
      await db.clientWarehouse.update({
        where: { clientId_warehouseId: link },
        data: { isActive: false },
      });
      try {
        await mbd.get(`/api/sops/${general.id}`).expect(404);
      } finally {
        await db.clientWarehouse.update({
          where: { clientId_warehouseId: link },
          data: { isActive: true },
        });
      }
    });

    it('a reviewer sees no SOPs until nominated (Step 7)', async () => {
      const reviewer = await signIn(app, 'reviewer@example.com');
      expect((await reviewer.get('/api/sops').expect(200)).body.total).toBe(0);
    });
  });
});
