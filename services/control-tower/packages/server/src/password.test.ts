import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, verifyAgainstDummy, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('verifies the right password and refuses a wrong one', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
    expect(await verifyPassword('correct horse batterY', stored)).toBe(false);
  });

  it('stores the cost with the hash in the agreed format', async () => {
    const stored = await hashPassword('another long password');
    const parts = stored.split('$');
    expect(parts).toHaveLength(6);
    expect(parts.slice(0, 4)).toEqual(['scrypt', '32768', '8', '3']);
  });

  it('uses a different salt each time', async () => {
    const first = await hashPassword('same password here');
    const second = await hashPassword('same password here');
    expect(first).not.toEqual(second);
  });

  it('still verifies a hash made with an older, lower cost', async () => {
    // Made with N=16384, r=8, p=1 (an older cost), password "legacy password 1"
    const { scryptSync, randomBytes } = await import('node:crypto');
    const salt = randomBytes(16);
    const hash = scryptSync('legacy password 1', salt, 64, { N: 16384, r: 8, p: 1 });
    const stored = ['scrypt', 16384, 8, 1, salt.toString('base64'), hash.toString('base64')].join(
      '$',
    );
    expect(await verifyPassword('legacy password 1', stored)).toBe(true);
    expect(needsRehash(stored)).toBe(true);
  });

  it('does not throw for a malformed stored value', async () => {
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
    expect(needsRehash('not-a-hash')).toBe(true);
  });

  it('dummy check is always false', async () => {
    expect(await verifyAgainstDummy('whatever')).toBe(false);
  });
});
