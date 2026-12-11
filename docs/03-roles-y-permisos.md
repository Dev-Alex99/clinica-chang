# 03 — Roles, Permisos y Seguridad (RBAC)

> **Proyecto:** Clínica Chang (Bahia, Brasil)  
> **Ámbito:** Control de acceso basado en roles (RBAC), aislamiento de datos clínicos sensibles, concurrencia en recepción y cumplimiento normativo brasileño (LGPD, CFM, CFP).

---

## 1. Principios de Seguridad y Cumplimiento

El modelo de permisos de **Clínica Chang** se diseña bajo cinco principios no negociables:

1. **Privilegio Mínimo (Least Privilege):** Cada usuario accede exclusivamente a la información necesaria para su función operativa o asistencial.
2. **Privacidad por Diseño (LGPD — Lei nº 13.709/2018):** Los datos de salud son *dados pessoais sensíveis* (Art. 5º, II y Art. 11). Todo acceso de lectura, creación, edición o exportación sobre historias clínicas queda registrado en la bitácora de auditoría.
3. **Aislamiento Estricto del Prontuário Psicológico (Resolução CFP nº 01/2009):** Los registros de Psicología son estrictamente confidenciales y pertenecen al vínculo terapéutico del psicólogo. Ni la recepción, ni la administración, ni los médicos de otras especialidades tienen acceso a la evolución psicológica.
4. **Inmutabilidad Legal del Prontuário Médico (Resolução CFM nº 1.821/2007):** Una vez finalizado/firmado un registro clínico (`FINALIZADO`), no puede editarse ni eliminarse (`DELETE` prohibido). Toda corrección posterior se registra como un **Adendo / Retificação** con autor, fecha/hora y motivo.
5. **Soporte Multi-Rol con Trazabilidad:** Un mismo usuario puede ostentar más de un rol (por ejemplo, la médica propietaria que también ejerce la dirección administrativa: `MEDICO` + `ADMIN`), operando con separación clara de contexto y auditoría por acción.

---

## 2. Catálogo de Roles del Sistema

| Código en Doc (ES) | Enum en Código / DB (`en`) | Nombre en UI (PT-BR) | Registro Profesional Obligatorio | Descripción y Responsabilidad Principal |
| :--- | :--- | :--- | :--- | :--- |
| `SECRETARIA` | `SECRETARY` | **Recepção / Secretária** | No | Opera el flujo de entrada, catastro de pacientes (e-SUS), gestión de agenda, check-in, clasificación de prioridades legales y encaminhamento a consultorios. Soporta **1 a N secretarias simultáneas**. |
| `MEDICO` | `DOCTOR` | **Médico(a)** | **CRM / UF** (ej. `CRM-BA 12345`) | Profesional de medicina (Clínica Geral, Alergologia/Imunologia, Ultrassonografia y futuras especialidades médicas). Atiende su fila, registra prontuário médico (SOAP / formularios de especialidad), emite receitas, atestados, pedidos de exames y laudos. |
| `PSICOLOGO` | `PSYCHOLOGIST` | **Psicólogo(a)** | **CRP / Região** (ej. `CRP-03/12345` en Bahia) | Profesional de psicología clínica. Atiende su fila, mantiene el **Prontuário Psicológico** aislado y emite documentos psicológicos conforme a la Resolução CFP nº 06/2019. |
| `ADMIN` | `ADMIN` | **Administração / Direção** | No | Gestiona usuarios, roles, especialidades, consultorios, horarios, templates institucionales y supervisa indicadores operativos y logs de auditoría. **No puede leer ni editar contenido clínico.** |

### 2.1 Detalle por Rol

#### `SECRETARIA` (Recepção)
- **Concurrencia (1..N usuarios):** Aunque normalmente opera 1 secretaria, el sistema permite múltiples sesiones concurrentes en recepción sin condiciones de carrera:
  - Las operaciones críticas sobre la agenda (`agendar`, `encaixar`, `reagendar`) y la sala de espera (`check-in`, `encaminhar`, `reencaminhar`) utilizan **control de concurrencia optimista** (`version` / `updated_at`) y sincronización en tiempo real (**SSE**).
  - Si dos secretarias intentan encaminhar al mismo paciente simultáneamente, la segunda recibe una notificación inmediata de conflicto con el estado actualizado (*"Paciente já encaminhado para Dr(a). X por Maria às 09:14"*).
- **Límites de visibilidad clínica:**
  - Puede ver y editar datos demográficos (e-SUS), contacto, responsable legal, convenios/observaciones administrativas y el estado de la visita en la fila.
  - **No puede leer** evoluciones médicas, SOAP, diagnósticos (CID-10), prontuário psicológico, resultados de Prick Test ni contenido de receitas/laudos (salvo la entrega del PDF de un laudo de ultrassom marcado explícitamente por el médico como *"Liberado para entrega na recepção"*).
  - Puede registrar la **pré-triagem** (motivo de la consulta y sinais vitais: PA, FC, FR, temperatura, SpO₂, peso, altura, glucemia capilar y, en menores de 2 años, perímetro cefálico) desde la fila, con la acción "Triagem" o `Alt+T`, mientras el paciente está `AGUARDANDO` o `CHAMADO`. Lo controla el ajuste de clínica **"A recepção registra a triagem"** (`clinics.reception_pre_triage_enabled`, activado por defecto), que la `ADMIN` cambia en Configurações. Desactivado, la secretaria recibe `403` y no ve la acción; el médico siempre puede registrarla. No se aplica a Psicología (`422 TRIAGE_NOT_AVAILABLE`). Al iniciar la consulta la triaje queda bloqueada (spec 03, D3).

#### `MEDICO` (Clínica Geral, Alergologia, Ultrassonografia, etc.)
- Un médico puede estar asociado a **una o más especialidades** dentro de la clínica (ej. un profesional que realiza tanto *Clínica Geral* como *Ultrassonografia*).
- Puede consultar el historial médico longitudinal del paciente atendido en la clínica (Clínica Geral, Alergologia, Ultrassonografia) para garantizar la continuidad asistencial interdisciplinaria médica.
- **No puede acceder** al Prontuário Psicológico del paciente. Solo puede saber que el paciente tiene citas o acompañamiento con Psicología si el sistema tiene habilitada la visibilidad administrativa de agenda, nunca el contenido de las sesiones.
- Solo puede modificar un registro propio mientras esté en estado `RASCUNHO` (borrador). Al finalizar (`FINALIZADO`), solo puede agregar **Adendos**.

#### `PSICOLOGO` (Psicologia)
- Accede a su propia agenda y fila de espera.
- Tiene acceso exclusivo a los registros del **Prontuário Psicológico** de los pacientes que atiende.
- **Regla entre psicólogos:** Por defecto, un psicólogo solo ve sus propias evoluciones psicológicas. Si un paciente cambia de psicólogo dentro de la clínica, el psicólogo anterior (o el paciente mediante autorización documentada) puede realizar una **Transferência de Cuidado** controlada, dejando trazabilidad en auditoría.
- Puede visualizar alertas administrativas/de seguridad relevantes (ej. contacto de emergencia, responsable legal en menores) y, de forma opcional y solo lectura, las **alertas de alergias graves / medicamentos en uso** si el paciente autoriza compartir resumen clínico básico (configurable por clínica; por defecto restringido).

#### `ADMIN` (Direção / Administração)
- Control total de configuración: alta/baja de usuarios, asignación de roles, consultorios, horarios, bloqueos, especialidades, duraciones de consulta y membretes de documentos.
- Acceso de solo lectura a métricas operativas (volumen de atenciones, tiempos promedio de espera, ausentismo `Faltou`) y a la **bitácora de auditoría** (quién accedió a qué paciente y cuándo).
- **Barrera clínica estricta:** Un usuario con rol exclusivo `ADMIN` tiene bloqueados a nivel de API y base de datos todos los endpoints de lectura/escritura de prontuários (médicos y psicológicos), receitas, atestados y laudos.

---

## 3. Matriz Completa de Permisos (RBAC)

**Leyenda de acciones:**
- `C` = Crear (Create)
- `R` = Ver / Leer (Read)
- `U` = Actualizar / Editar (Update)
- `D` = Eliminar / Anular / Cancelar (Delete / Void)
- `S` = Firmar / Finalizar (Sign / Lock)
- `E` = Exportar / Imprimir PDF (Export)
- `—` = Sin acceso (Denegado en API — HTTP `403 Forbidden`)

| Recurso / Módulo | `SECRETARIA` | `MEDICO` | `PSICOLOGO` | `ADMIN` | Notas y Reglas de Alcance |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Pacientes (Cadastro e-SUS)** | `C, R, U` | `R` (y `U` contacto/alerta) | `R` | `R` (básico / auditoría) | `D` prohibido; solo desactivación/fusión de duplicados por `ADMIN` o `SECRETARIA` supervisada. |
| **Alertas Clínicas (Alergias)** | `—` *(o solo flag opcional)* | `C, R, U` | `R` *(opcional)* | `—` | Banner rojo persistente en pantallas clínicas. Recepción no ve detalles clínicos por LGPD. |
| **Agenda y Horários (Propios / Clínica)** | `C, R, U, D` (toda la clínica) | `R` (propia) | `R` (propia) | `C, R, U, D` (configuración) | `D` en citas equivale a `CANCELAR` (con motivo), nunca borrado físico. |
| **Fila de Espera & Encaminhamento** | `C, R, U, D` | `R, U` (su fila: *Chamar / Iniciar / Finalizar*) | `R, U` (su fila: *Chamar / Iniciar / Finalizar*) | `R` (monitoreo) | Secretaría hace check-in, asigna prioridad, encaminha y reencaminha. |
| **Pré-Triagem / Sinais Vitais** | `C, R, U` *(si `reception_pre_triage_enabled`, antes de consulta)* | `C, R, U` | `—` | `—` | Datos registrados por recepción se muestran con la etiqueta *"Coletado na recepção às HH:MM por <nome>"*. Si el prontuario aún no tiene sinais vitais, sus valores se copian solos al borrador, editables y marcados como de la triaje; si el médico ya escribió alguno, la acción *"Usar no prontuário"* los sobrescribe con la triaje. Editable solo con el paciente `AGUARDANDO` o `CHAMADO`; luego `409`. |
| **Prontuário Médico (Clínica Geral / Alergologia)** | `—` | `C, R, U*, S, E` | `—` | `—` | `U*` solo en estado `RASCUNHO` propio. Tras `S` (Finalizar), solo se permite **Adendo**. |
| **Prontuário Psicológico** | `—` | `—` | `C, R*, U*, S, E*` | `—` | `R*` y `U*` estrictamente del psicólogo responsable. Aislado a nivel de API y tabla/esquema. |
| **Laudos de Ultrassonografia e Imagens** | `E*` *(solo entrega si liberado)* | `C, R, U*, S, E` *(US crea/firma; otros médicos leen)* | `—` | `—` | `E*` para Secretaría únicamente cuando el médico marca `liberado_recepcao = true` y solo descarga del PDF final. |
| **Receitas, Atestados e Pedidos de Exames** | `E*` *(reimpresión si liberado)* | `C, R, U*, S, E` | `—` | `—` | Solo médicos con CRM activo pueden emitir y firmar. |
| **Documentos Psicológicos (Declaração / Laudo CFP)** | `—` | `—` | `C, R*, U*, S, E` | `—` | Solo psicólogos con CRP activo conforme a CFP nº 06/2019. |
| **Encaminhamento Interno / Sugestão de Retorno** | `R, U` *(procesa agendamiento)* | `C, R` | `C, R` | `R` (métricas) | El profesional emite la solicitud; la secretaría ve solo especialidad destino y plazo (sin diagnóstico sensible). |
| **Logs de Auditoria** | `—` | `R` *(solo propios accesos, opcional)* | `R` *(solo propios accesos, opcional)* | `R, E` (toda la clínica) | Registros de auditoría son **append-only** (nadie puede `U` ni `D`, ni siquiera `ADMIN`). |
| **Configuração da Clínica (Salas, Usuários, Templates)** | `—` | `R` *(templates propios)* | `R` *(templates propios)* | `C, R, U, D` | Incluye gestión de usuarios, consultorios, horarios, feriados y especialidades. |

---

## 4. Aislamiento del Prontuário Psicológico (Reglas Técnicas)

Dado el marco ético-legal del **Conselho Federal de Psicologia (CFP)** y la **LGPD**, el aislamiento no puede depender únicamente de ocultar botones en la interfaz:

1. **Separación en Modelo de Datos:** Las evoluciones psicológicas, anamnesis psicológicas y planes terapéuticos residen en tablas dedicadas (`psychology_records`, `psychology_record_addendums`) físicamente separadas de `clinical_records`, con clave de autoría `psychologist_id` obligatoria y **Row-Level Security (RLS)** en PostgreSQL.
2. **Validación en Middleware y Capa de Servicio:**
   - Todo endpoint psicológico (`/api/v1/patients/:id/psychology-records`, `/api/v1/encounters/:id/psychology-record`, `/api/v1/psychology-records/:id/*`) exige rol `PSYCHOLOGIST` (`PSICOLOGO`) activo en la sesión y valida que `record.psychologist_id === currentUser.professionalId` (o existencia de una transferencia de cuidado formal aprobada).
   - Las consultas de historial médico general del paciente (`/api/v1/patients/:id/clinical-records` y `/api/v1/patients/:id/summary`) **nunca** hacen `JOIN` con `psychology_records` cuando el solicitante es `DOCTOR`, `SECRETARY` o `ADMIN`.
3. **Cifrado en Reposo (Recomendado):** Cifrado a nivel de columna/aplicación para el campo de notas sigilosas de sesión psicológica, de modo que incluso volcados de base de datos o accesos administrativos no expongan texto plano.
4. **Prohibición de "Break-the-Glass" para Admin/Recepción:** No existe botón de acceso de emergencia para que `ADMIN` o `SECRETARIA` lean sesiones psicológicas. Ante requerimiento judicial, la exportación sigue un procedimiento legal formal con el psicólogo responsable o responsable técnico de Psicología.

---

## 5. Casos Borde y Gobernanza de Roles

### 5.1 Doble Rol: Profesional + Administrador (`ADMIN` + `MEDICO` o `ADMIN` + `PSICOLOGO`)
**Escenario real:** La directora/propietaria de Clínica Chang es también médica que atiende pacientes regularmente.
- **Solución:** El usuario posee un arreglo de roles (`roles: ["ADMIN", "MEDICO"]`) y un **selector de modo de trabajo** en la barra superior:
  - **Modo Atendimento (`MEDICO`):** Muestra su fila de pacientes, agenda propia y prontuários médicos.
  - **Modo Gestão (`ADMIN`):** Muestra configuración, usuarios, horarios y auditoría.
- **Regla de seguridad:** Tener `ADMIN` + `MEDICO` **no** otorga acceso al Prontuário Psicológico de los psicólogos de la clínica. Cada acción registra en la auditoría tanto el `usuario_id` como el `rol_activo` con el que fue ejecutada.

### 5.2 Doble Especialidad Médica
**Escenario real:** Un médico atiende *Clínica Geral* por la mañana y realiza *Ultrassonografia* por la tarde.
- **Solución:** El rol sigue siendo `MEDICO`, pero su perfil tiene una relación N:M con `especialidades` (`["CLINICA_GERAL", "ULTRASSONOGRAFIA"]`). Al iniciar una atención, el sistema carga automáticamente el formulario y templates correspondientes a la especialidad de esa cita específica.

### 5.3 Múltiples Secretarias Simultáneas
**Escenario real:** En horas pico (lunes por la mañana), 2 o 3 recepcionistas atienden mostrador, teléfono y WhatsApp simultáneamente.
- **Solución:**
  - Cada secretaria tiene su **propia cuenta individual** (prohibido compartir contraseña genérica `recepcao@clinica`), garantizando trazabilidad en cada check-in, cadastro y encaminhamento.
  - Optimistic locking (`version`) en `appointments` y `encounters` evita reservas duplicadas en el mismo horario o encaminhamentos sobrescritos.

### 5.4 Desactivación o Salida de un Profesional
- Al desactivar un usuario (`ativo = false`), sus tokens JWT/sesiones se revocan de inmediato.
- Sus registros clínicos, laudos y firmas históricas permanecen intactos e inmutables con su CRM/CRP original.
- Sus citas futuras en agenda disparan una alerta operativa para la secretaría (*"Profissional inativo com X agendamentos futuros — Reagendar"*).

### 5.5 Reemplazo Temporal / Cobertura de Consultas
- Si el Dr. A se ausenta y la Dra. B asume un paciente ya encaminhado:
  - La secretaría ejecuta **Reencaminhar** hacia la Dra. B.
  - La Dra. B (si es médica) ve el historial médico previo del paciente y registra la nueva atención bajo su propio CRM.
  - Si se trata de Psicología, la cobertura requiere que el paciente consienta la atención con el nuevo psicólogo; las notas anteriores del Psicólogo A permanecen privadas salvo transferencia explícita.

### 5.6 Acceso al prontuario fuera del atendimento (motivo auditado)
Spec 03, D5; ver [ADR 0003](./adr/0003-acceso-al-prontuario-sin-atendimento-asignado.md).
- Un médico (CRM) o una psicóloga (CRP) abre el prontuario de un paciente sin pedir nada cuando es el profesional de un atendimento de ese paciente con check-in **hoy** (America/Bahia), en cualquier estado.
- Sin ese atendimento, el resumen, el historial (listado de prontuarios por paciente), los pedidos de examen por paciente y el prontuario de lectura responden 403 `CHART_ACCESS_REASON_REQUIRED`, y la UI pide un **motivo**: "Continuidade do cuidado", "Revisão de resultado de exame", "Solicitação do paciente (relatório, receita, declaração)", "Discussão de caso com a equipe" u "Outro (descrever)" (nota obligatoria, hasta 200 caracteres).
- El motivo se guarda en `chart_access_grants` (*append-only*) y vale **hasta el final del día de la clínica**. Se pide siempre que no haya atendimento hoy, también para pacientes vistos antes.
- Se audita `CHART_ACCESS_GRANTED` solo con el código del motivo (la nota puede contener PHI y queda en la tabla). Cada lectura posterior lleva `accessBasis` y `grantId` en la metadata de su evento.
- A una psicóloga el motivo solo le abre **sus propias** sesiones; la RLS de propietaria sigue mandando.
- `ADMIN` y `SECRETARIA` no tienen prontuario: reciben 403 sin posibilidad de dar un motivo. Un paciente de otra clínica da 404.
- La recepción conserva su vista recortada de pedidos de examen (para adjuntar resultados) sin motivo.

### 5.7 Auditoría Obligatoria (Qué se registra)
Cada evento sensible almacena: `timestamp_utc`, `usuario_id`, `rol_activo`, `accion`, `recurso`, `recurso_id`, `paciente_id` (cuando aplique), `ip_origen`, `user_agent` y `resultado` (`SUCCESS` / `DENIED`).
- **Eventos auditados obligatoriamente:**
  - Login exitoso, login fallido, cierre de sesión, cambio de rol/modo.
  - Visualización de prontuário (médico o psicológico), creación, finalización y adendos.
  - Emisión, descarga o impresión de receitas, atestados y laudos.
  - Creación/modificación de usuarios, roles y permisos.
  - Intentos de acceso denegados (`403 Forbidden`).
