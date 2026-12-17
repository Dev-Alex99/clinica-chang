# 02 — La firma comprueba la versión que el profesional revisó

> **Estado: hecho (2026-12-16, commit `04bd902`).**

**Riesgo:** bajo-medio · **Origen:** hallazgo 9 · **Tamaño:** medio día

## Problema
`POST /api/v1/clinical-records/:id/sign` llama a `signClinicalRecord` sin `expectedUpdatedAt` (`src/app/api/v1/clinical-records/[id]/sign/route.ts:33`). El cliente envía la petición sin cuerpo (`src/components/atendimento/clinical-encounter-workspace.tsx:363`). La firma de psicología tampoco compara la versión (`src/lib/psychology/psychology-service.ts:660-676`). Si otra pestaña guarda entre el último guardado de esta y la firma, se firma un texto que el profesional no vio. El cierre del atendimento ya envía la versión (`use-close-encounter.tsx:173`).

## Criterios de aceptación
- Las dos firmas aceptan `{ expectedUpdatedAt }` y responden 409 (`ClinicalRecordStaleError` o su equivalente en psicología) si la versión cambió.
- Los clientes envían el `updatedAt` del guardado previo a la firma.
- Test de carrera con `raceBehindLock`: un guardado de otra pestaña compite con la firma y el resultado es 409, nunca una firma del texto ajeno.

## Implementación
- `readSignRequest` (`src/lib/http/sign-request.ts`) exige `{ expectedUpdatedAt }` en las dos rutas de firma. Sin él, responde `422` con "Não foi possível confirmar a versão revisada. Recarregue a página e assine novamente.", así que ningún cliente puede firmar sin fijar la versión.
- Médico: `signClinicalRecord` (movido a `clinical-sign.ts`) pasa la versión a `signClinicalRecordInTx`, que ya la comparaba bajo `FOR UPDATE`. Si no coincide: `409 CLINICAL_RECORD_STALE`.
- Psicología: `assertPsychologyRecordVersion` (`psychology-version.ts`) sirve al guardado y a la firma. En la firma no vale la excepción del mismo `editorId`. Responde `409 PSYCHOLOGY_RECORD_CONFLICT` con "…e não foi assinado. Recarregue a página, revise o texto e assine novamente.".
- Los dos espacios envían el `updatedAt` del guardado previo a la firma con `requestSignature` (`src/lib/client/request-signature.ts`).

## Criterios de aceptación
- [x] Las dos firmas aceptan `{ expectedUpdatedAt }`, ahora obligatorio, y responden 409 si la versión cambió.
- [x] Los clientes envían el `updatedAt` del guardado previo a la firma: tests de componente de los dos espacios.
- [x] Test de carrera con `raceBehindLock`: un guardado de otra pestaña retiene la fila y la firma recibe 409 sin firmar el texto ajeno. Otro test hace competir dos firmas: una firma y la otra recibe 409. Están en `clinical-sign-version.test.ts` y `psychology-sign-version.test.ts`.
- [x] E2E (`e2e/unsaved-draft-reliability.spec.ts`): otra pestaña guarda entre el guardado y la firma, y la pantalla muestra el 409 en pt-BR. Tras recargar, la firma funciona.
