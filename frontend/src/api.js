const SESSION_KEY = 'dss_session';

export const readSession = () => {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY));
    // A saved session without a token or user (e.g. a failed sign-in answer) would leave a blank page.
    return s && s.token && s.user ? s : null;
  } catch {
    return null;
  }
};
export const writeSession = (s) => {
  try {
    s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable */
  }
};

/*
 * Module 1.3 (OT Recovery) has its own sign-in. A person signed in to the portal must sign in again
 * with a site account (e.g. vajira) to open 1.3; that account decides which column they fill in.
 * The 1.3 session lives in sessionStorage (this tab only) and is cleared when the user leaves 1.3.
 * Site users who came in through the /ot link are already signed in with their site account,
 * so for them the portal session is used.
 */
const OT_KEY = 'dss_ot_session';
export const readOtSession = () => {
  try {
    const s = JSON.parse(sessionStorage.getItem(OT_KEY));
    return s && s.token && s.user ? s : null;
  } catch {
    return null;
  }
};
export const writeOtSession = (s) => {
  try {
    s ? sessionStorage.setItem(OT_KEY, JSON.stringify(s)) : sessionStorage.removeItem(OT_KEY);
  } catch {
    /* storage unavailable */
  }
};
let onOtExpired = () => {};
export const setOnOtExpired = (fn) => {
  onOtExpired = fn;
};

/** Same as api(), with the Module 1.3 session. */
export async function otApi(path, { method = 'GET', body } = {}) {
  const ot = readOtSession();
  const token = ot?.token || readSession()?.token;
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error('Cannot reach the server. Is the DSS Portal running?');
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) {
    // An expired 1.3 sign-in asks for the 1.3 sign-in again; it does not sign the person out of the portal.
    if (ot) {
      writeOtSession(null);
      onOtExpired(json.error || 'Your OT Recovery sign-in has expired. Please sign in again.');
    } else onExpired(json.error);
    throw new Error(json.error || 'Please sign in again.');
  }
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

/** Tells the server to end this sign-in token (sign out). Best effort: the token is dropped in the browser anyway. */
export function revokeToken(token) {
  if (!token) return;
  fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true }).catch(() => {});
}

/** Called when the server says the session is no longer valid. */
let onExpired = () => {};
export const setOnExpired = (fn) => {
  onExpired = fn;
};

/**
 * POSTs to a Server-Sent-Events endpoint and calls onEvent for every `data:` JSON message.
 * Returns when the stream ends. Pass an AbortSignal to stop early.
 */
export async function streamApi(path, body, onEvent, signal) {
  const token = readSession()?.token;
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') return;
    throw new Error('Cannot reach the server. Is the DSS Portal running?');
  }
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    if (res.status === 401) onExpired(json.error);
    throw new Error(json.error || `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (line) {
          try {
            onEvent(JSON.parse(line.slice(6)));
          } catch {
            /* ignore malformed event */
          }
        }
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') throw e;
  }
}

export async function api(path, { method = 'GET', body, form } = {}) {
  const token = readSession()?.token;
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
  } catch {
    throw new Error('Cannot reach the server. Is the DSS Portal running?');
  }
  let parsed = true;
  const json = await res.json().catch(() => {
    parsed = false;
    return {};
  });
  // A web page instead of data means the server doesn't have this API (e.g. the backend wasn't updated).
  if (res.ok && !parsed) throw new Error(`The server did not answer /api${path} correctly. Its backend may be out of date: ask the admin to update and rebuild the portal.`);
  if (res.status === 401 && path !== '/auth/login') {
    onExpired(json.error);
    throw new Error(json.error || 'Please log in again.');
  }
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

/** GETs a file (e.g. a .docx) with the session token. Returns { blob, fileName }. */
export async function apiBlob(path) {
  const token = readSession()?.token;
  let res;
  try {
    res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new Error('Cannot reach the server. Is the DSS Portal running?');
  }
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    if (res.status === 401) onExpired(json.error);
    throw new Error(json.error || `Download failed (${res.status})`);
  }
  const name = res.headers.get('X-File-Name');
  return { blob: await res.blob(), fileName: name ? decodeURIComponent(name) : 'download' };
}

/** Saves a Blob to the user's Downloads folder. */
export function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
