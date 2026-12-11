import { describe, expect, it, vi } from 'vitest';
import { archiveFiles } from './archive-files.js';
import type { JobContext } from './context.js';

const version = {
  id: 9,
  sopId: 3,
  code: 'WH01-SCA-V2',
  documentStatus: 'ACTIVE',
  sop: { title: 'Inbound', warehouse: { code: 'WH01' }, client: { name: 'Sample Client A' } },
  drafts: [{ id: 42 }],
};

function contextFor(options: { status?: string; exists?: boolean } = {}) {
  const findMany = vi.fn((_args: unknown) =>
    Promise.resolve([
      {
        id: 7,
        storageKey: 'SOP Library/WH01/Sample Client A/Current/Inbound_v1-d2.pdf',
        originalName: 'inbound.pdf',
        version: { versionNo: 1 },
        draft: { draftNo: 2 },
      },
    ]),
  );
  const update = vi.fn((args: unknown) => args);
  const audit = vi.fn((args: unknown) => args);
  const archive = vi.fn((_from: string, to: string) => Promise.resolve(to));
  const context = {
    prisma: {
      sopVersion: {
        findUnique: vi.fn(() =>
          Promise.resolve({ ...version, documentStatus: options.status ?? 'ACTIVE' }),
        ),
      },
      storedFile: { findMany, update },
      auditLog: { create: audit },
      $transaction: vi.fn(() => Promise.resolve([])),
    },
    fileStore: { exists: () => Promise.resolve(options.exists ?? true), archive },
  } as unknown as JobContext;
  return { context, findMany, update, audit, archive };
}

describe('archiveFiles', () => {
  it('moves every older SOP document to Obsolete, keeping the final draft', async () => {
    const { context, findMany, update, audit, archive } = contextFor();
    await archiveFiles({ versionId: 9 }, context);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sopId: 3,
          kind: 'SOP_DOCUMENT',
          isArchived: false,
          NOT: { draftId: 42 },
        }),
      }),
    );
    expect(archive).toHaveBeenCalledWith(
      'SOP Library/WH01/Sample Client A/Current/Inbound_v1-d2.pdf',
      expect.stringMatching(
        /^SOP Library\/WH01\/Sample Client A\/Obsolete\/Inbound_v1-d2_\d{4}-\d{2}-\d{2}\.pdf$/,
      ),
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ isArchived: true }) }),
    );
    expect(audit).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'FILE_ARCHIVED', entityId: '3' }),
    });
  });

  it('does nothing for a version that is not Active', async () => {
    const { context, archive } = contextFor({ status: 'CANCELLED' });
    await archiveFiles({ versionId: 9 }, context);
    expect(archive).not.toHaveBeenCalled();
  });

  it('skips a file missing from the disk instead of failing the others', async () => {
    const { context, archive, update } = contextFor({ exists: false });
    await archiveFiles({ versionId: 9 }, context);
    expect(archive).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
