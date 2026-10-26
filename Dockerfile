# Debian bookworm ships glibc 2.36, comfortably above prebuilt-tdlib's >= 2.22
# requirement. Alpine would need the musl TDLib build; bookworm is lower friction.
FROM node:24.22.1-bookworm-slim AS build

WORKDIR /app

# Installed with npm rather than corepack: a pinned global install has no signing
# key or download-prompt behaviour to go wrong at build time. Keep this version in
# step with the `packageManager` field in package.json.
RUN npm i -g pnpm@10.6.2

# IMPORTANT: dependencies are installed inside the image, never copied from the
# host. prebuilt-tdlib resolves a platform-specific binary at install time, so a
# node_modules built on Windows would put tdjson.dll in a Linux container.
# .dockerignore excludes node_modules to make that mistake impossible.
COPY package.json pnpm-lock.yaml ./
# --ignore-scripts: the only install script in the tree is tdl's `node-gyp-build`,
# and tdl resolves its prebuilt addon at require time instead — verified by running
# TDLib against an install where scripts never ran. Skipping them removes the one
# path that could try to compile C++, which this slim image has no toolchain for.
# (pnpm 10 already blocks dependency lifecycle scripts by default; this is explicit.)
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN pnpm run build


FROM node:24.22.1-bookworm-slim AS runtime

# TDLib needs CA certificates to validate its TLS connections to Telegram.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN npm i -g pnpm@10.6.2

ENV NODE_ENV=production
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
# Production deps only. tsx and pino-pretty are dev-only; the compiled output in
# dist/ is plain JS and the logger falls back to JSON without pino-pretty.
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

COPY --from=build /app/dist ./dist

# Session and state live on mounted volumes so they survive container restarts.
# The media staging dir deliberately does NOT: files are unlinked as soon as the
# Discord upload resolves, so it is pure scratch and is swept clean at startup.
RUN mkdir -p /data/td /data/state /data/media && chown -R node:node /data /app
ENV TD_DATABASE_DIR=/data/td \
    DB_PATH=/data/state/mirror.db \
    MEDIA_TMP_DIR=/data/media \
    CONFIG_PATH=/app/config.json

USER node

# node:sqlite is still flagged experimental; the warning is suppressed rather than
# left to clutter every container start.
CMD ["node", "--no-warnings=ExperimentalWarning", "dist/src/index.js"]
