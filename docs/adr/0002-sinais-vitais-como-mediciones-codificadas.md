# ADR 0002 — Sinais vitais como mediciones codificadas (anticipo de observations)

- **Estado:** aceptado (spec 03, ticket 05); ampliado por la [ADR 0004](./0004-observaciones-codificadas-generalizacion-de-los-sinais-vitais.md) (spec 04: la tabla pasa a `observations`).
- **Fecha:** 2026-12-10.
- **Contexto de origen:** `.scratch/03-doctor-first/spec.md`, decisión D2.

## Contexto

Los sinais vitais vivían en dos JSONB del prontuário: `vital_signs` y, en Clínica Geral, `specialty_payload.vitals`. Solo el formulario de Clínica Geral los pedía, así que un prontuário de Alergologia no podía registrarlos. Además, un JSONB dentro del prontuário no sirve para lo que viene:

- **Triaje (ticket 07):** la recepción mide antes de que el médico abra el prontuário, y la secretaria no tiene permiso sobre `clinical_records`.
- **Evolución del paciente:** "último peso", "PA de las tres últimas consultas" o el IMC exigen recorrer y analizar JSON de todos los prontuários.
- **Spec 04:** generaliza las mediciones a observaciones (exámenes, escalas) con códigos LOINC.

## Decisión

1. **Formato largo.** Una tabla `vital_sign_measurements` con una fila por valor medido. `code` es un enum cerrado (`VitalSignCode`, diez códigos), mapeado a LOINC y con la unidad UCUM fija por código. El mapa `código → LOINC/UCUM/rango/etiqueta pt-BR` vive en `src/lib/clinical/vital-sign-codes.ts`. De él salen el `vitalsSchema` de Zod, el `CHECK` de rango de la tabla y los campos del workspace, y un test lo fija.
2. **Tabla de clínica y *append-only*.** Usa `tenantColumn()`, `enable_tenant_isolation` y FK compuestas `(clinic_id, x_id)`. Un trigger y `REVOKE UPDATE, DELETE` la protegen. Las correcciones son filas nuevas con `supersedes_id`, y el valor vigente de un código es el último no sustituido.
3. **Origen en la firma.** `signClinicalRecord` escribe las filas `CONSULTATION`, desde `vital_signs`, dentro de la transacción de la firma. Un borrador no crea filas. El JSONB `vital_signs` sigue siendo la instantánea que cubre el `content_hash`, y las filas son su copia codificada. Un valor fuera de rango o que no es número queda en la instantánea pero no genera fila.
4. **Backfill solo con INSERT.** La migración crea las filas de los prontuários ya firmados (`vital_signs`, o `specialty_payload.vitals` de Clínica Geral cuando `vital_signs` es nulo). No actualiza ningún prontuário firmado, así que sus triggers no saltan y el `content_hash` no cambia. Un test de migración lo comprueba.
5. **Sección común en O.** El workspace muestra "Sinais vitais" dentro de O para toda especialidad MEDICAL. Añade frecuencia respiratoria, glicemia capilar y perímetro cefálico; este último solo antes de los 2 años, según la fecha de la clínica (America/Bahia). La tarjeta "Últimos sinais vitais" muestra el último valor de cada código, con fecha, y el IMC calculado. El IMC nunca se guarda. El workspace deja de escribir `specialty_payload.vitals`, pero lo sigue leyendo para los borradores antiguos (con los rangos de entonces).
6. **Lectura auditada.** `GET /api/v1/patients/:id/vital-signs` (solo médicos) registra `VITAL_SIGNS_VIEWED` con el recuento de filas, sin valores clínicos.

## Alternativas descartadas

- **Tabla ancha, con una columna por signo vital:** la spec 04 tendría que migrar los datos otra vez a formato largo.
- **Esperar a la spec 04:** retrasaría la triaje, uno de los mayores ahorros de tiempo, por trabajo que no tiene relación con ella.
- **Seguir con el JSONB del prontuário:** no sirve para la triaje ni para consultar la evolución del paciente.

## Consecuencias

- La spec 04 generaliza la tabla solo con cambios de metadatos: `code` pasa de enum a FK a un catálogo de códigos, y se añaden `value_text`, el rango de referencia y `exam_order_id`. Puede renombrarla a `observations`. Ninguna fila se reescribe.
- El ticket 07 añade `triage_id`, cambia la regla a un `CHECK` de "exactamente uno de `triage_id` y `clinical_record_id`" y evita duplicar en la firma los valores que vienen sin cambios de la triaje.
- Los rangos de peso (≥ 0,2 kg) y altura (≥ 20 cm) del `vitalsSchema` son ahora más estrictos que el `positive()` anterior. Los borradores antiguos siguen abriéndose porque `specialty_payload.vitals` se lee con los rangos de entonces y el workspace lee `vital_signs` sin validar sus rangos. Un valor antiguo fuera de los nuevos rangos tendrá que corregirse antes de volver a guardar.
