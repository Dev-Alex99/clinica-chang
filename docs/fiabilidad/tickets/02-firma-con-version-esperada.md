# 02 — La firma comprueba la versión que el profesional revisó

**Riesgo:** bajo-medio · **Origen:** hallazgo 9 · **Tamaño:** medio día

## Problema
`POST /api/v1/clinical-records/:id/sign` llama a `signClinicalRecord` sin `expectedUpdatedAt` (`src/app/api/v1/clinical-records/[id]/sign/route.ts:33`). El cliente envía la petición sin cuerpo (`src/components/atendimento/clinical-encounter-workspace.tsx:363`). La firma de psicología tampoco compara la versión (`src/lib/psychology/psychology-service.ts:660-676`). Si otra pestaña guarda entre el último guardado de esta y la firma, se firma un texto que el profesional no vio. El cierre del atendimento ya envía la versión (`use-close-encounter.tsx:173`).

## Criterios de aceptación
- Las dos firmas aceptan `{ expectedUpdatedAt }` y responden 409 (`ClinicalRecordStaleError` o su equivalente en psicología) si la versión cambió.
- Los clientes envían el `updatedAt` del guardado previo a la firma.
- Test de carrera con `raceBehindLock`: un guardado de otra pestaña compite con la firma y el resultado es 409, nunca una firma del texto ajeno.
