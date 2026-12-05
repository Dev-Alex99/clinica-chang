#!/bin/sh
set -e

if [ "${SKIP_DB_MIGRATE:-false}" != "true" ]; then
  node /app/docker/migrate.mjs
fi

if [ "${SKIP_DB_BOOTSTRAP:-false}" != "true" ]; then
  node /app/docker/bootstrap.mjs
fi

# The web server must never hold the database owner or one-time setup credentials.
unset MIGRATION_DATABASE_URL APP_DB_PASSWORD BOOTSTRAP_ADMIN_PASSWORD

exec node /app/server.js
