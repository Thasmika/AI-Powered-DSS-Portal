const REQUIRED_SETTINGS = ['DATABASE_URL'];

const APP_ENVS = ['development', 'test', 'production'];

/** Values used when the line is missing from .env (safe for a developer laptop). */
const DEFAULTS: Record<string, string> = {
  APP_ENV: 'development',
  COOKIE_SECURE: 'false',
  API_DOCS_ENABLED: 'false',
  TRUST_PROXY: 'false',
};

const TRUE_FALSE_SETTINGS = ['COOKIE_SECURE', 'API_DOCS_ENABLED'];

/** false, loopback (a proxy on the same server) or the number of proxies in front of the API. */
const TRUST_PROXY_PATTERN = /^(false|loopback|[1-9])$/;

/** The Express "trust proxy" value for a validated TRUST_PROXY setting, or null for none. */
export function trustProxyValue(setting: unknown): string | number | null {
  const value = typeof setting === 'string' ? setting : 'false';
  if (value === 'false') return null;
  return value === 'loopback' ? value : Number(value);
}

export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const missing = REQUIRED_SETTINGS.filter((key) => !config[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required settings in .env: ${missing.join(', ')}`);
  }

  const result: Record<string, unknown> = { ...DEFAULTS, ...config };

  if (!APP_ENVS.includes(String(result.APP_ENV))) {
    throw new Error(`APP_ENV must be one of ${APP_ENVS.join(', ')}`);
  }
  for (const key of TRUE_FALSE_SETTINGS) {
    if (result[key] !== 'true' && result[key] !== 'false') {
      throw new Error(`${key} must be true or false`);
    }
  }
  if (!TRUST_PROXY_PATTERN.test(String(result.TRUST_PROXY))) {
    throw new Error('TRUST_PROXY must be false, loopback or a number from 1 to 9');
  }

  // The live server must never send the session cookie without HTTPS or show the API docs.
  if (result.APP_ENV === 'production') {
    if (result.COOKIE_SECURE !== 'true')
      throw new Error('COOKIE_SECURE must be true in production');
    if (result.API_DOCS_ENABLED !== 'false') {
      throw new Error('API_DOCS_ENABLED must be false in production');
    }
    if (!result.FILE_STORE_ROOT) throw new Error('FILE_STORE_ROOT is required in production');
  }

  return result;
}
