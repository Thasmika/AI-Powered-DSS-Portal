import { Link, useParams } from 'react-router';
import type { ClientDashboardView, DocumentStatus } from '@dss/shared';
import { useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { formatDateTime } from '../../format.ts';
import { DocumentStatusBadge, SlaBadge, StageStatusBadge } from '../sops/badges.tsx';
import { DataTable } from '../../widgets/DataTable.tsx';
import { withQuery } from '../../widgets/filter-params.ts';
import { Panel, PrintButton } from '../../widgets/Panel.tsx';
import { Timeline } from '../../widgets/Timeline.tsx';

/** BRS 5.6 Client view: the client's SOPs, Active and Obsolete versions, addendum and history. */
export function ClientDashboardPage() {
  const { id } = useParams();
  const { data, error } = useApi<ClientDashboardView>(`/dashboard/clients/${id}`);
  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!data) return <p className="page-loading">Loading…</p>;
  const { client } = data;

  return (
    <section className="dashboard">
      <p className="breadcrumb no-print">
        <Link to={withQuery('/dashboard/sop', { clientId: client.id })}>SOP overview</Link>
      </p>
      <div className="page-header">
        <h1>
          {client.code} {client.name}
        </h1>
        <PrintButton />
      </div>
      <p className="lead">MBD owner: {client.mbdOwner ?? 'Not set'}</p>

      <div className="dashboard-grid">
        {data.sops.length === 0 && (
          <Panel title="SOPs" wide>
            <p className="field-hint">No SOP is registered for this client yet.</p>
          </Panel>
        )}
        {data.sops.map(({ sop, versions }) => (
          <Panel
            key={sop.id}
            wide
            title={`${sop.code}, ${sop.warehouseCode}`}
            action={
              <Link to={`/sops/${sop.id}`} className="no-print">
                Open the SOP
              </Link>
            }
          >
            <p>
              {sop.title}.{' '}
              {sop.stage ? (
                <>
                  Now at stage {sop.stage.stageNo}. {sop.stage.name} ({sop.stage.teamKey},{' '}
                  {sop.stage.assigneeName ?? 'not assigned'}){' '}
                  <StageStatusBadge status={sop.stage.status} /> <SlaBadge sla={sop.stage.sla} />
                </>
              ) : (
                'No workflow running.'
              )}
            </p>
            <DataTable
              caption={`Versions of ${sop.code}`}
              rows={versions}
              rowKey={(v) => v.code}
              emptyText="No versions yet."
              columns={[
                { key: 'code', label: 'Version', render: (v) => v.code },
                {
                  key: 'status',
                  label: 'Document status',
                  render: (v) => (
                    <DocumentStatusBadge status={v.documentStatus as DocumentStatus} />
                  ),
                },
                {
                  key: 'effective',
                  label: 'Effective',
                  render: (v) => formatDateTime(v.effectiveAt, 'Not yet'),
                },
                {
                  key: 'addendum',
                  label: 'Addendum',
                  render: (v) =>
                    v.documentStatus !== 'ACTIVE' && v.documentStatus !== 'OBSOLETE' ? (
                      ''
                    ) : v.addendumPending ? (
                      <span className="status status-warn">Addendum pending</span>
                    ) : (
                      <span className="status status-ok">Addendum updated</span>
                    ),
                },
                {
                  key: 'superseded',
                  label: 'Superseded by',
                  render: (v) => v.supersededBy ?? '',
                },
              ]}
            />
          </Panel>
        ))}

        <Panel title="History" wide>
          <Timeline
            emptyText="No changes recorded yet."
            items={data.history.map((h, index) => ({
              key: `${h.occurredAt}-${index}`,
              when: formatDateTime(h.occurredAt),
              title: `${h.sopCode}: ${h.action.replaceAll('_', ' ').toLowerCase()}`,
              detail: h.actor ?? 'System',
            }))}
          />
        </Panel>
      </div>
    </section>
  );
}
