# 01. Visión y Alcance — CuraDesk

## 1. Visión del Producto

**CuraDesk** (nacida para Clínica Chang, hoy una de sus clínicas) nace para digitalizar y ordenar la operación diaria de una clínica ambulatoria multiespecialidad en **Bahia, Brasil**, eliminando el uso de planillas dispersas, llamadas internas informales y prontuarios en papel.

El sistema combina dos pilares inseparables:
1. **Coordinación operativa en tiempo real:** Permitir que la recepción (*Recepção*) registre pacientes, gestione agendas y enrute (*encaminhe*) a cada paciente a la fila del profesional correcto en tiempo real, con visibilidad inmediata del estado de espera y atención.
2. **Prontuario electrónico riguroso y conforme a Brasil:** Proveer una historia clínica electrónica (*Prontuário Eletrônico do Paciente — PEP*) estructurada según el ecosistema público brasileño (**e-SUS APS / PEC / CadSUS**) y las normativas de **CFM**, **CFP/CRP** y **LGPD**, adaptada a las particularidades de cada especialidad.

---

## 2. Objetivos Principales

- **Reducir fricción en recepción:** Registro ágil de pacientes con validación de CPF/CNS y búsqueda rápida por nombre, CPF, CNS o teléfono.
- **Eliminar cuellos de botella en sala de espera:** Flujo en tiempo real de llegada (*check-in*), triaje opcional (*triagem*), enrutamiento (*encaminhamento*) al profesional, llamado a consultorio (*chamada*) y finalización de atención.
- **Garantizar continuidad y calidad clínica:** Historia clínica unificada con estructura **SOAP**, codificación **CID-10 / CIAP-2**, alertas transversales (ej. alergias graves) y plantillas especializadas para Alergología y Ultrasonografía.
- **Proteger el sigilo profesional:** Separación técnica estricta del **Prontuário Psicológico** (accesible solo a psicólogos con CRP) y aislamiento entre datos administrativos y datos clínicos sensibles.
- **Preparar el terreno para crecer:** Arquitectura modular capaz de añadir nuevas especialidades, más puestos de secretaría y, en el futuro, módulos financieros o integraciones gubernamentales sin rehacer el núcleo clínico.

---

## 3. Perfil Operativo de la Clínica

| Dimensión | Realidad Actual / Base | Capacidad Requerida por el Sistema |
| :--- | :--- | :--- |
| **Ubicación** | Bahia, Brasil (zona horaria `America/Bahia`, UTC-3) | Estándares brasileños (UF `BA`, municipios IBGE, CRM-BA, CRP-03). |
| **Secretaría / Recepción** | Normalmente **1 secretaria** en mostrador | Soporte concurrente para **múltiples secretarias** (turnos, picos de demanda, puestos simultáneos sin conflictos de agenda ni fila). |
| **Profesionales de Salud** | **3 a 10** médicos/profesionales activos | Escalable sin límite rígido; gestión independiente de horarios, salas y especialidades. |
| **Especialidades Iniciales** | 1. **Medicina Geral** (*Clínica Geral*)<br>2. **Psicologia**<br>3. **Alergia** (*Alergologia e Imunologia*)<br>4. **Ultrassom** (*Ultrassonografia*) | Catálogo extensible de especialidades (*Especialidades*) y plantillas clínicas configurables para incorporar nuevas áreas (ej. Dermatologia, Pediatria, Nutrição, Ginecologia). |
| **Idioma de la Interfaz (UI)** | Portugués de Brasil (`pt-BR`) | Etiquetas, documentos impresos y formatos de fecha/teléfono/CPF en `pt-BR`. |

---

## 4. Alcance del Producto

### 4.1 En Alcance — MVP (Fase 1)

1. **Gestión de Pacientes (*Cadastro de Pacientes*):**
   - Alta, búsqueda y actualización de ficha demográfica alineada con **CadSUS / e-SUS APS** (CPF, CNS, *Nome Social*, *Raça/Cor* IBGE, nombre de la madre, dirección con CEP/IBGE, contacto de emergencia).
   - Detección de duplicados por CPF, CNS o combinación de nombre + fecha de nacimiento.
   - Bandera/alerta transversal de **Alergias y condiciones críticas** visible para el equipo clínico.
2. **Agenda y Citas (*Agendamento*):**
   - Configuración de disponibilidad semanal, bloqueos y duración de consulta por profesional.
   - Creación, reprogramación, confirmación y cancelación de citas (*agendamentos*), además de atención por orden de llegada / encaje (*encaixe*).
   - Vista consolidada multi-profesional para secretaría y vista individual para cada profesional.
3. **Recepción y Enrutamiento en Tiempo Real (*Recepção e Encaminhamento*):**
   - Registro de llegada del paciente (*Check-in*) con asignación de prioridad (normal, preferencial por ley — adultos mayores, gestantes, PCD — o urgencia).
   - Registro opcional de datos de preconsulta / signos vitales (*Triagem / Sinais Vitais*).
   - **Enrutamiento instantáneo** desde recepción hacia la cola de espera del médico/psicólogo correspondiente (actualización en tiempo real vía **SSE**, sin recargar la página).
   - Flujo de estados: `AGENDADO` → `AGUARDANDO` *(con registro opcional de pré-triagem / sinais vitais)* → `CHAMADO` → `EM_ATENDIMENTO` → `FINALIZADO` (además de la transición `REENCAMINHADO` y los estados terminales `FALTOU` / `CANCELADO`).
   - Re-enrutamiento (*reencaminhamento*) interno cuando un paciente pasa de un profesional a otro el mismo día (ej. de *Clínica Geral* a *Ultrassonografia*).
4. **Prontuario Electrónico (*Prontuário Eletrônico do Paciente — PEP*):**
   - Línea de tiempo cronológica de atenciones del paciente.
   - **Clínica Geral:** Evolución estructurada en **SOAP**, codificación **CID-10** y **CIAP-2**, antecedentes, medicaciones en uso y alergias.
   - **Psicologia:** Módulo aislado de **Prontuário Psicológico** conforme a **CFP/CRP** (sesiones y evolución restringidas a psicólogos, con campo opcional de *Síntese Multiprofissional*).
   - **Alergologia / Imunologia:** Base SOAP extendida con registro estructurado de alérgenos, pruebas cutáneas (*Prick Test* / pruebas de contacto), desencadenantes y plan de inmunoterapia/acción.
   - **Ultrassonografia:** Generación de **Laudo de Ultrassonografia** con plantillas parametrizables por región anatómica (abdomen total, tiroides, obstétrico, etc.), texto enriquecido y adjunto de imágenes/PDF del equipo de ultrasonido.
   - **Inmutabilidad clínica:** Una vez finalizado/cerrado un registro, no puede editarse ni borrarse; las correcciones se agregan como **Adendo / Nota Complementar** fechado y firmado por el autor.
5. **Documentos Clínicos Imprimibles (PDF):**
   - Receta médica (*Receituário Simples* y formato *Controle Especial*).
   - Certificado médico (*Atestado Médico*, con opción controlada de inclusión de CID-10 solo bajo autorización del paciente).
   - Solicitud de exámenes (*Pedido de Exames*) y derivación externa (*Guia de Encaminhamento Externo*).
   - Informe de ultrasonografía (*Laudo de Ultrassonografia*).
   - Declaración de comparecencia (*Declaração de Comparecimento*, emitible también por recepción sin exponer diagnóstico).
6. **Seguridad, Roles y Auditoría:**
   - Control de acceso basado en roles (RBAC): Administrador, Secretaría (*Recepção*), Médico, Psicólogo.
   - Registro inmutable de auditoría (*Trilha de Auditoria*) para accesos, creaciones, finalizaciones, impresiones y exportaciones de prontuario.

### 4.2 En Alcance — Fase 2 (Evolución Planificada)

- **Firma digital ICP-Brasil (SBIS-CFM NGS2):** Firma electrónica calificada para recetas digitales válidas en farmacias y prontuarios sin papel.
- **Notificaciones automatizadas por WhatsApp / SMS:** Recordatorios de cita y confirmación automática del paciente.
- **Integración con ecosistema gubernamental brasileño:** Exportación estructurada compatible con **e-SUS APS (LED/Thrift)** o **RNDS (HL7 FHIR)**.
- **Panel de TV / Llamador en sala de espera (*Painel de Chamada*):** Pantalla dedicada que anuncia nombre social y consultorio con audio.
- **Portal del paciente:** Descarga autenticada de *laudos* y solicitud de copia de prontuario.
- **Reportes gerenciales y BI:** Tiempos medios de espera, tasa de ausentismo (*absenteísmo*), productividad por especialidad.

### 4.3 Explícitamente Fuera de Alcance (MVP y Fase 2 inicial)

> **Decisión de alcance:** De momento **no se incluyen pagos, cobros ni facturación**.

Quedan fuera del alcance actual:
- Cobro a pacientes particulares (PIX, tarjeta, efectivo, emisión de recibos o *Nota Fiscal de Serviços Eletrônica — NFS-e*).
- Facturación a seguros de salud / convenios médicos brasileños (**TISS / TUSS**, *guias SADT*, *glosas*).
- Control de caja, flujo de efectivo, cuentas por pagar/cobrar y reparto médico (*repasse médico*).
- Gestión de inventario de farmacia o insumos médicos.
- Integración DICOM/PACS directa con equipos de ultrasonido (en el MVP las imágenes/PDF se adjuntan manualmente al *laudo*).

**Preparación arquitectónica (ganchos limpios):** Aunque el módulo financiero está fuera de alcance, el modelo de datos mantendrá identificadores estables y extensibles (`patient_id`, `appointment_id`, `encounter_id`, `professional_id`, `specialty_id`) y metadatos opcionales en la cita (como modalidad de atención) para acoplar un futuro módulo de facturación sin migraciones destructivas.

---

## 5. Glosario Bilingüe del Dominio (ES ↔ PT-BR)

Este glosario unifica el vocabulario entre la documentación (español) y la interfaz/operación real en Bahia (portugués brasileño).

| Término en PT-BR (UI / Operación) | Equivalente en Español | Definición en CuraDesk |
| :--- | :--- | :--- |
| **Prontuário (PEP)** | Historia Clínica Electrónica | Conjunto cronológico e inmutable de registros clínicos de un paciente. |
| **Prontuário Psicológico** | Historia Clínica Psicológica | Registro confidencial exclusivo de Psicología, segregado por norma CFP/CRP. |
| **Recepção / Secretária** | Recepción / Secretaría | Personal administrativo encargado de registro, agenda, check-in y enrutamiento. |
| **Cadastro de Paciente** | Registro / Ficha de Paciente | Datos demográficos y de contacto del paciente (alineados con CadSUS). |
| **Agendamento** | Cita / Turno programado | Reserva de horario de un paciente con un profesional. |
| **Encaixe** | Sobreturno / Cita de encaje | Atención agregada el mismo día fuera de la grilla estándar. |
| **Triagem / Sinais Vitais** | Triaje / Preconsulta | Toma inicial de signos vitales (presión, peso, temperatura) o prioridad antes de la consulta. |
| **Encaminhamento (Interno)** | Enrutamiento interno | Acción de la secretaría (o médico) de enviar al paciente a la fila activa de un profesional en tiempo real. |
| **Encaminhamento (Externo)** | Derivación / Referencia externa | Documento médico que refiere al paciente a otro servicio o especialista externo. |
| **Fila de Espera** | Cola / Lista de espera | Lista en tiempo real de pacientes presentes en clínica aguardando atención por profesional. |
| **Chamada** | Llamado a consultorio | Acción del profesional que cambia el estado del paciente a *Chamado* (previo a *Em Atendimento*). |
| **Anamnese** | Anamnesis | Entrevista clínica inicial sobre síntomas, antecedentes y motivo de consulta. |
| **Evolução Clínica** | Evolución clínica | Registro de cada encuentro asistencial (estructurado en SOAP). |
| **Adendo / Nota Complementar** | Adenda / Nota aclaratoria | Registro anexo posterior a la finalización de una evolución para rectificar o complementar sin alterar el original. |
| **Atestado Médico** | Certificado médico / Baja | Documento legal que acredita incapacidad laboral/escolar por motivos de salud. |
| **Declaração de Comparecimento** | Constancia de asistencia | Comprobante administrativo de que el paciente acudió a la clínica (sin diagnóstico). |
| **Receituário** | Receta médica | Prescripción de medicamentos (*Simples* o *Controle Especial*). |
| **Laudo** | Informe diagnóstico | Documento técnico con hallazgos y conclusión de un examen (ej. *Laudo de Ultrassonografia*). |
| **Pedido de Exames** | Orden de estudios / exámenes | Solicitud médica de pruebas de laboratorio o imagen. |
| **Nome Social** | Nombre social | Nombre por el cual la persona trans/travesti se identifica y debe ser llamada obligatoriamente. |
| **CPF** | Identificación fiscal personal | *Cadastro de Pessoas Físicas* (11 dígitos), identificador civil principal en Brasil. |
| **CNS** | Tarjeta Nacional de Salud | *Cartão Nacional de Saúde* (15 dígitos), identificador del paciente en el SUS. |
| **CID-10** | CIE-10 | *Classificação Internacional de Doenças* (10ª revisión) para codificación diagnóstica. |
| **CIAP-2** | CIAP-2 | *Classificação Internacional de Atenção Primária* (2ª edición), estándar de e-SUS APS. |
| **CBO** | Clasificación de Ocupaciones | *Classificação Brasileira de Ocupações* (6 dígitos) que codifica la especialidad profesional. |
| **CNES** | Registro Nacional de Establecimientos | *Cadastro Nacional de Estabelecimentos de Saúde* (7 dígitos) que identifica la clínica ante el Ministerio de Salud. |
| **CRM / RQE** | Matrícula médica / Especialidad | Registro ante el *Conselho Regional de Medicina* (ej. `CRM-BA`) y *Registro de Qualificação de Especialista*. |
| **CRP** | Matrícula de psicología | Registro ante el *Conselho Regional de Psicologia* (en Bahia: `CRP-03`). |
| **Convênio** | Seguro médico / Obra social | Plan de salud privado (fuera de alcance en el MVP). |
