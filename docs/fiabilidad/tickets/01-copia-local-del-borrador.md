# 01 — Copia local del borrador SOAP y de psicología

**Riesgo:** medio · **Origen:** auditoría 2026-12-16, hallazgo 5 · **Tamaño:** 1–2 días, más una decisión LGPD

## Problema
`useDraftAutosave` (`src/lib/client/use-draft-autosave.ts`) solo guarda el texto en el servidor: tras 10 s sin escribir, al menos cada 45 s de escritura continua y, si falla, reintentando cada 30 s. Si la pestaña se cierra a la fuerza o el navegador se cuelga, se pierde el texto aún no guardado. Lo mismo ocurre con un corte de luz o con una pestaña cerrada mientras no había red.

## Decisión previa
Guardar texto clínico en el navegador deja PHI en un equipo que comparte la recepción. Hay dos opciones:
- `sessionStorage`: muere con la pestaña, aunque Chrome lo restaura al reabrir una pestaña tras un cierre forzado;
- IndexedDB cifrado con una clave de sesión: sobrevive al cierre, pero la clave debe morir con el *logout*.

Psicología probablemente queda fuera (CFP).

## Criterios de aceptación
- El borrador sin guardar se refleja localmente, con clave por registro y `updatedAt` base, y se borra al guardar o firmar y al cerrar la sesión.
- Al abrir el atendimiento con una copia local más nueva que el servidor, se ofrece restaurarla ("Recuperar texto não salvo").
- Test de componente: escribir, desmontar sin guardar, volver a montar y ver la oferta de restaurar.
