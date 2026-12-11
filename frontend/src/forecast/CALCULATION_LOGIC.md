# Kreeda Warehouse Volume Forecast: Calculation Logic

This document explains how the web page turns the client's files and the user's inventory figures into the **Summary Report** (the same layout as `Summary Report.xlsx`).

Every rule below was checked against the November 2026 cycle. Applying these rules to the client files gives exactly the numbers in the existing Summary Report. See [Validation](#validation-november-2026-cycle).

---

## 1. Overall flow

```
STEP 1  User uploads the 2 client files
        ├─ (a) Consolidated Supplier Material Forecast – Warehouse volume forecast_WE#xx.xlsb
        └─ (b) MoM Projection '26 as at YYYY.MM.DD.xlsx

STEP 2  User types the MKRE inventory (from the Corber site)
        ├─ Inventory date      e.g. 02-Nov-2026
        ├─ PFC  (CBM)          e.g. 395
        ├─ KFC  (CBM)          e.g. 5,344
        └─ MKRE total (CBM)    = PFC + KFC  → calculated by the page, not typed (5,739)

STEP 3  The page calculates (everything runs in the browser; the files are never uploaded to a server)
        ├─ Inbound yards      (from file a)
        ├─ Outbound yards     (from file b)
        ├─ Yards → CBM
        └─ Storage CBM        (opening = MKRE total, then + inbound − outbound each month)

STEP 4  Output: the Summary Report is shown on the page and can be downloaded as Excel
```

---

## 2. Inputs

### 2.1 Client file (a): Consolidated Supplier Material Forecast (`.xlsb`)

| Sheet | Used for | Key columns |
|---|---|---|
| `Data` | **Long-term inbound** | `VERTICALITY`, `FACTORY CODE COUNTRY`, `FLEECE / NON FLEECE`, `FACTORY CODE`, `FS / BB`, then one block of 3 columns per half-month bucket (`10 - 02`, `11 - 01`, …): `QTY / YDS`, `BD`, `FAB I/H` |
| `ShortTerm-All CUSRTMRS-PO place` | **MS / DP / LB inbound** | One block per program. Each block has a header row with `Fab type` followed by month names, and rows for `Fleece` / `Non Fleece` |

- `QTY / YDS` = fabric quantity in yards.
- `BD` = bucket date.
- `FAB I/H` = the date the fabric arrives in-house at the warehouse. **This decides which month the inbound falls in.**
- Dates come in two forms: Excel date numbers (e.g. `46323`) and text in `m/d/yyyy` form (e.g. `12/2/2026`). The page reads both.

### 2.2 Client file (b): MoM Projection (`.xlsx`)

| Sheet | Used for | Key columns |
|---|---|---|
| `Data` | **Outbound** | `Source` (Demand/Plan), `Customer`, `Customer 2`, `Plant`, `Product Family`, then month columns (`Nov`, `Dec`, `Jan`, …), `Total` |

Values are **garment pieces**. The `Summary` and `SUM` sheets are only pivot tables built from `Data`, so the page ignores them.

### 2.3 User input: MKRE inventory (Corber site)

| Field | Meaning | Source |
|---|---|---|
| Inventory date | Date of the stock snapshot | The exports' `Downloaded Date` (dd/mm/yyyy), or typed |
| PFC | Fabric CBM in the PFC warehouse (Wh `NUGE`, client `MASK`) | The total of the `Cbm` column in the Corber MASK export, **fabric only** (`Inventory Type = FB`), or typed |
| KFC | Fabric CBM in the KFC warehouse (Wh `ESKD`, client `MASKRE`) | The total of the `Cbm` column in the Corber MASKRE export, **fabric only** (`Inventory Type = FB`; trims `TR` excluded), or typed |
| **MKRE total** | **PFC + KFC** = opening storage CBM | **Calculated by the page** |

Check (2-Nov-2026 exports): PFC = 394.88, KFC = 5,344.15, total = **5,739 CBM**.

**Reading the exports (`inventory.js`).** Both files are the Corber *Current Inventory Report* (sheet `Sheet1`; row 1 is
the report title, row 2 the column headers). The file is recognised by its `Cbm` and `Inventory Type` columns, and it is
put in the PFC or KFC box by its `Client Code` (`MASK` → PFC, `MASKRE` → KFC; else `Wh Id` `NUGE` / `ESKD`), whichever
box it was dropped in. Values are rounded to 2 decimals. Quantities that aren't fabric (e.g. `TR` 13.83 CBM in MASKRE)
are shown as "not counted". MASK is also filtered to `FB`; on 2-Nov-2026 every MASK row was `FB`.
The page warns when the two exports have different download dates, when the inventory date differs from them,
or when PFC / KFC was changed by hand after a file filled it in.

---

## 3. Assumptions (editable on the page, defaults below)

| Assumption | Default | Used in |
|---|---|---|
| Yards per non-fleece roll | **69** | Yards → CBM |
| Yards per fleece roll | **50** | Yards → CBM |
| CBM per non-fleece roll | **0.125** | Yards → CBM |
| CBM per fleece roll | **0.2** | Yards → CBM |
| Yards per garment | **0.8** | Outbound pieces → yards |
| Forecast months | **6** | Report horizon |
| Outbound plants | Plant name starts with **`S_`** | Outbound filter |
| Excluded customer group | `Customer 2` = **`CMP Sales`** | Outbound filter |

These are the values from the `Assumptions` sheet of *November 2026 – Kreeda Monthly Volume Forecast Working.xlsx*.

---

## 4. Forecast months (report columns)

- **First month** = the month of the inventory date (e.g. 02-Nov-2026 → **Nov 2026**). The user can change it.
- **Columns** = 6 months from the first month: **Nov-26, Dec-26, Jan-27, Feb-27, Mar-27, Apr-27**.
- Month names without a year (`NOV`, `Jan`) are given the year that puts them nearest the first month, and following months keep counting forward. For example, if the first month is Nov 2026, a sheet that runs `OCT NOV DEC JAN` is read as Oct-26, Nov-26, Dec-26, Jan-27.

---

## 5. Calculation A: Long-term inbound (file a, `Data` sheet)

For every data row (stop at `Grand Total`):

1. **Service type** comes from `FS / BB`:
   - `FS` → **Full Service**
   - `BB` → **Break Bulk**
   - anything else (`Bodyline`, blank) → **not counted**. These rows have no `FAB I/H` date; they're shown in the Notes as "excluded".
2. **Fabric type** comes from `FLEECE / NON FLEECE`:
   - `FLEECE` → **Fleece**
   - `NON FLEECE` or `TEES` → **Non-fleece**
3. For every bucket with a `QTY / YDS` value:
   - **Month = month of `FAB I/H`** (not the bucket name, not `BD`).
   - If that month is inside the report horizon, add the yards to **[service][fabric][month]**.
   - Otherwise it's left out and listed in the Notes as before or after the horizon.

> Example: Sri Lanka · NON FLEECE · LMS · FS · bucket `10 - 02` = 676,913.93 yds, FAB I/H = 46365 → **9-Dec-2026** → added to **Full Service / Non-fleece / Dec-26**.

---

## 6. Calculation B: MS / DP / LB inbound (file a, `ShortTerm…` sheet)

The sheet has several program blocks: Nike Inline (PO placed), Nike-SLT (DP), CK/LB/Haddad programs, Veta, LMI, Other Non-Nike (ODLO, ZELUS). **All blocks are added together** and counted as **Full Service**.

For every block:

1. Find the header row that contains `Fab type`. The month names to its right are split into segments:
   - **Segment 1 = Actual** values (e.g. `SEP OCT NOV DEC`).
   - **Segment 2 = Average** (projection), which starts when the months stop following on, e.g. a second `DEC` after `DEC`. Example: `DEC JAN FEB MAR`.
   - A non-month label such as `TBA` has **no month**, so it's left out and listed in the Notes.
2. Each data row under the header is one program line:
   - Fabric = the `Fab type` value (`Fleece` / `Non Fleece`).
   - If `Fab type` is blank, the line takes the fabric type of the line above (e.g. `ZELUS` under `ODLO` → Non-fleece).
3. Value for each report month, in this order:
   1. the **Actual** value for that month, if there is one
   2. otherwise the **Average** value for that month, if there is one
   3. otherwise, if the month is **after the last Average month**, repeat the **last Average value**
   4. otherwise **0**
4. Actual months before the first report month (e.g. `SEP`, `OCT`) are left out and listed in the Notes.

> Example: Nike-SLT, Non fleece: Actual `NOV 4,076 · DEC 35,472.698`, Average `DEC…MAR 19,774.349`
> → Nov **4,076** · Dec **35,472.698** (Actual wins) · Jan–Mar **19,774.349** · Apr **19,774.349** (last Average repeated).

> Nov-26 total, Non-fleece = ODLO 1,810.218 + ZELUS 39,752.776 + Nike Inline 977,721.442 + SLT 4,076 + LB 4,848 = **1,028,208.436 yds**.

---

## 7. Calculation C: Short-term forecast and Break Bulk

- **Inbound Short Term Forecast** (Full Service and Break Bulk): neither client file has this data, so the rows show **0**. In the old workbook this came from the hidden, empty "Tracking Chart" sheet.
- **Break Bulk long-term**: only filled if the `FS / BB` column says `BB`. In the current files it is 0.

---

## 8. Calculation D: Outbound (file b, `Data` sheet)

1. Keep the rows where **`Plant` starts with `S_`** (the Kreeda plants: S_Balangoda, S_Shadeline, S_Synergy, S_Vaanavil).
   Asialine, Contourline and Shadowline are **not** counted.
2. Drop the rows where **`Customer 2` = `CMP Sales`**.
3. Count both `Demand` and `Plan` rows.
4. Fabric type comes from `Product Family`:
   - `FLEECE/…` → **Fleece**
   - `NON FLEECE/…` → **Non-fleece**
5. **Outbound yards = pieces × 0.8** (yards per garment).

> Nov-26: S_ plants 2,488,582 pcs − CMP Sales 95,298 = **2,393,284 pcs** (Fleece 54,197 · Non-fleece 2,339,087)
> → Fleece **43,357.6 yds**, Non-fleece **1,871,269.6 yds**.

⚠ The MoM file only covers **3 months** (Nov, Dec, Jan). Outbound for later months is **0**, and the page shows a warning.

---

## 9. Calculation E: Yards → CBM

```
Non-fleece CBM = yards ÷ 69 × 0.125      (yards per roll, CBM per roll)
Fleece CBM     = yards ÷ 50 × 0.2
```

> Nov-26 MS/DP/LB Non-fleece: 1,028,208.436 ÷ 69 × 0.125 = **1,862.70 CBM**.

This is applied to every inbound and outbound line.

---

## 10. Calculation F: Totals and storage

For each month `m`, and for both yards and CBM:

```
Total Inbound  [FS][fabric]  = MS/DP/LB[FS][fabric] + Long Term[FS][fabric] + Short Term[FS][fabric]
Total Inbound  [BB][fabric]  = Long Term[BB][fabric] + Short Term[BB][fabric]
Total Outbound [fabric]      = Outbound[fabric]

Total Inbound CBM  (m) = Total Inbound CBM [FS][Fleece] + [FS][Non-fleece]
Total Outbound CBM (m) = Total Outbound CBM [Fleece]    + [Non-fleece]
Total Inbound YDS (FS) (m)  = Total Inbound yards [FS][Fleece] + [FS][Non-fleece]
Total Outbound YDS (m)      = Total Outbound yards [Fleece] + [Non-fleece]

Storage CBM (opening)  = MKRE total  (PFC + KFC)
Storage CBM (m)        = Storage CBM (m − 1) + Total Inbound CBM (m) − Total Outbound CBM (m)
```

Storage uses **Full Service inbound only**, the same as the existing report.

> Opening 5,739 → Nov 5,739 + 1,891.92 − 3,563.41 = **4,067.50** → Dec **3,985.58** → Jan **2,861.04** → Feb **4,680.98** → Mar **7,896.16** → Apr **9,751.21**.

---

## 11. Output: Summary Report (same layout as `Summary Report.xlsx`)

The download is an Excel file whose **Summary** sheet copies the original cell for cell: the same rows (CBM Summary at row 2, Yards Summary at row 24, Storage at row 46), merged cells, colours (Office 2013–2022 blue/gold/green tints), Calibri 11/10 fonts, the accounting number format `_(* #,##0_)…` with zeros shown as "-", column widths, 85% zoom and no gridlines. The opening column of the storage blocks has the month before the first report month as its header (e.g. Oct-26) and contains the MKRE total.

The irregular details of the original are copied too:
- F17–F22 are unshaded.
- B5, B15 and B27 are not vertically centred.
- E31:F31 are blank.
- "Tracking" in A34 and "KPI / Nishan asked" in T54:U54 are kept.
- Empty cells keep the original's number formats.

The only cells left out are the original's **coloured scratch area**: the yellow L46:M62, the red K55 and the "-" in M58, removed on request. A cell-by-cell check of A1:U82 against the original `Summary Report.xlsx` (with the opening stock at 0, like the original) finds no other differences.

Rechecked against `Summary Report.xlsx` on 26-Nov-2026 (client files from the *Client Report* folder, opening stock 0):
every value, label and month in A1:U82 is the same; merges, borders (including the missing inner edges of merged
labels), column widths (exact), row heights, 85% zoom and hidden gridlines are the same. Colours look the same but are
stored as RGB values, while the original uses theme colours (e.g. "Accent 1, 80% lighter"): ExcelJS writes the old
Office 2007 theme, where those theme colours would come out purple / orange, so RGB is the only way to get the same colours.

One thing can't be the same: the original's cells are formulas linked to the *Kreeda Monthly Volume Forecast Working* file, but the generated report contains the calculated values. It looks identical, but it has no external links.

**1. CBM Summary** (one column per month)

| Group | Service | Fabric |
|---|---|---|
| Inbound - MS/DP/LB | Full Service | Fleece / Non-fleece |
| Inbound Long Term Forecast | Full Service · Break Bulk | Fleece / Non-fleece |
| Inbound Short Term Forecast | Full Service · Break Bulk | Fleece / Non-fleece |
| Outbound Forecast | | Fleece / Non-fleece |
| Total Inbound CBM | Full Service · Break Bulk | Fleece / Non-fleece |
| Total Outbound CBM | | Fleece / Non-fleece |

**2. Yards Summary**: the same rows, in yards.

**3. Forecasted Storage CBM & Outbound Yards Summary**: there is an extra **opening** column before the first month.
- Block 1: Total Inbound CBM · Total Outbound CBM · **Total Fabric Storage CBM**
- Block 2: Total Inbound YDS (FS) · Total Outbound YDS (FS) · Total Fabric Storage CBM
- Block 3: Total Inbound Yards (FS/BB × Fleece/Non-fleece) · Total Outbound Yards (Fleece/Non-fleece)

By default the download has **only the Summary sheet**, the same as the original. If **"Include detail sheets"** is ticked, it also has **Inputs & Assumptions** (including the MKRE date, PFC and KFC), **Long Term In**, **MS DP LB**, **Outbound** and **Notes** (excluded quantities and warnings).

### Validation: November 2026 cycle

With the opening stock left at 0, as in the old report, recalculating from the client files with these rules gives the same numbers:

| Line (Nov-26) | Old report | Recalculated |
|---|---|---|
| Inbound MS/DP/LB FS Non-fleece (yds) | 1,028,208.436 | 1,028,208.436 |
| Inbound Long Term FS Non-fleece (yds) | 16,116.88 | 16,116.88 |
| Inbound Long Term FS Fleece (yds) | 5.36 | 5.36 |
| Outbound Non-fleece (yds) | 1,871,269.6 | 1,871,269.6 |
| Outbound Fleece (yds) | 43,357.6 | 43,357.6 |
| Total Inbound CBM | 1,891.915 | 1,891.915 |
| Total Outbound CBM | 3,563.412 | 3,563.412 |

Long Term Dec → Apr (Non-fleece yds): 1,296,539.22 · 1,384,550.42 · 977,511.01 · 1,747,677.84 · 996,890.60. These match the old report.

---

## 12. Things the page warns about

1. **Months with no outbound data.** The MoM file only covers 3 months, so storage after that only goes up and is overstated.
2. **Opening stock missing or 0.** The old report had this problem, which is why its storage went negative (−1,671 CBM in November).
3. **Excluded quantities.** These are listed with their yards in Notes:
   - Long-term rows that aren't FS/BB (e.g. `Bodyline`, blank)
   - FS rows with no `FAB I/H`
   - `TBA` and past months in the ShortTerm sheet
   - MoM months outside the horizon
4. **File not recognised.** If a required sheet or column is missing, the page says which one.

## 13. Known issues in the old workbook (fixed on the page)

- The opening storage cell pointed to an empty cell, so storage started at 0 and went negative.
- The "Tracking Chart" columns were one or two months out of line with the report months. This made no difference only because that sheet was empty.
- Month header "Jan 26" in the MoM pivot actually means **Jan 2027**. The page works out the year itself.
- `"NIKE"` vs `"NIKE "` (extra space) and `Arcteryx` vs `Arc�Teryx` split rows in the pivots. The page trims spaces, and these customers aren't in the outbound filter anyway.
