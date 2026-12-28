# syntax=docker/dockerfile:1.7
# Backup sidecar: daily pg_dump + storage tarballs, optional encrypted off-site replication,
# and daily orphan object reconciliation (report-only by default; deletes only with RECONCILE_ORPHANS_APPLY=true).

FROM node:22-alpine AS cli-builder
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN pnpm exec esbuild src/cli/documents-maintenance-main.ts \
    --bundle --platform=node --target=node20 --format=cjs --external:pg-native \
    --log-level=warning --outfile=/app/documents-maintenance.cjs

FROM postgres:16-alpine
RUN apk add --no-cache rclone gnupg nodejs
COPY --from=cli-builder /app/documents-maintenance.cjs /usr/local/lib/documents-maintenance.cjs
COPY docker/backup.sh /usr/local/bin/backup.sh
ENTRYPOINT ["/bin/sh", "/usr/local/bin/backup.sh"]
