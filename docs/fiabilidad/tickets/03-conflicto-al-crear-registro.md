# 03 — Dos pestañas crean el registro a la vez: adoptar el existente

**Riesgo:** medio · **Origen:** hallazgo 7 · **Tamaño:** medio día

**Estado:** hecho el 2026-12-16 (commit `fix(records): answer a 409 with the existing record when two tabs create it`).

## Problema
Si dos pestañas se abren antes de que exista el `clinical_record` (o el `psychology_record`), las dos hacen POST. La que pierde recibe 422 "Já existe um prontuário clínico vinculado a este atendimento." (`src/lib/clinical/clinical-service.ts:280,342`) o un 409 de unicidad. El autoguardado lo clasifica como "rechazado" y vuelve a fallar en cada cambio. Para salir, el usuario tiene que recargar, y pierde el texto de esa pestaña.

## Criterios de aceptación
- El servidor responde un 409 con código propio (`CLINICAL_RECORD_EXISTS`) que incluye el id del registro existente.
- El cliente deja de hacer POST y muestra el mismo aviso de conflicto que un guardado obsoleto (copiar el texto y recargar), sin descartar lo escrito.
- Lo mismo para psicología (`psychology_records_encounter_id_unique`).

## Solución
- `RecordAlreadyExistsError` (`src/lib/http/record-already-exists.ts`): 409 con `code` (`CLINICAL_RECORD_EXISTS` o `PSYCHOLOGY_RECORD_EXISTS`), mensaje en pt-BR ("…já foi criado em outra janela ou dispositivo. Copie seu texto e recarregue a página.") y `recordId`. Las dos rutas de creación lo responden con `mapError: mapRecordAlreadyExists`.
- Clínica: la comprobación bajo el *lock* del atendimento pasa a `assertNoClinicalRecordFor` (`src/lib/clinical/clinical-record-exists.ts`).
- Psicología: la creación ahora toma el *lock* del atendimento y comprueba antes de insertar (`lockEncounterForFirstPsychologyRecord`, `src/lib/psychology/psychology-record-exists.ts`). Un registro de otra psicóloga, invisible por RLS, sigue chocando con `psychology_records_encounter_id_unique` y responde el 409 `PSYCHOLOGY_RECORD_CONFLICT` de antes.
- Cliente: `useDraftAutosave` gana el resultado `conflict` (`outcomeForFailure`): tras ese 409 no se lanza ningún autoguardado más hasta recargar, el texto queda en pantalla y "Não salvo: …" muestra el mensaje. El guardado manual sigue disponible y vuelve a mostrarlo. Un 409 obsoleto (`*_STALE`) no cambia: el ticket 02 trabaja en esa zona.
- Tests: carreras deterministas (`raceBehindLock`) en `clinical-record-create-race.test.ts` y `psychology-record-create-race.test.ts`, respuesta de la ruta en `record-already-exists.test.ts` y el componente en `clinical-encounter-workspace.record-exists.test.tsx`.
