# 07 — Error de cifrado de psicología en pt-BR, sin reintentos infinitos

**Riesgo:** medio · **Origen:** hallazgo 10 · **Tamaño:** 2–3 horas

## Problema
`PsychologyCryptoError` (`src/lib/psychology/crypto.ts:16`) no tiene mapeo HTTP. Si la clave se rota sin declarar la anterior en `PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS`, cada lectura, guardado y firma de una nota de psicología responde 500 genérico, y el autoguardado reintenta cada 30 s sin fin.

## Criterios de aceptación
- Esos errores responden 503 `PSYCHOLOGY_KEY_UNAVAILABLE` ("As notas de psicologia estão temporariamente indisponíveis. Avise a administração.") y se registran como error con el id de clave, nunca con el contenido.
- El autoguardado deja de reintentar ante ese código y lo muestra en "Não salvo".
- `/api/health` comprueba que la clave actual descifra una muestra.
