# 08 — Arranque y login con la base de datos caída

> **Estado: hecho (2026-12-28).**

**Riesgo:** bajo-medio · **Origen:** hallazgos 22 y 23 · **Tamaño:** medio día

## Problema
- Si el servidor arranca con PostgreSQL caído, el *hook* de instrumentación falla en `assertRestrictedDatabaseRole` (`src/instrumentation-node.ts:24-26`). En la prueba local de 2026-12-16, Next respondió con su 500 por defecto (sin pt-BR) y reintentó preparar el servidor en cada petición. No se comprobó si se recupera solo cuando vuelve la BD.
- `/api/auth/login` responde "Erro interno ao autenticar." con la BD caída (`src/app/api/auth/login/route.ts:216`).

## Criterios de aceptación
- Comprobado y documentado en `wiki/environment/`: arrancar con la BD parada, arrancarla después, y el servidor atiende sin reiniciarse. Si no se recupera, la comprobación de rol se reintenta con espera o el contenedor sale para que Coolify lo reinicie.
- El login responde 503 con el mismo mensaje que `apiHandler` (`isDatabaseUnavailable`, `src/lib/http/database-outage.ts`).

## Implementación
- **Comprobación diferida y *fail-closed* del rol (`src/db/runtime-role-gate.ts`, `src/instrumentation-node.ts`, `src/db/app-pool.ts`, `src/db/index.ts`, `src/app/api/health/route.ts`):** en Next.js 15.5, si `instrumentation.register()` rechaza, tanto `registerInstrumentationPromise` como `BaseServer.preparedPromise` quedan rechazadas para siempre y el servidor responde 500 incluso tras volver PostgreSQL. Ahora:
  - si la BD responde con un rol sin restricción (superusuario o `BYPASSRLS`) o con un error que no es de disponibilidad, el arranque sigue rechazando al instante;
  - si la BD está caída al arrancar (`isDatabaseUnavailable`), el estado en `globalThis` queda en `"pending"`, se agenda un reintento en segundo plano con espera exponencial acotada (1–30 s, `.unref()`), y el *hook* resuelve para no bloquear Next;
  - cada conexión del *pool* (`getDbPool`) ejecuta `readRuntimeRole` de forma deduplicada antes de permitir ninguna consulta mientras siga `"pending"`: si vuelve con `clinica_chang_app` se recupera sin reiniciarse; si vuelve con un rol sin restricción queda en `"rejected"` y rechaza toda consulta.
- **Login 503 (`src/app/api/auth/login/route.ts`, `src/lib/http/database-outage.ts`):** `SERVICE_UNAVAILABLE_MESSAGE` y `Retry-After: 5` se comparten entre `apiHandler` y `/api/auth/login`. Con la BD caída el login responde `503` `SERVICE_UNAVAILABLE` con el mismo texto en `pt-BR`.
- **Verificación:** tests en `src/db/runtime-role-gate.test.ts`, `src/instrumentation.test.ts` y `src/app/api/auth/login/route.test.ts`, además de prueba empírica contra `.next/standalone/server.js` con proxy TCP cerrado al arrancar y abierto después, documentada en [`wiki/environment/startup-and-login-database-outage.md`](../../../wiki/environment/startup-and-login-database-outage.md).
