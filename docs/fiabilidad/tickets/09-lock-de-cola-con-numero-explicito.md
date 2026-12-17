# 09 — Tomar siempre el *lock* diario de la cola

**Riesgo:** bajo · **Origen:** hallazgo 16 · **Tamaño:** 1 hora

**Estado:** hecho el 2026-12-16 (commit `fix(encounters): take the daily queue lock on every check-in`).

## Problema
En el check-in sin cita, el *advisory lock* diario solo se toma dentro de `generateQueueNumber`. Si la petición trae `queueNumber` (lo admite el esquema, `src/lib/encounters/encounter-service.ts:71`), la comprobación de duplicado `assertNotAlreadyQueued` (`:414-417`) se ejecuta sin serializar. La UI nunca lo envía.

## Criterios de aceptación
- El *lock* se toma antes de `assertNotAlreadyQueued` en todos los caminos.
- Test de carrera con `queueNumber` explícito: los dos check-ins simultáneos terminan en un éxito y un 409.

## Solución
- `lockDailyQueue` (`src/lib/encounters/daily-queue-lock.ts`) toma el *advisory lock* diario de la clínica (misma clave que antes). `checkInEncounter` lo toma en todos los caminos, antes de numerar y de `assertNotAlreadyQueued`; `generateQueueNumber` ya no lo toma por su cuenta.
- Test: `walk-in-queue-lock.test.ts`, carrera con `raceBehindLock` de dos check-ins del mismo paciente con `queueNumber` explícito: uno entra en la cola y el otro recibe 409 `ENCOUNTER_CONFLICT`.
