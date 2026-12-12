# Runbook — Primer despliegue de `develop` en producción (Coolify / Hostinger)

Pasos ordenados y copiables para llevar a producción todo lo que hay en `develop` (specs 01–04 y tickets de entorno) sobre la instancia que hoy ejecuta `b9551a9` (rama `main` antigua, 2026-11-30, migraciones `0000`–`0006`). Complementa la [guía de despliegue](./09-despliegue-coolify-hostinger.md) y reúne en un solo orden lo que piden las *checklists* de la wiki ([spec 01](../wiki/decisions/spec-01-deploy-checklist.md), [spec 02](../wiki/decisions/spec-02-deploy-checklist.md), [spec 03](../wiki/decisions/spec-03-deploy-checklist.md), [spec 04](../wiki/decisions/spec-04-deploy-checklist.md)).

Lo ejecuta Alejandro: necesita SSH al VPS (`srv1936221.hstgr.cloud`), acceso al panel de Coolify y el gestor de contraseñas.

---

## 0. Qué cambia y cuánto dura

- **Esquema.** Se aplican de una vez las migraciones `0007`–`0064` (58). El migrador las ejecuta **en una sola transacción**: o se aplican todas o ninguna. En el ensayo tardaron unos segundos.
- **Roles de base de datos.** La aplicación deja de conectar como superusuario. Las migraciones y el bootstrap pasan a `clinica_chang_owner` (no superusuario, `BYPASSRLS`) y el servidor web a `clinica_chang_app` (sujeto a RLS). Hay que adoptar el rol propietario **antes** de desplegar (paso 4).
- **Imagen propia de `db`.** El servicio `db` ya no usa `image: postgres:16-alpine` con `init.prod.sql` montado desde el repositorio: se construye desde `docker/postgres/Dockerfile` (`postgres:16-alpine` con el script copiado dentro). Coolify **no puebla los *bind mounts***: solo descarga el compose y los contextos de `build:`, y en lugar de un archivo montado crea un directorio vacío (defecto del 2026-12-11: `initdb` falló con `Is a directory` y no se crearon los roles). En esta instancia el volumen `pgdata` ya tiene datos, así que el script no corre: el despliegue solo recrea el contenedor `db` con la imagen nueva (un reinicio breve de PostgreSQL dentro de la ventana de corte) y el rol propietario sigue saliendo del paso 4. Si en algún entorno sin datos un despliegue anterior ya falló así, borra su volumen `clinica_chang_pgdata` antes de volver a desplegar (ver la [guía, sección del rol propietario](./09-despliegue-coolify-hostinger.md)).
- **Variables nuevas obligatorias.** `OWNER_DB_PASSWORD`, `APP_DB_PASSWORD`, `MFA_ENCRYPTION_KEY`. Sin ellas Coolify no arranca el *stack* (`:?` en `docker-compose.coolify.yml`).
- **Despliegue con parada previa (stop-then-start).** El código viejo no funciona contra el esquema nuevo (`0014` borra `clinical_documents.pdf_storage_key`, `0031` borra `clinic_settings`, `0049` renombra `vital_sign_measurements` a `observations`) y `0038` copia los signos vitales de los registros firmados en el momento de migrar. **La app vieja debe estar parada antes de que arranque la nueva.**
- **Corte de servicio.** Desde que se para la app vieja (paso 3) hasta que la nueva responde `200` en `/api/health` (paso 8): el respaldo, la adopción del rol y la compilación de la imagen en el VPS (varios minutos en el KVM 1). Planifica una ventana de **45–60 minutos** fuera del horario de la clínica.
- **Reversibilidad.** Después de las migraciones no hay vuelta atrás del esquema: el único *rollback* es restaurar el respaldo del paso 3 (sección 11), perdiendo todo lo registrado después.

### Ensayo del 2026-12-11

Se ensayó en local con Docker: el *stack* de producción en `b9551a9` (mismo `docker-compose.coolify.yml`, superusuario en `DATABASE_URL`), datos creados con la semilla y con la API de la app vieja (pacientes, alergias, registros firmados con signos vitales, Alergología v1 con *prick test*, adendo, receta y atestado, adjunto, sesión de psicología cifrada, un borrador abierto y datos de la clínica guardados en Configurações), y luego exactamente los pasos de este documento. Resultado:

| Paso | Resultado |
|---|---|
| Respaldo `pg_dump` + adjuntos y restauración de prueba | OK |
| `adopt-owner-role.sql` con la app vieja en marcha (la app vieja siguió respondiendo) | OK |
| Parada de la app vieja, despliegue de `develop`: migraciones `0007`–`0062`, rol de la app, bootstrap | OK (63 migraciones; CID-10: 13 754 insertados, 256 actualizados; 150 códigos de observación; el administrador existente se respeta) |
| `/api/health` → `rlsEnforced: true`; servicio `backup` → `completed` | OK |
| Comprobaciones SQL (sección 9): funciones y tablas del propietario, signos vitales copiados a `observations` (6–7 por registro firmado), alergias `CONFIRMED`, clínica nº 1 creada desde Configurações | OK |
| *Backfill* de PDF (3 archivados, segunda ejecución 0) y *reconcile-orphans* (0 huérfanos) | OK |
| Login de la administradora con alta de MFA; psicóloga con MFA lee su sesión antigua cifrada | OK |
| Registros y adendo antiguos legibles; PDF antiguos (receta, atestado) y exportación integral | OK |
| Borrador abierto antes del despliegue: se completa y se firma | OK |
| Consulta nueva: check-in, Evolução con los signos vitales antiguos, valor de laboratorio desde la bandeja, receta en PDF, firma | OK |
| *Rollback*: restauración del respaldo y vuelta a la imagen `b9551a9` | OK |

**Segundo ensayo (mismo día, tras `0063`, `0064` y el ticket 21).** Repetido desde `b9551a9` con los mismos datos: se aplican las 65 migraciones (`0063` crea `payload_schemas` y sustituye la restricción `CHECK` de `specialties` por una clave foránea; `0064` añade `immunotherapy_dose_reactions.onset`, con `IMMEDIATE` en las filas existentes); el bootstrap carga las 6 claves de formulario y vuelve a sincronizar la CID-10 (J21.9 queda «Bronquiolite aguda não especificada», sinónimos presentes); el registro antiguo de Alergología y la sesión cifrada de psicología se leen; una consulta nueva se firma; un potasio de 6,8 mmol/L se marca «Crítico» en la tabla de valores y queda `CRITICAL_HIGH`; y el *rollback* por restauración vuelve a `0006` con la imagen `b9551a9`. Ninguna de las dos migraciones pide pasos manuales.

Hallazgos del ensayo que este documento ya resuelve: la variable `BOOTSTRAP_ADMIN_PASSWORD` heredada hace fallar el bootstrap si falta el resto de `BOOTSTRAP_ADMIN_*` (paso 5); las consultas previas de la spec 04 no aplican a una base en `0006` (paso 1); la dirección de la clínica llega en un solo campo y debe repartirse antes del *backfill* (paso 10); la rama `main` ya no existe en `origin` (paso 6); y reconstruir `b9551a9` necesita descargar Google Fonts durante la compilación (en el ensayo falló sin esa red), por eso el paso 2 conserva la imagen actual.

---

## 1. Preparación (el día anterior, sin corte)

1. Entra al VPS y localiza los contenedores y volúmenes del recurso (Coolify añade un prefijo con el UUID del recurso):
   ```bash
   docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}'
   docker volume ls --format '{{.Name}}' | grep -E 'pgdata|attachments'
   ```
   En el resto del documento, `<app>` y `<db>` son los nombres de los contenedores `app` y `db` **de este recurso** (el VPS aloja otro proyecto: no los elijas por un `grep` genérico), y `<vol-adjuntos>` el volumen del recurso que termina en `clinica_chang_attachments`. Guárdalos en la shell:
   ```bash
   APP=<app>; DB=<db>; VOL_ADJ=<vol-adjuntos>
   ```
   El despliegue recrea los contenedores: después del paso 7 repite el primer comando y vuelve a asignar `APP` y `DB`.
2. **Confirma que producción está en `0006`.** Debe devolver `7|1796009814927` (7 migraciones, la última `0006_schedule_blocks_and_tcle`). Si devuelve otra cosa, **detente**: este documento supone `b9551a9`.
   ```bash
   docker exec "$DB" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT count(*), max(created_at) FROM drizzle.__drizzle_migrations"'
   ```
3. **Consultas previas de la spec 04.** Las cinco consultas de la [checklist de la spec 04](../wiki/decisions/spec-04-deploy-checklist.md) (correcciones duplicadas en `observations`, pacientes cruzados en órdenes de examen, inmunoterapia e imágenes) **no aplican** a una base en `0006`: esas tablas todavía no existen, se crean vacías o se llenan en el mismo lote, así que no pueden tener filas en conflicto. Se repiten como comprobación después del despliegue (sección 9).
4. Genera tres secretos nuevos, cada uno con su propio comando, y guárdalos en el gestor de contraseñas **antes** de ponerlos en Coolify:
   ```bash
   openssl rand -hex 32   # OWNER_DB_PASSWORD (rol propietario clinica_chang_owner)
   openssl rand -hex 32   # APP_DB_PASSWORD (rol de la aplicación clinica_chang_app)
   openssl rand -hex 32   # MFA_ENCRYPTION_KEY (cifra los secretos TOTP; si se pierde, nadie con MFA entra)
   ```
   Usa hexadecimal: los caracteres `/` y `#` de base64 rompen las URL de conexión.
5. Comprueba que tienes guardados `POSTGRES_PASSWORD` y `PSYCHOLOGY_ENCRYPTION_KEY` actuales (no cambian). Sin `PSYCHOLOGY_ENCRYPTION_KEY` las sesiones de psicología no se descifran.
6. Avisa a la Dra. Adalfa y a las psicólogas de que en su primer acceso tendrán que configurar un aplicativo autenticador (Google Authenticator, Microsoft Authenticator, 1Password…) en el móvil y guardar los códigos de recuperación.
7. En Coolify, en el recurso, desactiva **Auto Deploy** (pestaña *General* o *Webhooks*), para que un *push* a `production` no despliegue antes de tiempo.
8. Comprueba que `origin/production` contiene `develop` (lo hace el *merge* de `develop` en `production` y su *push*; los *hooks* de `pnpm setup:git` impiden otra cosa):
   ```bash
   git fetch origin
   git merge-base --is-ancestor origin/develop origin/production && echo "production contiene develop"
   ```

---

## 2. Conservar la imagen actual para el *rollback* (sin corte)

Reconstruir `b9551a9` necesita descargar la fuente de Google Fonts durante `next build`; si falla, no hay imagen vieja a la que volver. Etiqueta la imagen que corre hoy:

```bash
docker inspect --format '{{.Image}}' "$APP"
docker tag "$(docker inspect --format '{{.Image}}' "$APP")" curadesk-rollback:b9551a9
docker image ls curadesk-rollback
```

---

## 3. Inicio de la ventana: parar la app vieja y respaldar

1. Para **solo** el contenedor de la aplicación (la base sigue en marcha). Desde aquí la clínica no tiene sistema:
   ```bash
   docker stop "$APP"
   ```
2. Respaldo de la base (formato *custom*) y de los adjuntos, en una carpeta del VPS:
   ```bash
   mkdir -p ~/curadesk-backup
   docker exec "$DB" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > ~/curadesk-backup/pre-deploy.dump
   docker run --rm -v "$VOL_ADJ":/data:ro -v ~/curadesk-backup:/backup alpine tar -czf /backup/attachments-pre-deploy.tar.gz -C /data .
   ls -lh ~/curadesk-backup
   sha256sum ~/curadesk-backup/* > ~/curadesk-backup/SHA256SUMS
   ```
3. **Prueba de restauración** en una base aparte del mismo servidor. Los recuentos deben coincidir con los de la base viva:
   ```bash
   docker exec "$DB" sh -c 'createdb -U "$POSTGRES_USER" restore_check'
   docker exec -i "$DB" sh -c 'pg_restore -U "$POSTGRES_USER" --no-owner --exit-on-error -d restore_check' < ~/curadesk-backup/pre-deploy.dump
   for base in restore_check clinica_chang; do
     docker exec "$DB" sh -c "psql -U \"\$POSTGRES_USER\" -d $base -Atc \"SELECT '$base', (SELECT count(*) FROM patients), (SELECT count(*) FROM clinical_records WHERE status = 'SIGNED'), (SELECT count(*) FROM clinical_documents), (SELECT count(*) FROM audit_logs)\""
   done
   docker exec "$DB" sh -c 'dropdb -U "$POSTGRES_USER" restore_check'
   ```
   (Si `POSTGRES_DB` no es `clinica_chang`, cambia el nombre en el bucle.)
4. Copia el respaldo **fuera del VPS** desde tu máquina, y comprueba las sumas:
   ```bash
   scp -r <usuario>@srv1936221.hstgr.cloud:~/curadesk-backup ./curadesk-backup-$(date +%F)
   (cd ./curadesk-backup-$(date +%F) && sha256sum -c SHA256SUMS)
   ```

---

## 4. Adoptar el rol propietario del esquema

Se hace una sola vez, con la base en marcha, desde la versión que se va a desplegar (spec 02, ticket 13; detalle en la sección «Rol propietario del esquema» de [docs/09](./09-despliegue-coolify-hostinger.md)). Es idempotente y no toca datos; la app vieja funcionaría igual después (lo comprobó el ensayo).

1. Desde tu copia del repositorio en `production`, sube el script al VPS:
   ```bash
   git checkout production && git pull
   scp docker/postgres/adopt-owner-role.sql <usuario>@srv1936221.hstgr.cloud:/tmp/
   ```
2. En el VPS, ejecútalo como superusuario:
   ```bash
   docker exec -i "$DB" sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < /tmp/adopt-owner-role.sql
   ```
   Salida esperada: `DO`, `ALTER ROLE`, `DO`, `DO`, `DO`, `DO`.
3. Asigna al rol la contraseña `OWNER_DB_PASSWORD` del paso 1.4 (`\password` la pide por teclado, no queda en el historial):
   ```bash
   docker exec -it "$DB" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "ALTER ROLE clinica_chang_owner LOGIN" -c "\password clinica_chang_owner"'
   ```

---

## 5. Variables de entorno en Coolify

En el recurso → **Environment Variables** (marca como secretas las contraseñas y claves). **No despliegues todavía.**

| Acción | Variable | Valor |
|---|---|---|
| Añadir | `OWNER_DB_PASSWORD` | El del paso 1.4 (el mismo que asignaste en el paso 4.3) |
| Añadir | `APP_DB_PASSWORD` | El del paso 1.4. El migrador se lo asigna a `clinica_chang_app` en cada arranque |
| Añadir | `MFA_ENCRYPTION_KEY` | El del paso 1.4 |
| Añadir | `PLATFORM_NAME` | `CuraDesk` (nombre de la plataforma en el login y el selector de clínica) |
| Mantener | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `PSYCHOLOGY_ENCRYPTION_KEY` | Sin cambios |
| **Borrar** | `BOOTSTRAP_ADMIN_PASSWORD` | La administradora ya existe. Si la variable sigue definida, el bootstrap valida además `BOOTSTRAP_ADMIN_EMAIL`, `_NAME` y `_CRM`, que el *compose* nuevo ya no rellena por defecto, y **el contenedor no arranca** |
| Opcional | `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_CRM`, `BOOTSTRAP_ADMIN_SIGNATURE_TITLE` | Innecesarias en esta instancia. Si prefieres conservar `BOOTSTRAP_ADMIN_PASSWORD`, define las cuatro (`adalfa@clinicachang.cloud`, `Adalfa Chang Gomez`, `30656`, `Dra. Adalfa Chang Gomez`) |
| Borrar | `CLINIC_NAME`, `CLINIC_ADDRESS`, `CLINIC_CITY`, `CLINIC_PHONE`, `CLINIC_CNPJ`, `CLINIC_CNES` | Se ignoran: los datos de la clínica viven ahora en la tabla `clinics` (Configurações) |
| Recomendado | `BACKUP_REMOTE`, `BACKUP_PASSPHRASE`, `RCLONE_CONFIG_OFFSITE_*` | Réplica cifrada fuera del VPS del nuevo servicio `backup` ([docs/09](./09-despliegue-coolify-hostinger.md), sección 5). Se puede añadir en un despliegue posterior |

---

## 6. Cambiar la rama de Coolify de `main` a `production`

`main` ya no existe en `origin` (solo `develop` y `production`), así que cualquier redespliegue con la configuración actual fallaría al clonar.

1. Recurso → **General** (o **Source**) → **Git Branch**: `production`.
2. Comprueba que **Build Pack** sigue en *Docker Compose* y **Docker Compose Location** en `/docker-compose.coolify.yml`.
3. Pulsa **Reload Compose File** (o equivalente) y verifica que aparecen tres servicios: `app`, `db` y `backup` (nuevo), y los volúmenes nuevos `clinica_chang_documents` y `clinica_chang_backups`.
4. En el servicio `app`, conserva el dominio `https://clinicachang.cloud:3000`.

---

## 7. Desplegar

1. Comprueba que la app vieja sigue parada (`docker ps --filter name="$APP"` no la lista como *Up*).
2. Pulsa **Deploy** en Coolify. Primero compila la imagen (varios minutos) y luego levanta `db`, `app` y, cuando `app` está sano, `backup`.
3. En los logs de `app` deben aparecer, en este orden (las cifras son las del ensayo):
   ```text
   [migrate] Applying Drizzle migrations from /app/drizzle...
   [migrate] Database migrations applied successfully.
   [migrate] Application database role is ready.
   [bootstrap] Synced CID-10 catalog (14235 codes): 13754 inserted, 257 updated, 0 deactivated.
   [bootstrap] Synced CIAP-2 catalog (151 codes): 0 inserted.
   [bootstrap] Synced observation codes catalog (151 codes in catalog).
   [bootstrap] Synced clinical form keys (6 keys in catalog).
   [bootstrap] BOOTSTRAP_ADMIN_PASSWORD not set; skipping initial admin bootstrap.
   [bootstrap] Production bootstrap completed.
   ```
   (Si conservaste `BOOTSTRAP_ADMIN_PASSWORD` con las cuatro `BOOTSTRAP_ADMIN_*`, la penúltima línea es `An administrator already exists; skipping initial admin bootstrap.`)
4. Si falla:
   - `MIGRATION_DATABASE_URL must log in as the schema owner role`: falta el paso 4 o la contraseña de `OWNER_DB_PASSWORD` no coincide con la del paso 4.3.
   - `Migration failed`: la transacción se deshace entera y la base queda en `0006` (con el rol ya adoptado, que no afecta a la app vieja). El contenedor reintenta en bucle (`restart: unless-stopped`): páralo (`docker stop <app-nuevo>`), copia el log y ve a la sección 11, caso A (no hace falta restaurar).
   - `Bootstrap failed`: casi siempre `BOOTSTRAP_ADMIN_*` (paso 5). Corrige la variable y vuelve a desplegar; las migraciones ya aplicadas no se repiten.

---

## 8. Comprobaciones inmediatas

```bash
curl -fsS https://clinicachang.cloud/api/health
```

Debe devolver HTTP `200` con `"database":{"rlsEnforced":true}`. En los logs de `backup` debe aparecer `[backup] completed (...)`.

---

## 9. Comprobaciones SQL posteriores

Abre `psql` en la base (`docker exec -it "$DB" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`, con `DB` reasignado tras el despliegue, paso 1.1) y ejecuta:

```sql
-- 65 migraciones (0000–0064)
SELECT count(*) FROM drizzle.__drizzle_migrations;

-- 6 filas: las claves de formulario (0063 + bootstrap); psychology_v1 es la única PSYCHOLOGY
SELECT key, record_domain FROM payload_schemas ORDER BY key;

-- CID-10 re-sincronizada: «Bronquiolite aguda não especificada» y {bronquiolite}
SELECT description_pt, synonyms FROM cid10_codes WHERE code = 'J21.9';

-- Cero filas: ninguna función SECURITY DEFINER ni tabla fuera del propietario
SELECT p.oid::regprocedure, pg_get_userbyid(p.proowner)
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef AND pg_get_userbyid(p.proowner) <> 'clinica_chang_owner';
SELECT c.relname, pg_get_userbyid(c.relowner) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND pg_get_userbyid(c.relowner) <> 'clinica_chang_owner';

-- Cero filas: todo registro firmado con signos vitales tiene sus observaciones (0038, spec 03 N9)
SELECT r.id FROM clinical_records r
WHERE r.status = 'SIGNED' AND r.vital_signs IS NOT NULL AND r.vital_signs <> '{}'::jsonb
  AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.clinical_record_id = r.id);

-- Cero filas cada una: las consultas de integridad de la spec 04 (N1, N2)
SELECT clinic_id, supersedes_id FROM observations WHERE supersedes_id IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1;
SELECT o.id FROM observations o JOIN exam_orders e ON e.id = o.exam_order_id WHERE o.patient_id <> e.patient_id;
SELECT d.id FROM immunotherapy_doses d JOIN immunotherapy_courses c ON c.id = d.course_id WHERE d.patient_id <> c.patient_id;
SELECT r.id FROM immunotherapy_dose_reactions r JOIN immunotherapy_doses d ON d.id = r.dose_id WHERE r.patient_id <> d.patient_id;
SELECT i.id FROM clinical_record_images i JOIN clinical_records c ON c.id = i.clinical_record_id JOIN attachments a ON a.id = i.attachment_id
WHERE i.patient_id <> c.patient_id OR i.patient_id <> a.patient_id;

-- Datos de la clínica nº 1 (copiados de Configurações o, si nunca se guardaron, los valores por defecto)
SELECT display_name, legal_name, cnpj, cnes, address_street, address_number, address_neighborhood, address_cep, address_uf, city, phone
FROM clinics;

-- Documentos emitidos antes del despliegue, pendientes del backfill (paso 10)
SELECT count(*) FROM clinical_documents d
WHERE NOT EXISTS (SELECT 1 FROM clinical_document_files f WHERE f.document_id = d.id);

-- Profesionales activos sin horario configurado (no se les puede agendar, spec 01 ticket 10)
SELECT u.full_name FROM professionals p JOIN users u ON u.id = p.user_id
WHERE p.is_active AND NOT EXISTS (SELECT 1 FROM professional_schedules s WHERE s.professional_id = p.id);
```

---

## 10. Pasos posteriores en la aplicación

1. **Login y MFA de la administradora.** En `https://clinicachang.cloud/login`, `adalfa@clinicachang.cloud` (el e-mail completo: el login ya no acepta `adalfa` sin dominio) con su contraseña actual. Pide configurar el aplicativo autenticador: escanea el QR, introduce el código y **guarda los códigos de recuperación** en el gestor de contraseñas.
2. **Datos de la clínica (antes del *backfill*).** En Configurações, revisa nombre, razón social, CNPJ, CNES, teléfono y correo. Si la dirección se había guardado en la versión anterior, llega entera en el campo «Rua» (en el ensayo: `Rua Roque Reinaldo, nº 11 - Bairro Ruy Falcão - Pau Brasil - BA - CEP 45890-000`, ciudad `Pau Brasil/BA`): repártela en rua, número, bairro, CEP, UF y cidade. El *backfill* imprime en los PDF antiguos los datos que haya en ese momento.
3. **Backfill de los PDF emitidos antes del almacenamiento inmutable** (spec 01, ticket 02). En el VPS, con `APP` reasignado al contenedor `app` nuevo (paso 1.1):
   ```bash
   docker exec "$APP" node /app/docker/documents-maintenance.cjs backfill-pdfs --clinic 00000000-0000-7000-8000-000000000001
   docker exec "$APP" node /app/docker/documents-maintenance.cjs backfill-pdfs --clinic 00000000-0000-7000-8000-000000000001
   docker exec "$APP" node /app/docker/documents-maintenance.cjs reconcile-orphans --all-clinics
   ```
   La primera ejecución archiva tantos documentos como contó la consulta del paso 9 (`N archived, 0 failed`); la segunda debe imprimir `0 archived, 0 failed`; la reconciliación, `0 orphan(s)`. Los PDF regenerados no coinciden con el `pdf_sha256` original (quedan como `LEGACY_REGENERATED_PDF` con auditoría `DOCUMENT_PDF_BACKFILLED`).
4. **Horarios.** Configura en Agenda → «Configurar Horários» el horario de cada profesional que listó la última consulta del paso 9. Ya no hay horario por defecto: sin horario, solo se puede hacer encaixe.
5. **Psicólogas y otras cuentas `ADMIN`.** Configuran la MFA en su primer acceso. Si alguien pierde el móvil: `docker exec "$APP" node /app/docker/clinic-admin.cjs reset-mfa --email <correo>`.
6. **Pruebas de humo (navegador)**, con un paciente de prueba o uno real con su consentimiento:
   - Abrir el prontuario de un paciente antiguo (`/pacientes/<id>/prontuario`), desplegar un registro firmado y su adendo.
   - Abrir el PDF de una receta antigua (pestaña Documentos) y la exportación integral.
   - Check-in avulso en recepción → «Chamar» → «Iniciar Atendimento» → pestaña **Evolução**: deben verse los signos vitales antiguos.
   - Emitir una receta (pestaña Documentos) y abrir su PDF.
   - Registrar un resultado de laboratorio: orden de examen + PDF del resultado; desde la bandeja «Pendências», «Valores», escribir Hemoglobina y guardar; el valor aparece en Evolução. Un valor de pánico (por ejemplo, potasio 6,8 mmol/L) se marca «Crítico».
   - «Assinar e finalizar».
   - La TV del salón sigue mostrando el panel (las TV emparejadas no se tocan; las que estaban a medio emparejar piden un código nuevo).
   - Un borrador que quedó abierto antes del despliegue se abre y se firma (el ensayo lo confirmó). Una pestaña del navegador abierta desde antes recibe un `422` al autoguardar: basta recargarla.
7. **No usar todavía** sin decisión clínica: cambiar especialidades a Ginecologia/Obstetrícia o Pediatria y el plan de acción de anafilaxia son seguros ya con la imagen nueva, pero las reglas de la spec 04 siguen pendientes de validación de la Dra. Adalfa.
8. Vuelve a activar **Auto Deploy** si lo quieres, y conserva `~/curadesk-backup` y la imagen `curadesk-rollback:b9551a9` al menos dos semanas.

---

## 11. Rollback

### Qué es y qué no es reversible

| Cambio | ¿Reversible sin restaurar? |
|---|---|
| Adopción de `clinica_chang_owner` (paso 4) | Sí: la app vieja conecta como superusuario y funciona igual. No hace falta deshacerla |
| Variables nuevas en Coolify | Sí: la app vieja las ignora |
| Migraciones `0007`–`0064` aplicadas | **No.** Borran `clinic_settings` y `clinical_documents.pdf_storage_key`, renombran `vital_sign_measurements`, cambian restricciones únicas y activan `FORCE ROW LEVEL SECURITY`. El código viejo falla contra ese esquema. Solo se vuelve atrás restaurando el respaldo |
| Datos creados después del despliegue (consultas, documentos, MFA, auditoría) | **Se pierden** al restaurar. Antes de restaurar, guarda un `pg_dump` del estado nuevo (obligación de conservación CFM/LGPD) |
| PDF archivados en el volumen `clinica_chang_documents`, adjuntos nuevos | Quedan en sus volúmenes sin referencia; la app vieja no los usa |

### A. Falló antes de que las migraciones se aplicaran

La base sigue en `0006`. Vuelve a la imagen vieja sin restaurar: ver «C. Volver a la imagen vieja».

### B. Las migraciones se aplicaron y hay que volver

1. Para la app nueva y el servicio `backup` (Coolify → recurso → servicios `app` y `backup` → *Stop*, o `docker stop <app> <backup>`).
2. Respaldo del estado nuevo, por si hay que recuperar algo después (con `DB` reasignado, paso 1.1):
   ```bash
   docker exec "$DB" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > ~/curadesk-backup/post-deploy-before-rollback.dump
   ```
3. Restaura el respaldo previo **con propietarios** (sin `--no-owner`: los objetos vuelven al superusuario, como los espera la app vieja):
   ```bash
   docker cp ~/curadesk-backup/pre-deploy.dump "$DB":/tmp/pre-deploy.dump
   docker exec "$DB" sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB" && pg_restore -U "$POSTGRES_USER" --exit-on-error -d "$POSTGRES_DB" /tmp/pre-deploy.dump'
   docker exec "$DB" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT count(*) FROM drizzle.__drizzle_migrations"'   # 7
   ```
   Los adjuntos no necesitan restauración (el volumen solo ganó archivos). Si se perdió alguno: `docker run --rm -v "$VOL_ADJ":/data -v ~/curadesk-backup:/backup alpine tar -xzf /backup/attachments-pre-deploy.tar.gz -C /data`.
4. Sigue con «C».

### C. Volver a la imagen vieja

- **Si Coolify ofrece *Rollback*** a la versión anterior en *Deployments*, úsalo.
- **Si no**, empuja una rama con el código viejo y apunta Coolify a ella (requiere que la compilación alcance Google Fonts):
  ```bash
  git push origin b9551a9:refs/heads/rollback-b9551a9
  ```
  Coolify → Git Branch `rollback-b9551a9` → Deploy. Las variables nuevas no molestan; la app vieja vuelve a usar el superusuario (`POSTGRES_PASSWORD`).
- **Si la compilación falla** (último recurso), arranca a mano la imagen etiquetada en el paso 2 en la red del recurso, con el volumen de adjuntos y las variables antiguas, sin migrar ni hacer bootstrap. Copia las etiquetas `traefik.*` del contenedor `app` (`docker inspect "$APP" --format '{{json .Config.Labels}}'`) como `--label` para que el proxy de Coolify le enrute el dominio:
  ```bash
  docker network ls                                   # la red del recurso (contiene su UUID)
  docker run -d --name curadesk-rollback --restart unless-stopped --network <red-del-recurso> \
    -v "$VOL_ADJ":/app/storage/attachments \
    -e NODE_ENV=production -e APP_TIMEZONE=America/Bahia -e SKIP_DB_MIGRATE=true -e SKIP_DB_BOOTSTRAP=true \
    -e DATABASE_URL='postgresql://<POSTGRES_USER>:<POSTGRES_PASSWORD>@db:5432/<POSTGRES_DB>' \
    -e PSYCHOLOGY_ENCRYPTION_KEY='<clave actual>' \
    --label <cada etiqueta traefik.* copiada> \
    curadesk-rollback:b9551a9
  ```

Comprueba `/api/health` y un login. El siguiente intento de despliegue repite este documento desde el paso 1 (incluida la adopción del rol, porque la restauración devolvió los objetos al superusuario).

---

## Referencias

- [Guía de despliegue en Coolify / Hostinger](./09-despliegue-coolify-hostinger.md)
- Checklists de la wiki: [spec 01](../wiki/decisions/spec-01-deploy-checklist.md), [spec 02](../wiki/decisions/spec-02-deploy-checklist.md), [spec 03](../wiki/decisions/spec-03-deploy-checklist.md), [spec 04](../wiki/decisions/spec-04-deploy-checklist.md)
- `docker/postgres/adopt-owner-role.sql`, `docker/postgres/Dockerfile`, `docker/migrate.mjs`, `docker/bootstrap.mjs`, `docker-compose.coolify.yml`
