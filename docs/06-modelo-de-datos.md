# 06 — Modelo de Datos y Esquema de Base de Datos

Este documento define el modelo entidad-relación (MER), el esquema físico en **PostgreSQL 16+** y las reglas de integridad, inmutabilidad y privacidad para **CuraDesk** (Bahía, Brasil).

---

## 1. Principios de Diseño

1. **Identificadores `UUIDv7`**: Todas las claves primarias (`id`) utilizan `UUIDv7` (ordenables cronológicamente), evitando la fragmentación de índices B-Tree típica de `UUIDv4` y previniendo la enumeración de recursos en URLs.
2. **Zona Horaria y Fechas**: Todas las marcas temporales se almacenan en `TIMESTAMPTZ` (UTC en disco) y se presentan en la interfaz en `America/Bahia` (UTC-3, sin horario de verano). Las fechas civiles (p. ej., fecha de nacimiento) usan `DATE`.
3. **Concurrencia Multi-Secretaria**: Aunque la operación habitual contempla 1 secretaria, las tablas operativas de alta contención (`appointments`, `encounters`) incluyen control de concurrencia optimista (`version INTEGER`) e índices únicos parciales para evitar dobles reservas o colisiones de *encaminhamento* cuando operan múltiples secretarias simultáneamente.
4. **Cumplimiento Regulatorio Nativo**:
   - **e-SUS APS / CadSUS**: Estructura demográfica completa del paciente (CPF normalizado, CNS, *nome social*, *raça/cor* IBGE, código IBGE de municipio, *responsável legal*).
   - **CFM (Res. nº 1.821/2007 y Lei nº 13.787/2018)**: Retención mínima de **20 años** e inmutabilidad estricta del prontuário médico tras la firma (`SIGNED`), permitiendo únicamente correcciones *append-only* mediante `clinical_record_addendums`.
   - **CRP (Res. CFP nº 001/2009 y nº 006/2019)**: Aislamiento físico y lógico de `psychology_records` con acceso restringido exclusivamente a profesionales de Psicología autorizados y cifrado adicional a nivel de aplicación.
   - **LGPD (Lei nº 13.709/2018, Art. 11 y Art. 37)**: Registro inmutable de accesos y mutaciones sobre datos sensibles de salud (`audit_logs`).
5. **Multi-clínica (tenencia por `clinic_id`)**: la plataforma sirve a varias clínicas (ADR [0001](./adr/0001-multi-tenancy-por-pertenencia-y-rls-transaccional.md), spec 02). Cada tabla de datos de una clínica lleva `clinic_id NOT NULL` hacia `clinics(id)` y RLS con la política *restrictive* `tenant_isolation`, que compara `clinic_id` con `app_current_clinic_id()` (el ajuste de transacción `app.clinic_id` que abre `TenantScope`). Solo son globales `clinics`, las tablas de identidad (`users`, `sessions`, `user_mfa_recovery_codes`, `user_remembered_devices`, `user_terms_acceptances`), los catálogos (`cid10_codes`, `ciap2_codes`, `payload_schemas`, `observation_codes`, `observation_code_reference_ranges`, `observation_panels`, `observation_panel_members`), `rate_limit_counters` y `tv_pairing_requests`. `audit_logs` es mixta: `clinic_id` anulable, `NULL` = evento de plataforma. Ver §3.0.
6. **Extensibilidad sin Facturación en MVP**: El MVP no incluye módulos financieros ni pagos; sin embargo, `appointments` y `encounters` actúan como anclas limpias a las que en fases futuras podrán vincularse tablas de `health_insurances`, `price_tables` o `invoices` sin refactorizar el núcleo clínico.

---

## 2. Diagrama Entidad-Relación (ER)

```mermaid
erDiagram
    users ||--o{ user_roles : has
    users ||--o{ user_terms_acceptances : accepts
    users ||--o| professionals : is_profile_of
    professionals }o--o{ specialties : practices
    professionals }o--o| rooms : default_room
    professionals ||--o{ professional_schedules : defines

    patients ||--o{ patient_allergies : has
    patients ||--o{ patient_allergy_reports : declares
    patients ||--o{ patient_privacy_records : acknowledges
    patients ||--o{ data_subject_requests : exercises_lgpd_rights
    patients ||--o{ patient_conditions : has
    patients ||--o{ appointments : schedules
    patients ||--o{ encounters : attends
    patients ||--o{ clinical_records : owns
    patients ||--o{ psychology_records : owns
    patients ||--o{ clinical_documents : receives
    patients ||--o{ attachments : owns

    professionals ||--o{ appointments : assigned_to
    specialties ||--o{ appointments : for_specialty
    rooms ||--o{ appointments : reserved_in

    appointments |o--o| encounters : originates
    professionals ||--o{ encounters : attends
    specialties ||--o{ encounters : under_specialty
    rooms ||--o{ encounters : takes_place_in

    encounters ||--o| clinical_records : produces
    clinical_records ||--o{ clinical_record_addendums : amended_by
    encounters ||--o| psychology_records : produces_isolated
    psychology_records ||--o{ psychology_record_addendums : amended_by

    encounters ||--o{ clinical_documents : generates
    encounters ||--o{ attachments : attaches
    clinical_records |o--o{ attachments : references

    cid10_codes ||--o{ patient_conditions : classifies
    ciap2_codes ||--o{ patient_conditions : classifies

    users ||--o{ audit_logs : performs

    clinics ||--o{ user_roles : "clinic_id (todas las tablas de clínica)"
```

---

## 3. Definición Detallada de Tablas (PostgreSQL)

### 3.0 Clínicas (tenants)

#### `clinics`
Una fila por clínica de la plataforma. Tabla global (sin `clinic_id`); su propia RLS (`clinic_self`) deja que una clínica se lea solo a sí misma. El rol de la app no tiene `INSERT` ni `DELETE`: las clínicas se dan de alta con el rol propietario (CLI de provisión, spec 02 ticket 11).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | La clínica nº 1 (Clínica Chang) usa el id fijo `00000000-0000-7000-8000-000000000001` (`LEGACY_CLINIC_ID`) |
| `slug` | `VARCHAR(60)` | `UNIQUE NOT NULL`, `^[a-z0-9]+(-[a-z0-9]+)*$` | Identificador legible |
| `display_name` / `legal_name` | `TEXT` | `NOT NULL` | Nombre visible y razón social |
| `cnpj` / `cnes` | `VARCHAR(32)` | `NULL` | Datos legales impresos en los PDF |
| `address_street`, `address_number`, `address_complement`, `address_neighborhood`, `address_cep`, `address_uf`, `city` | `TEXT` / `VARCHAR` | `NULL` (`address_cep` 8 dígitos) | Dirección por campos |
| `phone` / `email` | `VARCHAR` | `NULL` | Contacto |
| `verification_prefix` | `VARCHAR(4)` | `UNIQUE NOT NULL`, `^[A-Z]{2,4}$` | Prefijo de los códigos de verificación (`CC` para la nº 1) |
| `status` | `clinic_status` | `NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE` o `SUSPENDED` |
| `timezone` | `VARCHAR(64)` | `NOT NULL DEFAULT 'America/Bahia'` | Reservado; la lógica sigue usando `APP_TIMEZONE` |
| `reception_pre_triage_enabled` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | La recepción puede registrar la pré-triagem (spec 03, D3). Se cambia en Configurações; la RBAC lo lee como `preTriageEnabledForReception` |
| `tv_show_full_names_enabled` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Opt-in LGPD por clínica (migración `0072`): permite mostrar nombres completos en la TV de recepción (por defecto solo iniciales «Maria C.»). Editado en Configurações con auditoría |
| `voice_dictation_enabled` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Opt-in LGPD por clínica (migración `0072`): habilita el dictado por voz del navegador en el atendimento. Editado en Configurações con auditoría |
| `dpo_name` / `dpo_email` / `dpo_phone` | `VARCHAR(160)` / `VARCHAR(160)` / `VARCHAR(40)` | `NULL` | Encarregado de dados (LGPD art. 41), editado en Configurações (migración `0070`). El Aviso de Privacidad público los muestra; si los tres están vacíos muestra el contacto de la clínica, nunca un marcador |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Auditoría temporal |

#### Columna `clinic_id` en las tablas de clínica
- Se declara con el helper `tenantColumn()` (`src/db/schema/tenancy.ts`): `UUID NOT NULL DEFAULT app_current_clinic_id() REFERENCES clinics(id)`.
- **Fase *expand*** (migraciones `0019`/`0020`, ya superada): el default era `COALESCE(app_current_clinic_id(), LEGACY_CLINIC_ID)` y la política `tenant_isolation` estaba en **modo legado** (`app_current_clinic_id() IS NULL OR clinic_id = app_current_clinic_id()`), para que el código aún sin `TenantScope` siguiera funcionando en la clínica nº 1.
- **Fase *contract*** (migraciones `0031`/`0032`, spec 02 ticket 09): el default es solo `app_current_clinic_id()` y la política es estricta, `clinic_id = (SELECT app_current_clinic_id())`. Sin scope, cada tabla de clínica devuelve cero filas; un INSERT sin scope falla (por la política con el rol de la app, por `NOT NULL` con el propietario). Todas las tablas con RLS (las de clínica, las de psicología, `audit_logs` y `clinics`) tienen además `FORCE ROW LEVEL SECURITY`, así que tampoco el propietario de la tabla se salta la RLS. Solo un superusuario o un rol `BYPASSRLS` la salta: el rol de migraciones (en el despliegue Docker es el superusuario de la imagen de PostgreSQL) y las funciones `SECURITY DEFINER` que le pertenecen (los localizadores, `list_user_clinics`, `psychology_record_ownership`). **Requisito de despliegue:** el rol propietario debe ser superusuario o tener `BYPASSRLS`; si no, los localizadores no encontrarían ningún token.
- **FK compuestas** (`0031`): toda FK entre dos tablas de clínica es `(clinic_id, x_id) -> padre(clinic_id, id)`, con `UNIQUE (clinic_id, id)` en cada padre (`uq_<tabla>_clinic_id_id`). Una fila no puede apuntar a una fila de otra clínica, ni siquiera escrita por el propietario sin RLS. Las FK hacia identidad (`users`) y catálogos (`cid10_codes`, `ciap2_codes`, `observation_codes`) siguen siendo simples. Se crearon `NOT VALID` y se validaron en la misma migración, sin reescribir filas (no se disparan los triggers de inmutabilidad).
- Toda tabla nueva de clínica usa `tenantColumn()`, declara sus FK hacia otras tablas de clínica como compuestas y llama a `CALL enable_tenant_isolation('<tabla>')` en su migración. El test de clasificación (`src/db/__tests__/tenancy-classification.ddl.test.ts`) falla si una tabla de `public` no está en la lista de globales y le falta la columna, el default, la RLS forzada o las políticas canónicas, o si una FK entre tablas de clínica no incluye `clinic_id`.
- Psicología: `enable_tenant_isolation(..., open_rows => false)` añade solo la política *restrictive*; la permissive sigue siendo la del propietario, así que la regla es clínica **y** psicóloga.
- **Unicidad por clínica** (creada junto a la global, que cada lote elimina): `patients (clinic_id, cpf)` y `(clinic_id, cns)` parciales, `rooms (clinic_id, code)`, `specialties (clinic_id, code)`, `service_prices (clinic_id, name)`, `payments (clinic_id, receipt_number)`, `professionals (clinic_id, user_id)` y `(clinic_id, council_type, council_number, council_uf)`, `user_roles (clinic_id, user_id, role)`.
- **Identidad entre clínicas** (migraciones `0021`/`0022`, spec 02 ticket 02): ya no existen los únicos globales `user_roles (user_id, role)`, `professionals (user_id)` ni el del consejo profesional. `sessions.active_clinic_id` (`FK -> clinics(id) NULL`) guarda la clínica activa de cada sesión; las sesiones vivas al migrar quedaron en la nº 1. La función `SECURITY DEFINER` `list_user_clinics(user_id)` devuelve solo `clinic_id` y `display_name` de las clínicas `ACTIVE` donde la cuenta tiene algún rol; la usan el login y el selector de clínica, que corren antes de existir un scope.
- **Finanzas, informes y auditoría** (migración `0025`, spec 02 ticket 08): ya no existe el único global `payments (receipt_number)`. Cada clínica numera sus recibos `REC-YYYYMMDD-XXXX` y dos clínicas pueden emitir el mismo número el mismo día. El listado diario de la caja usa el índice `idx_payments_clinic_paid_at (clinic_id, paid_at)`, que sustituye a `idx_payments_paid_at_status`. La caja, el informe diario, el resumen de `/admin` y la consola de auditoría leen siempre dentro del `TenantScope` de la clínica activa: la consola muestra los eventos de la clínica (incluidos los `CLINIC_SELECTED` de sus miembros) y nunca los de plataforma (`clinic_id` `NULL`) ni los de otra clínica, aunque se filtre por un paciente o un actor de esa otra clínica.
- **Pacientes por clínica** (migraciones `0026`/`0027`, spec 02 ticket 04): ya no existen `uq_patients_cpf` ni `uq_patients_cns`; un CPF o CNS solo es duplicado dentro de la misma clínica (`uq_patients_clinic_cpf`, `uq_patients_clinic_cns`) y cada clínica tiene su propia ficha del paciente. Las rutas públicas encuentran su clínica a partir del token con los localizadores `SECURITY DEFINER` `locate_clinic_by_onboarding_token(token_hash)` y `locate_clinic_by_consent_token(token_hash)`: devuelven solo el `clinic_id`, y solo si la clínica está `ACTIVE`; después la lectura se hace bajo RLS en el scope de esa clínica (`locateTenantScope` en `src/db/tenant-scope.ts`). Un token de una clínica suspendida da el mismo 404 que uno desconocido.
- **Configuración, marca y equipo** (migraciones `0029`/`0030`, spec 02 ticket 03): ya no existen los únicos globales `rooms (code)`, `specialties (code)` ni `service_prices (name)`; dos clínicas pueden tener cada una una sala `CONS-01` y una especialidad `GENERAL_MEDICINE`. Configurações edita los datos legales, de contacto y el prefijo de verificación directamente en `clinics` (la fila `clinic_settings` ya no se lee ni se escribe; la `0030` copió a la nº 1 los cambios guardados allí tras el *expand*). Todos los PDF (documentos, recibo, TCLE y exportación del prontuario) toman la marca de `getClinicBranding(tx)` (`src/lib/clinic/clinic-branding.ts`), que lee la clínica del scope (exige un `TenantTx`: no hay clínica por defecto); la dirección se imprime compuesta de los campos, salvo la de texto libre heredada de `clinic_settings`, que se imprime tal cual. Un PDF nunca completa un campo vacío con los datos de la nº 1. La pertenencia se edita solo en la clínica activa: los roles de las otras clínicas no se tocan; desactivar a un miembro cuya cuenta también pertenece a otra clínica le quita los roles y el perfil profesional **en esta** clínica sin bloquear la cuenta, y su nombre y contraseña solo se editan si la cuenta no pertenece a otra clínica. Para saberlo, la función `SECURITY DEFINER` `user_belongs_to_other_clinic(user_id)` devuelve solo un booleano (`true` sin scope).

### 3.1 Identidad, Accesos y Estructura de la Clínica

#### `users`
Cuentas de autenticación del sistema (secretarias, profesionales de salud, administradores).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único del usuario |
| `email` | `CITEXT` | `UNIQUE NOT NULL` | Correo corporativo de acceso |
| `password_hash` | `TEXT` | `NOT NULL` | Hash Argon2id |
| `full_name` | `TEXT` | `NOT NULL` | Nombre completo |
| `phone` | `VARCHAR(20)` | `NULL` | Teléfono de contacto |
| `mfa_enabled` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Estado de autenticación multifactor (TOTP) |
| `mfa_secret_enc` | `BYTEA` | `NULL` | Secreto TOTP cifrado en reposo |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Permite desactivar acceso sin borrar historial |
| `last_login_at` | `TIMESTAMPTZ` | `NULL` | Último acceso exitoso |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de creación |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última actualización |

#### `user_roles`
Asignación de roles por usuario (permite roles compuestos, p. ej., médico que además es administrador de la clínica).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `user_id` | `UUID` | `FK -> users(id) ON DELETE CASCADE NOT NULL` | Usuario |
| `role` | `VARCHAR(30)` | `NOT NULL CHECK (role IN ('ADMIN','SECRETARY','DOCTOR','PSYCHOLOGIST'))` | Rol funcional |
| `granted_by` | `UUID` | `FK -> users(id) NULL` | Administrador que otorgó el rol |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de asignación |

- **Restricciones e Índices**: `UNIQUE (clinic_id, user_id, role)`. Ser miembro de una clínica es tener al menos un rol en ella (spec 02, D2): la misma cuenta puede ser `DOCTOR` en una clínica y solo `SECRETARY` en otra.
- **Mapeo con documentación funcional (`03`)**: `ADMIN` = `ADMIN`, `SECRETARY` = `SECRETARIA`, `DOCTOR` = `MEDICO`, `PSYCHOLOGIST` = `PSICOLOGO`.
- **Nota CRP/LGPD**: El rol `ADMIN` **no** otorga acceso automático al contenido de `clinical_records` ni de `psychology_records`; únicamente administra cuentas, agenda, consultorios y auditoría.

#### `user_terms_acceptances`
Registro global y *append-only* de aceptación de los *Termos de Uso da Plataforma* por cuenta y versión (LGPD, ticket legal 6, migración `0074`). Tabla global de identidad (sin `clinic_id`): una misma cuenta puede trabajar en varias clínicas.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `user_id` | `UUID` | `FK -> users(id) NOT NULL` | Cuenta que aceptó la versión vigente |
| `terms_version` | `TEXT` | `NOT NULL` | Código de versión aceptada (p. ej., `0.1-2026-12-28`) |
| `accepted_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha y hora UTC de aceptación |
| `ip_address` | `TEXT` | `NULL` | Dirección IP registrada en el momento de aceptación |
| `user_agent` | `TEXT` | `NULL` | User-Agent acotado del navegador |

- **Restricciones e Índices**: `UNIQUE (user_id, terms_version)` (`uq_user_terms_acceptances_user_version`) e `INDEX idx_user_terms_acceptances_user_id (user_id)`.
- **Inmutabilidad y privilegios**: triggers `trg_user_terms_acceptances_append_only` (`BEFORE UPDATE OR DELETE`) y `trg_user_terms_acceptances_no_truncate` (`BEFORE TRUNCATE`) con `prevent_append_only_mutation()`; el rol `clinica_chang_app` solo tiene `SELECT, INSERT`. Cada nueva aceptación escribe atómicamente el evento de plataforma `USER_TERMS_ACCEPTED` en `audit_logs` (`clinic_id` NULL, sin PII). Subir `CURRENT_PLATFORM_TERMS_VERSION` vuelve a exigir aceptación antes de continuar.

#### `specialties`
Catálogo extensible de especialidades ofrecidas por la clínica.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `code` | `VARCHAR(40)` | `UNIQUE NOT NULL` | Slug técnico: `GENERAL_MEDICINE`, `PSYCHOLOGY`, `ALLERGY_IMMUNOLOGY`, `ULTRASOUND` |
| `name_pt` | `TEXT` | `NOT NULL` | Nombre en interfaz PT-BR (p. ej., *Clínica Geral*, *Psicologia*, *Alergologia e Imunologia*, *Ultrassonografia*) |
| `record_domain` | `VARCHAR(20)` | `NOT NULL CHECK (record_domain IN ('MEDICAL','PSYCHOLOGY'))` | Define si el prontuário va a `clinical_records` o a `psychology_records` |
| `payload_schema_key` | `VARCHAR(60)` | `NOT NULL DEFAULT 'general_medicine_v1'` | Formulario clínico de la especialidad y esquema Zod de `specialty_payload`. Mapeo cerrado: `general_medicine_v1` → Clínica Geral, `allergy_immunology_v1` → Alergologia, `ultrasound_v1` → Ultrassonografia, `gynecology_obstetrics_v1` → Ginecologia/Obstetrícia, `pediatrics_v1` → Pediatria (solo `MEDICAL`); `psychology_v1` (solo `PSYCHOLOGY`). Lo garantiza la FK compuesta `fk_specialties_payload_schema` `(payload_schema_key, record_domain) -> payload_schemas(key, record_domain)` (migración `0063`, antes el CHECK `chk_specialties_payload_schema_key`). Nunca se deduce del nombre. |
| `default_duration_min` | `SMALLINT` | `NOT NULL DEFAULT 30` | Duración estándar de la consulta en minutos |
| `default_follow_up_days` | `SMALLINT` | `NULL`, `CHECK (default_follow_up_days BETWEEN 1 AND 3650)` | Retorno que propone "Assinar, finalizar e chamar próximo" cuando el prontuário no indica otro (spec 03, D10). `NULL`: no se propone retorno. Editable en Configurações → Especialidades. |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Disponibilidad para agenda |

#### `payload_schemas`
Catálogo global de las claves de formulario clínico (env/03, migración `0063`). Lo rellena el bootstrap del despliegue desde `src/lib/clinical/specialty-form-key.ts` (`syncPayloadSchemas`, `src/db/seed-payload-schemas.ts`): un formulario nuevo es una entrada en ese mapa y no necesita migración. El bootstrap nunca borra una clave ni cambia su dominio. `SELECT` para el rol de la aplicación.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `key` | `VARCHAR(60)` | `PK` | Clave guardada en `specialties.payload_schema_key` |
| `record_domain` | `record_domain` | `NOT NULL`, `UNIQUE (key, record_domain)` | Dominio del registro. `psychology_v1` es la única clave `PSYCHOLOGY`, así que la FK compuesta impide que una especialidad médica abra el registro aislado de psicología |

#### `rooms` (*Consultórios*)
Salas físicas de atención de la clínica.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `code` | `VARCHAR(20)` | `UNIQUE NOT NULL` | Código corto (p. ej., `CONS-01`, `USG-01`, `PSI-01`) |
| `name_pt` | `TEXT` | `NOT NULL` | Nombre visible (p. ej., *Consultório 1*, *Sala de Ultrassom*) |
| `room_type` | `VARCHAR(30)` | `NOT NULL DEFAULT 'GENERAL'` | `GENERAL`, `ULTRASOUND`, `PSYCHOLOGY`, `PROCEDURE` |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Estado operativo |

#### `professionals`
Perfil regulatorio de médicos, psicólogos y otros profesionales de salud (3 a 10 profesionales en operación normal).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `user_id` | `UUID` | `NOT NULL FK -> users(id)` | Cuenta del profesional; una fila por clínica en la que trabaja |
| `council_type` | `VARCHAR(10)` | `NOT NULL CHECK (council_type IN ('CRM','CRP','CRO','CREFITO','CRN'))` | Consejo profesional brasileño |
| `council_number` | `VARCHAR(20)` | `NOT NULL` | Número de registro (sin máscara) |
| `council_uf` | `CHAR(2)` | `NOT NULL DEFAULT 'BA'` | Estado emisor del registro |
| `rqe_number` | `VARCHAR(20)` | `NULL` | *Registro de Qualificação de Especialista* (opcional para médicos especialistas) |
| `cbo_code` | `VARCHAR(10)` | `NOT NULL` | Código CBO (p. ej., `225125` Médico Clínico, `251510` Psicólogo Clínico) |
| `cns_professional` | `CHAR(15)` | `NULL` | CNS del profesional (e-SUS) |
| `default_room_id` | `UUID` | `FK -> rooms(id) NULL` | *Consultório* habitual |
| `signature_title_pt` | `TEXT` | `NOT NULL` | Línea de firma en PDFs (p. ej., *Dra. Ana Silva — CRM-BA 12345*) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Disponible para atención |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de creación |

- **Restricciones**: `UNIQUE (clinic_id, user_id)` y `UNIQUE (clinic_id, council_type, council_number, council_uf)`. El perfil es por clínica: quien trabaja en dos clínicas tiene una fila en cada una (sala, especialidades, horarios y estado propios).
- **Tabla puente `professional_specialties`**: `(professional_id UUID FK, specialty_id UUID FK, is_primary BOOLEAN DEFAULT FALSE, PRIMARY KEY (professional_id, specialty_id))` para soportar profesionales que atienden más de una especialidad (p. ej., Medicina Geral y Alergologia).

#### `professional_schedules`
Disponibilidad semanal y bloqueos de agenda por profesional.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `professional_id` | `UUID` | `FK -> professionals(id) NOT NULL` | Profesional |
| `specialty_id` | `UUID` | `FK -> specialties(id) NULL` | Especialidad opcional si un turno es exclusivo |
| `room_id` | `UUID` | `FK -> rooms(id) NULL` | Sala asignada al turno |
| `day_of_week` | `SMALLINT` | `NOT NULL CHECK (day_of_week BETWEEN 0 AND 6)` | `0=Domingo ... 6=Sábado` |
| `start_time` | `TIME` | `NOT NULL` | Hora de inicio local (`America/Bahia`) |
| `end_time` | `TIME` | `NOT NULL CHECK (end_time > start_time)` | Hora de fin local |
| `slot_duration_min` | `SMALLINT` | `NOT NULL DEFAULT 30` | Intervalo de turnos |
| `valid_from` | `DATE` | `NOT NULL DEFAULT CURRENT_DATE` | Inicio de vigencia |
| `valid_until` | `DATE` | `NULL` | Fin de vigencia |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Estado |

- **Índices**: `INDEX idx_prof_schedules_lookup (professional_id, day_of_week) WHERE is_active = TRUE`.
- **Versionado**: las fechas de vigencia se interpretan en `America/Bahia`. Guardar un horario nuevo no reescribe el pasado: las franjas vigentes antes de hoy que ya no se quieren se cierran con `valid_until` = ayer; las que empezaron hoy (o empezarían después) se borran; las que no cambian se conservan tal cual, así que guardar el mismo horario no crea filas. Las franjas nuevas entran en vigor hoy. Quitar una franja suelta sigue la misma regla. La grilla y el guard de reservas de cada fecha usan solo las franjas vigentes en esa fecha.

---

### 3.2 Pacientes y Resumen Clínico Persistente (e-SUS APS / CadSUS)

#### `patients`
Registro maestro del paciente alineado a **e-SUS APS / CadSUS**.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador interno del paciente |
| `cpf` | `CHAR(11)` | `UNIQUE NULL CHECK (cpf ~ '^[0-9]{11}$')` | CPF normalizado (solo dígitos); `NULL` permitido temporalmente en recién nacidos o extranjeros |
| `cns` | `CHAR(15)` | `UNIQUE NULL CHECK (cns ~ '^[0-9]{15}$')` | *Cartão Nacional de Saúde* (15 dígitos) |
| `full_name` | `TEXT` | `NOT NULL` | *Nome completo* civil |
| `social_name` | `TEXT` | `NULL` | *Nome social* (obligatorio respetar en interfaz y llamados — Decreto nº 8.727/2016) |
| `birth_date` | `DATE` | `NOT NULL` | *Data de nascimento* |
| `biological_sex` | `VARCHAR(20)` | `NOT NULL CHECK (biological_sex IN ('FEMALE','MALE','INTERSEX','UNKNOWN'))` | *Sexo biológico* (e-SUS) |
| `gender_identity` | `VARCHAR(30)` | `NULL` | *Identidade de gênero* (e-SUS, opcional) |
| `race_color` | `VARCHAR(20)` | `NOT NULL DEFAULT 'UNINFORMED' CHECK (race_color IN ('BRANCA','PRETA','PARDA','AMARELA','INDIGENA','UNINFORMED'))` | *Raça/Cor* (estándar IBGE / Portaria GM/MS nº 344/2017) |
| `mother_name` | `TEXT` | `NULL` | *Nome completo da mãe* (clave de desambiguación CadSUS) |
| `nationality_code` | `CHAR(3)` | `NOT NULL DEFAULT 'BRA'` | Nacionalidad ISO-3166-1 alpha-3 |
| `marital_status` | `VARCHAR(20)` | `NULL` | *Estado civil* |
| `occupation` | `TEXT` | `NULL` | *Ocupação / Profissão* |
| `phone_primary` | `VARCHAR(20)` | `NOT NULL` | Teléfono principal (E.164 o dígitos BR) |
| `phone_is_whatsapp` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Indica si acepta contacto por WhatsApp |
| `email` | `CITEXT` | `NULL` | Correo electrónico |
| `address_cep` | `CHAR(8)` | `NULL CHECK (address_cep ~ '^[0-9]{8}$')` | CEP normalizado |
| `address_street` | `TEXT` | `NULL` | *Logradouro* |
| `address_number` | `VARCHAR(20)` | `NULL` | *Número* |
| `address_complement` | `TEXT` | `NULL` | *Complemento* |
| `address_neighborhood` | `TEXT` | `NULL` | *Bairro* |
| `address_city` | `TEXT` | `NULL` | *Município* |
| `address_ibge_code` | `CHAR(7)` | `NULL CHECK (address_ibge_code ~ '^[0-9]{7}$')` | *Código IBGE do Município* |
| `address_uf` | `CHAR(2)` | `NULL DEFAULT 'BA'` | *UF* |
| `guardian_name` | `TEXT` | `NULL` | *Nome do responsável legal* (obligatorio en lógica de negocio para menores de 18 años) |
| `guardian_cpf` | `CHAR(11)` | `NULL CHECK (guardian_cpf ~ '^[0-9]{11}$')` | CPF del responsable legal |
| `guardian_relationship` | `VARCHAR(30)` | `NULL` | Parentesco (*Mãe*, *Pai*, *Tutor*, etc.) |
| `emergency_contact_name` | `TEXT` | `NULL` | Contacto de emergencia |
| `emergency_contact_phone` | `VARCHAR(20)` | `NULL` | Teléfono de emergencia |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Estado administrativo |
| `created_by` | `UUID` | `FK -> users(id) NOT NULL` | Usuario que realizó el alta |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de alta |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última actualización |

- **Índices**:
  - `UNIQUE INDEX uq_patients_clinic_cpf ON patients (clinic_id, cpf) WHERE cpf IS NOT NULL;` (el CPF es único dentro de cada clínica, no entre clínicas).
  - `UNIQUE INDEX uq_patients_clinic_cns ON patients (clinic_id, cns) WHERE cns IS NOT NULL;`
  - `INDEX idx_patients_name_trgm ON patients USING GIN (full_name gin_trgm_ops, social_name gin_trgm_ops);` (búsqueda rápida por recepción tolerante a acentos).
  - `INDEX idx_patients_birth_mother ON patients (birth_date, mother_name);` (detección de duplicados sin CPF).
- **Regla CFM / LGPD**: **Prohibido el borrado físico o lógico (`DELETE` / `soft-delete`)** de pacientes que posean al menos un registro en `clinical_records`, `psychology_records` o `clinical_documents`. Un *trigger* en PostgreSQL bloquea `DELETE` en `patients` cuando existan registros clínicos asociados (obligación legal de guarda de 20 años — LGPD Art. 16, inc. I).

#### `patient_allergies`
Resumen persistente de alergias del paciente, visible de forma transversal en todas las especialidades médicas (Medicina Geral, Alergologia, Ultrassom) como alerta de seguridad del paciente.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente |
| `category` | `allergy_category` | `NOT NULL` (`MEDICATION`, `FOOD`, `ENVIRONMENTAL`, `LATEX`, `CONTRAST`, `INSECT`, `OTHER`) | Categoría del alérgeno; `INSECT` son los himenópteros (spec 04, D7) |
| `substance` | `TEXT` | `NOT NULL` | Sustancia (p. ej., *Dipirona*, *Ácaros*, *Contraste iodado*) |
| `reaction` | `TEXT` | `NULL` | Manifestación clínica (p. ej., *Urticaria*, *Anafilaxia*) |
| `severity` | `VARCHAR(20)` | `NOT NULL CHECK (severity IN ('MILD','MODERATE','SEVERE','LIFE_THREATENING'))` | Severidad |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RESOLVED','REFUTED'))` | Estado clínico |
| `verification` | `allergy_verification` | `NOT NULL DEFAULT 'CONFIRMED'` (`CONFIRMED`, `SUSPECTED`) | Alergia confirmada o sospechada (spec 04, D7). Las filas anteriores a la migración 0050 quedan `CONFIRMED`. El banner muestra "Suspeita" y la alerta de la receta trata igual ambas, con la marca "(alergia suspeita)" en el título |
| `recorded_by` | `UUID` | `FK -> professionals(id) NOT NULL` | Profesional que registró |
| `recorded_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de registro |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última actualización |

- **Índices**: `INDEX idx_patient_allergies_active ON patient_allergies (patient_id) WHERE status = 'ACTIVE';`

#### `patient_allergy_reports`
Alergias que el paciente declara fuera de la consulta (hoy, en el pre-registro público). No son alergias registradas: quedan como informe **no verificado** hasta que un médico lo confirma (crea una o varias filas en `patient_allergies`) o lo descarta con un motivo. Mientras está pendiente, la política de emisión de receta lo evalúa como una alergia de severidad desconocida y la alerta lleva la marca "(relatada pelo paciente, não verificada)".

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente (nuevo o coincidente por CPF/CNS en el pre-registro) |
| `source` | `allergy_report_source` | `NOT NULL` (`ONBOARDING`) | Origen del informe |
| `onboarding_link_id` | `UUID` | `FK -> patient_onboarding_links(id)`; obligatorio si `source = 'ONBOARDING'` | Enlace de pre-registro que lo originó |
| `reported_text` | `TEXT` | `NOT NULL` (máx. 500 en la API) | Texto libre del paciente |
| `reported_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Momento de la declaración |
| `status` | `allergy_report_status` | `NOT NULL DEFAULT 'PENDING_REVIEW'` (`PENDING_REVIEW`, `CONFIRMED`, `DISMISSED`) | Estado de la revisión |
| `reviewed_by_professional_id` | `UUID` | `FK -> professionals(id)` | Médico que revisó |
| `reviewed_at` | `TIMESTAMPTZ` | `NULL` | Momento de la revisión |
| `dismiss_reason` | `TEXT` | Obligatorio si `DISMISSED` | Motivo del descarte (nunca va a la auditoría) |
| `confirmed_allergy_ids` | `UUID[]` | No vacío si `CONFIRMED` | Alergias creadas al confirmar |

- **Índices**: `INDEX idx_patient_allergy_reports_pending ON patient_allergy_reports (patient_id) WHERE status = 'PENDING_REVIEW';`
- **Integridad**: el `CHECK chk_patient_allergy_reports_review_state` exige columnas de revisión coherentes con el estado. El trigger `enforce_allergy_report_single_review()` solo admite una transición, de `PENDING_REVIEW` a `CONFIRMED` o `DISMISSED`, y únicamente sobre las columnas de revisión; bloquea `DELETE` y `TRUNCATE`, y el rol de la aplicación no tiene `DELETE`.
- **Acceso y auditoría**: misma visibilidad (RBAC `clinical_alerts`) que `patient_allergies`. La lectura se audita como `PATIENT_ALLERGY_REPORTS_VIEWED` y la revisión como `PATIENT_ALLERGY_REPORT_REVIEWED`, cuya metadata solo lleva el resultado y el número de alergias creadas. La auditoría del pre-registro (`ONBOARDING_LINK_COMPLETED`) solo indica `hasReportedAllergies`.

#### `patient_privacy_records`
Ciencia del Aviso de Privacidad y consentimientos opcionales del paciente (LGPD; `docs/legal/00-nota-para-alejandro.md` §5, tickets 1 y 2; migración `0070`). Es **solo de anexión**: el estado vigente de cada asunto es su fila más reciente; revocar añade una fila `REVOKED`, nunca edita ni borra. Un paciente sin filas se muestra "Sem registro": la migración no fabricó registros para los pacientes existentes.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id() FK -> clinics(id)` | Clínica |
| `patient_id` | `UUID` | `FK (clinic_id, patient_id) -> patients NOT NULL` | Paciente |
| `subject` | `privacy_record_subject` | `NOT NULL` (`PRIVACY_NOTICE`, `REMINDERS`, `IMAGE_USE`) | Aviso (Parte A) o consentimiento opcional (Parte B) |
| `action` | `privacy_record_action` | `NOT NULL` (`ACKNOWLEDGED`, `GRANTED`, `REVOKED`) | `ACKNOWLEDGED` solo para el aviso, y el aviso solo admite `ACKNOWLEDGED` |
| `text_version` | `VARCHAR(40)` | `NOT NULL` | Versión del texto mostrado (`PRIVACY_TEXT_VERSION`, hoy `0.1-2026-12-16`) |
| `channel` | `privacy_record_channel` | `NOT NULL` (`ONBOARDING_LINK`, `RECEPTION`) | Dónde se registró |
| `declarant` | `privacy_declarant` | `NOT NULL` (`PATIENT`, `GUARDIAN`) | Quién declaró; el pre-registro de un menor registra `GUARDIAN` |
| `recorded_by_user_id` | `UUID` | `FK -> users(id)`; obligatorio si `RECEPTION`, nulo si `ONBOARDING_LINK` | Actor del personal |
| `onboarding_link_id` | `UUID` | `FK (clinic_id, onboarding_link_id) -> patient_onboarding_links`; obligatorio si `ONBOARDING_LINK` | Enlace de pre-registro |
| `ip_address` | `INET` | `NULL`; solo en `ONBOARDING_LINK` | IP del dispositivo del paciente (misma convención que `signer_ip` del TCLE) |
| `recorded_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Momento del registro |

- **Índices**: `INDEX (clinic_id, patient_id, subject, recorded_at)`.
- **Integridad**: los `CHECK chk_patient_privacy_records_action` y `chk_patient_privacy_records_channel` atan acción con asunto y canal con actor, enlace e IP. Los triggers `prevent_append_only_mutation()` bloquean `UPDATE`, `DELETE` y `TRUNCATE`; el rol de la app solo tiene `SELECT` e `INSERT`. RLS `tenant_isolation`.
- **Reglas** (`src/lib/privacy/patient-privacy-service.ts`): la ciencia de la misma versión no se repite; conceder un consentimiento ya concedido o revocar uno que no lo está es un 409. El pre-registro registra la ciencia (obligatoria) y los consentimientos marcados para un paciente nuevo o una coincidencia completa por CPF/CNS; una coincidencia incompleta no registra nada. La recepción (SECRETARY o DOCTOR, permiso `patients/update`) registra y revoca en Recepção › Pacientes › Privacidade; ADMIN solo lee.
- **Auditoría**: la lectura se audita como `PATIENT_PRIVACY_RECORDS_VIEWED` y cada registro como `PATIENT_PRIVACY_RECORDED` (metadata: canal, declarante, versión y `SUBJECT:ACTION`). `ONBOARDING_LINK_COMPLETED` añade `privacyRecorded`.
- **Aviso público**: `/privacidade/[clinicSlug]` lo localiza con la función `SECURITY DEFINER` `locate_clinic_by_slug(text)` (solo clínicas `ACTIVE`). `/privacidade` no enumera clínicas (publicaría la lista de clientes de la plataforma): explica que cada clínica da el enlace a su aviso (pie del pre-registro y documentos emitidos), el papel de la plataforma como operadora y su contacto (`PLATFORM_PRIVACY_EMAIL`). La migración `0071` eliminó `list_public_privacy_notices()`, que el índice usaba antes.

#### `data_subject_requests`
Flujo de solicitudes de titulares de derechos LGPD (Art. 18) y seguimiento del plazo legal de 15 días del Art. 19, II (`docs/legal/00-nota-para-alejandro.md` §5, ticket 5; migración `0073`). Las actualizaciones de verificación de identidad, estado y respuesta quedan auditadas; la eliminación física (`DELETE` / `TRUNCATE`) está bloqueada por trigger y por privilegios mínimos para conservar la trazabilidad de cumplimiento.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id() FK -> clinics(id)` | Clínica |
| `patient_id` | `UUID` | `FK (clinic_id, patient_id) -> patients NOT NULL` | Paciente titular |
| `right_type` | `data_subject_right_type` | `NOT NULL` (`CONFIRMATION_ACCESS`, `CORRECTION`, `ANONYMIZATION_BLOCK_DELETION`, `PORTABILITY`, `DELETION_CONSENT`, `SHARING_INFO`, `CONSENT_REVOCATION`, `OTHER`) | Derecho del Art. 18 ejercido |
| `status` | `data_subject_request_status` | `NOT NULL DEFAULT 'OPEN'` (`OPEN`, `IN_PROGRESS`, `FULFILLED`, `DENIED`) | Estado del trámite |
| `requested_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha/hora del registro de la solicitud |
| `due_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW() + INTERVAL '15 days'` | Plazo legal de respuesta (LGPD Art. 19, II) |
| `identity_verified_at` | `TIMESTAMPTZ` | `NULL` | Fecha/hora de verificación de identidad del titular o representante |
| `identity_verification_method` | `VARCHAR(240)` | `NULL` | Medio utilizado (p. ej. documento oficial presencial, procuração) |
| `request_notes` | `TEXT` | `NULL` | Resumen administrativo de la solicitud (sin contenido clínico) |
| `response_summary` | `TEXT` | `NULL` | Resumen de la respuesta entregada o fundamento del indeferimento |
| `responded_at` | `TIMESTAMPTZ` | `NULL` | Fecha/hora de cierre (`FULFILLED` o `DENIED`) |
| `created_by_user_id` | `UUID` | `FK -> users(id) NOT NULL` | Administrador que registró la solicitud |
| `handled_by_user_id` | `UUID` | `FK -> users(id) NULL` | Administrador que tramitó o cerró la solicitud |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última actualización |

- **Índices**: `INDEX idx_data_subject_requests_clinic_status_due (clinic_id, status, due_at)` y `INDEX idx_data_subject_requests_clinic_patient (clinic_id, patient_id, requested_at)`.
- **Integridad**: `chk_data_subject_requests_due_after_requested` exige `due_at >= requested_at`; `chk_data_subject_requests_identity_pair` exige que `identity_verified_at` e `identity_verification_method` sean ambos nulos o ambos presentes; `chk_data_subject_requests_closed_state` exige verificación de identidad, `response_summary` no vacío, `responded_at` y `handled_by_user_id` cuando el estado es `FULFILLED` o `DENIED`. Los triggers `trg_data_subject_requests_no_delete` y `trg_data_subject_requests_no_truncate` (`prevent_append_only_mutation()`) bloquean `DELETE` y `TRUNCATE`; `clinica_chang_app` solo tiene `SELECT`, `INSERT` y `UPDATE`. RLS `tenant_isolation`.
- **Acceso, exportación y auditoría**: gestión exclusiva de `ADMIN` (recurso RBAC `privacy_requests`, bandeja `/admin/privacidade`, endpoints `/api/v1/admin/privacy-requests` y `[id]`). La declaración completa administrativa (LGPD Art. 19, II) se emite en `GET /api/v1/patients/[id]/privacy-declaration` para `ADMIN` y `DOCTOR` con CRM activo, sin datos clínicos ni psicológicos (`PATIENT_PRIVACY_DECLARATION_EXPORTED`). La exportación estructurada para portabilidad (`GET /api/v1/patients/[id]/export?format=json`, `schemaVersion: "1.0"`) mantiene el RBAC exclusivo de `DOCTOR` con CRM activo y la exclusión total de `psychology_records` y `PSYCHOLOGY_DECLARATION` (`PATIENT_RECORD_EXPORTED` con `format: "json"`). Las operaciones sobre solicitudes auditan `DATA_SUBJECT_REQUEST_CREATED`, `DATA_SUBJECT_REQUESTS_LISTED`, `DATA_SUBJECT_REQUEST_VIEWED` y `DATA_SUBJECT_REQUEST_UPDATED` sin PII.

#### `patient_conditions`
Lista persistente de problemas, diagnósticos crónicos y comorbilidades (resumen clínico longitudinal).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente |
| `cid10_code` | `VARCHAR(10)` | `FK -> cid10_codes(code) NULL` | Código CID-10 |
| `ciap2_code` | `VARCHAR(10)` | `FK -> ciap2_codes(code) NULL` | Código CIAP-2 |
| `description` | `TEXT` | `NOT NULL` | Descripción clínica legible |
| `clinical_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'ACTIVE' CHECK (clinical_status IN ('ACTIVE','REMISSION','RESOLVED'))` | Estado evolutivo |
| `onset_date` | `DATE` | `NULL` | Fecha aproximada de inicio |
| `notes` | `TEXT` | `NULL` | Observaciones breves (sin datos psicológicos confidenciales) |
| `recorded_by` | `UUID` | `FK -> professionals(id) NOT NULL` | Profesional que registró |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de creación |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última actualización |

- **Índices**: `INDEX idx_patient_conditions_active ON patient_conditions (patient_id) WHERE clinical_status = 'ACTIVE';`

---

### 3.3 Agenda y Flujo en Tiempo Real (*Encaminhamento* / Fila)

#### `appointments`
Agendamiento previo de consultas y exámenes.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente |
| `professional_id` | `UUID` | `FK -> professionals(id) NOT NULL` | Profesional asignado |
| `specialty_id` | `UUID` | `FK -> specialties(id) NOT NULL` | Especialidad de la consulta |
| `room_id` | `UUID` | `FK -> rooms(id) NULL` | Sala prevista (opcional hasta check-in) |
| `scheduled_start` | `TIMESTAMPTZ` | `NOT NULL` | Inicio agendado |
| `scheduled_end` | `TIMESTAMPTZ` | `NOT NULL CHECK (scheduled_end > scheduled_start)` | Fin agendado |
| `appointment_type` | `VARCHAR(20)` | `NOT NULL DEFAULT 'FIRST_VISIT' CHECK (appointment_type IN ('FIRST_VISIT','FOLLOW_UP','EXAM','PROCEDURE','WALK_IN'))` | Tipo de cita (*Primeira vez*, *Retorno*, *Exame*, *Encaixe*) |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','CONFIRMED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW'))` | Estado de la cita |
| `notes_reception` | `TEXT` | `NULL` | Notas administrativas de recepción (nunca datos clínicos sensibles) |
| `cancellation_reason` | `TEXT` | `NULL` | Motivo si `status = 'CANCELLED'` |
| `version` | `INTEGER` | `NOT NULL DEFAULT 1` | Control optimista de concurrencia (múltiples secretarias) |
| `created_by` | `UUID` | `FK -> users(id) NOT NULL` | Usuario que agendó |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de creación |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última actualización |

- **Índices**:
  - `INDEX idx_appointments_prof_range ON appointments (professional_id, scheduled_start, scheduled_end) WHERE status NOT IN ('CANCELLED','NO_SHOW');`
  - `INDEX idx_appointments_date_status ON appointments (scheduled_start, status);`
  - *Nota de concurrencia*: Se puede añadir una restricción de exclusión `EXCLUDE USING gist (professional_id WITH =, tstzrange(scheduled_start, scheduled_end) WITH &&) WHERE (status IN ('SCHEDULED','CONFIRMED','CHECKED_IN') AND appointment_type <> 'WALK_IN')` (con extensión `btree_gist`) para impedir a nivel de motor que dos secretarias agenden el mismo horario simultáneamente.

#### `encounters` (Fila de Atendimento / *Encaminhamento* en Tiempo Real)
Entidad unificada que representa tanto la **cola de espera / encaminhamento en tiempo real** (`visit_queue`) como el **episodio de atención** (`encounter`). Unificarla evita desincronizaciones entre la pantalla de recepción y el consultorio, y permite soportar *encaixes* (pacientes sin cita previa, con `appointment_id = NULL`).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador del encuentro |
| `appointment_id` | `UUID` | `UNIQUE FK -> appointments(id) NULL` | Cita origen (`NULL` si es *encaixe*) |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente |
| `professional_id` | `UUID` | `FK -> professionals(id) NOT NULL` | Profesional destinatario |
| `specialty_id` | `UUID` | `FK -> specialties(id) NOT NULL` | Especialidad del encuentro |
| `room_id` | `UUID` | `FK -> rooms(id) NOT NULL` | *Consultório* asignado para el encaminhamento |
| `queue_number` | `VARCHAR(16)` | `NOT NULL` | Contraseña/ticket diario visible (p. ej., `G-012`, `P-004`, `U-007`) |
| `priority_level` | `VARCHAR(20)` | `NOT NULL DEFAULT 'NORMAL' CHECK (priority_level IN ('NORMAL','PRIORITY_LEGAL','URGENT'))` | Prioridad legal (Lei nº 10.048/2000: idosos, gestantes, PCD) o urgencia |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING','CALLED','IN_PROGRESS','FINISHED','CANCELLED','NO_SHOW'))` | Estado en tiempo real (`AGUARDANDO`, `CHAMADO`, `EM_ATENDIMENTO`, `FINALIZADO`, `CANCELADO`, `FALTOU`); el *reencaminhamento* actualiza `professional_id`/`room_id` manteniendo `WAITING` |
| `checked_in_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Hora de llegada / check-in en recepción |
| `called_at` | `TIMESTAMPTZ` | `NULL` | Hora en que el profesional llamó al paciente |
| `started_at` | `TIMESTAMPTZ` | `NULL` | Hora de inicio efectivo de la consulta |
| `finished_at` | `TIMESTAMPTZ` | `NULL` | Hora de finalización de la consulta |
| `checked_in_by` | `UUID` | `FK -> users(id) NOT NULL` | Secretaria que registró el encaminhamento |
| `version` | `INTEGER` | `NOT NULL DEFAULT 1` | Control optimista de concurrencia |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de creación |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última actualización |

- **Índices**:
  - `INDEX idx_encounters_active_queue ON encounters (professional_id, status, priority_level, checked_in_at) WHERE status IN ('WAITING','CALLED','IN_PROGRESS');`
  - `INDEX idx_encounters_patient_history ON encounters (patient_id, checked_in_at DESC);`
- **Extensibilidad futura (Facturación)**: Cuando se incorporen pagos/convênios, las tablas `invoices` / `billing_items` referenciarán `encounters(id)` sin alterar este esquema.

---

### 3.4 Prontuário Médico (CFM) y Payloads por Especialidad

#### `clinical_records`
Prontuário médico estructurado (SOAP + `specialty_payload` JSONB) para especialidades con `record_domain = 'MEDICAL'` (Medicina Geral, Alergologia/Imunologia, Ultrassonografia y futuras especialidades médicas).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `encounter_id` | `UUID` | `UNIQUE FK -> encounters(id) NOT NULL` | Encuentro clínico asociado |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente |
| `professional_id` | `UUID` | `FK -> professionals(id) NOT NULL` | Médico autor |
| `specialty_id` | `UUID` | `FK -> specialties(id) NOT NULL` | Especialidad del registro |
| `subjective` | `TEXT` | `NULL` | **S** — Queixa principal, HDA, antecedentes |
| `objective` | `TEXT` | `NULL` | **O** — Exame físico y hallazgos objetivos |
| `assessment` | `TEXT` | `NULL` | **A** — Hipótesis diagnósticas / evaluación |
| `plan` | `TEXT` | `NULL` | **P** — Conducta, prescripciones, orientaciones |
| `vital_signs` | `JSONB` | `NULL` | Instantánea de la sección "Sinais vitais" de O, común a todas las especialidades MEDICAL: `{ bpSystolic, bpDiastolic, heartRate, respiratoryRate, temperatureC, spo2, weightKg, heightCm, capillaryGlucoseMgDl, headCircumferenceCm }`. La cubre el `content_hash`; al firmar se copia a `observations`. Los borradores de Clínica Geral anteriores a la spec 03 la guardaban en `specialty_payload.vitals`, que se sigue leyendo pero ya no se escribe |
| `primary_cid10_code` | `VARCHAR(10)` | `FK -> cid10_codes(code) NULL` | Diagnóstico principal CID-10 |
| `secondary_cid10_codes` | `VARCHAR(10)[]` | `NOT NULL DEFAULT '{}'` | Diagnósticos secundarios CID-10 |
| `ciap2_codes` | `VARCHAR(10)[]` | `NOT NULL DEFAULT '{}'` | Motivos/problemas CIAP-2 |
| `schema_version` | `VARCHAR(60)` | `NOT NULL` | Versión del esquema de `specialty_payload` (p. ej., `general_medicine_v1`) |
| `specialty_payload` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` | Datos estructurados específicos de la especialidad (validados con Zod). Versionado por `(specialty, schemaVersion)` (spec 04, D5): la versión 1 de cada especialidad es el objeto plano anterior a la spec 04 (`{ specialty, schemaVersion: 1, ...campos }`), que se lee tal cual para que ningún `content_hash` firmado cambie; toda versión posterior usa el sobre `{ specialty, schemaVersion, values }`, cuyo esquema se compila desde la definición del formulario (`formPayloadSchema`, ADR 0005). Una versión publicada no se modifica. Al firmar, los campos de la definición con `observationCode` se escriben en `observations` junto con los sinais vitais (las versiones 1 solo proyectan `vital_signs`); un antecedente (`HISTORY`) solo escribe fila si el médico lo cambió respecto al valor con que se precargó (`history_base`). Un prontuario nuevo se crea siempre en la versión vigente de su formulario, y un borrador conserva la versión con que se creó: la escritura rechaza (422 `SPECIALTY_FORM_VERSION_MISMATCH`) crear en una versión anterior o cambiar de versión al guardar. Los campos `computed` nunca se guardan |
| `history_base` | `JSONB` | `NULL` | Valores de antecedentes (`HISTORY`) con que se precargó el borrador al crearse (`0059`, revisión I4): `[{ code, qualifier, value \| valueText \| valueCode \| valueDate }]`. La firma no escribe un antecedente que el médico dejó igual a esta base, aunque el valor vigente del paciente haya cambiado después, así un borrador viejo nunca revierte un valor más nuevo. Fuera del `specialty_payload` y del `content_hash`. Nulo en los borradores anteriores a la migración y tras convertir el formulario |
| `status` | `VARCHAR(10)` | `NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SIGNED'))` | Estado de firma |
| `signed_at` | `TIMESTAMPTZ` | `NULL` | Marca temporal de cierre/firma |
| `content_hash` | `CHAR(64)` | `NULL` | Hash SHA-256 canónico del registro firmado (detección de alteración) |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de creación |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última edición (solo mientras `status = 'DRAFT'`) |

- **Restricciones e Inmutabilidad (CFM)**:
  - `CHECK ((status = 'DRAFT' AND signed_at IS NULL AND content_hash IS NULL) OR (status = 'SIGNED' AND signed_at IS NOT NULL AND content_hash IS NOT NULL))`.
  - **Trigger `trg_clinical_records_immutable`**: Bloquea cualquier `UPDATE` o `DELETE` una vez que `OLD.status = 'SIGNED'`.
- **Índices**:
  - `INDEX idx_clinical_records_patient ON clinical_records (patient_id, created_at DESC);`
  - `INDEX idx_clinical_records_payload_gin ON clinical_records USING GIN (specialty_payload jsonb_path_ops);`

##### Ejemplos de `specialty_payload` (validados por Zod en aplicación)

- **`general_medicine_v2`** (Clínica Geral sobre el motor de formularios, spec 04 D5; los prontuários nuevos de Clínica Geral la usan, los `general_medicine_v1` existentes se leen, guardan y firman con su versión):
  ```json
  {
    "specialty": "CLINICA_GERAL",
    "schemaVersion": 2,
    "values": {
      "followUpDays": 30,
      "physicalExam": "ACV: RCR 2T, BNF, sem sopros. AR: MV+ sem RA."
    }
  }
  ```
  `values` solo admite los campos de la definición (`src/lib/clinical/forms/definitions/general-medicine-v2.ts`); no tiene `vitals` (los sinais vitais están en `vital_signs`). Cada tipo de campo guarda: `quantity` un número, `coded` el código de la opción (o la lista, si es múltiple), `date` `AAAA-MM-DD`, `text` el texto recortado, `checklist` la lista de ids marcados, `repeatable` una lista de objetos con sus subcampos; `null` vacía un campo. Un campo que no se aplica a la edad o el sexo del paciente se rechaza con 422 si llega con valor.
- **`pediatrics_v1`** (Pediatria, spec 04 D6; **pendiente de validación clínica, Dra. Adalfa**: marcos del desarrollo, uso de la edad corregida y respuestas de alimentación):
  ```json
  {
    "specialty": "PEDIATRIA",
    "schemaVersion": 1,
    "values": {
      "lengthPosition": "RECUMBENT",
      "birthWeight": 3100, "gestationalAgeWeeks": 34, "gestationalAgeDays": 2,
      "apgar1": 8, "apgar5": 9, "deliveryType": "CESAREAN",
      "milestones4to6m": ["reachesForObjects", "rollsOver"],
      "feeding": "EXCLUSIVE_BREASTFEEDING",
      "vaccinationUpToDate": "YES",
      "physicalExam": "Fontanela anterior normotensa...",
      "guidance": "Manter aleitamento materno exclusivo."
    }
  }
  ```
  Definición en `src/lib/clinical/forms/definitions/pediatrics-v1.ts`. El peso, el comprimento/estatura y el perímetro cefálico de la consulta **no** están en el formulario: se registran en `vital_signs` (códigos `WEIGHT`, `HEIGHT`, `HEAD_CIRCUMFERENCE`), así la triaje y la consulta forman una sola serie y el médico no los teclea dos veces. Los antecedentes de nacimiento son observaciones `HISTORY` (`BIRTH_WEIGHT`, `BIRTH_GESTATIONAL_AGE_WEEKS`, `BIRTH_GESTATIONAL_AGE_DAYS`, `APGAR_1_MIN`, `APGAR_5_MIN`, `BIRTH_DELIVERY_TYPE`; migración 0056 y `pediatric-observation-codes.ts`): se precargan en cada prontuário nuevo y la firma solo escribe la fila si el médico los cambió respecto a lo precargado. `lengthPosition` (solo hasta 1856 días) ajusta ±0,7 cm el comprimento/estatura cuando la posición no es la de la OMS para la edad. El IMC, el escore Z, el percentil (OMS 0–5 y 5–19 años) y la edad corregida (IG < 37 semanas, hasta 730 días) se calculan en pantalla y nunca se guardan; las tablas de la OMS se cargan en un *chunk* aparte solo al abrir una vista de crecimiento. Los marcos del desarrollo son un `checklist` por franja de edad (Caderneta da Criança), visibles solo en su franja. **`pediatrics_v2`** (T-PED-3, 2026-12-16; `pediatrics-v2.ts`) sustituye solo esa sección por las 16 franjas de la Caderneta 6.ª ed. (págs. 81–85, de 0–1 a 66–72 meses, cuatro marcos cada una), cada franja visible hasta el final de la siguiente (la "faixa etária anterior" de la pág. 79); los prontuários nuevos se crean en v2 y los de v1 se leen y firman con sus marcos. La clave de especialidad sigue siendo `pediatrics_v1`; `clinical_records.schema_version` guarda `pediatrics_v2`. La firma rechaza (422) un `vital_signs.headCircumferenceCm` medido (día del check-in del atendimento) a partir del segundo cumpleaños, en cualquier especialidad.

- **`gynecology_obstetrics_v1`** (Ginecologia/Obstetrícia sobre el motor, spec 04 D6; definición en `src/lib/clinical/forms/definitions/gynecology-obstetrics-v1.ts`):
  ```json
  {
    "specialty": "GINECOLOGIA_OBSTETRICIA",
    "schemaVersion": 1,
    "values": {
      "menarcheAge": 12, "cycleInterval": 28, "cycleRegularity": "REGULAR",
      "gravida": 2, "para": 1, "abortions": 1, "cesareans": 0,
      "contraceptiveMethod": "COPPER_IUD",
      "lastCervicalScreeningDate": "2024-03-10", "lastCervicalScreeningResult": "NILM",
      "lastMammographyDate": null, "lastMammographyBirads": null,
      "lmp": "2026-11-20", "currentPregnancy": "NO",
      "physicalExam": "Mamas sem alterações. Especular: colo epitelizado."
    }
  }
  ```
  Los antecedentes (menarca, ciclo, G/P/A/C, método contraceptivo, último preventivo y última mamografia con su resultado) son observaciones `HISTORY` (`GYN_*`, `OB_*`, con `effective_date_precision = DAY`): se precargan del último valor vigente al crear el prontuário y la firma solo escribe los que cambiaron. La DUM y la gestação atual no se proyectan; la IG y la DPP (Naegele) se muestran y nunca se guardan. Ningún campo se aplica a un paciente de sexo `MALE` (422 si llega con valor). El aviso de preventivo (25–64 años, cada 3 años) y mamografia (50–74 años, cada 2 años) vencidos se calcula en pantalla y queda **pendiente de validación clínica (Dra. Adalfa)**.

- **`allergy_immunology_v1`** (Alergologia / Imunologia):
  ```json
  {
    "prick_test": {
      "performed": true,
      "histamine_mm": 5,
      "saline_mm": 0,
      "allergens": [{ "name": "Dermatophagoides pteronyssinus", "wheal_mm": 7, "positive": true }]
    },
    "immunotherapy": {
      "protocol": "Sublingual Ácaros",
      "phase": "MAINTENANCE",
      "lot_number": "LOT-2026-04",
      "dose_administered": "3 gotas",
      "adverse_reaction": "NONE"
    },
    "control_scores": { "act_asthma_score": 22, "rhinitis_vas": 3 }
  }
  ```
- **Alergologia v2** (`schemaVersion: 2`, spec 04, D7): sobre `{ specialty, schemaVersion, values }`, `values` lleva solo `triggers` y `prickTest`. El protocolo de inmunoterapia de objeto único (`immunotherapyProtocol`) y el plan de anafilaxia en texto libre (`anaphylaxisActionPlan`) quedan solo en v1, para lectura: en v2 los sustituyen los cursos longitudinales (`immunotherapy_courses`) y el documento `ANAPHYLAXIS_ACTION_PLAN`, y un payload v2 que los envíe se rechaza (422):
  ```json
  {
    "specialty": "ALERGOLOGIA",
    "schemaVersion": 2,
    "values": {
      "triggers": ["Ácaros"],
      "prickTest": {
        "panelKey": "AEROALLERGENS_STANDARD",
        "antihistamineSuspended": "YES",
        "positiveControlMm": 6,
        "negativeControlMm": 0,
        "results": [
          { "allergen": "Dermatophagoides pteronyssinus", "whealMm": 7, "erythemaMm": 20, "interpretation": null }
        ]
      }
    }
  }
  ```
  Los paneles (`AEROALLERGENS_STANDARD`, `FOODS`, `CUSTOM`) son datos del repositorio (`src/lib/clinical/prick-test-panels.ts`). La interpretación se calcula al leer (positivo si la pápula supera al control negativo en ≥ 3 mm, comparado en décimas de milímetro) y nunca se guarda como observación. Si la histamina no supera a la solución salina en ≥ 3 mm, un resultado que sería negativo se lee "não interpretável" (`NOT_INTERPRETABLE`, solo calculado) con un aviso; una solución salina ≥ 3 mm avisa de posible dermografismo, y la suspensión de antihistamínicos "Não sabe" avisa como "Não" (Heinzerling et al., *Clin Transl Allergy* 2013;3:3; Bernstein et al., *Ann Allergy Asthma Immunol* 2008;100(3 Supl. 3):S1-148). Ningún aviso bloquea la firma; `interpretation` solo guarda el "Duvidoso" (`EQUIVOCAL`) que marca el médico. Una pápula sin medir (`whealMm: null`) no es resultado. Firmar con resultados exige ambos controles (422 `PRICK_TEST_CONTROLS_REQUIRED`) y escribe una observación `PRICK_WHEAL_MM` por alérgeno medido, con `qualifier` = alérgeno. **Pendiente de validación clínica (Dra. Adalfa):** el umbral de 3 mm, las reglas de validez de los controles, los paneles por defecto y los avisos de antihistamínicos. Los prontuarios v1 se leen y exportan sin cambios.
- **`ultrasound_v1`** (Ultrassonografia):
  ```json
  {
    "exam_type": "Ultrassonografia de Abdome Total",
    "equipment": "GE Logiq P9",
    "transducer": "Convexo 3.5 MHz",
    "findings_by_organ": [
      { "organ": "Fígado", "text": "Dimensões normais, contornos regulares, ecotextura homogênea." },
      { "organ": "Vesícula biliar", "text": "Normodistendida, paredes finas, sem cálculos." }
    ],
    "measurements": [{ "label": "Rim direito (longitudinal)", "value": 10.4, "unit": "cm" }],
    "conclusion": "Exame ultrassonográfico dentro dos limites da normalidade."
  }
  ```
- **`ultrasound_v2`** (Ultrassonografia, spec 04 D8, [ADR 0005](./adr/0005-formularios-clinicos-y-tipos-de-exame-de-usg-como-definiciones-versionadas.md)): el laudo de una definición de tipo de exame (`src/lib/clinical/ultrasound/`). Su esquema se compila desde la definición nombrada por `examTemplateKey` y `examTemplateVersion`: regiones existentes, rango plausible y decimales de cada medición, ítems de grupos repetibles y categorías válidas. Al firmar, cada medición es una fila de `observations` con la unidad de la definición y `qualifier` = ítem y calificador ("Lesão 1", "Rim direito"); lo calculado (fórmulas, calculadoras) no se guarda. Los laudos `ultrasound_v1` se leen tal cual se firmaron.
  ```json
  {
    "specialty": "ULTRASSONOGRAFIA",
    "schemaVersion": 2,
    "values": {
      "examTemplateKey": "thyroid",
      "examTemplateVersion": 1,
      "clinicalIndication": "Nódulo palpável",
      "equipment": "Linear 7,5–12 MHz",
      "findingsByRegion": { "right_lobe": "Dimensões normais, contornos regulares, ecotextura homogênea." },
      "groupItems": {},
      "measurements": [{ "measurementId": "right_lobe_length", "item": null, "value": 4.5 }],
      "classifications": [],
      "impression": "Glândula tireoide de aspecto ultrassonográfico normal."
    }
  }
  ```

#### `clinical_record_addendums`
Adendas (*erratas / complementações*) *append-only* posteriores a la firma del prontuário médico.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `clinical_record_id` | `UUID` | `FK -> clinical_records(id) NOT NULL` | Prontuário original firmado |
| `author_professional_id` | `UUID` | `FK -> professionals(id) NOT NULL` | Profesional que emite la adenda |
| `reason` | `VARCHAR(120)` | `NOT NULL` | Motivo de la adenda (p. ej., *Resultado de exame complementar*, *Retificação*) |
| `content` | `TEXT` | `NOT NULL` | Texto de la adenda |
| `content_hash` | `CHAR(64)` | `NOT NULL` | SHA-256 canónico de la adenda |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha inmutable de registro |

- **Inmutabilidad**: Trigger bloquea `UPDATE` y `DELETE` de forma absoluta.

#### `observations`
Valores clínicos codificados (spec 03, D2; spec 04, D2; ver [ADR 0002](./adr/0002-sinais-vitais-como-mediciones-codificadas.md) y [ADR 0004](./adr/0004-observaciones-codificadas-generalizacion-de-los-sinais-vitais.md)): una fila por valor medido o registrado (sinais vitais, analitos, mediciones de formularios, prick, USG, antecedentes), con un código del catálogo `observation_codes`. Era `vital_sign_measurements` hasta la migración `0049`, que la renombró conservando sus filas. Tabla de clínica (`tenantColumn()`, `enable_tenant_isolation`) y *append-only*.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único; `UNIQUE (clinic_id, id)` |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id() FK -> clinics(id)` | Clínica |
| `patient_id` | `UUID` | `NOT NULL`, `FK (clinic_id, patient_id) -> patients` | Paciente |
| `encounter_id` | `UUID` | `NULL`, `FK (clinic_id, encounter_id) -> encounters` | Atendimento en que se midió. Nulo solo en un valor de laboratorio de un pedido sin atendimento (resultado externo): `CHECK chk_observations_encounter` exige `encounter_id` o `exam_order_id` (migración `0052`) |
| `triage_id` | `UUID` | `NULL`, `FK (clinic_id, triage_id) -> encounter_triages` | Triaje de origen (`source = TRIAGE`) |
| `clinical_record_id` | `UUID` | `NULL`, `FK (clinic_id, clinical_record_id) -> clinical_records` | Prontuário firmado de origen (`source = CONSULTATION`) |
| `exam_order_id` | `UUID` | `NULL`, `FK (clinic_id, exam_order_id) -> exam_orders` | Pedido de exame cuyo resultado se registró (`source = EXAM_RESULT`). `CHECK chk_observations_one_origin`: exactamente uno de `triage_id`, `clinical_record_id` y `exam_order_id` |
| `code` | `VARCHAR(40)` | `NOT NULL FK -> observation_codes(code)` | Código del catálogo. Los sinais vitais: `BP_SYSTOLIC` (LOINC 8480-6, `mm[Hg]`), `BP_DIASTOLIC` (8462-4, `mm[Hg]`), `HEART_RATE` (8867-4, `/min`), `RESPIRATORY_RATE` (9279-1, `/min`), `TEMPERATURE` (8310-5, `Cel`), `SPO2` (59408-5, `%`), `WEIGHT` (29463-7, `kg`), `HEIGHT` (8302-2, `cm`), `CAPILLARY_GLUCOSE` (32016-8, `mg/dL`), `HEAD_CIRCUMFERENCE` (9843-4, `cm`) |
| `value` | `NUMERIC(7,2)` | `NULL` | Valor de un código `QUANTITY` |
| `value_text` | `TEXT` | `NULL` | Valor de un código `TEXT` |
| `value_code` | `VARCHAR(40)` | `NULL` | Respuesta de un código `CODED`; una de sus `answers` |
| `value_date` | `DATE` | `NULL` | Valor de un código `DATE` |
| `unit` | `VARCHAR(20)` | `NOT NULL` | Unidad UCUM (vacía si el código no tiene unidad) |
| `reference_low`, `reference_high` | `NUMERIC(7,2)` | `NULL` | Instantánea del rango de referencia con que se leyó el valor (el del laboratorio, si el médico lo cambió); nunca se recalcula |
| `reference_text` | `VARCHAR(200)` | `NULL` | Rango de referencia en texto |
| `interpretation` | `observation_interpretation` | `NULL` | `NORMAL`, `LOW`, `HIGH`, `CRITICAL_LOW`, `CRITICAL_HIGH`, `ABNORMAL`, `POSITIVE`, `NEGATIVE` o `EQUIVOCAL` |
| `qualifier` | `VARCHAR(120)` | `NULL` | El alérgeno de un prick, la región de una medición de USG, "direito/esquerdo" |
| `measured_at` | `TIMESTAMPTZ` | `NOT NULL` | Momento de la medición (en consulta, el de la firma) |
| `effective_date_precision` | `effective_date_precision` | `NOT NULL DEFAULT 'INSTANT'` | `DAY` para antecedentes de los que solo se sabe la fecha |
| `source` | `observation_source` | `NOT NULL` | `TRIAGE`, `CONSULTATION`, `EXAM_RESULT` o `AI_EXTRACTION` (reservado para la spec 06; nada lo escribe todavía) |
| `recorded_by_user_id` | `UUID` | `NOT NULL FK -> users(id)` | Cuenta que registró el valor |
| `supersedes_id` | `UUID` | `NULL`, `FK (clinic_id, supersedes_id) -> observations`, único con `clinic_id` cuando no es nulo (`uq_observations_supersedes`, `0061`) | Fila que esta corrige; cada fila tiene como mucho una corrección |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de registro |

- **Un valor**: `CHECK chk_observations_value`: exactamente uno de `value`, `value_text`, `value_code` y `value_date`, o ninguno en una retracción (con `supersedes_id`). Una retracción (valor borrado en el formulario de triaje) sustituye a la medición sin valor: el código queda sin valor vigente en esa triaje y las lecturas vuelven a la medición anterior.
- **Validación contra el catálogo**: el trigger `BEFORE INSERT` `trg_observations_validate_value` rechaza con `check_violation` (`23514`) un código inactivo (salvo en una corrección o retracción de un valor ya registrado: `0060`, revisión I5), una corrección de una fila de otro paciente o de otro código, un valor del tipo equivocado para el `value_type` del código, un valor fuera de `min_plausible`/`max_plausible` y una respuesta que no está en `answers`. Sustituye al `CHECK` de rangos por código de la `0038`.
- **Origen**: la triaje escribe filas `TRIAGE` al guardarse. `signClinicalRecord` escribe filas `CONSULTATION` desde `vital_signs` en la transacción de la firma; un borrador no crea filas. Si el médico incorporó la triaje (el workspace la copia sola cuando O no tiene sinais vitais, o con "Usar no prontuário"; en ambos casos guarda `vital_signs.triageId`), la firma no escribe fila para los valores que no cambió. La migración `0038` rellenó, solo con `INSERT`, las de los prontuários ya firmados (`vital_signs`, o `specialty_payload.vitals` de Clínica Geral cuando `vital_signs` es nulo), sin tocar ningún registro firmado.
- **Inmutabilidad**: triggers `trg_observations_append_only` y `trg_observations_no_truncate`, y el rol de la aplicación solo tiene `SELECT, INSERT`. Una corrección es una fila nueva con `supersedes_id`; el valor vigente de un código es el último que nadie sustituyó.
- **Lectura**: la tarjeta "Últimos sinais vitais" lee solo códigos `VITAL` con origen `TRIAGE` o `CONSULTATION`, y se audita como `OBSERVATIONS_VIEWED` (las filas antiguas `VITAL_SIGNS_VIEWED` se leen como alias).
- **IMC**: no se guarda; se calcula al leer con el último peso y la última altura.
- **Resultados de laboratorio** (spec 04, D4; ticket 08): `recordExamResultValues` escribe filas `EXAM_RESULT` con `exam_order_id`, `measured_at` = día de la coleta (12:00 de Bahía, `effective_date_precision = DAY`), la instantánea del rango (el del laboratorio si el médico lo tecleó; si no, el por defecto del catálogo para el sexo del paciente adulto) y la interpretación (`LOW`/`HIGH`/`NORMAL` contra el rango, `ABNORMAL` para una respuesta codificada no normal; el médico puede sobrescribirla). Bajo el bloqueo del pedido (nivel 6 de `row-locks.ts`): un valor idéntico al vigente no crea fila, uno distinto la sustituye (`supersedes_id`, auditado `OBSERVATION_CORRECTED`) y uno vaciado la retracta. Un pedido con algún valor vigente `HIGH`, `LOW`, `CRITICAL_*` o `ABNORMAL` aparece como "Valores alterados" en la bandeja y en el resumen del paciente. Un valor en o más allá de un límite de pánico (límites inclusivos ≤ / ≥, potasio desde 6,0 mmol/L, decidido el 2026-12-16; `lab-critical-values.ts`: K, Na, glucemia, Hb, plaquetas, leucocitos, neutrófilos, creatinina e INR; Kost 1990 y Dighe 2006, **pendientes de validación clínica**) se interpreta `CRITICAL_LOW`/`CRITICAL_HIGH` sea cual sea el rango tecleado, y el pedido sale como "Valor crítico", primero en la bandeja (ticket 21, L3). Cada valor viaja con la unidad UCUM que el médico tenía al lado del campo; otra unidad responde 422 (ticket 21, L2). El médico teclea los valores desde la pestaña "Exames" del atendimento o, sin abrir el prontuario, con "Valores" en el resultado de la bandeja (ticket 20), que antes registra el acceso `EXAM_RESULT_REVIEW` como "Abrir". "Registrar resultado externo" crea el `exam_orders` ya en `RESULT_RECEIVED`, sin atendimento, con `requested_by_professional_id` del médico que lo registra y la columna nueva `exam_orders.external_request BOOLEAN NOT NULL DEFAULT FALSE` en `TRUE` (migración `0052`), y escribe sus valores en la misma transacción; bajo el bloqueo del paciente, el mismo exame externo con la misma fecha de coleta es el mismo pedido. `result_classification` sigue para los exames sin valores (imagen, laudos externos). La secretaria no ve ni teclea valores.
- **Índices**: `(clinic_id, patient_id, code, measured_at DESC)` (serie temporal y últimos valores), `(clinic_id, exam_order_id)`, `(clinic_id, supersedes_id)` (comprobar que un valor no está sustituido), `(clinical_record_id)` y `(clinic_id, triage_id)`.

#### `observation_codes`
Catálogo global de códigos de observación (spec 04, D2): curado por la plataforma, sin datos de pacientes, solo `SELECT` para el rol de la aplicación. La migración `0049` cargó los diez códigos `VITAL`; los antecedentes gineco-obstétricos (`HISTORY`, spec 04 ticket 10) están en `src/lib/clinical/gynecology-history-codes.ts`. El `bootstrap` de despliegue sincroniza el catálogo desde `src/lib/clinical/observation-codes.ts` antes de abrir la aplicación (la FK de `observations.code` lo exige). Los códigos `ULTRASOUND` (`USG_*`) salen de las definiciones de tipo de exame publicadas (spec 04, D8): cada medición declara su código, unidad, decimales y rango plausible, y el `bootstrap` los carga sin migración. Un código nunca se borra: se desactiva.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `code` | `VARCHAR(40)` | `PK` | Clave interna estable en inglés (`BP_SYSTOLIC`, `HEMOGLOBIN`…) |
| `loinc` | `VARCHAR(20)` | `NULL` | Código LOINC cuando existe (sistema propio con mapeo LOINC, OD3) |
| `display_pt` | `VARCHAR(200)` | `NOT NULL` | Nombre pt-BR |
| `category` | `observation_category` | `NOT NULL` | `VITAL`, `ANTHROPOMETRY`, `LAB`, `ALLERGY_TEST`, `ULTRASOUND`, `HISTORY` o `SCORE` |
| `value_type` | `observation_value_type` | `NOT NULL` | `QUANTITY`, `TEXT`, `CODED` o `DATE`: qué columna de valor llena una observación del código |
| `ucum` | `VARCHAR(20)` | `NULL`; obligatorio en `QUANTITY` (`CHECK`) | Unidad UCUM |
| `decimals` | `SMALLINT` | `NULL` | Decimales con que se muestra y se teclea |
| `min_plausible`, `max_plausible` | `NUMERIC(7,2)` | `NULL`, `min <= max` | Rango físicamente posible (no el de referencia); el trigger de `observations` lo exige |
| `answers` | `JSONB` | Array obligatorio en `CODED` y nulo en los demás (`CHECK`) | Respuestas cerradas `[{ code, labelPt, normal? }]`; `normal: true` marca la respuesta que se interpreta `NORMAL` (las demás, `ABNORMAL`) |
| `default_reference_low`, `default_reference_high` | `NUMERIC(7,2)` | `NULL` | Rango de referencia por defecto (pendiente de validación clínica) |
| `default_reference_text` | `VARCHAR(200)` | `NULL` | Rango de referencia por defecto en texto |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Un código inactivo no admite observaciones nuevas; el `bootstrap` no lo reactiva |

#### `observation_code_reference_ranges`
Rangos de referencia por defecto de un código por sexo y franja de edad, cuando uno solo no sirve para todos. Global y solo `SELECT` para la aplicación.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `code` | `VARCHAR(40)` | `NOT NULL FK -> observation_codes(code)` | Código |
| `biological_sex` | `biological_sex` | `NULL` | Sexo al que se aplica; `NULL` = ambos |
| `age_from_days`, `age_to_days` | `INTEGER` | `NULL`, `from < to` | Franja de edad en días, inclusiva abajo y exclusiva arriba; `NULL` = sin límite |
| `reference_low`, `reference_high` | `NUMERIC(7,2)` | `NULL` | Rango de referencia |
| `reference_text` | `VARCHAR(200)` | `NULL` | Rango en texto |

**Analitos de laboratorio** (spec 04, D4, OD10): `src/lib/clinical/lab-observation-codes.ts` trae 43 códigos `LAB` con LOINC (hemograma, glicemia y HbA1c, perfil lipídico, función renal y electrolitos, hepatograma, TSH/T4L, ferritina, 25-OH-vitamina D, B12, PCR, IgE total y EAS básico, este con respuestas codificadas). Sus rangos por defecto son solo de adultos (`age_from_days = 6575`, 18 años), por sexo cuando difieren (hemoglobina, hematocrito, hemácias, creatinina, ácido úrico, gama GT, ferritina): un niño o un sexo sin fila no recibe rango por defecto y el médico teclea el del laboratorio. **Pendientes de validación clínica (Dra. Adalfa)**, con sus fuentes citadas en el propio módulo; sin umbrales críticos en esta versión. El `bootstrap` sustituye las filas de rango de cada código que envía.

#### `observation_panels`
Paneles de analitos que un laboratorio informa juntos (spec 04, D4): hemograma, perfil lipídico, función renal, hepatograma, función tiroidea, EAS y los paneles de un solo analito. Global, solo `SELECT` para la aplicación, sincronizado por el `bootstrap` desde `src/lib/clinical/lab-observation-codes.ts` (migración `0052`).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `code` | `VARCHAR(40)` | `PK` | Clave interna (`CBC`, `LIPID_PANEL`…) |
| `display_pt` | `VARCHAR(200)` | `NOT NULL` | Nombre pt-BR |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | El `bootstrap` no lo reactiva |

#### `observation_panel_members`
Los analitos de cada panel, en el orden del informe del laboratorio. Global y solo `SELECT`.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `panel_code` | `VARCHAR(40)` | `PK`, `FK -> observation_panels(code)` | Panel |
| `observation_code` | `VARCHAR(40)` | `PK`, `FK -> observation_codes(code)` | Analito |
| `position` | `SMALLINT` | `NOT NULL` | Orden en la tabla |

Cada entrada de `BR_EXAMS_CATALOG` con resultado numérico apunta a su panel por su `id` (`EXAM_CATALOG_PANELS`, en el mismo módulo, para no crecer el catálogo). El panel de un pedido se resuelve por el nombre del exame (la entrada del catálogo, o un panel con ese nombre); un exame sin panel admite analitos sueltos del catálogo.

#### `encounter_triages`
Pré-triagem de recepción (spec 03, D3): una por atendimento, con el motivo de la consulta. Sus sinais vitais viven en `observations` (`source = TRIAGE`). Tabla de clínica (`tenantColumn()`, `enable_tenant_isolation`).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único; `UNIQUE (clinic_id, id)` |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id() FK -> clinics(id)` | Clínica |
| `encounter_id` | `UUID` | `NOT NULL`, `FK (clinic_id, encounter_id) -> encounters`, `UNIQUE (clinic_id, encounter_id)` | Atendimento (uno por triaje) |
| `patient_id` | `UUID` | `NOT NULL`, `FK (clinic_id, patient_id) -> patients` | Paciente |
| `chief_complaint` | `VARCHAR(500)` | `NOT NULL`, `CHECK` de 1 a 500 caracteres sin espacios extremos | "Motivo da consulta (relato na recepção)" |
| `recorded_by_user_id` | `UUID` | `NOT NULL FK -> users(id)` | Quien la registró |
| `recorded_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Registro y última edición |
| `locked_at` | `TIMESTAMPTZ` | `NULL` | Lo fija `transitionEncounter` al pasar a `IN_PROGRESS`, en la misma transacción |

- **Bloqueo**: editable solo con el atendimento `WAITING` o `CALLED` (el servicio responde `409 TRIAGE_LOCKED` después). Cada guardado bloquea primero la fila del atendimento (`SELECT … FOR UPDATE`), así que dos primeros guardados simultáneos se serializan (el segundo es una actualización) y un guardado que coincide con el inicio de la consulta recibe `409`. El trigger `trg_encounter_triages_locked` rechaza todo `UPDATE` con `locked_at` fijado y todo `DELETE`, también al propietario. El rol de la app tiene `SELECT, INSERT, UPDATE`.
- **Valores**: nunca se editan; una corrección es una medición nueva con `supersedes_id`.
- **Generalización**: la migración `0049` (spec 04, D2) convirtió `vital_sign_measurements` en `observations` solo con cambios de metadatos (catálogo de códigos, `value_text`, rango de referencia, `exam_order_id`).

#### `immunotherapy_courses`
Imunoterapia alérgeno-específica del paciente (spec 04, D7, OD8): el extracto, su fase, el esquema y el estado. Tabla de clínica (`tenantColumn()`, `enable_tenant_isolation`). Solo la leen y escriben médicos con CRM y `PatientChart`; la secretaria no la ve y no existe rol de enfermería.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador; `UNIQUE (clinic_id, id)` |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id() FK -> clinics(id)` | Clínica |
| `patient_id` | `UUID` | `NOT NULL`, `FK (clinic_id, patient_id) -> patients` | Paciente; índice `(clinic_id, patient_id)` |
| `allergens` | `VARCHAR(300)` | `NOT NULL`, no vacío | Alérgenos del extracto |
| `manufacturer` / `lot_number` / `concentration` | `VARCHAR(120/60/60)` | `NOT NULL` | Fabricante, lote y concentración vigentes |
| `phase` | `immunotherapy_phase` | `NOT NULL` | `INDUCTION` (indução) o `MAINTENANCE` (manutenção) |
| `schedule_description` | `VARCHAR(300)` | `NULL` | Esquema descrito por el médico |
| `interval_days` | `SMALLINT` | `NOT NULL`, `CHECK` 1–120 | Intervalo entre aplicaciones; la interfaz propone 7 días en indução y 30 en manutenção (**pendiente de validación clínica, Dra. Adalfa**) |
| `status` | `immunotherapy_course_status` | `NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `PAUSED`, `COMPLETED`, `STOPPED`; los dos últimos cierran el curso |
| `started_by_user_id` | `UUID` | `NOT NULL FK -> users(id)` | Quien lo inició |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `updated_at` es el bloqueo optimista de la edición |

- **Edición**: el médico cambia lote, concentración, fase, intervalo y estado (`IMMUNOTHERAPY_COURSE_UPDATED`); un curso `COMPLETED` o `STOPPED` responde `409 IMMUNOTHERAPY_COURSE_CLOSED`, y una edición sobre una versión vieja `409 IMMUNOTHERAPY_COURSE_STALE`. Nunca se borra: el rol de la app tiene `SELECT, INSERT` y `UPDATE` solo sobre las columnas que el médico cambia (`lot_number`, `concentration`, `phase`, `schedule_description`, `interval_days`, `status`, `updated_at`; migración `0062`, revisión N2), nunca sobre el paciente ni el autor. `UNIQUE (clinic_id, id, patient_id)` es la clave que referencian sus dosis.
- **Próxima fecha**: el día de la clínica (America/Bahia) de la última dosis más `interval_days`, solo con el curso `ACTIVE` (`nextImmunotherapyDoseDate`). Alimenta el retorno que propone el cierre en un clic.

#### `immunotherapy_doses`
Una aplicación, *append-only*, registrada por el médico que la aplicó durante un atendimento del paciente.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador; `UNIQUE (clinic_id, id)` |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id() FK -> clinics(id)` | Clínica |
| `course_id` | `UUID` | `NOT NULL`, `FK (clinic_id, course_id, patient_id) -> immunotherapy_courses` | Curso, del mismo paciente (revisión N2) |
| `patient_id` | `UUID` | `NOT NULL`, `FK (clinic_id, patient_id) -> patients` | Paciente |
| `encounter_id` | `UUID` | `NOT NULL`, `FK (clinic_id, encounter_id) -> encounters` | Atendimento `CALLED` o `IN_PROGRESS` del propio médico (nunca de Psicología: `422`) |
| `dose_number` | `INTEGER` | `NOT NULL`, `>= 1`, `UNIQUE (clinic_id, course_id, dose_number)` | Número dentro del curso |
| `administered_at` | `TIMESTAMPTZ` | `NOT NULL` | Hora de la aplicación (la del servidor, o una de las últimas 6 horas dentro del atendimento) |
| `dose_ml` | `NUMERIC(4,2)` | `NOT NULL`, `CHECK` > 0 y ≤ 5 | Dosis en ml |
| `arm` | `immunotherapy_arm` | `NOT NULL` | `LEFT` o `RIGHT` |
| `lot_number` / `concentration` / `phase` | | `NOT NULL` | Copia de los del curso en el momento de la aplicación |
| `administered_by_professional_id` | `UUID` | `NOT NULL`, `FK (clinic_id, administered_by_professional_id) -> professionals` | Médico que la aplicó; índice `(clinic_id, administered_by_professional_id, observation_ends_at)` |
| `recorded_by_user_id` | `UUID` | `NOT NULL FK -> users(id)` | Cuenta que la registró |
| `observation_ends_at` | `TIMESTAMPTZ` | `NOT NULL`, `>= administered_at` | Fin de la observación: `administered_at` + 30 minutos (**pendiente de validación clínica, Dra. Adalfa**) |

- **Concurrencia**: el registro bloquea el atendimento (nivel 2) y después el curso (nivel 4, `lockImmunotherapyCourse`): dos aplicaciones simultáneas reciben números distintos y una que coincide con el cierre del curso responde `409`.
- **Inmutabilidad**: triggers `trg_immunotherapy_doses_append_only` y `trg_immunotherapy_doses_no_truncate`; el rol de la app solo tiene `SELECT, INSERT`.

#### `immunotherapy_dose_reactions`
La reacción a una dosis, como fila de evento: nunca un `UPDATE` de la dosis. Una por dosis.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador; `UNIQUE (clinic_id, id)` |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id() FK -> clinics(id)` | Clínica |
| `dose_id` | `UUID` | `NOT NULL`, `FK (clinic_id, dose_id, patient_id) -> immunotherapy_doses`, `UNIQUE (clinic_id, dose_id)` | Dosis, del mismo paciente (revisión N2) |
| `patient_id` | `UUID` | `NOT NULL`, `FK (clinic_id, patient_id) -> patients` | Paciente |
| `grade` | `immunotherapy_reaction_grade` | `NOT NULL` | `NONE`, `LOCAL`, `SYSTEMIC` (**gradación pendiente de validación clínica, Dra. Adalfa**) |
| `detail` | `TEXT` | `CHECK`: nulo con `NONE`, obligatorio y no vacío con `LOCAL`/`SYSTEMIC` | Descripción del médico |
| `recorded_by_user_id` | `UUID` | `NOT NULL FK -> users(id)` | Quien la registró |
| `recorded_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Momento del registro |

- **Una por dosis**: el registro bloquea el curso de la dosis; una segunda reacción responde `409 IMMUNOTHERAPY_REACTION_RECORDED`. *Append-only* (`trg_immunotherapy_dose_reactions_append_only`, `…_no_truncate`; `SELECT, INSERT`).
- **"Em observação"**: una dosis sin reacción mantiene al paciente en el inicio de su médico ("Em observação até HH:MM", calculado de `observation_ends_at`) hasta que se registre la reacción, aunque el médico llame al siguiente o recargue la página.

#### `chart_access_grants`
Acceso al prontuario fuera del atendimento con motivo (spec 03, D5; ver [ADR 0003](./adr/0003-acceso-al-prontuario-sin-atendimento-asignado.md)). Tabla de clínica (`tenantColumn()`, `enable_tenant_isolation`) y *append-only*.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador; `UNIQUE (clinic_id, id)` |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id() FK -> clinics(id)` | Clínica |
| `user_id` | `UUID` | `NOT NULL FK -> users(id)` | Cuenta que dio el motivo |
| `professional_id` | `UUID` | `NOT NULL`, `FK (clinic_id, professional_id) -> professionals` | Perfil profesional en la clínica |
| `patient_id` | `UUID` | `NOT NULL`, `FK (clinic_id, patient_id) -> patients` | Paciente |
| `reason_code` | `chart_access_reason` | `NOT NULL` | `CONTINUITY_OF_CARE`, `EXAM_RESULT_REVIEW`, `PATIENT_REQUEST`, `CARE_COORDINATION`, `OTHER` |
| `reason_note` | `VARCHAR(200)` | `NULL`; `CHECK` obligatoria y no vacía con `OTHER` | Nota libre; puede contener PHI y nunca va a la auditoría |
| `granted_at` | `TIMESTAMPTZ` | `NOT NULL` | Momento del motivo |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL`, `CHECK (expires_at > granted_at)` | Final del día de la clínica (America/Bahia) |

- **Inmutabilidad**: triggers `trg_chart_access_grants_append_only` y `trg_chart_access_grants_no_truncate`; el rol de la aplicación solo tiene `SELECT, INSERT`. Un motivo nuevo es una fila nueva.
- **Índice**: `(clinic_id, user_id, patient_id, expires_at)`, el de la consulta de `resolveChartAccess`.

---

### 3.5 Prontuário Psicológico (CRP — Aislamiento Estricto)

Conforme a la **Resolução CFP nº 001/2009**, el registro de Psicología (*Prontuário Psicológico* / *Registro Documental*) debe permanecer estrictamente segregado del prontuário médico y bajo sigilo profesional del psicólogo.

#### `psychology_records`
Tabla físicamente segregada, con cifrado de sobre (*envelope encryption* AES-256-GCM) a nivel de aplicación y **Row-Level Security (RLS)** en PostgreSQL.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `encounter_id` | `UUID` | `UNIQUE FK -> encounters(id) NOT NULL` | Encuentro de Psicología |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente |
| `psychologist_id` | `UUID` | `FK -> professionals(id) NOT NULL` | Psicólogo titular (CRP) |
| `session_number` | `INTEGER` | `NULL` | Número secuencial de sesión |
| `encrypted_payload` | `BYTEA` | `NOT NULL` | JSON cifrado (AES-256-GCM) con evolución psicológica, demanda, procedimientos y encaminhamentos |
| `encryption_iv` | `BYTEA` | `NOT NULL` | Vector de inicialización (12 bytes) |
| `encryption_auth_tag` | `BYTEA` | `NOT NULL` | Tag de autenticación GCM (16 bytes) |
| `encryption_key_id` | `VARCHAR(100)` | `NOT NULL` | Identificador de la clave KMS / versión de KEK utilizada |
| `status` | `VARCHAR(10)` | `NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SIGNED'))` | Estado de firma |
| `signed_at` | `TIMESTAMPTZ` | `NULL` | Fecha de firma |
| `content_hash` | `CHAR(64)` | `NULL` | SHA-256 del contenido plano antes de cifrar (verificación de integridad) |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de creación |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última modificación (solo en `DRAFT`) |

#### `psychology_record_addendums`
Adendas cifradas *append-only* posteriores a la firma del registro psicológico.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `psychology_record_id` | `UUID` | `FK -> psychology_records(id) NOT NULL` | Registro psicológico firmado |
| `psychologist_id` | `UUID` | `FK -> professionals(id) NOT NULL` | Psicólogo autor |
| `encrypted_content` | `BYTEA` | `NOT NULL` | Contenido de la adenda cifrado (AES-256-GCM) |
| `encryption_iv` | `BYTEA` | `NOT NULL` | IV (12 bytes) |
| `encryption_auth_tag` | `BYTEA` | `NOT NULL` | Auth tag (16 bytes) |
| `encryption_key_id` | `VARCHAR(100)` | `NOT NULL` | ID de clave |
| `content_hash` | `CHAR(64)` | `NOT NULL` | SHA-256 del texto plano |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha inmutable |

- **Política PostgreSQL RLS (Defensa en Profundidad)** — migración `0009_psychology_rls.sql`:
  ```sql
  ALTER TABLE psychology_records ENABLE ROW LEVEL SECURITY;

  CREATE POLICY psychology_records_owner ON psychology_records
    USING (psychologist_id = NULLIF(current_setting('app.psychologist_id', true), '')::uuid)
    WITH CHECK (psychologist_id = NULLIF(current_setting('app.psychologist_id', true), '')::uuid);
  ```
  Igual para `psychology_record_addendums`. La aplicación corre como `clinica_chang_app` (sin superusuario ni `BYPASSRLS`) y el servicio fija `app.psychologist_id` por transacción. La función `psychology_record_ownership` expone solo metadatos de titularidad para responder `403` y auditar el intento. El propietario del esquema (migraciones y backups) no está sujeto a la política.
- Columnas operativas añadidas: `users.must_change_password` (`0010`) y `last_editor_id` en `clinical_records` y `psychology_records` (`0011`, control de edición concurrente).
- `clinical_records.copy_forward` (`jsonb`, anulable; spec 03, D7): procedencia del copy-forward por sección, `{ sourceRecordId, sections: [{ key, copiedAt, editedAfterCopy }] }`. La escribe el autosave; el servidor exige que la fuente sea un prontuario `SIGNED` del mismo paciente (otra clínica: 404) y que cada sección la declare el formulario del atendimento. Queda congelada con la firma por el trigger de inmutabilidad y, cuando existe, entra en `content_hash` (un prontuario sin ella conserva el hash anterior a la migración `0044`).
  - Ningún rol (`SECRETARY`, `ADMIN`, `DOCTOR`) puede leer ni listar filas de `psychology_records`.
  - Si un paciente cambia de psicólogo dentro de la clínica, se requiere un registro formal de transferencia de custodia auditable antes de autorizar lectura histórica.

---

### 3.6 Documentos Clínicos y Adjuntos

#### `clinical_documents`
Documentos emitidos al paciente: *Receitas* (simples/especiales), *Atestados*, *Encaminhamentos*, *Pedidos de Exames* y *Laudos de Ultrassom*.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `encounter_id` | `UUID` | `FK -> encounters(id) NOT NULL` | Encuentro origen |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente |
| `professional_id` | `UUID` | `FK -> professionals(id) NOT NULL` | Profesional emisor |
| `document_type` | `VARCHAR(30)` | `NOT NULL CHECK (document_type IN ('PRESCRIPTION','MEDICAL_CERTIFICATE','REFERRAL','EXAM_REQUEST','ULTRASOUND_REPORT','PSYCHOLOGY_DECLARATION','ANAPHYLAXIS_ACTION_PLAN'))` | Tipo de documento |
| `payload` | `JSONB` | `NOT NULL` | Datos estructurados del documento (medicamentos, días de atestado, texto de laudo). En recetas: `prescriptionCategory` (`SIMPLE`, `ANTIMICROBIAL`, `CONTROLLED_SPECIAL`, derivada por el servidor) y, en cada ítem, `catalogId` y la instantánea `controlled` de la clasificación de la Portaria 344 (ver doc 02, §3.1.1). En el *Plano de Ação de Anafilaxia* (spec 04, D7): `anaphylaxisPlan` con `allergens` (las alergias `CONFIRMED` y `ACTIVE` del paciente, leídas `FOR SHARE` y congeladas por el servidor al emitir; sin ninguna, 422 `ANAPHYLAXIS_PLAN_WITHOUT_CONFIRMED_ALLERGIES`) y `rescueMedication` (texto del médico). Las señales leves y graves y las instrucciones son texto fijo, pendiente de validación clínica (Dra. Adalfa) |
| `verification_code` | `VARCHAR(24)` | `UNIQUE NOT NULL` | Código de verificación `<PREFIJO>-XXXX-XXXX-XXXX`: el `verification_prefix` de la clínica emisora (`CC` en la nº 1) y 48 bits aleatorios. Único entre clínicas, de modo que `locate_clinic_by_verification_code` encuentra la clínica a partir del código completo |
| `pdf_sha256` | `CHAR(64)` | `NULL` | SHA-256 del PDF emitido (`ISSUED_PDF` en `clinical_document_files`). `NULL` solo en documentos antiguos sin archivo |
| `issued_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de emisión |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | Fecha de anulación (si fue emitido por error; nunca se borra) |
| `revocation_reason` | `TEXT` | `NULL` | Motivo de anulación |

La antigua columna `pdf_storage_key`, que nunca se escribió, se eliminó en la migración `0014`. El PDF ya no vive en `clinical_documents`, sino en `clinical_document_files`.

#### `clinical_document_files`
Archivos de un documento emitido. La tabla es *append-only*: trigger `BEFORE UPDATE OR DELETE` y `BEFORE TRUNCATE` (`prevent_append_only_mutation()`) más `REVOKE UPDATE, DELETE` al rol `clinica_chang_app`.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `document_id` | `UUID` | `FK -> clinical_documents(id) NOT NULL` | Documento al que pertenece |
| `kind` | `document_file_kind` | `NOT NULL`, `UNIQUE (document_id, kind)` | `ISSUED_PDF` o `LEGACY_REGENERATED_PDF`. La spec 05 añadirá `PADES_SIGNED` |
| `storage_bucket` | `VARCHAR(100)` | `NOT NULL` | Almacén (volumen local hoy, S3 con Object Lock en el futuro) |
| `storage_key` | `TEXT` | `UNIQUE NOT NULL` | Clave opaca sin PHI: `clinics/{clinic_id}/documents/{document_id}/issued.pdf` desde la spec 02. Las claves anteriores, sin prefijo (`documents/{document_id}/…`), siguen siendo válidas y solo las lee la clínica nº 1. El almacén de la clínica rechaza, antes de leer, una clave de otra clínica |
| `sha256` | `CHAR(64)` | `NOT NULL` | SHA-256 de los bytes almacenados. Se recalcula en cada descarga |
| `byte_size` | `BIGINT` | `NOT NULL CHECK (byte_size > 0)` | Tamaño en bytes |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de escritura |

Reglas:
- **Emisión.** El PDF se renderiza una sola vez y de forma determinista (`CreationDate` y `ModDate` son `issued_at`). Se escribe en un almacén de escritura única (`putImmutable` falla si la clave existe). El adaptador local escribe en un archivo temporal `*.partial`, hace `fsync`, lo publica con `link` (que falla de forma atómica si la clave existe) y hace `fsync` del directorio, así que un corte nunca deja un archivo incompleto bajo la clave; como mucho, un `*.partial` huérfano que la reconciliación borra. Después, en una transacción, se insertan el documento, la fila `ISSUED_PDF` y la auditoría `DOCUMENT_CREATED`. Si la transacción falla, queda un objeto huérfano inofensivo, porque su clave lleva el UUIDv7 del documento. La reconciliación (`reconcile-orphans`) lista los objetos sin fila en `clinical_document_files` y solo los borra con `--apply`, auditando cada borrado como `DOCUMENT_ORPHAN_OBJECT_DELETED`. Nunca toca un objeto referenciado ni uno con menos de una hora, cuya transacción podría seguir en curso.
- **Descarga.** La descarga autenticada y la del enlace compartido usan la misma función (`getIssuedDocumentPdf`). Sirve los bytes almacenados y nunca vuelve a renderizar. Si el SHA-256 no coincide con la fila (o, en `ISSUED_PDF`, con `clinical_documents.pdf_sha256`), responde 500 ("Falha de integridade do documento. Contate o administrador.") y audita `DOCUMENT_PDF_INTEGRITY_FAILED`. Un documento sin archivo responde 409.
- **Documentos antiguos.** El backfill (`backfill-pdfs`; en producción, `node /app/docker/documents-maintenance.cjs backfill-pdfs`, ver el doc 09) es idempotente. Renderiza una vez cada documento sin archivo, con los datos actuales de la clínica y del paciente, y lo guarda como `LEGACY_REGENERATED_PDF` con la auditoría `DOCUMENT_PDF_BACKFILLED`. Por construcción, ese archivo no coincide con el `pdf_sha256` original. Si una ejecución anterior murió después de guardar el objeto y antes de insertar la fila, el reintento adopta el objeto existente solo si es idéntico byte a byte al PDF recién renderizado; si no, informa `StoredObjectMismatchError` y no inserta nada.
- **Firma PAdES (spec 05).** La firma será una actualización incremental sobre los bytes de `ISSUED_PDF`, guardada como un archivo nuevo. El original no cambia y su hash sigue siendo verificable a través del `ByteRange`.

#### `attachments`
Archivos binarios clínicos almacenados en Object Storage privado cifrado (imágenes DICOM/JPEG/PNG de Ultrassom, PDFs de exámenes externos).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `patient_id` | `UUID` | `FK -> patients(id) NOT NULL` | Paciente |
| `encounter_id` | `UUID` | `FK -> encounters(id) NULL` | Encuentro asociado |
| `clinical_record_id` | `UUID` | `FK -> clinical_records(id) NULL` | Prontuário asociado |
| `category` | `VARCHAR(30)` | `NOT NULL CHECK (category IN ('ULTRASOUND_IMAGE','EXTERNAL_EXAM','CONSENT_FORM','OTHER'))` | Clasificación |
| `file_name` | `TEXT` | `NOT NULL` | Nombre original sanitizado |
| `mime_type` | `VARCHAR(100)` | `NOT NULL` | Tipo MIME validado (`image/jpeg`, `image/png`, `application/pdf`) |
| `size_bytes` | `BIGINT` | `NOT NULL CHECK (size_bytes > 0)` | Tamaño en bytes |
| `storage_bucket` | `VARCHAR(100)` | `NOT NULL` | Bucket S3 privado |
| `storage_key` | `TEXT` | `UNIQUE NOT NULL` | Ruta opaca sin PHI: `clinics/{clinic_id}/{categoría}/{uuid}.{ext}` desde la spec 02 (antes, `{categoría}/{uuid}.{ext}`, que sigue siendo válida solo para la clínica nº 1). Una descarga rechaza una clave de otra clínica |

| `sha256_checksum` | `CHAR(64)` | `NOT NULL` | Integridad del archivo |
| `uploaded_by` | `UUID` | `FK -> users(id) NOT NULL` | Usuario que subió el archivo |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de carga |

#### `clinical_record_images`
Imágenes del laudo de un prontuario (spec 04, D8; ticket 19): cada una es un adjunto (`attachments`, categoría `ULTRASOUND_IMAGE`) con su lugar en el laudo, su leyenda y si el PDF del laudo la incluye. Tabla de clínica (`enable_tenant_isolation`).

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7), `UNIQUE (clinic_id, id)` | Identificador |
| `clinic_id` | `UUID` | `NOT NULL DEFAULT app_current_clinic_id()` | Clínica |
| `clinical_record_id` | `UUID` | `NOT NULL`, `FK (clinic_id, clinical_record_id, patient_id) -> clinical_records` | Prontuario, del mismo paciente (revisión N2) |
| `patient_id` | `UUID` | `NOT NULL`, `FK (clinic_id, patient_id) -> patients` | Paciente (clave del `PatientChart`) |
| `attachment_id` | `UUID` | `NOT NULL`, `FK (clinic_id, attachment_id, patient_id) -> attachments`, `UNIQUE (clinic_id, attachment_id)` | Archivo, del mismo paciente |
| `position` | `SMALLINT` | `NOT NULL CHECK (position >= 1)`; índice único parcial `(clinic_id, clinical_record_id, position) WHERE removed_at IS NULL` | Orden en el laudo, desde 1; una imagen retirada conserva el que tenía |
| `caption` | `VARCHAR(300)` | `NULL`, no vacía | Leyenda |
| `include_in_report` | `BOOLEAN` | `NOT NULL DEFAULT false` | El PDF del laudo la incrusta |
| `added_by_user_id` | `UUID` | `FK -> users(id) NOT NULL` | Quién la subió |
| `removed_at`, `removed_by_user_id` | `TIMESTAMPTZ`, `UUID` | `NULL`, los dos o ninguno; `FK -> users(id)` | Retirada del laudo en borrador (revisión N4) y quién la retiró |
| `created_at`, `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

- **Congelada con la firma:** el trigger `trg_clinical_record_images_signed` (`prevent_signed_record_image_mutation()`) rechaza (`42501`) todo `INSERT` o `UPDATE` cuando el prontuario está `SIGNED`, también para el propietario del esquema, y todo `DELETE`; una imagen nunca cambia de prontuario, paciente ni archivo, y una retirada no vuelve. Lee el estado del prontuario `FOR SHARE` (migración `0062`, revisión N3), así que una escritura que no tomó el bloqueo del prontuario espera a la firma en curso y luego la ve. El rol de la app tiene `SELECT, INSERT, UPDATE`. El servicio responde antes `409 CLINICAL_RECORD_IMMUTABLE`.
- **Retirar una imagen (revisión N4):** `DELETE /api/v1/clinical-records/{id}/images/{imageId}`, solo en borrador y por el médico del prontuario. La fila queda marcada (`removed_at`), sale del laudo y del PDF, y las siguientes cierran el orden. El archivo sigue en el prontuario, porque `attachments` es *append-only*; la lista de "Imagens anteriores" lo omite (`removedAttachmentIds`) y la exportación integral lo sigue listando. Una imagen ya retirada responde `409 REPORT_IMAGES_CHANGED`, la de otro prontuario `404`. Auditoría `CLINICAL_RECORD_IMAGE_REMOVED`.
- **Límites:** el navegador comprime cada imagen a JPEG (lado mayor 1600 px); el servidor acepta solo JPEG o PNG de hasta 1 MB, 12 por envío y 40 por prontuario, y el PDF incrusta como máximo 8 imágenes elegidas (`MAX_REPORT_PDF_IMAGES`), así que un laudo emitido pesa pocos megabytes.
- **Concurrencia:** subir, reorganizar y retirar bloquean la fila del prontuario (nivel 3 de `src/db/row-locks.ts`, `lockClinicalRecord`), igual que la firma: dos cargas simultáneas reciben posiciones consecutivas, dos reorganizaciones no dejan posiciones repetidas, de dos retiradas de la misma imagen una recibe `409`, y la que compite con la firma recibe `409`. La emisión del PDF del laudo también bloquea el prontuario (revisión N11), así que incrusta la elección ya confirmada.
- **PDF:** al emitir un `ULTRASOUND_REPORT`, el servicio de documentos lee por el `PatientChart` las imágenes elegidas del prontuario del atendimento, en orden, y las añade tras la firma en páginas "Imagens do exame", numeradas con su leyenda. `DOCUMENT_CREATED` registra `reportImageCount` y los ids.
- **Auditoría:** `CLINICAL_RECORD_IMAGE_ADDED` (una por imagen: posición, tipo, tamaño y hash), `CLINICAL_RECORD_IMAGES_REORDERED` (recuentos, sin leyendas) y `ATTACHMENT_LISTED` al leerlas. La secretaria no las ve (`ultrasound_reports:read` es del médico).

---

### 3.7 Catálogos de Referencia

#### `cid10_codes`
| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `code` | `VARCHAR(10)` | `PK` | Código CID-10 (p. ej., `J30.4`, `I10`) |
| `description_pt` | `TEXT` | `NOT NULL` | Descripción oficial DATASUS en PT-BR |
| `category` | `VARCHAR(10)` | `NULL` | Categoría padre (3 caracteres) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Vigencia; `FALSE` cuando DATASUS deja de listar el código (nunca se borra) |
| `sex_restriction` | `biological_sex` | `NULL`, `CHECK IN ('FEMALE','MALE')` | Único sexo al que se aplica (DATASUS `RESTRSEXO`); el SOAP avisa sin bloquear (0049) |
| `synonyms` | `TEXT[]` | `NOT NULL DEFAULT '{}'` | Nombres de uso diario y siglas (AVC, DPOC…) del fichero del catálogo; solo para la búsqueda, nunca se muestran (0050, review I10) |
| `search_text` | `TEXT` | `GENERATED ALWAYS AS (cid10_search_text(description_pt, synonyms)) STORED` | Descripción y sinónimos sin acentos y en minúsculas, con índice trigram GIN `idx_cid10_codes_search_text_trgm` (0050) |

El catálogo completo de DATASUS (≈14.200 códigos) lo carga el `bootstrap` desde `docker/cid-ciap-catalog.json` (fuente y licencia en docs/02 §2.2.1). La búsqueda prioriza el código exacto con o sin punto (índice `idx_cid10_codes_compact_code` sobre `replace(code, '.', '')`), después los códigos más usados por el profesional en sus prontuarios de los últimos 12 meses (calculado en la consulta sobre `idx_clinical_records_clinic_professional_created`), el prefijo de código y la similitud de la descripción o de un sinónimo.

#### `ciap2_codes`
| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `code` | `VARCHAR(10)` | `PK` | Código CIAP-2 (p. ej., `R97`, `K86`) |
| `description_pt` | `TEXT` | `NOT NULL` | Descripción oficial e-SUS en PT-BR |
| `chapter` | `CHAR(1)` | `NOT NULL` | Capítulo anatómico/clínico |
| `component` | `SMALLINT` | `NOT NULL` | Componente (1–7) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Vigencia |

- **Índices**: `GIN (description_pt gin_trgm_ops)` en ambas tablas para autocompletado instantáneo (< 20 ms) durante la consulta.

---

### 3.8 Auditoría Inmutable (LGPD)

#### `audit_logs`
Registro *append-only* de toda lectura, creación, modificación, exportación o intento denegado sobre datos personales y sensibles.

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id` | `UUID` | `PK` (UUIDv7) | Identificador único |
| `clinic_id` | `UUID` | `FK -> clinics(id) NULL` | Clínica del evento; `NULL` = evento de plataforma (login, CLI). Política `tenant_isolation` con `IS NOT DISTINCT FROM`: una clínica ve solo sus eventos |
| `actor_id` | `UUID` | `FK -> users(id) NULL` | Usuario autenticado (`NULL` si fallo pre-auth) |
| `actor_role` | `VARCHAR(30)` | `NULL` | Rol activo en la operación |
| `action` | `VARCHAR(60)` | `NOT NULL` | Código de la acción (`PATIENT_VIEWED`, `CLINICAL_RECORD_SIGNED`, `PSYCHOLOGY_RECORD_VIEWED`, `DOCUMENT_EXPORTED`, `LOGIN_FAILED`, etc.). Los valores válidos salen del registro tipado `AUDIT_ACTIONS` (`src/lib/audit/audit-actions.ts`), y solo `recordAuditEvent` escribe filas. |
| `resource_type` | `VARCHAR(40)` | `NOT NULL` | Entidad afectada (`patient`, `clinical_record`, `psychology_record`, etc.). Los valores válidos salen del registro tipado `AUDIT_RESOURCE_TYPES` (`src/lib/audit/audit-resource-types.ts`). Las variantes históricas (p. ej. `PATIENT`) no se reescriben: se mapean al tipo canónico al filtrar y al mostrar. |
| `resource_id` | `UUID` | `NULL` | ID del recurso afectado |
| `patient_id` | `UUID` | `NULL` | ID del paciente titular (facilita reportes LGPD de acceso por titular) |
| `ip_address` | `INET` | `NULL` | Dirección IP del cliente |
| `user_agent` | `TEXT` | `NULL` | Agente de usuario |
| `metadata` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` | Contexto técnico mínimo (campos modificados, códigos HTTP). **Prohibido almacenar texto clínico plano en `metadata`.** |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Marca temporal inmutable |

- **Particionamiento y Permisos**:
  - Particionada por rango anual en `created_at` (`PARTITION BY RANGE (created_at)`) para facilitar archivado frío sin degradar consultas.
  - El rol de base de datos de la aplicación solo tiene permisos `INSERT` y `SELECT` sobre `audit_logs` (`REVOKE UPDATE, DELETE ON audit_logs FROM clinica_chang_app;`).
- **Índices**:
  - `INDEX idx_audit_patient_time ON audit_logs (patient_id, created_at DESC) WHERE patient_id IS NOT NULL;`
  - `INDEX idx_audit_actor_time ON audit_logs (actor_id, created_at DESC);`
  - `INDEX idx_audit_resource ON audit_logs (resource_type, resource_id, created_at DESC);`

---

## 4. Resumen de Reglas de Integridad y Retención

| Regla | Mecanismo en PostgreSQL | Base Regulatoria |
|---|---|---|
| Prohibido editar/borrar prontuário firmado | Trigger `BEFORE UPDATE OR DELETE` en `clinical_records` y `psychology_records` cuando `status = 'SIGNED'` | CFM Res. nº 1.821/2007 |
| Adendas estrictamente *append-only* | Trigger + `REVOKE UPDATE, DELETE` en `*_addendums` | CFM / Lei nº 13.787/2018 |
| Aislamiento de Psicología | Tabla segregada + RLS clínica **y** psicóloga con `FORCE ROW LEVEL SECURITY` (desde `0032`) + cifrado AES-256-GCM en app | CRP Res. nº 001/2009 |
| Prohibido eliminar pacientes con historial | Trigger `BEFORE DELETE` en `patients` verificando registros clínicos/psicológicos | CFM (20 años) + LGPD Art. 16 |
| Alergia declarada revisada una sola vez | Trigger `BEFORE UPDATE OR DELETE` + `REVOKE DELETE` en `patient_allergy_reports` | Trazabilidad clínica (CFM) |
| Auditoría inalterable | `REVOKE UPDATE, DELETE` en `audit_logs` | LGPD Art. 37 y Art. 46 |
| Aislamiento entre clínicas | `clinic_id` + RLS `tenant_isolation` (*restrictive*) en cada tabla de clínica; ajuste de transacción `app.clinic_id` | LGPD (cada clínica es controladora) |
| PDF emitido inmutable | Trigger + `REVOKE UPDATE, DELETE` en `clinical_document_files`; almacén de escritura única; SHA-256 verificado en cada descarga | CFM Res. nº 2.381/2024 / ICP-Brasil (spec 05) |
| Eliminación verificable de clínica suspendida | Función exclusiva del propietario `purge_suspended_clinic(p_clinic_id uuid) RETURNS jsonb` (`REVOKE ALL FROM PUBLIC`, migración `0075`); los triggers de inmutabilidad/*append-only* permiten `DELETE` únicamente si `current_user = 'clinica_chang_owner'`, la GUC transaccional `app.clinic_purge_id` coincide con el `clinic_id` de la fila (o con un usuario huérfano en `app.clinic_purge_orphan_user_id` para `user_terms_acceptances` y `audit_logs` de plataforma) y la clínica está en `status = 'SUSPENDED'`. `UPDATE` y `TRUNCATE` siguen bloqueados siempre, y `clinica_chang_app` no tiene `EXECUTE` ni puede suplantar la GUC | LGPD / DPA Cláusula 10.2(c) |
| Cero colisiones entre secretarias | `version` optimista + `EXCLUDE USING gist` en `appointments` | Operación concurrente |
