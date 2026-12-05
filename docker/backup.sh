#!/bin/sh
# Daily backup of the database and clinical attachments into /backups.
# These copies live on the same VPS: they must also be replicated off-site.
set -eu
umask 077

run_backup() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  pg_dump --format=custom --file="/backups/db-$stamp.dump.partial" &&
    mv "/backups/db-$stamp.dump.partial" "/backups/db-$stamp.dump" &&
    tar -czf "/backups/attachments-$stamp.tar.gz.partial" -C /data attachments &&
    mv "/backups/attachments-$stamp.tar.gz.partial" "/backups/attachments-$stamp.tar.gz" &&
    find /backups -type f -mtime "+$BACKUP_RETENTION_DAYS" -delete
}

while true; do
  # Steps are chained with && so a failed backup never prunes older copies.
  if run_backup; then
    echo "[backup] completed"
    sleep 86400
  else
    echo "[backup] FAILED; retrying in 1h" >&2
    rm -f /backups/*.partial
    sleep 3600
  fi
done
