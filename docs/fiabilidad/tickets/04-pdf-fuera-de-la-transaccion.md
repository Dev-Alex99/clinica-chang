# 04 — Generar el PDF fuera de la transacción de emisión

**Riesgo:** medio · **Origen:** hallazgo 12 · **Tamaño:** 1 día

## Problema
`renderAndInsertDocument` (`src/lib/documents/document-issuer.ts:199`) genera el PDF (CPU, síncrono) dentro de la transacción de emisión. Durante el render, esa transacción tiene una conexión del *pool* tomada, el *advisory lock* de la clave y un `FOR SHARE` sobre el atendimento. Un informe con varias imágenes bloquea el *event loop*: el resto de peticiones esperan conexión, que es el mecanismo de los 500 de 10/01. Además, la transacción puede superar `idle_in_transaction_session_timeout` (30 s), con lo que el usuario recibe un 500 y queda un objeto huérfano.

## Propuesta
1. Una transacción corta lee y valida.
2. El PDF se genera fuera de la transacción, sin conexión tomada. Si el *event loop* sigue bloqueándose, se pasa a un `worker_thread`.
3. Una segunda transacción corta vuelve a tomar los *locks*, comprueba que nada cambió e inserta.

## Criterios de aceptación
- Ninguna conexión queda tomada mientras se genera un PDF (test que mide las conexiones ocupadas durante un render lento).
- La idempotencia de la emisión no cambia (`document-issuance-idempotency.test.ts` en verde).
