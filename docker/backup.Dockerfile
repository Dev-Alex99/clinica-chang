# Backup sidecar: pg_dump plus optional encrypted off-site replication.
FROM postgres:16-alpine
RUN apk add --no-cache rclone gnupg
COPY docker/backup.sh /usr/local/bin/backup.sh
ENTRYPOINT ["/bin/sh", "/usr/local/bin/backup.sh"]
