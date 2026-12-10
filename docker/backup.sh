#!/bin/sh
# Daily backup of the database, clinical attachments and issued document PDFs into /backups, optionally
# replicated off-site. Off-site copies are always encrypted before leaving the server.
#   BACKUP_REMOTE      rclone destination, e.g. offsite:bucket/clinica (empty = disabled)
#   BACKUP_PASSPHRASE  required when BACKUP_REMOTE is set; keep a copy outside the server
set -eu
umask 077

BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_REMOTE="${BACKUP_REMOTE:-}"

if [ -n "$BACKUP_REMOTE" ] && [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  echo "[backup] BACKUP_PASSPHRASE is required when BACKUP_REMOTE is set" >&2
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

run_backup() {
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
    if [ -n "$BACKUP_REMOTE" ]; then
      echo "[backup] completed (local and off-site)"
    else
      echo "[backup] completed (local only: set BACKUP_REMOTE for an off-site copy)"
    fi
    sleep 86400
  else
    echo "[backup] FAILED; retrying in 1h" >&2
    rm -f "$BACKUP_DIR"/*.partial "$BACKUP_DIR"/*.gpg
    sleep 3600
  fi
done
