# Ensayo general en producción

Kit para recorrer un día de clínica completo **en producción** (`https://app.curadesk.com.br`) sin tocar datos reales: una clínica de prueba aislada, "Clínica Ensaio CuraDesk", con una cuenta por papel y pacientes ficticios. Sirve para confirmar, después de un despliegue y antes de abrir una clínica nueva, que el flujo de punta a punta funciona en el servidor real, con sus tiempos.

**Reglas.**

- Solo se ensaya en la clínica cuyo nombre es **exactamente** `Clínica Ensaio CuraDesk` (slug `clinica-ensaio-curadesk`, prefijo `ENS`). La suite lo comprueba después de **cada** inicio de sesión (`GET /api/auth/me`): si la sesión está en otra clínica, si la cuenta pertenece también a otra clínica (`canSwitchClinic`) o si no tiene el papel esperado, se detiene antes de escribir nada. Todas las escrituras por API llevan `X-Clinic-Id` con el id comprobado.
- Las contraseñas y los secretos TOTP solo existen en `~/.config/curadesk/ensaio.env` (modo `600`, directorio `700`) del puesto del operador. Ningún comando los imprime: la CLI de credenciales se niega a escribir el payload en una terminal, y la de la plataforma solo dice cuántas cuentas creó o actualizó.
- Los pacientes son evidentemente ficticios (`Paciente Ensaio 01 <marca>`, `Paciente Ensaio 02 <marca>`), con CPF de formato válido en el rango `000…` (no asignado a personas) y teléfono `(71) 90000-000x`. La marca de cinco caracteres distingue cada ejecución.
- La suite no guarda trazas, capturas ni vídeos (tendrían cookies de sesión). El informe solo lleva tiempos, resultados y recuentos.
- No se borra nada: lo que firma el ensayo (prontuario, registro psicológico, documentos, auditoría) es inmutable como cualquier otro registro. El desmontaje suspende la clínica y desactiva sus cuentas.

## 1. Requisitos

- La versión desplegada incluye este kit (CLI `rehearsal-provision`/`rehearsal-teardown` en `/app/docker/clinic-admin.cjs`) y la migración `0071` (elimina el listado público de clínicas de `/privacidade`). Despliegue normal de Coolify; la migración no necesita pasos manuales.
- En el puesto del operador: este repositorio con `pnpm install` y Chromium de Playwright (`pnpm exec playwright install chromium`).
- Acceso SSH al VPS y el nombre del contenedor `app` del recurso (ver [runbook 12](./12-runbook-primer-despliegue-develop.md), paso 1). Abajo, `<vps>` y `<app>`.

## 2. Procedimiento

1. **Credenciales locales** (una vez; se niega a sobrescribir un archivo existente):
   ```bash
   pnpm rehearsal:credentials init
   ```
   Crea `~/.config/curadesk/ensaio.env` con el nombre de la clínica, y para cada papel (`RECEPTION`, `DOCTOR`, `PSYCHOLOGIST`, `CASHIER`) correo, contraseña aleatoria de 32 caracteres y secreto TOTP. Otro archivo: `--file <ruta>`.
2. **Alta (o puesta al día) de la clínica de ensayo en producción.** El payload (contraseñas y secretos, sin correos) viaja por la entrada estándar del SSH; nunca toca disco en el VPS:
   ```bash
   pnpm --silent rehearsal:credentials payload | ssh <vps> docker exec -i <app> node /app/docker/clinic-admin.cjs rehearsal-provision
   ```
   Crea la clínica si no existe (perfil y datos de contacto de ensayo, CNPJ y CNES de prueba), la reactiva si estaba suspendida, y crea o actualiza las cuatro cuentas `recepcao|medico|psicologa|caixa@ensaio.curadesk.invalid` con la contraseña y el TOTP del archivo (MFA activado, sin cambio de contraseña obligatorio). Las cuentas existentes pierden sus códigos de recuperación y sesiones. Médico (CRM 990001, Clínica Geral, Consultório 1) y psicóloga (CRP 990001, Psicologia, Consultório 3) quedan con perfil profesional. Es idempotente y dos ejecuciones a la vez se serializan. Se niega (salida `1`) si el slug pertenece a una clínica con otro nombre o si alguno de esos correos ya trabaja en otra clínica.
3. **El día simulado:**
   ```bash
   pnpm rehearsal --base-url https://app.curadesk.com.br --report ~/curadesk-ensaio/$(date +%F).md
   ```
   Opciones: `--credentials <archivo>` (por defecto el del paso 1) y `--allow-unknown-backup` (solo para una compilación local sin el servicio de copias). Termina con `0` si todo pasó; el informe Markdown se escribe en ambos casos.
4. **Desmontaje** (al terminar, siempre):
   ```bash
   ssh <vps> docker exec <app> node /app/docker/clinic-admin.cjs rehearsal-teardown
   ```
   Suspende la clínica y desactiva las cuentas que solo pertenecen a ella (revoca sus sesiones). Con la clínica suspendida, su aviso `/privacidade/clinica-ensaio-curadesk`, sus enlaces públicos y su TV dejan de responder, y no aparece en ninguna superficie pública. El siguiente ensayo vuelve al paso 2, que la reactiva.

## 3. Qué recorre la suite

Un único test de Playwright (`e2e/rehearsal/clinic-day.rehearsal.ts`, configuración `playwright.rehearsal.config.ts`; `pnpm test:e2e` no lo ejecuta) con un paso cronometrado por etapa:

| # | Paso | Comprueba |
|--:|:--|:--|
| 1 | Salud | `GET /api/health`: `status ok`, RLS activo, copia de seguridad `ok` |
| 2 | Recepción | Login con contraseña + TOTP y guardia de clínica |
| 3 | TV | La recepción vincula una TV nueva (código de `/painel`); la TV muestra la bienvenida de la clínica |
| 4–5 | Pre-cadastro | Dos enlaces de uso único, rellenados en otro navegador con datos ficticios y la casilla de ciencia del Aviso de Privacidad |
| 6 | Check-in | Paciente 01 con el médico, paciente 02 con la psicóloga |
| 7–8 | Llamada | El médico llama al paciente 01 y la TV muestra "Dirija-se ao Consultório 1" |
| 9 | SOAP | S/O/A/P, signos vitales, CID-10 G44.2, borrador guardado |
| 10 | Receta | Loratadina (simple) + Sertralina (Controle Especial, RCE): dos recetas emitidas |
| 11 | Exámenes | Solicitação de Exames con hemograma y glucemia |
| 12 | PDF | Descarga de los tres PDF (`%PDF-`) |
| 13 | Firma | "Assinar e finalizar"; el prontuario reabierto dice "Prontuário Assinado" |
| 14–15 | Psicología | La psicóloga llama al paciente 02 (TV), registra la sesión y la firma ("Assinado em …") |
| 16–17 | Caja | Pago Pix de R$ 1,00; el mismo POST se repite con la misma `idempotencyKey` y devuelve el mismo pago; el día tiene un solo pago del paciente |
| 18 | Auditoría | La consola `/admin/auditoria` abre y `GET /api/v1/admin/audit-logs` desde el inicio tiene `TV_DEVICE_PAIRED`, `ONBOARDING_LINK_CREATED`, `ONBOARDING_LINK_COMPLETED`, `ENCOUNTER_CHECK_IN`, `ENCOUNTER_STATUS_CHANGE`, `CLINICAL_RECORD_SIGNED`, `DOCUMENT_CREATED`, `PSYCHOLOGY_RECORD_SIGNED` y `PAYMENT_RECORDED` |
| 19 | Salud | Repite el paso 1 al final |

Cada acción espera como máximo 30 s y cada navegación 60 s: un control que no aparece hace fallar su paso enseguida, y el informe nombra el paso y la primera línea del error.

## 4. Informe

`--report <ruta>` recibe un Markdown corto en pt-BR (lo lee el equipo de la clínica): entorno, inicio (hora de Bahía), resultado, tiempo total, paso más lento, una tabla con el tiempo de cada paso y observaciones (marca de los pacientes, estado de la copia de seguridad, PDFs verificados, idempotencia del pago, número de eventos de auditoría).

## 5. Prueba local (`pnpm rehearsal:local`)

Ensaya el propio kit contra una compilación de producción local, nunca contra un servidor desplegado:

```bash
pnpm rehearsal:local --report /tmp/ensaio-local.md   # --skip-build si .next-e2e ya está compilado
```

Recrea la base E2E desechable de la worktree (`*_e2e_test`) con los datos demo (así hay una clínica "real" al lado), compila con `next build` en `.next-e2e`, genera un archivo de credenciales temporal (`600`), ejecuta `rehearsal-provision` con la CLI y el payload por la entrada estándar, sirve la compilación con `next start` como rol de aplicación, corre `pnpm rehearsal` con `--allow-unknown-backup`, ejecuta `rehearsal-teardown` y comprueba que el aviso de privacidad de la clínica de ensayo ya no se publica.

Evidencia (2026-12-17, compilación local de esta rama): 19/19 pasos correctos en 16,8 s; 3 PDFs verificados; pago repetido con la misma clave → un solo pago con el mismo id; 85 eventos de auditoría con todos los esperados; después del desmontaje, clínica `SUSPENDED`, 4 cuentas desactivadas y aviso público retirado.

## 6. Problemas frecuentes

- **`Refusing to rehearse: …`**: la sesión no está en la clínica de ensayo. No continúes: revisa `--base-url` y que el archivo de credenciales sea el del ensayo.
- **El login no avanza del código**: el reloj del puesto debe estar sincronizado (TOTP de 30 s). La suite nunca reutiliza un código de la misma ventana (el servidor lo rechazaría) y espera a la siguiente si hace falta.
- **Credenciales rechazadas tras un desmontaje**: las cuentas están desactivadas; repite el paso 2.
- **`… is readable by others; run chmod 600 on it.`**: el archivo de credenciales perdió su modo; corrígelo antes de seguir.
- **Copia de seguridad `late` o `failed`**: la suite falla en el paso 1 a propósito; revisa el servicio `backup` (docs/09, sección 5) antes de dar el ensayo por bueno.
