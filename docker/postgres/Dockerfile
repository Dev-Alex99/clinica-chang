# Production PostgreSQL image for docker-compose.coolify.yml.
# The init script is baked into the image instead of bind-mounted: Coolify's docker-compose build
# pack only fetches the compose file and the build contexts, so a bind-mounted repository file
# arrives as an empty directory and initdb fails. The script runs once, on an empty data volume,
# and reads OWNER_DB_PASSWORD and POSTGRES_DB from the service environment.
FROM postgres:16-alpine
COPY init.prod.sql /docker-entrypoint-initdb.d/init.sql
