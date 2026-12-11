# 04 — Casos de Uso y Flujos Clínicos

> **Proyecto:** CuraDesk (Bahia, Brasil)  
> **Alcance MVP:** Operación integral sin módulo de pagos/facturación. El foco central es un encaminhamento ágil desde la recepción hacia el profesional correspondiente y la captura clínica completa alineada a estándares brasileños (e-SUS APS, SOAP, CID-10/CIAP-2, CFM, CRP, LGPD).

---

## 1. Catálogo de Casos de Uso

### 1.1 Módulo de Pacientes y Cadastro (e-SUS APS)

| ID | Caso de Uso | Actor(es) | Descripción y Reglas Clave |
| :--- | :--- | :--- | :--- |
| **UC-01** | **Búsqueda rápida de paciente** | `SECRETARIA`, `MEDICO`, `PSICOLOGO` | Búsqueda instantánea (< 300ms) por **CPF**, **CNS (Cartão Nacional de Saúde)**, **Nome Completo**, **Nome Social**, **Telefone** o **Data de Nascimento**. Ignora acentos y formatos de puntuación en CPF/teléfono. |
| **UC-02** | **Cadastro de nuevo paciente (e-SUS)** | `SECRETARIA` | Captura datos mínimos obligatorios (Nome, Data de Nascimento, Sexo/Identidade de Gênero, Telefone, CPF o CNS) y campos e-SUS APS (Nome Social, Nome da Mãe, Raça/Cor, Nacionalidade, Endereço con CEP automático vía ViaCEP, Contato de Emergência). **Prevención de duplicados:** valida dígito verificador de CPF/CNS (bloquea duplicado exacto) y alerta ante homónimos (mismo nombre + fecha de nacimiento). |
| **UC-03** | **Cadastro de menor de edad o incapaz** | `SECRETARIA` | Si el paciente tiene `< 18 anos` (o está marcado como `Incapaz`), exige registrar **Responsável Legal** (Nome, CPF, Parentesco, Telefone). Permite vincular un responsable ya existente en la base como paciente o contacto. |
| **UC-04** | **Actualización de datos y Consentimiento LGPD** | `SECRETARIA` | Permite actualizar teléfono, dirección y registrar aceptación del *Termo de Ciência / Privacidade LGPD* (fecha, versión del termo, canal de contacto autorizado como WhatsApp para recordatorios). |

---

### 1.2 Módulo de Agenda y Programación

| ID | Caso de Uso | Actor(es) | Descripción y Reglas Clave |
| :--- | :--- | :--- | :--- |
| **UC-05** | **Configurar grade de horários** | `ADMIN` | Define días/turnos de atención por profesional, especialidad, consultorio predeterminado y **duración estándar por especialidad** (ej.: Clínica Geral `30 min`, Psicologia `50 min`, Alergologia `40 min`, Ultrassonografia `20 min`). |
| **UC-06** | **Agendar consulta / exame** | `SECRETARIA` | Selecciona paciente, especialidad, profesional, tipo de atención (`Primeira Vez`, `Retorno`, `Procedimento/Exame`) y horario disponible. Valida conflictos de agenda del médico y del paciente (evita agendar al mismo paciente en dos consultorios a la misma hora). |
| **UC-07** | **Registrar Encaixe (Walk-in / Urgencia)** | `SECRETARIA` | Permite insertar un paciente sin cita previa en el día actual (en un hueco libre o marcado como `Encaixe` fuera de la grade), con campo de motivo obligatorio. Muestra advertencia visual si excede el límite de encaixes configurado para el profesional. |
| **UC-08** | **Reagendar, Cancelar o marcar Faltou** | `SECRETARIA` | **Reagendar:** mueve la cita conservando historial del cambio. **Cancelar:** pasa a `CANCELADO` con motivo (ej. *Solicitação do paciente*, *Ausência do profissional*). **Faltou:** tras tolerancia configurable (ej. 15–30 min), marca `FALTOU` liberando el slot visualmente. |
| **UC-09** | **Bloqueo de agenda y feriados** | `ADMIN`, `SECRETARIA` | Bloquea franjas horarias o días completos (feriados nacionales y de Bahia/municipio, vacaciones, congresos). Si ya existen citas en ese rango, genera lista de pacientes afectados para reagendamiento. |

---

### 1.3 Módulo de Recepción, Fila de Espera y Encaminhamento

| ID | Caso de Uso | Actor(es) | Descripción y Reglas Clave |
| :--- | :--- | :--- | :--- |
| **UC-10** | **Check-in en recepción** | `SECRETARIA` | Al llegar el paciente, la secretaría confirma identidad (CPF/Fecha de nacimiento), verifica si faltan datos e-SUS obligatorios y realiza el **Check-in**. La visita pasa de `AGENDADO` a `AGUARDANDO` e inicia el cronómetro de espera. |
| **UC-11** | **Aplicar bandera de Prioridad Legal** | `SECRETARIA` | Permite marcar prioridades conforme a la legislación brasileña (Lei nº 10.048/2000, Estatuto do Idoso 10.741/2003, Lei nº 13.466/2017): **Superprioridade (80+ anos)** *(sugerida automáticamente por fecha de nacimiento)*, **Idoso (60+)** *(automática)*, **Gestante**, **Lactante**, **PCD**, **TEA (Autismo)** o **Urgência Clínica**. Reordena y destaca visualmente al paciente en la fila. |
| **UC-12** | **Pré-triagem / Sinais Vitais (Opcional)** | `SECRETARIA` | Si la clínica utiliza toma previa de signos vitales en recepción/enfermería, registra PA, FC, Temp, SpO2, Peso y Altura (con cálculo automático de IMC). Los datos pasan directamente al prontuário de la visita. |
| **UC-13** | **Encaminhar a profesional y consultorio** | `SECRETARIA` | Asigna el paciente en estado `AGUARDANDO` al profesional correspondiente y al **Consultório** activo (ej. *Consultório 02 — Dra. Ana*). El profesional recibe notificación en tiempo real en su *"Minha Fila Hoje"*. |
| **UC-14** | **Reencaminhar paciente** | `SECRETARIA` | Si el médico se retrasa, se indispone o hubo error de asignación, la secretaría puede reencaminhar al paciente a otro profesional/consultorio (registrando motivo). El registro registra la transición `REENCAMINHADO` y retorna a `AGUARDANDO` en la fila del nuevo profesional. |
| **UC-15** | **Visita Multi-Cita en el mismo día** | `SECRETARIA`, `MEDICO` | Un paciente con dos procedimientos el mismo día (ej. *Clínica Geral* a las 09:00 + *Ultrassonografia* a las 10:00) realiza un solo check-in inicial. Al finalizar la primera atención, la secretaría recibe alerta automática (*"Próximo atendimento hoje: Ultrassonografia"*) para encaminharlo a la sala de ultrassom sin perder trazabilidad. |

---

### 1.4 Módulo de Atención Clínica y Post-Consulta

| ID | Caso de Uso | Actor(es) | Descripción y Reglas Clave |
| :--- | :--- | :--- | :--- |
| **UC-16** | **Atención de Clínica Geral** | `MEDICO` | Llamado del paciente, revisión de historial y banner de alergias, registro SOAP, sinais vitais, antecedentes, medicamentos em uso, codificación **CID-10 / CIAP-2**, emisión de receita/atestado/pedido de exames y finalización. |
| **UC-17** | **Atención de Psicologia** | `PSICOLOGO` | Llamado del paciente, acceso exclusivo al Prontuário Psicológico, anamnese psicológica, evolução de sessão sigilosa, plano terapêutico, control de frecuencia y emisión de documentos psicológicos (CFP). |
| **UC-18** | **Atención de Alergologia / Imunologia** | `MEDICO` | Histórico de alergias y gatilhos, registro estructurado de **Prick Test**, control de protocolo de **Imunoterapia / Vacinas** (lote, concentración, dosis, fecha, tiempo de observación post-aplicación) y generación de **Plano de Ação de Anafilaxia**. |
| **UC-19** | **Atención de Ultrassonografia** | `MEDICO` | Registro de indicación clínica y médico solicitante, selección de equipamiento/sonda y template anatómico de laudo, captura de achados, adjunto de imágenes/PDFs, firma del laudo y liberación opcional para entrega en recepción. |
| **UC-20** | **Registrar Adendo / Retificação** | `MEDICO`, `PSICOLOGO` | Agrega una nota complementaria fechada y firmada a una atención ya en estado `FINALIZADO`, sin alterar el texto original. |
| **UC-21** | **Emisión e impresión de documentos** | `MEDICO`, `PSICOLOGO` | Genera PDFs con membrete de Clínica Chang, datos del paciente, identificación del profesional (Nome, CRM/CRP, Especialidade) y código de verificación/QR interno para Receita, Atestado, Pedido de Exames, Laudo de Ultrassom y Declaração Psicológica. |
| **UC-22** | **Encaminhamento Interno entre especialidades** | `MEDICO`, `PSICOLOGO`, `SECRETARIA` | Durante la consulta, el profesional crea un pedido de *Encaminhamento Interno* hacia otra especialidad de la clínica (ej. Clínica Geral → Alergologia o Ultrassonografia). Aparece en el panel de pendientes de recepción para agendar o encaixar ese mismo día. |
| **UC-23** | **Sugestão de Retorno** | `MEDICO`, `PSICOLOGO`, `SECRETARIA` | Al finalizar la atención, el profesional puede indicar *"Retorno em 15 / 30 / 60 dias"* o una fecha sugerida. Al salir del consultorio, la secretaría ve el aviso listo para agendar el retorno en 1 clic. |
| **UC-24** | **Auditoría y Reportes Operativos** | `ADMIN` | Consulta de indicadores de flujo (tiempo medio de espera, duración media por especialidad, tasa de `Faltou`, encaixes del mes) y exportación de logs de auditoría de acceso. |

---

## 2. Máquina de Estados del Ciclo de Vida de la Visita

Toda cita o visita en CuraDesk sigue una máquina de estados estricta y auditable:

```mermaid
stateDiagram-v2
    [*] --> AGENDADO : UC-06 Agendar cita
    [*] --> AGUARDANDO : UC-07 Encaixe directo (Walk-in)

    AGENDADO --> AGUARDANDO : UC-10 Check-in en Recepción
    AGENDADO --> CANCELADO : UC-08 Cancelación previa
    AGENDADO --> FALTOU : UC-08 No se presentó (No-show)

    AGUARDANDO --> CHAMADO : Profesional presiona "Chamar Paciente"
    AGUARDANDO --> REENCAMINHADO : UC-14 Reasignar médico/consultorio
    AGUARDANDO --> CANCELADO : Paciente desiste antes de entrar

    REENCAMINHADO --> AGUARDANDO : Ingresa a la fila del nuevo profesional

    CHAMADO --> EM_ATENDIMENTO : Profesional inicia atención (paciente entró)
    CHAMADO --> AGUARDANDO : Paciente no respondió al llamado (re-enfila)
    CHAMADO --> FALTOU : Ausente tras múltiples llamados

    EM_ATENDIMENTO --> FINALIZADO : Profesional firma/finaliza prontuário
    EM_ATENDIMENTO --> AGUARDANDO : Pausa interna (ej. espera aplicación/examen)

    FINALIZADO --> [*]
    CANCELADO --> [*]
    FALTOU --> [*]
```

### 2.1 Tabla de Transiciones y Efectos del Sistema

| Estado Origen | Estado Destino | Actor Permitido | Timestamps / Efectos Secundarios |
| :--- | :--- | :--- | :--- |
| `AGENDADO` | `AGUARDANDO` | `SECRETARIA` | Registra `checked_in_at`; inicia cronómetro de espera; notifica a la fila del profesional asignado (**SSE**). La pré-triagem / sinais vitais (`UC-12`) es una captura opcional dentro de `AGUARDANDO`. |
| `AGUARDANDO` | `REENCAMINHADO` → `AGUARDANDO` | `SECRETARIA` | Registra motivo, profesional anterior y nuevo; remueve de fila A y notifica a fila B. |
| `AGUARDANDO` | `CHAMADO` | `MEDICO`, `PSICOLOGO` | Registra `chamado_em`; dispara evento a recepción y al Painel de Chamada (TV, Fase 2); incrementa contador de llamados. |
| `CHAMADO` | `EM_ATENDIMENTO` | `MEDICO`, `PSICOLOGO` | Registra `inicio_atendimento_em`; detiene cronómetro de espera; abre/crea borrador (`RASCUNHO`) del prontuário. |
| `CHAMADO` | `AGUARDANDO` | `MEDICO`, `PSICOLOGO`, `SECRETARIA` | Paciente no escuchó o salió momentáneamente; vuelve a sala de espera manteniendo su prioridad. |
| `EM_ATENDIMENTO` | `FINALIZADO` | `MEDICO`, `PSICOLOGO` | Registra `fim_atendimento_em`; bloquea edición del prontuário (solo adendos); envía a recepción alertas de *Retorno*, *Encaminhamento Interno* o *Próxima Cita del Día*. |
| `AGENDADO` / `AGUARDANDO` | `CANCELADO` | `SECRETARIA` | Registra `cancelado_em` y motivo; libera horario en agenda. |
| `AGENDADO` / `CHAMADO` | `FALTOU` | `SECRETARIA`, `MEDICO`, `PSICOLOGO` | Registra `faltou_em`; contabiliza en estadísticas de ausentismo. |

> **Correspondencia con enums de Base de Datos / API (`06` y `07`):** En `appointments.status`, `AGENDADO` corresponde a `SCHEDULED`/`CONFIRMED` (y `CHECKED_IN` tras el check-in). En `encounters.status`, los estados de la fila se mapean 1:1 en inglés: `AGUARDANDO` = `WAITING`, `CHAMADO` = `CALLED`, `EM_ATENDIMENTO` = `IN_PROGRESS`, `FINALIZADO` = `FINISHED`, `CANCELADO` = `CANCELLED`, `FALTOU` = `NO_SHOW`. `REENCAMINHADO` es una transición/evento (`ENCOUNTER_REASSIGNED`) que reasigna `professional_id`/`room_id` manteniendo `status = 'WAITING'`.

---

## 3. Flujo End-to-End: Recepción → Encaminhamento → Atención → Post-Consulta

```mermaid
sequenceDiagram
    actor Pac as Paciente
    actor Sec as Secretária (Recepção)
    participant Sys as CuraDesk (Tempo Real)
    actor Prof as Profissional (Médico / Psicólogo)

    Pac->>Sec: Llega a la clínica
    Sec->>Sys: UC-01 Busca paciente (CPF/Nome)
    alt Paciente nuevo
        Sec->>Sys: UC-02/03 Cadastro e-SUS + Responsável Legal
    end
    Sec->>Sys: UC-10/11/13 Check-in + Prioridade Legal + Encaminhar (Médico + Consultório)
    Sys-->>Prof: Notificación en "Minha Fila Hoje" (badge + sonido discreto)
    
    Prof->>Sys: Clic en "Chamar Paciente" (AGUARDANDO → CHAMADO)
    Sys-->>Sec: Actualiza estado en Painel de Sala de Espera
    Pac->>Prof: Ingresa al consultorio
    
    Prof->>Sys: Inicia atendimento (CHAMADO → EM_ATENDIMENTO)
    Note over Prof,Sys: Revisa Banner de Alergias + Histórico<br/>Completa SOAP / Formulario de Especialidad<br/>Emite Receita / Atestado / Laudo
    Prof->>Sys: Finaliza atendimento + Sugestão de Retorno / Encaminhamento Interno
    Sys-->>Sec: Alerta en Recepción: "Paciente finalizado (Retorno em 30d / Ultrassom hoje)"
    
    Pac->>Sec: Pasa por recepción al salir
    Sec->>Sys: Agenda retorno / entrega laudo liberado / encamina a 2ª cita
```

---

## 4. Flujos Clínicos Detallados por Especialidad

### 4.1 Clínica Geral (Medicina Geral)
Alineado al estándar **SOAP** y vocabulario **e-SUS APS**:
1. **Contexto rápido (Panel superior fijo):** Nombre, edad, sexo, **Alertas de Alergias** (rojo si hay alergias registradas), problemas activos crónicos y medicamentos en uso continuo.
2. **Sinais Vitais:** PA (sistólica/diastólica), FC, FR, Temperatura, SpO2, Glicemia capilar (opcional), Peso, Altura e **IMC calculado automáticamente**. Precarga valores de pre-triaje si la recepción los registró.
3. **Evolución SOAP:**
   - **S (Subjetivo):** Queixa principal, história da doença atual (HDA), sintomas reportados.
   - **O (Objetivo):** Exame físico geral e por sistemas, resultados de exames trazidos pelo paciente.
   - **A (Avaliação):** Hipóteses diagnósticas con buscador de **CID-10** y **CIAP-2** (múltiples códigos permitidos, marcando diagnóstico principal).
   - **P (Plano):** Conduta terapêutica, orientações, prescrição, pedidos de exames y encaminhamentos.
4. **Antecedentes y Lista de Problemas:** Antecedentes pessoais, familiares, cirurgias, hábitos (tabagismo, etilismo), alergias (medicamentosas, alimentares, ambientais con severidad) y lista viva de medicamentos em uso.
5. **Documentos de Salida:** Receita Médica (simples o de controle especial), Atestado Médico (con días de afastamento y opción de incluir/omitir CID-10 solo con autorización expresa del paciente), Pedido de Exames (SADT/particular).
6. **Resultados de laboratorio por analito (spec 04, D4; real):** al recibir el resultado de un pedido, el médico abre "Valores" en la bandeja del inicio o en la pestaña "Exames": el panel del exame (por ejemplo, el hemograma) llega con unidad y rango de referencia precargados, el foco en el primer valor y `Tab` de un analito al siguiente; `Enter` guarda. Un valor fuera del rango sale con ↑/↓ y el pedido queda como "Valores alterados" en la bandeja y en el resumen; uno más allá de un límite de pánico sale "Crítico" y el pedido "Valor crítico" (ticket 21). La unidad está al lado de cada campo; un valor poco habitual para esa unidad (por ejemplo, una glucemia de 15 que parece mmol/L) pide "Confirmar e salvar". Los valores entran en la pestaña "Evolução" (mini-gráfica, banda de referencia y tabla). Un hemograma de 5 analitos cuesta 6 acciones (`e2e/structured-data.spec.ts`). Solo el médico teclea valores; la secretaria registra la llegada del PDF. Rangos por defecto: **pendientes de validación clínica (Dra. Adalfa)**.

---

### 4.2 Psicologia
Alineado a las resoluciones **CFP nº 01/2009** (registro documental) y **CFP nº 06/2019** (documentos psicológicos):
1. **Entorno de Sigilo Reforzado:** Indicador visual permanente (*"Prontuário Psicológico — Acesso Restrito CRP"*). Sin acceso para otros roles.
2. **Anamnese Psicológica (Primera sesión / actualizable):** Queixa/demanda inicial, histórico familiar y social, histórico escolar/ocupacional, acompanhamento psiquiátrico ou uso de psicofármacos (declarado pelo paciente), rede de apoio, aspectos de risco.
3. **Evolução de Sessão Sigilosa:**
   - Número de sesión automático, modalidad (`Presencial` / `Online` si aplica en el futuro), asistencia/frecuencia.
   - Registro sucinto y técnico de la evolución clínica (síntesis de intervenciones, estado emocional observado, avances).
   - **Plano Terapêutico:** Objetivos terapéuticos, frecuencia recomendada (`Semanal`, `Quinzenal`, `Mensal`), revisiones periódicas.
4. **Documentos Psicológicos:**
   - **Declaração:** Comprueba comparecencia (fecha y horario), sin contenido clínico.
   - **Atestado Psicológico / Relatório / Laudo Psicológico:** Templates estructurados con los campos obligatorios del CFP (Identificación, Descrição da demanda, Procedimento, Análise, Conclusão) y firma con número de **CRP**.

---

### 4.3 Alergologia e Imunologia
Extiende la base médica con módulos específicos de alta relevancia para seguridad del paciente:
1. **Perfil Alérgico Estructurado:**
   - Clasificación por tipo: *Medicamentos*, *Alimentos*, *Aeroalérgenos (ácaros, pólen, fungos, epitélios)*, *Himenópteros (abelha, vespa, formiga)*, *Látex / Contato*.
   - Para cada alérgeno: gatilhos, tipo de reacción (urticaria, angioedema, rinite, asma, anafilaxia), severidad (`Leve`, `Moderada`, `Grave / Anafilaxia`) y estado (`Confirmada`, `Suspeita`, `Descartada`). **Real (spec 04, D7):** `Confirmada` y `Suspeita` (`patient_allergies.verification`) y la categoría `Insetos (himenópteros)`; `Descartada` sigue sin implementar.
   - *Sincronización automática:* Toda alergia confirmada o sospechada alimenta de inmediato el **Banner de Alergias** visible en todas las especialidades médicas de la clínica.
2. **Testes Cutâneos (Prick Test / Puntura):**
   - Selección de batería/panel (ej. *Aeroalérgenos Padrão*, *Alimentos*, *Personalizado*).
   - Registro obligatorio de **Controle Positivo (Histamina)** y **Controle Negativo (Solução Salina)** en milímetros.
   - Tabla de resultados por alérgeno: diámetro de **Pápula (mm)**, **Eritema (mm)**, interpretación (`Positivo` / `Negativo` / `Duvidoso`) y observaciones (ej. verificación de suspensión previa de anti-histamínicos).
   - **Real (spec 04, D7, prick 2.0):** paneles `Aeroalérgenos padrão`, `Alimentos` y `Personalizado`; firmar con resultados exige ambos controles (422); la interpretación se calcula (positivo con pápula ≥ 3 mm sobre el control negativo; con histamina no reactiva, < 3 mm sobre la salina, un negativo se lee "não interpretável"; salina ≥ 3 mm avisa de dermografismo) y cada pápula medida pasa a `observations` (`PRICK_WHEAL_MM`). Umbral, validez de los controles, paneles y avisos de antihistamínicos: **pendientes de validación clínica (Dra. Adalfa)**.
3. **Protocolo de Imunoterapia / Vacinas Alergênicas:**
   - Ficha longitudinal del tratamiento: alérgeno(s), fabricante/lote, fase (`Indução` / `Manutenção`), concentración/frasco, esquema de dosis (ml) e intervalo previsto.
   - Registro de cada aplicación: fecha/hora, dosis aplicada, brazo/sitio, **temporizador/registro de observación post-aplicación (mínimo 30 minutos)** y registro de reacción local o sistémica.
   - Cálculo automático de la fecha estimada de la próxima dosis.
   - **Real (spec 04, D7, OD8):** la aplica el **médico** (no hay rol de enfermería) durante su atendimento; la dosis abre 30 minutos de observación que siguen en el inicio del médico ("Imunoterapia em observação") después de cerrar la consulta, hasta registrar la reacción (`Sem reação` en un clic, local o sistémica); después, en una consulta abierta del paciente, puede añadir una única reacción tardía local o sistémica ("Registrar reação tardia", ticket 21). El cierre en un clic avisa sin bloquear y propone el retorno en la fecha de la próxima dosis. Esquema, intervalo y 30 minutos: **pendientes de validación clínica (Dra. Adalfa)**.
4. **Plano de Ação de Anafilaxia:**
   - Documento estructurado e imprimible para el paciente/familia (y colegio en menores): lista de alérgenos a evitar, señales de alerta leves vs graves, medicación de rescate (ej. Adrenalina autoinjetável / anti-histamínico / corticoide según prescripción médica) y números de emergencia (SAMU 192).
   - **Real (spec 04, ticket 13):** documento PDF `ANAPHYLAXIS_ACTION_PLAN` emitido desde el atendimento de Alergologia; su contenido está **pendiente de validación clínica (Dra. Adalfa)**.

---

### 4.4 Ultrassonografia
Flujo orientado a agilidad diagnóstica y entrega estructurada de resultados:
1. **Datos de Solicitud y Examen:**
   - Indicação clínica, Médico solicitante (externo con nombre/CRM o interno vinculado a un `Encaminhamento Interno`), tipo de examen (ej. *Abdome Total*, *Obstétrico*, *Tireoide*, *Pélvico*, *Partes Moles*, *Doppler*).
   - Equipamiento y sonda/transdutor utilizado (ej. *Convexo 3.5 MHz*, *Linear 7.5–12 MHz*, *Endocavitário*).
2. **Laudo Estructurado por Tipo de Exame (spec 04, D8; [ADR 0005](./adr/0005-formularios-clinicos-y-tipos-de-exame-de-usg-como-definiciones-versionadas.md)):**
   - Cada tipo de exame es una **definición de datos versionada**. Un motor genérico la pinta: no hay código propio por tipo. Catálogo actual: Abdome Total y Superior, Rins e Vias Urinárias, Pélvico transabdominal y transvaginal, Próstata (abdominal y transretal), Bolsa Escrotal, Partes Moles, Cervical, Tireoide (TI-RADS), Mamas (BI-RADS), Anexos/Ovários (O-RADS US), Obstétrico de 1º trimestre, de 2º/3º trimestre y morfológico, y Doppler venoso y arterial de miembros inferiores y de carótidas y vertebrales.
   - Además de regiones y mediciones, una definición puede declarar **campos codificados** (respuesta cerrada por segmento y lado: perviedad, compresibilidad, reflujo, morfología de la onda; se proyectan como observación codificada), **campos de fecha** (DUM y fecha del examen: el obstétrico muestra la IG por la DUM junto a la IG por biometría) y **reglas de umbral** que proponen la categoría de una clasificación (grado de estenosis carotídea por los criterios SRU 2003), que el médico confirma o cambia.
   - El médico elige el **tipo de exame** y el laudo trae cada región con su **frase normal**; las **frases alternativas** se insertan con un clic y el texto sigue libre. El obstétrico solo se ofrece/acepta para pacientes de sexo feminino (422 en otro caso).
   - **Mediciones** con unidad y rango plausible (por ejemplo, dimensiones de los lobos tireoideos, longitud renal, biometría fetal), repetibles por ítem (nódulo, feto). Lo **calculado** (volumen por elipsoide, ILA, IG y peso fetal por Hadlock) se muestra al teclear y nunca se guarda como dato propio.
   - **Clasificaciones** por datos (`categorical` o por puntos, p. ej. TI-RADS), con la **categoría propuesta** editable por el médico, más la **Impressão Diagnóstica**.
   - Las **plantillas personales** de laudo (spec 03) que declaran el tipo de exame se aplican encima de la definición (regiones e impresión).
   - Al firmar, cada medición se proyecta a `observations` (evolución del paciente). "Importar do laudo" lleva regiones, valores, calculados y categorías al PDF del laudo.
   - Frases, rangos, factor del elipsoide y criterios: **pendientes de validación clínica (Dra. Adalfa)**.
3. **Adjunto de Imágenes y PDFs:**
   - Carga de imágenes capturadas del equipo de ultrassom (JPG/PNG) o informes auxiliares (PDF), con ordenamiento y pie de foto opcional para incluir en el laudo final.
4. **Firma y Entrega del Laudo:**
   - Al firmar (`FINALIZADO`), el médico genera el PDF oficial del Laudo.
   - **Bandera de entrega:** Puede marcar *"Liberado para entrega na recepção"* para que la secretaría imprima o entregue el PDF al paciente al salir.
   - Si el examen fue solicitado por otro médico de Clínica Chang, el laudo aparece automáticamente en el historial del paciente y notifica al médico solicitante.

---

## 5. Flujo de Visita Combinada (Ejemplo: Consulta + Ultrassom el Mismo Día)

1. La secretaría agenda al paciente dos slots vinculados al mismo día (ej. `09:00 Clínica Geral` y `09:45 Ultrassonografia`), o bien el médico de Clínica Geral genera un **Encaminhamento Interno** urgente para Ultrassom durante la consulta.
2. El paciente hace **un único check-in** en recepción.
3. Finalizada la Clínica Geral (`FINALIZADO`), el sistema muestra una notificación en el panel de la secretaría: *"João Silva finalizou Clínica Geral — Possui Ultrassonografia pendente hoje"*.
4. La secretaría confirma disponibilidad de la sala de Ultrassom y hace clic en **Encaminhar para Ultrassonografia** (1 clic).
5. El paciente ingresa a la fila del médico ultrassonografista conservando su registro del día y sus alertas clínicas.
6. Una vez firmado el laudo de Ultrassonografia, si el paciente requiere reevaluación el mismo día con Clínica Geral, se puede abrir una reconsulta rápida vinculada al episodio del día.
