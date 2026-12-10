# ADR 0001 — Multi-tenancy por pertenencia + RLS transaccional

- **Estado:** aceptado (fase *expand* implementada en spec 02, ticket 01).
- **Fecha:** 2026-12-10.
- **Contexto de origen:** `wiki/decisions/doctor-first-program.md` (decisión de convertir Clínica Chang en plataforma SaaS para varias clínicas) y la spec `.scratch/02-multi-tenant/spec.md` (decisiones D1–D5, D14).

## Contexto

El sistema asumía una sola clínica: ninguna tabla tenía `clinic_id`, `clinic_settings` era una fila única, CPF/CNS y los códigos de sala, especialidad, precio y recibo eran únicos en todo el sistema, y la única defensa en base de datos era la RLS de psicología. Con varias clínicas, cada `WHERE` olvidado sería una fuga de datos de salud entre controladoras LGPD distintas. Las specs 03–06 van a crear muchas tablas clínicas nuevas, así que la tenencia tenía que llegar antes que ellas.

## Decisión

### 1. La clínica se resuelve por la pertenencia del usuario, no por subdominio
- `users` y `sessions` son tablas globales de identidad. Ser miembro de una clínica es tener al menos un rol en ella (`user_roles` con `clinic_id`). `professionals` es por clínica: una persona que trabaja en dos clínicas tiene dos filas.
- La sesión guarda la clínica activa (`sessions.active_clinic_id`, ticket 02). Quien pertenece a varias clínicas elige una al entrar y puede cambiarla sin cerrar sesión.
- **Se aparta de docs/10 (F12-E3, subdominio por clínica).** Con subdominios, un profesional de dos clínicas necesitaría dos sesiones; además exigen certificado *wildcard*, DNS en Coolify y cookies por host, y las rutas públicas ya resuelven la clínica por el token. El subdominio podrá añadirse más adelante como pista de marca, nunca como autoridad.

### 2. RLS como red de seguridad, con un ajuste de transacción
- Cada tabla de clínica tiene `clinic_id NOT NULL REFERENCES clinics(id)`, declarado con `tenantColumn()`, y RLS con dos políticas creadas por el procedimiento `enable_tenant_isolation(regclass)` para que el texto sea idéntico en todas:
  - `tenant_isolation`, **RESTRICTIVE**: `clinic_id = (SELECT app_current_clinic_id())` (el sub-SELECT se evalúa una vez por sentencia).
  - `tenant_rows`, *permissive* `USING (true)`. En psicología la permissive es la política de propietario ya existente, así que la regla resultante es **clínica AND psicóloga**.
- `app_current_clinic_id()` lee `NULLIF(current_setting('app.clinic_id', true), '')::uuid`. El ajuste es **de transacción** (`set_config(..., true)`), como el de psicología. Se descartaron el ajuste de sesión y la conexión dedicada por petición: con un *pool* pueden dejar la clínica puesta para la siguiente petición y son incompatibles con un futuro PgBouncer en modo transacción.
- `clinic_id` se rellena solo con el default `app_current_clinic_id()`. Fuera de scope, un INSERT falla por `NOT NULL`; con otro `clinic_id`, por la política.
- Excepciones: `clinics` (RLS propia: una clínica solo se lee a sí misma; la app no puede insertar ni borrar), catálogos globales (`cid10_codes`, `ciap2_codes`), identidad (`users`, `sessions`, `user_mfa_recovery_codes`) y `rate_limit_counters` (claves con hash cuyo constructor declara el ámbito). `audit_logs` es mixta: `clinic_id` anulable (`NULL` = evento de plataforma) y política con `IS NOT DISTINCT FROM`.

### 3. `TenantScope` como única API de datos de clínica
```ts
type ClinicId = string & { readonly __brand: "ClinicId" };
interface TenantScope {
  readonly clinicId: ClinicId;
  run<T>(operation: (tx: TenantTx) => Promise<T>): Promise<T>;
}
type TenantTx = AppTransaction & { readonly __tenant: ClinicId };
function createTenantScope(clinicId: ClinicId, database?: AppDatabase): TenantScope;
```
- Los servicios reciben `scope: TenantScope` como primer parámetro. Las rutas no añaden `WHERE clinic_id`: un id de otra clínica no existe para la clínica actual y se responde **404**, nunca 403, para no servir de oráculo de existencia.
- El handle crudo (`getDb`, `getDbPool`) queda detrás de la regla de lint `clinica/no-raw-db-import`, con una lista de excepciones (`rawDbImports` en `eslint-rules/ratchets.json`) que funciona como los demás trinquetes de la spec 00: solo puede reducirse.

### 4. Integridad referencial entre clínicas
Los chequeos de FK ignoran la RLS. En el *contract*, toda FK entre tablas de clínica pasa a ser compuesta `(clinic_id, x_id) → padre(clinic_id, id)`, con `UNIQUE (clinic_id, id)` en los padres, para que la base haga imposible una referencia cruzada. Las tablas de identidad y de catálogo mantienen FK simples.

### 5. Migración por *expand–contract*, sin parada
- **Expand (ticket 01):** se crea `clinics` y la clínica nº 1 con un id fijo (`LEGACY_CLINIC_ID = 00000000-0000-7000-8000-000000000001`), copiando `clinic_settings 'default'` si existe o los valores que imprimen hoy los PDF. `clinic_id` se añade con un **default constante**: es un cambio solo de catálogo, sin reescribir filas ni UPDATE, así que no disparan los triggers de inmutabilidad (registros firmados, documentos emitidos, auditoría). Justo después el default pasa a `COALESCE(app_current_clinic_id(), LEGACY_CLINIC_ID)` y la política queda en **modo legado** (`app_current_clinic_id() IS NULL OR …`): sin scope se ve todo, como antes, y con scope el aislamiento ya es real. Los índices únicos por clínica se crean junto a los globales.
- **Lotes (tickets 03–08):** cada lote pasa sus servicios a `TenantScope`, elimina los índices globales de sus tablas y sale de la lista de excepciones.
- **Contract (ticket 09):** política estricta, default solo `app_current_clinic_id()`, FK compuestas, y se eliminan `clinic_settings`, los defaults `CLINIC_*` y `getDb`. No se crea una segunda clínica en producción antes del *contract*.

## Consecuencias

- **Positivas:** olvidar la clínica produce cero filas o un error de `NOT NULL`/política, nunca una fuga. El test de clasificación (`src/db/__tests__/tenancy-classification.integration.test.ts`) falla si una tabla nueva nace sin `clinic_id`, sin RLS o sin las políticas canónicas. Los tests ejercitan la RLS real con `createTestClinic()` sobre el rol `clinica_chang_app`.
- **Negativas / costes:** cada operación de clínica abre una transacción explícita; los superusuarios y el rol propietario saltan la RLS (por eso la app nunca usa ese rol); la RLS depende de que el código nunca fije `app.clinic_id` a nivel de sesión.
- **Pendiente:** el limitador en memoria, el hub SSE y la zona horaria por clínica quedan fuera (spec 02, *Out of Scope*). Hace falta un DPA por clínica antes de dar de alta la segunda (docs/02).
