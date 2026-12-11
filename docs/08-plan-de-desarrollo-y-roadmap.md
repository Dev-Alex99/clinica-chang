# 08 — Plan de Desarrollo por Fases y Roadmap

> **Proyecto:** CuraDesk (Bahía, Brasil)
> **Propósito:** Guía ejecutable por fases para transformar la arquitectura y los requerimientos de CuraDesk en especificaciones técnicas (*specs*) y *tickets* de implementación verificables.
> **Alcance MVP:** Recepción, agenda, encaminamiento (*encaminhamento*) en tiempo real de secretaría a profesional de salud, y *Prontuário Eletrônico* conforme a estándares brasileños (e-SUS APS, SOAP, CID-10/CIAP-2, CFM, CRP, LGPD). **Sin facturación ni pagos en el MVP.**

---

## 1. Visión General del Roadmap

El desarrollo se organiza en **5 fases secuenciales** diseñadas bajo el principio de **"Pit of Success"**: primero se construyen las barandas de seguridad (tipos estrictos, RBAC, auditoría atómica, inmutabilidad en base de datos y CI) y después se entrega valor operativo incremental a la clínica en Bahía.

```mermaid
flowchart LR
    F0["Fase 0<br/>Fundación y<br/>Pit of Success"] --> F1["Fase 1<br/>Recepción, Agenda y<br/>Encaminamiento SSE"]
    F1 --> F2["Fase 2<br/>Prontuário (HCE) y<br/>4 Especialidades"]
    F2 --> F3["Fase 3<br/>PDFs Clínicos, LGPD<br/>y Piloto en Bahía"]
    F3 --> F4["Fase 4<br/>Post-MVP<br/>Evolución Futura"]
```

### Cómo convertir este roadmap en specs y tickets

1. **Cada Épica (`FX-EY`)** corresponde a un documento de especificación técnica acotado (*feature spec*) o un *milestone* en el gestor de tareas.
2. **Cada Entregable** se desglosa en *tickets* verticales (migración DB + servicio/API + UI `pt-BR` + tests) que nunca rompen `develop` (la rama de trabajo; `production` solo recibe merges de `develop`).
3. **Ninguna fase avanza** hasta completar al 100% su **Checklist de Verificación** y cumplir las reglas de [CODING_STANDARDS.md](../CODING_STANDARDS.md).

---

## 2. Fase 0 — Fundación y Entorno ("Pit of Success")

**Objetivo:** Establecer un repositorio blindado donde sea fácil hacer lo correcto y difícil introducir fallos de seguridad, fugas de datos clínicos o deuda técnica.

**Duración estimada:** 1 – 2 semanas.

### Épicas y Entregables

#### `F0-E1` — Repositorio, Tooling Estricto y Pipeline CI
- **Entregables:**
  - Estructura del repositorio full-stack **Next.js (App Router) + React + TypeScript** con configuración estricta (`tsconfig.json` con `strict: true`, `noUncheckedIndexedAccess: true`), **Drizzle ORM** y **Zod**.
  - Linter y formateador configurados (ESLint/Biome + Prettier) con reglas que prohíben `any`, `@ts-ignore` y `console.log` en código de producción.
  - Scripts unificados en `package.json`: `typecheck`, `lint`, `test:unit`, `test:integration`, `test:e2e`, `build`.
  - Pipeline de CI (GitHub Actions) que ejecuta `typecheck`, `lint`, migraciones en PostgreSQL de prueba, tests unitarios/integración y `build` en cada Pull Request.
  - Convención de commits (Conventional Commits en inglés) y plantilla de PR con checklist de seguridad/LGPD.

#### `F0-E2` — Base de Datos PostgreSQL, Migraciones y Semillas (*Seed Data*)
- **Entregables:**
  - Entorno local reproducible con `docker-compose.yml` (PostgreSQL 16+, zona horaria base `UTC` con formateo en `America/Bahia` en la capa de presentación).
  - Migraciones versionadas con **Drizzle ORM** y SQL nativo para triggers, constraints y **Row-Level Security (RLS)** en PostgreSQL.
  - Tablas base iniciales (alineadas a [06-modelo-de-datos.md](06-modelo-de-datos.md)): `users`, `user_roles`, `professionals`, `specialties`, `rooms`, `audit_logs`, `cid10_codes`, `ciap2_codes`.
  - Script de *seed* idempotente para desarrollo/staging:
    - Clínica de prueba en Bahía (*Clínica Chang — Salvador/BA*).
    - Especialidades iniciales: *Clínica Geral*, *Psicologia*, *Alergologia*, *Ultrassonografia*.
    - Usuarios de prueba: 1 Admin, 2 Secretarias (*Recepção*), 4 Profesionales (1 por especialidad).
    - Subconjunto curado de códigos CID-10 y CIAP-2 frecuentes en atención ambulatoria brasileña (con script reproducible para carga completa).

#### `F0-E3` — Autenticación, RBAC y Middleware de Auditoría Atómica
- **Entregables:**
  - Sistema de autenticación con sesiones seguras (`HttpOnly`, `Secure`, `SameSite=Lax`), hash de contraseñas (`argon2id`) y política de expiración por inactividad.
  - Matriz RBAC implementada a nivel de middleware y capa de servicio con roles: `ADMIN`, `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST`.
  - Guardias explícitos de aislamiento para futuros registros de Psicología (requiere rol `PSYCHOLOGIST` + número de `CRP` activo).
  - Servicio y middleware de `audit_logs` (*append-only*, sin permisos de `UPDATE`/`DELETE` a nivel de aplicación y DB) que registra actor, acción, recurso, IP, `requestId` y timestamp sin guardar PII/PHI en texto plano.
  - Logger estructurado con redacción automática de campos sensibles (CPF, CNS, nombres, notas clínicas).

### Criterios de Aceptación (Fase 0)
- Un desarrollador nuevo (o agente de código) puede clonar el repo, levantar PostgreSQL, correr migraciones, ejecutar *seed* y pasar todos los checks en menos de 10 minutos.
- El CI rechaza automáticamente PRs con errores de tipos, uso de `any`, `console.log` o tests fallidos.
- Intentar acceder a un endpoint protegido sin sesión devuelve `401`; con un rol no autorizado devuelve `403` y genera registro en `audit_logs`.

### Checklist de Verificación (Fase 0)
- [ ] `npm run typecheck && npm run lint && npm run build` pasa con 0 errores y 0 warnings críticos.
- [ ] Migraciones suben limpiamente desde una base de datos vacía y el *seed* es idempotente (puede ejecutarse dos veces sin duplicar datos).
- [ ] Test de integración confirma que `audit_logs` bloquea `UPDATE` y `DELETE`.
- [ ] Test unitario confirma que el logger redacta `cpf`, `cns`, `patientName` y `clinicalNotes`.

---

## 3. Fase 1 — MVP Recepción, Agenda y Encaminamiento en Tiempo Real

**Objetivo:** Reemplazar planillas, papel y llamadas telefónicas internas en la recepción. Permitir que 1 o más secretarias registren pacientes, gestionen agendas de 3 a 10 profesionales y encaminen pacientes en tiempo real hacia la fila de cada médico.

**Duración estimada:** 3 – 4 semanas.

### Épicas y Entregables

#### `F1-E1` — Gestión de Pacientes (Estándar e-SUS APS / CadSUS)
- **Entregables:**
  - CRUD completo de `patients` con campos compatibles con e-SUS/CadSUS: *Nome Completo*, *Nome Social*, *CPF*, *CNS (Cartão Nacional de Saúde)*, *Data de Nascimento*, *Sexo Biológico*, *Identidade de Gênero*, *Raça/Cor*, *Nome da Mãe*, *Telefone/WhatsApp*, *Endereço (CEP con autocompletado opcional)* y *Contato de Emergência*.
  - Validación matemática de dígitos verificadores de **CPF** y **CNS** (compartida en frontend y backend vía Zod).
  - Prevención de duplicados: índice único en `cpf` y `cns` (cuando estén presentes) + búsqueda difusa por nombre + fecha de nacimiento antes de crear un registro nuevo.
  - Búsqueda rápida en recepción (`< 200ms`) por nombre, *nome social*, CPF, CNS o teléfono.

#### `F1-E2` — Horarios de Profesionales y Agenda de Citas (*Agendamento*)
- **Entregables:**
  - Configuración de disponibilidad semanal por profesional (`professional_schedules`) y bloqueos/excepciones (feriados de Bahía/Brasil, ausencias).
  - Gestión de citas (`appointments`): creación, reprogramación, confirmación y cancelación con motivo.
  - Vistas de agenda en `pt-BR`: vista diaria por profesional (columnas paralelas para 3–10 profesionales) y vista semanal individual.
  - Soporte para *Encaixe* (cita fuera de bloque regular autorizada por recepción/profesional) y citas sin horario previo (*Demanda Espontânea*).

#### `F1-E3` — Check-in y Cola de Prioridades (*Recepção e Fila de Espera*)
- **Entregables:**
  - Flujo de *Check-in* desde una cita agendada o por *Demanda Espontânea* (*Encaixe*), creando una entrada en `encounters`.
  - Clasificación de prioridad legal brasileña (Lei nº 10.048/2000 y actualizaciones): *Normal*, *Prioritário (Idoso 60+, Gestante, Lactante, PCD, TEA, Obeso, Criança de colo)*, *Superprioritário (80+)* y *Urgência Clínica*.
  - Máquina de estados explícita para `encounters`: `WAITING` → `CALLED` → `IN_PROGRESS` → `FINISHED` (más `NO_SHOW` y `CANCELLED`, y reasignación `REENCAMINHADO` que mantiene `WAITING`), con bloqueo optimista (`version`) / transaccional para soportar múltiples secretarias operando en simultáneo sin condiciones de carrera.
  - Capacidad de **encaminamiento interno** (*Encaminhar para outro profissional*, ej.: paciente sale de *Clínica Geral* y pasa a cola de *Ultrassonografia*).

#### `F1-E4` — Tablero de Encaminamiento en Tiempo Real (SSE) y Vista del Profesional
- **Entregables:**
  - Canal **Server-Sent Events (SSE) + PostgreSQL `LISTEN/NOTIFY`** autenticado (`/api/v1/queue/events`) con eventos tipados (`ENCOUNTER_CHECKED_IN`, `ENCOUNTER_CALLED`, `ENCOUNTER_STARTED`, `ENCOUNTER_FINISHED`, `ENCOUNTER_REASSIGNED`) y reconexión automática con *state resync* al recuperar red.
  - **Tablero de Secretaría (*Painel da Recepção*):** vista en tiempo real de todos los pacientes en espera, en atención y finalizados, filtrable por profesional y especialidad, con tiempo de espera actualizado.
  - **Vista del Profesional (*Minha Fila*):** lista ordenada automáticamente por prioridad + tiempo de espera, notificación visual/sonora discreta cuando llega un nuevo paciente, y botones de acción directa: **Chamar Paciente**, **Iniciar Atendimento**, **Finalizar** y **Não Compareceu**.

### Criterios de Aceptación (Fase 1)
- Dos secretarias operando simultáneamente en dos navegadores ven los cambios de check-in y llamado en **menos de 2 segundos** sin recargar la página.
- El sistema impide guardar un CPF o CNS matemáticamente inválido y alerta si ya existe un paciente con el mismo nombre y fecha de nacimiento.
- Un médico solo ve su propia cola en *Minha Fila* (y no puede modificar la cola de otro profesional salvo que sea Admin).
- Si se desconecta brevemente el Wi-Fi de un navegador, al reconectar el SSE sincroniza el estado actual de la cola sin perder eventos.

### Checklist de Verificación (Fase 1)
- [ ] Tests unitarios cubren 100% de los casos borde de validación de CPF, CNS y ordenamiento de cola por prioridad.
- [ ] Test de integración verifica que dos solicitudes concurrentes de `CALLED` sobre el mismo registro en `encounters` no corrompen el estado.
- [ ] Test E2E valida el flujo completo: Secretaría crea paciente → agenda → hace check-in → Médico recibe evento SSE en *Minha Fila* → presiona *Chamar Paciente* → Secretaría ve estado `Chamado` en tiempo real.
- [ ] Auditoría registra creación/edición de pacientes y transiciones de fila.

---

## 4. Fase 2 — Prontuário Electrónico (HCE) y Especialidades

**Objetivo:** Digitalizar la atención clínica completa con cumplimiento normativo brasileño (CFM, CFP/CRP, e-SUS APS, LGPD), ofreciendo una interfaz rápida para el profesional y módulos específicos para las 4 especialidades de la clínica.

**Duración estimada:** 4 – 6 semanas.

### Épicas y Entregables

#### `F2-E1` — Pantalla de Consulta SOAP, Banner Clínico y Codificación
- **Entregables:**
  - **Banner Clínico Persistente** visible en la cabecera de toda consulta (excepto donde aplique segregación): *Alergias* (con nivel de gravedad destacado en rojo), *Condições Crônicas / Problemas Ativos*, *Medicações em Uso* y datos demográficos clave (edad, sexo, *nome social*).
  - Editor de evolución clínica en formato **SOAP** (*Subjetivo*, *Objetivo*, *Avaliação*, *Plano*) con autoguardado de borrador (`DRAFT`) cada pocos segundos para evitar pérdida de texto.
  - Registro de signos vitales (*Sinais Vitais*: PA, FC, FR, Temp, SpO2, Peso, Altura con cálculo automático de IMC).
  - Autocompletado rápido de **CID-10** y **CIAP-2** (búsqueda por código o descripción en `pt-BR`) con soporte para diagnóstico principal y secundarios.
  - Línea de tiempo del paciente (*Histórico de Atendimentos*) filtrada estrictamente según los permisos del profesional autenticado.

#### `F2-E2` — Firma de Registro e Inmutabilidad (Adendos)
- **Entregables:**
  - Flujo de cierre y firma clínica (`DRAFT` → `SIGNED`) que bloquea el registro con sello de tiempo, hash de integridad (`SHA-256` del contenido) e identificación del profesional (Nombre + CRM/CRP).
  - **Trigger de PostgreSQL + guardia en servicio** que impiden cualquier `UPDATE` o `DELETE` sobre un registro en estado `SIGNED`.
  - Flujo de **Adendo / Retificação** (`clinical_record_addendums`): permite agregar correcciones o notas posteriores firmadas, siempre visibles cronológicamente junto al registro original sin alterarlo.

#### `F2-E3` — Módulo Clínica Geral
- **Entregables:**
  - Plantilla estructurada (esquema JSONB validado por Zod) integrada al SOAP: revisión por sistemas, examen físico segmentado, antecedentes familiares/personales y plan terapéutico.
  - Gestión de lista de problemas activos/resueltos y conciliación de medicamentos que alimentan el Banner Clínico Persistente.

#### `F2-E4` — Módulo Psicologia (Segregado — Acceso Exclusivo CRP)
- **Entregables:**
  - Tabla dedicada `psychology_records` completamente separada de `clinical_records`, con **Row-Level Security (RLS)**, repositorio dedicado y endpoints exclusivos (`/api/v1/patients/:id/psychology-records`, `/api/v1/encounters/:id/psychology-record`, `/api/v1/psychology-records/:id/...`).
  - **Aislamiento estricto (Resolução CFP):** únicamente usuarios con rol `PSYCHOLOGIST` y registro `CRP` válido pueden leer o escribir evolucionamientos psicológicos. Ni `ADMIN`, ni `SECRETARY`, ni `DOCTOR` de otras especialidades tienen acceso al contenido de las sesiones.
  - En el historial general del paciente, otros médicos **no ven** las notas psicológicas (como máximo, si se configura a nivel clínico, solo constará que hubo atención en agenda, nunca el contenido ni hipótesis diagnósticas).
  - Estructura clínica específica: *Queixa/Demanda*, *Evolução da Sessão*, *Observações Clínicas*, *Encaminhamento/Plano Terapêutico* y registro de asistencia.

#### `F2-E5` — Módulo Alergologia (Prick Test e Imunoterapia)
- **Entregables:**
  - Esquema JSONB validado por Zod para **Prick Test** (*Teste Cutâneo de Leitura Imediata*): tabla estructurada de alérgenos (ácaros, pólenes, epitelios, alimentos, látex, etc.), controles positivo (histamina) y negativo (solución salina), diámetro de pápula/eritema en mm e interpretación.
  - Seguimiento de **Vacinas / Imunoterapia Alérgeno-Específica**: protocolo, frasco/concentración, dosis administrada, fecha, sitio de aplicación, reacciones adversas locales/sistémicas y cálculo de próxima dosis.
  - Sincronización directa de alergias confirmadas hacia el Banner Clínico Persistente del paciente.

#### `F2-E6` — Módulo Ultrassonografia (Laudos y Adjuntos)
- **Entregables:**
  - Editor de **Laudo de Ultrassonografia** con biblioteca de plantillas reutilizables por región anatómica (*Abdome Total*, *Pélvico*, *Obstétrico*, *Tireoide*, *Mamas*, *Partes Moles*, etc.) con frases estándar editables en `pt-BR`.
  - Carga segura de imágenes (JPEG/PNG/WebP) y documentos PDF (`attachments`) hacia **AWS S3 (`sa-east-1`)** privado (MinIO opcional solo en desarrollo local) mediante URLs prefirmadas de corta duración, validación de tipo MIME real (*magic bytes*) y límite de tamaño.
  - Galería integrada en el laudo para seleccionar qué imágenes se incluirán en el documento final del paciente.

### Criterios de Aceptación (Fase 2)
- Un médico de *Clínica Geral* o *Alergologia* puede completar un SOAP, registrar alergias, añadir CID-10 y firmar el prontuário en un flujo fluido sin salir de la pantalla principal.
- Intentar modificar o borrar un prontuário `SIGNED` (por API o directamente en SQL) falla de forma determinista; solo se permite crear un registro en `clinical_record_addendums`.
- Una consulta a `GET /api/v1/patients/:id/psychology-records` o a los endpoints generales de historial por parte de un `DOCTOR`, `SECRETARY` o `ADMIN` **nunca** devuelve registros de `psychology_records` (devuelve `403` en endpoints de psicología y 0 registros en endpoints generales).
- El módulo de *Alergologia* persiste y renderiza correctamente tablas de *Prick Test* y ciclos de inmunoterapia; *Ultrassonografia* permite crear un laudo desde plantilla y adjuntar imágenes sin exponer URLs públicas permanentes.

### Checklist de Verificación (Fase 2)
- [ ] Test de integración DB confirma que el trigger rechaza `UPDATE`/`DELETE` sobre filas con `status = 'SIGNED'`.
- [ ] Suite de pruebas de seguridad verifica el aislamiento total de `psychology_records` para todos los roles no autorizados (`ADMIN`, `SECRETARY`, `DOCTOR`, usuario sin CRP).
- [ ] Todos los payloads `JSONB` de las 4 especialidades tienen tests unitarios de validación Zod (casos válidos, inválidos y versión de esquema).
- [ ] Cada lectura (`GET`) y escritura (`POST`/`PATCH`) de `clinical_records`, `psychology_records` y `attachments` genera un registro en `audit_logs`.
- [ ] Subida de archivos rechaza extensiones/MIME no permitidos y verifica que las URLs firmadas expiran.

---

## 5. Fase 3 — Documentos Clínicos, Seguridad LGPD y Piloto

**Objetivo:** Completar la salida documental que el paciente se lleva impresa o en PDF, entregar herramientas de gobernanza LGPD para el administrador y validar el sistema en operación real en la clínica de Bahía.

**Duración estimada:** 2 – 3 semanas (incluyendo 2 semanas de piloto supervisado).

### Épicas y Entregables

#### `F3-E1` — Generación de Documentos Clínicos en PDF (`pt-BR`)
- **Entregables:**
  - Motor de generación de PDF con membrete oficial de *Clínica Chang* (logo, dirección en Bahía, teléfono, CNPJ si aplica), datos del paciente, fecha/hora en `America/Bahia` y bloque de firma del profesional (Nombre, Especialidad, CRM/CRP).
  - Documentos soportados:
    1. **Receituário Simples** (posología estructurada, vía de administración, duración y recomendaciones).
    2. **Atestado Médico / Declaração de Comparecimento** (días de reposo, CID-10 **opcional y únicamente con autorización explícita del paciente**, conforme a Resolução CFM).
    3. **Encaminhamento Interno / Externo** (motivo, resumen clínico pertinente, especialidad de destino).
    4. **Laudo de Ultrassonografia** (técnica, hallazgos, impresión diagnóstica e imágenes seleccionadas).
  - Registro inmutable de cada documento emitido (metadatos + archivo o snapshot verificable) y evento `DOCUMENT_GENERATED` en `audit_logs`.

#### `F3-E2` — Visor de Auditoría y Controles LGPD para Administrador
- **Entregables:**
  - Panel de **Auditoria** exclusivo para `ADMIN`: búsqueda y filtrado por usuario, fecha, tipo de acción (`VIEW`, `CREATE`, `SIGN`, `EXPORT`, `ACCESS_DENIED`) y recurso, **sin mostrar contenido clínico sensible ni notas psicológicas**.
  - Herramienta de exportación de datos del titular (*Relatório de Dados do Paciente* — derecho de acceso LGPD, excluyendo notas privadas sujetas a sigilo profesional según normativa vigente).
  - Gestión de cuentas de usuarios: creación, desactivación inmediata de acceso (revocación de sesiones activas) y restablecimiento seguro de contraseña.

#### `F3-E3` — Respaldo, Recuperación ante Desastres (*Backup & Recovery Drill*) y Despliegue
- **Entregables:**
  - Backups automáticos diarios encriptados de PostgreSQL (`pg_dump` + WAL/PITR si el proveedor lo soporta) y del bucket de adjuntos, con retención configurada y almacenamiento en región brasileña (`sa-east-1` / São Paulo) o equivalente conforme a LGPD.
  - **Simulacro documentado de recuperación (*Recovery Drill*):** restaurar un backup completo en un entorno limpio y verificar integridad de prontuários, adjuntos y `audit_logs`, midiendo RTO y RPO reales.
  - Monitoreo básico de salud (`/health`, uso de disco, latencia DB, alertas de caída) sin filtrar PII en métricas ni alertas.

#### `F3-E4` — Capacitación y Piloto Supervisado de 2 Semanas en Bahía
- **Entregables:**
  - Guías rápidas de 1 página en `pt-BR` por perfil: *Guia da Recepção* y *Guia do Profissional de Saúde*.
  - Sesión práctica de capacitación (*treinamento*) con secretaría y los 3–10 profesionales usando datos ficticios antes del *go-live*.
  - **Piloto supervisado de 2 semanas:**
    - Semana 1: Operación en paralelo controlado (recepción + agenda + encaminamiento SSE + prontuário con soporte directo en horario de clínica).
    - Semana 2: Operación completa con generación de PDFs, revisión diaria de feedback, ajuste de plantillas de *Ultrassonografia* / *Alergologia* y medición de tiempos de atención.
  - Informe de cierre de piloto con lista de ajustes resueltos y criterios de paso a producción estable.

### Criterios de Aceptación (Fase 3)
- Todos los PDFs se imprimen limpiamente en papel A4 y A5 (receituário) sin cortes de texto y con acentuación `pt-BR` perfecta.
- El `Atestado Médico` nunca incluye el CID-10 por defecto; requiere confirmación explícita en UI de que el paciente autorizó su inclusión.
- El simulacro de restauración de backup logra levantar el sistema completo en menos de 60 minutos con 0 pérdida de registros verificados.
- Al cierre de las 2 semanas de piloto, la secretaría y al menos el 90% de los profesionales operan el flujo diario sin recurrir a papel/planillas paralelas.

### Checklist de Verificación (Fase 3)
- [ ] Pruebas automatizadas verifican la generación de los 4 tipos de PDF y que la acción queda registrada en `audit_logs`.
- [ ] Verificación manual de impresión física en la impresora real de la clínica.
- [ ] Acta del *Backup & Recovery Drill* firmada con tiempos de RTO/RPO medidos.
- [ ] Desactivación de un usuario revoca su sesión activa en el siguiente request (`401`).
- [ ] Retrospectiva del piloto documentada con métricas de adopción y bugs P0/P1 en cero.

---

## 6. Fase 4 — Post-MVP (Evolución Futura)

**Objetivo:** Extender la plataforma una vez estabilizada la operación clínica central. **Estos módulos están explícitamente fuera del alcance del MVP** para proteger foco, calidad y tiempo de salida a producción.

### Iniciativas Planificadas

| ID | Iniciativa | Descripción | Dependencia Previa |
| :--- | :--- | :--- | :--- |
| `F4-E1` | **Painel de Chamada (TV Sala de Espera)** | Pantalla en modo kiosco para TV de recepción conectada al mismo stream SSE de `encounters` (`/api/v1/queue/events`), mostrando nombre (o iniciales configurables por privacidad LGPD), consultorio y aviso sonoro al pulsar *Chamar Paciente*. | Fase 1 estable |
| `F4-E2` | **Recordatorios por WhatsApp** | Envío automático de confirmación y recordatorio de citas (24h/2h antes) vía WhatsApp Business API, con actualización automática del estado de la cita (`CONFIRMED` / `CANCELLED`). | Fase 1 + consentimiento LGPD del paciente |
| `F4-E3` | **Facturación, Convênios y Padrão TISS** | **Explícitamente diferido fuera del MVP.** Gestión de planes de salud (*convênios*), generación de guías XML en padrão TISS (ANS), *faturamento*, *glosas* y recibos particulares (*NFS-e*). | Operación clínica estable (Fase 3) + levantamiento contable |
| `F4-E4` | **Firma Digital ICP-Brasil** | Integración con certificados digitales ICP-Brasil (A1/A3 o firma en nube como BirdID/Vidaas) para validez jurídica plena de *Receituário de Controle Especial*, *Atestados* digitales y prontuário 100% sin papel (SBIS/CFM NGS2). | Fase 2 y Fase 3 estables |
| `F4-E5` | **Interoperabilidad RNDS / e-SUS** | Exportación e intercambio estructurado vía HL7 FHIR hacia la *Rede Nacional de Dados em Saúde (RNDS)* del Ministerio de Salud (Sumário de Alta, Registro de Atendimento Clínico, Alergias). | Modelo de datos e-SUS/CID-10 consolidado (Fase 2) |

---

## 7. Matriz de Riesgos y Mitigaciones

| Riesgo | Probabilidad | Impacto | Mitigación Concreta |
| :--- | :---: | :---: | :--- |
| **Caída de internet en la clínica (Bahía)** | Alta | Alto | 1) Autoguardado local en el navegador (*draft recovery* en `sessionStorage` / IndexedDB cifrado temporal mientras dura la sesión, limpiado al cerrar sesión) para no perder texto SOAP durante microcortes.<br>2) Reconexión automática de SSE con resincronización completa de estado.<br>3) Plan operativo de contingencia: router con failover 4G/5G en recepción y plantillas impresas de respaldo para cortes prolongados (>30 min). |
| **Fricción de adopción por parte de los médicos** | Media | Alto | 1) Diseño de UI enfocado en velocidad: atajos de teclado, autocompletado rápido de CID-10 y plantillas prearmadas por especialidad (especialmente *Ultrassonografia* y *Alergologia*).<br>2) Involucrar a 1–2 médicos líderes desde el diseño de pantallas en Fase 2.<br>3) Piloto supervisado de 2 semanas con ajustes rápidos de ergonomía. |
| **Registros duplicados de pacientes** | Media | Medio | 1) Validación obligatoria de dígito verificador en CPF y CNS.<br>2) Índices únicos en DB para `cpf` y `cns`.<br>3) Alerta preventiva en UI al detectar coincidencia por nombre similar + fecha de nacimiento o nombre de la madre.<br>4) Flujo controlado de fusión (*merge*) reservado a `ADMIN` (conservando trazabilidad en `audit_logs`). |
| **Fuga de datos LGPD o acceso indebido a Psicología (CRP)** | Baja | Crítico | 1) Segregación física a nivel de tabla (`psychology_records`), repositorio dedicado y guardia RBAC + verificación de `CRP`.<br>2) Tests automatizados de seguridad que bloquean el CI si un rol no autorizado recibe datos psicológicos.<br>3) Prohibición estricta de PII/PHI en logs de servidor y auditoría atómica de toda lectura/escritura clínica. |
| **Condiciones de carrera con múltiples secretarias** | Media | Medio | 1) Transacciones ACID con bloqueo de fila (`SELECT ... FOR UPDATE`) o control de versión optimista en `encounters` y `appointments`.<br>2) Estado fuente de verdad único en PostgreSQL difundido por SSE (`LISTEN/NOTIFY`) a todos los clientes conectados. |
| **Alteración o borrado accidental de prontuários firmados** | Baja | Crítico | 1) Inmutabilidad en doble capa: guardia en servicio + trigger en PostgreSQL que bloquea `UPDATE`/`DELETE` cuando `status = 'SIGNED'`.<br>2) Correcciones permitidas exclusivamente vía `clinical_record_addendums` (append-only).<br>3) Backups diarios encriptados con simulacro de restauración verificado. |
| **Crecer de 1 a varias secretarias o sumar nuevas especialidades** | Alta | Bajo | 1) Arquitectura multi-usuario desde Fase 1 (sin asumir "sesión única de recepción").<br>2) Especialidades extensibles mediante catálogo en DB + esquemas JSONB versionados validados por Zod sin requerir reescribir el núcleo del prontuário. |
