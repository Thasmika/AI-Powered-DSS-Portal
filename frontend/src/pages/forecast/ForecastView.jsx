import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { dateTime, longDate } from '../../format.js';
import ForecastResult, { DownloadExcel, DownloadPicture, ShareForecast } from './ForecastResult.jsx';
import { RemoveForecastDialog } from './ForecastList.jsx';
import '../../forecast/forecast.css';

/** One saved forecast: the Summary Report, Excel download and (admins) remove. */
export default function ForecastView({ id, user, navigate }) {
  const [rec, setRec] = useState(null);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);

  useEffect(() => {
    api(`/forecast/${id}`)
      .then(setRec)
      .catch((e) => setError(e.message));
  }, [id]);

  if (error)
    return (
      <div className="page fc">
        <div className="alert">{error}</div>
        <div>
          <button className="btn ghost" onClick={() => navigate('/history')}>
            Back to saved forecasts
          </button>
        </div>
      </div>
    );
  if (!rec)
    return (
      <div className="page fc">
        <div className="panel center">
          <span className="spinner" /> Loading…
        </div>
      </div>
    );

  const r = rec.result;
  const h = r.horizon;
  const meta = { materialName: rec.materialName, momName: rec.momName };

  return (
    <div className="page fc">
      <RemoveForecastDialog forecast={removing} onClose={() => setRemoving(null)} onDone={() => navigate('/history')} />
      <div className="page-head">
        <div>
          <p className="eyebrow">Module 1.2 · KFC Activewear Volume Forecast</p>
          <h1>Summary Report · as at {longDate(r.inventory.date)}</h1>
          <p className="muted">
            {h[0].label} to {h[h.length - 1].label} · MKRE inventory {Math.round(r.inventory.total).toLocaleString('en-US')} CBM (PFC {Math.round(r.inventory.pfc).toLocaleString('en-US')} + KFC{' '}
            {Math.round(r.inventory.kfc).toLocaleString('en-US')})
          </p>
        </div>
        <div className="fc-actions">
          <button className="btn ghost" onClick={() => navigate('/history')}>
            All saved forecasts
          </button>
          {user.role === 'admin' && (
            <button className="btn danger" onClick={() => setRemoving({ id: rec.id, inventoryDate: r.inventory.date })}>
              Remove
            </button>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="fc-meta">
          <span>
            Material forecast: <b>{rec.materialName || '–'}</b>
          </span>
          <span>
            MoM projection: <b>{rec.momName || '–'}</b>
          </span>
          <span>
            Inventory: <b>{rec.maskName || rec.maskreName ? [rec.maskName, rec.maskreName].filter(Boolean).join(' + ') : 'typed in'}</b>
          </span>
          <span>
            Saved by <b>{rec.savedBy}</b> · {dateTime(rec.savedAt)}
          </span>
        </div>
        <div className="fc-actions" style={{ marginTop: 14 }}>
          <ShareForecast id={rec.id} result={r} meta={meta} primary />
          <DownloadPicture result={r} />
          <DownloadExcel result={r} meta={meta} />
        </div>
      </div>

      <ForecastResult result={r} />
    </div>
  );
}
