import { type FormEvent, useState } from 'react';
import {
  NOTIFICATION_TEMPLATE_DEFAULTS,
  type NotificationTemplateView,
  TEMPLATE_PLACEHOLDERS,
} from '@dss/shared';
import { api, type ApiError } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { formatDateTime } from '../../format.ts';

/**
 * The wording of every notice and whether it goes in-app, by e-mail or both (PLT-07, Step 8).
 * Who gets a notice and when is fixed by the rules shown with each template.
 */
export function NotificationTemplatesPage() {
  const { data, error, replace } = useApi<NotificationTemplateView[]>('/notification-templates');
  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!data) return <p>Loading…</p>;
  const list = data;
  return (
    <section>
      <h1>Notice templates</h1>
      <p className="field-hint">
        Placeholders: {TEMPLATE_PLACEHOLDERS.map((p) => `{${p}}`).join(', ')}. Every change is kept
        in the audit log and is used for the next notice.
      </p>
      {data.map((template) => (
        <TemplateCard
          key={template.kind}
          template={template}
          onSaved={(saved) => replace(list.map((t) => (t.kind === saved.kind ? saved : t)))}
        />
      ))}
    </section>
  );
}

function TemplateCard({
  template,
  onSaved,
}: {
  template: NotificationTemplateView;
  onSaved: (template: NotificationTemplateView) => void;
}) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [sendInApp, setSendInApp] = useState(template.sendInApp);
  const [sendEmail, setSendEmail] = useState(template.sendEmail);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const id = `template-${template.kind}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setDone(false);
    setBusy(true);
    try {
      const saved = await api<NotificationTemplateView>(
        `/notification-templates/${template.kind}`,
        { method: 'PUT', body: { subject, body, sendInApp, sendEmail } },
      );
      onSaved(saved);
      setDone(true);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  }

  function restoreDefault() {
    const fallback = NOTIFICATION_TEMPLATE_DEFAULTS[template.kind];
    setSubject(fallback.subject);
    setBody(fallback.body);
    setDone(false);
  }

  const changedBy = template.updatedBy
    ? `Last changed by ${template.updatedBy}, ${formatDateTime(template.updatedAt)}.`
    : 'Default wording.';
  const subjectError = error?.issueFor('subject');
  const bodyError = error?.issueFor('body');

  return (
    <form className="card card-wide template-card" onSubmit={submit} noValidate>
      <h2>{template.label}</h2>
      <p className="field-hint">
        {template.rule}. {changedBy}
      </p>
      {error && !subjectError && !bodyError && (
        <FormMessage kind="error">{error.message}</FormMessage>
      )}
      <div className={`field${subjectError ? ' field-invalid' : ''}`}>
        <label htmlFor={`${id}-subject`}>Subject</label>
        <input
          id={`${id}-subject`}
          value={subject}
          maxLength={255}
          aria-invalid={Boolean(subjectError)}
          onChange={(e) => {
            setSubject(e.target.value);
            setDone(false);
          }}
        />
        {subjectError && <div className="field-error">{subjectError}</div>}
      </div>
      <div className={`field${bodyError ? ' field-invalid' : ''}`}>
        <label htmlFor={`${id}-body`}>Message</label>
        <textarea
          id={`${id}-body`}
          rows={6}
          value={body}
          aria-invalid={Boolean(bodyError)}
          onChange={(e) => {
            setBody(e.target.value);
            setDone(false);
          }}
        />
        {bodyError && <div className="field-error">{bodyError}</div>}
      </div>
      <div className="template-channels">
        <label>
          <input
            type="checkbox"
            checked={sendInApp}
            onChange={(e) => {
              setSendInApp(e.target.checked);
              setDone(false);
            }}
          />{' '}
          In the app (bell)
        </label>
        <label>
          <input
            type="checkbox"
            checked={sendEmail}
            onChange={(e) => {
              setSendEmail(e.target.checked);
              setDone(false);
            }}
          />{' '}
          By e-mail
        </label>
      </div>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="button-quiet" onClick={restoreDefault}>
          Use the default wording
        </button>
        {done && <span className="setting-saved">Saved</span>}
      </div>
    </form>
  );
}
