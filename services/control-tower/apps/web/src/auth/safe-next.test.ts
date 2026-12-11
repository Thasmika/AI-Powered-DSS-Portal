import { describe, expect, it } from 'vitest';
import { errorFromBody } from '../api/client.ts';
import { loginAddress, safeNext } from './safe-next.ts';

describe('safeNext', () => {
  it('keeps addresses inside the app', () => {
    expect(safeNext('/admin/users?page=2')).toBe('/admin/users?page=2');
  });

  it('refuses other sites and odd addresses', () => {
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'admin',
      '',
      null,
    ]) {
      expect(safeNext(bad)).toBe('/');
    }
  });

  it('never sends people back to the sign-in page', () => {
    expect(safeNext('/login?next=/x')).toBe('/');
  });

  it('builds the sign-in address with the way back', () => {
    expect(loginAddress('/account')).toBe('/login?next=%2Faccount');
    expect(loginAddress('/')).toBe('/login');
  });
});

describe('errorFromBody', () => {
  it('reads the message and field issues', () => {
    const error = errorFromBody(400, {
      message: 'Some fields are missing or invalid',
      issues: [{ field: 'email', message: 'Enter a valid e-mail address' }],
    });
    expect(error.message).toBe('Some fields are missing or invalid');
    expect(error.issueFor('email')).toBe('Enter a valid e-mail address');
  });

  it('gives a readable text when the body is empty', () => {
    expect(errorFromBody(500, null).message).toMatch(/server/);
    expect(errorFromBody(404, {}).message).toBe('The request failed (code 404).');
  });
});
