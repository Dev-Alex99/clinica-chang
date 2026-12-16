# 08 — Arranque y login con la base de datos caída

**Riesgo:** bajo-medio · **Origen:** hallazgos 22 y 23 · **Tamaño:** medio día

## Problema
- Si el servidor arranca con PostgreSQL caído, el *hook* de instrumentación falla en `assertRestrictedDatabaseRole` (`src/instrumentation-node.ts:24-26`). En la prueba local de 2026-12-16, Next respondió con su 500 por defecto (sin pt-BR) y reintentó preparar el servidor en cada petición. No se comprobó si se recupera solo cuando vuelve la BD.
- `/api/auth/login` responde "Erro interno ao autenticar." con la BD caída (`src/app/api/auth/login/route.ts:216`).

## Criterios de aceptación
- Comprobado y documentado en `wiki/environment/`: arrancar con la BD parada, arrancarla después, y el servidor atiende sin reiniciarse. Si no se recupera, la comprobación de rol se reintenta con espera o el contenedor sale para que Coolify lo reinicie.
- El login responde 503 con el mismo mensaje que `apiHandler` (`isDatabaseUnavailable`, `src/lib/http/database-outage.ts`).
