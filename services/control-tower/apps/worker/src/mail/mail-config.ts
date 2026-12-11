export type MailTransport = 'log' | 'smtp';

export interface SmtpConfig {
  host: string;
  port: number;
  /** TLS from the first byte (port 465); otherwise STARTTLS is required. */
  secure: boolean;
  user: string;
  password: string;
}

export interface MailConfig {
  transport: MailTransport;
  from: string;
  /** When set, every message goes here instead of the real recipient (A-17). */
  redirectTo: string | null;
  smtp: SmtpConfig | null;
}

/** Names used before the DSS Portal mail settings; a leftover would be silently ignored. */
const RENAMED: Record<string, string> = {
  MAIL_TRANSPORT: 'MAIL_ENABLED',
  MAIL_FROM: 'MAIL_FROM_ADDRESS and MAIL_FROM_NAME',
  SMTP_PASSWORD: 'SMTP_PASS',
};

const DEFAULT_FROM_NAME = 'EFL DSS Portal';

/**
 * Reads and checks the mail settings from .env. The variable names are the DSS Portal's
 * (given by IT), so the module shares the portal's settings at go-live.
 * Throws with a clear message so the worker refuses to start when they are unsafe.
 */
export function readMailConfig(env: NodeJS.ProcessEnv): MailConfig {
  const appEnv = env.APP_ENV ?? 'development';
  const leftovers = Object.keys(RENAMED).filter((key) => env[key]?.trim());
  if (leftovers.length > 0) {
    throw new Error(
      `Old mail settings in .env: ${leftovers.map((key) => `${key} is now ${RENAMED[key]}`).join('; ')}`,
    );
  }

  const enabled = flag(env, 'MAIL_ENABLED', false);
  const redirectTo = env.MAIL_REDIRECT_TO?.trim() || null;
  const fromAddress = env.MAIL_FROM_ADDRESS?.trim() || null;
  const fromName = env.MAIL_FROM_NAME?.trim() || DEFAULT_FROM_NAME;

  // The log sender writes working links into the log, which is fine on a laptop only.
  if (!enabled && appEnv === 'production') {
    throw new Error('MAIL_ENABLED must be true in production');
  }

  if (!enabled) {
    return {
      transport: 'log',
      from: formatFrom(fromName, fromAddress ?? 'no-reply@localhost'),
      redirectTo,
      smtp: null,
    };
  }

  // Real sending outside production must always go to one test mailbox.
  if (!redirectTo && appEnv !== 'production') {
    throw new Error('MAIL_REDIRECT_TO must be set when MAIL_ENABLED=true outside production');
  }
  // A redirect left over from testing would send every person's e-mail to one mailbox.
  if (redirectTo && appEnv === 'production') {
    throw new Error('MAIL_REDIRECT_TO must be empty in production');
  }

  const missing = ['MAIL_FROM_ADDRESS', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'].filter(
    (key) => !env[key]?.trim(),
  );
  if (missing.length > 0) {
    throw new Error(`Missing mail settings in .env: ${missing.join(', ')}`);
  }
  if (!fromAddress!.includes('@')) throw new Error('MAIL_FROM_ADDRESS must be an e-mail address');

  const port = Number(env.SMTP_PORT);
  if (!Number.isInteger(port) || port <= 0) throw new Error('SMTP_PORT must be a number');

  return {
    transport: 'smtp',
    from: formatFrom(fromName, fromAddress!),
    redirectTo,
    smtp: {
      host: env.SMTP_HOST!.trim(),
      port,
      secure: flag(env, 'SMTP_SECURE', port === 465),
      user: env.SMTP_USER!.trim(),
      password: env.SMTP_PASS!,
    },
  };
}

function flag(env: NodeJS.ProcessEnv, key: string, fallback: boolean): boolean {
  const value = env[key]?.trim().toLowerCase();
  if (!value) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${key} must be true or false`);
}

function formatFrom(name: string, address: string): string {
  return `"${name.replaceAll('"', "'")}" <${address}>`;
}
