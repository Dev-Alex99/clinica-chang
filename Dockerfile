# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable

FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

# Copy drizzle-orm runtime (without source maps or type declarations) into standalone
# node_modules so docker/migrate.mjs runs cleanly with zero devDependencies.
RUN rm -rf .next/standalone/node_modules/drizzle-orm && \
    cp -RL node_modules/drizzle-orm .next/standalone/node_modules/drizzle-orm && \
    find .next/standalone/node_modules/drizzle-orm -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.cts' \) -delete

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV APP_TIMEZONE="America/Bahia"

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/docker/migrate.mjs ./docker/migrate.mjs
COPY --from=builder --chown=nextjs:nodejs /app/docker/bootstrap.mjs ./docker/bootstrap.mjs
COPY --from=builder --chown=nextjs:nodejs /app/docker/cid-ciap-catalog.json ./docker/cid-ciap-catalog.json
COPY --from=builder --chown=nextjs:nodejs /app/docker/entrypoint.sh ./docker/entrypoint.sh
# Self-contained operator CLIs, bundled by `pnpm build:cli`: documents maintenance
# (backfill-pdfs, reconcile-orphans), clinic admin (create, add-member, suspend, ...) and the
# clinic nº 1 part of docker/bootstrap.mjs.
COPY --from=builder --chown=nextjs:nodejs /app/.next/cli/documents-maintenance.cjs ./docker/documents-maintenance.cjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/cli/clinic-admin.cjs ./docker/clinic-admin.cjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/cli/clinic-bootstrap.cjs ./docker/clinic-bootstrap.cjs

RUN mkdir -p /app/storage/attachments /app/storage/documents && \
    chown -R nextjs:nodejs /app/storage && \
    chmod +x /app/docker/entrypoint.sh

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/app/docker/entrypoint.sh"]
