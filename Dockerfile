# syntax=docker/dockerfile:1
# One Dockerfile for every app: `docker build --build-arg APP=api|worker|web .`
# turbo prune gives each image only its own workspace slice (app + @lomi/shared).

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# openssl: Prisma's schema engine (prisma migrate deploy) needs libssl at build and run time.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable
WORKDIR /repo

FROM base AS pruned
ARG APP
COPY . .
RUN pnpm dlx turbo@2.11.13 prune @lomi/${APP} --docker

FROM base AS app
ARG APP
# 1) deps layer: only manifests + lockfile, so source edits don't bust the install cache
COPY --from=pruned /repo/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile
# 2) source + build
COPY --from=pruned /repo/out/full/ .
COPY tsconfig.base.json ./
COPY fixtures ./fixtures
RUN pnpm turbo run build --filter=@lomi/${APP}

ENV NODE_ENV=production
WORKDIR /repo/apps/${APP}
CMD ["pnpm", "start"]
