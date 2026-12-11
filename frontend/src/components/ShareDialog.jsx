import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { dateTime, longDate } from '../format.js';

/** Default formats (CBM Result Report). Other modules pass their own `formats`. */
const FORMATS = [
  { key: 'pdf', label: 'PDF report', hint: 'All pages with charts' },
  { key: 'xlsx', label: 'Excel workbook', hint: 'Tables, trends and source values' },
];
const BADGE = { pdf: 'PDF', xlsx: 'XLS', png: 'IMG' };
const FORMAT_WORD = { pdf: 'PDF', xlsx: 'Excel', png: 'Picture' };

const DAYS = [1, 7, 30];

const canShareFiles = () => {
  try {
    return !!navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] });
  } catch {
    return false;
  }
};

const isLocalOnly = (url) => /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(url);
const isLan = (url) => /^https?:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url);

/**
 * Share a report file through the computer's share menu (Outlook, Teams, WhatsApp…)
 * or as a download link that expires.
 * getFile(format) -> Promise<File>; the file is made by the report page.
 * Defaults are for the CBM Result Report (PDF / Excel, links at /api/reports/<id>/shares). Other modules pass:
 *   formats   [{ key, label, hint }] with key pdf | xlsx | png
 *   apiBase   API path of the report, e.g. '/forecast/<id>' (links are at <apiBase>/shares)
 *   subtitle  line under "Share report"
 *   describe  name of the report in messages, e.g. 'KFC Activewear Volume Forecast - Summary Report as at 02 November 2026'
 */
export default function ShareDialog({ report, open, onClose, getFile, formats = FORMATS, apiBase, subtitle, describe }) {
  const base = apiBase || `/reports/${report.id}`;
  const title = describe || `EFL 3PL Space Utilization Result Report as at ${longDate(report.reportDate)}`;
  const [format, setFormat] = useState(formats[0].key);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [link, setLink] = useState(null);
  const [links, setLinks] = useState([]);
  const [copied, setCopied] = useState('');
  const files = useRef({});
  const nativeShare = canShareFiles();

  const loadLinks = () =>
    api(`${base}/shares`)
      .then(setLinks)
      .catch(() => {});

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    setInfo('');
    setLink(null);
    files.current = {};
    loadLinks();
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, base]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const fileFor = async (f) => (files.current[f] ||= await getFile(f));

  const shareFile = async () => {
    setError('');
    setInfo('');
    const ready = !!files.current[format];
    try {
      setBusy('share');
      const file = await fileFor(format);
      await navigator.share({
        files: [file],
        title: file.name,
        text: title,
      });
    } catch (e) {
      if (e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError' && !ready) setInfo('The file is ready. Click "Share file" again to choose where to send it.');
      else setError(e.message || 'Could not open the share menu.');
    } finally {
      setBusy('');
    }
  };

  const createLink = async () => {
    setError('');
    setInfo('');
    setBusy('link');
    try {
      const form = new FormData();
      form.append('format', format);
      form.append('days', String(days));
      form.append('file', await fileFor(format));
      const s = await api(`${base}/shares`, { method: 'POST', form });
      setLink(s);
      loadLinks();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const copy = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = document.createElement('textarea');
      t.value = text;
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    setCopied(key);
    setTimeout(() => setCopied(''), 1800);
  };

  const revoke = async (token) => {
    try {
      await api(`/shares/${token}`, { method: 'DELETE' });
      if (link?.token === token) setLink(null);
      loadLinks();
    } catch (e) {
      setError(e.message);
    }
  };

  const subject = describe || `Result Report - ${longDate(report.reportDate)}`;
  const message = link
    ? `Dear All,\n\nPlease find the ${title} (${FORMAT_WORD[link.format] || link.format}):\n${link.url}\n\nThe link is valid until ${dateTime(link.expiresAt)}.`
    : '';

  return (
    <div className="dialog-backdrop no-print" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog share-dialog" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <div className="share-head">
          <div className="dialog-icon share-icon">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" />
            </svg>
          </div>
          <div>
            <h3 id="share-title">Share report</h3>
            <p>{subtitle || `Result Report as at ${longDate(report.reportDate)}`}</p>
          </div>
          <button className="share-close" onClick={onClose} disabled={!!busy} aria-label="Close">
            ×
          </button>
        </div>

        <div className="share-formats">
          {formats.map((f) => (
            <button key={f.key} className={`share-format ${format === f.key ? 'on' : ''}`} onClick={() => (setFormat(f.key), setLink(null), setInfo(''))} disabled={!!busy}>
              <span className={`file-badge ${f.key}`}>{BADGE[f.key]}</span>
              <span>
                <strong>{f.label}</strong>
                <small>{f.hint}</small>
              </span>
            </button>
          ))}
        </div>

        {nativeShare && (
          <div className="share-block">
            <div>
              <strong>Send the file</strong>
              <small>Opens the share menu: Outlook, Teams, WhatsApp, Nearby sharing…</small>
            </div>
            <button className="btn primary" onClick={shareFile} disabled={!!busy}>
              {busy === 'share' ? (
                <>
                  <span className="spinner light" /> Preparing…
                </>
              ) : (
                'Share file'
              )}
            </button>
          </div>
        )}

        <div className="share-block">
          <div>
            <strong>Share a download link</strong>
            <small>Anyone with the link can download the file, no login needed.</small>
          </div>
          <div className="share-link-actions">
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} disabled={!!busy} title="Link valid for">
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  Valid {d === 1 ? '1 day' : `${d} days`}
                </option>
              ))}
            </select>
            <button className={`btn ${nativeShare ? 'ghost' : 'primary'}`} onClick={createLink} disabled={!!busy}>
              {busy === 'link' ? (
                <>
                  <span className="spinner" /> Creating…
                </>
              ) : (
                'Create link'
              )}
            </button>
          </div>
        </div>

        {link && (
          <div className="share-result">
            <div className="share-url">
              <input readOnly value={link.url} onFocus={(e) => e.target.select()} />
              <button className="btn primary sm" onClick={() => copy(link.url, 'url')}>
                {copied === 'url' ? 'Copied ✓' : 'Copy link'}
              </button>
            </div>
            <div className="share-apps">
              <a className="btn ghost sm" href={`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`}>
                Email
              </a>
              <a className="btn ghost sm" href={`https://teams.microsoft.com/share?href=${encodeURIComponent(link.url)}&msgText=${encodeURIComponent(subject)}`} target="_blank" rel="noreferrer">
                Teams
              </a>
              <a className="btn ghost sm" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
                WhatsApp
              </a>
              <button className="btn ghost sm" onClick={() => copy(message, 'msg')}>
                {copied === 'msg' ? 'Copied ✓' : 'Copy message'}
              </button>
            </div>
            <p className="fine">
              Valid until {dateTime(link.expiresAt)}.{' '}
              {isLocalOnly(link.url)
                ? 'This computer is not on a network, so the link only opens here.'
                : isLan(link.url)
                  ? 'The link opens for people on the same office network while the portal is running on this computer.'
                  : ''}
            </p>
          </div>
        )}

        {info && <div className="note">{info}</div>}
        {error && <div className="alert">{error}</div>}

        {links.length > 0 && (
          <div className="share-list">
            <div className="share-list-title">Active links for this report</div>
            {links.map((s) => (
              <div key={s.token} className="share-row">
                <span className={`file-badge ${s.format}`}>{BADGE[s.format] || s.format}</span>
                <span className="share-row-text">
                  <span>
                    by {s.createdBy} · {s.downloads} download{s.downloads === 1 ? '' : 's'}
                  </span>
                  <small>expires {dateTime(s.expiresAt)}</small>
                </span>
                <button className="btn ghost sm" onClick={() => copy(s.url, s.token)}>
                  {copied === s.token ? 'Copied ✓' : 'Copy'}
                </button>
                <button className="btn danger sm" onClick={() => revoke(s.token)}>
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
