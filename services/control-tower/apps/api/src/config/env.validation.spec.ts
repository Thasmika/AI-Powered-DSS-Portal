import { trustProxyValue, validateEnv } from './env.validation.js';

const base = { DATABASE_URL: 'mysql://user@localhost/db' };
const production = {
  ...base,
  APP_ENV: 'production',
  COOKIE_SECURE: 'true',
  API_DOCS_ENABLED: 'false',
  FILE_STORE_ROOT: 'D:\\DSS Control Tower\\File Store',
};

describe('validateEnv', () => {
  it('accepts a complete production configuration', () => {
    expect(validateEnv(production).TRUST_PROXY).toBe('false');
  });

  it.each([
    [{ COOKIE_SECURE: 'false' }, 'COOKIE_SECURE must be true'],
    [{ API_DOCS_ENABLED: 'true' }, 'API_DOCS_ENABLED must be false'],
    [{ FILE_STORE_ROOT: '' }, 'FILE_STORE_ROOT is required'],
  ])('refuses unsafe production setting %o', (change, message) => {
    expect(() => validateEnv({ ...production, ...change })).toThrow(message);
  });

  it.each(['true', '0', '10', 'yes'])('refuses TRUST_PROXY=%s', (value) => {
    expect(() => validateEnv({ ...base, TRUST_PROXY: value })).toThrow('TRUST_PROXY');
  });
});

describe('trustProxyValue', () => {
  it('turns the setting into the Express value', () => {
    expect(trustProxyValue('false')).toBeNull();
    expect(trustProxyValue(undefined)).toBeNull();
    expect(trustProxyValue('loopback')).toBe('loopback');
    expect(trustProxyValue('1')).toBe(1);
  });
});
