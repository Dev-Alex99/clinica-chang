# T-LAB-6: acuse de recibo obligatorio y auditado de los valores críticos

Origen: auditoría `../auditoria-lab-pediatria-go-alergia-usg-2026-12-16.md`, "Redes de seguridad que faltan". Prioridad: media-alta. Estado: abierto (2026-12-16).

## Problema

Un pedido de examen con un valor crítico (`CRITICAL_LOW` / `CRITICAL_HIGH`, `lab-critical-values.ts`) sale primero en la bandeja como "Valor crítico", pero se cierra como cualquier otro resultado:
- "Marcar revisado" en la bandeja (`professional-inbox.tsx`) envía `PATCH /api/v1/exam-orders/:id` con `{ status: "REVIEWED" }`.
- El panel "Exames" (`exams-panel.tsx`) guarda el resultado con el mismo `status: "REVIEWED"`.

La revisión ya guarda quién y cuándo (`exam_orders.reviewed_by_professional_id`, `reviewed_at`) y se audita como `EXAM_ORDER_UPDATED`. Lo que falta:
- Nada obliga a reconocer el valor crítico de forma explícita.
- La auditoría no distingue un crítico reconocido de una revisión rutinaria.

## Por qué no se hizo el 2026-12-16

No cabía en medio día con los estándares del repositorio:
- `exams-panel.tsx` está en su tope de ratchet (746 líneas, `eslint-rules/ratchets.json`). Antes de añadir nada hay que extraer un módulo.
- Toca dos flujos de UI, el servicio y la ruta, con pruebas de concurrencia y la E2E.

## Propuesta

1. **Servicio** (`updateExamOrder`, `exam-orders-service.ts`):
   - Nuevo campo `acknowledgeCriticalValues: z.literal(true).optional()` en `updateExamOrderSchema`.
   - Al pasar a `REVIEWED` un pedido con algún valor vigente crítico (`examOrderHasCriticalValues`), leído bajo el bloqueo de la fila del pedido, sin el acuse se responde 422 con código `CRITICAL_VALUES_NOT_ACKNOWLEDGED` y el mensaje "Este resultado tem valor crítico: confirme que tomou ciência antes de marcar como revisado."
   - Con el acuse, el `EXAM_ORDER_UPDATED` lleva `criticalValuesAcknowledged: true` y los códigos de los analitos críticos, nunca los valores (cero PHI en metadatos innecesarios).
2. **Bandeja:** en un ítem con `criticalValues`, "Marcar revisado" abre una confirmación ("Tomei ciência do valor crítico") antes del `PATCH` con el acuse.
3. **Panel "Exames":** la misma confirmación al guardar un resultado con valores críticos. Antes, extraer el formulario de revisión a su propio módulo para bajar del tope.
4. **Exportación del prontuário:** mostrar "Valor crítico ciente: <profesional> em <fecha>".

## Criterios de aceptación

- Revisar sin acuse un pedido con un valor crítico vigente: 422, sin cambios en la fila ni en la auditoría.
- Revisar con acuse: `REVIEWED`, con `reviewed_by` / `reviewed_at`, y la auditoría marca el acuse.
- Un pedido sin críticos se revisa igual que hoy, con o sin el campo.
- Concurrencia:
  - Un valor que pasa a crítico (`recordExamResultValues`) en carrera con una revisión sin acuse termina en éxito o 422, nunca 500, y nunca queda `REVIEWED` sin acuse con un crítico vigente.
  - Dos revisiones simultáneas: una gana y la otra no produce un 500.
- Las pruebas de componente de la bandeja y del panel cubren la confirmación; la E2E sigue en verde.

## Fuentes

- Joint Commission NPSG.02.03.01: comunicar a tiempo los resultados críticos.
- CAP GEN.41320: registro de quién recibió el valor crítico y cuándo.
