import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  currentDocumentName,
  evidenceKey,
  fileStoreRootFrom,
  LocalFileStore,
  obsoleteDocumentName,
  safeSegment,
  sopFolder,
} from './file-store.js';

describe('folder layout (BRS 5.9)', () => {
  it('puts General SOPs under _WH-Level SOPs and client SOPs under the client name', () => {
    expect(sopFolder({ warehouseCode: 'WH01', clientName: null }, 'Current')).toBe(
      'SOP Library/WH01/_WH-Level SOPs/Current',
    );
    expect(sopFolder({ warehouseCode: 'WH01', clientName: 'Sample Client A' }, 'Obsolete')).toBe(
      'SOP Library/WH01/Sample Client A/Obsolete',
    );
  });

  it('names documents by title, version and draft', () => {
    const name = { title: 'Inbound receiving', versionNo: 2, draftNo: 3, extension: 'pdf' };
    expect(currentDocumentName(name)).toBe('Inbound receiving_v2-d3.pdf');
    expect(obsoleteDocumentName(name, '2027-01-15')).toBe('Inbound receiving_v2-d3_2027-01-15.pdf');
    expect(evidenceKey({ warehouseCode: 'WH02', clientName: 'X' }, 'Inbound', 1, 'mail.msg')).toBe(
      'SOP Library/WH02/X/Evidence/Inbound_v1/mail.msg',
    );
  });

  it('makes names safe for Windows folders', () => {
    expect(safeSegment('A/B: "C" <D>?')).toBe('A_B_ _C_ _D__');
    expect(safeSegment('..\\..\\secret')).toBe('_.._secret');
    expect(safeSegment('CON')).toBe('_CON');
    expect(safeSegment('   ')).toBe('_');
    expect(safeSegment('x'.repeat(200))).toHaveLength(80);
  });
});

describe('fileStoreRootFrom', () => {
  it('needs a folder in production and defaults elsewhere', () => {
    expect(() => fileStoreRootFrom('', 'production', 'x')).toThrow(/required in production/);
    expect(fileStoreRootFrom(undefined, 'development', 'storage/files')).toBe(
      path.resolve('storage/files'),
    );
  });
});

describe('LocalFileStore', () => {
  let root: string;
  let store: LocalFileStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'dss-store-'));
    store = new LocalFileStore(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('saves a file and never overwrites an existing one', async () => {
    const key = 'SOP Library/WH01/Current/a.pdf';
    expect(await store.save(key, Buffer.from('one'))).toBe(key);
    expect(await store.save(key, Buffer.from('two'))).toBe('SOP Library/WH01/Current/a (2).pdf');
    expect(await readFile(store.absolutePath(key), 'utf8')).toBe('one');
  });

  it('refuses keys that leave the root folder', () => {
    expect(() => store.absolutePath('../outside.txt')).toThrow(/outside the file store/);
    expect(() => store.absolutePath('a/../../outside.txt')).toThrow(/outside the file store/);
  });

  it('archives by moving the file and making it read-only', async () => {
    const key = await store.save('SOP Library/WH01/X/Current/a_v1-d1.pdf', Buffer.from('pdf'));
    const archived = await store.archive(key, 'SOP Library/WH01/X/Obsolete/a_v1-d1_2027-01-15.pdf');
    expect(await store.exists(key)).toBe(false);
    const info = await stat(store.absolutePath(archived));
    expect(info.mode & 0o222).toBe(0);
  });

  it('moves a file without replacing one at the target, and reads it whole', async () => {
    await store.save('Current/a.pdf', Buffer.from('kept'));
    const staged = await store.save('Imports/Batch 1/Files/a.pdf', Buffer.from('moved'));
    expect(await store.move(staged, 'Current/a.pdf')).toBe('Current/a (2).pdf');
    expect(await store.exists(staged)).toBe(false);
    expect((await store.readAll('Current/a.pdf')).toString()).toBe('kept');
    expect((await store.readAll('Current/a (2).pdf')).toString()).toBe('moved');
  });
});
