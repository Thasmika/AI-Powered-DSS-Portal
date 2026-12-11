import type { UserStatus } from '@dss/shared';

const STATUS: Record<UserStatus, { text: string; tone: string }> = {
  ACTIVE: { text: 'Active', tone: 'ok' },
  INVITED: { text: 'Invited', tone: 'warn' },
  LOCKED: { text: 'Locked', tone: 'error' },
  DISABLED: { text: 'Disabled', tone: 'muted' },
};

/** Account status as colour plus text (12.1). */
export function StatusBadge({ status }: { status: UserStatus }) {
  const { text, tone } = STATUS[status];
  return <span className={`status status-${tone}`}>{text}</span>;
}
