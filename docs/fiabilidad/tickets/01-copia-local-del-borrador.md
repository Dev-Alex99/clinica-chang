# 01 — Copia local del borrador SOAP y de psicología

> **Estado: hecho (2026-12-16, commit `04bd902`).** Copia cifrada solo del borrador médico; psicología queda fuera.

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

## Decisión (Alejandro, 2026-12-16)
Copia **cifrada** en el navegador, borrada al firmar. Se descartó `sessionStorage`: guardaría el texto en claro.

## Implementación
- `src/lib/client/local-draft/`:
  - la bóveda (`local-draft-vault.ts`) cifra con AES-GCM de 256 bits, con una clave no extraíble por usuario y clínica, generada en el navegador. Clave y copia viven en IndexedDB.
  - el *hook* `useLocalDraftCopy` decide cuándo escribir, ofrecer y borrar.
- El componente `LocalDraftRecovery` del atendimento muestra el aviso "Texto não salvo encontrado neste computador" con "Recuperar texto não salvo" y "Descartar". Si el servidor guardó después de la copia, lo advierte.
- La copia se escribe solo tras un guardado fallido. Clave por registro: `clinical-encounter:<encounterId>`, con el `updatedAt` del servidor como base.
- Se borra:
  - al guardar con éxito;
  - al firmar;
  - al descartarla;
  - a las 24 horas;
  - en "Sair": `signOut()` borra la base de datos entera.
- *Pit of success*: `no-restricted-globals` prohíbe `indexedDB` fuera de `local-drafts.ts`.

## Psicología: sin copia local
No se guardan borradores de psicología en el navegador. En el servidor, el contenido se cifra con su propia clave y solo lo lee la psicóloga titular (RLS de propietario; sigilo CFP, Res. 001/2009 y 06/2019). Una copia local quedaría con la clave en el perfil del navegador de un equipo que puede ser compartido: no ofrece la misma garantía. `psychology/isolation.test.ts` comprueba que el espacio de psicología no alcanza ningún módulo de `local-draft`.

## Razonamiento LGPD
En `docs/07-arquitectura-y-api.md`, §4.2.1. Resumen:
- la finalidad es solo no perder el texto, con la misma base legal que el prontuario (Art. 11 II f);
- minimización: solo tras un fallo, solo ese borrador y como máximo 24 horas;
- seguridad (Art. 46): clave no extraíble por usuario y clínica; los datos adicionales atan la copia a su ranura; la aplicación solo lee la ranura del usuario de la sesión; borrar la clave deja ilegible cualquier resto.
- Riesgo residual: quien tenga el perfil del sistema operativo y las herramientas de desarrollo podría usar la clave hasta "Sair" o 24 horas. En esa ventana también tendría la sesión abierta.

## Criterios de aceptación
- [x] La copia lleva clave por registro y `updatedAt` base. Se borra al guardar o firmar y al cerrar la sesión. Por la decisión, se escribe solo cuando el guardado falla.
- [x] Al abrir el atendimento con una copia distinta del servidor, se ofrece "Recuperar texto não salvo". Nunca se restaura sin pedirlo, y se avisa si el servidor es más nuevo.
- [x] Test de componente `clinical-encounter-workspace.local-copy.test.tsx`: escribir sin red, desmontar, volver a montar, ver la oferta y restaurar. También cubre otro usuario, la firma, el cierre de sesión, el descarte y el servidor más nuevo.
- [x] Tests unitarios de la bóveda (`local-draft-vault.test.ts`): cifrado, ranura, TTL, borrado total, clave única con dos pestañas.
- [x] E2E `e2e/unsaved-draft-reliability.spec.ts`:
  - sin red (`context.setOffline`), cierra la pestaña y comprueba que IndexedDB solo guarda texto cifrado;
  - restaura y guarda;
  - al salir, la base de datos desaparece.
