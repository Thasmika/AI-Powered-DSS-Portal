import type { INestApplication } from '@nestjs/common';
import { LocalFileStore, sha256Of } from '@dss/server';
import {
  type FilePurgePreview,
  type FilePurgeView,
  type SopDetail,
  sopScopeKey,
} from '@dss/shared';
import type { App } from 'supertest/types.js';
import { createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const CODE = 'WH06-General';
/** Made-up dates long before any other test's versions, so only this SOP is in the backup. */
const BEFORE = '2001-07-01';

/** B-07: backup, then delete, the files of old obsolete versions. Records and audit stay. */
describe('Backup then delete of old obsolete files (e2e)', () => {
  let app: INestApplication<App>;
  let manager: Agent;
  let member: Agent;
  let sopId: number;
  let oldFiles: { id: number; storageKey: string }[];
  let currentFile: { id: number; storageKey: string };

  beforeAll(async () => {
    app = await createTestApp();
    manager = await signIn(app, 'dss.manager@example.com');
    member = await signIn(app, 'dss.member1@example.com');
    const db = prismaOf(app);
    const store = app.get(LocalFileStore);
    const warehouse = await db.warehouse.findUniqueOrThrow({ where: { code: 'WH06' } });
    const owner = await db.user.findUniqueOrThrow({ where: { email: 'dss.member1@example.com' } });

    const sop = await db.sop.create({
      data: {
        code: CODE,
        scopeKey: sopScopeKey(warehouse.id, null),
        level: 'WAREHOUSE',
        warehouseId: warehouse.id,
        title: 'Retention test rules (made-up)',
        ownerUserId: owner.id,
        createdById: owner.id,
      },
    });
    sopId = sop.id;
    const version = (versionNo: number, status: 'OBSOLETE' | 'ACTIVE', effectiveAt: string) =>
      db.sopVersion.create({
        data: {
          sopId,
          versionNo,
          code: `${CODE}-V${versionNo}`,
          documentStatus: status,
          reason: 'IMPORTED',
          effectiveAt: new Date(`${effectiveAt}T00:00:00+05:30`),
          activeKey: status === 'ACTIVE' ? sopId : null,
          createdById: owner.id,
          drafts: {
            create: { draftNo: 1, code: `${CODE}-V${versionNo}-D1`, createdById: owner.id },
          },
        },
        include: { drafts: true },
      });
    const v1 = await version(1, 'OBSOLETE', '2000-01-10');
    const v2 = await version(2, 'ACTIVE', '2001-06-01');
    await db.sop.update({ where: { id: sopId }, data: { currentActiveVersionId: v2.id } });

    const file = async (
      name: string,
      kind: 'SOP_DOCUMENT' | 'REFERENCE',
      link: { versionId?: number; draftId?: number },
    ) => {
      const storageKey = await store.save(`Retention test/${name}`, PDF);
      return db.storedFile.create({
        data: {
          storageKey,
          originalName: name,
          mimeType: 'application/pdf',
          sizeBytes: PDF.length,
          sha256: sha256Of(PDF),
          kind,
          scanStatus: 'CLEAN',
          isArchived: kind === 'SOP_DOCUMENT',
          sopId,
          uploadedById: owner.id,
          ...link,
        },
      });
    };
    oldFiles = [
      await file('Old rules v1.pdf', 'SOP_DOCUMENT', {
        versionId: v1.id,
        draftId: v1.drafts[0].id,
      }),
      await file('Old reference.pdf', 'REFERENCE', { draftId: v1.drafts[0].id }),
    ];
    currentFile = await file('Current rules v2.pdf', 'SOP_DOCUMENT', { versionId: v2.id });
  });

  afterAll(async () => {
    const db = prismaOf(app);
    await db.filePurgeItem.deleteMany({ where: { storedFile: { sopId } } });
    await db.filePurge.deleteMany({ where: { items: { none: {} } } });
    await db.storedFile.deleteMany({ where: { sopId } });
    await db.sop.update({ where: { id: sopId }, data: { currentActiveVersionId: null } });
    await db.sopDraft.deleteMany({ where: { version: { sopId } } });
    await db.sopVersion.deleteMany({ where: { sopId } });
    await db.sop.delete({ where: { id: sopId } });
    await app.close();
  });

  it('is only for the Admin and the DSS Manager', async () => {
    await member.get('/api/retention/purges').expect(403);
    await member.get(`/api/retention/preview?before=${BEFORE}`).expect(403);
  });

  it('previews the files of versions obsolete before the day, and refuses a future day', async () => {
    await manager.get('/api/retention/preview?before=2999-01-01').expect(400);
    const preview = (await manager.get(`/api/retention/preview?before=${BEFORE}`).expect(200))
      .body as FilePurgePreview;
    expect(preview).toEqual({
      before: BEFORE,
      versionCount: 1,
      fileCount: 2,
      totalBytes: 2 * PDF.length,
    });
    const earlier = (await manager.get('/api/retention/preview?before=2001-05-01').expect(200))
      .body as FilePurgePreview;
    expect(earlier.fileCount).toBe(0);
    await manager.post('/api/retention/purges', { before: '2001-05-01' }).expect(409);
  });

  it('deletes only after the backup is downloaded, and keeps every record', async () => {
    const purge = (await manager.post('/api/retention/purges', { before: BEFORE }).expect(201))
      .body as FilePurgeView;
    expect(purge).toMatchObject({ status: 'READY', fileCount: 2 });
    const confirmed = { backupNote: 'Backup drive (made-up)', confirm: true };
    await manager.post(`/api/retention/purges/${purge.id}/delete`, confirmed).expect(409);

    const zip = await manager
      .get(`/api/retention/purges/${purge.id}/backup`)
      .responseType('blob')
      .expect(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    const body = zip.body as Buffer;
    expect(body.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    const text = body.toString('latin1');
    expect(text).toContain('manifest.csv');
    expect(text).toContain(`${CODE}/${CODE}-V1/${oldFiles[0].id} - Old rules v1.pdf`);
    expect(text).toContain(`${CODE}/${CODE}-V1/${oldFiles[1].id} - Old reference.pdf`);
    expect(text).not.toContain('Current rules v2.pdf');

    // The download is marked just after the last byte is sent, so ask until it shows.
    await vi.waitFor(
      async () => {
        const listed = (await manager.get('/api/retention/purges').expect(200))
          .body as FilePurgeView[];
        expect(listed.find((p) => p.id === purge.id)?.status).toBe('DOWNLOADED');
      },
      { timeout: 5000, interval: 100 },
    );

    await manager
      .post(`/api/retention/purges/${purge.id}/delete`, { backupNote: 'Drive' })
      .expect(400);
    const done = (
      await manager.post(`/api/retention/purges/${purge.id}/delete`, confirmed).expect(200)
    ).body as FilePurgeView;
    expect(done).toMatchObject({ status: 'DELETED', backupNote: 'Backup drive (made-up)' });

    const db = prismaOf(app);
    const store = app.get(LocalFileStore);
    for (const file of oldFiles) {
      expect(await store.exists(file.storageKey)).toBe(false);
      await manager.get(`/api/sops/${sopId}/files/${file.id}/download`).expect(410);
    }
    expect(await store.exists(currentFile.storageKey)).toBe(true);
    expect(await db.storedFile.count({ where: { sopId } })).toBe(3);
    expect(await db.sopVersion.count({ where: { sopId } })).toBe(2);

    const detail = (await manager.get(`/api/sops/${sopId}`).expect(200)).body as SopDetail;
    const purged = detail.files.filter((f) => f.purgedAt !== null).map((f) => f.id);
    expect(purged.sort((a, b) => a - b)).toEqual(oldFiles.map((f) => f.id).sort((a, b) => a - b));
    expect(detail.history.map((h) => h.action)).toContain('FILE_PURGE_FILES_DELETED');

    const actions = (
      await db.auditLog.findMany({
        where: { entityType: 'FilePurge', entityId: String(purge.id) },
        select: { action: true },
      })
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'FILE_PURGE_PREPARED',
        'FILE_PURGE_BACKUP_DOWNLOADED',
        'FILE_PURGE_FILES_DELETED',
      ]),
    );

    await manager.post(`/api/retention/purges/${purge.id}/delete`, confirmed).expect(409);
    await manager.post(`/api/retention/purges/${purge.id}/cancel`, {}).expect(409);
    const after = (await manager.get(`/api/retention/preview?before=${BEFORE}`).expect(200))
      .body as FilePurgePreview;
    expect(after.fileCount).toBe(0);
  });
});
