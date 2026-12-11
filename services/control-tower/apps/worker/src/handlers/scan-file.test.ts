import { describe, expect, it, vi } from 'vitest';
import type { JobContext } from './context.js';
import { scanFile } from './scan-file.js';

function contextFor(
  file: { scanStatus: string } | null,
  scan: () => Promise<{ status: 'CLEAN' | 'INFECTED' | 'SKIPPED'; detail: string }>,
) {
  const update = vi.fn((args: unknown) => args);
  const audit = vi.fn((args: unknown) => args);
  const context = {
    prisma: {
      storedFile: {
        findUnique: vi.fn(() =>
          Promise.resolve(
            file && { id: 7, sopId: 3, storageKey: 'a/b.pdf', originalName: 'b.pdf', ...file },
          ),
        ),
        update,
      },
      auditLog: { create: audit },
      $transaction: vi.fn(() => Promise.resolve([])),
    },
    fileStore: {
      exists: () => Promise.resolve(true),
      absolutePath: (key: string) => `C:/store/${key}`,
    },
    scanner: { kind: 'defender', scan: vi.fn(scan) },
  } as unknown as JobContext;
  return { context, update, audit };
}

describe('scanFile', () => {
  it('records the result and an audit row for the SOP', async () => {
    const { context, update, audit } = contextFor({ scanStatus: 'PENDING' }, () =>
      Promise.resolve({ status: 'INFECTED', detail: 'Threat found' }),
    );
    await scanFile({ fileId: 7 }, context);
    expect(context.scanner.scan).toHaveBeenCalledWith('C:/store/a/b.pdf');
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7 },
        data: expect.objectContaining({ scanStatus: 'INFECTED', scanDetail: 'Threat found' }),
      }),
    );
    expect(audit).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'FILE_SCANNED', entityType: 'Sop', entityId: '3' }),
    });
  });

  it('skips files that were already checked', async () => {
    const { context } = contextFor({ scanStatus: 'CLEAN' }, () =>
      Promise.resolve({ status: 'CLEAN', detail: '' }),
    );
    await scanFile({ fileId: 7 }, context);
    expect(context.scanner.scan).not.toHaveBeenCalled();
  });

  it('throws when the scanner fails, so the job is tried again', async () => {
    const { context, update } = contextFor({ scanStatus: 'PENDING' }, () =>
      Promise.reject(new Error('scanner down')),
    );
    await expect(scanFile({ fileId: 7 }, context)).rejects.toThrow('scanner down');
    expect(update).not.toHaveBeenCalled();
  });
});
