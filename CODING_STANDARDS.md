# Estándares de Ingeniería y Código — CuraDesk

> **Filosofía:** **"Pit of Success"** (diseñar el código para que el camino más fácil sea el seguro y correcto) y **"Sin Atajos" (*No Workarounds*)**.
> **Audiencia:** Desarrolladores humanos y agentes de programación AI que trabajen en este repositorio.
> **Naturaleza del sistema:** Software clínico con datos sensibles de salud (PHI/PII) sujeto a **LGPD**, **CFM** y **CFP/CRP** en Brasil. La seguridad, integridad y trazabilidad nunca son opcionales.

---

## 1. Convenciones de Idioma

Para evitar ambigüedad entre capas técnicas, regulatorias y de negocio, se aplican tres idiomas de forma estricta:

| Capa | Idioma Obligatorio | Ejemplos |
| :--- | :--- | :--- |
| **Código fuente, DB, APIs, tests y commits** | **Inglés (`en`)** | `patients`, `encounters`, `psychology_records`, `callNextPatient()`, `feat(queue): enforce priority ordering` |
| **Interfaz de usuario (UI), mensajes de validación al usuario y PDFs clínicos** | **Portugués de Brasil (`pt-BR`)** | *Prontuário Eletrônico*, *Chamar Paciente*, *CPF inválido*, *Receituário*, *Laudo de Ultrassonografia* |
| **Documentación del proyecto, ADRs y specs** | **Español (`es`)** | `docs/08-plan-de-desarrollo-y-roadmap.md`, especificaciones funcionales y guías internas |

### Reglas prácticas de idioma
- **Nunca** mezclar nombres de columnas o variables en portugués/español dentro del código TypeScript o SQL (usar `appointment_date`, no `data_consulta`; usar `medical_license_number`, no `numero_crm`, salvo acrónimos oficiales en tipos de consejo como `councilType: 'CRM' | 'CRP'`).
- Todas las cadenas visibles al usuario final en `pt-BR` deben vivir en constantes/diccionarios de UI claros y coherentes con la terminología clínica brasileña.
- Las CLI de operador (`src/cli/**`, p. ej. `clinic-admin` y `documents-maintenance`) no son UI del usuario final: las usa el equipo de plataforma por `docker exec`, así que su uso, su salida y sus errores van en **inglés**, incluidos los mensajes de validación de los módulos que solo ellas alimentan (`src/lib/platform/clinic-provisioning.ts`). Un mismo comando no mezcla idiomas (QA 06/11).
- Los mensajes de commit siguen **Conventional Commits** en inglés: `feat(scope): ...`, `fix(scope): ...`, `test(scope): ...`, `refactor(scope): ...`, `docs(scope): ...`.

---

## 2. TypeScript Estricto y Validación en Fronteras

### 2.1 Configuración obligatoria de TypeScript
El `tsconfig.json` del proyecto debe mantener activas, como mínimo, las siguientes banderas:

```json
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "exactOptionalPropertyTypes": true,
    "forceConsistentCasingInFileNames": true
  }
}
```

### 2.2 Reglas de tipado
- **Prohibido `any`:** usar `unknown` y estrechar (*narrow*) el tipo mediante esquemas **Zod** o *type guards* explícitos.
- **Prohibidos los casts inseguros (`as Foo`):** solo se permite `as const` o conversiones respaldadas por validación previa.
- **Prohibido `@ts-ignore` y `@ts-nocheck`:** nunca silenciar el compilador. El uso excepcional de `@ts-expect-error` solo se acepta en tests unitarios que verifican errores de tipado.
- **Tipos de dominio (*Branded Types*):** usar tipos diferenciados para identificadores críticos (`PatientId`, `UserId`, `ClinicalRecordId`, `Cpf`, `Cns`) para impedir pasar un ID de usuario donde se espera un ID de paciente.

### 2.3 Zod en todas las fronteras
Todo dato que cruza una frontera de confianza **debe** validarse con un esquema Zod antes de tocar la lógica de negocio:
1. **Inputs y outputs de API** (body, query params, path params y payloads de respuesta).
2. **Variables de entorno** (fallar rápido al arrancar si falta `DATABASE_URL`, claves de sesión o configuración de almacenamiento).
3. **Payloads `JSONB` de especialidades** (`specialty_payload` en `clinical_records` para *Clínica Geral*, *Alergologia*, *Ultrassonografia*, etc.):
   - Todo payload `JSONB` debe incluir `schemaVersion: z.literal(1)` (o la versión vigente) para soportar evolución futura sin romper registros firmados históricos.
   - Validar con Zod **antes de escribir** y **al leer** desde PostgreSQL.

### 2.4 Trinquetes de deuda en el lint
`pnpm lint` impide que la deuda existente crezca. Estas reglas propias (`eslint-rules/`) tienen sus excepciones heredadas en `eslint-rules/ratchets.json`:

| Regla | Qué exige | Excepción heredada |
| :--- | :--- | :--- |
| `clinica/max-lines-ratchet` | Ningún archivo nuevo supera **600 líneas** (contando líneas en blanco y comentarios). | `maxLines`: tope individual igual al tamaño del archivo cuando se registró. |
| `clinica/no-api-json-cast` | En `src/`, no se aplica `as Tipo` sobre el resultado de `res.json()` o de `fetch`, ni sobre variables, propiedades o desestructuraciones que lo contengan. Se permiten `as unknown` y `as const`. Como `res.json()` devuelve `any`, tampoco se le da tipo sin `as`: la regla también rechaza que su resultado llegue a una variable con anotación (`const data: Foo = await res.json()`), al primer parámetro tipado de un *callback* de `.then` o al `return` de una función con tipo de retorno declarado. Se permiten `unknown` y `Promise<unknown>`. La respuesta se valida con un esquema Zod o con un *type guard*. | `apiJsonCasts`: número de casts y anotaciones de este tipo que tenía cada archivo. |
| `clinica/no-raw-db-import` | En `src/` y `e2e/`, nadie importa el handle de plataforma (`getPlatformDb` de `@/db`, también por *namespace*, reexportación o `import()`). Los datos de clínica pasan por un `TenantScope` (`src/db/tenant-scope.ts`, ADR 0001). Quedan fuera el propio módulo (`src/db/index.ts`, `src/db/tenant-scope.ts`) y los tests (`*.test.ts(x)`, `__tests__/`, `src/test/`). | `rawDbImports`: los módulos de plataforma que pueden usarlo (identidad, health, localizador de TV, rate limit y seed). Tras el *contract* de la spec 02 la lista no admite módulos de clínica. |
| `clinica/no-tiny-text` | En `src/`, ninguna cadena lleva un tamaño de letra arbitrario menor de 12 px (`text-[10px]`, `text-[11px]`, `sm:text-[0.65rem]`…). El texto usa la escala de `DESIGN.md` (`text-xs` = 12 px solo para metadatos). | `tinyText`: número de tamaños menores de 12 px que tenía cada archivo (478 en 83 archivos al adoptarla, spec 05/01). Los tickets de área de la spec 05 lo llevan a 0. |
| `clinica/radius-scale` | En `src/` (salvo tests, cuyas cadenas son prosa), ninguna cadena lleva un radio de esquina fuera de la escala de `DESIGN.md`: solo `rounded-md` (controles), `rounded-lg` (paneles, diálogos, menús, avisos), `rounded-full` (badges) y `rounded-none`, con o sin esquina (`rounded-t-lg`), variante o `!`. Rechaza `rounded`, `rounded-sm`, `rounded-xl`, `rounded-2xl`, `rounded-[10px]`… | `offScaleRadius`: número de radios fuera de escala de cada archivo (124 en 74 archivos al adoptarla, spec 09/01; quedan solo los de la pestaña Documentos y de la fila, que llevan los tickets 09/02 y 09/03). |
| `clinica/form-no-native-validation` | En los `.tsx` de `src/` (salvo tests), un `<form>` de HTML lleva `noValidate`: el globo nativo del navegador sale en su idioma, no en pt-BR. Lo normal es usar `Form` de `src/components/ui/form.tsx`, que ya lo lleva, muestra todos los errores a la vez junto a cada `Field` y en un resumen, y lleva el foco al primer campo inválido (también si lo señala un 422 con `details[].path`). | `nativeValidation`: número de `<form>` sin `noValidate` que tenía cada archivo (QA 06/02). Vacío desde QA 06/03: no admite excepciones nuevas. |
| `clinica/form-method-post` | En los `.tsx` de `src/` (salvo tests), un `<form>` de HTML lleva `method="post"` literal, después de cualquier *spread*, y un `action` (si lo tiene) literal y sin *query*. Enviado antes de que React hidrate, un formulario GET pone sus campos (contraseñas, CPF) en la URL, el historial, los logs del *proxy* y el `Referer` (QA 06/10). `Form` ya emite `method="post"` sin `action`. Los formularios de página renderizados en el servidor (login, código de invitación, cambio de contraseña, MFA y páginas públicas) envuelven sus campos en `DisabledUntilHydrated` (`src/components/ui/hydration.tsx`): deshabilitados hasta hidratar, no se escribe ni se envía nada que React no vea. El kit no lo hace, porque ese envoltorio (`display: contents`) rompería los `space-y-*` de quien lo usa. Si aun así llega un POST nativo, la página responde 200 y se vuelve a pintar vacía. | Ninguna: sin trinquete. |

**Holgura frente al tope (env/03).** Tras ESLint, `pnpm lint` ejecuta `scripts/check-headroom.mjs`: un archivo no heredado que la rama hizo crecer respecto a su *merge-base* con la rama de integración falla si acaba por encima de **560 líneas** (600 menos 40). Así se divide en el ticket que lo hace crecer, no en el merge con otra rama que también lo hizo crecer. La rama de integración es `develop`, u otra con `CLINICA_HEADROOM_BASE=<rama>` (también se prueba `origin/<rama>`); si no existe, el chequeo lo dice y pasa. Un reformateo de todo el repo listado en `.git-blame-ignore-revs` que la rama trae y la de integración aún no tiene cuenta también como base: el tamaño del archivo justo después de ese commit no falla, pero sí lo que crezca encima.

**Formato (env/04).** Prettier (`.prettierrc.json`, `printWidth: 100`) decide el formato de todo el código; `eslint-config-prettier` apaga las reglas de estilo de ESLint que chocarían con él. `pnpm format` reformatea y `pnpm format:check` falla si algún archivo no está formateado; es una fase de `pnpm verify` y un paso de CI. Quedan fuera (`.prettierignore`) el Markdown (Prettier realinea una tabla entera al cambiar una celda), las migraciones y *snapshots* de Drizzle, `pnpm-lock.yaml` y los catálogos y tablas OMS en JSON. El commit que reformateó el repo está en `.git-blame-ignore-revs`, y `pnpm setup:git` configura `blame.ignoreRevsFile` para que `git blame` lo salte. Ese reformateo es la única excepción a «un tope nunca sube»: tras él, los topes de `maxLines` se recalcularon con `pnpm lint:ratchets --rebaseline` en un commit aparte, y algunos subieron o se añadieron solo por el cambio de formato.

Las listas funcionan como un trinquete: **solo pueden bajar**.
- Si un archivo heredado crece, o suma un cast, el lint falla. Hay que extraer código o validar la respuesta. No se sube el tope.
- Si un archivo heredado baja de su tope, el lint también falla y pide registrar el valor menor. Hay que ejecutar `pnpm lint:ratchets`. El script baja cada tope a la medición actual, elimina las entradas que ya no hacen falta (archivos de 600 líneas o menos, archivos sin casts y archivos borrados) y nunca añade ni sube nada. El `ratchets.json` resultante se commitea junto con el cambio.
- `pnpm lint:ratchets --rebaseline` registra la deuda actual tal cual, y por tanto puede añadir entradas o subir topes. Solo se usa al adoptar el trinquete en una rama que ya traía esa deuda, por ejemplo al integrar una rama larga. Su diff en `ratchets.json` se revisa como cualquier otro cambio de código.
- No se edita `ratchets.json` a mano ni se desactivan estas reglas con `eslint-disable`.

Estas normas no dependen solo de la disciplina:
- **CI rechaza cualquier tope que suba.** `node scripts/check-ratchet-caps.mjs --base <rama destino>` compara `ratchets.json` con el del *merge-base* y falla si un tope es mayor o si un archivo gana una excepción que no tenía. Solo pasa si algún commit del rango lleva el *trailer* de git `Ratchet-Rebaseline: approved`, que añade únicamente quien aprueba el *rebaseline* tras revisarlo.
- **El lint rechaza las directivas que apagan los trinquetes.** La regla `clinica/no-ratchet-disable` da error ante cualquier comentario `eslint-disable*` o `/* eslint … */` que nombre una regla `clinica/*`, y ante los `eslint-disable` sin lista de reglas, porque también las apagan. Para otras reglas hay que nombrarlas explícitamente. Además, `reportUnusedDisableDirectives` está en `error`: una directiva que no suprime nada hace fallar el lint.
- `ratchets.json` se valida con Zod al cargarse. Si un *merge* lo deja mal formado, el error indica la entrada rota.

**Merges de `ratchets.json`.** Cuando dos ramas bajan topes distintos, el archivo se fusiona sin conflicto gracias a un *driver* de merge versionado (`scripts/merge-ratchets.mjs`, asignado en `.gitattributes`):
- Si un archivo figura en ambos lados, queda el tope **menor** de los dos. El resultado nunca sube un tope.
- Si un archivo falta en alguno de los lados, se elimina, porque ese lado ya pagó la deuda. Por la misma razón no se adopta una entrada que solo añadió un lado (por ejemplo, un *rebaseline*). Si hace falta, quien aprueba los *rebaselines* lo repite tras el merge.
- Si un lado no tiene la sección `rawDbImports` (una rama anterior a esa regla), se conserva la del otro lado. Por la misma razón, `pnpm lint:ratchets` registra la deuda actual cuando la sección aún no existe, y el chequeo de CI solo compara esa sección cuando el *merge-base* ya la tenía.
- Git ejecuta la copia del *driver* del lado propio (el árbol de trabajo antes del merge), que puede no conocer una sección que trae la otra rama. Por eso el *driver* fusiona cualquier sección con la misma regla y no valida sus nombres; la validación estricta la hace `parseRatchets` al cargar el lint ya fusionado. Una regla nueva con trinquete no necesita tocar el *driver*.
- Si algún lado no es un objeto de secciones con enteros ≥ 1, el *driver* falla y git marca el conflicto de la forma habitual.
- Después del merge, `pnpm lint:ratchets` baja los topes que el código fusionado ya no alcanza.

El *driver* se registra una sola vez por clon con `pnpm setup:git`, que escribe `merge.ratchets.*` en `.git/config`. Los *worktrees* comparten esa configuración. Sin ese registro, git ignora el atributo y el archivo vuelve a dar conflictos normales.

---

## 3. Invariantes de Seguridad y Cumplimiento Normativo

Estas cuatro invariantes son **reglas de arquitectura no negociables**. Deben cumplirse en código, en base de datos y en tests automatizados.

### 3.1 Segregación estricta de `psychology_records` (CFP / CRP)
- **Regla:** Los registros psicológicos **nunca** pueden aparecer en consultas médicas genéricas, búsquedas globales, listados de historial general del paciente ni exportaciones de `ADMIN` o `SECRETARY`.
- **Implementación obligatoria:**
  1. Tabla separada: `psychology_records` (nunca mezclar notas psicológicas dentro de `clinical_records`).
  2. Repositorio y servicio exclusivos: `PsychologyRecordRepository` y `PsychologyRecordService`. Ningún otro repositorio puede hacer `JOIN` ni `SELECT` sobre `psychology_records`.
  3. Endpoints de API aislados: `/api/v1/patients/:id/psychology-records`, `/api/v1/encounters/:id/psychology-record` y `/api/v1/psychology-records/:id/...`.
  4. Guardia de autorización obligatorio en capa de servicio (no solo en el router): exige `actor.role === 'PSYCHOLOGIST'` **y** `actor.councilType === 'CRP'` con registro activo. Cualquier otro rol (`ADMIN`, `SECRETARY`, `DOCTOR`) recibe `403 Forbidden` y dispara un evento `ACCESS_DENIED` en `audit_logs`.

### 3.2 Inmutabilidad de registros clínicos firmados (CFM)
- **Regla:** Una vez que un registro clínico (`clinical_records` o `psychology_records`) alcanza `status = 'SIGNED'`, **jamás** puede ejecutarse un `UPDATE` ni un `DELETE` sobre esa fila.
- **Implementación obligatoria en doble capa (Defensa en Profundidad):**
  1. **Capa de Base de Datos (PostgreSQL):** Trigger `BEFORE UPDATE OR DELETE` (`prevent_signed_record_mutation()`) que lanza una excepción SQL (`RAISE EXCEPTION`) si `OLD.status = 'SIGNED'`.
  2. **Capa de Servicio:** Guardia explícito que rechaza mutaciones sobre registros firmados con `409 Conflict` (`CLINICAL_RECORD_IMMUTABLE`).
  3. **Correcciones y notas posteriores:** Únicamente mediante inserción (*append-only*) en `clinical_record_addendums` (o `psychology_record_addendums`), enlazada al registro original y firmada con fecha/hora y profesional.

### 3.3 Auditoría atómica de lectura y escritura (`audit_logs`)
- **Regla:** Toda lectura (`VIEW`, `EXPORT`, `PRINT`) y toda escritura (`CREATE`, `UPDATE`, `SIGN`, `ADDENDUM`, `STATUS_CHANGE`) sobre datos de pacientes o registros clínicos debe registrar una entrada en `audit_logs`.
- **Implementación obligatoria:**
  1. **Escrituras:** La operación clínica y el `INSERT INTO audit_logs` se ejecutan **dentro de la misma transacción de PostgreSQL**. Si falla la auditoría, se hace rollback de toda la operación (*fail-closed*).
  2. **Lecturas:** Los servicios de lectura de datos clínicos invocan un wrapper obligatorio (`withClinicalReadAudit(...)`) que escribe el log antes de devolver los datos al cliente.
  3. **Inmutabilidad de auditoría:** La tabla `audit_logs` es estrictamente *append-only* (trigger en PostgreSQL que bloquea `UPDATE` y `DELETE`).
  4. **Campos mínimos:** `id`, `created_at` (`TIMESTAMPTZ` UTC), `actor_id`, `actor_role`, `action`, `resource_type`, `resource_id`, `patient_id`, `ip_address`, `user_agent`, `metadata` (sin PHI).
  5. **Un único punto de escritura:** las filas se insertan solo con `recordAuditEvent` (`src/lib/audit/audit-service.ts`), que tipa `action` y `resource_type`. El lint (`no-restricted-syntax`) rechaza `insert(auditLogs)` en cualquier otro archivo de `src/`, salvo el seed y los tests.

### 3.4 Cero PII/PHI en logs de aplicación y servidor
- **Regla:** **Nunca** registrar datos personales o clínicos en logs de consola, archivos de log, trazas de error o sistemas de monitoreo.
- **Datos estrictamente prohibidos en logs:** `cpf`, `cns`, nombres de pacientes, fechas de nacimiento, teléfonos, direcciones, diagnósticos/CID-10, texto SOAP, notas de psicología, resultados de *Prick Test* o contenido de *Laudos*.
- **Implementación obligatoria:**
  - Prohibir `console.log`, `console.info`, `console.debug` mediante regla de ESLint (`no-console: "error"`).
  - Usar un logger estructurado centralizado (`logger`) configurado con lista de redacción automática y que en producción solo acepte IDs técnicos (`requestId`, `userId`, `patientId`, `encounterId`, `statusCode`, `durationMs`).
  - Al capturar errores de validación Zod o errores de DB, **nunca** volcar el objeto `input` crudo ni `err.detail` de PostgreSQL en los logs si puede contener valores de columnas sensibles.

### 3.5 Aislamiento entre clínicas (tenencia, spec 02)
- **Regla:** una clínica nunca ve, cambia ni referencia datos de otra. Un id de otra clínica se responde igual que un id que no existe (**404**, nunca 403), para no servir de oráculo de existencia.
- **Implementación obligatoria:**
  1. Toda tabla de clínica declara `clinic_id` con `tenantColumn()` y se protege con `CALL enable_tenant_isolation('<tabla>')` en su migración: RLS forzada, política RESTRICTIVE `tenant_isolation` y permissive `tenant_rows` (o la de propietario en psicología). Las FK entre tablas de clínica son compuestas `(clinic_id, x_id)`.
  2. El código de negocio solo llega a esas tablas con un `TenantScope` (`src/db/tenant-scope.ts`); los servicios lo reciben como primer parámetro. Las rutas públicas localizan la clínica por el token con un localizador `SECURITY DEFINER` y después abren su scope.
  3. Las tablas globales (`users`, `sessions`, catálogos, `tv_pairing_requests`) están en `GLOBAL_TABLES` (`src/test/tenancy-classification.ts`), cada una con su motivo; el test de clasificación rechaza cualquier otra tabla sin tenencia.
  4. **Mínimo privilegio del rol `clinica_chang_app`:** no tiene *default privileges*. La migración que crea una tabla, secuencia o rutina `SECURITY DEFINER` concede al rol de forma explícita solo lo que necesita (`GRANT SELECT, INSERT ... TO clinica_chang_app`; en rutinas, `REVOKE ALL ... FROM PUBLIC` antes del `GRANT EXECUTE`) y lo declara en la lista permitida de `src/test/app-role-privileges.ts`. El test `app-role-privileges.ddl.test.ts` lee del catálogo los privilegios efectivos del rol y falla ante cualquier diferencia, de más o de menos. Los catálogos globales (`cid10_codes`, `ciap2_codes`) son de solo lectura: solo cambian por migración.
  5. **Propietario del esquema `clinica_chang_owner`:** las migraciones corren con este rol (sin superusuario, con `BYPASSRLS` y `CREATEROLE`), así que es propietario de todas las tablas y rutinas. Una rutina `SECURITY DEFINER` que deba ver filas de clínica bajo `FORCE ROW LEVEL SECURITY` depende de ese `BYPASSRLS`: el test `migration-owner.ddl.test.ts` falla si alguna pertenece a un rol sin `BYPASSRLS` o a un superusuario. En TypeScript, el manejador sin clínica es `PlatformTx`/`PlatformDb`, una marca de tipo que solo acuña `src/db/index.ts` (`getPlatformDb`, `asPlatformDb`, `platformTransaction`): pasar un `TenantTx` donde se espera un `PlatformTx`, o al revés, no compila.
- **Prueba:** la suite de aislamiento entre clínicas (§5.4) es la puerta de aceptación de esta invariante.

---

## 4. Patrones de Arquitectura ("Pit of Success")

### 4.1 Autorización en el servidor y por defecto cerrada (*Deny by Default*)
- Ocultar un botón en la UI es ergonomía, **nunca seguridad**. Toda verificación de permisos ocurre en la capa de servicio/caso de uso recibiendo un `AuthContext` validado.
- Todo endpoint nuevo requiere autenticación por defecto; las rutas públicas (ej. `/health`, `/api/v1/auth/login`) deben declararse explícitamente.

### 4.2 Máquinas de estado explícitas y concurrencia segura
- Los estados de `appointments` y `encounters` no se modifican con strings arbitrarios. Debe existir un módulo centralizado de transiciones válidas (ej. `assertValidEncounterTransition(from, to)`).
- Como la clínica puede tener **múltiples secretarias** operando en simultáneo, toda escritura cuya precondición se leyó en la misma transacción (una fila por X, congelado tras Y, una transición de estado de cola o agenda) debe ejecutarse con bloqueo de fila (`SELECT ... FOR UPDATE`, los *helpers* de `src/db/row-locks.ts`), un *advisory lock* o control de versión optimista (`version = version + 1`). `src/db/row-locks.ts` documenta el único orden de bloqueo.
- La regla `clinica/no-unlocked-check-then-insert` impone la parte mecánica en `src/` (salvo tests): rechaza una función que lee una tabla (`select().from(t)`, `tx.query.t`, `$count(t)`) y después inserta en ella con el mismo cliente de transacción, salvo que antes de la lectura se haya tomado un bloqueo (un `.for(...)` sobre otra fila, un *helper* `lock*`, SQL con `pg_advisory_xact_lock` o `FOR UPDATE`, o un parámetro `Locked*` como `LockedEncounter`), que antes del insert un `update(...).set({ version })` haga de control optimista, o que el insert lleve `.onConflictDoNothing()`/`.onConflictDoUpdate()`. Un `FOR UPDATE` sobre la propia fila comprobada no cuenta: si la fila no existe, no bloquea nada. No se desactiva con `eslint-disable`; si la regla se equivoca, se corrige la regla.
  - Un bloqueo o control de versión solo cuenta si se toma **sobre la misma transacción** que lee e inserta (el `.for(...)` cuelga de una cadena que empieza en ese `tx`, el *helper* `lock*` recibe ese `tx` como primer argumento, el SQL de bloqueo se ejecuta en sitio con ``tx.execute(sql`…`)``) y si se ejecuta **en todo camino que llega a la lectura**: dentro de un `if`/ternario, a la derecha de `&&`/`||`/`??`, en un `case`, un `catch` o un `finally` no cuenta, salvo que la lectura esté en el mismo bloque. Un bloqueo dentro de un bucle sí cuenta (bloquear cada elemento de la lista que luego se lee es el patrón habitual). Se siguen los alias `const t = tx`.
  - Límites conocidos (la regla es sintáctica y no sigue llamadas): (1) solo ve lectura e insert **en la misma función**; si la lectura está en un *helper* (`const existing = await findExisting(tx, …)` y luego `tx.insert(t)`) la carrera es la misma y la regla calla. (2) Solo trata `insert` como escritura: un *check-then-update* (leer el estado y actualizar sin `FOR UPDATE` ni `version`) no se marca, porque la mayoría de los `update` son atómicos por su propio `WHERE` y marcarlos daría falsos positivos. (3) Un *helper* `lock*` se reconoce por el nombre: la regla no comprueba que bloquee de verdad, ni sobre qué fila o tabla. (4) Un `update(...).set({ version })` cuenta sobre cualquier tabla (el control de versión sobre la fila padre es un patrón válido), y la regla no ve si el código comprueba que el `update` afectó a una fila. (5) Un SQL de bloqueo guardado en una variable antes de ejecutarlo no cuenta como bloqueo. En esos casos la revisión y el test de carrera (§5.1.1) son la defensa.
- Dentro de una transacción, las consultas se esperan una tras otra (o se unen en una sola consulta). Un cliente de transacción ejecuta una consulta cada vez: `Promise.all` sobre el mismo `tx` no gana nada y oculta errores de orden. La regla `clinica/no-concurrent-transaction-queries` lo impone en `src/`: rechaza `Promise.all`, `allSettled`, `any` y `race` cuando dos de sus entradas, o un `.map(...)`, usan el mismo cliente. Se considera cliente de transacción el parámetro del *callback* de `db.transaction(...)` y toda variable o parámetro tipado `DbOrTx`, `AppTransaction`, `TenantTx` o `PlatformTx`. Sobre el *pool* (`AppDatabase`), `Promise.all` sigue permitido.

### 4.3 Fechas, zonas horarias e integridad de datos
- **Almacenamiento:** Siempre `TIMESTAMPTZ` en UTC en PostgreSQL; fechas puras (como fecha de nacimiento) en tipo `DATE`.
- **Presentación y PDFs:** Formatear explícitamente en `America/Bahia` (`UTC-3`, sin horario de verano) usando librerías explícitas (ej. `date-fns-tz` o `Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia' })`). Nunca depender de la zona horaria del servidor.

### 4.4 Manejo de errores tipado
- Usar errores de dominio explícitos mapeados de forma centralizada a códigos HTTP y mensajes seguros en `pt-BR` para la UI. Un error de dominio lleva `code` (estable, en inglés), `userMessagePtBr` y `statusCode` 4xx (`AuthorizationError` 403, los *NotFound* 404, los conflictos 409…).
- Todo método exportado por una ruta `src/app/api/v1/**/route.ts` es `export const GET = apiHandler("GET /api/v1/…", async (request, context) => { … })` (`src/lib/http/api-handler.ts`). La regla `clinica/api-route-uses-handler` lo impone. Lo que el *handler* lance se responde así, en este orden:
  1. el `mapError` de la ruta, si responde (errores con campos extra, un 23505 con mensaje propio);
  2. un error de dominio responde su propio `statusCode` con `{ error: { code, message } }`. Los servicios auditan sus rechazos (`ACCESS_DENIED`, `AuditedRefusal`) antes de lanzarlos;
  3. un `ZodError` responde 422 con los mensajes por campo (`validationMessage` fija el mensaje general);
  4. un 23505 (violación de unicidad) responde 409 con el código y el mensaje de su restricción, según la tabla de `src/lib/http/unique-constraint-conflicts.ts` (p. ej. `uq_patients_clinic_cpf` → `DUPLICATE_PATIENT`); una restricción que no está en la tabla responde 409 `DUPLICATE_RECORD` ("Já existe um registro com estes dados…") y se registra con `logger.warn` (ruta, SQLSTATE y nombre de la restricción, que no lleva valores), para que una comprobación que falta en un servicio aparezca en los logs. Al añadir una restricción única que el usuario pueda provocar, se añade a esa tabla; un test comprueba que cada nombre existe en el esquema migrado;
  5. un 40001, 40P01 o 55P03 de PostgreSQL responde 409 `CONCURRENT_UPDATE` ("Outro usuário alterou este registro. Recarregue e tente novamente."): dos escrituras compitieron y no se guardó nada;
  6. una base de datos inalcanzable (reinicio, caída, sin conexiones libres: `ECONNREFUSED`, el *timeout* de conexión de `pg-pool`, clase 08, 57P01–57P03, 53300) responde 503 `SERVICE_UNAVAILABLE` ("O sistema está temporariamente indisponível. Aguarde alguns segundos e tente novamente.") con `Retry-After: 5` y se registra con `logger.warn` (`src/lib/http/database-outage.ts`);
  7. cualquier otro error se registra sin PII (ruta, clase del error y SQLSTATE) y responde 500.
- Los errores de control de Next (`redirect()`, `notFound()`) se relanzan para que Next los atienda. Si el `mapError` de la ruta lanza, se registra (ruta y clase del error) y se usan las respuestas por defecto.
- La regla `clinica/api-route-uses-handler` exige que `apiHandler` sea el importado de `@/lib/http/api-handler` (con o sin alias), no una función local con el mismo nombre. Rechaza `export *` en un `route.ts`, los métodos exportados por desestructuración (`export const { GET } = handlers`) y las re-exportaciones desde otro módulo (`export { GET } from "./x"`), porque no puede ver si esos métodos están envueltos; `export { list as GET }` solo pasa si `list` es un `const list = apiHandler(…)` local. Límite: comprueba la forma de la exportación, no lo que hace el *handler* por dentro (un `try/catch` propio que devuelve 500 sigue siendo posible y se detecta en revisión).
- Una ruta no escribe su propio "error no previsto → 500": basta con no capturar el error. `format: "problem"` da las respuestas por defecto en RFC 7807 (rutas de `encounters`).
- Nunca exponer stack traces ni mensajes internos de SQL en respuestas HTTP.

---

## 5. Reglas de Testing y Verificación

Ninguna funcionalidad se considera terminada sin pruebas automatizadas proporcionales al riesgo.

### 5.1 Pirámide de pruebas obligatoria

| Nivel | Qué debe cubrir obligatoriamente | Entorno |
| :--- | :--- | :--- |
| **Unitarios (`test:unit`)** | - Validación de dígitos verificadores de **CPF** y **CNS**.<br>- Guardias **RBAC** y verificación de **CRP**.<br>- Esquemas **Zod** de las 4 especialidades (válidos e inválidos).<br>- Ordenamiento de cola por prioridades legales brasileñas y transiciones de estado.<br>- Redacción de PII/PHI en el logger. | Rápidos, sin red, sin DB |
| **Integración (`test:integration`)** | - Transiciones de `encounters` y concurrencia (doble check-in / doble llamado simultáneo): toda ruta de escritura prueba dos primeras escrituras simultáneas y la escritura que compite con el cambio de estado que la prohíbe, con `raceBehindLock` (ver §5.1.1).<br>- Trigger de PostgreSQL bloqueando `UPDATE`/`DELETE` sobre registros `SIGNED`.<br>- Aislamiento de `psychology_records` (probar con `ADMIN`, `SECRETARY`, `DOCTOR` y `PSYCHOLOGIST`).<br>- Inserción atómica en `audit_logs` (y rollback si falla la auditoría).<br>- Generación de PDFs clínicos y validación de CID-10 opcional en *Atestado*. | PostgreSQL real (Docker/CI) |
| **E2E Smoke (`test:e2e`)** | - Flujo crítico completo: Secretaría crea paciente → agenda → check-in → evento SSE recibido por Profesional → *Chamar Paciente* → evolución SOAP + firma → verificación de inmutabilidad → generación de PDF. | App completa + navegador headless |
| **Imagen Docker (`docker:smoke`)** | - Construye la imagen de producción, la arranca contra un PostgreSQL desechable (migraciones + `bootstrap.mjs`), espera `/api/health` y ejecuta dentro del contenedor los CLI empaquetados (`documents-maintenance.cjs --help`, `clinic-admin.cjs create`/`list`). Elimina todo lo que crea (contenedores, red, volumen y etiqueta de imagen). | Docker local / job `docker-smoke` de CI |

#### 5.1.1 Tests de carrera deterministas (`src/test/concurrency.ts`)
Un `Promise.all` de dos llamadas solo compite cuando el *timing* las intercala, así que suele pasar por suerte. `raceBehindLock({ observer, open, hold, racers })` hace la carrera determinista:
- `open` abre la transacción que retiene el bloqueo (`inScope(clinic.scope)`, que da un `TenantTx`, o `inDatabase(databases.owner)`), y `hold(tx)` toma el bloqueo que el código bajo prueba debe tomar (`lockEncounter`, `lockIssuanceRequest`, un `FOR UPDATE`…). También puede escribir lo que habría escrito la otra llamada.
- Lanza cada `racer` mientras el bloqueo sigue retenido y espera a que PostgreSQL lo muestre en cola detrás de la transacción (`pg_blocking_pids`) antes de lanzar el siguiente. Después libera el bloqueo y devuelve el resultado de cada llamada en orden de lanzamiento, como `Promise.allSettled`. `fulfilledValue` y `rejectionReason` los extraen.
- Si una llamada termina sin esperar el bloqueo, el test falla: ese camino no toma el bloqueo y la carrera sigue abierta. Si la llamada falló (Zod, 403, *fixture* mal hecho), el mensaje incluye la clase y el mensaje de su error.
- Cada llamada se identifica por los PID de las sesiones que esperan detrás de la transacción: tiene que aparecer al menos un PID que no se haya atribuido a una llamada anterior, y el conjunto debe quedar estable 50 ms, de modo que una llamada que pone en cola dos sesiones a la vez se acredita con ambas. Límite: una sesión que la llamada pone en cola más tarde (un trabajo de fondo, un segundo `scope.run` posterior) se atribuiría a la siguiente llamada. Regla: **una llamada, una conexión que toma el bloqueo**.
- El resultado esperado de cada carrera es éxito, 409 o 422, nunca un 500. Ejemplos: `src/lib/triage/triage-service.test.ts` y `src/lib/documents/document-issuance-idempotency.test.ts`.

### 5.2 Puerta de verificación antes de cada PR / entrega
Antes de abrir un PR o reportar una tarea como completada, ejecutar y confirmar salida exitosa (`exit code 0`) de:

```bash
npm run typecheck
npm run format:check
npm run lint
npm run test:unit
npm run test:integration
npm run build
```

*(Ejecutar `npm run test:e2e` en cambios que toquen flujos de recepción, SSE, prontuário o PDFs, y siempre en CI antes de merge a `develop` o a `production`.)*
*(Ejecutar `pnpm docker:smoke` en cambios al `Dockerfile`, a `docker/` o a los bundles de `pnpm build:cli`; CI lo ejecuta en cada PR.)*

### 5.3 Tests de componentes (`*.test.tsx`)
`pnpm test` ejecuta tres proyectos de Vitest en la misma pasada: `node` (`*.test.ts`, con la base de datos de test del worktree), `ddl` (`*.ddl.test.ts`, ver §5.5) y `components` (`*.test.tsx`, en jsdom y sin base de datos). Para iterar solo sobre UI: `pnpm test:components`. Ejemplo canónico: `src/components/atendimento/clinical/allergies-banner.test.tsx`.
- Colocar el test junto al componente y renderizarlo con `@testing-library/react`. Interactuar con `userEvent.setup()` (teclado y clics reales), nunca con `fireEvent` ni llamando a handlers.
- Consultar como lo haría el usuario: `getByRole` con el nombre accesible en `pt-BR` y `findBy*` para lo que llega tras un `fetch`. Si un elemento no se puede encontrar por rol y nombre, suele ser un defecto de accesibilidad del componente.
- La única frontera que se simula es la red: `vi.stubGlobal("fetch", ...)` con un fake en memoria del endpoint y respuestas que respeten el contrato real de la API. No se mockean módulos internos ni hooks. Única excepción: los tests de presupuesto de renders (`*.render-budget.test.tsx`) pueden envolver un componente interno con un contador que lo renderiza sin cambios (`vi.mock` con `importOriginal` y las mismas props), porque React no ofrece otra forma de contar los renders de un componente profundo sin tocar el código de producción; el envoltorio no puede alterar props, estado ni salida. El setup (`src/test/component-setup.ts`) limpia el DOM y los stubs después de cada test.
- jsdom no tiene layout ni *top layer*. El setup solo aporta `scrollIntoView` (sin efecto) y `show`/`showModal`/`close` de `<dialog>` (atributo `open` y evento `close`). La trampa de foco, `Escape` y el scroll se prueban en E2E.
- Las aserciones usan `expect` de Vitest (no se usa `jest-dom`): `getBy*` ya falla si el elemento no existe, y la ausencia se comprueba con `expect(queryBy*(...)).toBeNull()`.

### 5.4 Suite de aislamiento entre clínicas (`src/test/isolation/`)
La suite crea dos clínicas con un grafo completo (`buildClinicGraph`: una fila en cada tabla de clínica, escrita en su scope) y demuestra que la clínica B no ve ni cambia nada de la A. Corre en `pnpm test` y en CI. Cada spec nueva la amplía así:
- **Tabla nueva de clínica:** con `tenantColumn()` y `enable_tenant_isolation` ya entra en las sondas SQL, que se generan desde el catálogo (`catalog-probes.ts`, `reference-probes.ts`): visibilidad desde otro scope, cero filas sin scope, INSERT/UPDATE con un `clinic_id` ajeno y FK cruzadas. Solo hay que añadirle una fila en `clinic-graph.ts` (o `clinic-graph-paperwork.ts`); si falta, el test de completitud falla nombrando la tabla.
- **Operación nueva de servicio:** toda función exportada en `src/lib` cuyo primer parámetro es un `TenantScope` necesita al menos una sonda en `src/test/isolation/probes/<área>.probes.ts`; `service-coverage.test.ts` falla nombrando `módulo#export` si falta. La sonda se escribe una vez contra `world.target` (ids de la clínica A) y la suite la ejecuta también con ids fantasma:
  - `expect: "notFound"` para operaciones cuyo objetivo es un id (leer, editar, firmar, borrar, o crear sobre un paciente o atendimiento ajeno): deben responder 404, igual que para un id inexistente, y la huella de la clínica A (sus filas, su fila de `clinics` y las cuentas y sesiones de sus miembros) no cambia.
  - `expect: "refused"` cuando el id ajeno va como referencia dentro del cuerpo (sala, especialidad o profesional de un formulario): basta un 4xx de validación, pero debe ser idéntico al de una referencia inexistente, y la huella de A tampoco cambia. Un error de base sin código HTTP (500) no vale: el servicio tiene que validar la referencia.
  - `expect: "noLeak"` para listados y resúmenes: el resultado no contiene ningún id ni texto de la clínica A, y el control positivo (la misma llamada dentro de A) sí los encuentra. Solo se omite el control (`withoutPositiveControl`, con el motivo) cuando la operación no devuelve datos de clínica.
- **Superficies sin sesión:** cada localizador de token nuevo entra solo (`CLINIC_LOCATORS`); su ruta pública se añade a `surfaces-isolation.integration.test.ts`, que también cubre el hub SSE y la psicología con dos clínicas y dos psicólogas.


### 5.5 Tests que cambian el esquema (`*.ddl.test.ts`)
Los archivos del proyecto `node` corren en paralelo sobre la misma base de datos. Un cambio de esquema dentro de un test (`ALTER TABLE … DISABLE TRIGGER`, `CREATE TRIGGER`, `DROP CONSTRAINT`, `DROP POLICY`, `CREATE TABLE … REFERENCES`, `GRANT`/`REVOKE`) toma un *lock* de tabla que espera a las transacciones abiertas de otros archivos mientras conserva los que ya tomó, y ellas esperan al suyo: PostgreSQL rompe el ciclo con `40P01` (ticket 03/19). Por eso:
- La base de datos compartida rechaza todo DDL. Un *event trigger* (`src/test/ddl-lane.ts`, instalado por el *global setup*) falla en `ddl_command_start`, antes de tomar ningún *lock*, con un mensaje que remite a esta sección. Las migraciones del *setup* lo saltan con la opción de sesión `clinica.allow_ddl=on`; un test no la usa.
- El test que necesita DDL va en un archivo `*.ddl.test.ts`. El proyecto `ddl` ejecuta esos archivos de uno en uno (`singleFork`) sobre una base propia, `<base>_ddl_test`, creada y migrada junto a la del worktree. El DDL sigue dentro de una transacción que se revierte.
- No se arreglan los `40P01` con reintentos ni con `retry` de Vitest.

### 5.6 Tests estables bajo la carga de `pnpm test`
Un test que falla solo a veces enseña a reintentar en vez de investigar. Se arregla la causa, nunca con `retry` ni subiendo el *timeout* (ticket env/07). Causas ya vistas:
- **Relojes sobre filas globales.** Las tablas sin `clinic_id` (`tv_pairing_requests`, `rate_limit_counters`) las comparten todos los archivos que corren en paralelo. La poda de filas caducadas usa el reloj de la base (`now()`), nunca el `now` del llamador: un llamador adelantado (otra instancia, un test con reloj falso) borraría filas vivas para los demás. Y un test que escribe en esas tablas calcula sus fechas desde el reloj real (`new Date()` más un desfase), no desde una fecha fija del pasado, que para los demás ya está caducada y la poda de otro archivo borra a mitad del test (`tv-device-service.test.ts`).
- **Derivación de contraseñas en bucle.** Cada intento de login con contraseña ejecuta un `scrypt` (también con la contraseña señuelo de un usuario inexistente). Sesenta en serie pasan de los 5 s con la suite completa en marcha. Un test que solo necesita gastar un presupuesto de peticiones usa una petición que no deriva clave (`login-rate-limit.test.ts`).

---

## 6. Regla "Sin Atajos" (*No Workarounds*)

Esta regla aplica tanto a ingenieros humanos como a agentes AI:

1. **Corregir la causa raíz:** Si un tipo falla, un test falla o el linter marca un error, corregir el diseño o la implementación real. **Nunca** maquillar el síntoma.
2. **Prohibido desactivar guardrails:**
   - No agregar `// eslint-disable-next-line` para callar errores de seguridad, `no-any` o `no-console`.
   - No usar `@ts-ignore` ni `as any` / `as unknown as T` para "hacer que compile".
   - No comentar ni debilitar constraints o triggers de PostgreSQL para facilitar un test o una migración.
   - No saltarse validaciones Zod ni guardias RBAC en endpoints "internos" o de "solo prueba".
3. **Migraciones limpias:** Nunca editar una migración ya integrada en `develop` o aplicada en `production`; crear siempre una nueva migración incremental y reversible cuando sea posible. Si otra rama ya integró una migración con tu mismo número, el procedimiento estándar es `pnpm db:rebase-migrations develop` en tu rama: renumera tus migraciones a continuación del *journal* de integración con su SQL intacto (generado y a mano), regenera el *journal* y los *snapshots*, y se detiene sin escribir nada si ambas ramas tocan el mismo objeto.
   - **Nota de despliegue en la cabecera.** Desde `0063`, cada migración empieza con un comentario que incluye una línea `-- Deploy: …` (por ejemplo `-- Deploy: none` o `-- Deploy: stop the app before migrating (…)`): bloqueos, reescrituras, comprobaciones previas y si el bootstrap debe correr antes de abrir la aplicación. `src/db/__tests__/migration-deploy-notes.test.ts` falla si falta. La checklist de despliegue de cada release se compone a partir de esas líneas.
   - **Catálogos sin migración.** Las claves de formulario (`payload_schemas`) y los códigos de observación (`observation_codes`) los carga el bootstrap desde el código (`src/db/seed-payload-schemas.ts`, `src/db/seed-observation-codes.ts`). Un formulario o código nuevo es una entrada en su mapa de TypeScript; no se escribe una migración ni se enumeran sus valores en un `CHECK`.
   - **Versiones de payload en un solo sitio.** Solo `src/lib/clinical/versioned-payload.ts` distingue versiones del `specialty_payload` (`isVersionedPayload`, `versionedPayloadContent`). La regla `clinica/payload-version-dispatch` rechaza en el resto de `src/` (salvo tests) `"values" in payload` y las comparaciones de `schemaVersion` con un número literal. Una versión nueva se enseña a todos los lectores en ese módulo.
4. **Si un requisito choca con una invariante de seguridad:** Detener la implementación, documentar el conflicto y escalar la decisión antes de escribir código.
5. **Flujo de ramas:** hay dos ramas largas. Se trabaja en `develop`: cada rama de *feature* sale de `develop` y vuelve a `develop` por merge. Desplegar es mezclar `develop` en `production` (*fast-forward* o commit de merge); en `production` no se hace ningún commit directo. CI corre en cada push y *pull request* hacia ambas. `pnpm setup:git` instala los *hooks* de `.githooks/` (`scripts/production-guard.mjs`), que rechazan en local un commit directo en `production`, un merge en `production` de algo que no esté en `develop` y un push a `production` que no sea *fast-forward* formado por commits de `develop` o merges de `develop`. No se saltan con `--no-verify`.

### Checklist rápido para Agentes AI antes de entregar cambios
- [ ] ¿Todo el código, tablas y variables están en inglés, la UI en `pt-BR` y la doc en español?
- [ ] ¿Se validaron todos los inputs y payloads `JSONB` con Zod sin usar `any`?
- [ ] ¿Se respetó el aislamiento total de `psychology_records` y la inmutabilidad de registros `SIGNED`?
- [ ] ¿Cada operación clínica escribe en `audit_logs` sin filtrar PII/PHI en logs de servidor?
- [ ] ¿Pasaron `typecheck`, `lint`, tests relevantes y `build` sin ningún workaround?
