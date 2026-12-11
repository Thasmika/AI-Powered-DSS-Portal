import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { dateTime, int, longDate } from '../../format.js';
import { RemoveReportDialog } from '../../components/ConfirmDialog.jsx';
import '../../forecast/forecast.css';

/** Remove dialog for a saved forecast (admins). */
export function RemoveForecastDialog({ forecast, onClose, onDone }) {
  return (
    <RemoveReportDialog
      report={forecast}
      onClose={onClose}
      onDone={onDone}
      path={forecast ? `/forecast/${forecast.id}` : undefined}
      title="Remove this forecast?"
      confirmLabel="Remove forecast"
      message={
        forecast && (
          <>
            The saved forecast for <strong>{longDate(forecast.inventoryDate)}</strong> will be removed. This cannot be undone. You can make it again from the client files.
          </>
        )
      }
    />
  );
}

export default function ForecastList({ user, navigate }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);

  const load = () =>
    api('/forecast')
      .then((r) => (Array.isArray(r) ? setRows(r) : setError('The server did not return the saved forecasts. Its backend may be out of date.')))
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  return (
    <div className="page fc">
      <RemoveForecastDialog
        forecast={removing}
        onClose={() => setRemoving(null)}
        onDone={() => {
          setRemoving(null);
          load();
        }}
      />
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1.2 · KFC Activewear Volume Forecast</p>
          <h1>Saved forecasts</h1>
          <p className="muted">Every saved Summary Report, one per MKRE inventory date. Figures in CBM.</p>
        </div>
        <button className="btn primary" onClick={() => navigate('/new')}>
          + New forecast
        </button>
      </div>

      {error && <div className="alert">{error}</div>}
      {!rows && !error && (
        <div className="panel center">
          <span className="spinner" /> Loading…
        </div>
      )}
      {rows && rows.length === 0 && (
        <div className="panel center empty">
          <p>No forecasts saved yet.</p>
          <button className="btn primary" onClick={() => navigate('/new')}>
            Make the first forecast
          </button>
        </div>
      )}
      {rows && rows.length > 0 && (
        <div className="panel table-wrap">
          <table className="rtable hover">
            <thead>
              <tr>
                <th className="left">Inventory date</th>
                <th className="left">Months</th>
                <th>Opening storage</th>
                <th>Total inbound</th>
                <th>Total outbound</th>
                <th>Peak storage</th>
                <th>Closing storage</th>
                <th className="left">Saved</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => navigate(`/report/${r.id}`)}>
                  <td className="left strong">
                    {longDate(r.inventoryDate)}
                    {r.warnings > 0 && <span className="chip warn tiny">{r.warnings} to check</span>}
                  </td>
                  <td className="left muted">
                    {r.firstMonth} – {r.lastMonth}
                  </td>
                  <td>{int(r.opening)}</td>
                  <td>{int(r.inboundCbm)}</td>
                  <td>{int(r.outboundCbm)}</td>
                  <td>
                    {int(r.peakStorage)} <span className="muted">({r.peakMonth})</span>
                  </td>
                  <td>{int(r.closingStorage)}</td>
                  <td className="left muted">
                    {r.savedBy} · {dateTime(r.savedAt)}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <button className="btn ghost sm" onClick={() => navigate(`/report/${r.id}`)}>
                      Open
                    </button>
                    {user.role === 'admin' && (
                      <button className="btn danger sm" onClick={() => setRemoving(r)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
