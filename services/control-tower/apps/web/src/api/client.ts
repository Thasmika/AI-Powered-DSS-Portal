import { CSRF_HEADER } from '@dss/shared';
import { API_BASE } from './base.ts';

export interface FieldIssue {
  field: string;
  message: string;
}

/** An error answer from the API, turned into text a person can read. */
export class ApiError extends Error {
  readonly status: number;
  readonly issues: FieldIssue[];

  constructor(status: number, message: string, issues: FieldIssue[] = []) {
    super(message);
    this.status = status;
    this.issues = issues;
  }

  /** The first problem reported for one form field, if any. */
  issueFor(field: string): string | undefined {
    return this.issues.find((issue) => issue.field === field)?.message;
  }
}

/** Reads the error bodies the API sends ({ message, issues } or Nest's { message, error }). */
export function errorFromBody(status: number, body: unknown): ApiError {
  const fallback =
    status >= 500
      ? 'Something went wrong on the server. Try again, and tell the DSS team if it keeps happening.'
      : `The request failed (code ${status}).`;
  if (!body || typeof body !== 'object') return new ApiError(status, fallback);

  const { message, issues } = body as { message?: unknown; issues?: unknown };
  const text = Array.isArray(message)
    ? message.join(', ')
    : typeof message === 'string' && message
      ? message
      : fallback;
  const fieldIssues = Array.isArray(issues)
    ? issues.filter(
        (i): i is FieldIssue =>
          typeof i === 'object' && i !== null && 'field' in i && 'message' in i,
      )
    : [];
  return new ApiError(status, text, fieldIssues);
}

/** Answers 401 here are expected (wrong password, not signed in yet), not "your session ended". */
const QUIET_401_PATHS = ['/auth/login', '/auth/me'];

let onSessionEnded: (() => void) | null = null;

/** The signed-in user context registers here, so any 401 sends the person to sign-in. */
export function setSessionEndedHandler(handler: (() => void) | null): void {
  onSessionEnded = handler;
}

/**
 * The one way the web app talks to the API (Step 2 guide 12.3):
 * sends the session cookie, adds X-DSS-Request to every change request,
 * and turns errors into ApiError with a readable message.
 */
export async function api<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers[CSRF_HEADER] = '1';

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(0, 'The server could not be reached. Check your connection and try again.');
  }

  const text = await response.text();
  const body: unknown = text ? safeJson(text) : null;

  if (response.ok) return body as T;
  if (response.status === 401 && !QUIET_401_PATHS.includes(path)) onSessionEnded?.();
  throw errorFromBody(response.status, body);
}

/** Sends a form with a file (multipart). The browser sets the Content-Type with its boundary. */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { Accept: 'application/json', [CSRF_HEADER]: '1' },
      credentials: 'same-origin',
      body: form,
    });
  } catch {
    throw new ApiError(0, 'The server could not be reached. Check your connection and try again.');
  }
  const text = await response.text();
  const body: unknown = text ? safeJson(text) : null;
  if (response.ok) return body as T;
  if (response.status === 401) onSessionEnded?.();
  if (response.status === 413) {
    throw new ApiError(413, 'The file is too large to upload.');
  }
  throw errorFromBody(response.status, body);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
