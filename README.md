# Lomi take-home — PDF extraction with human review

> Work in progress. The design lives in [PLAN.md](PLAN.md); this README is completed at the end (M7).

## Run it

```sh
cp .env.example .env        # optional: set ANTHROPIC_API_KEY (or LLM_PROVIDER=fake)
docker compose up --build
```

| Service | URL |
|---|---|
| Review UI | http://localhost:5173 |
| API | http://localhost:3001 (`GET /health`) |
| Postgres (host) | `localhost:5442` (user/pass/db `lomi`) — migrated + seeded on API boot |
| Redis (host) | `localhost:6389` |

Host ports for Postgres and Redis are deliberately non-default so they don't clash with other local
stacks. Override them with `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT`.

### Without Docker (hot reload)

```sh
docker compose up -d postgres redis
pnpm install
pnpm dev                    # api :3001, worker (parse + llm consumers), web :5173
```

## Monorepo

```
apps/api       NestJS 12 — the only process with DB access; orchestrates both queues
apps/worker    BullMQ consumers for `parse` and `llm`; no DB
apps/web       Vite + React review UI
packages/shared  cross-process contract: field registry, value schemas, job payloads, envelope
```

`pnpm check` runs `lint → typecheck → test → build` through Turborepo.
`pnpm test:e2e` runs the API e2e tests (needs `docker compose up -d postgres redis`).

## Database

```sh
cd apps/api
pnpm db:migrate:dev --name <change>   # create + apply a migration (local)
pnpm db:migrate                       # apply migrations (what the container runs)
pnpm db:seed                          # idempotent: seeds v1 of each fixture as `queued`
```

Files live in `./storage` (bind-mounted into the containers), so the API's DB rows and the files
on disk stay consistent whether you run via Docker or `pnpm dev`.
