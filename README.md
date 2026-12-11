# DSS Portal (3PL EFL)

Web portal for the DSS team. Each module handles one part of the logistics data analysis.

## Module 1: CBM Utilization Report
**Generate report** (`#/m1/cbm/generate`, the default page) builds the report in 4 steps:

1. Upload the 9 daily **Client_Temperature-Wise_CBM_Report** files (NUGE, ESKD, LPPL, EGDC, LPSP, INMM01,
   MYBR, MYJB, IDBTH). Each file is recognised by its Site column, not its name.
2. **Minimum Billable Commitment**: the last uploaded file (its "DSS sheet") is kept in `data/cbm/` and used
   every day. Upload a new file only when the commitments change. A client listed twice keeps its first row.
3. **Analyse** builds the Summary with the same layout and rules as the hand-made Summary sheet
   (`backend/src/cbm/buildSummary.js`): per client, the bigger of its CBM and its minimum; KFC without ESLP and
   capped at its capacity; LPPL without the Cold Room plus HOLD CBM; EGF without the EGF_CW clients and REIMA;
   LPSP at least its minimum; Cold Room (2-8) and Below 25 tables per client. Download it as Excel
   (`frontend/src/cbm/summaryExcel.js`). The client lists of these rules are in Settings.
4. **Proceed** builds and saves the report from that Summary. The report keeps its Summary (download it again
   from the report) and the minimum list it was made with.

**Upload Summary** still accepts a ready-made **Summary Excel** sheet. Either way the portal builds the full
**Result Report** (3 pages, 14 charts):

| Page | Contents |
|---|---|
| Sri Lanka | Sellable Space Index, Actual Sellable Space chart, DC Occupancy chart, KFC / OFC / PFC / EGF / LPSP trend lines, summary with opportunity cost, Minimum Billable Commitment table |
| India (VIP) | Sellable Space Index, DC occupancy chart, India utilization trend, summary table |
| Other (Indonesia & Malaysia) | Sellable Space Index (Malaysia, Indonesia), DC occupancy bar charts, Batam / Bukit Raja / Johor Bahru trend lines, summary table |

On every report:
- **Download PDF**: all pages with charts, A4 landscape, made in the browser (`frontend/src/exportPdf.js`).
- **Download Excel**: the same report as the PDF, in Excel (`frontend/src/exportExcel.js`, made in the browser):
  one sheet per page (Sri Lanka, India, Malaysia & Indonesia) with the header, logo, Sellable Space Index,
  every chart (as pictures) and the summary / minimum commitment tables as real numbers with coloured
  utilization cells; plus Trends, Source Values and Warnings data sheets. Report sheets print A4 landscape.
- **Share**: pick PDF or Excel, then either
  - *Share file*: opens the Windows/phone share menu (Outlook, Teams, WhatsApp, Nearby sharing), or
  - *Create link*: a download link anyone can open without logging in, valid 1, 7 or 30 days.
    Copy it, or send it by Email / Teams / WhatsApp. Active links are listed and can be removed.
    Files are kept in `backend/data/shares/` and deleted when the link expires or the report is removed.
    When the portal is opened on `localhost`, links use this computer's network address
    (e.g. `http://10.x.x.x:5100`), so they open for colleagues on the same network while the portal runs.
    Windows Firewall must allow Node.js on port 5100. Set `PUBLIC_URL` in `backend/.env` if the portal
    has another address.
- **Print**: browser print (one page per sheet, A4 landscape).

### Where the numbers come from
The sheet named **Summary** (or the first sheet) is read by row label in column A, so rows can move.
Excel must have saved the values (open the file, let the links refresh, save).

| Report site | Summary sheet row | Columns |
|---|---|---|
| Peliyagoda DC | `NUGE` | C = actual, D = with min. bill commitment |
| Kandana DC | `KFC` | C, D |
| Orugodawatta DC | `LPPL` | C, D |
| Expo Global Freeport | `EGF` | C, D |
| SPAR WH | `LPSP` | C, D |
| Cold Room Orugodawatta DC | `Cold Room` (first one) | C, D |
| Expo Global Freeport CW | `EGF_CW` | B |
| Orugodawatta DC Below 25 | row under `Total` of the `Client Code Below 25` table | B = inventory, D = billable |
| India / Indonesia / Malaysia | `India Bhiwandi Warehouse`, `Indonesia Batam Warehouse`, `Malaysia Bukit Raja Warehouse`, … | B |

### Calculations
- Utilization % = Occupied ÷ Capacity
- Actual Sellable = max(0, Capacity × (1 − safety margin) − Occupied)
- Opportunity cost for the day = Actual Sellable × rate per CBM per month ÷ days per month (30.5)
- Sellable Space Index = Σ Actual Sellable ÷ Σ Capacity × (1 − margin) over the index sites

Capacities, margins, rates and the minimum commitment table are on the **Settings** page
(admins can edit). Defaults reproduce the existing Result Report exactly.

Trend lines start with the history saved in the old Result Report (`backend/seed/trends.json`,
up to 11 Nov 2026) and grow with every upload. One report is kept per report date; uploading
the same date again replaces it.

## Module 1.2: KFC Activewear Volume Forecast
Sub-module 1.2 of Routine Reports (Kreeda · MKRE warehouse). It builds the client **Summary Report**
(CBM / Yards / Storage, 6 months by default) from the client's two weekly files and the MKRE inventory:

1. **New forecast**: upload the *Consolidated Supplier Material Forecast* (`…Warehouse volume forecast_WE#xx.xlsb`)
   and the *MoM Projection* (`MoM Projection '26 as at YYYY.MM.DD.xlsx`). A file dropped in the wrong box is moved
   to the right one. For the MKRE inventory, upload the Corber **MASK** and **MASKRE** exports (Current Inventory Report):
   the page totals the fabric (`Inventory Type = FB`) CBM into PFC and KFC and takes the date from `Downloaded Date`.
   The figures can also be typed (total = opening storage). The exports are read with a low-memory streaming reader (`inventory.js`): the 14 MB MASKRE file takes about 2 seconds.
   Assumptions (yards/CBM per roll, yards per garment, months, outbound plant filter) can be changed on the page.
2. **Calculate**: the report, tiles, warnings and notes appear. They update automatically when an input changes.
3. **Download Summary Report (.xlsx)**: a cell-for-cell copy of the original `Summary Report.xlsx`, optionally with
   detail sheets (inputs, long term, MS/DP/LB, outbound, notes).
4. **Save to Saved forecasts**: keeps the calculated result (one per inventory date; saving again replaces it) so it can
   be opened, downloaded again and used by the AI Assistant. Admins can remove saved forecasts.
5. **Share** (saved forecasts): the coloured Summary Report tables as **one picture (PNG)**, or the Excel file, no PDF.
   *Share file* opens the Windows / phone share menu (Teams, WhatsApp, Outlook); *Create link* makes a link valid
   1, 7 or 30 days that anyone can open without logging in (a picture link opens in the browser). **Download picture**
   saves the same PNG. Code: `frontend/src/forecast/picture.js`, share routes `/api/forecast/:id/shares` in `backend/server.js`.

The client files are read **in the browser** and are never uploaded. Only the calculated result is saved, in
`<data>/kfc-forecast/forecasts.json`. Every calculation rule, with worked November 2026 examples, is in
`frontend/src/forecast/CALCULATION_LOGIC.md`.

Code: `frontend/src/forecast/` (`engine.js` reads the client files and does the calculations, `inventory.js` reads the
MASK / MASKRE exports, `readFile.worker.js` reads uploads in the background, `report.js` on-screen tables and Excel
download, `forecast.css`), pages in `frontend/src/pages/forecast/`, API `backend/src/forecast/` at `/api/forecast`.

## Module 1.3: OT Recovery, Claim & Demurrage
Sub-module 1.3 of Routine Reports. Replaces the monthly Excel workbook *OT Recovery, Claim and Demurrage.xlsx*:
one report per month, one column per site, filled in by the site people themselves.

**The link for the site people:** `http://<portal address>:5100/ot` (Module 1.3 → Manage shows it, with a Copy button).
It opens the Module 1.3 sign-in page; after signing in, a site person goes straight to the report.

**Two sign-ins.** Module 1.3 has its own sign-in page, separate from the DSS Portal sign-in:
- **Site people** are not DSS Portal users. They sign in only on the 1.3 page (the `/ot` link). The main portal sign-in
  refuses their accounts and points them to the link, and the API blocks them from every other module.
- **The DSS team** signs in to the portal as usual. Opening Module 1.3 asks for the 1.3 sign-in again: the DSS admin
  enters the same admin username and password and gets admin rights in 1.3 (or a site account, to work as that site).
  The 1.3 sign-in lasts for that browser tab and ends when the user leaves 1.3 or clicks **Sign out of 1.3**
  (`readOtSession` / `otApi` in `frontend/src/api.js`).

| Role | Can do |
|---|---|
| `site` (one per site, linked to a column) | Sees the whole report, fills in only the white cells of their own column. Cannot open any other module (the API answers 403). |
| `manager` | Views and downloads the report. |
| `admin` | Fills in every column, locks / unlocks months, changes a month's sites, manages site users (Manage page). |

- **White cells** (typed by the site): approved OT revenue, client claim (client, cost, reason, CAPA), demurrage cost and
  recoverable, and the six OT cost breakdown rows. Each cell saves when the person leaves it.
- **Grey cells** (calculated, nobody types): Total OT cost = sum of the breakdown; OT Recovery % = revenue ÷ total OT cost;
  "Recovered" when 100% or more, else "Not Recovered"; Demurrage recovery % = recoverable ÷ demurrage cost; Deviation.
- **Months**: every month is kept. The next month's table is created automatically on the last day of each month,
  with the same sites and people and empty white cells (months share no figures). Admins lock a month when it is final.
- **Live**: the page refreshes every 15 seconds; cells changed by someone else flash and a message says who changed them.
- **Copy for email** puts the "Dear All…" text and the table on the clipboard for Outlook; **Download Excel** makes the
  report in the original layout (in the browser).
- **History**: all 76 sheets of the workbook (Aug 2020 – Dec 2026) are loaded on first start from `backend/src/ot/history.json`.
  Months before Oct 2026 are locked. Months before May 2023 have no OT cost breakdown, so their typed total is kept.

Site users: add them on Module 1.3 → Manage → *Link & site users*, or
`npm run add-user -- <username> <password> "Full Name" site <SITE>` (e.g. `site OFC`).

Code: `backend/src/ot/` (`store.js` data in `<data>/ot-recovery/ot.json` and the automatic months, `routes.js` API at `/api/ot`,
`shared.js` rows and formulas), frontend `frontend/src/pages/ot/` (`OtLogin.jsx`, `OtReport.jsx`, `OtManage.jsx`) and
`frontend/src/ot/` (`shared.js` same formulas as the backend copy, `excel.js`, `cartons.js` sign-in background, `ot.css`).
Site-user access rules: `siteAllowed()` in `backend/src/auth.js`.

## Module 1.4: Weekly Inventory Reconciliation
Sub-module 1.4 of Routine Reports. Every week the DSS team compares the **Korber (HJ)** warehouse stock with each client's own
system (SAP, IFS, AX) and reports the variance per client. Replaces the per-client Excel variance workbooks.

**Flow** (Module 1.4 → *Reconcile*):
1. **Client reports**: SAP stock reports, the IFS *Inventory Part In Stock* report (Amante), the AX reports (Hirdaramani),
   the Expo Lanka SAP WM stock report (OMEGA).
2. **Korber reports**: the *Search_Inventory_Report-3PL* exports, one per Client Code (MASKRE, MASKTR, MKOO, HIES, OMEGA ...).
3. **Reconcile & Summary**: week number and report date are filled in from the Korber *Downloaded Date*; run, check the
   summary (main table + Intimo), click a row for its variance lines, add remarks, **Download Excel**.

Excel (`.xlsx` / `.xlsm`) or CSV; file names and sheet names do not matter: each file is recognised from its columns
(client reports) or its Client Code (Korber reports). Old `.xls` files must be saved as `.xlsx` or `.csv` first.
A missing report shows as *Report Not Received*.

**Matching:** per client a unique key (e.g. Plant-StLoc + Material, SO-LI, GTIN, full 20-digit roll number for OMEGA),
quantities summed per key, variance = Korber − Client; Korber+ when positive, Client+ (SAP+ / IFS+ / AX+) when negative;
variance quantity = Client+ + Korber+. Differences at or below the tolerance (default 0.000001) are "No Issue": this avoids
the Excel floating-point noise that flags equal quantities as variance.

**Saving:** uploaded files are only read in memory and never stored. When a run finishes, the full result (summary,
every variance line, file names, remarks) is saved in `<data>/inventory-recon/dss_reconciliation.db` (SQLite) under its
year and week. Running a week again replaces it. *Saved weeks* reopens any week (drill-down, remarks, Excel); admins can
remove a week. The previous week's column is filled from the saved week before.

**Engine:** part of the portal's own backend, like every other module: nothing extra to install or start.
Uploads are read in background worker threads (`backend/src/recon/readWorker.js`), so a 20 MB Korber export does not slow
the portal for other users. Each user has their own uploads, kept in memory only. Saved weeks use Node's built-in SQLite
(`node:sqlite`): the portal server needs **Node.js 22.13 or newer** (`node -v`). Optional setting in `backend/.env`:
`RECON_MAX_UPLOAD_MB` (largest single report, default 100).

Code: `backend/src/recon/` (`routes.js` API at `/api/recon`, `read.js` + `readWorker.js` read Excel / CSV, `engine.js`
per-client rules, `summary.js` summary rows, `db.js` saved weeks, `seed/` master lists: Intimo SO-LI mapping and EGF item fixes,
copied to `<data>/inventory-recon/master/` on first start), frontend `frontend/src/pages/recon/` (`ReconRun.jsx`,
`ReconHistory.jsx`, `ReconSaved.jsx`) and `frontend/src/recon/` (upload, results, pipeline, `excel.js` Excel download, `recon.css`).
**Adding a client:** add its row to `CLIENTS` and its report type to `detectClient` / `KORBER_CODES` in `backend/src/recon/engine.js`.

## Module 2: SOP Generator
Creates client **Standard Operating Procedures** for 3PL warehousing and downloads them as **Word (.docx)**,
in the house format of the existing SOPs (header grid with efl logo, Page x of y, "property of" footer,
numbered sections, S/N | Activity | Measurement | Responsibility tables, annexures).

1. **Create SOP**: pick the business vertical, enter the client and document-control details, choose optional
   sections (Inspection, VAS, Client ERP, Other Supporting Details) and type the agreed operating details in plain words.
2. The **AI agent** (LangGraph + Claude) writes the SOP. Progress is shown live.
3. **Review & edit** every part in the editor (steps can be added, moved and removed). "Needs your input" lists
   missing values (TBD) and the agent's open questions.
4. **Download Word**. Saved SOPs are listed under **Saved SOPs**.

### How the agent works (`backend/src/sop/agent.js`)
`prepare → analyse → customize ⟲ → review` (a LangGraph `StateGraph`):
- **prepare** (code): builds the SOP from the vertical's template. Templates (`backend/src/sop/templates.json`)
  were taken from the 7 sample SOPs (pharma, apparel FG, apparel + VAS/FCA, food, general/paints,
  freeport apparel, freeport general), with client names replaced by placeholders.
- **analyse** (AI): reads the typed details → requirements, volumes, KPIs, definitions, sections to change, questions.
- **customize** (AI, loops once per section): returns update / insert / delete operations on the steps.
  An unreadable answer is retried once, then the template steps are kept.
- **review** (code): renumbers, checks every step has an owner, lists gaps.

The AI is **Claude** via the official Anthropic SDK (`@anthropic-ai/sdk`) with structured outputs, so every answer
matches the expected JSON shape. Set in `backend/.env`:
- `ANTHROPIC_API_KEY` - your Claude API key (required for the AI steps)
- `ANTHROPIC_MODEL` - default `claude-opus-5-5`
- `ANTHROPIC_EFFORT` - `low` / `medium` (default) / `high`; higher is more careful but slower and uses more tokens

Without `ANTHROPIC_API_KEY` (or with no typed details) the AI steps are skipped and the SOP is built from the template only.
SOP details typed by users are sent to the Claude API. Server-side fallback is on: if a request is declined it is
re-run on another Claude model.

Code: `backend/src/sop/` (`library.js` entities / verticals / section rules, `agent.js`, `docx.js` Word builder,
`routes.js` API at `/api/sop`, `store.js` → `backend/data/sops.json`); frontend `frontend/src/pages/sop/`, theme `frontend/src/sop.css`.

## Module 3: Operations Control Tower
**SOP Workflow Management** for every warehouse: the SOP library (versions, files, obsolete SOPs), reviews and
approvals with a workflow per SOP, tasks with owners and due dates (My tasks, team queue), notifications and e-mails,
client / warehouse dashboards, imports and weekly reports. Built as its own program (NestJS API + background worker,
React pages; SQLite in the portal, MySQL 8 on its own servers) in `services/control-tower/`; its own documents are in `services/control-tower/docs/`.

**It works like every other module:** `npm start` (laptop) or `sudo appctl app13 rebuild` (server) starts it with the portal, people open it from the Module 3 card,
and it lives under the portal's own address at `/m3/` (pages) and `/m3/api/` (its API). Nobody signs in twice:
the card signs the portal user in to the Control Tower (single sign-on). The first time, a Control Tower account is made
for them (portal admin = Administrator, manager = DSS Member); after that their roles, team and warehouses are set in the
Control Tower's own Users page. Site users (Module 1.3) cannot open it. The Control Tower's e-mail + password sign-in
still works for people who are not portal users. **DSS Portal** in its top bar goes back to the portal.

**Nothing to set up.** Its data is in the portal's main database, the SQLite file `<data>/dss-portal.db`, created
on the first start; on every start Module 3 applies its database changes and starting data by itself. Uploaded SOP files are
in `<data>/m3/file-store`. Back up the whole data folder as usual (stop the portal first, so the database file is complete).
To use a MySQL 8 server instead (for example IT's server): `npm run m3:setup-db` (asks for the MySQL root password, creates
the database and user, writes `M3_DATABASE_URL`), then `npm run build` and restart. Other settings are the `M3_*` lines in
`backend/.env.example`.

How the portal runs it (`backend/src/m3/service.js`):
- **Start**: `services/control-tower/portal-entry.mjs` (database changes, starting data, then API + worker), restarted if
  it stops, stopped with the portal, on a laptop and in the Docker container alike. Its window lines start with `[m3]`. It listens only for the portal on port
  `M3_API_PORT` (default 5110).
- **Settings**: every `M3_<NAME>` line of `backend/.env` reaches the Control Tower as `<NAME>`, so the two programs never
  share a setting by accident (e.g. both have a `TRUST_PROXY`).
- **Data**: the main database `dataPath('dss-portal.db')` (SQLite, written by the API and the worker) and `dataPath('m3', 'file-store')`.
  The database kind is fixed by the build: SQLite unless `M3_DATABASE_URL` is a `mysql://` address. The Control Tower's
  master schema stays MySQL (`packages/db/prisma/schema.prisma`); `packages/db/scripts/make-sqlite-schema.mjs` makes the
  SQLite copy, which has its own migrations in `packages/db/prisma/sqlite/migrations`.
- **Build**: `npm run install:all` and `npm run build` also install and build Module 3
  (`services/control-tower/portal-build.mjs`, with pnpm fetched by npx).
- **Docker / server**: inside the portal container, like on a laptop. The portal `Dockerfile` builds it (stage
  "Build Module 3") and the portal starts it; `sudo appctl app13 rebuild` updates the portal and Module 3 together.
  Its data is on the portal's `dss-data` volume (`dss-portal.db`, files in `m3/`). Set `M3_PORTAL_SSO_SECRET`,
  `M3_COOKIE_SECURE=true` and `PUBLIC_URL` in the server's `backend/.env`.

## AI Assistant (every module)
A chatbot (bottom-right button) on the module-selection screen and inside every module, powered by
**Claude** (official Anthropic SDK, `@anthropic-ai/sdk`). It answers from that module's own data: for Module 1, the report being viewed
(or the latest one), report history, 30-day trends and the settings; for Module 1.2, the saved forecast being viewed
(or the latest one) and the list of saved forecasts; for Module 1.4, the saved week being viewed (or the latest one) and
the list of saved weeks; for Module 2, the saved SOPs and the SOP being viewed.
Replies stream in.

- Set `ANTHROPIC_API_KEY` in `backend/.env` (the same key the SOP Generator uses) and restart.
- `ANTHROPIC_MODEL` picks the model (default `claude-opus-5-5`); `ANTHROPIC_CHAT_EFFORT` (default `low`) keeps answers quick.
- Code: `backend/src/chat.js` (one context builder per module: add one for each new module),
  `frontend/src/components/ChatBot.jsx` (suggested questions per module are at the top).
- Report and SOP data is sent to the Claude API to answer questions.

## Login
Accounts are in the portal's main database, table `portal_users` in `backend/data/dss-portal.db` (hashed passwords;
code: `backend/src/auth.js`).
- Before December 2026 they were in `backend/data/users.json`. At the first start with the database, every account in
  that file is copied into `portal_users` once (recorded in `portal_migrations` as `portal-users-from-users-json`).
  The file stays as a backup but is **no longer read or written**: editing it changes nothing.
- First admin is created from `ADMIN_USERNAME` / `ADMIN_PASSWORD` in `backend/.env`.
- Add users: `cd backend` then `npm run add-user -- <username> <password> "Full Name" [admin|manager|site] [SITE]`
- Admins can edit settings, recalculate and delete reports. Managers can upload and view.
- Site users (role `site`) can only use Module 1.3 and fill in their own site's column (see Module 1.3).

Keep `backend/.env` and `backend/data/` private.

### Security
- Everyone can change their own password (**Change password** in the sidebar or the top bar; `POST /api/auth/password`).
  A password someone chooses needs 10+ characters with letters and numbers and must not contain the username.
  Any password change (own or by an admin) signs out every session that was open before it (`passwordChangedAt`).
- Module 1.3 saves are capped per user (900 changes per 10 minutes) because each save rewrites the module's data file.
- Passwords need 8+ characters. Login: 5 wrong passwords per user and address locks for 10 minutes; one address may
  fail at most 30 times in 15 minutes.
- Every request re-reads the user from the database (`portal_users`): a removed user is logged out at once, and a
  role change applies at once. Changing `JWT_SECRET` logs everyone out.
- In production the portal will not start without a real `JWT_SECRET` (32+ characters).
- **Sign out** ends that login token on the server (`POST /api/auth/logout`), not only in the browser. The list of
  signed-out tokens is kept in memory until each token would expire (`TOKEN_TTL`, default 12h).
- API answers are sent with `Cache-Control: no-store`, so business data is not kept in browser or proxy caches.
- A saved SOP is cleaned on the server (only plain text / numbers / lists, no `__proto__` keys, size and depth
  limits). Only an admin or the SOP's creator (matched by username) can remove it.
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env` are only used to create the first admin when no users exist. After
  that first start, remove `ADMIN_PASSWORD` from `.env`.
- Security headers (Content-Security-Policy, no framing, nosniff, no Referer) come from `helmet` in `server.js`.
  A new module that loads scripts, fonts or images from another site must add that site to the CSP there.
- The API accepts no cross-site browser calls unless the site is listed in `CORS_ORIGINS`.
- The AI endpoints (chat, SOP generation) and uploads are rate limited per user (`src/rateLimit.js`).
- Data the browser sends for saving (e.g. a forecast result) must be type-checked on the server before it is
  stored, because other users' pages display it.
- Serve the portal over HTTPS (reverse proxy such as Caddy / nginx, then set `PUBLIC_URL=https://...` and
  `TRUST_PROXY=1`); over plain http, passwords and login tokens travel unencrypted on the network.

## Adding a new module

> **THE RULE: the DSS Portal is ONE system in ONE Docker container (`dss-portal`).**
> Every module lives inside the portal and starts with it. On the server the portal is updated with one
> command, and that command builds and starts **only** the `dss-portal` container:
> ```
> sudo appctl app13 rebuild
> ```
> So **never** add a second service or container to `docker-compose.yml` for a module, and never make a module
> that needs its own start command, its own address or its own sign-in. A separate container is not started on the
> server, and the module is dead on the live site. (This happened once with Module 3, December 2026.)

A module is "connected" when all of this is true:
- it has a card on the portal home (`frontend/src/modules.js`) and opens from it,
- people use it with the **portal sign-in** (no second login), under the portal's own address
  (https://dssportal.efl3plofc.com/...),
- `npm start` on a laptop and `sudo appctl app13 rebuild` on the server start it together with the portal,
- its data is saved under `dataPath()` (the portal's data folder, the `dss-data` volume on the server).

### A. A module written in JavaScript (the usual way: Modules 1 and 2)
1. **Frontend**: add or enable the module in `frontend/src/modules.js` (give it a `path`), handle its routes in
   `frontend/src/App.jsx`, and put its pages in `frontend/src/pages/<module>/`.
2. **Backend**: put the code in `backend/src/<module>/` with a `routes.js`, and mount it in `backend/server.js`
   behind login: `app.use('/api/<module>', requireAuth, require('./src/<module>/routes'));`
3. **Data**: save **only** through `dataPath()` from `backend/src/paths.js`, in the module's own sub-folder,
   e.g. `dataPath('m4', 'records.json')`, or tables in the main database `dataPath('dss-portal.db')`.
   Anything saved elsewhere is lost when the container is rebuilt.
   **The main database** (`dss-portal.db`, SQLite) is the one database of the whole portal; modules are being moved
   into it one at a time. Rules:
   - Open it only through `backend/src/db.js` (`db.get`, `db.all`, `db.run`, `db.tx`). It opens the file for each
     call and closes it again. Never keep your own connection open: Module 3 runs `prisma migrate deploy` every time
     it starts, and that fails ("database is locked") while any other connection to the file is open.
   - Give every table the module's prefix (`ot_*`, `cbm_*`, ...; the portal's own are `portal_*`). The tables
     without a prefix (`users`, `settings`, `reports`, `jobs`, ...) belong to Module 3 and are changed only by its
     Prisma migrations: never read, write or alter them.
   - Create tables with `CREATE TABLE IF NOT EXISTS` when the module first uses the database.
   - Moving a module from JSON files: copy the old file in once with `db.once('<module>-from-<file>', (d) => ...)`
     (recorded in `portal_migrations`), and keep the old file as a backup (do not delete it). Example: the users
     import in `backend/src/auth.js`.
   Fixed reference files that ship with the code (templates, seed data) go in the module folder.
4. **Settings / keys**: read them from `process.env` and list every new variable, with a comment,
   in `backend/.env.example`. Never hard-code secrets. On the server, add the new lines to `backend/.env`.
5. **AI Assistant**: add a context builder for the module to `CONTEXTS` in `backend/src/chat.js`, and update
   the module list in `homeContext()`.
6. **Packages**: `npm install <pkg>` inside `backend/` or `frontend/` (keeps the `package-lock.json` up to date;
   the Docker build uses `npm ci`). If a package needs Linux system libraries, add an `apt-get install` line
   to the runtime stage of the `Dockerfile`.

### B. A module that is its own program (another framework or language: Module 3 is the example)
It still runs **inside the portal container**, started and stopped by the portal. Copy how Module 3 does it:
1. **Code** in `services/<name>/`, with a script that builds it (`services/control-tower/portal-build.mjs`) and a
   script that starts it (`services/control-tower/portal-entry.mjs`). No Dockerfile of its own.
2. **Build** in the portal's `Dockerfile`: a build stage for the module, then
   `COPY --from=<stage> ... ./services/<name>` into the runtime image (see the "Build Module 3" stage).
   Leave its local build output out of the image in `.dockerignore`. Also add it to `npm run install:all` and
   `npm run build` in the root `package.json`, so it works on a laptop too.
3. **Start** from the portal backend: `backend/src/<module>/service.js` starts the program when the portal starts
   (`start()` in `app.listen`), restarts it if it stops, and stops it with the portal
   (see `backend/src/m3/service.js`). It listens only on an internal port (Module 3: 5110), never on the server.
4. **Address**: the portal passes `/<module>/...` to it (`app.use('/<module>', proxy)` in `backend/server.js`,
   mounted before the body parsers). Its web pages must be built for that path (Module 3: `/m3/`).
5. **Sign-in**: the portal signs the user in to it (single sign-on), like `POST /api/m3/sso`.
6. **Settings**: give its lines a prefix in `backend/.env` (Module 3: `M3_*`) so they never mix with the portal's.
7. **Data**: in the portal's data folder (`dataPath()`): Module 3 uses the main database `dss-portal.db`.

### Putting a change on the server
1. On your PC: test with `npm run install:all`, `npm run build`, `npm start` (http://localhost:5100).
2. Copy the changed files to `/u01/app13_dss_portal` with WinSCP (never `node_modules`, `dist`, `backend/data`
   or `backend/.env`). New settings: add the lines to the server's `backend/.env`.
3. In SSH: `sudo appctl app13 rebuild`. It must end with `Container dss-portal Started`.
4. Open https://dssportal.efl3plofc.com and check the changed module and one module you did not change.

## Structure
- `backend/` Node.js + Express API (port 5100)
  - `src/parseSummary.js` reads the Summary sheet
  - `src/cbm/` the 4-step flow: reads the 9 CBM reports and the commitment file, builds the Summary (`/api/cbm`)
  - `src/report.js` does the calculations
  - `src/defaults.js` default capacities, margins, rates, commitments
  - `src/store.js` saves settings and reports in `backend/data/`
  - `src/db.js` the main database `backend/data/dss-portal.db` (SQLite, `node:sqlite`); `src/auth.js` keeps the
    accounts there (`portal_users`)
- `frontend/` React (Vite) + Recharts; PDF (jsPDF + html2canvas) and Excel (ExcelJS) are built in the browser

## Run
Every module, Module 1.4 and Module 3 included, runs with the portal: starting the portal is all that is needed.
Needs Node.js 22.13 or newer (`node -v`). Step by step for non-developers: `HOW TO USE.txt`.
```
npm run install:all                         # once, and after every update
npm run build                               # builds the pages (once, and after every update)
copy backend\.env.example backend\.env      # once; set JWT_SECRET, ADMIN_USERNAME, ADMIN_PASSWORD, ANTHROPIC_API_KEY
npm start                                   # http://localhost:5100 (Module 3 starts with it)
```

### Docker (server deployment)
One container for everything: the API serves the built React app and starts Module 3 inside the same container.
On the live server (`/u01/app13_dss_portal`) update with `sudo appctl app13 rebuild`. Elsewhere: Docker with Compose v2.
```
cp backend/.env.example backend/.env    # then edit it
docker compose up -d --build            # http://<server>:5100
```
In `backend/.env` set at least `JWT_SECRET` (long random string), `ADMIN_PASSWORD`, `ANTHROPIC_API_KEY`,
`PUBLIC_URL` (the address users open, used in share links), and for Module 3 `M3_PORTAL_SSO_SECRET`. To use another host port:
`HOST_PORT=8080 docker compose up -d`.

- **Data** (users, settings, reports, SOPs, shared files, the 1.4 database) is in the `dss-data` volume at `/app/backend/data`,
  so it survives rebuilds. Back up: `docker compose cp dss-portal:/app/backend/data ./backup-data`
- **Move existing data in** (from a laptop install): `docker compose cp backend/data/. dss-portal:/app/backend/data/`
  then `docker compose exec -u root dss-portal chown -R node:node /app/backend/data` and `docker compose restart`.
- **Add a user**: `docker compose exec dss-portal npm run add-user -- <username> <password> "Full Name" [admin|manager]`
- **Logs**: `docker compose logs -f` · **Update**: `docker compose up -d --build`
- **HTTPS**: put a reverse proxy (nginx, Caddy, Traefik) in front, set `TRUST_PROXY=1` and an `https://` `PUBLIC_URL`.

Development:
```
npm run install:all
npm run dev:api     # http://localhost:5100
npm run dev:web     # http://localhost:5174 (proxies /api)
```
