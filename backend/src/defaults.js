/**
 * Default report settings. Copied into backend/data/settings.json on first start;
 * after that, admins edit them from the Settings page.
 *
 * All figures were taken from the existing "Result Report.xlsx":
 *  - capacity        : DC Capacity (CBM)
 *  - margin          : demand fluctuation + Honeycomb rate, kept out of sellable space
 *                      (Actual Sellable = Capacity x (1 - margin) - Occupied)
 *  - revenuePerCbmMonth / profitPerCbmMonth : LKR per sellable CBM per month,
 *                      divided by daysPerMonth to get the "Opportunity Cost For the Day"
 *  - inTotal         : included in the Sri Lanka "Total" row
 *  - inIndex         : included in the Sellable Space Index
 *  - trendBasis      : which occupancy feeds the trend line ("commit" = with min. bill commitment)
 */
module.exports = {
  daysPerMonth: 30.5,
  cssOpenCapacity: 'CSS Open Capacity: 350 Manhours per month',

  srilanka: [
    { key: 'EGF', name: 'Expo Global Freeport', chartName: 'Expo Global Freeport', capacity: 24540, margin: 0.03, revenuePerCbmMonth: 3254, profitPerCbmMonth: 736, inTotal: true, inIndex: true, trendBasis: 'commit' },
    { key: 'EGF_CW', name: 'Expo Global Freeport CW', chartName: 'Expo Global Freeport CW', capacity: 1000, margin: 0.03, revenuePerCbmMonth: 3254, profitPerCbmMonth: 736, inTotal: true, inIndex: true, trendBasis: 'commit' },
    { key: 'KFC', name: 'Kandana DC', chartName: 'Kandana DC', capacity: 11500, margin: 0.03, revenuePerCbmMonth: 0, profitPerCbmMonth: 0, inTotal: true, inIndex: true, trendBasis: 'commit' },
    { key: 'OFC', name: 'Orugodawatta DC', chartName: 'Orugodawatta DC', capacity: 11690, margin: 0.07, revenuePerCbmMonth: 2920, profitPerCbmMonth: 533, inTotal: true, inIndex: true, trendBasis: 'commit' },
    { key: 'COLD', name: 'Cold Room Orugodawatta DC', chartName: 'Orugodawatta DC Cold Room', capacity: 100, margin: 0.03, revenuePerCbmMonth: 2920, profitPerCbmMonth: 533, inTotal: true, inIndex: true, trendBasis: 'commit' },
    { key: 'PFC', name: 'Peliyagoda DC', chartName: 'Peliyagoda DC', capacity: 12000, margin: 0.03, revenuePerCbmMonth: 2492, profitPerCbmMonth: 620, inTotal: true, inIndex: true, trendBasis: 'commit' },
    { key: 'LPSP', name: 'SPAR WH', chartName: 'Batapotha - Ekala SPAR Warehouse', capacity: 2700, margin: 0.03, revenuePerCbmMonth: 0, profitPerCbmMonth: 0, inTotal: true, inIndex: false, trendBasis: 'actual' },
    { key: 'BELOW25', name: 'Orugodawatta DC Below 25', chartName: 'Orugodawatta DC Below 25c', capacity: 3135, margin: 0.07, revenuePerCbmMonth: 0, profitPerCbmMonth: 0, inTotal: false, inIndex: true, trendBasis: 'commit' },
  ],

  malaysia: [
    { key: 'MY_BR', name: 'Malaysia - Bukit Raja', chartName: 'Malaysia Bukit Raja Warehouse', capacity: 20486.1, margin: 0.15 },
    { key: 'MY_JB', name: 'Malaysia - Johor Bahru', chartName: 'Malaysia Johor Bahru Warehouse', capacity: 1309.148, margin: 0 },
  ],
  indonesia: [
    { key: 'ID_BATAM', name: 'Indonesia - Batam', chartName: 'Indonesia Batam Warehouse', capacity: 720, margin: 0 },
    { key: 'ID_MARUNDA', name: 'Indonesia - Marunda', chartName: 'Indonesia Marunda Warehouse', capacity: 0, margin: 0 },
    { key: 'ID_TOPJAYA', name: 'Indonesia - Top Jaya', chartName: 'Indonesia Top Jaya Warehouse', capacity: 0, margin: 0 },
  ],
  india: [
    { key: 'INDIA', name: 'India Warehouse', chartName: 'India Warehouse', capacity: 30000, margin: 0.03 },
  ],

  /**
   * Rules used when the Summary is built from the 9 CBM reports (4-step flow, src/cbm/buildSummary.js).
   * Client codes, as in the CBM reports.
   */
  summaryRules: {
    kfcExclude: ['ESLP'], // taken out of Kandana DC (EDOTCO)
    egfCwClients: ['ACIS', 'DYSPL', 'STHLD', 'ESC', 'ASONS', 'ATGC'], // make up Expo Global Freeport CW, taken out of EGF
    egfExclude: ['REIFG'], // also taken out of EGF (REIMA OY)
    below25Exclude: ['SUNSMD', 'DRDNS'], // left out of the Below 25 figure used in the report
  },

  /** Minimum Billable Commitment CBM table shown at the bottom of the Sri Lanka page (Summary uploads). */
  minCommitments: [
    { site: 'EGDC', code: 'OKAYA', client: 'OKAYA LANKA (PVT) LTD', below25: 0, ambient: 525, cold: null },
    { site: 'LPPL', code: 'ARS', client: 'A.R.S.HEALTHCARE(PVT)LTD', below25: null, ambient: null, cold: 2 },
    { site: 'LPPL', code: 'DRDNS', client: 'CEYLON HOSPITALS PLC', below25: 35, ambient: 75, cold: null },
    { site: 'LPPL', code: 'GSHPL', client: 'GEORGE STEUART HEALTH (PVT) LTD', below25: 800, ambient: null, cold: null },
    { site: 'LPPL', code: 'HMS', client: 'HEMAS PHARMACEUTICALS(PVT)LTD', below25: 1000, ambient: null, cold: 10 },
    { site: 'LPPL', code: 'LA', client: 'LINEA AQUA (PVT) LTD', below25: null, ambient: 2000, cold: null },
    { site: 'LPPL', code: 'LINA', client: 'LINA MANUFACTURING PVT LTD', below25: 10, ambient: null, cold: null },
    { site: 'LPPL', code: 'MIT', client: 'MILLENNIUM I.T.E.S.P (PVT) LIMITED', below25: 35, ambient: null, cold: null },
    { site: 'LPPL', code: 'QUEST', client: 'QUEST HOLDINGS LANKA PVT LTD', below25: null, ambient: 9, cold: null },
    { site: 'LPPL', code: 'SOFT', client: 'SOFTLOGIC PHARMACEUTICALS', below25: 200, ambient: null, cold: null },
    { site: 'LPPL', code: 'SUNS', client: 'SUNSHINE HEALTHCARE LANKA LTD', below25: null, ambient: null, cold: null },
    { site: 'LPPL', code: 'SUNSMD', client: 'SUNSHINE HEALTHCARE LANKA LTD', below25: 390, ambient: 130, cold: 27 },
    { site: 'NUGE', code: 'DEWHST', client: 'DEWHIRST GROUP LIMITED', below25: null, ambient: 50, cold: null },
    { site: 'NUGE', code: 'JYJY', client: 'JAY JAY MILLS LANKA (PRIVATE) LIMITED', below25: null, ambient: 1875, cold: null },
    { site: 'NUGE', code: 'MASC', client: 'MAS ACTIVE CENTRALIZED OPERATION', below25: null, ambient: 2406, cold: null },
    { site: 'NUGE', code: 'SOZO', client: 'SOZO BEVERAGES (PVT) LTD', below25: null, ambient: 5, cold: null },
  ],
};
