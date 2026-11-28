# Lomi — PDF extraction with human review

PDFs go in, Claude extracts each field **with a verbatim quote**, a reviewer approves or corrects every value beside its quote, and when a revised PDF arrives, reviews whose evidence didn't change are carried over, so only what changed needs a second look.

> **Further reading:** [PLAN.md](PLAN.md) is the full design doc (data model, coordination, failure matrix), with what each milestone changed.

---

## 1. Run it

```sh
cp .env.example .env          # set ANTHROPIC_API_KEY  (or LLM_PROVIDER=fake to run offline)
docker compose up --build
```

`docker compose up` starts Postgres, Redis, the API, the worker and the UI. It runs the migrations and seeds **v1** of the three fixture documents; extraction starts on its own.

| What | Where |
|---|---|
| Review UI | http://localhost:5173 |
| API | http://localhost:3001/v1 (versioned; `GET /health` also works unversioned) |
| Postgres / Redis (host) | `localhost:5442` (`lomi`/`lomi`) / `localhost:6389`. Non-default ports, overridable with `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT` |

### What to click first

1. **Open the list.** The three seeded documents go `queued → extracting → extracted` in a few seconds. The list sorts by what needs attention.
2. **Open the market report.** The gap is shown with its reason: `median_household_income` isn't in the document, so it's a gap and not a guess. Highlighted quotes sit in the document text on the right.
3. **Open the invoice and approve all five values.** Correct one if you like: corrections take a value and an optional note.
4. **Click "Upload v2"** and pick `fixtures/documents/invoice-001.v2.pdf`. A few seconds later, **exactly two fields need review**: *Due date* and *Total amount*, each showing its v1 value and review. The other three are **↺ carried over**.
5. Optional, the failure drills from the brief: `docker compose exec redis redis-cli FLUSHALL && docker compose restart`, or `docker compose kill worker` mid-extraction. See §5 for what happens.

**Without an API key:**
- With the default `LLM_PROVIDER=anthropic`, the parse stage succeeds and the LLM stage **fails visibly** as `llm_not_configured`. Add the key, run `docker compose up -d worker`, then click **Retry**. The retry resumes at the LLM stage; the PDF is not parsed again.
- `LLM_PROVIDER=fake` is a deterministic offline stand-in. It reads only `Label: value` lines, so most fields become gaps.

### Developing without Docker

```sh
docker compose up -d postgres redis
pnpm install && pnpm dev          # api :3001, worker, web :5173 (hot reload)
pnpm check                        # turbo: lint → typecheck → test → build, all packages
pnpm test:e2e                     # API e2e against an isolated DB (lomi_test) + Redis DB 1
```

---

## 2. Monorepo layout

```
apps/api         NestJS · the ONLY process with database access · owns all state transitions
apps/worker      NestJS application context (no HTTP) · BullMQ consumers for `parse` and `llm` · no DB
apps/web         Vite + React + TanStack Query · review UI
packages/shared  the contract between processes: field registry, value shapes, job payloads,
                 callback DTOs (class-validator), API response types
fixtures/        the brief's PDFs + manifest (seeded by the API)
```

**Why these boundaries:**
- **One owner of state.** Only the API talks to Postgres. The worker gets everything it needs in the job payload and reports back over internal HTTP callbacks. It has no Prisma dependency at all, so this is enforced by `package.json`, not by convention.
- **`shared` is the contract and nothing else.** The worker validates incoming jobs with the same DTOs the API used to build them, and the UI uses the same response types the API returns.
- **Apps never import each other** (an `oxlint` `no-restricted-imports` rule).

**Turborepo** wires `build`, `typecheck`, `lint`, `test`, `test:e2e`, `db:generate` and `dev`. Prisma client generation is a cached task that `build`, `typecheck` and `test` depend on. `turbo prune` produces each app's Docker build context.

---

## 3. Schema

```
documents 1──* document_versions 1──* extraction_attempts      (one row per stage run = one BullMQ job)
                      │ 1                      │ 1
                      └──* extracted_values *──┘
                               │ 1     └─ previous_value_id ──► same field in the previous version
                               └──* reviews (append-only)
                                        └─ review_source_id ──► root human review (for carried-over copies)
```

| Table | Role | Key rules |
|---|---|---|
| `documents` | Identity + type | |
| `document_versions` | One per uploaded PDF. **Immutable file**, status `queued / extracting / extracted / failed / superseded` | `UNIQUE(document_id, version_no)`; `meta` holds file and parsed-text sha256s |
| `extraction_attempts` | Each run of a stage. **Its id is the BullMQ job id.** Keeps the **prompt, raw LLM response and error** (`GET /documents/:id/attempts`) | |
| `extracted_values` | One per (version, field): the value, or a gap with a reason. Evidence is stored as **text + offsets into that version's parsed text** | `UNIQUE(version_id, field_key)` is the last-line duplicate guard; `CHECK`: value XOR gap |
| `reviews` | Append-only approve/correct history; `extracted_values.current_review_id` points at the latest | `CHECK`: `corrected_value` iff action = correct |

**Decisions inside the schema:**
- **Corrections are annotations.** The model's `field_value` is never overwritten. The effective value is the current review's `corrected_value`, so the UI can always show "model said X, reviewer corrected to Y".
- **Each version's text is frozen and kept.** Files live on disk (`storage/documents/<id>/v<n>/original.pdf`, `parsed.txt`), with paths and sha256 in Postgres. The PDF is parsed once per version, and the text is recorded and never changes. Evidence validation, highlighting and review of version N always use **version N's own text**, even after N+1 exists.
- **Nothing is deleted.** Old versions, their values and reviews stay queryable (`GET /documents/:id/versions/:n`).
- **Derived, not stored:** "current version" is the highest `version_no`, "active version" is the highest extracted one, and progress counts come from `GROUP BY`.

---

## 4. How extraction is coordinated

**The line between Redis and Postgres:** Redis only *delivers* work. Postgres (plus the files) is the *truth*.

| Redis / BullMQ (disposable, rebuildable) | Postgres + storage (system of record) |
|---|---|
| Job payloads, locks, stalled detection, retry and backoff counters | Documents, versions, files, parsed text |
| Nothing a user can see | Attempt outcomes, prompts, raw responses, errors, values, gaps, reviews, every status shown in the UI |

```
POST /documents ─► API: write PDF → TX(document, version, parse attempt) → enqueue parse  → 202 (no LLM wait)
parse queue  ─► worker: PDF → unpdf → parsed.txt (atomic write) → POST /v1/internal/attempts/:id/complete/parse
                API: TX(record text checkpoint, create llm attempt) → enqueue llm
llm queue    ─► worker: parsed.txt → Claude (structured output) → POST …/complete/llm
                API: ONE finalize TX: fence → validate evidence → carry-over → write values → version extracted
```

**How the two stay consistent:**
- **Two queues, chained by the API.** An LLM retry is a different job from parsing, so it can never re-parse the PDF.
- **`jobId = attempt id`.** Enqueueing the same attempt twice is a no-op, and enqueueing always happens **after** the commit.
- **The fence.** Every callback re-checks, under a per-document row lock, that its attempt is still current. If not, the API answers 409 and the worker stops without writing anything. The same lock serializes uploads, reviews and finalize, so a review is never lost to a concurrent re-extraction.
- **Idempotent finalize.** A replayed completion returns the stored result. The unique index catches anything that gets past the fence.
- **The reconciler** (API, at boot and every 15 s) compares Postgres with BullMQ for every in-flight version:

  | What it finds | What it does |
  |---|---|
  | Job missing, attempt queued | Re-adds it under the same job id |
  | Job missing, attempt running | Marks the attempt `abandoned` and runs a fresh one at the same stage. After 3 attempts at that stage, the version becomes `failed` |
  | Job failed with no final callback | Marks the version `failed`, retryable |

  Worker crashes are BullMQ's job: the lock expires, the job is marked stalled and gets redelivered.
- **Failures are a state.**
  - LLM 429, 5xx and timeouts are retried with backoff, and only the LLM stage is retried.
  - Refusals, bad output, a corrupt PDF or a PDF with no text layer are **permanent**: the version becomes `failed`, with its error shown in the UI and a **Retry** button.
  - A retry resumes at the LLM stage when the text already exists.

---

## 5. Verified against the brief's failure scenarios

Each was run live, mid-LLM-call, against Claude (and is also covered by automated tests where it can be):

| Scenario | Outcome |
|---|---|
| `FLUSHALL` + `docker compose restart` | The reconciler saw the lost job, abandoned the attempt and re-ran **only the LLM stage**. `extracted` about 5 s after boot, 5 values, no duplicates |
| `docker compose restart` | Graceful shutdown let the in-flight job finish its callback. `extracted`, one attempt |
| `docker compose kill worker` (SIGKILL) | BullMQ stalled detection redelivered the same attempt. `extracted` after about 60 s (30 s lock + stalled check), 5 values |
| New version uploaded while v1 is extracting | v1 becomes `superseded`, its attempt `cancelled`, and the worker's late callback gets 409. v2 extracts normally |
| Same completion delivered twice | Replay returns the same result; still exactly 5 values (e2e) |
| Credit balance empty (a real 400) | `failed` with Anthropic's message, not retried; **Retry** later resumed at the LLM stage |
| Fresh `git clone` + `docker compose up` | Migrations, seed, all 3 documents `extracted` about 6 s after boot |

---

## 6. Evidence validation (the hallucination defense)

The model must return, per field, a value **and the exact passage it came from**. The API, never the worker, then checks each candidate against **this version's parsed text**:

```
missing from the output          → gap  model_omitted
status not_found                 → gap  not_found (with the model's reason)
value doesn't fit the field type → gap  invalid_format
quote not found in the text      → gap  evidence_not_verbatim      ← hallucination defense
quote doesn't contain the value  → gap  value_not_in_evidence      (e.g. a subtotal line quoted for the total)
otherwise                        → value; evidence stored as OUR slice of the text + offsets
```

**What "verbatim" means here:**
- Whitespace runs are collapsed (PDF line breaks) and typographic quotes and dashes are folded.
- Case, digits and wording must match, and a quote must be at least 3 characters.
- Offsets map back to the raw text, which is how the UI highlights the exact passage.

**Grounding by type:** money must equal a number in the quote, and a number may also be spelled out ("twenty-four"); dates must parse from the quote (ISO, `March 1, 2025`, `03/01/2025`); a percent must appear as `N%`; a string must appear in the quote, ignoring case.

---

## 7. Re-extraction: what "unchanged" means

For each field, compare the new value N with the same field in the latest extracted version P:

```
no P, or either side is a gap            → pending (conservative)
P's quote no longer appears in the new text → pending, "changed", P's value + review shown beside it
P's quote appears where N's quote is (overlap), or N's value equals P's → unchanged
    P was reviewed → copy the review (marked carry_over, pointing at the original human review) → "carried over"
    P was pending  → stays pending
otherwise                                 → pending, "changed"
```

- **Why it holds when the text shifts:** it searches for the *old passage* anywhere in the new text, so positions don't matter. Lines added elsewhere (the revised invoice adds items and changes terms) don't touch the other fields.
- **Why it's conservative:** every uncertain branch goes back to pending. A wrong "carried over" is worse than one extra click.
- **The fixture result:** invoice v1 → v2 leaves exactly `due_date` and `total_amount` pending, with the other three carried over. This is asserted in a domain test and an e2e test, and confirmed live with Claude.
- **The baseline is chosen at finalize time, not at upload,** so a review made while v2 is still extracting is carried over too.

---

## 8. Open decisions: what I chose and why

| Decision the brief left open | Choice | Why |
|---|---|---|
| Correction model | **Annotation** beside the model's value | Provenance: you always see what the model said and what the human decided |
| New version while the previous one is extracting | **Supersede** | The latest file is the truth. Rejecting frustrates users, and queuing wastes an LLM call on a dead version |
| What "unchanged" means | Old passage still present + overlapping span or equal value (§7) | Position-independent, tolerant of LLM variance, conservative |
| Store parsed text or re-parse | **Store**, frozen per version | Offsets and evidence stay valid forever, and retries never re-parse |
| Polling, streaming or refresh | **Polling (1.5 s), only while something is in flight** | Postgres is the truth, so polling survives every restart and flush with no reconnect logic. SSE adds infrastructure and nothing at this scale |
| LLM + output format | `claude-opus-5-5`, structured output (JSON schema), effort `low` | 16/16 fixture fields correct with verbatim quotes, about 4 s and 1.8k tokens per document. The schema avoids unions to stay within the API's complexity limits |
| PDF parser | `unpdf` (PDF.js), **pinned exactly** | A test asserts its output byte-for-byte against the texts the domain tests use, so offsets can't drift silently |
| Worker ↔ state | No DB access; job payload in, REST callbacks out | One owner of state, and the callbacks give the worker a synchronous "stop" (409) before it spends money |
| Gaps across versions | Always back to pending | There's no evidence to compare. Carrying over a confirmed-absent gap is a possible refinement (§9) |
| Identical re-upload | Returns the existing version (200), creates nothing | Byte-identical (sha256) to the current version |

**API surface**, all under **`/v1`**. This is NestJS URI versioning **per endpoint**: each controller declares its version (`@Controller({ path, version: '1' })`), and a single route can move to v2 with `@Version('2')` while the rest stay on v1. Clients name the version in every call (`/v1/documents`). Only `/health` is also served unversioned, for container health checks:
- `POST /documents`, `POST /documents/:id/versions`, `POST /documents/:id/retry`
- `GET /documents`, `/documents/:id`, `/documents/:id/progress`, `/documents/:id/versions/:n` (with its text), `/documents/:id/versions/:n/file`, `/documents/:id/attempts`
- `POST /values/:id/review`, `GET /values/:id/reviews`, `GET /document-types`

Every response uses the envelope `{ status, message, data }`, and errors use `{ status, message: "error", errors, data: null }`. A review carries `expected_review_id`, so a stale review gets 409 instead of overwriting someone else's.

---

## 9. Tests

27 tests, kept lean on purpose: they guard what's most likely to break. Each core test was **mutation-checked**: I broke the rule it protects and confirmed it fails.

| Where | What it guards |
|---|---|
| `api` domain (5) | The invoice v1→v2 result (exactly 2 pending; a correction carries over); a relabelled line → pending; the repeated-date trap; a hallucinated quote, an unsupported value, an omitted field and a not-found field each become a gap; quotes spanning line breaks |
| `api` e2e (7, real Postgres + Redis) | parse → llm chaining and replay-safe finalize; **Redis flush → reconciler recovery**; a late callback after supersede → 409; the full upload → review → v2 → carry-over flow; identical re-upload; review conflicts (409) and invalid corrections (422); retry rules |
| `worker` (10) | Parser output equals the fixture texts byte for byte; the stage lifecycle (409 stops, retryable vs final); model output → typed candidates |
| `web` (4) | Highlight segmentation (exact offsets, no corrupted text), routes, formatting |
| `shared` (1) | The field registry matches `fixtures/expected-fields.json` |

---

## 10. What I cut, and what's next

**Cut for time (deliberately):**
- **Deploy:** runs locally only.
- **Auth and users:** `review_source_id` is null for human reviews until a users table exists.
- **Deletes:** every table has `deleted_at`, but nothing sets it.
- **List pagination.**
- **Scanned PDFs (OCR):** they fail visibly as `no_text_layer`.
- **De-hyphenation across line breaks** in verbatim matching.
- **UI e2e tests:** the UI was verified by driving a real browser against the live stack, but those runs aren't in the suite.
- **Checkpointing the LLM response:** if the API is down for more than about a minute *after* a successful model call, the call is paid for again.

**Next:**
- Carry over a *confirmed* gap when the new run also finds nothing.
- An eval script over the fixtures (accuracy, gap rate, cost per prompt version).
- Recover a SIGKILLed worker faster: tune the lock and stalled interval (about 60 s today).
- Keyboard-first review (`a` approve, `c` correct, `j/k` move).
- Page numbers in evidence.

---

## 11. At 10,000 documents

- **Storage:** move to S3/GCS. The API puts pre-signed URLs in job payloads, so the worker still needs no credentials.
- **Throughput:**
  - Scale `parse` and `llm` workers independently (`WORKER_QUEUES=parse` or `llm` per container); the LLM rate limiter is already per queue.
  - Use prompt caching, and the Batches API for backfills.
- **Reconciler:** use one pipelined `getJob` per batch, only look at attempts older than N seconds, and eventually move to an outbox or `LISTEN/NOTIFY` instead of scanning.
- **Callbacks:** move to a durable results stream (Redis Streams or SQS) with the same idempotent finalize.
- **Persist the raw LLM response first,** so an API outage never repeats a model call.
- **Reads:** keep progress counters in the finalize/review transactions instead of `GROUP BY`, and add cursor pagination plus a "needs review" index.
- **Product:** a users table, tenants with row-level security, and review assignment.
- **Long documents:** page-aware chunking.
- **Observability:** OpenTelemetry traces across API → queue → worker → callback. Track cost per extraction and **gap rate per field** as a drift alarm for prompt or model changes.
