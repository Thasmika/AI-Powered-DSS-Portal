import { describe, expect, it } from 'vitest';
import {
  createSopRequestSchema,
  draftCode,
  isOpenStatus,
  sopCode,
  sopScopeKey,
  versionCode,
} from './sop.js';

describe('SOP IDs (A-01)', () => {
  it('builds client and General SOP IDs with versions and drafts', () => {
    expect(sopCode('WH01', 'ABC')).toBe('WH01-ABC');
    expect(sopCode('WH01', null)).toBe('WH01-General');
    expect(versionCode('WH01-ABC', 2)).toBe('WH01-ABC-V2');
    expect(draftCode('WH01-ABC', 2, 3)).toBe('WH01-ABC-V2-D3');
  });

  it('gives each client and warehouse one slot, and each warehouse one General slot (A-32)', () => {
    expect(sopScopeKey(1, 7)).toBe('1:7');
    expect(sopScopeKey(1, null)).toBe('1:GENERAL');
    expect(sopScopeKey(1, 7)).not.toBe(sopScopeKey(2, 7));
  });

  it('treats Draft and In approval as open versions', () => {
    expect(isOpenStatus('DRAFT')).toBe(true);
    expect(isOpenStatus('IN_APPROVAL')).toBe(true);
    expect(isOpenStatus('ACTIVE')).toBe(false);
    expect(isOpenStatus('OBSOLETE')).toBe(false);
  });
});

describe('createSopRequestSchema', () => {
  const base = { warehouseId: 1, title: 'Inbound receiving', ownerUserId: 5 };

  it('needs a client for a client SOP and refuses one for a General SOP', () => {
    expect(createSopRequestSchema.safeParse({ ...base, level: 'CLIENT' }).success).toBe(false);
    expect(
      createSopRequestSchema.safeParse({ ...base, level: 'CLIENT', clientId: 3 }).success,
    ).toBe(true);
    expect(
      createSopRequestSchema.safeParse({ ...base, level: 'WAREHOUSE', clientId: 3 }).success,
    ).toBe(false);
    expect(createSopRequestSchema.safeParse({ ...base, level: 'WAREHOUSE' }).success).toBe(true);
  });

  it('stores an empty agreement reference as empty', () => {
    const parsed = createSopRequestSchema.parse({
      ...base,
      level: 'WAREHOUSE',
      agreementClauseRef: '  ',
    });
    expect(parsed.agreementClauseRef).toBeNull();
  });
});
