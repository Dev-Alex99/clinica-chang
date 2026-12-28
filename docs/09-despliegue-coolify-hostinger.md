# Guía de Despliegue en Producción — Hostinger VPS KVM 1 + Coolify

Esta guía describe cómo desplegar **CuraDesk** en producción sobre **Hostinger VPS KVM 1** (`srv1936221.hstgr.cloud`, 4 GB RAM compartidos) utilizando **Coolify** y el stack optimizado de Docker (`Dockerfile` standalone + `docker-compose.coolify.yml`).

> **Primer despliegue de `develop` sobre la instancia actual** (que ejecuta `b9551a9`, migraciones `0000`–`0006`): sigue el runbook ensayado [12-runbook-primer-despliegue-develop.md](./12-runbook-primer-despliegue-develop.md), que ordena los respaldos, las variables nuevas, la adopción del rol propietario, el cambio de rama de `main` a `production`, la parada previa, el *backfill* y el *rollback*.

---

## 1. Arquitectura de Despliegue

- **Aplicación (`app`)**: Next.js 15 con `output: "standalone"` sobre `node:22-alpine`, ejecutándose como usuario no-root (`nextjs:nodejs`), con límite de memoria de `1g` (`mem_limit: 1g`).
- **Migraciones y bootstrap automáticos**: Al iniciar el contenedor, `docker/entrypoint.sh` ejecuta `node /app/docker/migrate.mjs` (usando `drizzle-orm/node-postgres/migrator`, sin `devDependencies`), luego `node /app/docker/bootstrap.mjs` (siembra idempotente de los catálogos CID-10/CIAP-2 y, para la clínica nº 1, de las especialidades y salas de la plantilla mientras no tenga ninguna y del usuario administrador inicial si se configuró `BOOTSTRAP_ADMIN_PASSWORD`; esta parte usa el mismo módulo de provisión que `clinic-admin create`) y finalmente levanta `node /app/server.js`.
- **Base de datos (`db`)**: imagen propia construida desde `docker/postgres/Dockerfile` (`postgres:16-alpine` con `docker/postgres/init.prod.sql` copiado en `/docker-entrypoint-initdb.d/`), en red interna privada (sin puertos expuestos al host), con límite de `512m` y volumen persistente `clinica_chang_pgdata`. Sobre un volumen vacío, el script crea las extensiones `pg_trgm` y `pgcrypto` y el rol `clinica_chang_owner`.
- **Sin *bind mounts* de archivos del repositorio**: el *build pack* Docker Compose de Coolify solo descarga el `docker-compose.coolify.yml` y los contextos de `build:`; no copia al servidor el origen de un *bind mount* (`./ruta:/destino`), así que Docker crea en su lugar un **directorio vacío**. El 2026-12-11 eso dejó `init.prod.sql` como directorio, `initdb` falló (`could not read from input file: Is a directory`) y los roles no se crearon. Todo archivo que un servicio necesite va dentro de su imagen; `scripts/coolify-compose.test.ts` falla si el compose vuelve a montar una ruta relativa.
- **Adjuntos clínicos**: Volumen persistente `clinica_chang_attachments` montado en `/app/storage/attachments`.
- **Healthcheck**: `GET /api/health` en `http://127.0.0.1:3000/api/health`.

---

## 2. Conectar el Repositorio en Coolify (Docker Compose)

1. Accede al panel de Coolify en tu VPS (`srv1936221.hstgr.cloud`).
2. Crea un proyecto (por ejemplo, `Clinica Chang`) y selecciona el entorno `production`.
3. Haz clic en **+ Add New Resource** → **Git Repository** (GitHub App o Deploy Key privada).
4. Selecciona el repositorio `clinica-chang` y la rama `production` (se despliega mezclando `develop` en `production`).
5. En **Build Pack**, elige **Docker Compose**.
6. En **Docker Compose Location**, indica:
   ```text
   /docker-compose.coolify.yml
   ```
7. Verifica que Coolify detecte los dos servicios: `app` y `db`.

> **Nota sobre KVM 1 (4 GB RAM):** Durante el primer `docker build`, Next.js compila el proyecto en memoria. Si compartes el VPS con otro proyecto activo, asegúrate de tener al menos **2 GB de swap** configurados en el VPS para evitar errores OOM durante builds simultáneos.

---

## 3. Variables de Entorno Obligatorias

En Coolify, abre la pestaña **Environment Variables** del recurso y configura las siguientes variables (marca como secretas las contraseñas y claves criptográficas):

### Generación de secretos (ejecutar en tu máquina local o terminal segura)

```bash
# Clave AES-256-GCM para cifrado de notas de psicología (64 caracteres hex = 32 bytes)
openssl rand -hex 32

# Contraseñas de PostgreSQL: ejecutar tres veces, una para POSTGRES_PASSWORD, otra para
# OWNER_DB_PASSWORD y otra para APP_DB_PASSWORD (usar hex: los caracteres / y # de base64
# rompen las URL de conexión)
openssl rand -hex 32
```

### Tabla de variables

| Variable | Obligatoria | Ejemplo / Valor recomendado | Descripción |
| :--- | :---: | :--- | :--- |
| `POSTGRES_USER` | Sí | `clinica_chang` | Superusuario de PostgreSQL: solo inicializa el servidor y hace los respaldos |
| `POSTGRES_PASSWORD` | Sí | `<generada con openssl>` | Contraseña fuerte del superusuario |
| `OWNER_DB_PASSWORD` | Sí | `<generada con openssl, distinta>` | Contraseña del rol propietario del esquema `clinica_chang_owner`, con el que corren las migraciones, el bootstrap y las CLI de operador (ver «Rol propietario del esquema») |
| `APP_DB_PASSWORD` | Sí | `<generada con openssl, distinta>` | Contraseña del rol restringido `clinica_chang_app` con el que corre la aplicación (sujeto a RLS) |
| `POSTGRES_DB` | Sí | `clinica_chang` | Nombre de la base de datos |
| `PSYCHOLOGY_ENCRYPTION_KEY` | Sí | `<64-char hex de openssl rand -hex 32>` | Clave maestra para cifrar notas de psicología (obligatoria en producción; falla en modo fail-closed si falta) |
| `MFA_ENCRYPTION_KEY` | Sí | `<64-char hex de openssl rand -hex 32, distinta>` | Cifra en reposo los secretos TOTP de la verificación en dos pasos (obligatoria en producción; el arranque falla si falta) |
| `BACKUP_REMOTE` | Recomendada | `offsite:mi-bucket/clinica` | Destino rclone para la réplica off-site cifrada (vacío = solo local) |
| `BACKUP_PASSPHRASE` | Con `BACKUP_REMOTE` | `<openssl rand -hex 32>` | Frase de cifrado de las copias externas; guardar fuera del VPS |
| `RCLONE_CONFIG_OFFSITE_ENDPOINT` | Con R2/S3 | `https://<cuenta>.r2.cloudflarestorage.com` | Endpoint del almacenamiento |
| `RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` | Con R2/S3 | `<credenciales del bucket>` | Credenciales con permiso solo sobre ese bucket |
| `RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET` | Opcional | `true` (por defecto) | rclone no intenta crear el bucket antes de subir: las credenciales limitadas a un bucket no tienen ese permiso (sin esto, 403 en cada copia; visto el 2026-12-13) |
| `RECONCILE_ORPHANS_APPLY` | No | `false` (por defecto) | Controla la reconciliación diaria de objetos huérfanos (documentos y adjuntos) en el servicio `backup`. Por defecto (`false`) solo emite un informe en los logs; con `true` borra los objetos huérfanos con más de 60 minutos justo después de cada respaldo correcto |
| `CANONICAL_HOST` | Recomendada | `app.curadesk.com.br` | Único host en el que responde la plataforma (sin `https://`, puerto ni barra). Cualquier otro host que Coolify enrute al contenedor recibe un `308` al mismo path y query en `https://<CANONICAL_HOST>`, salvo `/api/health`. Vacío: no redirige (ver sección 4) |
| `PLATFORM_PRIVACY_EMAIL` | No | `privacidade@curadesk.com.br` (por defecto) | Contacto de privacidad de la plataforma como operadora, mostrado en `/privacidade`. El buzón debe existir y leerse |
| `PSYCHOLOGY_ENCRYPTION_KEY_ID` / `PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS` | No | `env-v2` / `env-v1:<clave anterior>` | Solo para rotar la clave de psicología |
| `APP_TIMEZONE` | No | `America/Bahia` | Zona horaria clínica para UI y PDFs (la DB usa UTC) |
| `BOOTSTRAP_ADMIN_EMAIL` | Con `BOOTSTRAP_ADMIN_PASSWORD` | `admin@ejemplo.com.br` | Correo del administrador inicial de la clínica nº 1 creado por `docker/bootstrap.mjs`. Debe ser el e-mail completo: no hay dominio por defecto y un nombre sin `@` detiene el arranque |
| `BOOTSTRAP_ADMIN_NAME` | Con `BOOTSTRAP_ADMIN_PASSWORD` | `Nome Sobrenome` | Nombre completo del administrador inicial |
| `BOOTSTRAP_ADMIN_CRM` | Con `BOOTSTRAP_ADMIN_PASSWORD` | `12345` | CRM (BA) del administrador inicial, que también es médico |
| `BOOTSTRAP_ADMIN_SIGNATURE_TITLE` | No | `Dra. Nome Sobrenome` | Firma impresa en los PDF; por defecto, el nombre |
| `BOOTSTRAP_ADMIN_PASSWORD` | Recomendada (1er despliegue) | `<mínimo 10 caracteres>` | Contraseña inicial para crear el usuario administrador con perfiles `ADMIN` + `DOCTOR` en la clínica nº 1 si aún no existe ningún administrador (idempotente; nunca se imprime en logs). Sin el correo, el nombre y el CRM el bootstrap falla |

> Los datos de la clínica (nombre, CNPJ, CNES, dirección, teléfono, correo) y las banderas opcionales de privacidad LGPD (nombres completos en la TV de recepción y dictado por voz en el atendimento, ambas en `false` por defecto) ya no son variables de entorno: viven en la tabla `clinics` y se editan por clínica en Configurações con auditoría. Las antiguas `CLINIC_*`, `TV_SHOW_FULL_NAMES` y `VOICE_DICTATION_ENABLED` se ignoran.

> `docker-compose.coolify.yml` construye dos conexiones al host interno `db:5432`: `MIGRATION_DATABASE_URL` (rol `clinica_chang_owner`: migraciones, bootstrap y las CLI de operador de la sección 6) y `DATABASE_URL` (rol `clinica_chang_app`). El arranque elimina las credenciales del propietario antes de iniciar el servidor web. El contenedor `app` nunca recibe las credenciales del superusuario.
>
> **Guarda del rol de la base de datos (fail-closed).** El aislamiento entre clínicas depende de la RLS, que un superusuario o un rol con `BYPASSRLS` se saltan. Por eso, al arrancar, el servidor comprueba el rol efectivo de `DATABASE_URL` (`current_user`, que ya refleja un `SET ROLE` o `-c role=`) en `pg_roles`: si es superusuario o tiene `BYPASSRLS` —también el propietario dedicado de las migraciones—, el servidor **no arranca** y muestra el error en los logs. No hay variable para saltarse la guarda. `/api/health` repite la comprobación en cada llamada y responde `503` si `database.rlsEnforced` es `false`. La respuesta es pública, así que no nombra el rol: el rol que se salta la RLS queda en el log del servidor.
>
> **Desarrollo local.** `pnpm dev` conecta igual que producción y E2E, con el rol `clinica_chang_app`. El `.env.example` lo hace iniciando sesión con el propietario local y cambiando de rol al conectar (`DATABASE_URL=...clinica_chang_dev?options=-c%20role%3Dclinica_chang_app`). `pnpm db:migrate` y `pnpm db:seed` usan `MIGRATION_DATABASE_URL`, la URL del propietario sin `options` (las CLI `pnpm clinic:*` también, pero hay que exportarla en la shell, porque no leen el `.env`). Un `.env` anterior, con `DATABASE_URL` apuntando al propietario, hace que `pnpm dev` se niegue a arrancar: hay que copiar esas dos líneas del `.env.example`. `DATABASE_URL_TEST` sigue siendo la URL del propietario, porque los tests migran y crean fixtures.
>
> **Respaldo de `PSYCHOLOGY_ENCRYPTION_KEY`:** Guarda una copia offline cifrada (por ejemplo, en un gestor de contraseñas institucional). Si se pierde esta clave, las notas de psicología cifradas no podrán descifrarse.
>
> **Respaldo de `MFA_ENCRYPTION_KEY`:** Guárdala junto a la anterior. Si se pierde o se cambia, ningún secreto TOTP podrá descifrarse y nadie con MFA podrá entrar: habría que reiniciar la MFA por SQL (`UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL, mfa_last_used_step = NULL` y borrar `user_mfa_recovery_codes`) y volver a configurarla. Todavía no admite rotación.
>
> **MFA en el primer acceso:** `ADMIN`, `PSYCHOLOGIST` y `DOCTOR` deben configurar un aplicativo autenticador (TOTP) en su primer login, después del cambio de contraseña obligatorio. El administrador inicial lo hará al entrar por primera vez.
>
> **"Lembrar este dispositivo por 30 dias" (auth/01, migración `0065`):** en la pantalla del código, una casilla desmarcada por defecto. Si se marca y el código (TOTP o de recuperación) es válido, ese navegador recibe la cookie `HttpOnly` `__Host-cc_mfa_device` (`Secure`, `SameSite=Lax`, `Path=/`; en desarrollo sin HTTPS se llama `cc_mfa_device`) y durante 30 días el login solo pide la contraseña. La expiración es absoluta: usar el dispositivo no la renueva. En `user_remembered_devices` se guarda solo el SHA-256 del token, ligado a la cuenta, con una etiqueta derivada del user-agent ("Chrome no Windows"), la fecha de creación y el último uso; nunca la IP. Un trigger sobre `users` borra todos los dispositivos de la cuenta cuando cambia su contraseña (propia, temporal de la ADMIN o `update-account --reset-password`), su correo (`update-account --new-email`) o su secreto MFA (reinicio desde el panel o `clinic-admin reset-mfa`), o cuando se desactiva; reactivarla no los recupera. El login con un dispositivo recordado sigue sujeto a los limitadores de intentos por IP y por cuenta. En "Verificação em duas etapas" el usuario ve sus dispositivos y puede usar "Esquecer" en cada uno o "Esquecer todos os dispositivos". Auditoría (eventos de plataforma, solo ids): `MFA_DEVICE_REMEMBERED`, `MFA_REMEMBERED_DEVICE_USED` y `MFA_REMEMBERED_DEVICE_FORGOTTEN`. Despliegue: nada que hacer; la migración crea una tabla vacía.
>
> **Seguridad de `BOOTSTRAP_ADMIN_PASSWORD`:** Una vez completado el primer arranque y verificado el acceso con `adalfa`, puedes eliminar `BOOTSTRAP_ADMIN_PASSWORD` de Coolify (el script es idempotente y nunca sobrescribe usuarios existentes). Mientras siga definida, el bootstrap valida en cada arranque `BOOTSTRAP_ADMIN_EMAIL`, `_NAME` y `_CRM` aunque la administradora ya exista, y el contenedor no arranca si falta alguna.

### Rol propietario del esquema (`clinica_chang_owner`)

Desde el *contract* de la spec 02, las tablas de clínica tienen `FORCE ROW LEVEL SECURITY`. Las funciones `SECURITY DEFINER` (los localizadores de tokens públicos, `list_user_clinics`, `psychology_record_ownership`…) corren con los derechos de su propietario, y solo ven filas de clínica si ese propietario tiene `BYPASSRLS`. Por eso el esquema pertenece a un rol dedicado:

- `clinica_chang_owner`: **no es superusuario**, tiene `BYPASSRLS` y `CREATEROLE` (crea y administra `clinica_chang_app`, y le asigna la contraseña en cada despliegue). Es propietario de la base, del esquema y de todas las tablas y funciones, porque las migraciones corren con él.
- `docker/migrate.mjs` se niega a migrar si `MIGRATION_DATABASE_URL` entra como superusuario o como un rol sin `BYPASSRLS`.
- El test `src/db/__tests__/migration-owner.ddl.test.ts` falla si alguna función `SECURITY DEFINER` pertenece a un rol sin `BYPASSRLS` o a un superusuario.

**Instancia nueva** (volumen de datos vacío): `docker/postgres/init.prod.sql`, incluido en la imagen de `db` (`docker/postgres/Dockerfile`), crea el rol con `OWNER_DB_PASSWORD` y le da la base. No hace falta nada más. El script solo corre la primera vez que arranca un volumen vacío: si esa primera inicialización falló (por ejemplo, con el *bind mount* anterior al 2026-12-11), el volumen queda inicializado sin `clinica_chang_owner` y las migraciones fallan con `password authentication failed for user "clinica_chang_owner"`. En una instancia **sin datos**, borra el volumen `clinica_chang_pgdata` del recurso y vuelve a desplegar.

**Instancia ya desplegada** (creada antes de este cambio, con las tablas del superusuario): hay que hacer estos pasos **una sola vez y antes de desplegar** la versión que usa `clinica_chang_owner`. Si se despliega antes, la migración falla al conectar y Coolify mantiene el contenedor anterior.

1. Haz un respaldo (sección 5) y comprueba que existe.
2. Genera la contraseña con `openssl rand -hex 32` y guárdala en Coolify como `OWNER_DB_PASSWORD`, sin desplegar todavía.
3. Desde una copia del repositorio en la versión que vas a desplegar, ejecuta el script de adopción como superusuario. Es idempotente y no toca datos: crea el rol (sin contraseña), le pasa la propiedad de la base, de los esquemas `public` y `drizzle`, de las tablas, secuencias, funciones y tipos, y le traslada los *default privileges* del superusuario:
   ```bash
   docker exec -i <contenedor-db> sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
     < docker/postgres/adopt-owner-role.sql
   ```
4. Asigna al rol la contraseña del paso 2. `\password` la pide por teclado, así que no queda en el historial:
   ```bash
   docker exec -it <contenedor-db> sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "ALTER ROLE clinica_chang_owner LOGIN" -c "\password clinica_chang_owner"'
   ```
5. Despliega. En los logs de `app` deben aparecer las líneas `[migrate]` de la sección 6, sin el error «MIGRATION_DATABASE_URL must log in as the schema owner role».
6. Comprueba que ninguna función `SECURITY DEFINER` quedó en manos de otro rol. Abre `psql` con `docker exec -it <contenedor-db> sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` y ejecuta esta consulta, que debe devolver cero filas:
   ```sql
   SELECT p.oid::regprocedure, pg_get_userbyid(p.proowner)
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prosecdef
     AND pg_get_userbyid(p.proowner) <> 'clinica_chang_owner';
   ```
7. Ten en cuenta cómo queda la auditoría anterior. La migración `0019` añadió `audit_logs.clinic_id` y asignó **todas** las filas que ya existían a la clínica nº 1, también los eventos de cuenta (login, logout, MFA, cambio de contraseña), que desde la spec 02 son de plataforma y se guardan con `clinic_id` nulo. Por eso, en la consola de auditoría de la clínica nº 1 aparecen los eventos de cuenta anteriores al despliegue y no los posteriores. Es correcto mientras la instancia solo tenía esa clínica, porque eran de sus propios usuarios. Las filas de auditoría son inmutables y la migración ya está aplicada, así que no se corrigen: si un informe necesita separar unos de otros, filtra por fecha de despliegue.

---

## 4. Dominio y HTTPS Automático (Let's Encrypt + Traefik)

1. En tu proveedor DNS, crea un registro **A** apuntando tu dominio (por ejemplo, `clinicachang.cloud`) a la IP pública de `srv1936221.hstgr.cloud`.
2. En Coolify, dentro de la configuración del servicio `app`, asigna el dominio con el prefijo `https://` y el puerto interno `3000`:
   ```text
   https://clinicachang.cloud:3000
   ```
3. Activa **Force HTTPS** (redirección HTTP → HTTPS). Traefik gestionará y renovará automáticamente el certificado Let's Encrypt.
4. **Dominio canónico.** La plataforma vive en `https://app.curadesk.com.br`. Coolify enruta también `curadesk.com.br`, `www.curadesk.com.br` y `clinicachang.cloud` al servicio `app` (todos en la lista de dominios del paso 2, para que Traefik emita sus certificados). Con `CANONICAL_HOST=app.curadesk.com.br`, el middleware responde `308` desde cualquier otro host a `https://app.curadesk.com.br<path><query>`: los enlaces ya emitidos con `clinicachang.cloud` (verificación pública de documentos, cadastro, termos, painel de TV) siguen funcionando, y el `308` conserva el método y el cuerpo. `/api/health` nunca redirige, porque el healthcheck del contenedor llama a `127.0.0.1`. Las cookies son de cada host: las sesiones abiertas y las TV emparejadas en `clinicachang.cloud` deben iniciar sesión o emparejarse de nuevo en el dominio canónico. Cuando exista la landing comercial en `curadesk.com.br`, basta con quitar ese host (y `www`) de los dominios del servicio `app` en Coolify y asignarlos al proyecto de la landing.
5. **Compatibilidad con SSE (Cola en Tiempo Real):** Traefik en Coolify transmite Server-Sent Events (`/api/v1/encounters/stream`) sin buffering de respuesta de forma nativa. Si utilizas un proxy adicional delante (como Cloudflare), desactiva el buffering/caché en `/api/v1/encounters/stream` o usa modo *DNS only* para evitar cortes de conexión.

---

## 5. Respaldos Diarios de PostgreSQL y Retención CFM (20 Años)

La normativa brasileña (**CFM Resolução nº 1.821/2007** y **Lei nº 13.787/2018**) exige una retención mínima de **20 años** para prontuarios médicos electrónicos.

### Respaldo local automático (servicio `backup`)

`docker-compose.coolify.yml` incluye un servicio `backup` que genera cada 24 h un `pg_dump` (formato custom) y un `tar.gz` de los adjuntos en el volumen `clinica_chang_backups`, con retención de `BACKUP_RETENTION_DAYS` (30 por defecto). **Estas copias viven en el mismo VPS: no protegen ante la pérdida del servidor.** La réplica off-site (sección B) es obligatoria antes de cargar pacientes reales.

El procedimiento completo y probado (copia al equipo local, restauración con propietarios, comprobaciones y login) está en el [runbook de restauración](./13-runbook-restauracion-respaldos.md). Las copias anteriores a la migración `0068` no se restauran con `pg_restore` directo; el runbook explica la reescritura que necesitan.

Restauración (probarla en una base vacía antes de salir a producción):

```bash
# dentro del contenedor backup
createdb clinica_chang_restore
pg_restore --no-owner --dbname=clinica_chang_restore /backups/db-<fecha>.dump
# adjuntos: extraer attachments-<fecha>.tar.gz sobre el volumen clinica_chang_attachments
```

En un **servidor nuevo**, el rol de la aplicación debe existir antes de restaurar (`createdb` + `psql -c "CREATE ROLE clinica_chang_app"`); el siguiente despliegue le asigna la contraseña. Como `pg_restore --no-owner` deja los objetos restaurados en manos del superusuario, después de restaurar ejecuta `docker/postgres/adopt-owner-role.sql` sobre esa base y asigna la contraseña de `clinica_chang_owner` (pasos 3 y 4 de «Rol propietario del esquema»).

### Estado de las copias y avisos (ticket 10/03)

Tras cada ejecución, `docker/backup.sh` reescribe `status.json` (de forma atómica, `644`) en el volumen `clinica_chang_backup_status`, montado en `/status` del servicio `backup` y **de solo lectura** en `/app/storage/backup-status` de `app`. Ese volumen contiene solo ese archivo, nunca copias, así que la app no gana acceso a los volcados ni necesita un rol de base de datos más:

```json
{"lastRunAt":"2026-12-13T04:15:11Z","lastRunOk":true,"lastSuccessAt":"2026-12-13T04:15:11Z","lastSuccessBytes":175348,"remoteEnabled":false}
```

`lastSuccessAt` y `lastSuccessBytes` se conservan de la ejecución anterior cuando una falla (también tras reiniciar el contenedor); `remoteEnabled` indica si `BACKUP_REMOTE` está definido. La app lo lee así:

- `GET /api/health` (público) añade `"backup":{"status":"ok|stale|failed|unknown","lastSuccessAgeHours":<horas enteras o null>}`. `stale`: la última copia correcta tiene más de 26 h; `failed`: la última ejecución falló; `unknown`: no hay `status.json` o no tiene el formato esperado. **El código HTTP no cambia por la copia**: el *healthcheck* del contenedor solo mira la base de datos y no reinicia la app por esto. Ni rutas, ni tamaños, ni la configuración externa salen en la respuesta pública.
- **Administração › Visão geral** (solo ADMIN) muestra un aviso discreto con la fecha, la antigüedad y el tamaño de la última copia correcta cuando está atrasada, falló, no hay registro o no hay copia externa («As cópias de segurança ficam só neste servidor»).

Fuera de Docker, `BACKUP_STATUS_FILE` cambia la ruta que lee la app (por defecto `storage/backup-status/status.json` bajo el directorio de trabajo).

**Nota de despliegue (10/03).** El primer despliegue con este cambio crea el volumen `clinica_chang_backup_status` (Coolify lo nombra `<uuid>_clinica-chang-backup-status`) y lo monta en `app` y `backup`; no hay variables nuevas ni hay que tocar nada a mano. Comprobación: tras el arranque, `curl -fsS https://clinicachang.cloud/api/health` debe mostrar `"backup":{"status":"ok",...}` en cuanto termine la primera copia (hasta entonces, `unknown`). Mientras `BACKUP_REMOTE` siga vacío, Administração mostrará el aviso de copias solo locales: es lo esperado.

### Réplica off-site cifrada (obligatoria antes de cargar pacientes reales)

Las copias locales no protegen ante la pérdida del VPS. Con `BACKUP_REMOTE` definido, el servicio `backup` cifra cada copia con GPG (AES-256, `BACKUP_PASSPHRASE`) y la sube con `rclone`:

1. Crea un bucket privado en Cloudflare R2 (o S3) y credenciales limitadas a ese bucket.
2. Define en Coolify `BACKUP_REMOTE=offsite:<bucket>/clinica`, `BACKUP_PASSPHRASE` y las variables `RCLONE_CONFIG_OFFSITE_*` (para S3 de AWS, además `RCLONE_CONFIG_OFFSITE_PROVIDER=AWS`).
3. Comprueba en los logs de `backup` el mensaje `completed (local and off-site)`.
4. Guarda `BACKUP_PASSPHRASE` y `PSYCHOLOGY_ENCRYPTION_KEY` fuera del servidor (gestor de contraseñas). Sin ellas las copias no sirven.
5. La retención de 20 años se configura en el bucket (versionado y sin borrado automático): `BACKUP_RETENTION_DAYS` solo afecta a las copias locales.

Descifrado y restauración de una copia externa, al menos una vez por trimestre:

```bash
gpg --decrypt --output db.dump db-<fecha>.dump.gpg
pg_restore --no-owner --dbname=clinica_chang_restore db.dump
```

---

## 6. Despliegue Inicial y Verificación

1. Haz clic en **Deploy** en Coolify y revisa los logs de construcción y arranque.
2. En los logs de `app`, verifica la secuencia:
   ```text
   [migrate] Applying Drizzle migrations from /app/drizzle...
   [migrate] Database migrations applied successfully.
   [migrate] Application database role is ready.
   [bootstrap] Synced CID-10 catalog (14235 codes): ... inserted, ... updated, 0 deactivated.
   [bootstrap] Synced CIAP-2 catalog (151 codes): ... inserted.
   [bootstrap] Synced observation codes catalog (... codes in catalog).
   [bootstrap] Initial admin user created successfully.
   [bootstrap] Production bootstrap completed.
   ```
   En una instancia que ya tiene administradora, la penúltima línea es `An administrator already exists; skipping initial admin bootstrap.`
3. Comprueba el endpoint de salud:
   ```bash
   curl -fsS https://clinicachang.cloud/api/health
   ```
   Debe devolver HTTP `200` con `{"status":"ok","service":"clinica-chang","database":{"rlsEnforced":true},"backup":{...},"storage":{"status":"ok","freeBytes":...,"totalBytes":...},...}` (la respuesta es pública y no nombra el rol ni rutas del servidor; `backup` se explica en la sección 5 y `storage` informa del espacio libre del volumen de datos sin alterar el código HTTP). Un `503` con `"rlsEnforced":false` indica que `DATABASE_URL` apunta a un rol que se salta la RLS.
4. Inicia sesión en `https://clinicachang.cloud/login` con el e-mail completo `adalfa@clinicachang.cloud` (el login ya no acepta un nombre de usuario sin dominio) y la contraseña definida en `BOOTSTRAP_ADMIN_PASSWORD`, y crea el resto de los usuarios (secretarias, médicos, psicólogos) desde el panel administrativo.
5. **Configura el horario de atención de cada profesional real** (Agenda → "Horários") antes de agendar. No hay horario por defecto: un profesional sin horario no tiene disponibilidad, la grilla muestra "Agenda não configurada" y una cita normal fuera del horario se rechaza ("Fora do horário de atendimento do profissional"). Solo el encaixe puede agendarse fuera del horario; los bloqueos de calendario y las salas ocupadas por otro profesional se respetan siempre.

### Mantenimiento de los PDF de documentos emitidos

La imagen incluye una CLI compilada, sin `tsx` ni código fuente: `/app/docker/documents-maintenance.cjs`. Se ejecuta dentro del contenedor `app` en marcha, con su `DATABASE_URL` (rol restringido de la aplicación) y el volumen `clinica_chang_documents`. Corre como el usuario `nextjs`, así que los archivos nuevos conservan el propietario correcto. Solo imprime contadores, claves opacas e IDs técnicos (sin PHI).

En Coolify, abre **Terminal** en el servicio `app`, o desde el VPS localiza el contenedor con `docker ps --filter name=app`:

```bash
# Cada comando exige elegir la clínica: --clinic <uuid> (una) o --all-clinics (todas, listadas
# con las credenciales del propietario, MIGRATION_DATABASE_URL). Sin ninguna de las dos, o con
# las dos, imprime el uso y termina con 2. `clinic-admin list` muestra el uuid de cada clínica.

# Backfill de los documentos emitidos antes del almacenamiento inmutable (ticket 02).
# Idempotente: una segunda ejecución debe imprimir "0 archived, 0 failed".
# Solo la clínica nº 1 tiene documentos anteriores al almacenamiento inmutable.
docker exec <contenedor-app> node /app/docker/documents-maintenance.cjs backfill-pdfs \
  --clinic 00000000-0000-7000-8000-000000000001

# Reintentar solo los documentos que una ejecución anterior listó como "failed".
docker exec <contenedor-app> node /app/docker/documents-maintenance.cjs backfill-pdfs \
  --clinic <uuid> --document-id <uuid> --document-id <uuid>

# Reconciliación de objetos huérfanos: sin --apply solo los lista y no borra nada.
docker exec <contenedor-app> node /app/docker/documents-maintenance.cjs reconcile-orphans --all-clinics

# Borrado de los huérfanos listados (cada uno queda auditado en su clínica).
docker exec <contenedor-app> node /app/docker/documents-maintenance.cjs reconcile-orphans --all-clinics --apply
```

- **Backfill.** Cada documento sin archivo se renderiza una vez con los datos actuales de la clínica y del paciente, y se guarda como `LEGACY_REGENERATED_PDF` con la auditoría `DOCUMENT_PDF_BACKFILLED`. Ese PDF no coincide con el `pdf_sha256` original. El código de salida es `1` si algún documento falla; los demás se archivan igualmente.
- **Huérfanos.** Son objetos del almacén sin fila en `clinical_document_files` (documentos) ni en `attachments` (adjuntos, incluidos archivos `*.partial` dejados por una caída a mitad de escritura), porque la transacción falló después de escribirlos. Cada objeto se juzga en la clínica que nombra su clave (`clinics/<clinicId>/documents/…` o `clinics/<clinicId>/<categoria>/…`; las claves sin prefijo son de la clínica nº 1), así que una fila de una clínica nunca protege ni condena un objeto de otra. La reconciliación nunca toca un objeto referenciado.
  Tampoco informa de objetos con menos de 60 minutos, cuya emisión o subida podría seguir en curso (`--min-age-minutes <n>` cambia ese margen). Antes de `--apply`, confirma que hay un respaldo reciente que incluya los volúmenes de documentos y adjuntos. Con `--clinic` solo se juzgan los objetos de esa clínica. Con `--all-clinics`, los objetos cuya clave nombra una clínica que no existe se cuentan aparte ("object(s) of unlisted clinics left untouched") y nunca se borran. Cada borrado queda auditado en su clínica (`DOCUMENT_ORPHAN_OBJECT_DELETED` o `ATTACHMENT_ORPHAN_OBJECT_DELETED`).
- **Reconciliación diaria programada (servicio `backup`).** El contenedor `backup` empaqueta `/usr/local/lib/documents-maintenance.cjs` y ejecuta `reconcile-orphans --all-clinics` una vez al día, justo **después** de que termine el respaldo diario de la base, los adjuntos y los documentos. Así siempre existe un respaldo recién tomado antes de cualquier limpieza, y un fallo de reconciliación queda registrado (`[reconcile] FAILED`) sin afectar al estado del respaldo en `status.json`.
  - **Modo informe por defecto (`RECONCILE_ORPHANS_APPLY=false`):** lista los objetos huérfanos en los logs del servicio `backup` sin borrar nada.
  - **Borrado automático opcional (`RECONCILE_ORPHANS_APPLY=true`):** añade `--apply` para borrar los huérfanos reportados (solo si la variable vale exactamente `true`).
  - **Ejecución bajo demanda en el contenedor `backup`:** `docker exec <contenedor-backup> /usr/local/bin/backup.sh --reconcile-only`.
- **Códigos de salida.** `0` correcto, `1` fallo (de algún documento o de configuración), `2` comando u opción inválidos (imprime el uso).

### Alta, suspensión y miembros de clínicas (operador)

No hay panel web de plataforma: es la superficie más privilegiada del sistema, porque cruza clínicas. Las clínicas se gestionan con la CLI compilada `/app/docker/clinic-admin.cjs`, que usa las credenciales del propietario (`MIGRATION_DATABASE_URL`). El servidor web nunca las tiene, porque el entrypoint las elimina antes de arrancarlo, pero las sesiones de `docker exec` en el contenedor sí las reciben. En local, los mismos comandos son `pnpm clinic:create`, `pnpm clinic:add-member`, `pnpm clinic:suspend`, `pnpm clinic:reactivate`, `pnpm clinic:update-account`, `pnpm clinic:reset-mfa`, `pnpm clinic:list`, `pnpm clinic:export` y `pnpm clinic:delete`, con `MIGRATION_DATABASE_URL` exportada.

**Requisito previo: DPA firmado.** Cada clínica es controladora de los datos de sus pacientes (LGPD) y la plataforma es operadora. Antes de dar de alta una clínica nueva tiene que estar firmado su contrato de tratamiento de datos (DPA). Sin DPA firmado no se ejecuta `create`.

**Requisito técnico: contract aplicado.** `create` (y el resto de comandos que cambian clínicas) se niega a ejecutarse si la base no tiene aplicadas las migraciones del contract de multi-tenancy (0031/0032) y lo indica con un mensaje claro. Antes del contract, el código sin migrar podría mezclar los datos de las clínicas.

```bash
# 1. Alta: slug, nombres, CNPJ, CNES (7 dígitos) y prefijo de verificación único (2-4 letras),
#    más la primera ADMIN. Siembra las especialidades y salas de la plantilla de la clínica nº 1.
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs create \
  --slug clinica-exemplo --display-name "Clínica Exemplo" --legal-name "Clínica Exemplo Ltda" \
  --cnpj 11.444.777/0001-61 --cnes 1234567 --prefix EX \
  --admin-email admin@exemplo.com.br --admin-name "Nome Sobrenome"

# 2. Más miembros: emite un código de invitación (cuenta nueva o existente); --role se repite:
#    SECRETARY, DOCTOR, PSYCHOLOGIST, ADMIN. --name solo es obligatorio para un correo sin cuenta.
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs add-member \
  --clinic clinica-exemplo --email medica@exemplo.com.br --name "Dra. Nome" --role DOCTOR
#    Excepción de operador: vincula sin invitación y obliga a cambiar contraseña y MFA.
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs add-member \
  --clinic clinica-exemplo --email medica@exemplo.com.br --role DOCTOR --force-link

# 3. Suspensión y reactivación (--clinic acepta el slug o el uuid).
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs suspend --clinic clinica-exemplo
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs reactivate --clinic clinica-exemplo

# 4. Datos globales de una cuenta compartida entre clínicas (nombre, correo de acceso,
#    contraseña temporal).
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs update-account \
  --email medica@exemplo.com.br --name "Dra. Nome Correto" --reset-password
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs update-account \
  --email medica@exemplo.com.br --new-email dra.nome@exemplo.com.br

# 5. Reinicio de la verificación en dos etapas de una cuenta compartida entre clínicas.
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs reset-mfa --email medica@exemplo.com.br

# Lista de clínicas: uuid, slug y estado.
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs list

# 6. Exportación completa de una clínica (Cláusula 10 del DPA):
#    Vuelca todas las tablas de la clínica en JSONL, metadatos de miembros (sin hashes ni MFA),
#    archivos binarios referenciados (documentos PDF y anexos) y un manifest.json con SHA-256.
#    Por defecto, psychology_records y psychology_record_addendums salen SOLO cifrados.
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs export \
  --slug clinica-exemplo --out /tmp/export-clinica-exemplo
#    Opcional: paquete descifrado por separado estrictamente para un(a) psicólogo(a) CRP titular:
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs export \
  --slug clinica-exemplo --out /tmp/export-clinica-exemplo-psi \
  --decrypt-psychology-for <professional-uuid>

# 7. Eliminación verificable de una clínica YA SUSPENDIDA (Cláusula 10.2(c) del DPA):
#    Exige --confirm-slug idéntico a --slug y estado SUSPENDED. Purga las filas de PostgreSQL vía
#    purge_suspended_clinic(uuid), elimina los archivos binarios referenciados, registra el evento
#    de plataforma CLINIC_DELETED y escribe la declaración JSON firmada por SHA-256.
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs delete \
  --slug clinica-exemplo --confirm-slug clinica-exemplo \
  --certificate-out /tmp/declaracao-eliminacao-clinica-exemplo.json
```

- **Primera ADMIN.** Si el correo no tiene cuenta, se crea con una contraseña temporal que la CLI imprime **una sola vez**. Entrégala en persona: en el primer acceso la cuenta tiene que cambiarla (`must_change_password`) y activar la verificación en dos etapas. Si el correo ya tiene cuenta (por ejemplo, de otra clínica), solo se le añade la pertenencia, sin tocar su nombre ni su contraseña. Después, la ADMIN completa en Configurações la dirección y el teléfono de la clínica, y el perfil profesional de los médicos y psicólogas.
- **Rechazos.** Un slug o un prefijo de verificación que ya usa otra clínica se rechazan sin crear nada (código de salida `1`). Un dato inválido (CNPJ, CNES, prefijo, correo) imprime el campo y termina con `2`.
- **Miembros por invitación.** `add-member` no vincula ninguna cuenta: crea en la clínica una invitación pendiente con un código de un solo uso (72 h, guardado como hash) que la CLI imprime **una sola vez**, igual que "Adicionar membro" en el panel de la ADMIN. La persona inicia sesión con su propia cuenta y acepta el código en "Convites"; si la cuenta ya trabaja en otra clínica, al aceptar sustituye su contraseña y su segundo factor. Para un correo sin cuenta se crea la cuenta con una contraseña temporal, también impresa una sola vez. Un miembro actual se rechaza con código `1`. La ADMIN ve las invitaciones pendientes de su clínica (correo enmascarado, fecha y caducidad) en "Convites pendentes" y puede revocarlas.
- **`--force-link`.** Solo para casos excepcionales del operador (por ejemplo, alguien que no puede iniciar sesión para aceptar): vincula la cuenta de inmediato. Si la cuenta ya existía, recibe una contraseña temporal nueva (impresa una sola vez), pierde su segundo factor y sus códigos de recuperación, queda obligada a cambiar la contraseña y activar la MFA en el siguiente acceso, y se revocan todas sus sesiones, así que quien conociera sus credenciales en otra clínica ya no puede usarlas.
- **MFA de cuentas compartidas.** La ADMIN de una clínica solo puede redefinir la verificación en dos etapas de una cuenta que pertenece únicamente a su clínica; para una cuenta compartida el panel responde que lo haga el soporte. `reset-mfa` borra el segundo factor y los códigos de recuperación y revoca todas las sesiones de la cuenta.
- **Suspensión.** Mientras una clínica está suspendida, las sesiones de sus miembros se quedan sin clínica: la API responde `409` y las páginas llevan al selector de clínica. Sus enlaces públicos (pre-cadastro, TCLE, documentos compartidos) responden como inválidos y sus TV dejan de mostrar el panel. `reactivate` lo revierte sin que nadie tenga que volver a iniciar sesión ni emparejar las TV. Ningún dato se borra.
- **Cuentas compartidas.** La ADMIN de una clínica no puede cambiar el nombre ni la contraseña de una cuenta que también pertenece a otra clínica. El usuario cambia su contraseña en "Trocar senha"; para el nombre, o si olvidó la contraseña, se usa `update-account`. `--reset-password` imprime una contraseña temporal una sola vez y revoca todas las sesiones abiertas de la cuenta.
- **Cambio de correo.** Las cuentas son globales, así que su correo de acceso solo lo cambia la plataforma: `update-account --email <actual> --new-email <nuevo>`. El correo nuevo se normaliza (minúsculas, sin espacios) y se valida (un correo inválido termina con `2`). Si otra cuenta ya lo usa, incluso si lo toma a la vez que el cambio, se rechaza con código `1` sin cambiar nada. Como cambió el identificador de acceso, se revocan todas las sesiones abiertas de la cuenta, y sus invitaciones pendientes pasan al correo nuevo. La auditoría (`PLATFORM_ACCOUNT_UPDATED` con `emailChanged: true`) guarda solo el id de la cuenta, nunca los correos.
- **Exportación completa y segregación de psicología (`export`).** Pensada para la devolución de datos al fin del contrato (Cláusula 10.2(b) del DPA). Lee una instantánea `REPEATABLE READ` con `clinica_chang_owner` (`MIGRATION_DATABASE_URL`), escribe `clinic.json`, `members.json` (solo datos no sensibles: correo, nombre, roles y consejo; nunca `password_hash`, `mfa_secret_enc` ni códigos de recuperación), `tables/<tabla>.jsonl` para cada tabla de clínica y copia los archivos referenciados en `DOCUMENT_STORAGE_DIR` y `ATTACHMENT_STORAGE_DIR` validando que cada clave pertenezca a la clínica objetivo (incluidas las claves heredadas sin prefijo solo para la clínica nº 1). Por defecto, `psychology_records` y `psychology_record_addendums` permanecen cifrados (sobre AES-256-GCM + `encryption_key_id`) para que el operador nunca lea contenido psicológico. Con `--decrypt-psychology-for <professionalId>` (verificando pertenencia a esa clínica y consejo `CRP`), genera además `psychology/<professionalId>.json` descifrado estrictamente para ese(a) profesional. Escribe `manifest.json` (`schemaVersion: "1.0"`) con recuentos y `SHA-256` de cada archivo y registra el evento de plataforma `CLINIC_EXPORTED` (`clinic_id` nulo, sin PHI).
- **Eliminación verificable (`delete`).** Ejecuta la eliminación definitiva de una clínica ya suspendida (Cláusula 10.2(c) del DPA). Rechaza cualquier clínica `ACTIVE` o un `--confirm-slug` distinto a `--slug`. Antes de la purga recolecta y valida las claves de almacenamiento de la clínica; ejecuta `public.purge_suspended_clinic(uuid)` en una transacción (que elimina todas las filas de la clínica —incluidos prontuarios firmados, anexos, `audit_logs`, `data_subject_requests` y `patient_privacy_records`—, elimina cuentas huérfanas que no pertenecen a ninguna otra clínica con sus `user_terms_acceptances`, `user_remembered_devices` y `sessions`, y conserva intactas las demás clínicas y las cuentas compartidas); tras confirmar la transacción, borra del disco esos archivos exactos; registra el evento inmutable de plataforma `CLINIC_DELETED` (`clinic_id` nulo, sin PHI) y emite la declaración JSON en `--certificate-out` con recuentos, `auditEventId`, `certificateSha256` y nota en pt-BR sobre la expiración de copias de seguridad (Cláusula 10.3).
- **Auditoría.** Cada operación queda en `audit_logs` con una acción `PLATFORM_*` (`PLATFORM_CLINIC_CREATED`, `PLATFORM_CLINIC_MEMBER_INVITED`, `PLATFORM_CLINIC_MEMBER_FORCE_LINKED`, `PLATFORM_CLINIC_SUSPENDED`, `PLATFORM_CLINIC_REACTIVATED`) y el `clinic_id` de la clínica afectada, así que su ADMIN la ve en la consola de auditoría. `PLATFORM_ACCOUNT_MFA_RESET` se registra en cada una de las clínicas de la cuenta. `PLATFORM_ACCOUNT_UPDATED`, `CLINIC_EXPORTED` y `CLINIC_DELETED` son eventos de plataforma (`clinic_id` nulo), sin PHI.
- **Códigos de salida.** `0` correcto, `1` rechazado (contract no aplicado, duplicado, miembro actual, clínica o cuenta inexistente, cuenta sin clínica, falta `MIGRATION_DATABASE_URL`), `2` comando, opción o dato inválidos.
- **Clínica de ensayo.** `rehearsal-provision` (payload por la entrada estándar) y `rehearsal-teardown` solo actúan sobre "Clínica Ensaio CuraDesk" y sus cuatro cuentas de prueba; el procedimiento completo está en [docs/14](./14-ensayo-general.md).
- **Zona horaria.** Toda la lógica usa todavía `APP_TIMEZONE` (UTC−03), así que por ahora solo se dan de alta clínicas en UTC−03 (Bahía, São Paulo).

---

## 7. Checklist de Seguridad del VPS (`srv1936221.hstgr.cloud`)

- [ ] **Rotar la contraseña `root`** inmediatamente después de la configuración inicial en Hostinger.
- [ ] **Acceso SSH solo con llaves**: crear usuario administrativo no-root, copiar tu llave pública (`~/.ssh/authorized_keys`), y configurar en `/etc/ssh/sshd_config`:
  ```text
  PermitRootLogin no
  PasswordAuthentication no
  ```
  Luego reiniciar SSH (`sudo systemctl reload ssh`).
- [ ] **Firewall UFW activo**: permitir únicamente SSH (`22/tcp` o puerto personalizado), HTTP (`80/tcp`) y HTTPS (`443/tcp`); bloquear acceso externo directo a PostgreSQL (`5432`) y al puerto interno `3000`.
  ```bash
  sudo ufw default deny incoming
  sudo ufw default allow outgoing
  sudo ufw allow OpenSSH
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
  sudo ufw enable
  ```
- [ ] **Actualizaciones de seguridad automáticas**: habilitar `unattended-upgrades` en Ubuntu/Debian.
- [ ] **Proteger el panel de Coolify**: usar contraseña fuerte + 2FA y restringir acceso por dominio HTTPS (no dejar puertos de administración expuestos sin TLS).
- [ ] **Validar secretos**: confirmar que `.env` nunca se sube a Git y que `PSYCHOLOGY_ENCRYPTION_KEY`, `POSTGRES_PASSWORD`, `OWNER_DB_PASSWORD` y `APP_DB_PASSWORD` son exclusivos de producción.
