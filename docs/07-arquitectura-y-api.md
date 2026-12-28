# 07 — Arquitectura del Sistema y Especificación de la API

Este documento describe la arquitectura técnica pragmática recomendada para **CuraDesk**, la especificación de su API REST/SSE y el plan de seguridad, cumplimiento **LGPD**, respaldos y recuperación ante desastres.

---

## 1. Stack Tecnológico Recomendado

El stack prioriza **bajo mantenimiento operativo**, **seguridad de tipos de extremo a extremo**, **costos predecibles** para una clínica de 3 a 10 profesionales y **cumplimiento LGPD** con residencia de datos en Brasil.

| Capa | Tecnología Recomendada | Justificación Pragmática |
|---|---|---|
| **Aplicación Full-Stack** | **Next.js (App Router) + React + TypeScript** | Un único repositorio y despliegue para interfaz y API (`/api/v1/*`), reduciendo complejidad operativa y compartiendo tipos y validaciones. |
| **UI y Estilos** | **Tailwind CSS + shadcn/ui** | Componentes accesibles, rápidos de operar con teclado (crítico para recepción) y sin dependencia de librerías pesadas de terceros. |
| **Base de Datos** | **PostgreSQL 16** (administrado en `sa-east-1`, São Paulo) | Integridad relacional estricta, `JSONB` para payloads por especialidad, `pg_trgm` para búsqueda CID-10/pacientes, **Row-Level Security (RLS)** para Psicología y `LISTEN/NOTIFY` para tiempo real. |
| **ORM y Validación** | **Drizzle ORM + Zod** | Drizzle genera SQL limpio con mínimo *overhead* y soporta transacciones con variables de sesión RLS (`SET LOCAL`). Zod valida simultáneamente formularios, contratos de API y `specialty_payload`. |
| **Tiempo Real (Cola)** | **Server-Sent Events (SSE) + PostgreSQL `LISTEN/NOTIFY`** | Ideal para 1–10 usuarios concurrentes (ver sección 1.1). |
| **Almacenamiento de Archivos** | **AWS S3 (`sa-east-1` — São Paulo)** | Bucket estrictamente privado, cifrado SSE-KMS, residencia de datos en Brasil (LGPD) y URLs prefirmadas de corta duración para imágenes de Ultrassom y PDFs. |
| **Generación de PDF** | **`@react-pdf/renderer`** (en servidor) | Genera *Receitas*, *Atestados*, *Encaminhamentos* y *Laudos de Ultrassom* de forma determinista y rápida (< 300 ms), sin necesidad de mantener Chromium/Puppeteer en memoria. |
| **Autenticación** | **Better Auth** (o sesión propia sobre PostgreSQL) + **Argon2id** + **TOTP MFA** | Cookies `HttpOnly`/`Secure`, control total sobre timeouts de sesión y revocación inmediata sin depender de SaaS externos con datos fuera de Brasil. |
| **Pruebas** | **Vitest** (unidad, integración con la base por worktree y componentes en jsdom) + **Playwright** (E2E) + **`@axe-core/playwright`** | El E2E de la consulta típica fija el techo de la spec 03 (≤ 10 acciones, ≤ 8 clics) y repite la consulta solo con teclado; axe falla ante cualquier violación `serious` o `critical` en el Início, el workspace, el prontuario de lectura, la paleta `Ctrl+K`, la triaje y el cierre. |

### 1.1 ¿Por qué SSE + PostgreSQL `LISTEN/NOTIFY` en lugar de WebSockets + Redis?

Para la sincronización en tiempo real entre recepción (1 o más secretarias) y consultorios (3 a 10 profesionales):
1. **Flujo asimétrico natural**: Las mutaciones (check-in, llamar paciente, iniciar/finalizar consulta, cambiar de sala) ocurren vía peticiones `POST`/`PATCH` estándar (con autenticación, RBAC, auditoría e idempotencia); el canal en tiempo real solo necesita **empujar notificaciones** de servidor a clientes.
2. **Cero infraestructura adicional**: Al usar `LISTEN/NOTIFY` de PostgreSQL, no se requiere desplegar ni operar un clúster de Redis ni un servidor WebSocket dedicado.
3. **Reconexión resiliente**: La API nativa `EventSource` del navegador reconecta automáticamente ante microcortes de internet en la clínica, reenviando `Last-Event-ID` para resincronizar el estado actual de la fila sin pérdida de eventos.

---

## 2. Diagrama de Arquitectura del Sistema

```mermaid
flowchart LR
    subgraph Clinic["Clínica (Bahía, Brasil)"]
        REC["Recepción (1..N Secretarias)\nNavegador Web"]
        DOC["Consultórios Médicos (3..10)\nMedicina Geral / Alergia / Ultrassom"]
        PSI["Consultório Psicologia (CRP)\nNavegador Web + MFA"]
    end

    subgraph Cloud["AWS Região sa-east-1 (São Paulo — LGPD)"]
        EDGE["HTTPS / TLS 1.3\nReverse Proxy / WAF"]

        subgraph App["Next.js Full-Stack Server (Contenedor)"]
            UI["App Router UI\n(React + Tailwind + shadcn/ui)"]
            API["REST API /api/v1\n+ Zod Validation"]
            AUTH["Auth (Argon2id + MFA)\nRBAC / ABAC Guard"]
            SSE["SSE Broker\n/api/v1/queue/events"]
            PDF["PDF Generator\n(Receitas / Atestados / Laudos)"]
            CRYPTO["App-Level Crypto\nAES-256-GCM (Psicologia)"]
            AUDIT["Audit Middleware\n(Append-Only)"]
        end

        PG[("PostgreSQL 16 Administrado\nRLS + LISTEN/NOTIFY + PITR")]
        KMS["AWS KMS\nClaves de Cifrado"]
        S3[("AWS S3 Privado\nImágenes Ultrassom + PDFs\nSSE-KMS + Versioning")]
    end

    REC -->|HTTPS + SSE| EDGE
    DOC -->|HTTPS + SSE| EDGE
    PSI -->|HTTPS + SSE| EDGE

    EDGE --> UI
    EDGE --> API
    EDGE --> SSE

    API --> AUTH
    AUTH --> AUDIT
    API --> PG
    API --> PDF
    API --> CRYPTO
    CRYPTO --> KMS
    PDF --> S3
    API -.->|Pre-signed URLs| S3
    PG <-->|LISTEN / NOTIFY| SSE
    AUDIT --> PG
```

---

## 3. Especificación de la API (v1)

### 3.1 Convenciones Generales

- **Prefijo base**: `/api/v1`
- **Formato**: `application/json; charset=utf-8` (excepto descargas PDF y stream `text/event-stream`).
- **Errores**: RFC 7807 (`application/problem+json`) con `type`, `title`, `status`, `detail` y `errors[]` por campo.
- **Concurrencia e Idempotencia**:
  - Cabecera `Idempotency-Key` (UUID) recomendada en operaciones críticas (`POST /appointments`, `POST /encounters`, `POST /clinical-records/:id/sign`).
  - Control optimista mediante `version` en el cuerpo de `PATCH /appointments/:id` y mutaciones de `encounters` (devuelve `409 Conflict` si otra secretaria modificó el registro previamente).
- **Paginación**: Basada en cursor (`?cursor=<uuid>&limit=25`, máximo `100`).
- **Fechas**: ISO-8601 con zona horaria (`2026-11-26T14:30:00-03:00` o UTC `Z`).

### 3.2 Endpoints por Dominio

#### A. Autenticación y Sesión (`Auth`)
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `POST` | `/auth/login` | Público | Autentica con email/contraseña. Si el usuario tiene MFA y no envía `totpCode` ni `recoveryCode`, responde 401 `MFA_REQUIRED`; el cliente reenvía las credenciales con el código y solo entonces se emite la cookie de sesión. Un código inválido da `MFA_INVALID` y el exceso de intentos, 429 `MFA_RATE_LIMITED`. Un usuario sin texto `@` solo se resuelve como `<usuario>@<dominio por defecto>`; ya no se busca por la parte local de otros dominios. Con una sola clínica activa la sesión nace en ella; con varias nace sin clínica (`clinicSelectionRequired: true`, la UI lleva a `/selecionar-clinica`) salvo que el cuerpo traiga un `clinicId` del que el usuario sea miembro (pestaña que vuelve a entrar); sin ninguna, 403. |
| `GET` | `/auth/mfa` | Autenticado | Estado de la MFA del usuario (activa, obligatoria, códigos de recuperación restantes). |
| `POST` | `/auth/mfa/setup` | Autenticado | Genera un secreto TOTP pendiente y devuelve la clave, la URI `otpauth://` y el QR. |
| `POST` | `/auth/mfa/enable` | Autenticado | Activa la MFA con un primer código válido, cierra las demás sesiones y devuelve una sola vez 10 códigos de recuperación. |
| `POST` | `/v1/admin/users/:id/mfa-reset` | `ADMIN` | Reinicia la MFA de otro usuario. Exige el TOTP propio del administrador y cierra las sesiones del usuario. |
| `POST` | `/auth/logout` | Autenticado | Revoca la sesión actual en base de datos y limpia cookie. |
| `GET` | `/auth/me` | Autenticado | Devuelve el actor con los roles y el perfil `professional` de la clínica activa, y esa clínica (`id`, `displayName`). Sin clínica activa responde 409 `CLINIC_SELECTION_REQUIRED`. |
| `POST` | `/auth/active-clinic` | Autenticado | Cambia la clínica activa de la sesión (`{ clinicId }`) sin rotar el token. Comprueba la pertenencia con `list_user_clinics`, audita `CLINIC_SELECTED` en la clínica destino e indica si sus roles exigen MFA. Una clínica ajena, suspendida o inexistente da 404 `CLINIC_NOT_AVAILABLE`. |
| `POST` | `/auth/password` | Autenticado | Cambio de contraseña con validación de contraseña actual. |

#### B. Pacientes y Resumen Clínico (`Patients`)
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `GET` | `/patients` | `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST`, `ADMIN` | Búsqueda rápida por nombre, *nome social*, CPF, CNS o teléfono (`?q=`). |
| `POST` | `/patients` | `SECRETARY`, `ADMIN` | Crea paciente con validación de dígito verificador de CPF/CNS y responsable si es menor. |
| `GET` | `/patients/:id` | `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST`, `ADMIN` | Obtiene ficha demográfica e-SUS/CadSUS (registra evento `PATIENT_VIEW`). |
| `PATCH` | `/patients/:id` | `SECRETARY`, `ADMIN` | Actualiza datos demográficos y de contacto. |
| `GET` | `/patients/:id/summary` | `DOCTOR`, `PSYCHOLOGIST` | Devuelve resumen clínico transversal: `patient_allergies` activas, `patient_conditions` activas y últimos encuentros médicos (excluye Psicología). Sin atendimento hoy ni motivo vigente responde 403 `CHART_ACCESS_REASON_REQUIRED` (spec 03, D5). |
| `GET` | `/patients/:id/observations` | `DOCTOR` | Series de observaciones para la pestaña "Evolução" (spec 04, D3): por código, los puntos vigentes (sin los sustituidos ni las retracciones), del más antiguo al más reciente, con origen (`TRIAGE`, `CONSULTATION`, `EXAM_RESULT`), autor, rango de referencia e interpretación, y la serie derivada `BMI` (`derived: true`), calculada al leer y nunca guardada. Filtros opcionales `?codes=A,B`, `?category=` (`VITAL`, `LAB`, …), `?from=` y `?to=` (ISO 8601 con zona); un filtro inválido da 422. Exige `PatientChart` (ADR 0003): sin atendimento hoy ni motivo vigente, 403 `CHART_ACCESS_REASON_REQUIRED`; SECRETARY y ADMIN, 403; paciente de otra clínica, 404. Audita `OBSERVATIONS_VIEWED` con el recuento de filas y de códigos, sin valores. `GET /patients/:id/vital-signs` responde lo mismo que antes, leído con el mismo servicio. |
| `GET` | `/exam-orders/:id/result-values` | `DOCTOR` | Tabla de resultados por analito de un pedido de exame (spec 04, D4): el panel del exame (`panel`, `panelCodes`), cada analito `LAB` activo del catálogo con su unidad, sus respuestas si es codificado, el rango por defecto para el paciente (adulto, por sexo; pendiente de validación clínica) y su valor vigente en el pedido, y `hasAbnormalValues`. Exige `PatientChart`; SECRETARY, PSYCHOLOGIST y ADMIN, 403; pedido de otra clínica, 404. Audita `OBSERVATIONS_VIEWED` con `examOrderId` y el recuento, sin valores. |
| `POST` | `/exam-orders/:id/result-values` | `DOCTOR` | Registra los valores: `{ collectedAt: 'AAAA-MM-DD', values: [{ code, value? \| valueCode?, referenceLow?, referenceHigh?, referenceText?, interpretation? }] }`. Un rango omitido toma el por defecto; un valor vacío retracta el vigente. Bajo el bloqueo del pedido: un valor idéntico no crea fila; uno distinto es una corrección (`supersedes_id`, `OBSERVATION_CORRECTED`). Pasa el pedido de `PENDING` a `RESULT_RECEIVED`. La pestaña "Exames" y la bandeja ("Valores" en un resultado para revisar, tras `POST /exam-orders/:id/review-access`) usan esta misma tabla. Pedido `CANCELLED`, 409 `EXAM_ORDER_CANCELLED`; analito desconocido, valor fuera del rango posible o respuesta inválida, 422. Audita `EXAM_RESULT_VALUES_RECORDED` con recuentos. Responde la tabla guardada. |
| `GET` | `/patients/:id/external-exam-results?examName=` | `DOCTOR` | Tabla vacía de un resultado externo (sin pedido todavía): el panel del exame y los rangos por defecto del paciente. Exige `PatientChart`. |
| `POST` | `/patients/:id/external-exam-results` | `DOCTOR` | "Registrar resultado externo": el cuerpo del `POST` de `result-values` más `examName`. Crea el pedido ya `RESULT_RECEIVED` con `external_request = true` y escribe sus valores en la misma transacción (201); el mismo exame con la misma fecha de coleta reutiliza ese pedido. Audita `EXAM_ORDER_CREATED` y `EXAM_RESULT_VALUES_RECORDED`. |
| `GET` | `/patients/:id/chart-access` | `DOCTOR`, `PSYCHOLOGIST` | Adónde lleva la búsqueda `Ctrl+K`: `{ basis: "ASSIGNED_ENCOUNTER", encounterId }`, `{ basis: "GRANT", grantId }` o `{ basis: "NONE" }`. No lee contenido clínico. Paciente de otra clínica: 404. |
| `POST` | `/patients/:id/chart-access` | `DOCTOR`, `PSYCHOLOGIST` | `{ reasonCode, reasonNote? }`: abre el prontuario hasta el final del día de la clínica (`chart_access_grants`) y audita `CHART_ACCESS_GRANTED` solo con el código. `OTHER` sin nota o una nota de más de 200 caracteres: 422. ADMIN y SECRETARY: 403. |
| `POST` | `/patients/:id/allergies` | `DOCTOR` | Registra nueva alergia del paciente. |
| `PATCH` | `/patients/:id/allergies/:allergyId` | `DOCTOR` | Actualiza severidad o estado (`ACTIVE`/`RESOLVED`/`REFUTED`). |
| `GET` | `/patients/:id/allergies` | `DOCTOR` | Lista las alergias registradas (`data`) y las declaradas por el paciente pendientes de revisión (`patientReported`). |
| `POST` | `/patients/:id/allergy-reports/:reportId/review` | `DOCTOR` | Revisa una alergia declarada: `{ outcome: "CONFIRMED", allergies: [...] }` crea las alergias y confirma el informe; `{ outcome: "DISMISSED", reason }` lo descarta. Una sola revisión por informe (409 si ya se revisó). |
| `POST` | `/patients/:id/conditions` | `DOCTOR` | Añade condición crónica/diagnóstico persistente (CID-10 / CIAP-2). |
| `PATCH` | `/patients/:id/conditions/:conditionId` | `DOCTOR` | Actualiza estado evolutivo de una condición. |

#### C. Agenda y Horarios (`Agenda`)
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `GET` | `/schedules` | Todos | Lista disponibilidad semanal de profesionales (`?professionalId=&specialtyId=`). |
| `PUT` | `/schedules/:professionalId` | `ADMIN`, `SECRETARY` | Configura o actualiza bloques horarios del profesional. |
| `GET` | `/appointments` | `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST`, `ADMIN` | Lista citas por rango de fechas (`?from=&to=&professionalId=&status=`). |
| `POST` | `/appointments` | `SECRETARY`, `ADMIN` | Agenda nueva cita (valida solapamiento y horario del profesional). |
| `PATCH` | `/appointments/:id` | `SECRETARY`, `ADMIN` | Reagenda horario, cambia sala o confirma cita (requiere `version`). |
| `POST` | `/appointments/:id/cancel` | `SECRETARY`, `ADMIN` | Cancela cita registrando `cancellation_reason`. |

#### D. Fila de Atención y *Encaminhamento* en Tiempo Real (`Queue / Encounters`)
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `GET` | `/queue/events` | `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST` | **Stream SSE** (`text/event-stream`). Emite eventos `ENCOUNTER_CHECKED_IN`, `ENCOUNTER_CALLED`, `ENCOUNTER_STARTED`, `ENCOUNTER_FINISHED`, `ENCOUNTER_REASSIGNED`. Los profesionales solo reciben eventos de su cola; las secretarias reciben toda la clínica. |
| `GET` | `/encounters` | `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST` | Snapshot inicial de la fila del día (`?date=&status=&professionalId=`). |
| `POST` | `/encounters` | `SECRETARY` | Realiza **check-in / encaminhamento** desde una cita (`appointment_id`) o como *encaixe*, asignando `room_id`, `priority_level` y `queue_number`. |
| `POST` | `/encounters/:id/call` | `DOCTOR`, `PSYCHOLOGIST` | Cambia estado a `CALLED` y registra `called_at` (notifica a recepción/panel). |
| `POST` | `/encounters/:id/start` | `DOCTOR`, `PSYCHOLOGIST` | Cambia estado a `IN_PROGRESS` y registra `started_at`. |
| `POST` | `/encounters/:id/finish` | `DOCTOR`, `PSYCHOLOGIST` | Cambia estado a `FINISHED` y registra `finished_at`. |
| `POST` | `/encounters/:id/close` | `DOCTOR` (titular) | Cierre en un clic (spec 03, D10): `{ recordExpectedUpdatedAt, encounterVersion, followUp: { days } \| null, promotePrimaryCid, callNext }`. En **una** transacción firma el borrador (con sus mediciones), promueve el CID principal si se pide, crea el `RETURN_SUGGESTION` y pasa a `FINISHED` (sincroniza la cita); si algo falla no queda nada firmado. Tras el commit, con `callNext`, llama al siguiente `WAITING` del profesional en el orden de `Alt+C` (`FOR UPDATE SKIP LOCKED`). Responde `{ encounter, nextCalled \| null }`; `409 CLINICAL_RECORD_STALE` si el borrador cambió. Las auditorías de firma y transición llevan `via: "ONE_CLICK_CLOSE"`. Psicología: `422`. |
| `POST` | `/encounters/:id/no-show` | `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST` | Marca paciente ausente tras llamado. |
| `PATCH` | `/encounters/:id/reassign-room` | `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST` | Reasigna *consultório* o prioridad en caliente (requiere `version`). |
| `GET` | `/encounters/:id/triage` | `DOCTOR`, `SECRETARY` (si `reception_pre_triage_enabled`) | Pré-triagem del atendimento: `{ triage, asksHeadCircumference }`, con los valores vigentes y los avisos `VitalFlag`. Audita `TRIAGE_VIEWED` si existe. Psicología: `422 TRIAGE_NOT_AVAILABLE`. Fuera de la ventana de recepción (un atendimento con check-in hoy aún `WAITING` o `CALLED`), la triaje es parte del prontuario: exige acceso según el ADR 0003 (`403 CHART_ACCESS_REASON_REQUIRED`) y la auditoría lleva `accessBasis`; lo mismo vale para `PUT` en un atendimento de otro día. |
| `PUT` | `/encounters/:id/triage` | `DOCTOR`, `SECRETARY` (si `reception_pre_triage_enabled`) | Crea o actualiza la triaje (`{ chiefComplaint, vitalSigns }`) con el paciente `WAITING` o `CALLED`; si no, `409 TRIAGE_LOCKED`. `vitalSigns` es el formulario completo: un valor cambiado es una medición nueva con `supersedes_id` y uno ausente se retira (fila sin valor que lo sustituye); sin `vitalSigns`, los valores no cambian. Audita `TRIAGE_RECORDED` o `TRIAGE_UPDATED` (solo recuentos) y emite el evento SSE `TRIAGE_RECORDED`, solo con identificadores. |

#### E. Prontuário Médico (`Clinical Records` — CFM)
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `GET` | `/patients/:id/clinical-records` | `DOCTOR` | Historial cronológico de prontuários médicos del paciente (con adendas). |
| `GET` | `/encounters/:id/clinical-record` | `DOCTOR` | Obtiene el prontuário asociado a un encuentro (o estado vacío si no iniciado). |
| `PUT` | `/encounters/:id/clinical-record` | `DOCTOR` | Crea o guarda borrador (`DRAFT`) de SOAP + `specialty_payload` validado por Zod según especialidad. Rechaza con `409` si ya está `SIGNED`. |
| `POST` | `/clinical-records/:id/convert-form` | `DOCTOR` (autor) | Solo para un borrador cuyo `specialty_payload` no es el formulario de la especialidad del atendimento (al guardarlo, `422 SPECIALTY_FORM_MISMATCH`). Sustituye el formulario por uno vacío del formulario correcto y conserva el texto SOAP y los códigos. Exige confirmación explícita en la UI y queda auditado como `CLINICAL_RECORD_FORM_CONVERTED` (formulario de origen, de destino y nombres de los campos descartados, sin contenido clínico). |
| `GET` | `/clinical-records/:id/copy-forward-source` | `DOCTOR` con `ChartAccess` | Último prontuario `SIGNED` del paciente (misma especialidad o, si no hay, cualquiera; también de un colega), con las secciones copiables no vacías del formulario del atendimento, el autor y la fecha de firma; `data: null` si no hay. Nunca devuelve sinais vitais ni hallazgos de USG. Audita `CLINICAL_RECORD_VIEWED` con `viewType: "copy-forward"`. Copiar se registra en el `PATCH` (`copyForward`) y audita `CLINICAL_RECORD_COPY_FORWARDED` con `sourceRecordId` y las claves de sección. |
| `POST` | `/clinical-records/:id/sign` | `DOCTOR` (autor) | Firma y bloquea definitivamente el prontuário (`SIGNED`), calculando `content_hash` SHA-256 y `signed_at`. El cuerpo `{ expectedUpdatedAt }` es obligatorio: el `updatedAt` del guardado que el médico revisó (`requestSignature`, `src/lib/client/request-signature.ts`). Si el borrador se guardó después (otra pestaña u otro equipo), responde `409 CLINICAL_RECORD_STALE` y no firma; sin versión, `422` ("Não foi possível confirmar a versão revisada…"). Ticket fiabilidad/02. |
| `POST` | `/clinical-records/:id/addendums` | `DOCTOR` | Agrega una adenda inmutable (*append-only*) a un prontuário ya firmado. |
| `GET` | `/clinical-records/:id/images` | `DOCTOR` con `ChartAccess` | Imágenes del laudo en orden, con leyenda y elección para el PDF, y `frozen` si el prontuario está firmado. Audita `ATTACHMENT_LISTED`. Secretaria: `403`; prontuario de otra clínica: `404`. |
| `POST` | `/clinical-records/:id/images` | `DOCTOR` (autor) con `ChartAccess` | `multipart/form-data` con uno o más `files` (JPEG o PNG, ≤ 1 MB cada uno, hasta 12): los añade tras la última imagen y los elige para el PDF mientras haya sitio (8). Tipo o tamaño inválido: `422 REPORT_IMAGE_INVALID`/`REPORT_IMAGE_LIMIT`; prontuario firmado: `409 CLINICAL_RECORD_IMMUTABLE`. Audita `CLINICAL_RECORD_IMAGE_ADDED` por imagen. |
| `PUT` | `/clinical-records/:id/images` | `DOCTOR` (autor) con `ChartAccess` | `{ images: [{ id, caption, includeInReport }] }` en el nuevo orden, con todas las imágenes del prontuario una vez y como máximo 8 elegidas (`422`). Una imagen añadida mientras tanto: `409 REPORT_IMAGES_CHANGED`; firmado: `409 CLINICAL_RECORD_IMMUTABLE`. Audita `CLINICAL_RECORD_IMAGES_REORDERED`. |
| `DELETE` | `/clinical-records/:id/images/:imageId` | `DOCTOR` (autor) con `ChartAccess` | Retira la imagen del laudo en borrador (revisión N4): sale del laudo y del PDF y las siguientes cierran el orden; el archivo queda en el prontuario. Responde las imágenes del laudo y `removedAttachmentIds`. Ya retirada: `409 REPORT_IMAGES_CHANGED`; de otro prontuario: `404 REPORT_IMAGE_NOT_FOUND`; firmado: `409 CLINICAL_RECORD_IMMUTABLE`. Audita `CLINICAL_RECORD_IMAGE_REMOVED`. |

#### E.1 Imunoterapia (Alergologia — spec 04, D7, OD8)
Solo médicos con CRM y `PatientChart` (ADR 0003); la secretaria recibe `403` y no existe rol de enfermería: la inyección la aplica el médico. Los esquemas e intervalos por fase, los 30 minutos de observación y la gradación de la reacción están **pendientes de validación clínica (Dra. Adalfa)**. La auditoría nunca lleva valores clínicos.

| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `GET` | `/patients/:id/immunotherapy-courses` | `DOCTOR` con `ChartAccess` | Cursos del paciente con sus dosis, reacciones y próxima fecha. Audita `IMMUNOTHERAPY_COURSES_VIEWED` (ids y recuentos). Paciente de otra clínica: `404`. |
| `POST` | `/patients/:id/immunotherapy-courses` | `DOCTOR` con `ChartAccess` | Inicia un curso `ACTIVE` (`{ allergens, manufacturer, lotNumber, concentration, phase, scheduleDescription?, intervalDays }`). Audita `IMMUNOTHERAPY_COURSE_STARTED`. |
| `PATCH` | `/immunotherapy-courses/:id` | `DOCTOR` con `ChartAccess` | Cambia lote, concentración, fase, intervalo o estado con `expectedUpdatedAt`. Curso `COMPLETED`/`STOPPED`: `409 IMMUNOTHERAPY_COURSE_CLOSED`; versión vieja: `409 IMMUNOTHERAPY_COURSE_STALE`. Audita `IMMUNOTHERAPY_COURSE_UPDATED` con los nombres de los campos cambiados. |
| `POST` | `/immunotherapy-courses/:id/doses` | `DOCTOR` con `ChartAccess` | Registra una aplicación (`{ encounterId, doseMl, arm, administeredAt? }`) en el atendimento `CALLED`/`IN_PROGRESS` del propio médico con el paciente del curso; fija `observation_ends_at` a 30 minutos. Curso cerrado o pausado: `409`; atendimento fuera de consulta: `409 IMMUNOTHERAPY_ENCOUNTER_NOT_IN_PROGRESS`; de Psicología: `422 IMMUNOTHERAPY_NOT_AVAILABLE`; de otro paciente o profesional: `422`. Bloquea el atendimento y luego el curso: dos aplicaciones simultáneas reciben números distintos. Audita `IMMUNOTHERAPY_DOSE_RECORDED`. |
| `POST` | `/immunotherapy-doses/:id/reaction` | `DOCTOR` con `ChartAccess` | Registra la reacción como fila de evento (`{ grade: "NONE" }` con un clic, o `LOCAL`/`SYSTEMIC` con `detail`). Una por dosis: la segunda responde `409 IMMUNOTHERAPY_REACTION_RECORDED`. Audita `IMMUNOTHERAPY_DOSE_REACTION_RECORDED`. Con `onset: "LATE"` registra una reacción tardía (solo `LOCAL`/`SYSTEMIC`, `422` con `NONE`) después de la inmediata (ticket 21, A11): `409 IMMUNOTHERAPY_REACTION_NOT_RECORDED` sin la inmediata, `409 IMMUNOTHERAPY_LATE_REACTION_RECORDED` si ya hay una; audita `IMMUNOTHERAPY_DOSE_LATE_REACTION_RECORDED`. |
| `GET` | `/immunotherapy/observations` | `DOCTOR` | Dosis aplicadas hoy por el propio médico que aún no tienen reacción, con el nombre de exhibición del paciente y `observationEndsAt`: el inicio muestra "Em observação até HH:MM" y, al terminar, pide la reacción. Solo metadatos, sin auditoría (como la bandeja de pendencias). |
| `GET` | `/encounters/:id/immunotherapy` | `DOCTOR` con `ChartAccess` | Para el cierre en un clic: dosis del atendimento sin reacción (aviso que no bloquea) y la próxima fecha más cercana de sus cursos (retorno propuesto si el prontuario no indica otro). Audita `IMMUNOTHERAPY_COURSES_VIEWED` solo si hay dosis. Psicología: `422`. |

#### F. Prontuário Psicológico (`Psychology Records` — CRP Aislado)
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `GET` | `/patients/:id/psychology-records` | `PSYCHOLOGIST` (titular) | Lista y descifra únicamente los registros psicológicos del paciente cuyo autor es el psicólogo autenticado (RLS activo). |
| `GET` | `/encounters/:id/psychology-record` | `PSYCHOLOGIST` (titular) | Obtiene y descifra el registro psicológico de la sesión. |
| `PUT` | `/encounters/:id/psychology-record` | `PSYCHOLOGIST` (titular) | Crea o actualiza borrador (`DRAFT`), cifrando el contenido con AES-256-GCM antes de persistir. |
| `POST` | `/psychology-records/:id/sign` | `PSYCHOLOGIST` (titular) | Firma y congela el registro (`SIGNED`). Igual que la firma médica, exige `{ expectedUpdatedAt }` y responde `409 PSYCHOLOGY_RECORD_CONFLICT` ("…e não foi assinado. Recarregue a página, revise o texto e assine novamente.") si el registro cambió desde esa versión. |
| `POST` | `/psychology-records/:id/addendums` | `PSYCHOLOGIST` (titular) | Crea una adenda cifrada *append-only*. |

> **Regla de aislamiento**: Cualquier petición de `SECRETARY`, `ADMIN` o `DOCTOR` a `/psychology-records*` devuelve `403 Forbidden` y genera un evento de alerta en `audit_logs`.

#### G. Documentos Clínicos y Adjuntos (`Documents & Attachments`)
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `POST` | `/encounters/:id/documents` | `DOCTOR`, `PSYCHOLOGIST` | Emite documento estructurado (*Receita*, *Atestado*, *Encaminhamento*, *Laudo de Ultrassom*, *Declaração Psicológica*), genera PDF en S3 y asigna `verification_code`. |
| `POST` | `/documents/prescriptions` | `DOCTOR` | Emisión agrupada de recetas (spec 03, D9): recibe todos los ítems de la consulta, los agrupa por impreso con `groupPrescriptionItems` (Simples o Antimicrobiano, y Controle Especial aparte), aplica la Portaria 344 a cada grupo y la seguridad a todos los ítems juntos (un solo `safetyOverride`), y emite los N documentos con su PDF en una transacción: todos o ninguno. Un ítem que exige Notificação bloquea la emisión entera (`CONTROLLED_PRESCRIPTION_FORM_REQUIRED`). El endpoint de un solo documento sigue sirviendo a los demás tipos. |
| `GET` | `/encounters/:id/documents` | `DOCTOR`, `PSYCHOLOGIST` | Lista documentos emitidos en el encuentro (respetando aislamiento CRP). |
| `GET` | `/documents/:id/pdf` | `DOCTOR`, `PSYCHOLOGIST`, `SECRETARY`* | Retorna URL prefirmada (TTL 5 min) o stream PDF para impresión. (*`SECRETARY` solo puede imprimir documentos marcados como entregables en recepción, nunca borradores ni prontuários). |
| `POST` | `/documents/:id/revoke` | `DOCTOR` con CRM activo (documentos médicos, a través del prontuario), `PSYCHOLOGIST` emisor (su declaración) | Anula un documento emitido con error registrando motivo. |
| `GET` | `/documents/verify/:code` | Público (rate-limited) | Endpoint ligero de verificación QR: confirma si un código de documento es válido, fecha de emisión y nombre/CRM del profesional (sin exponer contenido clínico ni datos sensibles del paciente). |
| `POST` | `/attachments/presign-upload` | `DOCTOR`, `SECRETARY` | Valida MIME/tamaño y devuelve URL prefirmada `PUT` a S3 (TTL 5 min) para subir imágenes de Ultrassom o exámenes externos. |
| `POST` | `/attachments` | `DOCTOR`, `SECRETARY` | Confirma la carga registrando metadatos y `sha256_checksum` en PostgreSQL. |
| `GET` | `/attachments/:id/presign-download` | `DOCTOR` | Devuelve URL prefirmada `GET` (TTL 5 min) y registra lectura en `audit_logs`. |

#### H. Catálogos de Referencia y Configuración de Clínica
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `GET` | `/reference/cid10` | `DOCTOR` | Búsqueda full-text/trigram de códigos CID-10 (`?q=rinite&limit=15`). |
| `GET` | `/reference/ciap2` | `DOCTOR` | Búsqueda de códigos CIAP-2 (`?q=`). |
| `GET` | `/clinic/specialties` | Autenticado | Lista especialidades activas y su esquema de payload. |
| `GET` | `/clinic/rooms` | Autenticado | Lista *consultórios* activos. |
| `GET` | `/clinic/professionals` | Autenticado | Lista profesionales activos, especialidades y sala predeterminada. |

#### I. Administración y Auditoría (`Admin & Audit`)
| Método | Endpoint | Roles | Descripción |
|---|---|---|---|
| `GET` / `POST` / `PATCH` | `/admin/users`, `/admin/users/:id` | `ADMIN` | Gestión de cuentas, activación/desactivación y asignación de `user_roles`. |
| `GET` / `POST` / `PATCH` | `/admin/professionals`, `/admin/rooms` | `ADMIN` | Gestión de CRM/CRP/CBO, especialidades y consultórios. |
| `GET` | `/admin/audit-logs` | `ADMIN` | Consulta paginada y filtrable por `patientId`, `actorId`, `action`, `category` (`read`, `write`, `access`, `admin`), `resourceType` y período (`fromDate`/`toDate`, días de Bahia). La consola agrupa en la vista los eventos repetidos consecutivos; la tabla no cambia (09/04). |
| `GET` | `/admin/audit-logs/export` | `ADMIN` | CSV (`;`, UTF-8 con BOM) con cada evento que cumple los mismos filtros, sin agrupar y sin `metadata`; registra `REPORT_EXPORTED` (recurso `audit_logs`) en la misma transacción. Por encima de 50.000 eventos responde 422 y pide un período menor (nunca corta el archivo). |

---

## 4. Seguridad, Cumplimiento LGPD, Backups y Recuperación ante Desastres

### 4.1 Residencia de Datos y Cumplimiento LGPD (Art. 11 y Art. 46)
- **Región de hospedaje**: Toda la infraestructura (computación, PostgreSQL, S3, KMS y backups) se aloja en **`sa-east-1` (São Paulo, Brasil)**, garantizando residencia de datos en territorio brasileño y baja latencia desde Bahía (~30–45 ms).
- **Minimización y Base Legal**: El tratamiento de datos de salud se fundamenta en tutela de la salud (LGPD Art. 11, II, *f*) y cumplimiento de obligación legal/regulatoria (CFM 20 años, Art. 11, II, *a* y Art. 16, I).
- **Derechos del Titular**: El sistema permite exportar el historial completo del paciente (acceso y portabilidad) y rectificar datos demográficos. Ante solicitudes de eliminación, se bloquea la supresión de registros dentro del plazo legal de 20 años del CFM, documentando la base legal.

### 4.2 Defensa en Profundidad y Control de Acceso
1. **Cifrado**:
   - **En tránsito**: TLS 1.3 obligatorio con HSTS; comunicación interna App ↔ PostgreSQL con `sslmode=verify-full`.
   - **En reposo**: Cifrado AES-256 en volúmenes de PostgreSQL y SSE-KMS en AWS S3.
   - **Nivel de aplicación (Psicología)**: Cifrado de sobre AES-256-GCM con claves gestionadas en AWS KMS antes de escribir en `psychology_records`. Ni un volcado de base de datos ni un DBA pueden leer evoluciones psicológicas en claro.
2. **Autorización en Dos Capas**:
   - **Capa de Servicio (RBAC + ABAC)**: Middleware verifica rol, pertenencia y estado de sesión antes de ejecutar lógica de negocio.
   - **Capa de Base de Datos (PostgreSQL RLS)**: Cada transacción establece `SET LOCAL app.current_user_id`, `app.current_role` y `app.current_professional_id`, reforzando el aislamiento de `psychology_records` incluso ante errores de programación.
   - **Aislamiento entre clínicas (multi-tenancy, ADR [0001](./adr/0001-multi-tenancy-por-pertenencia-y-rls-transaccional.md))**: el código de negocio accede a las tablas de clínica a través de un `TenantScope` (`createTenantScope(clinicId)` en `src/db/tenant-scope.ts`). Cada `scope.run(tx => …)` abre una transacción con `set_config('app.clinic_id', id, true)` y la RLS (`tenant_isolation`, *restrictive*) limita filas y escrituras a esa clínica. El único handle sin clínica es `getPlatformDb()`; la regla de lint `clinica/no-raw-db-import` solo deja importarlo al módulo de identidad (login, logout, sesión, contraseña, MFA), a `/api/health`, al servicio de TV (localizador y emparejamiento), al almacén del rate limit, al seed y a los tests (lista `rawDbImports` de `eslint-rules/ratchets.json`, que solo puede reducirse). Desde el *contract* (spec 02, ticket 09, migraciones `0031`/`0032`) la política es estricta y forzada (`FORCE ROW LEVEL SECURITY`): sin scope, el handle de plataforma ve cero filas de las tablas de clínica. Los módulos de clínica reciben un `TenantTx`; `DbOrTx` (`TenantTx | PlatformTx`) queda para los pocos ayudantes compartidos con la plataforma (sesiones). La auditoría tiene dos entradas que no se pueden intercambiar: `recordAuditEvent` solo acepta un `TenantTx` (el evento queda en la clínica del scope) y `recordPlatformAuditEvent` solo acepta un `PlatformTx` y las acciones de `PLATFORM_AUDIT_ACTIONS` (login, logout, MFA y contraseña de la propia cuenta, código de invitación fallido, edición de cuentas por el operador), sin paciente; estas quedan con `audit_logs.clinic_id` `NULL`, que ninguna clínica ve. Entrar en una clínica se audita como `CLINIC_SELECTED` en esa clínica, y el reset de MFA que hace un ADMIN, en la suya.
   - **Clínica activa y contexto de petición (spec 02, D3)**: la sesión guarda la clínica activa (`sessions.active_clinic_id`). Rutas y páginas obtienen `{ actor, clinicId, scope }` solo a través de `requireTenantContext(request)` y `requireTenantPageContext()` (`src/lib/auth/tenant-context.ts`): los roles y el perfil profesional se resuelven dentro de la clínica activa. Sin sesión, 401 (página: `/login`); sin clínica utilizable (aún no elegida, suspendida o pertenencia retirada), 409 `CLINIC_SELECTION_REQUIRED` (página: `/selecionar-clinica`). `apiFetch` envía en toda mutación la cabecera `X-Clinic-Id` con la clínica en la que se renderizó la pestaña; si falta o no coincide con la de la sesión, el seam responde 409 `CLINIC_CONTEXT_CHANGED` antes de ejecutar nada y la UI ofrece recargar. El nombre de la plataforma en el login y el selector sale de `PLATFORM_NAME`.
   - **Rutas públicas por token (spec 02, D10)**: el pre-cadastro (`/cadastro/[token]`) y el TCLE (`/termo/[token]`) no tienen sesión; la clínica sale del propio enlace. `locateTenantScope(localizador, hash)` (`src/db/tenant-scope.ts`) llama a la función `SECURITY DEFINER` del tipo de token (`locate_clinic_by_onboarding_token`, `locate_clinic_by_consent_token`), que devuelve solo el `clinic_id` y solo si la clínica está `ACTIVE`, y abre el `TenantScope` de esa clínica; la lectura y la escritura se hacen después bajo RLS. Así, un enlace de la clínica A crea el paciente o firma el TCLE en A aunque el navegador tenga abierta una sesión de B, y un token de una clínica suspendida responde el mismo 404 que uno desconocido. Cada nueva ruta pública añade su localizador al mapa `CLINIC_LOCATORS` y su función en una migración.
3. **Autenticación y Sesiones**:
   - Contraseñas hasheadas con **Argon2id**.
   - **MFA (TOTP)** obligatorio para `ADMIN`, `PSYCHOLOGIST` y `DOCTOR`, y opcional para `SECRETARY` desde "Verificação em duas etapas". Mientras un perfil obligado no la configura, su sesión solo sirve para la pantalla de configuración (`/configurar-mfa`). El secreto se guarda cifrado con AES-256-GCM (`MFA_ENCRYPTION_KEY`), cada código se acepta una sola vez y los intentos se limitan a 5 cada 15 minutos por usuario. Los códigos de recuperación se guardan como SHA-256 y valen una sola vez. Una contraseña temporal definida por un `ADMIN` no reinicia la MFA del titular.
   - Expiración de sesión por inactividad: **30 minutos** en consultorios y **15 minutos** en terminales compartidos de recepción; expiración absoluta de **12 horas** (jornada laboral).
   - *Rate limiting* progresivo en `/auth/login` y `/documents/verify/:code`. En `/auth/login` hay dos contadores persistentes: **10 intentos cada 15 minutos por cuenta**, desde cualquier IP, que es la protección real contra la fuerza bruta, y un **techo de 60 peticiones cada 5 minutos por IP**. El techo es alto porque todo el personal sale por la misma IP pública de la clínica: un inicio de sesión con MFA son dos peticiones (`MFA_REQUIRED` y luego el código) y desbloquear la pantalla de inactividad es otra, así que diez personas al empezar el turno ya superaban el antiguo límite de 12. Los códigos MFA tienen además su propio límite por usuario (5 cada 15 minutos).
4. **Límites de las rutas públicas (`/api/public/*`)**: Los contadores viven en PostgreSQL (`rate_limit_counters`, ventana fija, compartidos entre instancias; los contadores vencidos se podan con una hora de margen, para que una instancia con el reloj adelantado no borre contadores aún vigentes) y solo guardan el SHA-256 de (ruta, alcance, sujeto): nunca la IP, el token ni el usuario en claro. Al superar un límite se responde `429` con `Retry-After` y "Muitas tentativas. Aguarde alguns minutos e tente novamente."; el log registra la ruta, el alcance y el contador. Los valores viven en `PUBLIC_RATE_LIMITS` (`src/lib/rate-limit/public-route.ts`).

   | Ruta | Por token | Techo por IP | Por usuario autenticado |
   |---|---|---|---|
   | `GET` pre-registro y TCLE (`cadastro`, `termo`) | 30 / 10 min | 300 / 10 min | — |
   | `POST` pre-registro y firma de TCLE | 5 / 10 min | 60 / 10 min | — |
   | Documento compartido (consulta y descarga, cada una) | 10 / 10 min | 100 / 10 min | — |
   | CEP | — | 60 / min (anónimo) | 30 / min |
   | Emparejamiento de TV (`painel/pair`) | — | 10 / 10 min | — |

   **Justificación.**
   - Todos los pacientes que firman el TCLE o se preregistran en la clínica (tablet o móvil en el Wi‑Fi) comparten una sola IP pública. Por eso las rutas con token se limitan **por token** (un enlace, un paciente): un token que falla la firma, el envío o el CPF se bloquea a los 5 intentos en 10 minutos, desde cualquier IP. El bloqueo definitivo del TCLE tras 5 firmas inválidas y el bloqueo por enlace del documento compartido siguen aplicándose por encima.
   - El límite por IP es solo un **techo** contra el abuso masivo. Está dimensionado para un pico de 20 pacientes en 10 minutos, cada uno cargando la página varias veces y enviando hasta 3 veces (60 envíos, 300 cargas). Los tokens no son adivinables, así que el techo protege la base de datos frente a ráfagas, no frente a la enumeración.
   - La consulta de CEP de una secretaria con sesión válida se cuenta **por usuario** y no consume la cuota por IP de los pacientes que completan su pre-registro en el mismo Wi‑Fi. Sin sesión, se cuenta por IP.
   - `painel/status` queda fuera porque está autenticada por el dispositivo emparejado.

### 4.2.1 Copia local cifrada del borrador médico (ticket fiabilidad/01)
Decisión de Alejandro (2026-12-16): cuando el servidor no puede guardar un borrador SOAP, el navegador guarda una copia **cifrada** del texto, para que un cierre forzado, un corte de luz o una pestaña cerrada sin red no lo pierdan.

**Funcionamiento** (`src/lib/client/local-draft/`, `LocalDraftRecovery` en el atendimento):
- La copia se escribe solo después de un guardado fallido (sin red, 5xx, 409, 422), y se reescribe mientras el fallo dura. Nunca se usa con el servidor disponible.
- Se cifra con AES-GCM de 256 bits. Cada usuario tiene una clave por clínica, generada en el navegador como **no extraíble**: la página puede usarla, pero no leerla, y nunca sale del equipo. La clave y la copia viven en IndexedDB (`curadesk-local-drafts`). Los datos adicionales de AES-GCM atan cada copia a su dueño y a su atendimento, así que una copia movida a otra ranura no se descifra. En claro solo quedan los identificadores (usuario, clínica, atendimento) y dos fechas, nunca datos del paciente.
- Al reabrir el atendimento con una copia distinta del borrador del servidor, se muestra el aviso "Texto não salvo encontrado neste computador", con "Recuperar texto não salvo" y "Descartar". Nada se restaura sin que el médico lo pida. Si el servidor guardó una versión posterior a la base de la copia, el aviso lo advierte antes de que se sustituya el texto en pantalla. El texto restaurado se guarda como cualquier edición (`CLINICAL_RECORD_UPDATED` auditado).
- La copia se borra al guardar con éxito, al firmar (también si el prontuario ya estaba firmado al reabrirlo), al descartarla y a las **24 horas**. "Sair" (`signOut()`) borra la base de datos entera: todas las copias y todas las claves de ese navegador.
- *Pit of success*: la regla de lint `no-restricted-globals` prohíbe `indexedDB` fuera de `local-drafts.ts`: ningún otro código abre una base de datos del navegador, y el texto del borrador solo llega a ella cifrado.

**Razonamiento LGPD.**
- *Base legal y finalidad (Art. 7, 11 II f)*: la misma tutela de la salud que el prontuario. La única finalidad es no perder lo que el profesional está escribiendo; la copia no es parte del prontuario ni se usa para nada más.
- *Necesidad y minimización (Art. 6, III)*: solo el borrador de ese atendimento, solo mientras el servidor no lo tiene y como máximo 24 horas.
- *Seguridad (Art. 46)*: cifrado con clave no extraíble por usuario y clínica. La aplicación solo lee la ranura del usuario de la sesión, en la clínica activa: otra persona que inicie sesión en el mismo equipo no ve ni recibe la copia. Borrar la clave deja ilegible cualquier resto (*crypto-shredding*), y el cierre de sesión borra copias y claves.
- *Riesgo residual, asumido*: la clave está en el mismo perfil del navegador. Quien tenga ese perfil del sistema operativo y abra las herramientas de desarrollo podría usar la clave mientras exista, es decir, hasta "Sair" o 24 horas. En esa misma ventana podría usar la sesión abierta, así que la copia no amplía la exposición. No protege contra malware en el equipo. Si otra pestaña del mismo usuario sigue abierta tras "Sair" en otra y su guardado falla, puede escribir una copia nueva, que caduca a las 24 horas. Por eso cada persona usa su propia sesión y sale al terminar; el bloqueo por inactividad sigue aplicando.

**Psicología: sin copia local.** El registro psicológico se cifra en el servidor con su propia clave y solo lo lee la psicóloga titular (RLS de propietario, CFP Res. 001/2009 y 06/2019). Una copia en el navegador saldría de esos controles y quedaría en un equipo que puede ser compartido, con una garantía menor: la clave estaría en el perfil del navegador, no en el servidor. Por eso el espacio de psicología no la usa. Lo comprueba `psychology/isolation.test.ts`: el grafo de imports del espacio no alcanza ningún módulo de `local-draft`. Las notas de psicología siguen protegidas por el autoguardado, el reintento y el aviso de `beforeunload`.

### 4.3 Estrategia de Backups y Recuperación ante Desastres (DR)

| Componente | Política de Respaldo | Retención |
|---|---|---|
| **PostgreSQL 16** | Backups automáticos diarios cifrados + archivado continuo de WAL (**Point-in-Time Recovery / PITR**). | PITR: 35 días. Snapshots mensuales inmutables (WORM / Object Lock): 20 años (CFM). |
| **AWS S3 (Ultrassom y PDFs)** | Versionado activado + protección contra borrado (*Object Lock* en modo Compliance/Governance para PDFs firmados) + replicación a bucket de respaldo cifrado. | Transición automática a *S3 Glacier Instant Retrieval* tras 12 meses (acceso en milisegundos, ahorro > 60% en almacenamiento a 20 años). |
| **Secretos y Claves KMS** | Rotación anual automática de claves KMS; respaldo cifrado de configuración en AWS Secrets Manager. | Histórico de versiones de clave conservado para descifrar registros antiguos. |

- **Objetivos de Recuperación (Clínica Pequeña/Mediana)**:
  - **RPO (Recovery Point Objective)**: **≤ 5 minutos** (gracias a WAL archiving continuo / PITR).
  - **RTO (Recovery Time Objective)**: **≤ 2 horas** (restauración de snapshot/PITR + despliegue de contenedor inmutable desde CI/CD).
- **Verificación**: Prueba trimestral automatizada de restauración de backup en ambiente aislado (*staging*) verificando integridad de `content_hash` en prontuários y descifrado de `psychology_records`.
- **Plan de Contingencia Operativa (Caída de Internet en la Clínica)**: En caso de corte de conectividad local, la clínica dispone de formularios impresos de contingencia para recepción y consulta; al restablecerse el servicio, las notas se transcriben como encuentro/prontuário con referencia horaria del evento.
