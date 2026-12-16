# 09 — Tomar siempre el *lock* diario de la cola

**Riesgo:** bajo · **Origen:** hallazgo 16 · **Tamaño:** 1 hora

## Problema
En el check-in sin cita, el *advisory lock* diario solo se toma dentro de `generateQueueNumber`. Si la petición trae `queueNumber` (lo admite el esquema, `src/lib/encounters/encounter-service.ts:71`), la comprobación de duplicado `assertNotAlreadyQueued` (`:414-417`) se ejecuta sin serializar. La UI nunca lo envía.

## Criterios de aceptación
- El *lock* se toma antes de `assertNotAlreadyQueued` en todos los caminos.
- Test de carrera con `queueNumber` explícito: los dos check-ins simultáneos terminan en un éxito y un 409.
