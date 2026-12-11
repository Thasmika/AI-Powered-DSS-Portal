/**
 * Module 1.4 API (/api/recon/*, part of the portal's own backend: backend/src/recon/). JSON calls go through the portal's api(), so an
 * expired sign-in and error messages behave as in every other module. Uploads use XHR for byte progress.
 */
import { api, readSession } from '../api.js';

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const authHeader = () => {
  const t = readSession()?.token;
  return t ? { Authorization: `Bearer ${t}` } : {};
};
/** A 401 from a non-api() call: let api() run the portal's "signed out" flow. */
const checkSession = () => api('/auth/me').catch(() => {});

/** Polls a background job of the service until it finishes, reporting every status to onTick. */
async function follow(jobId, onTick, every = 350) {
  for (;;) {
    const j = await api(`/recon/jobs/${jobId}`);
    onTick && onTick(j);
    if (j.state === 'done') return j.result;
    if (j.state === 'error') throw new Error(j.error || 'Failed');
    await sleep(every);
  }
}

function sendFile(path, file, onUpload) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api${path}`);
    for (const [k, v] of Object.entries(authHeader())) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onUpload && onUpload(e.loaded / e.total);
    x.onload = () => {
      let d = {};
      try {
        d = JSON.parse(x.responseText);
      } catch {
        /* not JSON */
      }
      if (x.status === 401) checkSession();
      x.status < 300 ? resolve(d) : reject(new Error(d.error || `Upload failed (${x.status})`));
    };
    x.onerror = () => reject(new Error('Cannot reach the server. Is the DSS Portal running?'));
    const fd = new FormData();
    fd.append('file', file);
    x.send(fd);
  });
}

/** The Excel report is built in the browser from the data the API sends (ExcelJS is loaded only when needed). */
async function downloadExcel(path, remarks) {
  const data = await api(path, { method: 'POST', body: { remarks } });
  const { downloadReconExcel } = await import('./excel.js');
  await downloadReconExcel(data);
}

const json = (body) => ({ method: 'POST', body });

export const recon = {
  state: () => api('/recon/state'),
  /** onStage({stage:'upload'|'read'|'detect', pct, rows, total}) */
  upload: async (kind, file, onStage) => {
    const { job } = await sendFile(`/recon/files/${kind}`, file, (p) => onStage({ stage: 'upload', pct: p }));
    onStage({ stage: 'read', pct: 0 });
    return follow(job, (j) =>
      onStage({ stage: j.phase === 'Recognising report' ? 'detect' : 'read', pct: j.total ? Math.min(1, j.rows / j.total) : 0, rows: j.rows, total: j.total })
    );
  },
  setType: (id, type) => api(`/recon/files/${id}`, { method: 'PATCH', body: { type } }),
  remove: (id) => api(`/recon/files/${id}`, { method: 'DELETE' }),
  clear: (kind) => api(`/recon/files?kind=${kind}`, { method: 'DELETE' }),
  newWeek: () => api('/recon/new-week', { method: 'POST' }),
  run: async (params, onTick) => {
    const { job } = await api('/recon/run', json(params));
    return follow(job, onTick, 200);
  },
  uploadMapping: async (file) => {
    const { pairs } = await sendFile('/recon/mapping', file);
    return { pairs };
  },

  // the week that was just run (live) ...
  variance: (rid) => api(`/recon/variance/${rid}?only_issues=true&limit=1000`),
  saveRemarks: (remarks) => api('/recon/remarks', json({ remarks })),
  exportXlsx: (remarks) => downloadExcel('/recon/export', remarks),

  // ... and saved weeks (database)
  runs: () => api('/recon/runs'),
  savedRun: (year, week) => api(`/recon/runs/${year}/${week}`),
  savedVariance: (year, week, rid) => api(`/recon/runs/${year}/${week}/variance/${rid}?only_issues=true&limit=1000`),
  saveSavedRemarks: (year, week, remarks) => api(`/recon/runs/${year}/${week}/remarks`, json({ remarks })),
  exportSaved: (year, week, remarks) => downloadExcel(`/recon/runs/${year}/${week}/export`, remarks),
  removeSaved: (year, week) => api(`/recon/runs/${year}/${week}`, { method: 'DELETE' }),
};
