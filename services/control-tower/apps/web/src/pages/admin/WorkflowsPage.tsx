import { type FormEvent, useState } from 'react';
import {
  type StageTeam,
  STAGE_TEAMS,
  type UpdateWorkflowDefinitionRequest,
  updateWorkflowDefinitionRequestSchema,
  type WorkflowDefinitionView,
} from '@dss/shared';
import { api, ApiError } from '../../api/client.ts';
import { issuesFromZod, toApiError, useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { formatDateTime } from '../../format.ts';

type StageEdit = UpdateWorkflowDefinitionRequest['stages'][number];

function editable(definition: WorkflowDefinitionView): StageEdit[] {
  return definition.stages.map((s) => ({
    stageNo: s.stageNo,
    name: s.name,
    teamKey: s.teamKey,
    slaDays: s.slaDays,
    evidence: s.evidence,
    applies: s.applies,
    allowReturn: s.allowReturn,
  }));
}

/**
 * The Workflows screen (PLT-03, PLT-13): stage names, owning teams, SLA days, evidence,
 * which stages apply and which may send an SOP back. Workflows already running keep the
 * rules they started with (A-06); only new ones use a change.
 */
export function WorkflowsPage() {
  const { data, error, replace } = useApi<WorkflowDefinitionView[]>('/workflow-definitions');
  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!data) return <p>Loading…</p>;
  const list = data;
  return (
    <section>
      <h1>Workflows</h1>
      <p className="field-hint">
        Changes apply to workflows started after the save. Every save is kept in the audit log. SLA
        days count working days only. What each stage does is fixed; a new kind of stage needs a
        code change.
      </p>
      {list.map((definition) => (
        <DefinitionForm
          key={`${definition.key}-${definition.version}`}
          definition={definition}
          onSaved={(saved) => replace(list.map((d) => (d.key === saved.key ? saved : d)))}
        />
      ))}
    </section>
  );
}

function DefinitionForm({
  definition,
  onSaved,
}: {
  definition: WorkflowDefinitionView;
  onSaved: (saved: WorkflowDefinitionView) => void;
}) {
  const [stages, setStages] = useState<StageEdit[]>(() => editable(definition));
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = JSON.stringify(stages) !== JSON.stringify(editable(definition));

  const change = (stageNo: number, patch: Partial<StageEdit>) =>
    setStages((list) => list.map((s) => (s.stageNo === stageNo ? { ...s, ...patch } : s)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = updateWorkflowDefinitionRequestSchema.safeParse({ stages });
    if (!parsed.success) {
      setError(new ApiError(400, 'Check the stages below', issuesFromZod(parsed.error)));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await api<WorkflowDefinitionView>(`/workflow-definitions/${definition.key}`, {
          method: 'PUT',
          body: parsed.data,
        }),
      );
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  const issue = (index: number, field: string) => error?.issueFor(`stages.${index}.${field}`);
  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      <h2>{definition.name}</h2>
      <p className="field-hint">
        Version {definition.version}.{' '}
        {definition.updatedBy
          ? `Last saved by ${definition.updatedBy}, ${formatDateTime(definition.updatedAt)}.`
          : 'Not changed since set-up.'}
      </p>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <table className="data-table definition-table">
        <thead>
          <tr>
            <th scope="col">No.</th>
            <th scope="col">Stage name</th>
            <th scope="col">Team</th>
            <th scope="col">SLA days</th>
            <th scope="col">Evidence</th>
            <th scope="col">Applies</th>
            <th scope="col">Can send back</th>
          </tr>
        </thead>
        <tbody>
          {stages.map((stage, index) => {
            const locks = definition.stages[index];
            const problems = ['name', 'slaDays', 'evidence', 'applies', 'allowReturn']
              .map((field) => issue(index, field))
              .filter(Boolean);
            return (
              <tr key={stage.stageNo}>
                <td>{stage.stageNo}</td>
                <td>
                  <input
                    type="text"
                    aria-label={`Stage ${stage.stageNo} name`}
                    value={stage.name}
                    maxLength={100}
                    onChange={(e) => change(stage.stageNo, { name: e.target.value })}
                  />
                  {problems.map((p) => (
                    <div key={p} className="field-error">
                      {p}
                    </div>
                  ))}
                </td>
                <td>
                  <select
                    aria-label={`Stage ${stage.stageNo} team`}
                    value={stage.teamKey}
                    onChange={(e) =>
                      change(stage.stageNo, { teamKey: e.target.value as StageTeam })
                    }
                  >
                    {STAGE_TEAMS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    type="number"
                    aria-label={`Stage ${stage.stageNo} SLA days`}
                    min={1}
                    max={365}
                    value={stage.slaDays}
                    onChange={(e) => change(stage.stageNo, { slaDays: Number(e.target.value) })}
                  />
                </td>
                <td>
                  <input
                    type="text"
                    aria-label={`Stage ${stage.stageNo} evidence`}
                    value={stage.evidence}
                    maxLength={500}
                    onChange={(e) => change(stage.stageNo, { evidence: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Stage ${stage.stageNo} applies`}
                    checked={stage.applies}
                    disabled={locks.appliesLocked}
                    onChange={(e) => change(stage.stageNo, { applies: e.target.checked })}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Stage ${stage.stageNo} can send back`}
                    checked={stage.allowReturn}
                    disabled={locks.returnLocked}
                    onChange={(e) => change(stage.stageNo, { allowReturn: e.target.checked })}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy || !changed}>
          {busy ? 'Saving…' : 'Save this workflow'}
        </button>
        {changed && (
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              setStages(editable(definition));
              setError(null);
            }}
          >
            Undo changes
          </button>
        )}
      </div>
    </form>
  );
}
