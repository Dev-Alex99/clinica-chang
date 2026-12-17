# 05 — `apiFetch` con *timeout*

**Riesgo:** medio · **Origen:** hallazgo 19 · **Tamaño:** medio día

**Estado:** hecho el 2026-12-16 (commit `fix(client): give every browser request a timeout`).

## Problema
`apiFetch` (`src/lib/client/api-fetch.ts:45`) no tiene *timeout*. Con una conexión medio abierta (Wi-Fi que cambia de punto de acceso, *proxy* colgado), la petición puede tardar minutos en fallar. Mientras tanto, el botón sigue ocupado y `busyEncounterId`/`pendingActionId` bloquean las demás acciones de la cola.

## Propuesta
- *Timeout* por defecto de 30 s (`AbortSignal.any([init.signal, sessionSignal, AbortSignal.timeout(…)])`), configurable por llamada; las subidas de archivos y los PDFs grandes piden más.
- Un *timeout* se presenta como "A conexão demorou demais. Verifique a rede e tente novamente."
- Las escrituras no idempotentes deben tener clave de idempotencia antes de animar a reintentar: documentos y pagos ya la tienen.

## Criterios de aceptación
- Test de componente: un `fetch` que nunca responde libera el botón y muestra el mensaje a los 30 s (con temporizadores falsos).

## Solución
- `timedFetch` (`src/lib/client/timed-fetch.ts`) aborta toda petición a los 30 s (`timeout: "standard"`, por defecto) o a los 120 s (`timeout: "long"`), también mientras se lee el cuerpo, y rechaza con `RequestTimeoutError`. `apiFetch` lo usa, así que todas sus llamadas tienen *timeout* sin cambiar nada; el tipo `RequestTimeout` solo admite esos dos valores (no hay "sin límite").
- Piden `long`: la emisión de documentos (PDF, clínica y psicología), las subidas de adjuntos e imágenes del laudo (`uploadAttachment`, `src/components/atendimento/clinical/attachment-upload.ts`), la exportación CSV de auditoría y la descarga pública del documento.
- *Pit of success:* `no-restricted-globals`/`no-restricted-properties` prohíben `fetch` (y `window.fetch`) en el código de navegador (`src/components`, `src/lib/client`, los `.tsx` de `src/app`), salvo dentro de `timed-fetch.ts` y los tests. Las pantallas sin sesión (login, páginas públicas, TV) pasaron a `timedFetch`.
- `requestFailureMessage(error, mensajeDeConexión)` da "A conexão demorou demais. Verifique a rede e tente novamente." para un *timeout*. Lo usan la cola del médico, la sala de espera de recepción y la transición de estado del atendimento. Las demás pantallas muestran su propio "Erro de conexão…" y, como antes, el `catch` no borra lo escrito.
- Tests: `doctor-queue-client.timeout.test.tsx` (con temporizadores falsos, el botón se libera y aparece el mensaje a los 30 s, no a los 29 s) y `timed-fetch.test.ts` (`long`, aborto propio del llamador).
