# 03 — Dos pestañas crean el registro a la vez: adoptar el existente

**Riesgo:** medio · **Origen:** hallazgo 7 · **Tamaño:** medio día

## Problema
Si dos pestañas se abren antes de que exista el `clinical_record` (o el `psychology_record`), las dos hacen POST. La que pierde recibe 422 "Já existe um prontuário clínico vinculado a este atendimento." (`src/lib/clinical/clinical-service.ts:280,342`) o un 409 de unicidad. El autoguardado lo clasifica como "rechazado" y vuelve a fallar en cada cambio. Para salir, el usuario tiene que recargar, y pierde el texto de esa pestaña.

## Criterios de aceptación
- El servidor responde un 409 con código propio (`CLINICAL_RECORD_EXISTS`) que incluye el id del registro existente.
- El cliente deja de hacer POST y muestra el mismo aviso de conflicto que un guardado obsoleto (copiar el texto y recargar), sin descartar lo escrito.
- Lo mismo para psicología (`psychology_records_encounter_id_unique`).
