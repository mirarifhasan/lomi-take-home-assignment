# syntax=docker/dockerfile:1
# One Dockerfile for every app: `docker build --build-arg APP=api|worker|web .`
#   pruned  -> turbo prune: only this app's workspace slice (app + @lomi/shared)
#   build   -> install everything, build, then `pnpm deploy --prod` = dist + production deps only
#   runtime -> clean Node image with just that output (no pnpm, turbo, TypeScript, linters, tests)

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# openssl: Prisma's schema engine needs libssl (prisma generate here, migrate deploy at runtime).
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable
WORKDIR /repo

FROM base AS pruned
ARG APP
COPY . .
RUN pnpm dlx turbo@2.11.13 prune @lomi/${APP} --docker

FROM base AS build
ARG APP
# 1) deps layer: only manifests + lockfile, so source edits don't bust the install cache
COPY --from=pruned /repo/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile
# 2) source + build
COPY --from=pruned /repo/out/full/ .
COPY tsconfig.base.json ./
RUN pnpm turbo run build --filter=@lomi/${APP}
# 3) self-contained output: the app's files + production node_modules (workspace deps copied in)
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter=@lomi/${APP} deploy --prod --legacy /out \
    && cp -r apps/${APP}/dist /out/

FROM node:22-bookworm-slim AS runtime
ARG APP
# Only the api runs Prisma (the migrate service), and Prisma needs libssl.
RUN if [ "$APP" = "api" ]; then \
      apt-get update && apt-get install -y --no-install-recommends openssl \
      && rm -rf /var/lib/apt/lists/*; \
    fi
ENV NODE_ENV=production
# Same layout as the repo, so relative defaults (e.g. FIXTURES_DIR=../../fixtures) still resolve.
WORKDIR /repo/apps/${APP}
COPY --from=build /out ./
COPY fixtures /repo/fixtures
CMD ["npm", "start"]
