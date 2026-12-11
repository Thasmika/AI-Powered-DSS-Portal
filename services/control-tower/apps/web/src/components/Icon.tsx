/** Line icons on a 24 px grid, drawn in the text colour. They always sit next to a text label. */
const PATHS = {
  home: 'M4 11 12 4l8 7M6 9.5V20h4.5v-5h3v5H18V9.5',
  tasks: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  queue: 'M4 5h16v4H4zM4 11h16v4H4zM4 17h10',
  reports: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7M9 9h3',
  dashboard: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z',
  library: 'M5 4h4v16H5zM10 4h4v16h-4zM15.5 4.5l3.5 1-3.8 14.6-3.5-1',
  archive: 'M3 5h18v4H3zM5 9v10h14V9M10 13h4',
  clients:
    'M4 20v-1a5 5 0 0 1 10 0v1M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M16 14a4 4 0 0 1 4 4v2M15 4.3a3.5 3.5 0 0 1 0 6.4',
  warehouse: 'M3 9 12 4l9 5v11H3zM7 20v-7h10v7M7 16h10',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  users: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M5 20a7 7 0 0 1 14 0',
  team: 'M7 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M17 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M2 19a5 5 0 0 1 10 0M12 19a5 5 0 0 1 10 0',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 12l2-1-1-3-2.2.3-1.4-1.4L16.7 4.7 14 3.5 13 5.5h-2L10 3.5 7.3 4.7l.3 2.2-1.4 1.4L4 8 3 11l2 1-2 1 1 3 2.2-.3 1.4 1.4-.3 2.2 2.7 1.2 1-2h2l1 2 2.7-1.2-.3-2.2 1.4-1.4L20 16l1-3z',
  workflow:
    'M5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4M19 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4M5 7v4a3 3 0 0 0 3 3h8a3 3 0 0 1 3 3',
  notice: 'M4 6h16v10H8l-4 4z',
  modules: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  cleanup: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6',
  status: 'M3 12h4l2-6 4 12 2-6h6',
  collapse: 'M15 6l-6 6 6 6M20 4v16',
  expand: 'M9 6l6 6-6 6M4 4v16',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
