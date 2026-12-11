import { checkPassword, PASSWORD_MAX_LENGTH, type PasswordProblem } from '@dss/shared';

/**
 * Live feedback while typing a new password, using the same rule as the server
 * (Step 2 guide 7.1). The server still checks it, including the e-mail name
 * when the page does not know the full address.
 */
export function PasswordRules({
  password,
  confirm,
  email,
  minLength,
}: {
  password: string;
  confirm: string;
  email: string;
  minLength: number;
}) {
  const problems = new Set<PasswordProblem>(checkPassword(password, { email, minLength }));
  const rules = [
    {
      ok: password.length > 0 && !problems.has('TOO_SHORT') && !problems.has('TOO_LONG'),
      text: `${minLength} to ${PASSWORD_MAX_LENGTH} characters`,
    },
    { ok: password.length > 0 && !problems.has('COMMON'), text: 'Not a common password' },
    ...(email
      ? [
          {
            ok: password.length > 0 && !problems.has('CONTAINS_EMAIL_NAME'),
            text: 'Does not contain your e-mail name',
          },
        ]
      : []),
    { ok: confirm.length > 0 && confirm === password, text: 'Both passwords match' },
  ];
  return (
    <ul className="password-rules" aria-label="Password rules">
      {rules.map((rule) => (
        <li key={rule.text} className={rule.ok ? 'rule-ok' : 'rule-open'}>
          <span aria-hidden="true">{rule.ok ? '✓' : '○'}</span> {rule.text}
          <span className="visually-hidden">{rule.ok ? ' (met)' : ' (not met yet)'}</span>
        </li>
      ))}
    </ul>
  );
}
