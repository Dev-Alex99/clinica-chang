# 05 — `apiFetch` con *timeout*

**Riesgo:** medio · **Origen:** hallazgo 19 · **Tamaño:** medio día

## Problema
`apiFetch` (`src/lib/client/api-fetch.ts:45`) no tiene *timeout*. Con una conexión medio abierta (Wi-Fi que cambia de punto de acceso, *proxy* colgado), la petición puede tardar minutos en fallar. Mientras tanto, el botón sigue ocupado y `busyEncounterId`/`pendingActionId` bloquean las demás acciones de la cola.

## Propuesta
- *Timeout* por defecto de 30 s (`AbortSignal.any([init.signal, sessionSignal, AbortSignal.timeout(…)])`), configurable por llamada; las subidas de archivos y los PDFs grandes piden más.
- Un *timeout* se presenta como "A conexão demorou demais. Verifique a rede e tente novamente."
- Las escrituras no idempotentes deben tener clave de idempotencia antes de animar a reintentar: documentos y pagos ya la tienen.

## Criterios de aceptación
- Test de componente: un `fetch` que nunca responde libera el botón y muestra el mensaje a los 30 s (con temporizadores falsos).
