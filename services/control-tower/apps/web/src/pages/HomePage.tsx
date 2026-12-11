import { Link } from 'react-router';
import { type HomeView, PERIOD_LABELS, PERIODS, PERMISSIONS } from '@dss/shared';
import { useApi } from '../api/use-api.ts';
import { useCan, useCurrentUser } from '../auth/auth-context.ts';
import { FormMessage } from '../components/Field.tsx';
import { type ActiveFilter, FilterBar } from '../components/FilterBar.tsx';
import { FilterSelect } from '../components/ListControls.tsx';
import { formatDateTime } from '../format.ts';
import { AlertList } from '../widgets/AlertList.tsx';
import { STATUS_COLORS, teamColor } from '../widgets/colors.ts';
import { DataTable } from '../widgets/DataTable.tsx';
import { Donut } from '../widgets/Donut.tsx';
import { GLOBAL_FILTERS, useFilterParams, withQuery } from '../widgets/filter-params.ts';
import { KpiRow, KpiTile } from '../widgets/KpiTile.tsx';
import { Panel, PrintButton } from '../widgets/Panel.tsx';
import { StackedBar } from '../widgets/StackedBar.tsx';
import { SlaBadge, StageStatusBadge } from './sops/badges.tsx';

/**
 * The Control Tower home (BRS section 4), laid out as a control board: the filters and KPI
 * tiles across the top, the work across warehouses, teams and modules in the main column,
 * and what needs attention now (alerts, my tasks) in the rail on the right.
 */
export function HomePage() {
  const user = useCurrentUser();
  const can = useCan();
  const filters = useFilterParams(GLOBAL_FILTERS);
  const { data, error, loading } = useApi<HomeView>(`/dashboard/home?${filters.query()}`);

  const warehouseId = filters.get('warehouseId');
  const period = data?.period ?? 'month';
  const kpis = data?.kpis;

  const active: ActiveFilter[] = [];
  const warehouse = user.warehouses.find((w) => String(w.id) === warehouseId);
  if (warehouse) active.push({ name: 'warehouseId', label: 'Warehouse', value: warehouse.code });
  const chosenPeriod = filters.get('period');
  if (chosenPeriod && chosenPeriod !== 'month' && chosenPeriod in PERIOD_LABELS) {
    active.push({
      name: 'period',
      label: 'Period',
      value: PERIOD_LABELS[chosenPeriod as keyof typeof PERIOD_LABELS],
    });
  }
  const module = user.modules.find((m) => m.key === filters.get('module'));
  if (module) active.push({ name: 'module', label: 'Module', value: module.name });

  return (
    <section className="dashboard" aria-busy={loading}>
      <div className="page-header">
        <div>
          <h1>Control Tower</h1>
          <p className="page-subtitle">
            Welcome, {user.fullName}. Work across every module you can see.
          </p>
        </div>
        <PrintButton />
      </div>

      <FilterBar
        active={active}
        onClear={(names) => filters.update(Object.fromEntries(names.map((n) => [n, null])))}
      >
        <FilterSelect
          label="Warehouse"
          value={warehouseId}
          options={user.warehouses.map((w) => ({ value: String(w.id), text: w.code }))}
          onChange={(value) => filters.update({ warehouseId: value })}
        />
        <label className="toolbar-filter">
          <span>Period</span>
          <select
            value={filters.get('period') ?? 'month'}
            onChange={(e) => filters.update({ period: e.target.value })}
          >
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {PERIOD_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
        <FilterSelect
          label="Module"
          value={filters.get('module')}
          options={user.modules.map((m) => ({ value: m.key, text: m.name }))}
          onChange={(value) => filters.update({ module: value })}
        />
      </FilterBar>

      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      <KpiRow>
        <KpiTile
          label="Open work items"
          value={kpis?.openItems ?? '…'}
          tone="brand"
          to={withQuery('/reports/register', { state: 'IN_WORKFLOW', warehouseId })}
        />
        <KpiTile
          label="Over SLA"
          value={kpis?.overSla ?? '…'}
          tone={kpis?.overSla ? 'bad' : 'ok'}
          to={withQuery('/reports/oversla', { warehouseId })}
        />
        <KpiTile
          label="Completed"
          value={kpis?.completed ?? '…'}
          hint={data?.periodLabel}
          tone="ok"
          to={withQuery('/reports/cycle', { period, warehouseId })}
        />
        <KpiTile
          label="Average cycle time"
          value={
            kpis ? (kpis.avgCycleDays === null ? 'No data' : `${kpis.avgCycleDays} days`) : '…'
          }
          hint="Stage 1 start to completion"
          to={withQuery('/reports/cycle', { period, warehouseId })}
        />
      </KpiRow>

      <div className="control-board">
        <div className="board-main">
          <Panel title="Work items by warehouse">
            <StackedBar
              caption="Completed, in progress and over SLA work per warehouse"
              items={(data?.byWarehouse ?? []).map((w) => ({
                key: String(w.warehouseId),
                label: w.code,
                to: can(PERMISSIONS.SOPS_VIEW)
                  ? `/dashboard/warehouses/${w.warehouseId}`
                  : undefined,
                segments: [
                  {
                    key: 'completed',
                    label: `Completed (${data?.periodLabel.toLowerCase()})`,
                    value: w.completed,
                    color: STATUS_COLORS.completed,
                    to: withQuery('/reports/cycle', { period, warehouseId: w.warehouseId }),
                  },
                  {
                    key: 'progress',
                    label: 'In progress',
                    value: w.inProgress,
                    color: STATUS_COLORS.inProgress,
                    to: withQuery('/reports/register', {
                      state: 'IN_WORKFLOW',
                      warehouseId: w.warehouseId,
                    }),
                  },
                  {
                    key: 'over',
                    label: 'Over SLA',
                    value: w.overSla,
                    color: STATUS_COLORS.overSla,
                    to: withQuery('/reports/oversla', { warehouseId: w.warehouseId }),
                  },
                ],
              }))}
            />
          </Panel>

          <Panel title="Module health">
            <DataTable
              caption="One row per module"
              loaded={Boolean(data)}
              rows={data?.modules ?? []}
              rowKey={(m) => m.key}
              emptyText="No module is switched on for you."
              columns={[
                {
                  key: 'name',
                  label: 'Module',
                  render: (m) => (
                    <>
                      {m.link ? <Link to={m.link}>{m.name}</Link> : m.name}
                      <CompletionBar percent={m.completionPercent} />
                    </>
                  ),
                },
                { key: 'open', label: 'Open', numeric: true, render: (m) => m.open },
                {
                  key: 'completed',
                  label: 'Completed',
                  numeric: true,
                  render: (m) => m.completed,
                },
              ]}
            />
          </Panel>
        </div>

        <aside className="board-rail" aria-label="Needs attention">
          <Panel title="Alerts">
            <AlertList alerts={data?.alerts ?? []} emptyText="Nothing needs attention." />
          </Panel>

          <Panel
            title="My tasks"
            action={
              <Link to="/tasks" className="no-print">
                All my tasks{data ? ` (${data.myTasksTotal})` : ''}
              </Link>
            }
          >
            {data && data.myTasks.length === 0 ? (
              <p className="empty-state">Nothing is waiting for you.</p>
            ) : (
              <ul className="task-list">
                {(data?.myTasks ?? []).map((t) => (
                  <li
                    key={`${t.kind}-${t.stageTaskId}`}
                    className={t.sla === 'OVER_SLA' ? 'task-late' : undefined}
                  >
                    <Link to={t.link} className="task-title">
                      {t.sopCode}
                      <span className="visually-hidden">
                        , {t.kind === 'REVIEW' ? 'review' : 'open'}
                      </span>
                    </Link>
                    <span className="task-stage">
                      {t.kind === 'REVIEW' ? t.stageName : `${t.stageNo}. ${t.stageName}`}
                    </span>
                    <span className="task-meta">
                      <StageStatusBadge status={t.status} /> <SlaBadge sla={t.sla} />
                      <span className="field-hint">Due {formatDateTime(t.dueAt, 'not set')}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Open items by responsible team">
            <Donut
              caption="Open items per team"
              centerLabel="open"
              slices={(data?.byTeam ?? []).map((t) => ({
                key: t.teamKey,
                label: t.teamKey,
                value: t.open,
                color: teamColor(t.teamKey),
                to: withQuery('/reports/register', {
                  state: 'IN_WORKFLOW',
                  teamKey: t.teamKey,
                  warehouseId,
                }),
              }))}
            />
          </Panel>
        </aside>
      </div>
    </section>
  );
}

function CompletionBar({ percent }: { percent: number | null }) {
  if (percent === null) return <span className="field-hint completion">No work yet</span>;
  return (
    <span className="completion">
      <span className="completion-track" aria-hidden="true">
        <span className="completion-fill" style={{ width: `${percent}%` }} />
      </span>
      {percent}% done
    </span>
  );
}
