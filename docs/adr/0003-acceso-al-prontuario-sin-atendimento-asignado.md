# ADR 0003 — Acceso al prontuario sin atendimento asignado: motivo auditado y vigencia diaria

- **Estado:** aceptado (spec 03, ticket 09).
- **Fecha:** 2026-12-10.
- **Contexto de origen:** `.scratch/03-doctor-first/spec.md`, decisión D5, y la decisión por defecto del chief of staff sobre la pregunta abierta 2.

## Contexto

Hasta ahora, cualquier médico con CRM podía listar los prontuarios, el historial y los pedidos de examen de cualquier paciente de la clínica con solo conocer su id. Por otro lado, la práctica clínica necesita abrir prontuarios fuera de la consulta: revisar un resultado, atender una petición del paciente (informe, receta, declaración) o discutir un caso con el equipo. Cerrar el acceso por completo impide ese trabajo, y dejarlo abierto no cumple con la LGPD (minimización y trazabilidad) ni con el deber de secreto del CFM.

## Decisión

1. **Costura única.** `resolveChartAccess(tx, actor, patientId)` (`src/lib/clinical/chart-access.ts`) devuelve:
   - `ASSIGNED_ENCOUNTER`, con su `encounterId`, cuando el actor es el profesional de un encounter del paciente con check-in hoy (America/Bahia), en cualquier estado.
   - `GRANT`, con su `grantId`, cuando el actor tiene un acceso vigente para el paciente.
   - `NONE` en los demás casos.

   `assertChartAccess` lanza `ChartAccessReasonRequiredError` (403, `CHART_ACCESS_REASON_REQUIRED`) con `NONE`.
2. **Dónde se aplica.** En el resumen del paciente, el listado de prontuarios por paciente (el historial), los pedidos de examen por paciente (solo el médico; la recepción mantiene su vista recortada para adjuntar resultados) y el listado de sesiones de psicología. Un paciente de otra clínica da 404 antes de evaluar el acceso. La página del workspace mantiene su regla: solo entra el profesional asignado.
3. **Tabla `chart_access_grants`.** Es de clínica (`tenantColumn()`, `enable_tenant_isolation`, FK compuestas a `patients` y `professionals`) y *append-only* (trigger y solo `SELECT, INSERT` para el rol de la aplicación). Guarda `user_id`, `professional_id`, `patient_id`, `reason_code`, `reason_note` (hasta 200 caracteres, obligatoria con `OTHER`, comprobada también con un `CHECK`), `granted_at` y `expires_at`.
4. **Vigencia diaria.** `expires_at` es el final del día de la clínica en que se concede (23:59:59,999 en America/Bahia). Al día siguiente hay que dar un motivo nuevo. El motivo se pide siempre que no haya un atendimento hoy, también para pacientes vistos antes (es la opción más estricta).
5. **Motivos cerrados.** `CONTINUITY_OF_CARE`, `EXAM_RESULT_REVIEW`, `PATIENT_REQUEST`, `CARE_COORDINATION` y `OTHER`, con etiquetas pt-BR en `src/lib/clinical/chart-access-reasons.ts`.
6. **Auditoría.** `CHART_ACCESS_GRANTED` lleva solo el `reasonCode`; la nota libre puede contener PHI y queda solo en la tabla. Cada lectura posterior audita su evento habitual (`PATIENT_SUMMARY_VIEWED`, `CLINICAL_RECORD_VIEWED`, `EXAM_ORDERS_VIEWED`, `PSYCHOLOGY_RECORDS_VIEWED`) con `accessBasis` y, si es un acceso con motivo, `grantId`.
7. **Quién puede.** Solo médicos con CRM y psicólogas con CRP. ADMIN y SECRETARY reciben 403 sin posibilidad de dar un motivo. A una psicóloga el acceso solo le abre sus propias sesiones: la RLS de propietaria sigue mandando.
8. **UI.** `Ctrl+K` (o `/` fuera de un campo editable) abre la búsqueda de pacientes. Un clínico con un encounter hoy va al workspace; si no, al prontuario de lectura (`/pacientes/[patientId]/prontuario`), que abre el diálogo de motivo al recibir `CHART_ACCESS_REASON_REQUIRED`. La recepción va a la ficha del paciente (`/recepcao?paciente=`).

## Alternativas descartadas

- **Acceso libre para todo médico de la clínica:** es la situación anterior; no deja rastro del motivo.
- **"Romper el cristal" con aprobación de un ADMIN:** bloquea el trabajo de un consultorio pequeño sin aportar más trazabilidad que el motivo auditado.
- **Vigencia por sesión o por horas:** obliga a repetir el motivo varias veces en un mismo día de trabajo; el día de la clínica es una unidad que el equipo entiende.
- **Guardar la nota en la auditoría:** la auditoría no debe contener texto clínico libre.

## Consecuencias

- Las suites que leían historiales sin encounter ahora conceden un acceso o esperan 403, y las sondas de aislamiento esperan 404 para el paciente de otra clínica.
- El ticket 10 (bandeja) crea el acceso `EXAM_RESULT_REVIEW` implícito al abrir un resultado propio, y el ticket 11 aplica la costura a la carga de la fuente de copy-forward.
- ~~Queda fuera: el listado de prontuarios por `encounterId` y el listado de documentos por paciente no pasan aún por la costura.~~ Lo cierra el ticket 20 (ver abajo).

## Ampliación (ticket 20): el acceso por construcción

- **`PatientChart`.** Es la prueba de que se resolvió el acceso: una clase con un campo privado (tipo nominal) que solo crean `openPatientChart(tx, actor, patientId)` (404 y luego 403) y `openEncounterChart(tx, actor, encounterId)` (`undefined` si el encounter no existe). Expone `patientId` y `access` (la base). Las lecturas compartidas de datos clínicos la exigen como parámetro (`hydrateClinicalRecords`, `loadPatientSafetyFacts`, `approvePrescriptionIssuance` y el contexto de emisión `IssuanceContext.chart`), así que olvidar el control no compila.
- **Emisión por encounter.** `openEncounterChart` abre el prontuario si el actor tiene acceso al paciente y, además, es el profesional del encounter o tiene un acceso con motivo. Así, emitir una receta o un atestado (simple o agrupado) exige el encounter propio con atendimento hoy o un `GRANT` (por ejemplo `PATIENT_REQUEST`). La sincronización de medicación hereda el control de la emisión. La declaración de psicología conserva su regla CRP.
- **Rutas cubiertas.** Prontuarios (listado por paciente o por encounter, detalle, edición, firma, adendos, conversión de formulario, promoción de códigos), alergias, alergias relatadas, problemas, medicación en uso, signos vitales, exportación integral, pedidos de examen (creación y revisión médica), adjuntos, TCLE médicos (listado, emisión, PDF y reemisión) y documentos (listado, emisión, PDF, revocación y enlace compartido) para el médico. La recepción sigue viendo solo lo liberado, y la psicóloga, sus propios documentos. Un listado sin paciente ni encounter ya no devuelve nada. La ficha del paciente incluye las alergias activas solo con el prontuario abierto.
- **Auditoría de la denegación.** `ChartAccessReasonRequiredError` es un `AuthorizationError` (todas las rutas lo responden con su código) y un `AuditedRefusal`: `TenantScope.run` registra `ACCESS_DENIED` (`resourceType: chart_access_grant`) en una transacción propia aunque la operación se deshaga.
- **Cobertura.** `src/test/chart-access/route-guards.ts` clasifica cada método de `src/app/api/v1` (`chart` con sondas o `exempt` con motivo). Un test falla si aparece una ruta sin clasificar, y otro ejecuta cada sonda sin acceso (403 auditado) y con acceso.
- **Pendiente.** Las notas de los encaminamientos internos siguen visibles para cualquier médico cuando las escribió un médico (`GET /api/v1/referrals`).
