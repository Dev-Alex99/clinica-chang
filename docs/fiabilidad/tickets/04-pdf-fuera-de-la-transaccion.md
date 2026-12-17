# 04 — Generar el PDF fuera de la transacción de emisión

**Riesgo:** medio · **Origen:** hallazgo 12 · **Tamaño:** 1 día

**Estado:** hecho el 2026-12-16 (commit `fix(documents): render issued PDFs outside the issuing transaction`).

## Problema
`renderAndInsertDocument` (`src/lib/documents/document-issuer.ts:199`) genera el PDF (CPU, síncrono) dentro de la transacción de emisión. Durante el render, esa transacción tiene una conexión del *pool* tomada, el *advisory lock* de la clave y un `FOR SHARE` sobre el atendimento. Un informe con varias imágenes bloquea el *event loop*: el resto de peticiones esperan conexión, que es el mecanismo de los 500 de 10/01. Además, la transacción puede superar `idle_in_transaction_session_timeout` (30 s), con lo que el usuario recibe un 500 y queda un objeto huérfano.

## Propuesta
1. Una transacción corta lee y valida.
2. El PDF se genera fuera de la transacción, sin conexión tomada. Si el *event loop* sigue bloqueándose, se pasa a un `worker_thread`.
3. Una segunda transacción corta vuelve a tomar los *locks*, comprueba que nada cambió e inserta.

## Criterios de aceptación
- Ninguna conexión queda tomada mientras se genera un PDF (test que mide las conexiones ocupadas durante un render lento).
- La idempotencia de la emisión no cambia (`document-issuance-idempotency.test.ts` en verde).

## Solución
- `issueDocumentsWithPdfs` (`src/lib/documents/document-issuance-phases.ts`) es el único camino de emisión (documento suelto y recetas agrupadas):
  1. Una transacción corta abre la emisión (`openDocumentIssuance`: `FOR SHARE` del atendimento y ficha), toma el *lock* de la clave y responde una clave repetida con lo ya emitido, decide los documentos (`plan`, sin escribir) y sortea los códigos de verificación.
  2. Sin transacción ni conexión, se genera cada PDF y se escribe en el almacén de escritura única.
  3. Una segunda transacción corta vuelve a tomar los mismos *locks*, responde una clave que otra petición emitió entretanto, decide otra vez y, si algo de lo impreso cambió (paciente, profesional, membrete, contenido, imágenes), responde 409 `DOCUMENT_INPUT_CHANGED` ("Os dados do documento mudaram enquanto ele era gerado. Confira e emita novamente."). Si no, inserta el documento, su fila de archivo, la cascada, la auditoría y la clave en la misma transacción.
- Lo que debe ser atómico sigue siéndolo: documento + archivo + auditoría + clave de idempotencia se confirman juntos. Un PDF cuyas filas no llegan a confirmarse queda huérfano, como antes (ticket 10).
- Se eliminan `renderAndInsertDocument` e `issueOnce`.
- Tests: `document-issuance-pdf-outside-transaction.test.ts` mide, durante la escritura del PDF, las conexiones ocupadas de un *pool* propio (0), el atendimento (bloqueable con `FOR UPDATE SKIP LOCKED`) y la clave (libre), para un documento y para recetas agrupadas; y un cambio del paciente a mitad del render da 409 sin filas y el reintento con la misma clave emite. `document-issuance-idempotency.test.ts` sigue en verde.
- Pendiente si hiciera falta: el render sigue en el hilo principal. Si un informe con muchas imágenes vuelve a bloquear el *event loop*, el siguiente paso es un `worker_thread`; ya no retiene conexiones ni *locks* mientras tanto.
