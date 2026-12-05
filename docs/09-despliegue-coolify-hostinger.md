# Guía de Despliegue en Producción — Hostinger VPS KVM 1 + Coolify

Esta guía describe cómo desplegar **Clínica Chang** en producción sobre **Hostinger VPS KVM 1** (`srv1936221.hstgr.cloud`, 4 GB RAM compartidos) utilizando **Coolify** y el stack optimizado de Docker (`Dockerfile` standalone + `docker-compose.coolify.yml`).

---

## 1. Arquitectura de Despliegue

- **Aplicación (`app`)**: Next.js 15 con `output: "standalone"` sobre `node:22-alpine`, ejecutándose como usuario no-root (`nextjs:nodejs`), con límite de memoria de `1g` (`mem_limit: 1g`).
- **Migraciones y bootstrap automáticos**: Al iniciar el contenedor, `docker/entrypoint.sh` ejecuta `node /app/docker/migrate.mjs` (usando `drizzle-orm/node-postgres/migrator`, sin `devDependencies`), luego `node /app/docker/bootstrap.mjs` (siembra idempotente de especialidades, salas, catálogos CID-10/CIAP-2 y usuario administrador inicial si se configuró `BOOTSTRAP_ADMIN_PASSWORD`) y finalmente levanta `node /app/server.js`.
- **Base de datos (`db`)**: `postgres:16-alpine` en red interna privada (sin puertos expuestos al host), con límite de `512m`, volumen persistente `clinica_chang_pgdata` e inicialización automática de las extensiones `pg_trgm` y `pgcrypto` (`docker/postgres/init.prod.sql`).
- **Adjuntos clínicos**: Volumen persistente `clinica_chang_attachments` montado en `/app/storage/attachments`.
- **Healthcheck**: `GET /api/health` en `http://127.0.0.1:3000/api/health`.

---

## 2. Conectar el Repositorio en Coolify (Docker Compose)

1. Accede al panel de Coolify en tu VPS (`srv1936221.hstgr.cloud`).
2. Crea un proyecto (por ejemplo, `Clinica Chang`) y selecciona el entorno `production`.
3. Haz clic en **+ Add New Resource** → **Git Repository** (GitHub App o Deploy Key privada).
4. Selecciona el repositorio `clinica-chang` y la rama `main`.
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

# Contraseña fuerte para PostgreSQL (usar hex: los caracteres / y # de base64 rompen DATABASE_URL)
openssl rand -hex 32
```

### Tabla de variables

| Variable | Obligatoria | Ejemplo / Valor recomendado | Descripción |
| :--- | :---: | :--- | :--- |
| `POSTGRES_USER` | Sí | `clinica_chang` | Usuario de PostgreSQL |
| `POSTGRES_PASSWORD` | Sí | `<generada con openssl>` | Contraseña fuerte de PostgreSQL |
| `POSTGRES_DB` | Sí | `clinica_chang` | Nombre de la base de datos |
| `PSYCHOLOGY_ENCRYPTION_KEY` | Sí | `<64-char hex de openssl rand -hex 32>` | Clave maestra para cifrar notas de psicología (obligatoria en producción; falla en modo fail-closed si falta) |
| `APP_TIMEZONE` | No | `America/Bahia` | Zona horaria clínica para UI y PDFs (la DB usa UTC) |
| `CLINIC_NAME` | No | `Clínica Chang` | Nombre institucional para encabezados y PDFs |
| `CLINIC_ADDRESS` | No | `Salvador - BA` | Dirección de la clínica |
| `CLINIC_PHONE` | No | `+55 71 99999-9999` | Teléfono de contacto |
| `CLINIC_CNPJ` | No | `00.000.000/0001-00` | CNPJ institucional |
| `CLINIC_CNES` | No | `0000000` | Código CNES (si aplica) |
| `BOOTSTRAP_ADMIN_EMAIL` | No | `adalfa@clinicachang.cloud` | Correo del usuario administrador inicial creado por `docker/bootstrap.mjs` (permite iniciar sesión con el usuario corto `adalfa` o el correo completo) |
| `BOOTSTRAP_ADMIN_NAME` | No | `Dra. Adalfa Chang` | Nombre completo del administrador inicial |
| `BOOTSTRAP_ADMIN_PASSWORD` | Recomendada (1er despliegue) | `<mínimo 10 caracteres>` | Contraseña inicial para crear el usuario administrador con perfiles `ADMIN` + `DOCTOR` si aún no existe (idempotente; nunca se imprime en logs) |

> `DATABASE_URL` se construye automáticamente dentro de `docker-compose.coolify.yml` usando `POSTGRES_USER`, `POSTGRES_PASSWORD` y `POSTGRES_DB` apuntando al host interno `db:5432`.
>
> **Respaldo de `PSYCHOLOGY_ENCRYPTION_KEY`:** Guarda una copia offline cifrada (por ejemplo, en un gestor de contraseñas institucional). Si se pierde esta clave, las notas de psicología cifradas no podrán descifrarse.
>
> **Seguridad de `BOOTSTRAP_ADMIN_PASSWORD`:** Una vez completado el primer arranque y verificado el acceso con `adalfa`, puedes eliminar `BOOTSTRAP_ADMIN_PASSWORD` de Coolify (el script es idempotente y nunca sobrescribe usuarios existentes).

---

## 4. Dominio y HTTPS Automático (Let's Encrypt + Traefik)

1. En tu proveedor DNS, crea un registro **A** apuntando tu dominio (por ejemplo, `clinicachang.cloud`) a la IP pública de `srv1936221.hstgr.cloud`.
2. En Coolify, dentro de la configuración del servicio `app`, asigna el dominio con el prefijo `https://` y el puerto interno `3000`:
   ```text
   https://clinicachang.cloud:3000
   ```
3. Activa **Force HTTPS** (redirección HTTP → HTTPS). Traefik gestionará y renovará automáticamente el certificado Let's Encrypt.
4. **Compatibilidad con SSE (Cola en Tiempo Real):** Traefik en Coolify transmite Server-Sent Events (`/api/v1/encounters/stream`) sin buffering de respuesta de forma nativa. Si utilizas un proxy adicional delante (como Cloudflare), desactiva el buffering/caché en `/api/v1/encounters/stream` o usa modo *DNS only* para evitar cortes de conexión.

---

## 5. Respaldos Diarios de PostgreSQL y Retención CFM (20 Años)

La normativa brasileña (**CFM Resolução nº 1.821/2007** y **Lei nº 13.787/2018**) exige una retención mínima de **20 años** para prontuarios médicos electrónicos.

### Respaldo local automático (servicio `backup`)

`docker-compose.coolify.yml` incluye un servicio `backup` que genera cada 24 h un `pg_dump` (formato custom) y un `tar.gz` de los adjuntos en el volumen `clinica_chang_backups`, con retención de `BACKUP_RETENTION_DAYS` (30 por defecto). **Estas copias viven en el mismo VPS: no protegen ante la pérdida del servidor.** La réplica off-site (sección B) es obligatoria antes de cargar pacientes reales.

Restauración (probarla en una base vacía antes de salir a producción):

```bash
# dentro del contenedor backup
createdb clinica_chang_restore
pg_restore --no-owner --dbname=clinica_chang_restore /backups/db-<fecha>.dump
# adjuntos: extraer attachments-<fecha>.tar.gz sobre el volumen clinica_chang_attachments
```

### A. Respaldo diario adicional en Coolify

1. En Coolify, abre el servicio de base de datos (`db`) o configura un **Scheduled Backup** asociado al contenedor PostgreSQL.
2. Configura una programación diaria fuera de horario clínico, por ejemplo `0 3 * * *` (03:00 UTC / 00:00 `America/Bahia`).
3. Habilita retención local (por ejemplo, últimos 14–30 días) para recuperación rápida ante incidentes.

### B. Respaldo off-site cifrado (S3 / Cloudflare R2) — Recomendado

Para cumplir con la retención de 20 años y proteger los datos ante fallos del VPS:

1. Crea un bucket privado en **Cloudflare R2** o **Amazon S3** con cifrado en reposo (SSE) y bloqueo de acceso público.
2. En Coolify, registra el bucket en **Storages → S3 Storages** y habilita **S3 Backup** en la tarea programada de PostgreSQL.
3. Programa también una sincronización diaria (por ejemplo, con `rclone` o `restic` cifrado) del volumen de adjuntos clínicos (`clinica_chang_attachments`) hacia el mismo almacenamiento off-site.
4. Verifica periódicamente (al menos una vez al trimestre) la restauración de un dump en un entorno de prueba.

---

## 6. Despliegue Inicial y Verificación

1. Haz clic en **Deploy** en Coolify y revisa los logs de construcción y arranque.
2. En los logs de `app`, verifica la secuencia:
   ```text
   [migrate] Applying Drizzle migrations from /app/drizzle...
   [migrate] Database migrations applied successfully.
   [bootstrap] Initial admin user created successfully (adalfa@clinicachang.cloud).
   [bootstrap] Production bootstrap completed.
   ```
3. Comprueba el endpoint de salud:
   ```bash
   curl -fsS https://clinicachang.cloud/api/health
   ```
   Debe devolver HTTP `200` con `{"status":"ok","service":"clinica-chang",...}`.
4. Inicia sesión en `https://clinicachang.cloud/login` con el usuario `adalfa` (o `adalfa@clinicachang.cloud`) y la contraseña definida en `BOOTSTRAP_ADMIN_PASSWORD`, y crea el resto de los usuarios (secretarias, médicos, psicólogos) desde el panel administrativo.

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
- [ ] **Validar secretos**: confirmar que `.env` nunca se sube a Git y que `PSYCHOLOGY_ENCRYPTION_KEY` y `POSTGRES_PASSWORD` son exclusivos de producción.
