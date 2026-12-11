# DSS Operations Control Tower

Internal platform for tracking work, owners and status across all warehouses.
Phase 1: platform core and SOP Workflow Management module.

## Project structure

| Folder            | What it is                                                 |
| ----------------- | ---------------------------------------------------------- |
| `apps/web`        | Browser screens (React + Vite)                             |
| `apps/api`        | Server: permissions, business rules, database (NestJS)     |
| `apps/worker`     | Background jobs: e-mail, SLA checks, imports, PDF reports  |
| `packages/db`     | Database schema, migrations and connection (Prisma 7)      |
| `packages/shared` | Types and constants shared by all apps (browser-safe only) |
| `docs`            | Requirements (BRS) and decision log                        |
| `ops/backup`      | Backup, restore and restore drill scripts (PowerShell)     |

## Requirements

- Node.js 24
- pnpm 12
- MySQL 8

## First-time setup

1. Install packages: `pnpm install`
2. Create a MySQL database user and two databases (`dss_control_tower_dev`,
   `dss_control_tower_shadow`). See the decision log for the exact SQL.
3. Copy `.env.example` to `.env` and fill in the real password.
   Never commit `.env`.
4. Build the shared packages: `pnpm build:packages`
5. Create the database tables: `pnpm db:migrate`

## Daily commands

| Command                | What it does                                  |
| ---------------------- | --------------------------------------------- |
| `pnpm dev:api`         | Start the API on http://localhost:3000/api    |
| `pnpm dev:web`         | Start the web app on http://localhost:5173    |
| `pnpm dev:worker`      | Start the background worker                   |
| `pnpm build:packages`  | Rebuild `packages/db` and `packages/shared`   |
| `pnpm db:migrate`      | Create or apply database changes              |
| `pnpm worker:test-job` | Add a test job (`--fail` for a failing one)   |
| `pnpm format`          | Format all code                               |
| `pnpm check`           | Run all checks: format, lint, types and tests |
| `pnpm test:e2e`        | API tests against the `_test` database        |
| `pnpm test:volume`     | Load test at the BRS design size (`_test`)    |

Run `pnpm check` and `pnpm test:e2e` before every commit.

## Backup and restore

PowerShell scripts in `ops/backup` read the database address from `.env`:
`Backup-Database.ps1`, `Backup-FileStore.ps1`, `Restore-Database.ps1`,
`Restore-FileStore.ps1` and `Invoke-RestoreDrill.ps1` (a full drill into
`RESTORE_DATABASE_URL`). Each script explains itself with `Get-Help .\<script>.ps1 -Full`.

## Useful addresses (development)

- Health: http://localhost:3000/api/health
- Database health: http://localhost:3000/api/health/db
- API documentation: http://localhost:3000/api/docs

## Rules

- Install versions tied to our tools explicitly: `prisma@7`, `typescript@6`, `@types/node@24`.
- Local imports end in `.js` (ESM), e.g. `import { x } from './x.js'`.
- `packages/shared` must work in the browser: no Node-only code.
- Never commit `.env`, `node_modules`, `dist` or generated Prisma files.
