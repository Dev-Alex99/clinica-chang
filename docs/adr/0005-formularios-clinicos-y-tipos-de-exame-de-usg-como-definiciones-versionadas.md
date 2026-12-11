# ADR 0005 — Formularios clínicos y tipos de exame de USG como definiciones versionadas

- **Estado:** aceptado (spec 04, ticket 07). La parte de USG la concreta el motor de laudos (spec 04, ticket 14).
- **Fecha:** 2026-12-11.
- **Contexto de origen:** `.scratch/04-structured-data/spec.md`, decisiones D5 y D8; decisiones OD4, OD5 y OD9 de Alejandro.

## Contexto

Hasta la spec 04 cada formulario de especialidad (Clínica Geral, Alergologia, USG) era un componente React con su esquema Zod escrito a mano. Añadir Pediatria y Ginecologia/Obstetrícia, y una veintena de tipos de exame de USG, con ese modelo multiplicaría componentes casi iguales, esquemas que repiten los rangos del catálogo de observaciones y proyecciones a `observations` escritas una por una. Un constructor visual en `/admin` (`F7-E2`) resolvería la amplitud, pero su coste no se justifica todavía (OD4).

## Decisión

1. **Una definición por formulario y versión, como datos en el repositorio.** Un formulario es un módulo TypeScript tipado (`FormDefinition`, `src/lib/clinical/forms/form-definition.ts`) con secciones y campos de siete tipos: `quantity` (con `observationCode`, la unidad, los decimales y el rango plausible salen del catálogo `observation_codes`; sin él, los declara el campo), `coded` (opciones cerradas, simple o múltiple), `date`, `text` (con `maxLength` y `copyForward`), `checklist`, `computed` (cita una calculadora del registro por su `CalculatorId`; se muestra y nunca se guarda) y `repeatable` (entradas de subcampos, con `maxItems`). Cada sección o campo puede llevar una regla de visibilidad por edad en días (`minAgeDays`, `maxAgeDays`, inclusivas) y por sexo biológico.
2. **Una definición publicada no cambia.** Un cambio es una versión nueva. `FORM_DEFINITIONS` (`form-registry.ts`) guarda todas las versiones para leer y exportar lo firmado; `CURRENT_FORM_DEFINITIONS` dice qué versión toma un prontuário nuevo. Un prontuário fija la suya al crearse y un borrador de una versión anterior se abre, se guarda y se firma con ella.
3. **Un compilador.** `formPayloadSchema(definition)` compila el esquema Zod del sobre `{ specialty, schemaVersion, values }` y `formValuesSchema(definition, patient?)` el de `values`, con mensajes pt-BR que nombran el campo. Rechaza los campos que la definición no tiene y cualquier valor de un campo `computed`. Sin paciente (frontera de la API) comprueba la forma; con paciente (guarda del servicio al crear, guardar y firmar) rechaza con 422 el valor de un campo que no se aplica a su edad o sexo. La unión `specialtyPayloadSchema` registra una variante por versión.
4. **Un renderizador.** `FormRenderer` pinta cualquier definición con controles nativos (radios hasta cinco opciones, `<select>` a partir de seis, casillas en `fieldset` con `legend`, `type="date"`, números como texto con teclado decimal para aceptar "72,5"), muestra solo lo que se aplica al paciente y se maneja con teclado: `Tab` entre controles y `Enter` sobre una opción la marca sin enviar nada. Nace por debajo de 600 líneas.
5. **Proyección a observaciones.** Al firmar, `recordConsultationObservations` escribe, en la transacción de la firma, una fila por campo de nivel superior con `observationCode` y valor (una por respuesta en un `coded` múltiple). Texto, checklist, calculados y entradas repetibles no se proyectan. La unidad sale del catálogo; un valor que no es `QUANTITY` guarda una unidad vacía.
6. **Antecedentes (OD5).** Un campo cuyo código es de categoría `HISTORY` se precarga al crear el prontuário con el valor vigente del paciente (último no sustituido y no retractado), si se aplica al paciente y el médico no lo llenó; el workspace adopta esos valores tras el primer guardado. La firma solo escribe fila si el valor cambió, con `effective_date_precision = DAY`, y lo decide bajo el bloqueo del paciente (nivel 5 de `row-locks.ts`), así que dos firmas simultáneas no escriben dos veces el mismo antecedente.
7. **Copy-forward (spec 03).** Solo los campos `text` con `copyForward: true` se traen de la consulta anterior; nunca las mediciones. Sus ids son claves del mapa cerrado de secciones copiables de cada formulario, y un test de integridad lo comprueba.
8. **Calculadoras.** Un campo `computed` solo puede citar calculadoras del registro (`calculator-registry.ts`) que tengan evaluador de presentación (`form-computations.ts`). Los resultados se muestran junto a sus valores de origen y no se guardan.
9. **Integridad.** Un test recorre cada definición: cada `observationCode` existe en el catálogo con el tipo de valor del campo, las opciones de un `coded` con código son respuestas del catálogo, cada calculadora citada existe en el registro y tiene evaluador, los ids son únicos y cada versión publicada aparece una sola vez.
10. **Selección sin cambios.** `specialties.payload_schema_key` y `specialty-form-key.ts` siguen siendo un mapa cerrado que elige el formulario, no la versión; la administradora lo elige en `/admin`. Nunca se deduce del nombre de la especialidad.
11. **Clínica Geral v2** es el primer formulario sobre el motor: los mismos campos que la v1 (retorno en días y exame físico detallado, copiable), sin `vitals`. La calculadora de dosis pediátrica sigue debajo del formulario. Alergologia y USG no migran al renderizador: tienen widgets propios, y USG tiene su motor de laudos dirigido por definiciones de tipo de exame (D8), que sigue estas mismas reglas de versionado e integridad.

## Alternativas descartadas

- **Constructor visual en `/admin` ahora:** coste alto para dos formularios; las definiciones ya son datos y guardarlas en una tabla queda como trabajo futuro (`F7-E2`).
- **Un componente por formulario:** repetiría controles, rangos y proyecciones en cada uno.
- **Editar una definición publicada:** cambiaría lo que significa un prontuário firmado y el `content_hash` dejaría de describir lo que el médico vio.
- **Copiar los antecedentes como texto en cada consulta:** duplicaría datos y no daría serie; como observaciones se ven siempre y se escriben solo cuando cambian.

## Consecuencias

- Pediatria y Gineco (tickets 09 y 10) son definiciones nuevas más sus claves en el mapa cerrado, sin componentes propios.
- La visibilidad se comprueba con la edad del paciente el día de la operación: un borrador abierto antes de un cumpleaños que cruza un límite puede pedir que se vacíe un campo al firmarlo.
- Los antecedentes de un `coded` múltiple no se precargan: un antecedente es un valor único por código.
- El renderizador no conoce ninguna especialidad; un formulario nuevo no exige código de interfaz.
