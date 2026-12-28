# 07 — Error de cifrado de psicología en pt-BR, sin reintentos infinitos

**Riesgo:** medio · **Origen:** hallazgo 10 · **Tamaño:** 2–3 horas

**Estado:** hecho el 2026-12-28.

## Problema
`PsychologyCryptoError` (`src/lib/psychology/crypto.ts:16`) no tiene mapeo HTTP. Si la clave se rota sin declarar la anterior en `PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS`, cada lectura, guardado y firma de una nota de psicología responde 500 genérico, y el autoguardado reintenta cada 30 s sin fin.

## Criterios de aceptación
- Esos errores responden 503 `PSYCHOLOGY_KEY_UNAVAILABLE` ("As notas de psicologia estão temporariamente indisponíveis. Avise a administração.") y se registran como error con el id de clave, nunca con el contenido.
- El autoguardado deja de reintentar ante ese código y lo muestra en "Não salvo".
- `/api/health` comprueba que la clave actual descifra una muestra.

## Solución
- `PsychologyCryptoError` (`src/lib/psychology/crypto.ts`) ahora transporta `keyId` (sin incluir jamás contenido clínico ni material de clave) en los fallos de clave ausente, clave malformada, sobre inválido y descifrado fallido (incluida una rotación sin `PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS`).
- `apiHandler` (`src/lib/http/api-handler.ts`) mapea de forma centralizada cualquier `PsychologyCryptoError` a HTTP `503` `PSYCHOLOGY_KEY_UNAVAILABLE` ("As notas de psicologia estão temporariamente indisponíveis. Avise a administração.", sin `Retry-After`) y lo registra con `logger.error` indicando ruta, código criptográfico y `keyId` (o `null`), sin texto ni contenido clínico.
- `useDraftAutosave` (`src/lib/client/use-draft-autosave.ts`) clasifica el `503` `PSYCHOLOGY_KEY_UNAVAILABLE` como `"unavailable"`: detiene los reintentos automáticos aunque cambie el borrador, conserva el texto en pantalla y muestra el mensaje en `"Não salvo: …"`, manteniendo el guardado manual disponible (un `503 SERVICE_UNAVAILABLE` de BD sigue reintentando cada 30 s).
- `/api/health` (`src/app/api/health/route.ts`) llama a `checkPsychologyEncryptionHealth()`, que cifra y descifra una muestra fija con la clave actual; expone `psychologyEncryption: { ok }` (sin filtrar el `keyId` en la respuesta pública), responde `503` si falla y registra el error en el servidor con `keyId` y `errorCode`.
- Tests: `src/lib/psychology/crypto.test.ts`, `src/lib/http/api-handler.test.ts`, `src/lib/psychology/psychology-crypto-error.test.ts`, `src/app/api/health/route.test.ts` y `src/components/atendimento/psychology-encounter-workspace.crypto-error.test.tsx`.
