# ADR 0005 — Formularios clínicos y tipos de exame de USG como definiciones versionadas

- **Estado:** aceptado (spec 04). Los formularios clínicos (D5) los fija el ticket 07; los tipos de exame de USG (D8), el motor de laudos del ticket 14.
- **Fecha:** 2026-12-11.
- **Contexto de origen:** `.scratch/04-structured-data/spec.md`, decisiones D5 y D8; decisiones OD4, OD5 y OD9 de Alejandro.
- **Validación clínica (USG):** pendiente (Dra. Adalfa): frases normales, rangos plausibles, factor del elipsoide y contenido de las tres definiciones migradas.

## Contexto

Hasta la spec 04 cada formulario de especialidad (Clínica Geral, Alergologia, USG) era un componente React con su esquema Zod escrito a mano. Añadir Pediatria y Ginecologia/Obstetrícia, y una veintena de tipos de exame de USG, con ese modelo multiplicaría componentes casi iguales, esquemas que repiten los rangos del catálogo de observaciones y proyecciones a `observations` escritas una por una. Un constructor visual en `/admin` (`F7-E2`) resolvería la amplitud, pero su coste no se justifica todavía (OD4).

Antes de la spec 04 el laudo de USG tenía tres plantillas rápidas en código (`ULTRASOUND_TEMPLATES`: Abdome Total, Tireoide, Obstétrico) y un widget con regiones de texto libre. La clínica todavía no hace USG, pero la plataforma debe soportar todos los tipos de exame (OD9): cada tipo nuevo no puede costar un componente, una rama de `switch` ni una migración.

## Decisión (formularios clínicos, D5)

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

## Decisión (USG, D8)

1. **Un tipo de exame es solo datos.** `UltrasoundExamDefinition` (`src/lib/clinical/ultrasound/exam-definition.ts`), validada por un esquema Zod: `key` y `version`, nombre pt-BR, sexo aplicable, regiones con frase normal y frases alternativas, grupos repetibles (nódulo, feto) con su máximo, mediciones (código de observación `USG_*` de categoría `ULTRASOUND`, unidad UCUM, decimales, rango plausible, `qualifier`, región y grupo), fórmulas declarativas, calculadoras del registro citadas por id con sus entradas ligadas a mediciones en mm, y clasificaciones `categorical` y `points`.
2. **Versionado.** Una definición publicada no cambia: un cambio es una versión nueva. El catálogo (`exam-catalog.ts`) conserva todas las versiones y busca la de un laudo por `(key, version)`; un laudo firmado se lee y se exporta con la suya. `registerUltrasoundExamDefinition` añade una definición validada (hoy, la que solo existe en un test; mañana, una guardada por la clínica en F7-E2) y rechaza un `(key, version)` ya publicado.
3. **Fórmulas declarativas, nunca `eval`.** Expresiones cerradas (`measurement`, `formula` anterior, `constant`, `sum`, `product`, `difference`, `quotient`, `round`) que evalúa un intérprete pequeño (`formula.ts`). El resultado es tipado: `OK`, `MISSING_INPUT`, `DIVISION_BY_ZERO` o `NOT_FINITE`, nunca `NaN`. Cubre el elipsoide (× 0,523), el ILA, el índice de resistencia y las razones de velocidad. Una regresión publicada (Hadlock, Robinson) es una calculadora del registro, no una fórmula.
4. **Clasificaciones como datos.** `categorical` (categorías con descripción y recomendación pt-BR) y `points` (descriptores con puntos y umbrales ascendentes desde 0). Pueden ser por ítem de un grupo. La categoría propuesta sigue a las respuestas mientras el médico no elige otra; la elegida se guarda en el payload.
5. **Payload `ultrasound` v2.** Sobre `{ specialty: "ULTRASSONOGRAFIA", schemaVersion: 2, values }` con `values = { examTemplateKey, examTemplateVersion, clinicalIndication, equipment, findingsByRegion, groupItems, measurements, classifications, impression }`. Su esquema se compila desde la definición nombrada (`reportIssues`): regiones existentes, rango plausible y decimales de cada medición, ítems existentes, categorías y respuestas válidas, con mensajes pt-BR. La v1 (regiones libres) se sigue leyendo tal cual se firmó.
6. **Proyección.** Al firmar, cada medición escrita es una fila de `observations` (`recordConsultationObservations`, ticket 05) con la unidad del catálogo (la que la definición declaró al sembrar su código, punto 7) y el `qualifier` compuesto por el ítem y el calificador propio ("Lesão 1", "Rim direito"). Lo calculado nunca se guarda como observación.
7. **Códigos de medición.** `OBSERVATION_CODE_SEEDS` incluye los códigos que declaran las definiciones publicadas; el `bootstrap` los sincroniza, así que una medición nueva no exige tocar el catálogo a mano. Dos definiciones que declaran el mismo código deben coincidir en todo salvo el calificador.
8. **Sexo aplicable.** Un laudo de un tipo restringido (obstétrico: `FEMALE`) se rechaza con 422 para un paciente de otro sexo biológico, al crear, editar y firmar.
9. **Una sola costura para los payloads versionados.** El laudo v2 responde a copy-forward, a la proyección, al texto de una conversión y a la firma a través de `versionedPayloadContent` (`versioned-payload.ts`), como Alergologia v2; `isFormEnginePayload` lo excluye, porque no lo escribe `FormRenderer`. El selector de tipo de exame del workspace solo ofrece los que se aplican al sexo biológico del paciente.
10. **Motor genérico.** Un renderizador (`src/components/atendimento/clinical/ultrasound/`) pinta cualquier definición; `ultrasoundReportText` produce el texto del laudo (regiones, valores, calculados, categorías e impresión) que "Importar do laudo" pasa al PDF de `ULTRASOUND_REPORT`. Las plantillas personales de la spec 03 (`ULTRASOUND_REPORT`) pueden declarar `examTemplateKey`: aplicadas sobre la definición, sus líneas "Região: texto" llenan las regiones del exame y su impresión la impresión.

## Alternativas descartadas

- **Constructor visual en `/admin` ahora:** coste alto para dos formularios; las definiciones ya son datos y guardarlas en una tabla queda como trabajo futuro (`F7-E2`).
- **Un componente por formulario:** repetiría controles, rangos y proyecciones en cada uno.
- **Editar una definición publicada:** cambiaría lo que significa un prontuário firmado y el `content_hash` dejaría de describir lo que el médico vio.
- **Copiar los antecedentes como texto en cada consulta:** duplicaría datos y no daría serie; como observaciones se ven siempre y se escriben solo cuando cambian.

USG:

- **Un componente por tipo de exame:** el catálogo previsto (más de veinte tipos) multiplicaría el código y los tests.
- **Fórmulas como texto evaluado (`eval`, `new Function`):** inseguro y no verificable; un intérprete cerrado se prueba con una tabla.
- **Guardar lo calculado como observación:** dos fuentes del mismo dato; se recalcula siempre desde las mediciones.
- **Constructor visual en `/admin`:** fuera de la spec (OD4); las definiciones ya son datos y podrán guardarse en una tabla.

## Consecuencias

- Pediatria y Gineco (tickets 09 y 10) son definiciones nuevas más sus claves en el mapa cerrado, sin componentes propios.
- La visibilidad se comprueba con la edad del paciente el día de la operación: un borrador abierto antes de un cumpleaños que cruza un límite puede pedir que se vacíe un campo al firmarlo.
- Los antecedentes de un `coded` múltiple no se precargan: un antecedente es un valor único por código.
- El renderizador no conoce ninguna especialidad; un formulario nuevo no exige código de interfaz.

USG:

- Añadir un tipo de exame es añadir una definición (y su versión) al catálogo; el test de integridad comprueba su esquema, sus referencias, sus calculadoras y sus códigos.
- `ULTRASOUND_TEMPLATES` y el widget v1 desaparecen; un prontuário v1 firmado se muestra en solo lectura y se exporta igual. Un borrador v1 abierto en el deploy conserva un editor v1 mínimo (D5: un borrador se abre con su versión), y los archivos del atendimiento anteriores a las imágenes del laudo siguen listados en solo lectura.
- La copia de secciones (spec 03, D7) no copia nada del laudo de USG v2: el tipo de exame se elige en cada exame.
