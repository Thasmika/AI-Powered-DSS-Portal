import { useEffect, useState } from 'react';
import { api, apiBlob, saveBlob } from '../../api.js';
import { dateTime } from '../../format.js';

export default function SopList({ user, navigate }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [removing, setRemoving] = useState(null);

  const load = () =>
    api('/sop/list')
      .then(setList)
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const download = async (s) => {
    setBusy(s.id);
    setError('');
    try {
      const { blob, fileName } = await apiBlob(`/sop/${s.id}/docx`);
      saveBlob(blob, fileName);
    } catch (e) {
      setError(e.message);
    }
    setBusy('');
  };

  const remove = async () => {
    setBusy(removing.id);
    try {
      await api(`/sop/${removing.id}`, { method: 'DELETE' });
      setRemoving(null);
      load();
    } catch (e) {
      setError(e.message);
      setRemoving(null);
    }
    setBusy('');
  };

  const canRemove = (s) => user.role === 'admin' || (s.createdByUser ? s.createdByUser === user.username : s.createdBy === (user.fullName || user.username));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 2 · SOP Generator</p>
          <h1>Saved SOPs</h1>
          <p className="muted">Open an SOP to review or edit it, or download the Word file.</p>
        </div>
        <button className="btn primary" onClick={() => navigate('/new')}>
          + New SOP
        </button>
      </div>

      {error && <div className="alert">{error}</div>}

      {list === null && !error ? (
        <div className="panel center">
          <span className="spinner" /> Loading…
        </div>
      ) : list && !list.length ? (
        <div className="panel center empty">
          <strong>No SOPs yet</strong>
          <p className="muted">Create the first one from the client’s details.</p>
          <button className="btn primary" onClick={() => navigate('/new')}>
            Create SOP
          </button>
        </div>
      ) : (
        list && (
          <div className="panel table-wrap">
            <table className="rtable hover">
              <thead>
                <tr>
                  <th className="left">Client</th>
                  <th className="left">Document ID</th>
                  <th className="left">Vertical</th>
                  <th>Version</th>
                  <th>Open items</th>
                  <th className="left">Updated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id} onClick={() => navigate(`/sop/${s.id}`)}>
                    <td className="left strong">
                      {s.client}
                      {s.aiUsed && <span className="chip tiny">AI</span>}
                    </td>
                    <td className="left">{s.docId}</td>
                    <td className="left wrap">{s.vertical}</td>
                    <td>{s.version}</td>
                    <td>{s.gaps ? <span className="chip warn">{s.gaps}</span> : <span className="chip ok">Complete</span>}</td>
                    <td className="left">
                      {dateTime(s.updatedAt)}
                      <small className="by">{s.createdBy}</small>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button className="btn ghost sm" onClick={() => download(s)} disabled={busy === s.id}>
                        <span className="file-badge docx">DOCX</span> {busy === s.id ? 'Preparing…' : 'Download'}
                      </button>
                      {canRemove(s) && (
                        <button className="btn danger sm" onClick={() => setRemoving(s)}>
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {removing && (
        <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setRemoving(null)}>
          <div className="dialog" role="alertdialog" aria-modal="true">
            <h3>Remove this SOP?</h3>
            <p>
              <strong>{removing.docId}</strong> for {removing.client} will be removed from the portal. Word files already downloaded are not affected. This cannot be undone.
            </p>
            <div className="dialog-actions">
              <button className="btn ghost" onClick={() => setRemoving(null)} autoFocus>
                Cancel
              </button>
              <button className="btn danger-solid" onClick={remove} disabled={busy === removing.id}>
                Remove SOP
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
