# Runbook: restauración de un respaldo de producción

Procedimiento probado el 2026-12-12 (ticket 10/02) para comprobar que una copia del servicio `backup` de producción se restaura, sin tocar el servidor más que para leer. Complementa la sección 5 de la [guía de despliegue](./09-despliegue-coolify-hostinger.md). Repetirlo antes del piloto, después de cada cambio de esquema que toque funciones, generadas o índices de expresión, y al menos una vez por trimestre.

**Reglas.** Todos los datos son PHI reales: no se imprimen filas, correos ni contraseñas; solo recuentos, banderas y tiempos. La copia local vive solo en `~/Backups/curadesk/` (directorio `700`, archivos `600`). En el VPS no se crea, borra ni modifica nada, y no se toca ningún contenedor que no sea de CuraDesk (app de Coolify `xe3tbxzfdsqbfb0ksnia3ctr`).

## 1. Cómo se hacen hoy las copias

| Aspecto | Estado (2026-12-12) |
|---|---|
| Servicio | `backup-xe3tbxzfdsqbfb0ksnia3ctr-<despliegue>` (`docker/backup.sh`, imagen `postgres:16-alpine` con `rclone` y `gnupg`) |
| Contenido | `db-<UTC>.dump` (`pg_dump --format=custom`), `attachments-<UTC>.tar.gz`, `documents-<UTC>.tar.gz` |
| Frecuencia | Al arrancar el contenedor y luego cada 24 h. Cada despliegue de Coolify recrea el contenedor, así que también hay una copia por despliegue (15 juegos entre el 11 y el 13 de diciembre UTC) |
| Ubicación | Volumen `xe3tbxzfdsqbfb0ksnia3ctr_clinica-chang-backups`, montado en `/backups`, **en el mismo VPS** |
| Retención | `BACKUP_RETENTION_DAYS=30` (borra con `find -mtime +30` solo si la copia del día terminó bien) |
| Cifrado | **No** en local (archivos `600`, propietario `root`). El cifrado GPG solo se aplica a la réplica externa, que está desactivada (`BACKUP_REMOTE` y `BACKUP_PASSPHRASE` vacíos) |
| Fallos | Escribe `[backup] FAILED; retrying in 1h` en el log del contenedor. Desde el ticket 10/03, además, `status.json` (volumen `clinica_chang_backup_status`) registra cada ejecución, `/api/health` expone `backup.status` y Administração avisa a ADMIN (docs/09, sección 5) |

## 2. Variables de la sesión

```bash
APP=xe3tbxzfdsqbfb0ksnia3ctr
DEST=~/Backups/curadesk
mkdir -p -m 700 "$DEST"
# Contenedores actuales (el sufijo cambia con cada despliegue)
ssh curadesk-vps "docker ps --filter name=$APP --format '{{.Names}} {{.Status}}'"
BK=backup-$APP-<sufijo>
DBC=db-$APP-<sufijo>
```

## 3. Elegir y copiar la copia más reciente

```bash
ssh curadesk-vps "docker exec $BK ls -la --full-time /backups"
ssh curadesk-vps "docker logs --tail 5 $BK"   # debe decir "[backup] completed"
ssh curadesk-vps "docker exec $BK cat /status/status.json"   # lastRunOk true y lastSuccessAt reciente
STAMP=<UTC del juego más reciente, p. ej. 20261213T020533Z>
umask 077
for f in db-$STAMP.dump attachments-$STAMP.tar.gz documents-$STAMP.tar.gz; do
  ssh curadesk-vps "docker exec $BK cat /backups/$f" > "$DEST/$f"
done
ssh curadesk-vps "docker exec $BK sha256sum /backups/db-$STAMP.dump"
sha256sum "$DEST/db-$STAMP.dump"   # deben coincidir
chmod 600 "$DEST"/*
```

`docker exec ... cat` solo lee: no deja archivos temporales en el servidor. Si no hay ninguna copia reciente, generar una sin escribir en el VPS:

```bash
ssh curadesk-vps "docker exec $DBC sh -c 'pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --format=custom'" > "$DEST/db-manual-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

## 4. Restaurar en una base local desechable

Postgres local de `docker-compose.yml` (contenedor `clinica-chang-postgres`, superusuario `clinica_chang`). Los roles `clinica_chang_owner` (BYPASSRLS) y `clinica_chang_app` ya existen en ese clúster; en un clúster nuevo, crearlos antes (`docker/postgres/init.prod.sql` y `CREATE ROLE clinica_chang_app`). Se restaura **con propietarios** (sin `--no-owner`): en producción todo pertenece a `clinica_chang_owner` y así queda igual.

```bash
PG="docker exec -i clinica-chang-postgres"
DB=clinica_chang_restore_drill_dev
$PG psql -U clinica_chang -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)"
$PG psql -U clinica_chang -d postgres -c "CREATE DATABASE $DB OWNER clinica_chang_owner"
```

**Copias tomadas con la migración `0068` aplicada** (restauración directa):

```bash
$PG pg_restore -U clinica_chang --exit-on-error --single-transaction -d $DB < "$DEST/db-$STAMP.dump"
```

**Copias anteriores a `0068`** (todas las del 2026-12-13 y antes). `pg_restore` directo falla con `function clinical_search_fold(text) does not exist` al crear `cid10_codes`: `pg_dump` fija `search_path = ''` y la función `cid10_search_text` (migración `0050`) llamaba a `clinical_search_fold` sin esquema. Se restaura cualificando esa llamada en el script SQL:

```bash
$PG pg_restore -f - < "$DEST/db-$STAMP.dump" \
  | sed 's/SELECT clinical_search_fold(/SELECT public.clinical_search_fold(/' \
  | $PG psql -U clinica_chang -d $DB -v ON_ERROR_STOP=1 --single-transaction -q -o /dev/null
```

La migración `0068_qualify_cid10_search_fold` corrige la función en la base viva; desde el primer despliegue que la incluya, las copias nuevas se restauran directamente. El test `src/db/__tests__/dump-restorable.integration.test.ts` falla si una función SQL vuelve a llamar a otra del esquema `public` sin cualificar.

## 5. Comprobaciones (solo recuentos)

```bash
q() { $PG psql -U clinica_chang -d $DB -Atc "$1"; }
q "select count(*), max(created_at) from drizzle.__drizzle_migrations"
# = número de entradas y último "when" de drizzle/meta/_journal.json en la versión desplegada
q "select count(*) filter (where relrowsecurity and relforcerowsecurity), count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relkind in ('r','p')"
q "select count(*) from pg_policies where schemaname='public'"
q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and pg_get_userbyid(relowner) <> 'clinica_chang_owner'"   # 0
```

Conteos por tabla: comparar `count(*)` de cada tabla de `public` entre la base restaurada y la viva, esta última en una sesión de solo lectura (`PGOPTIONS="-c default_transaction_read_only=on"` dentro de `$DBC`). Solo se imprimen nombres de tabla y números. Si la base viva cambió desde la copia, las diferencias deben limitarse a tablas que crecen (auditoría, sesiones).

**Login de la cuenta admin.** Arrancar la app local contra la base restaurada con el rol de la aplicación y la clave MFA de producción (`~/.config/curadesk/secrets.env`, sin imprimirla):

```bash
DATABASE_URL="postgresql://clinica_chang:clinica_chang_dev@localhost:5432/$DB?options=-c%20role%3Dclinica_chang_app" \
MFA_ENCRYPTION_KEY=<de secrets.env> PSYCHOLOGY_ENCRYPTION_KEY=<la de producción, si se van a leer notas de psicología> \
pnpm exec next dev -p 3917
curl -s localhost:3917/api/health   # "database":{"rlsEnforced":true}
```

Con la contraseña real del admin, `POST /api/auth/login` debe responder `200 {"step":"MFA"}` y, con el código TOTP, `200` con sesión. Si quien hace el simulacro no tiene la contraseña, puede fijar una temporal **solo en la base desechable** (hash con `hashPassword` de `src/lib/auth/password.ts`) y comprobar el mismo `{"step":"MFA"}`; que el secreto TOTP se descifra con la clave de producción se comprueba con `decryptMfaSecret` sin imprimir el resultado.

## 6. Limpieza

```bash
$PG psql -U clinica_chang -d postgres -c "DROP DATABASE $DB WITH (FORCE)"
```

Borrar cualquier volcado intermedio fuera de `~/Backups/curadesk/`. Las copias de `~/Backups/curadesk/` son PHI: cifrar el disco del equipo y no sincronizar esa carpeta con servicios en la nube.

## 7. Resultado del simulacro del 2026-12-12

| Paso | Resultado |
|---|---|
| Copia usada | `db-20261213T020533Z.dump` (523 KiB, 37 min de antigüedad), adjuntos y documentos (archivos `tar.gz` vacíos: aún no hay adjuntos ni PDF emitidos en el volumen) |
| `pg_dump` en el servidor (descartado, incluye SSH) | 1,8 s |
| Copia VPS → local (por archivo, SSH) | 0,5–0,7 s; SHA-256 idéntico |
| Restauración directa | **Falla** (`clinical_search_fold` sin esquema, ver sección 4) |
| Restauración con la reescritura | 0,8 s |
| Migraciones | 68 = *journal* de la versión desplegada (`0000`–`0067`) |
| RLS | 42 de 55 tablas con RLS activado y forzado, 83 políticas; las 13 sin RLS (catálogos, `users`, `sessions`, MFA, límites de tasa) son las mismas que en la base viva |
| Propietario | 0 relaciones de `public` fuera de `clinica_chang_owner`; `clinica_chang_app` con permisos en las 55 tablas |
| Conteos | 55 tablas y 14 757 filas, idénticos tabla a tabla a la base viva |
| App local | `/api/health` → `rlsEnforced: true` en 4 s |
| Login admin | La contraseña de *bootstrap* ya no vale (el admin la cambió). Con una temporal en la copia: `{"step":"MFA"}`; el secreto TOTP se descifra con la `MFA_ENCRYPTION_KEY` guardada; sin MFA (solo en la copia), sesión con clínica activa |
| Corrección | `0068` aplicada sobre la copia; nuevo `pg_dump` (0,15 s) y `pg_restore` directo sin reescritura en 0,8 s con los mismos resultados |

## 8. Huecos abiertos

1. **Sin copia fuera del VPS.** `BACKUP_REMOTE` vacío: perder el servidor es perder todas las copias. Pendiente del bucket R2/S3 (sección 5B de docs/09).
2. **Copias locales sin cifrar.** Solo `600`/root. El cifrado existe únicamente para la réplica externa; falta `BACKUP_PASSPHRASE` y guardarla fuera del servidor.
3. ~~**Sin alertas.**~~ Resuelto en el ticket 10/03: `backup.status` en `/api/health` (`stale` > 26 h, `failed`) y aviso en Administração para ADMIN, también cuando no hay copia externa. Falta un monitor externo que consulte `/api/health` y avise fuera de la app.
4. **`PSYCHOLOGY_ENCRYPTION_KEY` no está en `~/.config/curadesk/`.** Sin ella, las notas de psicología restauradas no se descifran. Guardarla con `BACKUP_PASSPHRASE` y `MFA_ENCRYPTION_KEY` en un gestor de contraseñas.
5. **Copias anteriores a `0068`** necesitan la reescritura de la sección 4 hasta que `0068` llegue a producción y caduquen (30 días).
6. **Cada despliegue genera un juego completo**, que cuenta para la retención de 30 días. Con el tamaño actual (≈ 0,5 MiB) no importa; vigilarlo cuando haya adjuntos.
