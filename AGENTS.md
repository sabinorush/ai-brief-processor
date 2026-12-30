# AGENTS.md

This file provides guidance when working with code in this repository.

## What this is

Submits a briefing (title + free text), processes it with an LLM in the background, and shows
the structured result as it becomes available, with status (`PENDING → PROCESSING →
COMPLETED/FAILED`) always visible in the UI. Architecture decisions are in
`DECISOES-DE-ARQUITETURA.md`; `README.md`
(in Portuguese) has the complete write-up of decisions, trade-offs, and known limitations — read
it before making architectural changes.

## Product language

Briefing titles and content, examples, fixtures, test data, user-facing messages, and generated
analyses must always be written in Brazilian Portuguese. Keep this language consistent when adding
or changing prompts, UI copy, documentation examples, seeds, and tests. Use another language only
when a test explicitly targets internationalization or invalid/unexpected external input.

## Commands

This is a **PNPM workspace** (`/packages/contracts`, `/backend`, `/frontend`). Install once from
the repo root; root scripts use `--filter`, so package commands do not require changing folders.

```bash
docker compose up -d              # Mongo + Redis (only infra that runs in Docker)
cp .env.example backend/.env      # then set a real OPENROUTER_API_KEY
pnpm install                      # from repo root — installs + links all packages
```

Run each process in its own terminal:

```bash
pnpm dev:api                      # Fastify API on :3001
pnpm dev:worker                   # BullMQ worker (job processing)
pnpm dev:frontend                 # Next.js UI on :3000
```

Build / lint / test from the repository root:

```bash
pnpm build             # contracts -> backend -> frontend
pnpm lint              # all packages
pnpm test              # backend + frontend; backend integration needs Mongo
pnpm check             # format:check + lint + test + build
```

Run a single backend test file: `pnpm --filter @brief-processor/backend exec vitest run
src/worker/process-brief-job.test.ts`
(no watcher/harness flag layer beyond vitest's own).

Formatting is configured once at the workspace root (`.prettierrc.json`, with the Tailwind class
sorter), covering all three packages — run from the repo root:

```bash
pnpm format             # applies
pnpm format:check       # check only, no changes
```

**If you edit `packages/contracts/src`**, rebuild before backend/frontend see the change — they
consume the compiled `dist/`, not the TypeScript source directly:

```bash
pnpm build:contracts                 # one-off
pnpm dev:contracts                   # tsc --watch
```

## Architecture

```
React UI (Next.js) → Fastify API → MongoDB (writes PENDING)
                                  → BullMQ (enqueues job, jobId = brief._id)
                                                ↓
                                         Worker (separate process)
                                                ↓
                                    OpenRouter (Structured Outputs)
                                                ↓
                                   validates with Zod → writes COMPLETED/FAILED to MongoDB
```

The frontend **polls** (every 3s) a brief while it's `PENDING`/`PROCESSING`, stopping once status
becomes `COMPLETED` or `FAILED`. The list view (`/`) also polls while any item is
`PENDING`/`PROCESSING`. There is no WebSocket/SSE — polling is a deliberate simplification (see
README's "Limitações conhecidas").

### Package boundaries

- **`/packages/contracts`** — executable Zod contracts shared between frontend and backend,
  compiled to `dist/` and imported as `@brief-processor/contracts`. This is the source of truth for
  request/response/error shapes crossing the HTTP boundary — types are inferred from these
  schemas, never hand-duplicated on either side.
- **`/backend/src/domain`** — MongoDB persistence shape only (`_id: ObjectId`, `Date`). Never
  imported by routes/worker directly for I/O — it never leaks past the repository layer. Only
  `services/brief-repository.ts` imports `mongodb`; routes and the worker pass ids around as
  plain `string` (conversion to/from `ObjectId` happens inside the repository).
- **`/backend/src/api`** — `build-server.ts` constructs the Fastify instance without calling
  `listen()` (testable without real infra); `routes/briefs.ts` is a Fastify plugin;
  `error-handler.ts` enforces the single error contract below.
- **`/backend/src/worker`** — `process-brief-job.ts` holds the actual processing logic with all
  dependencies (repository functions, LLM client, logger) injected via a `deps` parameter
  (`ProcessBriefJobDeps`), defaulting to real implementations. This is what lets the riskiest
  logic (status-transition guarding, retry handling) be unit-tested with zero Mongo/Redis/network
  — see `process-brief-job.test.ts`. `worker/index.ts` is just the BullMQ `Worker` lifecycle
  entrypoint.
- **`/backend/src/services`** — `mongo.ts` (connection), `queue.ts` (BullMQ/IORedis + queue
  domain functions), `llm.ts` (OpenRouter client), `brief-repository.ts` (all Mongo reads/writes
  for briefs), `logger.ts`.
- **`/frontend/features/briefs`** — API, hooks, screens and components that know the brief domain.
  Generic UI lives in `/frontend/components/ui`; HTTP, polling and formatting infrastructure live
  under `/frontend/lib`.

### Status-transition safety (read before touching worker or repository code)

Every status write in `brief-repository.ts` filters on the _expected source status_
(`{ _id, status: { $in: [...] } }`) and checks `matchedCount` before treating the transition as
successful — a stale or duplicate job can never clobber a more recent result. `jobId = brief._id`
prevents BullMQ from double-enqueuing the same job; the guard above covers the rest.

The worker's own guard has a specific, previously-broken failure mode worth knowing about: since
BullMQ reuses the same `jobId` across retry attempts, a brief that is already `PROCESSING` (set by
attempt 1) must **not** be treated as "someone else is handling it, skip" on attempt 2/3 — that
was a real bug that permanently stuck briefs in `PROCESSING`. Only `COMPLETED`/`FAILED` are
terminal-skip states; `PROCESSING` on entry means "this is my own retry, proceed to call the LLM
again." See the comment in `process-brief-job.ts` and the regression test in
`process-brief-job.test.ts` before changing this logic.

### Error contract

Every API error response has the same shape (`packages/contracts/src/api-errors.ts`):
`{ code, message, details? }`, with a stable `code` (`VALIDATION_ERROR`, `NOT_FOUND`, `CONFLICT`,
`BAD_REQUEST`, `INTERNAL_ERROR`) for clients to branch on. Internal error details (raw
Mongo/Redis/OpenRouter errors) never leave the generic `INTERNAL_ERROR` — they're logged
server-side only. The frontend validates every error response against `apiErrorSchema` before
trusting it.

### LLM integration

`backend/src/services/llm.ts` calls OpenRouter (OpenAI-SDK-compatible via `baseURL`) using
**Structured Outputs** (`zodResponseFormat`) — the JSON Schema sent to the provider is derived
directly from `briefResultSchema` (Zod), and the worker **revalidates the response with the same
schema** before persisting (never trust a provider's output blindly). The model is pinned via
`OPENROUTER_MODEL` (default `nvidia/nemotron-3-super-120b-a12b:free`) rather than using
OpenRouter's `openrouter/free` meta-router — that router was tested and found to non-deterministically
route to models that don't reliably honor `structured_outputs`. Don't switch back to the
meta-router without re-validating structured-output reliability.

### Reliability behaviors already implemented (don't regress silently)

- Hard 25s timeout on the OpenRouter call.
- BullMQ `attempts: 3` with exponential backoff; only marks `FAILED` once `job.attemptsMade`
  shows no attempts remain.
- Stalled-job detection means a killed worker process never leaves a brief stuck `PROCESSING`
  forever — another worker picks it up.
- If enqueueing itself fails (e.g. Redis down), the brief is marked `FAILED` instead of stuck
  `PENDING` — enqueue has its own 5s timeout in `services/queue.ts` because `ioredis` is
  configured with `maxRetriesPerRequest: null` (BullMQ's recommendation for workers) and would
  otherwise retry forever instead of failing fast.
- Manual retry: `POST /briefs/:id/retry` only acts on a `FAILED` brief (`409` otherwise), resets
  to `PENDING`, increments `retryCount`, and re-enqueues.

## Testing

Backend tests target the two highest-risk pieces, not broad coverage:

- `worker/process-brief-job.test.ts` — unit tests, all dependencies faked (no Mongo/Redis/network).
- `services/brief-repository.test.ts` — integration tests against a **real** Mongo instance
  (`brief_processor_test` db) because the thing being validated is actual `$in` + `matchedCount`
  query semantics, not an approximation. Requires `docker compose up -d mongo` first.

Frontend tests cover the form and polling mechanics; contracts are validated indirectly by both
frontend and backend suites.

## Environment

Backend env vars are validated at startup via Zod (`backend/src/config/env.ts`) — fails fast with
one readable error instead of scattered runtime `undefined` checks. Required: `MONGODB_URI`,
`REDIS_URL`, `OPENROUTER_API_KEY`. Optional with defaults: `OPENROUTER_MODEL`, `PORT` (3001),
`CORS_ORIGIN` (`http://localhost:3000`). See `.env.example`.

## Consciously out of scope

Auth/multi-tenancy, pagination on the list endpoint, vector DB/RAG, a formal DLQ or circuit
breaker for the LLM provider, WebSocket/SSE, and application Dockerfiles (only infra runs in
Docker; apps run via `pnpm dev:*`). These are deliberate scope cuts for a study project, not oversights — see README's "Limitações conhecidas" for the full reasoning per item
before "fixing" any of them.
