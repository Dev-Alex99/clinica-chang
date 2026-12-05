# 11. Revisión Pre-Lanzamiento (2026-12-05)

Resultado de la auditoría de seguridad/API, frontend UI/UX y datos/despliegue, y de la pasada de endurecimiento posterior (rama `chore/launch-hardening`).

## Corregido

**Seguridad y API**
- Cabeceras de seguridad (CSP, HSTS, anti-framing, `noindex`), control de origen y límite de tamaño de peticiones.
- Login: límite por IP real (último salto del proxy) y por cuenta, respuesta de tiempo uniforme, rotación de sesión.
- Contraseña mínima de 10 caracteres y cambio de contraseña propio (revoca las demás sesiones).
- Bloqueo de pantalla aplicado en el servidor (`sessions.locked_at`).
- Streams SSE se cierran al caducar, bloquear o revocar la sesión o la TV.
- Adjuntos: verificación de firma de archivo y de pertenencia al paciente.
- Notas de encaminhamento ocultas a recepción/administración.
- `drizzle-orm` y `postcss` actualizados.

**Datos y despliegue** (migraciones `0007`, `0008`)
- Inmutabilidad de documentos emitidos, TCLE firmados y adjuntos; bloqueo de `TRUNCATE`.
- Senhas de fila sin colisiones; la agenda respeta bloqueos y sala ocupada (salvo encaixe).
- Pool con timeouts, health check contra la base, validación de entorno al arrancar.
- Bootstrap solo crea (nunca sobrescribe); `db:seed` y los tests rechazan bases no descartables.
- Servicio `backup` diario, CI en GitHub Actions, versión de pnpm fijada.

**Frontend**
- Autoguardado, aviso al salir y firma abortada si falla el guardado.
- Alergias/medicaciones muestran "no verificadas" si no cargan.
- Cola en tiempo real con reconexión y respaldo por sondeo; re-login sin perder texto.
- Páginas de error/carga en pt-BR, diálogos accesibles, confirmación antes de dar de baja alertas.

## Pendiente antes de cargar pacientes reales

1. **Backup fuera del VPS** (R2/S3) y prueba de restauración en el servidor. Guardar offline `PSYCHOLOGY_ENCRYPTION_KEY`.
2. **Decisión:** psicología lee hoy medicaciones y pedidos de exámenes de cualquier paciente; la matriz de [03](03-roles-y-permisos.md) lo restringe.
3. **Decisión:** el dictado por voz usa el reconocimiento del navegador (en Chrome el audio sale a Google). Informar/consentir según LGPD o desactivar.
4. Un `ADMIN` puede restablecer la contraseña de un psicólogo y entrar con su cuenta: forzar cambio en el siguiente login y/o MFA.
5. La app conecta como superusuario de PostgreSQL y falta el RLS de `psychology_records` exigido en AGENTS.md.
6. Revisión visual manual de modales, TV real (audio) y tablet.

## Pendiente posterior

- Auditoría de lecturas de listados (búsqueda de pacientes, consentimientos, agenda, pagos).
- Control de versión en la edición de prontuario (dos pestañas pueden sobrescribirse).
- Nombre reducido del panel TV aplicado en servidor; caducidad de dispositivos.
- `zod` 4 (aviso de memoria; mitigado por el límite de tamaño).
- Rotación de clave de psicología (usar `keyId`), paginación de listados, dividir los componentes de más de 2000 líneas.
