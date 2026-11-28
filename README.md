# Lomi — PDF extraction with human review

**PDF in → Claude extracts each field with a verbatim quote → a human approves or corrects it → a revised PDF asks only about what changed.**

> Deeper design notes (failure matrix, per-milestone changes): [PLAN.md](PLAN.md)

---

## 1. Run it, and what to click first

```sh
cp .env.example .env              # set ANTHROPIC_API_KEY  (or LLM_PROVIDER=fake to run offline)
docker compose up -d --build      # migrate runs first, then api, worker, web
docker compose run --rm seed      # optional: v1 of the 3 fixture PDFs (re-running is a no-op)
```

| What | Where |
|---|---|
| Review UI | http://localhost:5173 |
| API | http://localhost:3001/v1 |
| Postgres / Redis | `localhost:5442` (`lomi`/`lomi`) / `localhost:6389` |

```mermaid
flowchart LR
    PG[("postgres")]
    M["migrate<br/>one-off, every up"]
    A["api"]
    W["worker"]
    UI["web"]
    S["seed<br/>opt-in, one-off"]
    PG --> M --> A
    A --> W
    A --> UI
    S -.->|"queued rows"| PG
    A -.->|"reconciler dispatches them within 15 s"| PG
```

- **`migrate`** applies pending migrations on every `up`, then exits; the API starts only after it succeeds.
- **`seed`** is opt-in. It writes the 3 documents as `queued`, and the API's reconciler dispatches them within 15 s, with no restart.
- To start over from an empty database: `docker compose down -v`.

**Click in this order (after `seed`):**

1. **Document list:** the 3 documents go `queued → extracting → extracted` in a few seconds.
2. **Market report:** `median_household_income` is a **gap with a reason**, not a guess. Click a value to highlight its quote in the text.
3. **Invoice:** approve all 5 values, or correct one (a value plus an optional note).
4. **Upload v2** with `fixtures/documents/invoice-001.v2.pdf`. **Exactly 2 fields need review** (due date, total), each shown with its v1 value. The other 3 are **↺ carried over**.
5. **Break it:** `docker compose exec redis redis-cli FLUSHALL && docker compose restart`. It recovers on its own (§4).

**No API key?** The LLM stage fails visibly as `llm_not_configured`. Add the key, run `docker compose up -d worker`, and click **Retry**. The retry resumes at the LLM stage without re-parsing.

**Dev loop (no app containers):**

```sh
docker compose up -d postgres redis
pnpm install && pnpm db:migrate
pnpm dev                          # UI on http://localhost:5173
pnpm db:seed                      # optional; runs the API's compiled seed, so start `pnpm dev` first
pnpm check                        # lint → typecheck → test → build;  pnpm test:e2e for API e2e
```

**Images and a server:** the Dockerfile is multi-stage, so each image holds only `dist/` and production dependencies. Prebuilt linux/amd64 images are on Docker Hub as `mirarifhasan/lomi-demo:{api,worker,web}`. On any x86 box with Docker (e.g. a 1 GB AWS Lightsail instance), copy `docker-compose.yml` and a `.env` with `ANTHROPIC_API_KEY` and `WEB_HOST_PORT=80` (serves the UI at `http://<server-ip>`), then:

```sh
docker compose pull && docker compose up -d --no-build && docker compose run --rm seed
```

The UI has no login, so give that box its own API key with a spend limit. On an ARM Mac, keep using `up --build`, which builds native images under the same names. Don't `docker compose push` from it: that would replace the amd64 images.

---

## 2. Monorepo layout, and why

```mermaid
flowchart LR
    UI["web<br/>React + TanStack Query"]
    API["api (NestJS)<br/>only owner of state"]
    W["worker (NestJS)<br/>no DB access"]
    PG[("Postgres")]
    FS[("storage/<br/>PDF + parsed.txt")]
    R[("Redis / BullMQ")]
    C["Claude"]

    UI -- "REST /v1" --> API
    API --> PG
    API -- "write PDF" --> FS
    API -- "enqueue" --> R
    R -- "parse / llm jobs" --> W
    W -- "write parsed.txt" --> FS
    W --> C
    W -- "callbacks" --> API
```

```
apps/
├── api/                 NestJS: REST + every state transition
│   ├── prisma/          schema + migrations
│   └── src/
│       ├── documents/   upload, versions, retry, reads
│       ├── values/      review (approve / correct), history
│       ├── extraction/  dispatcher · callbacks · finalize · reconciler
│       ├── domain/      pure logic: evidence grounding, carry-over
│       └── common/      response envelope, exception filter, internal-token guard
├── worker/              NestJS app context: BullMQ consumers, no HTTP, no DB
│   └── src/
│       ├── parse/       PDF → parsed.txt (unpdf, pinned)
│       ├── llm/         prompt + Claude extractor (or a fake one)
│       ├── attempts/    start → work → complete/fail lifecycle
│       └── common/http-clients/internal-api/   callbacks to the API
└── web/                 Vite + React: pages/, components/review/, api/, lib/
packages/shared/         the contract: field registry, DTOs, job payloads, API types
fixtures/                the brief's PDFs + expected fields (loaded by `seed`)
storage/                 runtime files: documents/<id>/v<n>/{original.pdf, parsed.txt}
```

**Why:**
- **One owner of state.** Only the API touches Postgres. The worker doesn't even have Prisma installed, so this is enforced by `package.json`, not by convention.
- **`shared` is only the contract.** The worker validates jobs with the same DTOs the API used to build them, and the UI uses the API's response types.
- **Apps never import each other** (enforced by an oxlint rule).
- **Turborepo** caches `lint`, `typecheck`, `test` and `build`. In Docker, `turbo prune` builds each app's context, and `pnpm deploy --prod` ships only `dist/` and production deps (api 182 MB, worker 88 MB, web 104 MB compressed, down from 315 / 189 / 179).

---

## 3. Schema, and why

```mermaid
erDiagram
    documents ||--o{ document_versions : "v1, v2, …"
    document_versions ||--o{ extraction_attempts : "one per stage run"
    document_versions ||--o{ extracted_values : "one per field"
    extracted_values |o--o| extracted_values : "previous_value_id"
    extracted_values ||--o{ reviews : "append-only"
    extracted_values |o--o| reviews : "current_review_id"
```

**How versions, values and reviews relate:**
- **Version:** one row per uploaded PDF. Its file and parsed text are **frozen**, and its status is `queued → extracting → extracted | failed | superseded`.
- **Value:** one per (version, field). It holds either a value plus evidence (our own slice of that version's text, with offsets) or a **gap with a reason**. `previous_value_id` links it to the same field in the previous version, so a field's history is a chain across versions.
- **Review:** an append-only history of approvals and corrections per value. `current_review_id` points at the latest one.
  - A **carried-over** review is a copy on the new value, with `review_source_id` pointing back to the original human review.
  - `review_source_id` stays null on human reviews until a users table exists.

**Why this shape:**
- **Corrections are annotations.** The model's `field_value` is never overwritten; the effective value is the current review's `corrected_value`. The UI can always show "model said X, reviewer said Y".
- **A value belongs to one version.** Reviewing v2 can never change what v1 says, and old versions stay fully queryable.
- **Frozen text per version** keeps evidence offsets valid forever, and retries never re-parse.
- **Attempts are rows** (`extraction_attempts`, id = BullMQ job id). They keep the prompt, the raw LLM response and the error for every run.
- **Guards in the DB:**
  - `UNIQUE(document_id, version_no)` and `UNIQUE(version_id, field_key)`;
  - `CHECK` value XOR gap;
  - `CHECK` `corrected_value` iff the action is `correct`.
- **Derived, not stored:** the current version, the active version and progress counts.

---

## 4. How extraction is coordinated

| Redis / BullMQ: **delivers** work (disposable) | Postgres + storage: **the truth** |
|---|---|
| Job payloads, locks, stalled detection, retry/backoff counters | Documents, versions, files, parsed text |
| Nothing a user ever sees | Attempts (prompt, raw response, error), values, gaps, reviews, every status in the UI |

```mermaid
sequenceDiagram
    autonumber
    participant UI
    participant API
    participant Q as BullMQ
    participant W as Worker
    participant LLM as Claude

    UI->>API: POST /v1/documents (PDF)
    API->>API: save PDF · TX(document, version, parse attempt)
    API->>Q: enqueue parse (jobId = attempt id)
    API-->>UI: 202 (no waiting on the LLM)
    Q->>W: parse job
    W->>W: unpdf → parsed.txt
    W->>API: complete/parse
    API->>API: TX(text checkpoint, llm attempt)
    API->>Q: enqueue llm
    Q->>W: llm job
    W->>LLM: prompt + parsed text (structured output)
    LLM-->>W: values + verbatim quotes
    W->>API: complete/llm
    API->>API: one TX: fence → validate evidence → carry-over → write values
```

**How the two stay consistent:**

```mermaid
flowchart TD
    CB["Worker callback"] --> L["Lock the document row<br/>SELECT … FOR UPDATE"]
    L --> F{"Attempt still current?"}
    F -- no --> X["409 → worker stops, writes nothing"]
    F -- yes --> OK["Apply, idempotently"]

    REC["Reconciler: at boot + every 15 s"] --> CMP{"In flight in Postgres —<br/>what does BullMQ say?"}
    CMP -- "job missing, attempt queued" --> RE["Re-enqueue the same job id"]
    CMP -- "job missing, attempt running" --> AB["Abandon it, start a fresh attempt<br/>max 3 per stage, then failed"]
    CMP -- "job failed, no final callback" --> FL["Mark failed, retryable"]
```

- **Two queues, chained by the API:** an LLM retry can never re-parse the PDF.
- **`jobId = attempt id`**, enqueued only after the commit, so a double enqueue is a no-op.
- **The fence:** the same row lock serializes uploads, reviews and finalize, so a review is never lost to a concurrent re-extraction.
- **Worker crash:** BullMQ's lock expires and the job is redelivered.
- **Failures are a state:**
  - 429s, 5xx errors and timeouts retry with backoff.
  - Refusals, bad output and PDFs with no text layer are permanent: the version becomes `failed`, with the error shown in the UI and a **Retry** button.

**Verified live against Claude:**

| Drill | Result |
|---|---|
| `FLUSHALL` + restart | The reconciler re-ran **only the LLM stage**. Extracted about 5 s after boot, no duplicates |
| `docker compose restart` | Graceful shutdown let the in-flight job finish |
| `kill worker` (SIGKILL) | Stalled detection redelivered the job. Extracted after about 60 s |
| v2 uploaded mid-extraction | v1 becomes `superseded`, and its late callback gets 409 |
| Same callback twice | Same result, still 5 values |
| Fresh clone + `compose up` + `run --rm seed` | All 3 documents extracted about 6 s after the seed (re-checked with the fake LLM after `migrate`/`seed` became their own services) |

---

## 5. Open decisions: what I chose, and why

| Open question | Choice | Why |
|---|---|---|
| Correction model | **Annotation** beside the model's value | Provenance: what the model said and what the human decided |
| New version while the old one is extracting | **Supersede** | The latest file is the truth. No LLM calls wasted on a dead version |
| What "unchanged" means | The old quote is still in the new text, and it's the same passage or the same value (diagram below) | Position-independent and conservative |
| Store parsed text or re-parse | **Store, frozen per version** | Offsets stay valid, and retries never re-parse |
| Polling, streaming or refresh | **Polling (1.5 s), only while in flight** | Postgres is the truth, so it survives every restart. SSE adds nothing at this scale |
| How to stop hallucinations | Every value needs a **verbatim quote that contains it**; otherwise it's a gap | `evidence_not_verbatim` and `value_not_in_evidence` are reported as gaps, not hidden |
| LLM + output format | `claude-opus-5-5`, JSON-schema output, effort `low` | 16/16 fixture fields correct, about 4 s per document |
| Gaps across versions | Back to pending | There's no evidence to compare |
| Identical re-upload | Return the existing version (200) | sha256 dedupe |
| Worker ↔ state | Job payload in, REST callbacks out | One owner of state, plus a synchronous "stop" (409) before spending tokens |

**Carry-over, per field:**

```mermaid
flowchart LR
    S["Field in vN"] --> P{"Previous value,<br/>neither side a gap?"}
    P -- no --> PEND["pending"]
    P -- yes --> Q{"Old quote still<br/>in the new text?"}
    Q -- no --> CH["pending: changed"]
    Q -- yes --> U{"Same passage<br/>or same value?"}
    U -- no --> CH
    U -- yes --> R{"Old value<br/>reviewed?"}
    R -- yes --> CO["↺ carried over"]
    R -- no --> PEND
```

The baseline is picked at finalize time, so a review made while v2 is still extracting is carried over too.

---

## 6. What I cut, and what's next

| Cut for time | Next |
|---|---|
| Hosting beyond one box: no domain, TLS or login | Carry over *confirmed* gaps when the new run also finds nothing |
| Auth and users | An eval script over the fixtures: accuracy, gap rate, cost per prompt version |
| List pagination | Faster SIGKILL recovery (tune the lock and stalled interval; about 60 s today) |
| OCR (scanned PDFs fail as `no_text_layer`) | Keyboard-first review (`a` / `c` / `j` / `k`) |
| UI e2e tests (verified by hand in a browser) | Page numbers in evidence |
| Checkpointing the raw LLM response | |

**Tests:** 28, lean and mutation-checked. They cover domain rules, API e2e against real Postgres + Redis (Redis-flush recovery, supersede 409, the full carry-over flow), byte-exact parser output, and highlight offsets.

---

## 7. At 10,000 documents

| Area | Change |
|---|---|
| Storage | S3/GCS, with pre-signed URLs in job payloads (the worker still holds no credentials) |
| Throughput | Scale `parse` and `llm` workers separately · prompt caching · the Batches API for backfills |
| Reconciler | Pipelined job lookups, only attempts older than N s, then an outbox or `LISTEN/NOTIFY` instead of scans |
| Callbacks | A durable results stream (Redis Streams or SQS) with the same idempotent finalize. Persist the raw LLM response first, so an outage never repeats a paid call |
| Reads | Progress counters kept in the transactions instead of `GROUP BY` · cursor pagination · a "needs review" index |
| Product | Users, tenants with row-level security, review assignment, page-aware chunking for long documents |
| Observability | OpenTelemetry across API → queue → worker → callback · cost per extraction · **gap rate per field** as a drift alarm |
