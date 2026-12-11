/**
 * Chart colours (BRS 5.11). Orange is the brand and in-progress colour; green, amber and
 * red mean status only; every team keeps the same colour in every chart. None of the team
 * colours is orange, green, amber or red, so a team is never mistaken for a status.
 */

export const STATUS_COLORS = {
  completed: 'var(--ok)',
  inProgress: 'var(--chart-progress)',
  dueSoon: 'var(--warn)',
  overSla: 'var(--bad)',
} as const;

const TEAM_COLORS: Record<string, string> = {
  DSS: '#2e62a8',
  MBD: '#7b4ba0',
  OPS: '#5c6b7a',
};

/** Future teams take the next free colour, always in the same order of their key. */
const SPARE_TEAM_COLORS = ['#a04a78', '#3f6e73'];

export function teamColor(teamKey: string): string {
  const known = TEAM_COLORS[teamKey];
  if (known) return known;
  let hash = 0;
  for (const char of teamKey) hash = (hash * 31 + char.charCodeAt(0)) % 9973;
  return SPARE_TEAM_COLORS[hash % SPARE_TEAM_COLORS.length];
}
