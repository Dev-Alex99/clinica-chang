# ADR 0004 — Observaciones codificadas: generalización de los sinais vitais

- **Estado:** aceptado (spec 04, ticket 01). Amplía la [ADR 0002](./0002-sinais-vitais-como-mediciones-codificadas.md).
- **Fecha:** 2026-12-11.
- **Contexto de origen:** `.scratch/04-structured-data/spec.md`, decisiones D1 y D2; decisión OD3 de Alejandro.

## Contexto

La ADR 0002 guardó los sinais vitais en formato largo (`vital_sign_measurements`), con un `enum` cerrado de diez códigos y un `CHECK` de rango por código. La spec 04 necesita guardar del mismo modo otros valores clínicos: analitos de laboratorio, mediciones de formularios de especialidad, prick test, mediciones de USG y antecedentes con solo fecha. Un `enum` obliga a migrar cada código nuevo, un `CHECK` no puede leer un catálogo, y una tabla paralela partiría en dos la evolución del paciente ("último peso", tendencias) y duplicaría el *append-only*, la auditoría y el aislamiento.

## Decisión

1. **Se generaliza la tabla, sin tabla paralela.** La migración `0049` renombra `vital_sign_measurements` a `observations`, con sus restricciones, índices, triggers y el tipo `vital_sign_source` (ahora `observation_source`). Las filas de la `0038` conservan `id`, `code`, `value` y `measured_at`; un test del carril de migraciones lo comprueba.
2. **Catálogo global `observation_codes`.** Curado por la plataforma, sin datos de pacientes, solo `SELECT` para el rol de la app (como `cid10_codes`). Clave interna legible en inglés (`code`, `varchar(40)`), `loinc` anulable (sistema propio con mapeo LOINC, OD3), `display_pt`, `category` (`VITAL`, `ANTHROPOMETRY`, `LAB`, `ALLERGY_TEST`, `ULTRASOUND`, `HISTORY`, `SCORE`), `value_type` (`QUANTITY`, `TEXT`, `CODED`, `DATE`), `ucum` (obligatorio en `QUANTITY`), `decimals`, `min_plausible`/`max_plausible` (rango físicamente posible, no el de referencia), `answers` (lista cerrada con etiqueta pt-BR, obligatoria en `CODED`), rango de referencia por defecto e `is_active`. Un código nunca se borra. La tabla hija `observation_code_reference_ranges` guarda rangos por sexo y franja de edad (en días). Los rangos de referencia quedan pendientes de validación clínica.
3. **`code` pasa a `varchar(40)` con FK al catálogo.** Los diez códigos `VITAL` conservan su clave, así que ningún valor cambia. La migración los inserta antes de crear la FK; el `bootstrap` de despliegue los vuelve a sincronizar desde `src/lib/clinical/observation-codes.ts` (fuente de verdad de todo salvo `is_active`). `vital-sign-codes.ts` queda como el subconjunto `VITAL`, y un test fija que `VITAL_SIGN_DEFINITIONS` coincide con sus filas (LOINC, UCUM y rango).
4. **Columnas nuevas**, todas anulables o con valor por defecto: `value_text`, `value_code`, `value_date`; `reference_low`/`reference_high`/`reference_text` (instantánea del rango con que se leyó el valor, nunca recalculada); `interpretation`; `exam_order_id` (FK compuesta a `exam_orders`, que gana `UNIQUE (clinic_id, id)`); `qualifier` y `effective_date_precision` (`DAY` o `INSTANT`). `source` añade `EXAM_RESULT` y reserva `AI_EXTRACTION` para la spec 06.
5. **Integridad en la base.** `CHECK chk_observations_value`: exactamente un valor, o ninguno en una retracción (con `supersedes_id`). `CHECK chk_observations_one_origin`: exactamente uno de `triage_id`, `clinical_record_id` y `exam_order_id`. El `CHECK` de rangos de la `0038` se sustituye por el trigger `BEFORE INSERT` `trg_observations_validate_value`, que lee el catálogo: rechaza un código inactivo, un valor del tipo equivocado, un valor fuera de `min/max_plausible` y una respuesta que no está en `answers`, siempre con `check_violation` (`23514`), como el `CHECK` anterior.
6. **Índices que empiezan por `clinic_id`.** `(clinic_id, patient_id, code, measured_at DESC)` para la serie temporal y los "últimos valores", `(clinic_id, exam_order_id)` para los valores de un pedido y `(clinic_id, supersedes_id)` para comprobar fila a fila que un valor no está sustituido (sin él, la consulta recorría todas las observaciones de la clínica).
7. **Auditoría.** `OBSERVATIONS_VIEWED` (recurso `observation`, con el recuento de filas y de códigos) sustituye a `VITAL_SIGNS_VIEWED`. Las filas antiguas de `audit_logs` no se reescriben: `VITAL_SIGNS_VIEWED` y `vital_sign_measurement` quedan como alias de lectura y la consola de auditoría las encuentra y etiqueta como la acción y el recurso nuevos.

Se conserva todo lo demás de la ADR 0002: *append-only* (trigger y `SELECT, INSERT` para la app), correcciones con `supersedes_id`, valor vigente = último no sustituido, IMC calculado al leer y filas `CONSULTATION` escritas en la transacción de la firma sin duplicar los valores de la triaje traídos sin cambios. La tarjeta "Últimos sinais vitais" solo lee códigos `VITAL` con origen `TRIAGE` o `CONSULTATION`.

## Alternativas descartadas

- **Tabla paralela `observations` junto a `vital_sign_measurements`:** dos fuentes para la misma evolución, dos veces el *append-only* y el aislamiento.
- **Conservar el nombre `vital_sign_measurements`:** confundiría a todo lector futuro cuando la tabla guarde analitos y antecedentes.
- **Ampliar el `enum` en cada ticket:** cada código nuevo exigiría una migración, y el rango seguiría en un `CHECK` que no ve el catálogo.
- **LOINC puro como clave:** no todos los valores tienen código LOINC (mediciones de formularios, prick por alérgeno) y las claves numéricas no se leen en el código (OD3).

## Consecuencias

- Cambiar el tipo de `code` reescribe la tabla (un `enum` no tiene la misma representación que un texto). `ALTER COLUMN TYPE` no dispara los triggers de fila. Medido sobre una copia sintética de 200 000 filas: unos 0,6 s; el checklist de despliegue de la spec 04 en el wiki lo anota.
- El `bootstrap` debe cargar `observation_codes` antes de abrir la aplicación: la FK de `code` lo exige.
- Los tickets siguientes de la spec 04 solo añaden filas al catálogo (y a `OBSERVATION_CODE_SEEDS`) para guardar valores nuevos; no migran la tabla.
- `value` sigue siendo `NUMERIC(7,2)`. Un analito que necesite más decimales exigirá ampliar la precisión en su ticket.
