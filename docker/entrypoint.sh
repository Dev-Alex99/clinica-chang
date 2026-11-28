#!/bin/sh
set -e

if [ "${SKIP_DB_MIGRATE:-false}" != "true" ]; then
  node /app/docker/migrate.mjs
fi

if [ "${SKIP_DB_BOOTSTRAP:-false}" != "true" ]; then
  node /app/docker/bootstrap.mjs
fi

exec node /app/server.js
