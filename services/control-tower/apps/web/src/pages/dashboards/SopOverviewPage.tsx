import { useState } from 'react';
import { Link } from 'react-router';
import {
  type ClientListResponse,
  type DashSop,
  PERMISSIONS,
  SOP_STATE_LABELS,
  SOP_STATES,
  type SopDashboardView,
  STAGE_TEAMS,
  type TeamLoad,
} from '@dss/shared';
import { useApi } from '../../api/use-api.ts';
import { useCan, useCurrentUser } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';
import { type ActiveFilter, FilterBar } from '../../components/FilterBar.tsx';
import { FilterSelect } from '../../components/ListControls.tsx';
import { SlaBadge, StageStatusBadge } from '../sops/badges.tsx';
import { AlertList } from '../../widgets/AlertList.tsx';
import { teamColor } from '../../widgets/colors.ts';
import { DataTable } from '../../widgets/DataTable.tsx';
import { useFilterParams, withQuery } from '../../widgets/filter-params.ts';
import { Heatmap } from '../../widgets/Heatmap.tsx';
import { KpiRow, KpiTile } from '../../widgets/KpiTile.tsx';
import { Panel, PrintButton } from '../../widgets/Panel.tsx';
import { RankedList } from '../../widgets/RankedList.tsx';
import { StagePipeline } from '../../widgets/StagePipeline.tsx';

const FILTERS = ['warehouseId', 'clientId', 'teamKey', 'state', 'from', 'to'];
/** The page filters the register report also offers, carried into every drill-down. */
const DRILL_FILTERS = ['warehouseId', 'clientId', 'teamKey', 'state'];

/** BRS 5.6 SOP Overview: tiles, pipeline, heatmap, team workload, SLA alerts and the register. */
export function SopOverviewPage() {
  const user = useCurrentUser();
  const can = useCan();
  const filters = useFilterParams(FILTERS);
  const { data, error, loading } = useApi<SopDashboardView>(`/dashboard/sop?${filters.query()}`);
  const { data: clients } = useApi<ClientListResponse>(
    can(PERMISSIONS.CLIENTS_VIEW) ? '/clients?pageSize=500&sort=code' : null,
  );

  const drill = Object.fromEntries(filters.query(DRILL_FILTERS));
  const register = (extra: Record<string, string | number>) =>
    withQuery('/reports/register', { ...drill, ...extra });
  const kpis = data?.kpis;

  return (
    <section className="dashboard" aria-busy={loading}>
      <div className="page-header">
        <h1>SOP dashboard</h1>
        <PrintButton />
      </div>

      <FilterBar
        active={activeFilters(filters.get, user.warehouses, clients?.items ?? [])}
        onClear={(names) => filters.update(Object.fromEntries(names.map((n) => [n, null])))}
      >
        <FilterSelect
          label="Warehouse"
          value={filters.get('warehouseId')}
          options={user.warehouses.map((w) => ({ value: String(w.id), text: w.code }))}
          onChange={(value) => filters.update({ warehouseId: value })}
        />
        {clients && (
          <FilterSelect
            label="Client"
            value={filters.get('clientId')}
            options={clients.items.map((c) => ({ value: String(c.id), text: c.code }))}
            onChange={(value) => filters.update({ clientId: value })}
          />
        )}
        <FilterSelect
          label="Team"
          value={filters.get('teamKey')}
          options={STAGE_TEAMS.map((t) => ({ value: t, text: t }))}
          onChange={(value) => filters.update({ teamKey: value })}
        />
        <FilterSelect
          label="Status"
          value={filters.get('state')}
          options={SOP_STATES.map((s) => ({ value: s, text: SOP_STATE_LABELS[s] }))}
          onChange={(value) => filters.update({ state: value })}
        />
        <label className="toolbar-filter">
          <span>Changed from</span>
          <input
            type="date"
            value={filters.get('from') ?? ''}
            onChange={(e) => filters.update({ from: e.target.value || null })}
          />
        </label>
        <label className="toolbar-filter">
          <span>to</span>
          <input
            type="date"
            value={filters.get('to') ?? ''}
            onChange={(e) => filters.update({ to: e.target.value || null })}
          />
        </label>
      </FilterBar>

      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      <KpiRow>
        <KpiTile label="Total SOPs" value={kpis?.total ?? '…'} to={register({})} />
        <KpiTile
          label="In workflow"
          value={kpis?.inWorkflow ?? '…'}
          tone="brand"
          to={register({ state: 'IN_WORKFLOW' })}
        />
        <KpiTile
          label="Awaiting client (MBD)"
          value={kpis?.awaitingClient ?? '…'}
          to={register({ stageNo: 4 })}
        />
        <KpiTile
          label="Awaiting site acknowledgement (OPS)"
          value={kpis?.awaitingSite ?? '…'}
          to={register({ stageNo: 5 })}
        />
        <KpiTile
          label="Over SLA"
          value={kpis?.overSla ?? '…'}
          tone={kpis?.overSla ? 'bad' : 'ok'}
          to={withQuery('/reports/oversla', {
            warehouseId: drill.warehouseId,
            clientId: drill.clientId,
            teamKey: drill.teamKey,
          })}
        />
        <KpiTile
          label="Active and current"
          value={kpis?.activeCurrent ?? '…'}
          tone="ok"
          to={withQuery('/sops', {
            documentStatus: 'ACTIVE',
            warehouseId: drill.warehouseId,
            clientId: drill.clientId,
          })}
        />
      </KpiRow>

      <div className="dashboard-grid">
        <Panel title="Pipeline by stage">
          <StagePipeline
            items={(data?.pipeline ?? []).map((bar) => ({
              key: String(bar.stageNo),
              label: `${bar.stageNo}. ${bar.name}`,
              total: bar.open,
              overSla: bar.overSla,
              to: register({ stageNo: bar.stageNo }),
            }))}
          />
        </Panel>

        <Panel title="Warehouse by stage">
          {data && (
            <Heatmap
              caption="Open SOPs per warehouse and stage"
              rows={data.heat.warehouses.map((w) => ({ key: String(w.id), label: w.code }))}
              columns={data.heat.stages.map((s) => ({
                key: String(s.stageNo),
                label: String(s.stageNo),
                title: `${s.stageNo}. ${s.name}`,
              }))}
              count={(w, s) =>
                data.heat.cells.find((c) => String(c.warehouseId) === w && String(c.stageNo) === s)
                  ?.count ?? 0
              }
              linkFor={(w, s) =>
                withQuery('/reports/drill', {
                  warehouseId: w,
                  stageNo: s,
                  clientId: drill.clientId,
                  teamKey: drill.teamKey,
                })
              }
            />
          )}
        </Panel>

        <Panel title="Team workload">
          <TeamWorkload teams={data?.teams ?? []} register={register} />
        </Panel>

        <Panel title="SLA alerts">
          <AlertList alerts={data?.alerts ?? []} emptyText="No stage is over SLA." />
        </Panel>

        <Panel
          title="SOP register"
          wide
          action={
            data && (
              <span className="no-print">
                {data.register.length < data.registerTotal &&
                  `First ${data.register.length} of ${data.registerTotal}. `}
                <Link to={register({})}>Open the full register</Link>
              </span>
            )
          }
        >
          <SopTable rows={data?.register ?? []} loaded={Boolean(data)} />
        </Panel>
      </div>
    </section>
  );
}

function activeFilters(
  get: (name: string) => string | null,
  warehouses: { id: number; code: string }[],
  clients: { id: number; code: string }[],
): ActiveFilter[] {
  const active: ActiveFilter[] = [];
  const add = (name: string, label: string, value: string | undefined) => {
    if (value) active.push({ name, label, value });
  };
  add(
    'warehouseId',
    'Warehouse',
    warehouses.find((w) => String(w.id) === get('warehouseId'))?.code,
  );
  add(
    'clientId',
    'Client',
    clients.find((c) => String(c.id) === get('clientId'))?.code ?? get('clientId') ?? undefined,
  );
  add('teamKey', 'Team', get('teamKey') ?? undefined);
  const state = get('state');
  add(
    'state',
    'Status',
    state && state in SOP_STATE_LABELS
      ? SOP_STATE_LABELS[state as keyof typeof SOP_STATE_LABELS]
      : undefined,
  );
  add('from', 'Changed from', get('from') ?? undefined);
  add('to', 'Changed to', get('to') ?? undefined);
  return active;
}

function TeamWorkload({
  teams,
  register,
}: {
  teams: TeamLoad[];
  register: (extra: Record<string, string | number>) => string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="team-load">
      {teams.map((t) => (
        <li key={t.teamKey}>
          <div className="team-load-head">
            <span className="legend-swatch" style={{ background: teamColor(t.teamKey) }} />
            <Link to={register({ teamKey: t.teamKey, state: 'IN_WORKFLOW' })}>
              <strong>{t.teamKey}</strong>
            </Link>
            <span>
              {t.open} open
              {t.overSla > 0 && <span className="text-bad">, {t.overSla} over SLA</span>}
            </span>
            <button
              type="button"
              className="button-quiet no-print"
              aria-expanded={open === t.teamKey}
              onClick={() => setOpen(open === t.teamKey ? null : t.teamKey)}
              disabled={t.open === 0}
            >
              {open === t.teamKey ? 'Hide people' : 'By person'}
            </button>
          </div>
          {open === t.teamKey && (
            <RankedList
              color={teamColor(t.teamKey)}
              emptyText="No open stages."
              items={t.assignees.map((a) => ({ key: a.name, label: a.name, value: a.open }))}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/** SOP ID, client, warehouse, stage, team, status pill and days against SLA; overdue highlighted. */
export function SopTable({ rows, loaded }: { rows: DashSop[]; loaded: boolean }) {
  return (
    <DataTable
      caption="SOPs, overdue first"
      loaded={loaded}
      rows={rows}
      rowKey={(s) => s.id}
      rowClass={(s) => (s.stage?.sla === 'OVER_SLA' ? 'row-overdue' : undefined)}
      emptyText="No SOPs match these filters."
      columns={[
        {
          key: 'code',
          label: 'SOP ID',
          sortValue: (s) => s.code,
          render: (s) => (
            <>
              <Link to={`/sops/${s.id}`}>{s.code}</Link>
              <div className="field-hint">{s.title}</div>
            </>
          ),
        },
        {
          key: 'client',
          label: 'Client',
          sortValue: (s) => s.clientCode ?? '',
          render: (s) =>
            s.clientId ? (
              <Link to={`/dashboard/clients/${s.clientId}`}>{s.clientCode}</Link>
            ) : (
              'General'
            ),
        },
        {
          key: 'warehouse',
          label: 'Warehouse',
          sortValue: (s) => s.warehouseCode,
          render: (s) => (
            <Link to={`/dashboard/warehouses/${s.warehouseId}`}>{s.warehouseCode}</Link>
          ),
        },
        {
          key: 'stage',
          label: 'Stage',
          sortValue: (s) => s.stage?.stageNo ?? null,
          render: (s) =>
            s.stage
              ? `${s.stage.stageNo}. ${s.stage.name}`
              : s.activeVersion
                ? 'Active'
                : 'Not started',
        },
        {
          key: 'team',
          label: 'Team',
          sortValue: (s) => s.stage?.teamKey ?? null,
          render: (s) =>
            s.stage ? (
              <>
                {s.stage.teamKey}
                <div className="field-hint">{s.stage.assigneeName ?? 'Not assigned'}</div>
              </>
            ) : (
              ''
            ),
        },
        {
          key: 'status',
          label: 'Status',
          render: (s) =>
            s.stage ? (
              <>
                <StageStatusBadge status={s.stage.status} /> <SlaBadge sla={s.stage.sla} />
              </>
            ) : (
              <span className="field-hint">No workflow running</span>
            ),
        },
        {
          key: 'days',
          label: 'Days against SLA',
          numeric: true,
          sortValue: (s) => (s.stage ? s.stage.daysOverdue * 1000 + s.stage.daysInStage : null),
          render: (s) =>
            s.stage ? (
              <>
                {s.stage.daysInStage} in stage
                {s.stage.daysOverdue > 0 && (
                  <div className="text-bad">{s.stage.daysOverdue} SLA days over</div>
                )}
              </>
            ) : (
              ''
            ),
        },
      ]}
    />
  );
}
