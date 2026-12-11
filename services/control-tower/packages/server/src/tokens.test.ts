import { describe, expect, it } from 'vitest';
import { createToken, hashToken } from './tokens.js';

describe('tokens', () => {
  it('creates 43-character base64url tokens', () => {
    const token = createToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('creates a different token each time', () => {
    expect(createToken()).not.toEqual(createToken());
  });

  it('hashes to a stable 64-character hex value', () => {
    const token = createToken();
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toEqual(hashToken(token));
    expect(hashToken(token)).not.toEqual(hashToken(createToken()));
  });
});
