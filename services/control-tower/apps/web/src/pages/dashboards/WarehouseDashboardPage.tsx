import { Link, useParams } from 'react-router';
import type { WarehouseDashboardView } from '@dss/shared';
import { useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { SlaBadge, StageStatusBadge } from '../sops/badges.tsx';
import { DataTable } from '../../widgets/DataTable.tsx';
import { withQuery } from '../../widgets/filter-params.ts';
import { KpiRow, KpiTile } from '../../widgets/KpiTile.tsx';
import { Panel, PrintButton } from '../../widgets/Panel.tsx';
import { SopTable } from './SopOverviewPage.tsx';

/** BRS 5.6 Warehouse view: KPIs, the client list with SOP status, acknowledgements pending. */
export function WarehouseDashboardPage() {
  const { id } = useParams();
  const { data, error } = useApi<WarehouseDashboardView>(`/dashboard/warehouses/${id}`);
  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!data) return <p className="page-loading">Loading…</p>;

  const { warehouse, kpis } = data;
  const register = (extra: Record<string, string | number>) =>
    withQuery('/reports/register', { warehouseId: warehouse.id, ...extra });

  return (
    <section className="dashboard">
      <p className="breadcrumb no-print">
        <Link to={withQuery('/dashboard/sop', { warehouseId: warehouse.id })}>SOP overview</Link>
      </p>
      <div className="page-header">
        <h1>
          {warehouse.code} {warehouse.name}
        </h1>
        <PrintButton />
      </div>
      <p className="lead">Site Head: {warehouse.siteHead ?? 'Not set'}</p>

      <KpiRow>
        <KpiTile label="Total SOPs" value={kpis.total} to={register({})} />
        <KpiTile
          label="In workflow"
          value={kpis.inWorkflow}
          tone="brand"
          to={register({ state: 'IN_WORKFLOW' })}
        />
        <KpiTile
          label="Awaiting client (MBD)"
          value={kpis.awaitingClient}
          to={register({ stageNo: 4 })}
        />
        <KpiTile
          label="Awaiting site acknowledgement"
          value={kpis.awaitingSite}
          to={register({ stageNo: 5 })}
        />
        <KpiTile
          label="Over SLA"
          value={kpis.overSla}
          tone={kpis.overSla ? 'bad' : 'ok'}
          to={withQuery('/reports/oversla', { warehouseId: warehouse.id })}
        />
        <KpiTile
          label="SOP coverage"
          value={kpis.coverage.percent === null ? 'No clients' : `${kpis.coverage.percent}%`}
          hint={`${kpis.coverage.part} of ${kpis.coverage.whole} clients with an Active SOP`}
          tone={kpis.coverage.percent === 100 ? 'ok' : 'warn'}
          to={withQuery('/reports/coverage', { warehouseId: warehouse.id })}
        />
      </KpiRow>

      <div className="dashboard-grid">
        <Panel title="Acknowledgements pending" wide>
          <SopTable rows={data.acknowledgements} loaded />
        </Panel>

        <Panel title="Clients and their SOP status" wide>
          <DataTable
            caption="One row per active client of the warehouse"
            rows={data.clients}
            rowKey={(r) => r.clientId}
            rowClass={(r) => (r.sop?.stage?.sla === 'OVER_SLA' ? 'row-overdue' : undefined)}
            emptyText="No active clients are linked to this warehouse."
            columns={[
              {
                key: 'client',
                label: 'Client',
                sortValue: (r) => r.clientCode,
                render: (r) => (
                  <>
                    <Link to={`/dashboard/clients/${r.clientId}`}>{r.clientCode}</Link>
                    <div className="field-hint">{r.clientName}</div>
                  </>
                ),
              },
              {
                key: 'sop',
                label: 'SOP',
                render: (r) =>
                  r.sop ? (
                    <Link to={`/sops/${r.sop.id}`}>{r.sop.code}</Link>
                  ) : (
                    <span className="field-hint">Not registered</span>
                  ),
              },
              {
                key: 'active',
                label: 'Active version',
                render: (r) =>
                  r.covered ? (
                    <span className="status status-ok">
                      {r.sop?.activeVersion?.code}
                      {r.sop?.activeVersion?.addendumPending ? ', addendum pending' : ''}
                    </span>
                  ) : (
                    <span className="status status-error">No Active SOP</span>
                  ),
              },
              {
                key: 'work',
                label: 'Current work',
                render: (r) =>
                  r.sop?.stage ? (
                    <>
                      {r.sop.stage.stageNo}. {r.sop.stage.name}{' '}
                      <StageStatusBadge status={r.sop.stage.status} />{' '}
                      <SlaBadge sla={r.sop.stage.sla} />
                    </>
                  ) : (
                    <span className="field-hint">No workflow running</span>
                  ),
              },
            ]}
          />
        </Panel>

        {data.general && (
          <Panel title="Warehouse-level SOP" wide>
            <SopTable rows={[data.general]} loaded />
          </Panel>
        )}
      </div>
    </section>
  );
}
