# Lomi Take-Home — Architecture & Implementation Plan

> Status: **v12** — M0–M7 done (the video is recorded by the author). Deadline: **Sat 28 Nov 2026, 23:59 UTC**.
> Brief: https://github.com/Lomi-Labs/take-home-assignment

### Changes after M7: API versioning
- **NestJS URI versioning, per endpoint:** `app.enableVersioning({ type: VersioningType.URI })` with **no global default**. Each controller declares its version (`@Controller({ path: 'documents', version: '1' })`), the internal callbacks included (worker and API deploys can skew), and a single route can later move ahead with `@Version('2')`.
- **Clients name the version in each path** (`/v1/documents`; the worker uses `INTERNAL_ATTEMPTS_PATH = '/v1/internal/attempts'`). A single client-wide prefix was rejected, because different endpoints may sit on different versions.
- `/health` is `version: [VERSION_NEUTRAL, '1']`: unversioned for the compose health check and probes, `/v1/health` for clients.
- The e2e test app enables the same versioning, because it's app-level, not a provider. A test asserts that the unversioned `/document-types` is a 404.

### Changes in M6 (implementation findings)
- **Web layout:**
  - `api/` holds the envelope client and TanStack Query hooks.
  - `lib/` holds a hash router (two pages, so no router package), formatting, and highlight segmentation.
  - `components/` holds the toast, badge, progress bar, upload dialog, and `review/` (value card, correction form, document text).
  - `pages/` holds the list and detail pages.
  - The styles come from the approved static mockup.
- **Polling** (1.5 s) runs only while a visible document is queued or extracting. Reviews invalidate the document's query prefix, which also refreshes its version queries.
- **Detail page:**
  - It shows the active version by default, and `#/documents/:id/v/:n` opens any extracted version **read-only**.
  - Order: changed values first, then other pending values, then gaps, then done (collapsed; carried over labelled with ↺).
  - The document panel has a Text tab (parsed text with every quote highlighted at the API's offsets; the selected one scrolls into view) and a PDF tab (`iframe` on the streamed file).
  - Banners: a newer version extracting ("reviews made now carry over"), a newer version failed (with Retry), or viewing an old version.
- **Review card:** approve / correct, or confirm / fill for a gap. Reviewed values can be changed again. A 422 shows inline, and a 409 shows a toast and refetches. A correction shows "model said: …", because the model's value is never overwritten.
- **API message fix:** `fieldValueErrors` now returns predicates such as "has an invalid amount (must be …)", which read after "The value …" in the review API and "Extracted value …" in `gap_detail`. Before, the message read "value amount: amount must be …".
- **Tests:** 4 lean unit tests on highlight segmentation (exact offsets; overlapping and out-of-range spans dropped without corrupting the text), routes and value formatting.
- **Checked in a real browser** (headless Chrome driven over the DevTools protocol, against the live stack with Claude):
  - approve moves a card to done;
  - an invalid money correction shows the 422 inline;
  - filling the market report's income gap works;
  - a review made elsewhere, then clicking Approve, gives the stale 409 toast;
  - uploading through the dialog navigates to the document, shows "Extracting v1 — reading the PDF…", and polling reaches `extracted` (6 fields, 1 gap).

### Changes in M5 (implementation findings)
- **Modules:**
  - `documents/` holds the document commands, the read side, and `GET /document-types`.
  - `values/` holds the review service and the value view shared by both modules.
  - Response shapes live in `@lomi/shared` (`api.ts`), so the M6 UI uses the same types.
- **Upload:**
  - Multer with in-memory storage, 10 MB limit (413). The PDF check is the `%PDF-` header (400). An unknown `type` is a DTO validation error, so **400, not 422**.
  - New documents get uuid ids; the seeded ones keep their manifest ids.
- **New version** (`POST /documents/:id/versions`):
  - Runs under the document lock: duplicate check against the **current** version's sha (200, `duplicate: true`), then write `v<n+1>/original.pdf`, supersede in-flight versions and cancel their live attempts, insert the version and parse attempt, commit, dispatch.
  - **The PDF is written while holding the lock**, so two concurrent uploads can't claim the same `v<n>` path. It's still on disk before the row commits.
- **Retry:**
  - Only a `failed` current version can be retried (409 otherwise, including a double click).
  - It starts at `llm` when `text_path` is set.
  - It sets `meta.retried_at`, and **the reconciler's lost-job budget counts attempts from there**. Without that, a version that had used its 3 re-dispatches would fail again on its first lost job.
- **Review** (`POST /values/:id/review`):
  - Runs under the document lock, the same lock finalize takes.
  - Order of checks: 404, then not the active version (409), then stale `expected_review_id` (409; the key is required, `null` meaning "no review seen"), then approve with a value (400), then invalid correction (422, one entry per field-validator error).
  - Money corrections are stored with `currency: null` when it's omitted.
- **Reads:**
  - `GET /documents` is sorted failed first, then most pending reviews, then newest.
  - `GET /documents/:id/versions/:n` includes the parsed text, so the UI can highlight evidence offsets.
  - `GET /values/:id/reviews` walks `previous_value_id` across versions, so carried reviews appear next to their original.
  - The PDF download is streamed (`StreamableFile`, not wrapped in the envelope).
- **Tests (2 new e2e, 3 mutants caught):**
  1. Upload, extract, review (4 approved, 1 corrected), re-upload the same bytes (200, nothing created), upload v2 and re-extract. Exactly `due_date` and `total_amount` are pending, the correction carries over, history spans both versions, and v1 can't be reviewed any more. Also covered: 409 for a stale review id and 422 for a malformed correction.
  2. Upload validation (400); supersede mid-extraction (v1 `superseded`, its attempt `cancelled`, a late callback gets 409); retry is 409 unless failed, 202 when failed, and 409 on a double click.
- **Checked live on the dev stack:**
  - Retrying the 3 seeded documents left failed by M3: the parse stage succeeded, then LLM failed visibly with `llm_not_configured` (no key).
  - With the fake provider, the retry went **straight to the llm stage** (no re-parse) and the versions were extracted.
  - v1 approved, then v2 uploaded through the API: 2 fields carried over, the changed due date pending with its previous value, and the fake's gaps back to pending.

### Changes in M4 (implementation findings)
- **The worker is organized by stage, with shared plumbing in `common/`:**
  - `common/http-clients/` holds `HttpClientsModule` with `internal-api/internal-api.client.ts` (`InternalApiClient`, the callbacks), following the team's http-clients layout but using native `fetch` instead of axios. `common/errors/` holds `StageError` and `StaleAttemptError`.
  - `attempts/` holds `AttemptRunnerService` (the lifecycle every stage shares).
  - `parse/` and `llm/` each have `processors/`, `services/` and `constants/`.
  - `storage/` can write only `parsed.txt` (enforced in code).
- **Stage lifecycle:**
  - The runner calls `/start`, then the stage does its work and ends with its `/complete` callback.
  - A `409` or `404` stops the stage quietly and completes the job.
  - A retryable failure calls `/fail {final:false}` and rethrows, so BullMQ retries that stage.
  - A permanent failure, or the last try, calls `/fail {final:true}` and throws `UnrecoverableError`.
  - If even `/fail` can't be delivered, the BullMQ failure is picked up by the reconciler.
- **Callback client:** network errors, 429 and 5xx are retried with backoff for about 60s (1, 2, 4, 8, 15, 15, 15 s) and then give up as `callback_unreachable` (retryable). Any other 4xx is a permanent `callback_rejected`.
- **Parse:**
  - Runs `unpdf` pinned to **2.2.3**, with pages merged.
  - Checks the PDF against its sha256 first (`file_missing`, `file_corrupted`).
  - An empty text layer is a permanent `no_text_layer` failure.
  - Writes `parsed.txt` atomically: temp file, fsync, rename.
  - **A test asserts that the worker's text for all 4 fixtures equals the API's fixture texts byte for byte**, so evidence offsets can't drift if the parser changes.
- **LLM:**
  - Calls the Messages API on `claude-opus-5-5` with `output_config: { effort: 'low', format: json_schema }`, streamed to `finalMessage()`. No temperature, which this model doesn't accept.
  - **The schema has no unions or optional properties.** Every property is a required string, with `""` meaning "not applicable", which stays within the API's schema-complexity limits. The worker maps that flat output to typed candidates; a value that doesn't fit is passed through for the API to flag as `invalid_format`.
  - `refusal` → `llm_refused`, `max_tokens` → `llm_truncated` and invalid JSON → `llm_bad_output` are permanent failures, and they keep the prompt and response on the attempt.
  - 408/409/429/5xx and connection errors are retryable (`llm_unavailable`); the SDK also retries twice internally. Other 4xx errors are permanent (`llm_request_rejected`).
  - With no API key the worker still boots, and every LLM attempt fails visibly as `llm_not_configured`.
- **`LLM_PROVIDER=fake`:** a deterministic offline extractor. It reads `Label: value` lines named after the field key; every other field is `not_found`. Its output goes through the same API validation as Claude's.
- **Tests (10, two mutants caught):** the parser matches the fixtures; the stage lifecycle (409 stops, retryable non-final, last try or permanent is final); the output mapping, bad output, and a union-free schema.
- **Checked live in Docker** (isolated compose project, fake provider): seed → reconcile → parse → llm → all 3 seeded versions `extracted`, with `unpdf@2.2.3` recorded and values and gaps written.
- The dev stack's seeded documents were marked `failed` during M3 and stay that way until M5's `POST /documents/:id/retry`.

### Changes in M3 (implementation findings)
- **The callback routes are `/complete/parse` and `/complete/llm`** (not one stage-dependent `/complete`), so each body has its own class-validator DTO through the global `ValidationPipe`. The shared contract lives in `@lomi/shared` (`callbacks.ts`) and `@lomi/shared/dto` (`callbacks.dto.ts`), and the M4 worker will use the same types.
- **The API verifies the worker's parse report:** it re-hashes `parsed.txt` and requires the sha to match before recording the checkpoint.
- **Every Redis call in the API is bounded** by ioredis `commandTimeout: 2000` on the API's client. BullMQ requires `maxRetriesPerRequest: null`, so without it a call to a dead Redis would hang an upload forever; checked by pausing Redis (`queue.add` rejects after 2.0s). Only the API sets it: the worker uses blocking `BZPOPMIN`. `RedisService.onModuleInit` waits for Redis once at boot, just as Prisma's `$connect` waits for Postgres. The pg pool has `connectionTimeoutMillis: 2000`. `dispatch()` never throws; a deferred dispatch is left to the reconciler.
- **`RECONCILE_INTERVAL_MS`** (default 15000, `0` = off, which tests use to call `reconcileOnce()` directly).
- **The global `ValidationPipe`, `ResponseInterceptor` and `HttpExceptionFilter` are `APP_PIPE`/`APP_INTERCEPTOR`/`APP_FILTER` providers in `AppModule`**, so the e2e tests get the same pipeline. `bootstrap()` in `main.ts` adds the 5 MB JSON body limit for LLM callbacks, shutdown hooks and `listen`.
- **Code layout conventions:**
  - Modules are split into `controllers/`, `services/`, `constants/` and `types/`.
  - Service files hold only the injectable class; helpers are private methods, and constants live in `constants/`.
  - The per-document row lock is `PrismaService.lockDocument(tx, id)` (raw SQL, because Prisma has no `FOR UPDATE`); M5 uploads and reviews will use it too.
  - The fence (`lockAttempt`/`assertLive`) lives on `AttemptsService` and `FinalizeService` reuses it.
- **The e2e tests are isolated** (`lomi_test` database, Redis DB 1). They never touch dev data, and the Docker worker (Redis DB 0) never consumes test jobs.
- **Checked live in Docker:** the boot reconcile dispatched the seeded rows; the worker validated the payloads; its stub failed without a callback; the next tick marked the versions `failed` with `job_failed`. The seeded dev documents stay `failed` until M4 plus M5's retry, or a DB reset.

### Changes in M2 (implementation findings)
- The pure domain code (`apps/api/src/domain/`) is built and tested: `NormalizedText` (with an offset map), `validateCandidates`, `isGrounded`, `sameFieldValue`, `decideCarryOver`. There's no Nest/Prisma/IO, so it can be tested in milliseconds.
- **"Verbatim" also folds typographic quotes and dashes** (’ → ', “ → ", – — → -). Models routinely emit ASCII for these, and a false "hallucination" gap would cost reviewer time.
- A quote must be at least 3 normalized characters.
- **The test texts are produced by the worker's actual parser** (`unpdf` 2.2.3, pages merged) and stored in `apps/api/test/fixtures/parsed/`. M4 must pin the same version.
- `@lomi/shared/dto` loads `reflect-metadata` itself, because class-transformer's `@Type()` needs it at decoration time.
- **Gaps across versions: the conservative default is kept** (always re-pending), because the open question wasn't answered.
- **Enums use the const-object pattern** (`export const GapReason = {…} as const` plus a same-named union type), which is the shape Prisma generates. It's used as `GapReason.not_found` and `@IsEnum(GapReason)`. A TS `enum` was rejected because it's nominal: Prisma rows and JSON literals wouldn't be assignable without casts (verified).

### Changes in M1 (implementation findings)
- **Partial indexes live in `schema.prisma`**, via Prisma 7's `partialIndexes` preview feature, so `migrate dev` doesn't report drift. The reconciler's index predicate is `deleted_at IS NULL`. Postgres rewrites `status IN (...)` to `= ANY(ARRAY[...])`, which Prisma would report as drift forever.
- **The DB enforces five CHECKs:**
  - a gap XOR a value;
  - `corrected_value` present iff the action is `correct`;
  - a carry-over review has a source;
  - no JSON-literal `null` in `field_value` or `corrected_value`. A JSON `null` is not SQL `NULL`, so without this a row could have neither a value nor a gap reason. A probe caught it. App code writes gaps with `Prisma.DbNull`.
- ~~Soft-delete extension~~ **removed after review** (it needed hacks around Prisma). The `deleted_at` columns stay as a convention; nothing writes them yet. `PrismaService` extends `PrismaClient` directly, and `prisma.config.ts` loads `.env` with dotenv.
- **Storage is a bind mount of `./storage`** (not a named volume), so Docker and local `pnpm dev` see the same files the shared Postgres points at.
- **The API container runs** `prisma migrate deploy && node dist/seed/main.js && exec node dist/main.js`. The image includes `openssl`, which Prisma's schema engine needs.

### Changes since v4 (M0 review)
- **class-validator + class-transformer replace zod everywhere.** The API uses a global `ValidationPipe`. Job payloads are DTO classes in `@lomi/shared/dto`.
- **`@nestjs/config` `ConfigService`** replaces the custom config class. Env is validated with class-validator at boot.
- **Redis is a `RedisModule` + `RedisService`** (separate files) in each app.
- **Health is its own `HealthModule`** (controller + service).
- **The worker is a small NestJS app:** an application context with no HTTP server, `@Processor` classes, and `ConditionalModule` for `WORKER_QUEUES`.
- **Tests are lean for now** (§11): only the tests guarding the brief's hard requirements.

### Changes since v3
- **Two BullMQ queues:** `parse` (PDF → `parsed.txt`) and `llm` (text → candidates). The API chains the stages, so an LLM retry structurally can't re-parse (§5).
- The separate `/parsed` callback is removed. A parse attempt's `/complete` *is* the text checkpoint. `extraction_attempts.stage` was added.
- Decisions locked: snake_case responses, `claude-opus-5-5`, **no deploy**.
- Toolchain pinned after checking current releases (§2): Nest 12 is ESM-only, so the repo is ESM. TypeScript 6.0, Prisma 7.10 (stable), Vitest 4, oxlint. (Validation library superseded in v5: class-validator.)

### Changes since v2
- Every table has **`created_at`, `updated_at`, `deleted_at`** (soft delete), §4.3.
- **`field_type` is explained** (§4.4). `review_source_id` is **NULL for human reviews**, since there's no users table yet, and the `X-Reviewer` header is gone.
- **The worker writes `parsed.txt` itself.** The text no longer travels over REST.
- **Parsing is resumable and never repeated:** each version's text is parsed once and frozen. The worker skips `unpdf` whenever valid text already exists (§5.4).
- **API responses use the standard envelope:** a global `ResponseInterceptor` plus `HttpExceptionFilter`, with snake_case keys (§8.1).

---

## 0. TL;DR

1. **The API owns all state.** It is the only process with Postgres access (Prisma) and the only writer of `original.pdf`.
2. **The worker is stateless compute with one write permission:** it writes `parsed.txt` to a path the API chose. It has no DB access and talks to the API only through BullMQ (in) and internal REST (out).
3. **Two queues, `parse` then `llm`, chained by the API.** Each version's PDF is parsed at most once. The text is checkpointed to storage and the DB, and LLM retries never touch the PDF.
4. **BullMQ owns liveness and retries** (locks, stalled detection, backoff). **Postgres owns outcomes** (status, values, reviews, attempts, prompts, raw responses).
5. **The reconciler runs in the API.** It asks BullMQ about each in-flight job: missing jobs (`FLUSHALL`) are re-dispatched, and failed jobs whose failure was never reported become `failed`.
6. **The fence is the attempt status.** Callbacks are only accepted for a `queued`/`running` attempt, with `UNIQUE(version_id, field_key)` as the final guard.
7. **Evidence validation and carry-over run in the API's finalize transaction.**
8. **Carry-over is position-independent.** The previous passage must still exist in the new text, plus a span overlap or an equal value.
9. **A correction is an annotation.** Extracted values are immutable, reviews are append-only, and the effective value is derived.
10. **A new version supersedes an in-flight one.** The UI polls only while something is in flight.

---

## 1. What the fixtures tell us

| Fixture | Trap | Design answer |
|---|---|---|
| invoice v1 → v2 | Only `due_date` (2025-10-14 → 2025-11-13) and `total_amount` ($5,230.29 → $6,126.45) change. `Payment Terms` changes but is not a field. A header and a new paragraph shift all offsets. | Compare **passages**, not offsets → **exactly 2 pending, 3 carried over.** |
| invoice v2 | "supersedes the version issued on **2025-09-14**" repeats the issue date. | Labelled-line quotes, plus span overlap or equal value. |
| invoice | `Subtotal` vs `Total Due`. | Field descriptions + value-must-be-in-quote. |
| lease | Quotes span line breaks (`twenty-four (24)\nmonths`). | Whitespace-normalized verbatim match (§6.2). |
| lease | `March 1, 2025` → ISO date. | Date grounding parses date tokens in the quote. |
| market report | Distractors: 4.9% prior vacancy, $2,540 2BR, "3%" outlook. | Descriptions + grounding. |
| market report | `median_household_income` is absent. | **Gap with reason.** |
| vendor | `MERIDIAN OFFICE SUPPLIES LLC` in all caps. | Case-insensitive string grounding. |

Golden values (for the optional real-LLM eval):

```
invoice v1: INV-2025-0847 | 2025-09-14 | 2025-10-14 | Meridian Office Supplies LLC | 5230.29 USD
invoice v2: same, except due_date 2025-11-13, total_amount 6126.45 USD
lease:      Dana Okafor | 2350.00 USD | 3525.00 USD | 2025-03-01 | 24
report:     Q3 2025 | Eastport-Harborview Submarket | 4.2 | 1985 USD | 3.8 | GAP(not_found)
```

---

## 2. Tech choices

| Concern | Choice | Why |
|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | Required. Strict deps make "worker can't import Prisma" real. |
| API | **NestJS 12** (ESM) + `@nestjs/bullmq` + `@nestjs/schedule` + `@nestjs/config` | Modules map to documents / reviews / extraction. |
| Worker | **NestJS 12 application context** (no HTTP) + `@nestjs/bullmq` `@Processor` classes | Same conventions as the API (DI, config, lifecycle hooks). Graceful shutdown comes for free: workers close in `onModuleDestroy`, then Redis quits. |
| Validation | **class-validator + class-transformer**: global `ValidationPipe` in the API, `validatePlain()` for job payloads in the worker | Nest-native. DTO classes live in `@lomi/shared/dto`, which the web app never imports. |
| ORM | **Prisma 7** (pg driver adapter; interactive tx; `$queryRaw` only for `SELECT … FOR UPDATE`) | Lomi's stack. |
| Queue | BullMQ on Redis 7 | Required. Locks, stalled detection, backoff and jobId dedupe for free. |
| Storage | Local folder behind `StorageService` (API) / `TextWriter` (worker) | Simple. S3-ready interface. |
| Language / lint | TypeScript 6.0, ESM everywhere (`nodenext`); oxlint (type-aware) | Matches the Nest 12 starter. TS 7 is skipped because tooling peers stop below it. |
| PDF text | `unpdf` (pdf.js), in the worker | Pure JS. Verified on all 4 fixtures. |
| LLM | Anthropic SDK, `claude-opus-5-5` (env), structured output via `output_config.format` | Schema-valid JSON. ~$0.02 per extraction. |
| Web | Vite + React + TanStack Query | Simple, locally runnable. |
| Tests | Vitest 4 (unit) + Nest e2e (supertest) on real PG/Redis | Vite 8 handles decorator metadata, so no SWC plugin |

LLM notes:

- Current Claude models reject `temperature`, so we don't rely on determinism.
- Native citations can't be combined with structured output; our own validation is stricter anyway.
- `effort: "low"`, `max_tokens: 4000`, 45s timeout, refusal fallback enabled. `refusal`/`max_tokens` stop reasons are permanent failures.
- `LlmExtractor` port with `AnthropicExtractor` and `FakeExtractor` adapters (`LLM_PROVIDER=fake` for tests and keyless demos).
- Document text goes inside `<document>` tags and is treated as data.

---

## 3. Monorepo layout (3 apps + 1 package)

```
.
├── apps/
│   ├── api/                       NestJS — only process with DB access
│   │   ├── src/{config,redis,health}/  ConfigService env validation · RedisModule+Service · HealthModule
│   │   ├── prisma/                schema.prisma, migrations/, seed.ts
│   │   └── src/
│   │       ├── documents/         upload, list, detail, versions, progress, retry
│   │       ├── reviews/           POST /values/:id/review, history
│   │       ├── extraction/        controllers/ (internal callbacks), services/ (dispatcher, attempts, finalize, reconciler), constants/, types/
│   │       ├── domain/            PURE: evidence locator, grounding, carry-over
│   │       ├── storage/           StorageService (local fs)
│   │       └── common/            interceptors/response,
│   │                              filters/http-exception, guards/internal-token
│   ├── worker/                    NestJS app context (no HTTP); no DB
│   │   └── src/                   config/, redis/, parse/{module,processor}, llm/{module,processor},
│   │                              unpdf + atomic text write, prompt, llm adapters, api-client
│   └── web/                       Vite + React review UI
├── packages/
│   └── shared/                    `.`    → field registry, value/payload types, envelope (no deps)
│                                  `./dto` → class-validator DTOs (Nest apps only)
├── fixtures/                      from the brief
├── storage/                       (gitignored) local storage root
├── docker-compose.yml  Dockerfile  turbo.json  pnpm-workspace.yaml
└── tsconfig.base.json  .oxlintrc.json
```

Dependency graph: `web → shared`, `api → shared (+ prisma)`, `worker → shared`.

Boundaries are enforced in code:

- The worker's `package.json` has no `@prisma/client`.
- The worker's `TextWriter` can only write `parsed.txt` under `STORAGE_ROOT`, at the path given in the payload.
- An oxlint `no-restricted-imports` rule bans cross-app imports.

**turbo.json**

| Task | dependsOn | Cache |
|---|---|---|
| `db:generate` (api) | — | yes |
| `build` | `^build`, `db:generate` | `dist/**` |
| `typecheck` | `^build` | yes |
| `lint` | — | yes |
| `test` | `^build` | yes (unit) |
| `test:e2e` (api) | `^build` | no (needs PG + Redis) |
| `dev` | `^build` | no, persistent |

---

## 4. Data model

### 4.1 Storage folder

```
$STORAGE_ROOT/documents/<documentId>/v<versionNo>/
├── original.pdf     written by API at upload
└── parsed.txt       written by WORKER after parsing (once per version; frozen after)
```

| File | Writer | Rules |
|---|---|---|
| `original.pdf` | API | Streamed to `*.tmp` while computing sha256, fsynced, renamed, all **before** the DB transaction. An orphan file is harmless; a DB row pointing at a missing file can't happen. |
| `parsed.txt` | Worker | Written to the path given in the job payload: `*.tmp` → fsync → rename, so the file is either complete or absent. Its sha256 is recorded in the DB via callback. Once recorded, the **text is frozen** for that version. |

- Paths in the DB are relative to `STORAGE_ROOT`.
- The storage folder is backed up together with Postgres.
- Postgres remains the system of record for documents, values and reviews.

### 4.2 Relationships

```
documents 1───* document_versions 1───* extraction_attempts   (1 row per stage dispatch = 1 BullMQ job)
                       │ 1                       │ 1
                       └───* extracted_values *──┘
                                  │ 1     └ previous_value_id ──► extracted_values (prev version)
                                  └───* reviews
                                           └ review_source_id ──► reviews (carry_over only)
```

### 4.3 Tables

Common columns on **every** table: `created_at timestamptz DEFAULT now()`, `updated_at timestamptz` (Prisma `@updatedAt`), `deleted_at timestamptz NULL`.

```sql
-- enums
document_type      = invoice | lease | market_report
version_status     = queued | extracting | extracted | failed | superseded
attempt_stage      = parse | llm
attempt_status     = queued | running | succeeded | failed | abandoned | cancelled
review_status      = pending | approved | corrected | carried_over
review_action      = approve | correct
review_source_type = human | carry_over
change_kind        = initial | unchanged | changed | added
gap_reason         = not_found | evidence_not_verbatim | value_not_in_evidence
                   | invalid_format | model_omitted

documents
  id           text PK                -- seed uses manifest ids ("doc-invoice-001")
  type         document_type
  title        text
  + created_at, updated_at, deleted_at

document_versions
  id           uuid PK
  document_id  text FK
  version_no   int                    UNIQUE (document_id, version_no)  -- full, never reused
  status       version_status
  file_path    text                   -- documents/<id>/v<n>/original.pdf
  text_path    text NULL              -- set by the parse stage's /complete (frozen after)
  meta         jsonb                  -- { file: { original_name, mime_type, size, sha256 },
                                      --   text: { sha256, parser, pages, chars } }
  + created_at, updated_at, deleted_at
  INDEX (status) WHERE deleted_at IS NULL     -- reconciler scan; see M1 note on IN-list drift

extraction_attempts                   -- id IS the BullMQ jobId
  id           uuid PK
  document_id  text FK
  version_id   uuid FK
  stage        attempt_stage          -- which queue this attempt ran on
  status       attempt_status
  prompt       jsonb NULL             -- llm stage only; brief: keep the prompt
  response     jsonb NULL             -- llm stage only; brief: keep the raw LLM response
  error        jsonb NULL             -- { code, message, retryable }
  meta         jsonb                  -- llm: { model, prompt_version, usage{in,out}, tries } · parse: { parser, tries }
  started_at, finished_at
  + created_at, updated_at, deleted_at
  INDEX (version_id, created_at)

extracted_values
  id                uuid PK
  version_id        uuid FK
  attempt_id        uuid FK
  field_key         text
  field_type        text              -- see §4.4
  field_value       jsonb NULL        -- typed + normalized; NULL ⇔ gap
  evidence_text     text NULL         -- OUR slice of parsed.txt, not the LLM's string
  evidence_start    int NULL, evidence_end int NULL
  gap_reason        gap_reason NULL, gap_detail text NULL
  change_kind       change_kind
  previous_value_id uuid NULL FK
  review_status     review_status DEFAULT 'pending'
  current_review_id uuid NULL FK
  + created_at, updated_at, deleted_at
  CHECK ((field_value IS NULL) = (gap_reason IS NOT NULL))
  CHECK (field_value IS NULL OR jsonb_typeof(field_value) <> 'null')   -- no JSON-literal null
  UNIQUE (version_id, field_key) WHERE deleted_at IS NULL   -- partial (Prisma partialIndexes preview)
  INDEX (version_id, review_status)

reviews                               -- append-only
  id                 uuid PK
  value_id           uuid FK
  action             review_action
  corrected_value    jsonb NULL       -- required iff action = correct
  note               text NULL
  review_source_type review_source_type
  review_source_id   uuid NULL        -- human → NULL (no users table yet; becomes user id later)
                                      -- carry_over → ROOT human review id it was copied from
  + created_at, updated_at, deleted_at
  INDEX (value_id, created_at)
```

**`deleted_at` (convention, not yet a feature):**

- Every table has the column, but **no flow sets it**. The brief requires old versions and reviews to stay queryable, and there's no delete endpoint. A soft-delete layer was tried and removed, because filtering reads needed Prisma-extension hacks. If deletes arrive later, they'll be added deliberately, with explicit `deleted_at: null` filters where needed.
- `UNIQUE(document_id, version_no)` is a **full** unique, so version numbers are never reused. `UNIQUE(version_id, field_key)` is **partial** (`WHERE deleted_at IS NULL`), which is equivalent to a full unique while nothing is deleted. Both are declared in `schema.prisma` (the `partialIndexes` preview), so there's no drift.

**Derived, not stored:** current version = `MAX(version_no)`. Active version = `MAX(version_no) WHERE status='extracted'`. Version error = latest attempt's `error`. Baseline = the version of `previous_value_id`.

### 4.4 Column notes

**What is `field_type`?** It's the **data type of the field**: `string | date | money | number | percent`, from `expected-fields.json` (e.g. `total_amount → money`). It decides three things:

1. which validator (class-validator based, in the API) checks `field_value` and a reviewer's `corrected_value`;
2. which grounding rule checks the value against its quote (§6.2);
3. which input the UI renders for a correction (date picker vs amount + currency).

The registry in `shared` already knows it from `(documents.type, field_key)`, so the column is a **snapshot**. It keeps each row self-describing if a field definition changes later (e.g. `term_months` going from `number` to `string`), so history is never reinterpreted.
Verdict: **keep** (one short text column). It can be dropped in favour of a registry lookup if you prefer.

**Review source:**

| `review_source_type` | `review_source_id` | Meaning |
|---|---|---|
| `human` | `NULL` | A reviewer acted in the UI. It becomes the user id once a users table exists. |
| `carry_over` | root human review id | Copied from an earlier version because the evidence was unchanged. One hop back to the original decision. |

There's no FK on `review_source_id`, because it will point at users later. The finalize service enforces it.

**`field_value`/`corrected_value` shapes:**

| Type | Shape | Example |
|---|---|---|
| string | `"…"` | `"INV-2025-0847"` |
| date | `"YYYY-MM-DD"` | `"2025-10-14"` |
| money | `{ amount: "decimal string", currency: "ISO-4217" \| null }` | `{ "amount": "5230.29", "currency": "USD" }` |
| number | number | `24` |
| percent | `{ value: "decimal string" }` | `{ "value": "4.2" }` |

**Correction model (annotation):** `effective_value = current_review?.action === 'correct' ? current_review.corrected_value : field_value`. The model's output is never overwritten.

---

## 5. Extraction coordination (API ⇄ two BullMQ queues ⇄ worker)

### 5.1 The line, and the two queues

| Redis / BullMQ (disposable, rebuildable) | Postgres + storage (truth) |
|---|---|
| Job payloads (snapshots of context from the API) | Documents, versions, PDFs, parsed text |
| Job locks, stalled detection, retry counters, backoff | Attempt outcomes per stage, prompts, raw responses, errors |
| *nothing a user can see* | Values, gaps, reviews, visible statuses |

| Queue | Job does | Concurrency | BullMQ retries | Why separate |
|---|---|---|---|---|
| `parse` | `original.pdf` → `parsed.txt` | 4 | `attempts 2`, fixed 2s | Cheap, deterministic, CPU-bound |
| `llm` | `parsed.txt` → candidates | 2 + limiter (10 jobs / 10s) | `attempts 3`, exponential 5s | Slow, costly, rate-limited, flaky network |

- **An LLM retry never touches the PDF**, because it's a different job in a different queue. That's what makes parse-once structural rather than a flag.
- Each stage gets its own concurrency, rate limit and retry policy.
- One worker app runs both consumers. `WORKER_QUEUES=parse,llm` (the default) lets them run as separate containers later.
- **The API chains the stages.** A successful parse callback records the text checkpoint, creates the `llm` attempt and enqueues it. The worker never enqueues anything and never decides what runs next.
- **Rule:** a BullMQ job completes only **after** the API acknowledges `/complete` or a final `/fail`. So a missing job with an in-flight row can only mean Redis lost it.

### 5.2 Job payloads (API → worker)

`jobId = attempt_id` in both queues.

```jsonc
// queue "parse"
{ "attempt_id": "a1…", "document_id": "doc-invoice-001", "version_id": "v2…",
  "file":      { "path": "documents/doc-invoice-001/v2/original.pdf", "sha256": "…" },
  "text_path": "documents/doc-invoice-001/v2/parsed.txt" }          // where the worker writes

// queue "llm"
{ "attempt_id": "a2…", "document_id": "doc-invoice-001", "version_id": "v2…",
  "document_type": "invoice",
  "text":   { "path": "documents/doc-invoice-001/v2/parsed.txt", "sha256": "…" },
  "fields": [ { "key": "total_amount", "type": "money",
                "description": "Final amount due, including tax" }, … ],
  "prompt_version": "2026-11-27.1" }
```

Payloads are self-describing and frozen at dispatch, so the worker needs no config and no DB.

### 5.3 Internal callbacks (worker → API)

All callbacks share these properties:

- One set per attempt, any stage.
- `/internal` prefix, guarded by an `X-Internal-Token` header.
- Idempotent.
- Wrapped in the standard envelope.
- **Fenced:** only accepted while the attempt is `queued`/`running` and the version is `queued`/`extracting`. Otherwise `409` → the worker stops quietly.

| Endpoint | Body | API behaviour | `data` |
|---|---|---|---|
| `POST /internal/attempts/:id/start` | `{ try }` | attempt → `running`, version → `extracting` | `{ proceed: true }` |
| `POST /internal/attempts/:id/complete/parse` | `{ text: { sha256, parser, pages, chars } }` | TX: set `text_path` + `meta.text` (**first write wins; frozen after**); attempt → `succeeded`; insert `llm` attempt (`queued`). After commit: enqueue `llm`. | `{ next_attempt_id }` |
| `POST /internal/attempts/:id/complete/llm` | `{ prompt, response, meta, candidates[] }` | Read `parsed.txt`, verify sha → **finalize TX** (§5.6) | `{ version_status }` |
| `POST /internal/attempts/:id/fail` | `{ error, retryable, final, prompt?, response? }` | Store error/prompt/response; if `final`: attempt → `failed`, version → `failed` | `{}` |

- `candidates[]` is the LLM output after class-validator validation in the worker, one entry per field: `{ field, status: found|not_found, value, evidence, reason }`.
- **The worker never judges evidence. The API does**, next to the write.
- A replayed `/complete` on a `succeeded` attempt returns 200 with no side effects.

**Why REST callbacks rather than a results queue:**

- The worker gets a synchronous fence answer, so it stops before spending LLM money.
- A job completes only once its outcome is durable in Postgres.
- Results are never parked in Redis.

### 5.4 Worker processors

```
parse processor(job):
  POST /start                                   → 409? return (job completes, no work)
  pdf = read(file.path); sha256(pdf) == file.sha256 else permanent "file_corrupted"
  text = unpdf(pdf);  empty → permanent "no_text_layer"
  atomicWrite(text_path, text)                  (tmp → fsync → rename)
  POST /complete { text: { sha256, parser, pages, chars } }
  return

llm processor(job):
  POST /start                                   → 409? return
  text = read(text.path); sha256(text) == text.sha256 else permanent "text_corrupted"
  prompt = build(fields, text);  res = Anthropic(prompt)   (structured output)
  candidates = validatePlain(LlmOutputDto, res) invalid → permanent "llm_bad_output"
  POST /complete { prompt, response: res, meta, candidates }
  return
```

Error handling:

- **Transient** (LLM timeout/429/5xx, network): `/fail {final:false}` → rethrow → BullMQ retries **that stage only**.
- **Permanent**, or the last try: `/fail {final:true}` → `UnrecoverableError`.
- **Callback delivery:** retried with backoff for ~60s (the BullMQ lock auto-renews meanwhile). If the API is still unreachable, the worker throws, and BullMQ retry or the reconciler resolves it.

**When is a PDF parsed?**

| Situation | Parsed again? |
|---|---|
| LLM 429/timeout → BullMQ retry | **No.** Only the `llm` job retries. |
| Worker killed during the LLM stage → stalled `llm` job re-delivered | **No** |
| `FLUSHALL` during the LLM stage → reconciler re-dispatches the `llm` stage | **No.** The text checkpoint is in PG + storage. |
| Manual retry after `failed` | **No** if the text checkpoint exists. The API dispatches straight to `llm`. |
| Byte-identical re-upload | **No.** Deduped to the existing version; no job. |
| Worker killed *during* parse, before `/complete` | Yes, once: the parse never finished. The atomic write means no partial file is ever read. |

### 5.5 End-to-end flow

```
Web ── POST /documents ──► API: stream PDF → storage (tmp → rename)
                           API TX: lock doc · insert document, version(queued), attempt(parse, queued)
                                   · supersede in-flight versions (+ cancel their attempts)
                           API: enqueue parse(jobId = attempt_id)          ← best effort
    ◄── 202 { status, message, data } ──

parse queue ──► Worker ── /start ──► API (version → extracting)
                Worker: PDF → unpdf → parsed.txt ── /complete(parse) ──► API
                API TX: text checkpoint · attempt(parse) succeeded · insert attempt(llm, queued)
                API: enqueue llm(jobId = new attempt_id)

llm queue   ──► Worker ── /start ──► API
                Worker: parsed.txt → Claude → candidates ── /complete(llm) ──► API: finalize TX

Web polls GET /documents/:id → status extracting (stage parse → llm) → extracted
```

### 5.6 Finalize transaction (API, on `/complete` of the `llm` stage)

```
TX:
  SELECT … FROM documents WHERE id=$doc FOR UPDATE              -- per-document mutex
  FENCE    attempt ∈ (queued, running) AND version ∈ (queued, extracting)
           attempt = succeeded → 200 replay ; otherwise → 409
  TEXT     read parsed.txt (version.text_path); verify sha == meta.text.sha256
  VALIDATE candidates against text                            (§6, pure)
  BASELINE latest version with status='extracted' AND version_no < this
  DECIDE   carryOver(baseline values + current reviews, text, validated)   (§7, pure)
  INSERT   extracted_values  (partial UNIQUE(version_id, field_key) = last guard)
  INSERT   reviews(carry_over) for carried values; set projections
  UPDATE   version → extracted ; attempt → succeeded (+ prompt, response, meta, finished_at)
COMMIT
```

Reviews take the same document lock. A review on v1 either lands before v2's finalize (and is carried) or after it (`409`). A review is never lost.

### 5.7 Reconciler (API, `@Interval(15s)` + on boot)

```
for each version WHERE status IN ('queued','extracting') AND deleted_at IS NULL:
  attempt = latest attempt;  job = await queues[attempt.stage].getJob(attempt.id)
  job in {waiting, delayed, active, prioritized}  → healthy, skip
  job missing  & attempt queued    → re-add same jobId to the same queue
                                     (enqueue never happened, or was lost; this includes
                                      "API crashed between parse success and llm enqueue")
  job missing  & attempt running   → attempt → abandoned;
                                     attempts(version, stage) < 3 ? new attempt, same stage
                                                                 : version → failed
  job failed   (no final /fail arrived) → attempt → failed(job.failedReason); version → failed
  job completed but PG not final   → impossible by §5.1; treat as missing
```

- All transitions are conditional updates under the document lock, so losing a race is a no-op.
- `jobId = attempt_id`, so a double enqueue is a no-op.
- Worker crashes are handled by BullMQ's stalled detection.
- The reconciler covers lost or failed jobs.
- **Retry** (`POST /documents/:id/retry`) and reconciler re-dispatch use the same rule: if `text_path` is set → `llm` stage, else → `parse` stage.

### 5.8 Failure matrix

| Scenario | What happens | Re-parse? |
|---|---|---|
| API crashes after the upload COMMIT, before enqueue | Reconciler re-adds the parse job | n/a |
| API crashes after parse success, before the llm enqueue | `llm` attempt `queued` with no job → reconciler adds it | **no** |
| Redis down at upload | 202 anyway; reconciler enqueues later | n/a |
| Worker killed mid-LLM | BullMQ re-delivers the `llm` job → `/start` → completes | **no** |
| Worker dies twice on one job | BullMQ `failed` → reconciler → `failed`, retryable | — |
| `docker compose restart` | Redis AOF keeps jobs; stalled ones re-delivered; boot reconcile | **no** |
| **`FLUSHALL` + restart** | Reconciler re-dispatches each in-flight version at its current stage; files + PG untouched; nothing lost | **no** (if parse had finished) |
| API down at `/complete` | Worker retries ~60s → BullMQ retry of that stage, or reconciler | **no** |
| Callback response lost | Retry → idempotent replay | — |
| Duplicate delivery | First `/complete` wins; second is a replay; partial UNIQUE backstop | — |
| LLM 429/5xx/timeout | `llm` backoff ×3 → `failed`, retryable (retry goes straight to `llm`) | **no** |
| Refusal / bad PDF / no text | Permanent → `failed` with a reason | — |
| New version mid-extraction | Old one `superseded`, attempt `cancelled`; late callbacks → 409 → worker stops | — |
| Retry clicked twice | Conditional `WHERE status='failed'` → second click 409 | — |

---

## 6. Evidence validation (API, pure `domain/`)

### 6.1 Prompt contract (worker)

Per field: `{ field, status, value, evidence, reason }` via structured output.

- The evidence is copied character-for-character, as one contiguous span.
- Quote the **shortest complete line or clause containing the label and the value**.
- When several candidates exist, pick the one matching the description.
- If the field isn't stated, return `not_found` with a reason. Never infer.

### 6.2 Validation pipeline (at finalize)

```
missing in candidates            → gap(model_omitted)
status = not_found               → gap(not_found, reason)
value fails field-type validator → gap(invalid_format)
locate(evidence, text) = ∅       → gap(evidence_not_verbatim)       ← brief's hallucination test
!grounded(value, evidence, type) → gap(value_not_in_evidence)
else accept: evidence_text = text.slice(start, end)
```

**Verbatim:**

- Every whitespace run (including `\n` and NBSP) becomes one space, trimmed; NFKC per code point; typographic quotes and dashes folded to ASCII (’ → ', “ → ", – — → -). Case, digits and wording are preserved. A quote must be at least 3 normalized characters.
- A normalized-index → raw-offset map gives exact highlight offsets in `parsed.txt`.
- Line-break hyphenation is not handled (known limitation).

**Grounding by `field_type`:**

| Type | Rule |
|---|---|
| money / number | Equals a number parsed from the quote (`$` and `,` stripped). Spelled numbers via a small map. |
| percent | The quote contains `<value>%`. |
| date | A date token in the quote (ISO, `March 1, 2025`, `03/01/2025`) parses to the value. |
| string | Case-insensitive, whitespace-normalized substring. |

Rejected candidates are kept only in `extraction_attempts.response`. `gap_detail` explains the rejection to the reviewer.

---

## 7. Re-extraction & carry-over (API, pure `domain/`)

### 7.1 Rule per field (P = baseline, N = new)

```
no baseline / field not in baseline           → pending, change=initial|added
P gap or N gap                                → pending (conservative)
prevFound = locate(P.evidence_text, newText)  (all occurrences)
!prevFound                                    → pending, change=changed
occurrence overlaps N's evidence span         → unchanged
else normalized(N.value) == normalized(P.value) → unchanged
else                                          → pending, change=changed

unchanged + P reviewed → review(carry_over, same action/corrected_value/note,
                                review_source_id = root human review) → carried_over
unchanged + P pending  → pending, change=unchanged
changed                → previous_value_id = P.id (UI shows previous value + review)
```

Why it holds:

- It searches for the old passage, so text shifts and changes to neighbouring lines don't affect other fields.
- LLM variance is tolerated through span overlap or an equal value.
- The repeated-date trap ends up as "changed".
- Every uncertain branch goes back to pending.

### 7.2 Invoice v1 → v2 (automated test)

| Field | v1 evidence | In v2? | Result |
|---|---|---|---|
| invoice_number | `Invoice Number: INV-2025-0847` | yes | **carried over** |
| issue_date | `Issue Date: 2025-09-14` | yes | **carried over** |
| due_date | `Due Date: 2025-10-14` | no | **pending** + previous |
| vendor_name | `MERIDIAN OFFICE SUPPLIES LLC` | yes | **carried over** |
| total_amount | `Total Due: $5,230.29` | no | **pending** + previous |

### 7.3 New version while the previous one is extracting: **supersede**

- The in-flight version becomes `superseded` and its attempt `cancelled`. The worker stops on its next callback (409).
- The baseline is chosen at finalize, so reviews made meanwhile still carry over.
- A byte-identical re-upload returns the existing version.

---

## 8. Public API

### 8.1 Response envelope (team convention)

Controllers return `{ message, data }`. A global **`ResponseInterceptor`** wraps it, and a global **`HttpExceptionFilter`** formats errors. Keys are **snake_case**.

```jsonc
// success — status read from the response AFTER the handler (so @HttpCode(202) shows as 202)
{ "status": 202, "message": "Document uploaded", "data": { … } }

// error
{ "status": 409, "message": "error",
  "errors": ["Value was already reviewed by someone else; refresh and try again"],
  "data": null }
```

Implementation notes:

- **Interceptor:** a handler that returns `null` passes through. A `StreamableFile` (PDF download) is passed through **unwrapped**.
- **Filter:**
  - `HttpException` → its status and message(s).
  - `ValidationPipe` (class-validator) → `400`, one entry in `errors` per failed constraint.
  - **No Prisma mapping in the filter.** Services translate *expected* outcomes into `HttpException`s with domain messages: `findUnique() === null` becomes `NotFoundException('Document not found')`, and a unique violation that is a legitimate outcome is caught locally and becomes a `ConflictException` with a specific message. Any Prisma error that reaches the filter is unexpected (e.g. the duplicate-value guard firing means a fence bug), so it becomes a logged `500`.
  - Anything else → `500` with a generic message, logged with a stack trace. The key is always `errors`.
- **The UI branches on `status` only:** `409` → refetch and toast `errors[0]`, `422`/`400` → inline form errors. No machine codes are needed in the body. Typed exceptions (`ReviewConflictException`, `VersionNotActiveException`, …) exist only server-side.
- **Internal callbacks use the same envelope.** The worker reads `data.proceed` and treats `409` as "stop".

### 8.2 Endpoints

Current version = latest uploaded. Active version = latest extracted (shown and reviewable).

| Method & path | Purpose | Status | Errors |
|---|---|---|---|
| `POST /documents` | multipart `type`, `title?`, `file` | 202 | 400 invalid PDF / unknown type, 413 (10 MB) |
| `POST /documents/:id/versions` | multipart `file`; supersedes in-flight | 202 new / 200 identical | 404, 400, 413 |
| `GET /documents` | list: title, type, current version + status, active progress | 200 | |
| `GET /documents/:id` | current version + status/error, active version, values, versions | 200 | 404 |
| `GET /documents/:id/progress` | counts for the active version | 200 | 404 |
| `POST /documents/:id/retry` | new attempt for the current version if `failed` | 202 | 409 |
| `GET /documents/:id/versions/:n` | any version: status, parsed text, values + reviews | 200 | 404 |
| `GET /documents/:id/versions/:n/file` | original PDF (`StreamableFile`, unwrapped) | 200 | 404 |
| `GET /documents/:id/attempts` | prompts, raw responses, errors (debug) | 200 | |
| `POST /values/:id/review` | approve / correct | 201 | 404, 409 stale review / not active, 400, 422 invalid correction |
| `GET /values/:id/reviews` | review history | 200 | |
| `GET /document-types` | field definitions | 200 | |
| `GET /health` | PG + Redis + storage | 200 / 503 | |

### 8.3 Shapes

`GET /documents/:id` → `data`:

```jsonc
{
  "id": "doc-invoice-001", "type": "invoice", "title": "Invoice — Meridian Office Supplies",
  "current_version": { "version_no": 2, "status": "extracted", "stage": "llm", "attempts": 2, "error": null },
  "active_version_no": 2,
  "versions": [ { "version_no": 1, "status": "extracted" }, { "version_no": 2, "status": "extracted" } ],
  "values": [ /* Value[] of the active version */ ]
}
```

`Value`:

```jsonc
{
  "id": "…", "field_key": "total_amount", "field_type": "money", "label": "Total amount",
  "review_status": "pending",                   // pending | approved | corrected | carried_over
  "field_value": { "amount": "6126.45", "currency": "USD" },     // null for gaps
  "gap": null,                                  // { "reason", "detail" }
  "evidence": { "text": "Total Due: $6,126.45", "start": 912, "end": 932 },
  "review": null,                               // { id, action, corrected_value, note,
                                                //   source_type, source_id, created_at }
  "effective_value": { "amount": "6126.45", "currency": "USD" },
  "change": { "kind": "changed",
              "previous": { "version_no": 1,
                            "effective_value": { "amount": "5230.29", "currency": "USD" },
                            "evidence": "Total Due: $5,230.29",
                            "review": { "action": "approve", "created_at": "…" } } }
}
```

`POST /values/:id/review` body:

```jsonc
{ "action": "approve", "expected_review_id": null, "note": "optional" }      // also confirms a gap
{ "action": "correct", "value": { "amount": "6126.45", "currency": "USD" },
  "note": "optional", "expected_review_id": "rev_123" }                       // also fills a gap
```

- `expected_review_id` must equal the value's `current_review_id`, otherwise `409`.
- Only active-version values are reviewable.

`GET /documents/:id/progress` → `data`:

```json
{ "document_id": "doc-invoice-001", "version_no": 2, "version_status": "extracted",
  "total": 5, "pending": 2, "approved": 0, "corrected": 0, "carried_over": 3, "gaps": 0 }
```

---

## 9. Review UI

**Conditional polling.** TanStack Query uses `refetchInterval: 1500ms` only while a visible document is `queued`/`extracting`, plus refetch on focus and after mutations. Polling Postgres survives every restart and flush scenario with zero reconnect logic; SSE adds nothing at this scale.

**List page:** title · type · `v2` · status badge (retry when failed) · progress bar · **"2 need review"** column, sorted by needs-attention. Includes an upload dialog.

**Detail page:**

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Invoice — Meridian Office Supplies      v2 ▾   ● extracted   [Upload v3] │
│ 2 need review · 3 carried over · 0 gaps                                  │
│ (banner when a newer version is extracting/failed: "Showing v2 · v3 …")  │
├───────────────────────────────────────┬──────────────────────────────────┤
│ NEEDS REVIEW                          │  Document text (v2)              │
│ ┌ Total amount        CHANGED ──────┐ │  Subtotal: $5,640.00             │
│ │ $6,126.45                         │ │  Sales Tax (8.625%): $486.45     │
│ │ “Total Due: $6,126.45”            │ │  ██Total Due: $6,126.45██        │
│ │ was v1: $5,230.29 · approved      │ │                                  │
│ │ [Approve]  [Correct…]             │ │                                  │
│ └───────────────────────────────────┘ │                                  │
│ GAPS (always visible, with reason)    │                                  │
│ DONE ▸ 3 carried over (from v1)       │  click a card → scroll+highlight │
└───────────────────────────────────────┴──────────────────────────────────┘
```

- Pending items come first: changed, then gaps, then other pending. Done items are collapsed, with carried-over visually distinct.
- Corrections use an input chosen by `field_type`, plus an optional note.
- A version selector gives read-only history.

---

## 10. Running locally

**`docker compose up`**

| Service | Runs | Notes |
|---|---|---|
| `postgres` | postgres:16 | volume, healthcheck, host port **5442** (`POSTGRES_HOST_PORT`) |
| `redis` | redis:7 `--appendonly yes` | healthcheck, host port **6389** (`REDIS_HOST_PORT`) |
| `migrate` | `prisma migrate deploy`, then exits | One-off, runs on every `up`. The api waits for it (`service_completed_successfully`). Same image as api |
| `api` | `node dist/main.js` | :3001. `./storage` bind mount. Boot reconciler + every 15 s |
| `seed` | `node dist/seed/main.js`, then exits | **Opt-in** (`profiles: [seed]`): `docker compose run --rm seed`. Copies fixture v1 PDFs and inserts version + attempt as `queued` **without enqueueing**; the reconciler dispatches them. Idempotent |
| `worker` | `node dist/main.js` | Same `./storage` bind mount (writes only `parsed.txt`). Env: `API_INTERNAL_URL`, `INTERNAL_TOKEN`, `ANTHROPIC_API_KEY` |
| `web` | `vite preview` of the built app | Host port `WEB_HOST_PORT` (default 5173; `80` on a server) → 5173, proxies `/api` → api |

Containers run their process directly with `init: true`. `pnpm start` would swallow SIGTERM and skip the graceful shutdown (verified).

**Images:** multi-stage Dockerfile (`turbo prune` → build → `pnpm deploy --prod`), so a runtime image holds only `dist/` + production deps. That's why `prisma`/`dotenv` (api, for `migrate`) and `vite`/`@vitejs/plugin-react` (web, for `vite preview`) are `dependencies`. Prebuilt linux/amd64 images: `mirarifhasan/lomi-demo:{api,worker,web}`. `migrate`/`seed` use `pull_policy: never`, so they reuse the api image instead of pulling it themselves.

**Without Docker:** `docker compose up -d postgres redis && pnpm i && pnpm db:migrate && pnpm dev`, then `pnpm db:seed` (`STORAGE_ROOT=./storage`).

`.env.example`: `ANTHROPIC_API_KEY=`, `LLM_MODEL=claude-opus-5-5`, `LLM_PROVIDER=anthropic|fake`, `INTERNAL_TOKEN=dev-secret`. Without a key, seeds become `failed: llm_not_configured`, which is visible and retryable.

---

## 11. Tests (lean: only what guards the brief's hard requirements)

Kept now:

- `shared`: the field registry matches `fixtures/expected-fields.json`.
- `api` e2e: `/health` returns the envelope, and unknown routes return the error envelope.

Added with the features they protect (still small):

- **M2 ✅, `domain/` unit (5 tests, each checked by deliberately breaking the logic and confirming the test fails):**
  - invoice v1 → v2 gives **exactly {due_date, total_amount} pending**; a correction carries over with its root review;
  - a relabelled line with the same value → pending (evidence changed);
  - the repeated-date trap → pending;
  - a hallucinated quote, an unsupported value, an omitted field and a not-found field each become a gap;
  - a quote spanning a newline is accepted, with exact raw offsets.
- **M3 ✅, API e2e (3 tests, each checked by deliberately breaking the code and confirming a test fails):**
  - parse → llm chaining through both queues, plus a replayed llm completion → still exactly 5 values;
  - obliterating both queues (≈ FLUSHALL) → the reconciler re-adds the queued attempt (same jobId) and abandons + re-dispatches the running one;
  - a late callback for a superseded version → 409 and no state change.
  With the finalize fence removed, Postgres's unique index still refused the duplicate values.

Deferred (listed in the README as next steps): the full grounding matrix per type, worker unit tests, a real-LLM eval script.

---

## 12. Build order (time-boxed)

| # | Milestone | Est. |
|---|---|---|
| M0 ✅ | Monorepo, turbo, compose, Nest (interceptor + filter + health) / worker (2 queue consumers) / Vite skeletons | 2h |
| M1 ✅ | Prisma schema (partial indexes, CHECKs), PrismaService, storage, seed | 2h |
| M2 ✅ | `domain/`: locator, grounding, carry-over + unit tests | 4h |
| M3 ✅ | Dispatcher (2 queues), stage chaining, internal callbacks, finalize, reconciler + e2e | 4h |
| M4 ✅ | Worker: parse + llm processors, prompt, Anthropic + Fake, callback client | 3h |
| M5 ✅ | Public endpoints + review flow | 2h |
| M6 ✅ | UI: list, detail, review, upload, polling, highlight | 5h |
| M7 ✅ | README, kill/FLUSHALL demo (run live; results in README §5), video (author) | 2h |

**Cuts, in order:** deploy → attempts debug endpoint → text highlighting → worker unit tests (keep API e2e). §5–§7 guarantees are never cut.

---

## 13. At 10,000 documents

- **Storage → S3/GCS.** The API issues pre-signed GET (PDF) and PUT (`parsed.txt`) URLs in the payload, so the worker needs no bucket credentials.
- **Checkpoint the LLM response too** (`llm/<attempt_id>.json`), so an API outage after a successful LLM call never pays for the call twice.
- **Reconciler:** batch `getJob` via a Redis pipeline, only scan attempts older than N seconds, and move to an outbox / `LISTEN/NOTIFY` at volume.
- **Callbacks:** a durable results stream (Redis Streams consumer group, SQS, Pub/Sub) with the same idempotent finalize.
- **Progress counters** maintained in transactions; cursor pagination.
- **LLM:** BullMQ rate limiter, prompt caching, the Batches API for backfills, per-type model choice via the eval.
- **Long or scanned PDFs:** page-aware chunking, page numbers in evidence, OCR.
- **Users + tenants:** a users table (fills `review_source_id`), `tenant_id` + RLS, review assignment.
- **Observability:** OTel traces across API → queue → worker → callback, cost per extraction, gap rate per field as a drift canary.

---

## 14. Open decisions — summary for README

| Decision | Choice | Reason |
|---|---|---|
| File storage | Folder + paths in DB; API writes PDFs, worker writes `parsed.txt` | Blobs out of PG; no text over REST |
| Parsing | Separate `parse` queue; once per version; text frozen after first record | LLM retries can't re-parse; offsets stay valid |
| Worker ⇄ state | No DB; payload in, REST callbacks out | One owner of state |
| Callback transport | Internal REST | Synchronous fence; results never parked in Redis |
| Liveness / retries | BullMQ | No hand-rolled leases |
| Redis loss | Reconciler re-dispatches from PG via `getJob` | PG + files are truth |
| Correction model | Annotation | Provenance |
| Concurrent new version | Supersede | Latest file is the truth |
| "Unchanged" | Previous passage present + same span or same value | Position-independent, conservative |
| Gaps across versions | Always re-pending | Nothing to compare |
| Deletes | None. `deleted_at` columns exist by convention; no soft-delete layer yet | History must remain; no delete flow in scope |
| Response format | `{ status, message, data }` / `{ status, message: "error", errors, data: null }` | Team convention |
| UI updates | Conditional polling | Survives restarts; no extra infra |

---

## 15. Open questions

1. **Gaps carry-over:** stay conservative (always re-pending), or carry over a confirmed-absent gap when the new run also finds nothing?
2. **Anthropic API key: resolved, real runs verified (2026-11-28).** `claude-opus-5-5`, effort `low`:
   - All 16 fixture fields are correct, each with a verbatim quote.
   - `median_household_income` is a `not_found` gap.
   - Invoice v2 leaves exactly `due_date` + `total_amount` pending, and the other 3 approvals carry over.
   - About 1.5k input / 300 output tokens and about 4 s per document.
   - Before credits were added, the account's 400 ("credit balance too low") surfaced as a visible, non-retryable `llm_request_rejected`, and the later retry went straight to the llm stage.

Locked: snake_case responses · `claude-opus-5-5` · no deploy.

> Submission reminder: coding-agent session logs go to a **public** gist (one file per session). Check every link in incognito.
