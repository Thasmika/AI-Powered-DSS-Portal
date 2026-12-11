import { describe, expect, it } from 'vitest';
import { maskEmail } from './auth.js';
import { checkPassword, COMMON_PASSWORDS } from './password-rule.js';

const options = { email: 'sample.user@efl.global', minLength: 12 };

describe('checkPassword', () => {
  it('accepts a long, unusual password', () => {
    expect(checkPassword('blue kettle on the roof', options)).toEqual([]);
  });

  it('refuses a short one', () => {
    expect(checkPassword('short pass', options)).toEqual(['TOO_SHORT']);
  });

  it('refuses one longer than 128 characters', () => {
    expect(checkPassword('x'.repeat(129), options)).toEqual(['TOO_LONG']);
  });

  it('refuses a common one whatever the case', () => {
    expect(checkPassword('Password1234', options)).toEqual(['COMMON']);
  });

  it('refuses one containing the e-mail name', () => {
    expect(checkPassword('my Sample.User garden', options)).toEqual(['CONTAINS_EMAIL_NAME']);
  });

  it('follows the minimum length setting', () => {
    expect(checkPassword('fourteen chars', { ...options, minLength: 16 })).toEqual(['TOO_SHORT']);
  });

  it('has about 200 common passwords, all in lower case', () => {
    expect(COMMON_PASSWORDS.size).toBeGreaterThanOrEqual(200);
    for (const entry of COMMON_PASSWORDS) expect(entry).toBe(entry.toLowerCase());
  });
});

describe('maskEmail', () => {
  it('keeps the first two letters and the domain', () => {
    expect(maskEmail('sample@efl.global')).toBe('sa****@efl.global');
  });
});
