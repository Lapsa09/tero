# AGENTS.md — turnera

Turnera is a patient-notification and queue-pacing overlay for public health centres
in Argentina. It is **not** a clinical record system and never writes to HSI: it reads
the queue and adds patient-facing certainty (ETA, position, calls, fallbacks).

The product is documented as an OpenSpec change in
`openspec/changes/add-turnera-mvp/` (`proposal.md`, `design.md`, `specs/`, `tasks.md`).
`tasks.md` is the source of truth for progress. Read it before starting work.

## Stack

- Node 22 + TypeScript (strict) + pnpm 10 workspaces.
- `apps/api` — Express 5 + Zod + Drizzle ORM + PostgreSQL 16, SSE via `RealtimeHub`.
- `apps/console` — React 19 + Vite staff console (check-in, 1-tap call, triage, offline buffer).
- `apps/patient` — React 19 + Vite PWA at `/t/:token` (live polling, "voy en camino").
- `apps/screen` — React 19 + Vite wall display at `/s/:efectorId/:serviceId` (no clinical data).
- `apps/hsi-connector` — separate read-only Node process polling HSI REST (JWT), with a
  field-level ACL in `src/mapping.ts`. Tier 1 = roster only; tier 2 = live queue.
- `packages/shared` — domain types, Zod schemas and `createTurneraClient` used by every
  frontend and the connector. Build it before anything else.
- Dev orchestration: `docker-compose.dev.yml` + `Caddyfile`. No Kubernetes.

Do not add a dependency that changes this shape without updating `openspec` design D12.

## Commands

Run from the repo root:

```bash
pnpm install
pnpm build          # builds packages/shared, then every app
pnpm typecheck
pnpm lint
pnpm format:check   # pnpm format to write
pnpm test           # vitest run, all workspaces
pnpm test:watch
```

Single test file / single test:

```bash
pnpm exec vitest run apps/api/tests/api-queue.test.ts
pnpm exec vitest run apps/api/tests/api-queue.test.ts -t "calls the next ticket"
```

Database (requires PostgreSQL, see below):

```bash
pnpm db:migrate     # idempotent up
pnpm db:rollback    # one step down (--all for everything)
pnpm db:seed        # dev tenant, efector, services, staff users
pnpm db:generate    # drizzle-kit after editing src/db/schema.ts
```

Local dev:

```bash
docker compose -f docker-compose.dev.yml up   # db + api + frontends + Caddy on :8080
pnpm dev                                       # or run workspaces on the host
```

Frontends: console `http://localhost:5173`, patient `http://localhost:5174`,
screen `http://localhost:5175`, API `http://localhost:3000`.

## Environment

Copy `.env.example` to `.env`. API essentials:

- `DATABASE_URL` — e.g. `postgres://turnera:turnera@localhost:5433/turnera`
- `AUTH_SECRET` — at least 32 chars; production refuses the checked-in dev secret.
- `NOTIFICATIONS_MODE=simulated` (default) records messages instead of sending.
- `WHATSAPP_ENABLED=false` until the templates in `docs/whatsapp-plantillas.md` are approved.
  With `NOTIFICATIONS_MODE=live` it also needs `WHATSAPP_PHONE_NUMBER_ID` and
  `WHATSAPP_ACCESS_TOKEN`; `WHATSAPP_TIMEOUT_MS=5000` caps each send. There is no SMS channel.
- `INTERNAL_TOKEN` — shared secret for the connector's `/internal/*` calls; must equal
  the API's `AUTH_SECRET`.
- `GUARDIA_REPEAT_SECONDS=90`, `GUARDIA_MAX_REPEATS=2` — unanswered guardia calls repeat
  at that interval and escalate to staff one interval after the last repeat. They need
  `JOBS_ENABLED=true`.
- `DATA_RETENTION_DAYS=180`, `PATIENT_LINK_TTL_SECONDS=86400`.

Connector essentials: `API_BASE_URL`, `INTERNAL_TOKEN`, `CONFIG_REFRESH_SECONDS`, and
the per-efector config (`tier`, `baseUrl`, `username`, `secret`, `pollIntervalSeconds`,
`enabled`) stored in `connector_configs` and managed through `/connectors/:efectorId`.

## Tests and database

- Unit tests run without a database. API integration tests need PostgreSQL and skip
  themselves when it is unreachable (`describe.skipIf(!dbAvailable)`).
- The checked-in dev setup expects PostgreSQL 16 on **port 5433** with
  `turnera` / `turnera` / database `turnera`, plus `turnera_test`.
- Test fixtures in `apps/api/tests/helpers/test-app.ts` reset the schema between files.
- Do not mock the database in `apps/api/tests/api-*.test.ts`: they are the proof that
  tenant isolation, RBAC, idempotency and reconciliation actually work.

## Conventions and gotchas

- `packages/shared` must be built (`pnpm build:shared`) before typecheck/test/build of apps.
- All data access is tenant-scoped: every table carries `tenant_id`; cross-tenant reads
  return 404 and wrong-efector access returns 403. Do not bypass `assertEfectorAccess`.
- Mutating console actions carry an idempotency key. Offline replay must stay exactly-once;
  in-flight replays return 409 `REQUEST_IN_FLIGHT`, validation failures are dropped.
- Guardia safety is non-negotiable: an absent guardia patient returns to triage and is
  **never** told to go home. Scheduled absences are rescheduled.
- The public screen may show ticket/code, alias and destination only — never full name,
  document, diagnosis or reason for visit.
- The HSI connector is the only place that knows external field names. It discards clinical
  fields before publishing and never logs payloads.
- Tier 0 must not call HSI at all. HSI failures degrade the connector, not the queue.
- `pnpm` v10 does not run pre/post scripts by default; `onlyBuiltDependencies: ["esbuild"]`.

## Current state (Dec 2026)

MVP implemented through phase 3 (guardia basics).
39/49 tasks in `openspec/changes/add-turnera-mvp/tasks.md` are checked. Guardia repeat timings
await the clinical sign-off (8.4). The open tasks are external:
HSI spike 5.1 (no HSI instance/repo access), security/data approvals 6.1/6.3/6.4,
production deploy/pilot 7.1–7.5, and clinical safety sign-off 8.4. Documents for those
exist as drafts in `docs/` (`hsi-spike.md`, `threat-model.md`, `access-review.md`,
`runbook-piloto.md`).

## Keep this file current

Update this file in the same change that alters the stack, commands, entrypoints, env
requirements, or the completed/open task status.
