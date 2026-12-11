import { Link } from 'react-router';
import { ALERT_SEVERITY_LABELS, type AlertSeverity, type DashAlert } from '@dss/shared';

const SEVERITY_CLASS: Record<AlertSeverity, string> = {
  CRITICAL: 'alert-critical',
  WARNING: 'alert-warning',
  POSITIVE: 'alert-positive',
};

/** Overdue, long-waiting and good-news items, colour plus a severity label (BRS 4 element 5). */
export function AlertList({ alerts, emptyText }: { alerts: DashAlert[]; emptyText: string }) {
  if (alerts.length === 0) return <p className="field-hint">{emptyText}</p>;
  return (
    <ul className="alerts">
      {alerts.map((alert, index) => (
        <li key={`${alert.link}-${index}`} className={`alert ${SEVERITY_CLASS[alert.severity]}`}>
          <span className="alert-severity">{ALERT_SEVERITY_LABELS[alert.severity]}</span>
          <Link to={alert.link} className="alert-title">
            {alert.title}
          </Link>
          <span className="alert-detail">{alert.detail}</span>
        </li>
      ))}
    </ul>
  );
}
