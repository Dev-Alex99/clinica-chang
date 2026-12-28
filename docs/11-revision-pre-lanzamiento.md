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
- Senhas de fila sin colisiones; la agenda respeta bloqueos y sala ocupada, también en un encaixe. El encaixe solo omite el solapamiento con otras citas del mismo profesional y su horario de atención.
- Pool con timeouts, health check contra la base, validación de entorno al arrancar.
- Bootstrap solo crea (nunca sobrescribe); `db:seed` y los tests rechazan bases no descartables.
- Servicio `backup` diario, CI en GitHub Actions, versión de pnpm fijada.

**Frontend**
- Autoguardado, aviso al salir y firma abortada si falla el guardado.
- Alergias/medicaciones muestran "no verificadas" si no cargan.
- Cola en tiempo real con reconexión y respaldo por sondeo; re-login sin perder texto.
- Páginas de error/carga en pt-BR, diálogos accesibles, confirmación antes de dar de baja alertas.

**Segunda pasada** (migraciones `0009`–`0011`)
- La aplicación corre con el rol restringido `clinica_chang_app`; **RLS** aísla `psychology_records` y sus adendos por psicólogo.
- Psicología ya no lee medicaciones ni pedidos de exámenes (matriz de [03](03-roles-y-permisos.md)).
- Una contraseña definida por un `ADMIN` obliga a cambiarla en el siguiente acceso.
- Un médico solo crea prontuário y abre atenciones asignadas a él; la apertura queda auditada.
- La edición de borradores rechaza sobrescribir una versión guardada en otra ventana.
- No se puede encolar dos veces al mismo paciente con el mismo profesional en el día.
- La TV no recibe nombres completos salvo opción explícita; una TV 60 días sin uso debe volver a emparejarse.
- Dictado por voz desactivado salvo `VOICE_DICTATION_ENABLED=true`.
- Réplica de backups cifrada fuera del VPS (`BACKUP_REMOTE`), listado de pacientes auditado, claves de psicología anteriores admitidas para rotación y fuente de la interfaz autoalojada.

## Pendiente antes de cargar pacientes reales

1. **Configurar la réplica off-site** (variables en [09](09-despliegue-coolify-hostinger.md)) y probar una restauración desde el bucket. Guardar offline `PSYCHOLOGY_ENCRYPTION_KEY` y `BACKUP_PASSPHRASE`.
2. Revisión visual manual de modales, TV real (audio), tablet, bloqueo con dos pestañas y caducidad de sesión.
3. **Configurar el horario de atención de cada profesional** (Agenda → "Horários"). Un profesional sin horario no tiene disponibilidad: la grilla muestra "Agenda não configurada" y solo admite encaixes.
4. Cerrado para quien tiene MFA: la contraseña temporal que define un `ADMIN` ya no reinicia la MFA del titular, así que sin su segundo factor no se entra. `ADMIN`, `PSYCHOLOGIST` y `DOCTOR` la tienen obligatoria. Solo una `SECRETARY` sin MFA sigue expuesta (queda auditado y el titular lo nota al no poder entrar).

## Pendiente posterior

- MFA obligatoria para `DOCTOR` implementada (2026-12-28). Pendiente: rotación de `MFA_ENCRYPTION_KEY` y regeneración de códigos de recuperación por el propio usuario.
- Auditoría de las demás lecturas de listados (consentimientos, agenda, pagos).
- `zod` 4 (aviso de memoria; mitigado por el límite de tamaño).
- Paginación de listados y dividir los componentes de más de 2000 líneas.
- Tests de los helpers de cliente (autoguardado, bloqueo, reconexión) y aviso de salida en formularios de documentos y encaminhamento.
