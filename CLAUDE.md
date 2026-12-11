# DSS Portal

Node.js/Express API (`backend/`) + React/Vite frontend (`frontend/`). In production the API also serves
`frontend/dist`; it is deployed as one Docker container (`Dockerfile`, `docker-compose.yml`).
See `README.md` for the modules and how they work.

## THE RULE: one portal, one container
The portal and **every** module run in ONE Docker container (`dss-portal`). The live server
(`/u01/app13_dss_portal` on webhostvm, https://dssportal.efl3plofc.com) is updated only with
`sudo appctl app13 rebuild`, which builds and starts only `dss-portal`; the user has no other Docker rights.
Never add a separate service/container to `docker-compose.yml`, and never give a module its own start command,
address or sign-in. A module that is its own program goes in `services/<name>/`, is built in a stage of the portal
`Dockerfile` and started by the portal backend (pattern: Module 3, `backend/src/m3/service.js`). See README
"Adding a new module".

## Adding or changing a module
Follow the checklist in README.md, section "Adding a new module". The rules that matter most for deployment:
- Save module data **only** via `dataPath()` from `backend/src/paths.js`, in a sub-folder per module
  (`dataPath('m3', ...)`). Only that folder is on the persistent Docker volume.
- The main database is ONE SQLite file, `dataPath('dss-portal.db')`, for every module (no other database server).
  Open it only through `backend/src/db.js`, which opens and closes the file per call: never hold a connection open,
  or Module 3's `prisma migrate deploy` fails with "database is locked". Prefix every table (`portal_*`, `<module>_*`);
  the unprefixed tables (`users`, `settings`, `reports`, `jobs`, ...) are Module 3's (Prisma): never touch them.
  When moving a module off JSON files, import the old file once with `db.once(...)` and keep the file as a backup.
- Portal accounts are in `portal_users` (`backend/src/auth.js`); `backend/data/users.json` is only the old backup.
- Every new environment variable goes in `backend/.env.example` with a comment.
- New API routes are mounted in `backend/server.js` under `/api/<module>` behind `requireAuth`.
- Add the module's AI-assistant context to `CONTEXTS` in `backend/src/chat.js`.
- Install packages with `npm install` in `backend/` or `frontend/` so `package-lock.json` stays in sync (Docker uses `npm ci`).
- A module that is its own program goes in `services/<name>/` but runs INSIDE the portal container (README part B).
- Module 3 (Operations Control Tower) is such a service: `services/control-tower/` (NestJS + Prisma, pnpm; SQLite: the portal's main database `<data>/dss-portal.db`). The portal starts it,
  passes `/m3` to it and signs people in to it: `backend/src/m3/service.js`. Its settings are `M3_*` in `backend/.env`.

## Commands
- Dev: `npm run dev:api` (port 5100) and `npm run dev:web` (port 5174, proxies `/api`)
- Build frontend: `npm run build`
- Docker: `docker compose up -d --build` (live server: `sudo appctl app13 rebuild`)
