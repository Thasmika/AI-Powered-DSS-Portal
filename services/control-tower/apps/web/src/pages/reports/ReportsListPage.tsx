import { Link } from 'react-router';
import { REPORT_CATEGORIES, type ReportListItem } from '@dss/shared';
import { useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';

/** The 17 reports (Decision Log 3.2), grouped, with what the person may do with each. */
export function ReportsListPage() {
  const { data, error } = useApi<ReportListItem[]>('/reports');
  const groups = Object.values(REPORT_CATEGORIES).map((category) => ({
    category,
    items: (data ?? []).filter((r) => r.category === category),
  }));

  return (
    <section>
      <h1>Reports</h1>
      <p className="lead">
        Every report shows only the SOPs and warehouses you may see. Downloading a report needs the
        export right; ask the DSS Manager if you need one you do not have.
      </p>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      {!data && !error && <p className="page-loading">Loading…</p>}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Report</th>
            <th scope="col">What it shows</th>
            <th scope="col">Download</th>
          </tr>
        </thead>
        {groups
          .filter((g) => g.items.length > 0)
          .map((g) => (
            <tbody key={g.category}>
              <tr className="group-row">
                <th colSpan={3} scope="colgroup">
                  {g.category}
                </th>
              </tr>
              {g.items.map((r) => (
                <tr key={r.key}>
                  <td>
                    {r.canView ? (
                      <Link to={`/reports/${r.key}`}>{r.name}</Link>
                    ) : (
                      <span className="field-hint">{r.name}</span>
                    )}
                  </td>
                  <td>{r.description}</td>
                  <td>
                    {r.canExport ? (
                      <span className="status status-ok">Allowed</span>
                    ) : (
                      <span className="status status-muted">
                        {r.canView ? 'View only' : 'No access'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
      </table>
    </section>
  );
}
