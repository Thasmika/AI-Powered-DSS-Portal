/**
 * Portal modules shown on the module-selection screen.
 * A module with a `path` is live; without one it shows as "Coming soon".
 * To add a module: give it a path, then handle that path in App.jsx.
 *
 * A module with `subs` opens a sub-module selection page at `/<key>`.
 * Each sub-module lives at `/<module key>/<sub key>/...`; a sub without a
 * `path` shows as "Coming soon".
 */
export const MODULES = [
  {
    n: 1,
    key: 'm1',
    path: '/m1',
    title: 'Routine Reports',
    short: 'Routine Reports',
    description: 'Daily and periodic operational reports. Start with the CBM Utilization Report; more routine reports will be added here.',
    icon: 'M8 3h9a2 2 0 0 1 2 2v12M5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM8 13h5M8 17h3',
    subs: [
      {
        n: '1.1',
        key: 'cbm',
        path: '/m1/cbm/generate',
        title: 'CBM Utilization Report',
        short: 'CBM Utilization',
        description: 'Upload the 9 daily CBM reports. The portal applies the minimum commitments, builds the Summary and gives the full Utilization Report with every chart, for Sri Lanka, India, Malaysia and Indonesia.',
        icon: 'M3 21V9l9-6 9 6v12M7 21v-7h10v7M7 17h10',
      },
      {
        n: '1.2',
        key: 'forecast',
        path: '/m1/forecast/new',
        chat: 'forecast', // AI Assistant context (backend/src/chat.js CONTEXTS)
        title: 'KFC Activewear Volume Forecast',
        short: 'Activewear Forecast',
        description: 'Upload the client’s Material Forecast and MoM Projection files, enter the MKRE inventory, and get the CBM / Yards / Storage Summary Report for the next 6 months.',
        icon: 'M3 3v18h18M7 15l4-4 3 3 5-6M15 8h4v4',
      },
      {
        n: '1.3',
        key: 'ot',
        path: '/m1/ot/report',
        chat: 'ot', // AI Assistant context (backend/src/chat.js CONTEXTS)
        title: 'OT Recovery, Claim & Demurrage',
        short: 'OT Recovery',
        description: 'Monthly OT cost, client-approved OT revenue, client claims and demurrage per site. Each site person signs in and fills in their own column; recovery is calculated automatically.',
        icon: 'M12 7v5l3 2M21 12a9 9 0 1 1-9-9M16 3h5v5M21 3l-6 6',
      },
      {
        n: '1.4',
        key: 'recon',
        path: '/m1/recon/new',
        chat: 'recon', // AI Assistant context (backend/src/chat.js CONTEXTS); engine: services/inventory-recon (Python)
        title: 'Weekly Inventory Reconciliation',
        short: 'Inventory Reconciliation',
        description: 'Every week: Korber (HJ) warehouse stock against each client system (SAP, IFS, AX) per client. Upload the client and Korber reports, get the variance quantity and lines, drill into every line and download the Excel.',
        icon: 'M4 7h11M4 7l3-3M4 7l3 3M20 17H9M20 17l-3-3M20 17l-3 3',
      },
    ],
  },
  {
    n: 2,
    key: 'm2',
    path: '/m2/new',
    title: 'SOP Generator',
    short: 'SOP Generator',
    description: 'Type the client’s operating details and the AI agent writes the client SOP in the standard format. Review it and download it as a Word file.',
    icon: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4',
  },
  {
    n: 3,
    key: 'm3',
    path: '/m3', // opens the Control Tower app at /m3/ (services/control-tower, backend/src/m3/)
    title: 'Operations Control Tower',
    short: 'Control Tower',
    description: 'SOP Workflow Management for every warehouse: the SOP library, reviews and approvals, tasks with owners and due dates, notifications, dashboards and weekly reports.',
    icon: 'M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  },
  {
    n: 4,
    key: 'm4',
    title: 'Module 4',
    description: 'Planned. The next DSS analysis module will appear here.',
    icon: 'M5 5h14v14H5z',
  },
];
