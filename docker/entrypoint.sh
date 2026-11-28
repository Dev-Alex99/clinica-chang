#!/bin/sh
set -e

if [ "${SKIP_DB_MIGRATE:-false}" != "true" ]; then
  node /app/docker/migrate.mjs
fi

exec node /app/server.js
