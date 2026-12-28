#!/bin/sh
# Daily backup of the database, clinical attachments and issued document PDFs into /backups, optionally
# replicated off-site, followed by daily orphan object reconciliation (documents and attachments).
# Off-site copies are always encrypted before leaving the server.
#   BACKUP_REMOTE            rclone destination, e.g. offsite:bucket/clinica (empty = disabled)
#   BACKUP_PASSPHRASE        required when BACKUP_REMOTE is set; keep a copy outside the server
#   BACKUP_STATUS_DIR        where status.json is rewritten after every run (default /status). Its own
#                            volume, mounted read-only in the app, which shows its freshness in
#                            /api/health and Administração. It holds no paths, secrets or patient data.
#   RECONCILE_ORPHANS_APPLY  "true" to delete unreferenced document/attachment objects after the daily
#                            backup; any other value (default "false") runs in report-only mode.
set -eu
umask 077

BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_REMOTE="${BACKUP_REMOTE:-}"
BACKUP_STATUS_DIR="${BACKUP_STATUS_DIR:-/status}"
STATUS_FILE="$BACKUP_STATUS_DIR/status.json"
RECONCILE_ORPHANS_APPLY="${RECONCILE_ORPHANS_APPLY:-false}"
RECONCILE_ORPHANS_CLI="${RECONCILE_ORPHANS_CLI:-/usr/local/lib/documents-maintenance.cjs}"

# A field of the previous status, kept when a run fails (also across container restarts). Only an
# ISO time in quotes or a whole number is kept, so a damaged file cannot carry garbage forward.
previous_field() {
  [ -f "$STATUS_FILE" ] || return 0
  value=$(sed -n "s/.*\"$1\":\([^,}]*\).*/\1/p" "$STATUS_FILE")
  case "$value" in
    \"[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z\") echo "$value" ;;
    "" | *[!0-9]*) ;;
    *) echo "$value" ;;
  esac
}

# Rewrites status.json atomically: $1 is this run's outcome (true|false), $2 the size in bytes of
# the copy it made (successful runs only). The app reads it as another user, hence 755/644.
write_status() {
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if [ "$1" = true ]; then
    success_at="\"$now\""
    success_bytes="$2"
  else
    success_at=$(previous_field lastSuccessAt)
    success_bytes=$(previous_field lastSuccessBytes)
  fi
  if [ -n "$BACKUP_REMOTE" ]; then remote=true; else remote=false; fi
  mkdir -p "$BACKUP_STATUS_DIR" &&
    chmod 755 "$BACKUP_STATUS_DIR" &&
    printf '{"lastRunAt":"%s","lastRunOk":%s,"lastSuccessAt":%s,"lastSuccessBytes":%s,"remoteEnabled":%s}\n' \
      "$now" "$1" "${success_at:-null}" "${success_bytes:-null}" "$remote" >"$STATUS_FILE.tmp" &&
    chmod 644 "$STATUS_FILE.tmp" &&
    mv "$STATUS_FILE.tmp" "$STATUS_FILE"
}

record_status() {
  write_status "$@" || echo "[backup] could not write $STATUS_FILE" >&2
}

run_reconcile() {
  if [ ! -f "$RECONCILE_ORPHANS_CLI" ]; then
    echo "[reconcile] CLI not found at $RECONCILE_ORPHANS_CLI; skipping" >&2
    return 0
  fi
  if [ -z "${DATABASE_URL:-}" ] || [ -z "${MIGRATION_DATABASE_URL:-}" ]; then
    echo "[reconcile] DATABASE_URL and MIGRATION_DATABASE_URL are required; skipping" >&2
    return 0
  fi
  if [ "$RECONCILE_ORPHANS_APPLY" = "true" ]; then
    echo "[reconcile] starting daily orphan reconciliation (apply mode)"
    node "$RECONCILE_ORPHANS_CLI" reconcile-orphans --all-clinics --apply
  else
    echo "[reconcile] starting daily orphan reconciliation (report-only; set RECONCILE_ORPHANS_APPLY=true to delete)"
    node "$RECONCILE_ORPHANS_CLI" reconcile-orphans --all-clinics
  fi
}

if [ "${1:-}" = "--reconcile-only" ]; then
  run_reconcile
  exit $?
fi

if [ -n "$BACKUP_REMOTE" ] && [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  echo "[backup] BACKUP_PASSPHRASE is required when BACKUP_REMOTE is set" >&2
  record_status false
  exit 1
fi

encrypt() {
  # The passphrase travels on a file descriptor so it never shows up in the process list.
  gpg --batch --quiet --yes --pinentry-mode loopback --passphrase-fd 3 \
    --symmetric --cipher-algo AES256 --output "$2" "$1" 3<<PASS
$BACKUP_PASSPHRASE
PASS
}

replicate() {
  [ -n "$BACKUP_REMOTE" ] || return 0
  for file in "$@"; do
    encrypt "$file" "$file.gpg" &&
      rclone copy "$file.gpg" "$BACKUP_REMOTE" &&
      rm -f "$file.gpg" || return 1
  done
}

# After a host reboot every container starts at once and restart policies ignore depends_on, so the
# first dump used to hit a database still starting ("Connection refused") and report FAILED for an
# hour (2026-12-16 maintenance). Wait up to 5 minutes for the database before each run.
wait_for_database() {
  attempt=0
  until pg_isready --quiet --timeout=5; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 60 ]; then
      echo "[backup] database not ready after 5 minutes; trying anyway" >&2
      return 0
    fi
    sleep 5
  done
}

run_backup() {
  wait_for_database
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  database="$BACKUP_DIR/db-$stamp.dump"
  attachments="$BACKUP_DIR/attachments-$stamp.tar.gz"
  documents="$BACKUP_DIR/documents-$stamp.tar.gz"

  # Steps are chained with && so a failed backup or upload never prunes older copies.
  pg_dump --format=custom --file="$database.partial" &&
    mv "$database.partial" "$database" &&
    tar -czf "$attachments.partial" -C /data attachments &&
    mv "$attachments.partial" "$attachments" &&
    tar -czf "$documents.partial" -C /data documents &&
    mv "$documents.partial" "$documents" &&
    replicate "$database" "$attachments" "$documents" &&
    find "$BACKUP_DIR" -type f -mtime "+$BACKUP_RETENTION_DAYS" -delete
}

while true; do
  if run_backup; then
    record_status true "$(($(wc -c <"$database") + $(wc -c <"$attachments") + $(wc -c <"$documents")))"
    if [ -n "$BACKUP_REMOTE" ]; then
      echo "[backup] completed (local and off-site)"
    else
      echo "[backup] completed (local only: set BACKUP_REMOTE for an off-site copy)"
    fi
    if ! run_reconcile; then
      echo "[reconcile] FAILED; will retry after the next daily backup" >&2
    fi
    sleep 86400
  else
    echo "[backup] FAILED; retrying in 1h" >&2
    record_status false
    rm -f "$BACKUP_DIR"/*.partial "$BACKUP_DIR"/*.gpg
    sleep 3600
  fi
done
