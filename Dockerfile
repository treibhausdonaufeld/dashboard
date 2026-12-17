# syntax=docker/dockerfile:1.7
# Treibhaus Dashboard: one container, SvelteKit (adapter-node) + SQLite.

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable

# --- dependencies (with native build for better-sqlite3) ---------------------
FROM base AS deps
RUN apt-get update \
	&& apt-get install -y --no-install-recommends python3 make g++ \
	&& rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json pnpm-lock.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# --- build -------------------------------------------------------------------
FROM deps AS build
COPY . .
RUN pnpm build && pnpm prune --prod --ignore-scripts

# --- runtime -----------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
ARG VERSION=dev
LABEL org.opencontainers.image.title="treibhaus-dashboard" \
	org.opencontainers.image.source="https://github.com/treibhausdonaufeld/dashboard" \
	org.opencontainers.image.version="$VERSION"
ENV NODE_ENV=production \
	PORT=3000 \
	HOST=0.0.0.0 \
	DATABASE_PATH=/data/dashboard.db \
	MIGRATIONS_PATH=/app/drizzle \
	TOOLS_CONFIG_PATH=/app/config/tools.json \
	BODY_SIZE_LIMIT=65536
WORKDIR /app
COPY --from=build --chown=node:node /app/build ./build
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY --from=build --chown=node:node /app/config ./config
COPY --from=build --chown=node:node /app/scripts/backup.mjs ./scripts/backup.mjs
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
	CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "build"]
