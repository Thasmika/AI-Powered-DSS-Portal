/** The Save and Cancel buttons under a form. */
export function FormActions({
  busy,
  label,
  onCancel,
}: {
  busy: boolean;
  label: string;
  onCancel: () => void;
}) {
  return (
    <div className="form-actions">
      <button type="submit" className="button-primary" disabled={busy}>
        {busy ? 'Saving…' : label}
      </button>
      <button type="button" className="button-secondary" onClick={onCancel} disabled={busy}>
        Cancel
      </button>
    </div>
  );
}
