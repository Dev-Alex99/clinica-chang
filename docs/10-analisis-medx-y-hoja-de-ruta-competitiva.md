# 10 — Análisis Competitivo: MedX (`medx.med.br`) vs. Clínica Chang y Hoja de Ruta Competitiva (Fases 7–12)

> **Proyecto:** Clínica Chang (`https://clinicachang.cloud`, Pau Brasil / Bahia, Brasil)
> **Línea base evaluada:** `clinica-chang@2130c54` (Fase 6 completada — *Complete Clinic Suite*, 211/211 tests aprobados)
> **Competidor analizado:** **MEDX Care** (`medx.med.br`, MEDX Tecnologia S/A)
> **Propósito:** Contrastar objetivamente las capacidades actuales de Clínica Chang frente a uno de los referentes comerciales del mercado brasileño de PEP/gestión clínica, identificar nuestra cuña competitiva (*competitive wedge*) y trazar una hoja de ruta ejecutable de **Fases 7 a 12** con visión clínica, operativa y potencial SaaS para clínicas de Bahía.

---

## Sección 1 — Perfil de MedX y Ventaja Competitiva de Clínica Chang

### 1.1 Qué es MEDX Care (`medx.med.br`) y qué hace bien

**MEDX Care** (evolución comercial de MEDX Tecnologia S/A) es una plataforma SaaS brasileña en la nube orientada a consultorios y clínicas médicas, con posicionamiento fuerte en **IA clínica**, **automatización vía WhatsApp** y **gestión integral**.

**Principales fortalezas actuales de MedX:**
- **IA Clínica nativa:** Asistente conversacional en el prontuario (*R1*) para resumir historiales, analizar exámenes fuera de referencia y transcribir/estructurar consultas automáticamente a partir de audio (*Evolução Inteligente*).
- **Secretaria Virtual IA en WhatsApp (24/7):** Integración con **Meta WhatsApp Cloud API** para responder dudas frecuentes, realizar pre-registros, agendar consultas en tiempo real y recibir fotos/PDFs de exámenes adjuntándolos al prontuario.
- **Suite administrativa y operativa madura:** Emisión integrada de **NFS-e**, control de **estoque** por lote/validez (con soporte para procedimientos inyectables y biometría FaceID), comisiones médicas, DRE y campañas de marketing/NPS.
- **Telemedicina y prescripción digital integradas:** Videoconsulta nativa sin instalación externa, prescripción digital con validez nacional (ICP-Brasil) y cotización integrada de fórmulas magistrales con farmacias asociadas.
- **Ecosistema de integraciones en planes altos:** API REST v1 y soporte MCP (*Model Context Protocol*) en el plan Enterprise.

### 1.2 Modelo de precios y puntos de fricción de MedX (Nuestra cuña competitiva)

La estructura comercial de MEDX Care opera bajo **contratos anuales** con límites estrictos por usuarios, volumen de mensajes de WhatsApp y cuotas de IA:

| Plan MEDX Care | Precio Mensual (Contrato Anual) | Costo Anual | Límites y Condiciones Clave |
| :--- | :---: | :---: | :--- |
| **Starter** | R$ 250 / mês | R$ 3.000 | Hasta 3 usuarios, 15.000 pacientes. **Sin** financiero completo ni estoque ni WhatsApp oficial. |
| **Business** *(Más popular)* | R$ 350 / mês | R$ 4.200 | Hasta 7 usuarios, 50.000 pacientes, financiero + estoque, 300 msgs/mês WhatsApp Cloud API. |
| **Enterprise** | R$ 550 / mês | R$ 6.600 | Hasta 25 usuarios (costo extra por usuario adicional), 600 msgs/mês WhatsApp, 200 consultas/mês IA, API. |
| **Performance** | R$ 1.715 / mês | R$ 20.580 | Usuarios ilimitados + consultoría de procesos con IA a medida. |

**Puntos de fricción reales detectados en el mercado y reseñas de usuarios:**
1. **Costo recurrente y penalización por crecer:** Una clínica multidisciplinaria de 8–10 personas (ej. 2 secretarias + 6–8 profesionales) queda fuera del plan *Business* (límite 7 usuarios) y debe saltar a *Enterprise* (**R$ 6.600/año**, más excedentes de WhatsApp e IA). En 3 años, son **R$ 19.800+** sin ser dueña de la plataforma ni del flujo.
2. **Experiencia móvil frágil (App Store ~2,3 / 5 estrellas):** Usuarios reportan en la App Store brasileña bloqueos con pantalla negra al emitir prescripciones, fricciones con la firma digital **VidaaS (CFM)**, recortes de funciones móviles en actualizaciones (imposibilidad de descargar PDFs o adjuntar fotos desde el celular) y mala adaptación web en iPads.
3. **Plantillas genéricas y sobre-complejidad operativa:** Al estar diseñado para decenas de especialidades simultáneamente (con fuerte sesgo hacia estética/inyectables), la interfaz carga menús y configuraciones que ralentizan el día a día de clínicas ambulatorias de **Clínica Geral, Alergologia, Ultrassonografia y Psicologia**.
4. **Sin aislamiento criptográfico dedicado para Psicologia (CRP-03):** Los SaaS médicos generalistas suelen gestionar permisos de psicología mediante simples flags de RBAC, sin segregación física de tabla ni cifrado autenticado por registro que blinde el prontuario psicológico incluso frente a administradores de TI.
5. **Sin flujo de recepción en tiempo real con TV de sala de espera nativa:** No ofrece emparejamiento *zero-login* de TV en sala de espera sincronizado con una cola legal de prioridades (Lei nº 10.048/2000).

### 1.3 Dónde Clínica Chang (`@2130c54`) YA gana hoy

En producción en `https://clinicachang.cloud` (con 211/211 pruebas automatizadas y despliegue Docker propio), **Clínica Chang ya supera a MedX en 7 dimensiones críticas para la operación diaria en Bahía:**

| Dimensión | Ventaja Real de Clínica Chang Hoy |
| :--- | :--- |
| **1. Velocidad y ergonomía clínica (`Operate` UX)** | Stack moderno **Next.js 15 + React + PostgreSQL** sin carga heredada; autoguardado SOAP, dictado por voz, calculadoras clínicas y atajos diseñados para consulta ágil. |
| **2. Fila de espera y enrutamiento SSE en tiempo real** | Motor **PostgreSQL `LISTEN/NOTIFY` + SSE** con bloqueo optimista (`version`), múltiples secretarias simultáneas y ordenamiento automático por prioridad legal brasileña (*Normal*, *Prioritário 60+/Gestante/PCD/TEA*, *Superprioritário 80+*, *Urgência*). |
| **3. Aislamiento estricto de Psicologia (CRP-03 / CFP 06/2019)** | Tabla físicamente separada (`psychology_records`), **cifrado AES-256-GCM**, validación obligatoria de rol `PSYCHOLOGIST` + `CRP` activo, y exclusión garantizada de `ADMIN`, `SECRETARY`, otros médicos e incluso de la exportación LGPD Art. 18 general. |
| **4. Cero tarifas SaaS por asiento (*Zero per-seat*)** | Infraestructura propia en **Coolify/Hostinger** (~R$ 50–100/mês totales) con usuarios, pacientes y salas ilimitados: **ahorro superior al 85% frente a MedX Enterprise** en 3 años. |
| **5. Painel TV de Sala de Espera con emparejamiento por código** | `/painel` en modo pantalla completa *zero-login* mediante código de vinculación (`cc_tv_device`), sonido de timbre + síntesis de voz `pt-BR` (*Chamar Paciente*), ideal para recepción real en Bahía. |
| **6. Cumplimiento documental brasileño embebido** | PDFs nativos conforme a **CFM 2.381/2024**, **CFM 2.235/2019**, **CFP 06/2019**, **ANVISA RDC 471/2021** (detección automática de 24 antimicrobianos para impresión en **2 vías** obligatorias) y **632 códigos CID-10/CIAP-2** offline-ready. |
| **7. Especialización real en Alergologia y Ultrassonografia** | Módulo nativo de **Prick Test** (pápula/eritema + controles histamina/salina) + ciclo de **Imunoterapia**, y editor de **Laudo de Ultrassonografia** con galería de imágenes y plantillas anatómicas en `pt-BR`. |

---

## Sección 2 — Matriz Comparativa Completa (MedX vs. Clínica Chang Hoy)

> **Leyenda:** `✅ Nativo` (disponible en producción) · `🟡 Parcial` (soporte básico o vía flujo manual) · `❌ Ausente` (planificado en Fases 7–12) · `🏆 Ventaja Chang` · `🔵 Ventaja MedX`

### 2.1 Agenda, Recepción & Autoagendamento

| # | Funcionalidad | MEDX Care | Clínica Chang (`@2130c54`) | Brecha / Ventaja |
| :-: | :--- | :---: | :---: | :--- |
| 1 | Cadastro de pacientes estándar e-SUS APS / CadSUS (CPF, CNS, Nome Social, Raça/Cor) | 🟡 Parcial | ✅ Nativo | 🏆 Ventaja Chang |
| 2 | Autocompletado de endereço por CEP (ViaCEP) | ✅ Nativo | ✅ Nativo | Empate |
| 3 | Pre-registro del paciente vía enlace público antes de llegar | ✅ Nativo (WhatsApp IA) | ✅ Nativo (Link pré-cadastro) | Empate |
| 4 | Agenda visual multi-profesional (`Grade do Dia`, `Semana`, `Lista`) + configuración de horarios | ✅ Nativo | ✅ Nativo | Empate |
| 5 | Agendamento de retorno en 1 clic desde la consulta + resolución de encaminamientos | 🟡 Parcial | ✅ Nativo (`QuickScheduleModal`) | 🏆 Ventaja Chang |
| 6 | Cola de espera y enrutamiento en tiempo real (SSE) con prioridades legales (Lei 10.048/2000) | 🟡 Parcial | ✅ Nativo (`LISTEN/NOTIFY`) | 🏆 Ventaja Chang |
| 7 | Painel TV en sala de espera con emparejamiento por código (*zero-login*) y voz `pt-BR` | ❌ Ausente | ✅ Nativo (`/painel`) | 🏆 Ventaja Chang |
| 8 | Bloqueios de agenda, feriados locales/nacionales y vacaciones por profesional | ✅ Nativo | ❌ Ausente | 🔵 Ventaja MedX → **Fase 8** |
| 9 | Autoagendamento online público 24h (`/agendar`) para pacientes | ✅ Nativo | ❌ Ausente | 🔵 Ventaja MedX → **Fase 8** |
| 10 | Lista de Espera Inteligente con aviso automático al liberarse un cupo | 🟡 Parcial | ❌ Ausente | Oportunidad → **Fase 8** |

### 2.2 Prontuário Eletrônico (PEP) & Inteligencia Clínica

| # | Funcionalidad | MEDX Care | Clínica Chang (`@2130c54`) | Brecha / Ventaja |
| :-: | :--- | :---: | :---: | :--- |
| 11 | Evolución clínica estructurada **SOAP** con autoguardado y firma inmutable (`SHA-256` + trigger DB) | ✅ Nativo | ✅ Nativo | Empate |
| 12 | Adendos / Retificações inmutables post-firma (CFM) | ✅ Nativo | ✅ Nativo | Empate |
| 13 | Codificación **CID-10** y **CIAP-2** (632 códigos curados + autocompletado rápido) | ✅ Nativo (CID-10) | ✅ Nativo (481 CID-10 + 151 CIAP-2) | 🏆 Ventaja Chang |
| 14 | Módulos nativos de **Alergologia** (Prick Test + Imunoterapia) y **Ultrassonografia** (Laudos + galería) | 🟡 Plantillas genéricas | ✅ Nativo (JSONB tipado) | 🏆 Ventaja Chang |
| 15 | Aislamiento estricto de **Psicologia** (CRP-03, tabla separada, cifrado **AES-256-GCM**) | ❌ Solo RBAC estándar | ✅ Nativo | 🏆 Ventaja Chang |
| 16 | Seguimiento de pedidos y resultados de exámenes + inserción en 1 clic al SOAP | ✅ Nativo | ✅ Nativo (`exam_orders`) | Empate |
| 17 | Dictado por voz y calculadoras clínicas embebidas | ✅ Nativo (IA voz) | ✅ Nativo (Web Speech + calc.) | Empate |
| 18 | Asistente IA conversacional / transcripción automática de consulta (*Ambient Scribe*) | ✅ Nativo (R1, cuota/plan) | ❌ Ausente | 🔵 Ventaja MedX → *Evaluar Fase 7/9* |
| 19 | Construtor de Formulários / Anamneses personalizáveis por especialidad (sin código) | ✅ Nativo | 🟡 Plantillas de texto personales | 🔵 Ventaja MedX → **Fase 7** |
| 20 | Curvas de Crescimento OMS (pediatría: peso, estatura, IMC, Z-score) | 🟡 Parcial | ❌ Ausente | Oportunidad → **Fase 7** |
| 21 | Comparador visual de imágenes/laudos lado a lado (Ultrassom / lesiones Alergologia) | 🟡 Galería básica | 🟡 Galería de laudo | Oportunidad → **Fase 7** |

### 2.3 Prescrição Digital, Alertas & Documentos Legais

| # | Funcionalidad | MEDX Care | Clínica Chang (`@2130c54`) | Brecha / Ventaja |
| :-: | :--- | :---: | :---: | :--- |
| 22 | Catálogo brasileño de medicamentos, exámenes, alérgenos y condiciones con autocompletado | ✅ Nativo | ✅ Nativo (170 meds, 103 ex., 48 al., 46 cond.) | Empate |
| 23 | Receituário Antimicrobianos **ANVISA RDC 471/2021** en 2 vías automáticas | 🟡 Manual / Memed | ✅ Nativo (24 antimicrobianos marcados) | 🏆 Ventaja Chang |
| 24 | Atestado Médico (CID-10 opt-in explícito), Declaração de Comparecimento, Encaminhamento, Laudo | ✅ Nativo | ✅ Nativo (CFM 2.381/2024) | Empate |
| 25 | Revocación auditable de documentos emitidos + compartición segura protegida por CPF | 🟡 Parcial | ✅ Nativo | 🏆 Ventaja Chang |
| 26 | **Alertas automáticas de alergia cruzada e interacciones medicamentosas** en el Receituário | 🟡 Vía IA / Memed | ❌ Ausente (banner visual pasivo) | 🔵 Ventaja MedX → **Fase 7** |
| 27 | **Prescrição Digital con firma ICP-Brasil** (Memed o certificado A1/nube VidaaS/BirdID + QR ITI) | ✅ Nativo (con quejas móvil) | ❌ Ausente (PDF imprimible) | 🔵 Ventaja MedX → **Fase 7** |
| 28 | **Termos de Consentimento (TCLE)** con firma táctil del paciente en tablet/celular | ✅ Nativo | ❌ Ausente | 🔵 Ventaja MedX → **Fase 7** |
| 29 | Cotización directa de fórmulas magistrales con farmacias asociadas | ✅ Nativo | ❌ Ausente | 🔵 Ventaja MedX *(baja prioridad)* |

### 2.4 Telemedicina & Experiencia del Paciente

| # | Funcionalidad | MEDX Care | Clínica Chang (`@2130c54`) | Brecha / Ventaja |
| :-: | :--- | :---: | :---: | :--- |
| 30 | **Telemedicina CFM (Res. 2.314/2022)** embebida lado a lado con SOAP + TCLE | ✅ Nativo | ❌ Ausente | 🔵 Ventaja MedX → **Fase 9** |
| 31 | **Portal del Paciente** (ver citas, descargar recetas/laudos, subir exámenes antes de la consulta) | 🟡 Parcial (WhatsApp + links) | 🟡 Solo link puntual por CPF | 🔵 Ventaja MedX → **Fase 9** |
| 32 | **Experiencia móvil para profesionales** (agenda, alertas, consulta rápida) | 🟡 App iOS/Android (~2,3★) | 🟡 Web responsiva básica | Oportunidad (**PWA**) → **Fase 9** |
| 33 | Exportación integral de prontuario **LGPD Art. 18** en PDF (excluyendo Psicología) | 🟡 Parcial | ✅ Nativo (`/api/v1/patients/[id]/export`) | 🏆 Ventaja Chang |

### 2.5 Financeiro, Faturamento TISS, Estoque & Repasse Médico

| # | Funcionalidad | MEDX Care | Clínica Chang (`@2130c54`) | Brecha / Ventaja |
| :-: | :--- | :---: | :---: | :--- |
| 34 | Caixa Particular (tabla de precios, Pix/efectivo/tarjeta, Recibo PDF con CNPJ, CSV Excel) | ✅ Nativo (Business+) | ✅ Nativo (`/financeiro`) | Empate (🏆 sin paywall) |
| 35 | **Contas a Pagar e a Receber** + flujo de caja proyectado vs. realizado | ✅ Nativo (Business+) | ❌ Ausente | 🔵 Ventaja MedX → **Fase 10** |
| 36 | **Repasse Médico automático** (% por profesional/procedimiento + cierre mensual) | ✅ Nativo (Business+) | ❌ Ausente | 🔵 Ventaja MedX → **Fase 10** |
| 37 | **Controle de Estoque** (insumos, vacunas de inmunoterapia, lotes y alertas de vencimiento) | ✅ Nativo (Business+) | ❌ Ausente | 🔵 Ventaja MedX → **Fase 10** |
| 38 | **Emisión de NFS-e** integrada a prefeitura municipal | ✅ Nativo (Business+) | ❌ Ausente | 🔵 Ventaja MedX → **Fase 10** |
| 39 | **DRE Gerencial y KPIs financieros** (ticket medio, margen, ociosidad) | ✅ Nativo (Business+) | 🟡 Solo resumen diario/CSV | 🔵 Ventaja MedX → **Fase 10** |
| 40 | **Convênios y Faturamento TISS 4.01 (ANS)** — TUSS, guías Consulta/SP-SADT, XML y Glosas | 🟡 Parcial / módulos | ❌ Ausente | Oportunidad → **Fase 11** |

### 2.6 CRM, WhatsApp Automatizado, NPS & BI Gerencial

| # | Funcionalidad | MEDX Care | Clínica Chang (`@2130c54`) | Brecha / Ventaja |
| :-: | :--- | :---: | :---: | :--- |
| 41 | Enlace rápido de WhatsApp para confirmación manual desde Recepción | ✅ Nativo | ✅ Nativo (deep-link) | Empate |
| 42 | **WhatsApp Automático** (confirmación 24h con `"1-Sim / 2-Não"` + recordatorio dosis vacunas) | ✅ Nativo (cuota 300–600/mês) | ❌ Ausente | 🔵 Ventaja MedX → **Fase 8** |
| 43 | **Encuesta NPS** automática post-consulta y alertas de detractores | ✅ Nativo | ❌ Ausente | 🔵 Ventaja MedX → **Fase 12** |
| 44 | **CRM y campañas de reactivación** (inactivos 6–12 meses, cumpleaños, control anual) | ✅ Nativo | ❌ Ausente | 🔵 Ventaja MedX → **Fase 12** |
| 45 | **BI Gerencial** (ausentismo/*no-show*, tasa de retorno, ociosidad por profesional) | ✅ Nativo | 🟡 Reporte diario CSV | 🔵 Ventaja MedX → **Fase 10** |

### 2.7 Infraestructura, Certificación & Multi-clínica (Potencial SaaS)

| # | Funcionalidad | MEDX Care | Clínica Chang (`@2130c54`) | Brecha / Ventaja |
| :-: | :--- | :---: | :---: | :--- |
| 46 | Seguridad de sesión: rate-limiting de login, bloqueo por inactividad (30 min) + bloqueo 1 clic | 🟡 Parcial | ✅ Nativo | 🏆 Ventaja Chang |
| 47 | Auditoría LGPD *append-only* inmutable sin fuga de PII/PHI en logs | ✅ Nativo | ✅ Nativo | Empate |
| 48 | Modelo económico **sin costo por usuario/asiento** y propiedad total del código/datos | ❌ SaaS R$ 3k–20k/año | ✅ Nativo (self-hosted) | 🏆 Ventaja Chang |
| 49 | **Arquitectura Multi-tenant / Multi-clínica** (`clinic_id` + RLS) para venta SaaS | ✅ Nativo | ❌ Single-tenant hoy | 🔵 Ventaja MedX → **Fase 12** |
| 50 | **Certificación SBIS/CFM NGS2** e interoperabilidad **RNDS / HL7 FHIR** | 🟡 Parcial (sin sello público claro) | ❌ Ausente | Horizonte → **Fase 12** |

---

## Sección 3 — Hoja de Ruta Extensa de Implementación (Fases 7 a 12)

Las Fases 0–6 consolidaron un núcleo clínico y operativo robusto en `clinica-chang@2130c54`. Las **Fases 7 a 12** cierran de forma ordenada las brechas clave frente a MedX mientras profundizan nuestras ventajas en **Alergologia, Ultrassonografia, Psicologia CRP-03** y economía operativa.

```mermaid
flowchart LR
    F7["Fase 7<br/>Inteligencia Clínica y<br/>Prescripción Segura"] --> F8["Fase 8<br/>Recepción Automática,<br/>WhatsApp y /agendar"]
    F8 --> F9["Fase 9<br/>Telemedicina CFM,<br/>Portal Paciente y PWA"]
    F9 --> F10["Fase 10<br/>Financiero Completo,<br/>Repasse, Estoque y NFS-e"]
    F10 --> F11["Fase 11<br/>Convênios y<br/>Faturamento TISS 4.01"]
    F11 --> F12["Fase 12<br/>CRM, NPS, Multi-Tenant<br/>SaaS y SBIS / RNDS"]
```

---

### Fase 7 — Inteligencia Clínica & Seguridad de Prescripción *(Impacto Médico Alto)*

#### Objetivo
Elevar la seguridad del paciente durante la prescripción y dar a cada especialidad herramientas clínicas de nivel superior (formularios dinámicos, curvas pediátricas, comparador visual de imágenes, TCLE con firma táctil y prescripción digital con validez jurídica nacional).

#### Épicas Concretas
- **`F7-E1` — Motor de Alertas de Alergia Cruzada e Interacciones Medicamentosas:**
  - Enriquecer el catálogo de medicamentos (`br-clinical-catalogs.ts` / tabla `medication_catalog`) con principio activo, clase terapéutica (ej. *Beta-lactâmicos*, *AINEs*, *Sulfonamidas*, *Macrolídeos*) y matriz de **reactividad cruzada** (ej. alergia a Penicilina → alerta roja con Amoxicilina, alerta amarilla con Cefalosporinas de 1ª generación).
  - Cruzar en tiempo real cada fármaco agregado al Receituário contra `patient_allergies` y `patient_medications` (interacciones moderadas/graves, duplicidad terapéutica).
  - Si hay alerta crítica, exigir motivo documentado de sobrescritura (*Justificativa clínica*) registrado en `audit_logs`.
- **`F7-E2` — Construtor de Formulários / Anamneses Personalizáveis:**
  - Constructor visual *drag-and-drop* / JSON Schema en `/admin/formularios` (campos: texto, número, selección única/múltiple, escala EVA 0–10, fecha, checkbox, sección colapsable) asignable por especialidad.
  - Renderizado dinámico dentro de `/atendimento` con opción de insertar resumen formateado en el SOAP y versionado inmutable al firmar el prontuario.
- **`F7-E3` — Curvas de Crescimento OMS (Pediatría / Puericultura):**
  - Gráficos interactivos SVG/Recharts basados en tablas oficiales **OMS (0–5 y 5–19 años)** por sexo biológico: *Peso/Idade*, *Estatura/Idade*, *IMC/Idade* y *Perímetro Cefálico*, alimentados automáticamente desde los signos vitales históricos del paciente con cálculo de percentil y *Z-score*.
- **`F7-E4` — Comparador Visual de Imagens e Laudos:**
  - Visor lado a lado (*split view*) dentro del historial del paciente para comparar dos fechas de imágenes de **Ultrassonografia** o evolución fotográfica cutánea en **Alergologia** (zoom sincronizado, metadatos de fecha y lectura rápida del laudo asociado).
- **`F7-E5` — Termos de Consentimento Livre e Esclarecido (TCLE) con Firma Táctil:**
  - Biblioteca de plantillas TCLE (Imunoterapia, Prick Test, Procedimientos, LGPD, Telemedicina) con captura de firma táctil en tablet o celular del paciente (vía enlace temporal QR en consultorio), generando PDF inmutable con firma incrustada, IP, timestamp `America/Bahia` y hash `SHA-256`.
- **`F7-E6` — Prescrição Digital (Memed o ICP-Brasil A1/Nube):**
  - Integración desacoplada vía adaptador (`PrescriptionSigner`): opción **A)** SDK oficial de **Memed** (catálogo ANVISA completo, envío SMS/WhatsApp y dispensación en farmacias) o **B)** Firma **ICP-Brasil** en la nube (**VidaaS / BirdID**) o certificado A1 sobre nuestros propios PDFs con código QR verificable en el **Validador ITI (validar.iti.gov.br)**.

#### Tablas / Integraciones Clave
- **Migración `0006_clinical_intelligence.sql`:** `drug_interactions`, `drug_allergy_classes`, `custom_form_templates`, `custom_form_responses`, `patient_consents` (TCLE + hash + storage key), `document_signatures` (ICP-Brasil / Memed external ID).
- **Integraciones:** Tablas OMS LMS (JSON local), Memed SDK y/o API VidaaS / BirdID (OAuth2 + PKI ICP-Brasil).

#### Esfuerzo Estimado vs. Impacto
- **Esfuerzo:** Medio–Alto (4–6 semanas).
- **Impacto:** **Muy Alto** (seguridad clínica directa, diferenciación médica inmediata y validez legal digital sin papel).

#### Criterio de "Listo"
- Prescribir Amoxicilina a un paciente con alergia a Penicilina dispara alerta bloqueante que exige justificación auditada.
- Una doctora crea un formulario personalizado de Alergologia/Pediatría y lo completa en consulta sin intervención de ingeniería.
- Un paciente firma un TCLE desde su celular escaneando un QR en consultorio y el PDF firmado queda archivado e inmutable.
- Al menos 1 receta digital firmada pasa validación oficial en `validar.iti.gov.br` (o flujo Memed end-to-end).

---

### Fase 8 — Automatización de Recepción, Lista de Espera & Autoagendamento 24h

#### Objetivo
Reducir en >60% el trabajo manual de la secretaria en WhatsApp, eliminar huecos por *no-show* y permitir que los pacientes de Pau Brasil y región agenden consultas 24/7 sin llamadas telefónicas.

#### Épicas Concretas
- **`F8-E1` — Bloqueios de Agenda, Feriados y Férias:**
  - Gestión de excepciones en `/recepcao` y `/admin`: feriados nacionales + Bahía (ej. *2 de Julho*) + municipales (Pau Brasil), vacaciones por profesional y bloqueos puntuales por hora/motivo (*congresso*, *reunião*, *manutenção*).
  - `/api/v1/appointments/slots` descuenta automáticamente bloqueos y feriados.
- **`F8-E2` — Agendamento Online Público (`/agendar`):**
  - Portal público con marca Clínica Chang (sin login): el paciente elige especialidad → profesional (o "primeiro disponível") → día/hora libre real → completa CPF/nombre/WhatsApp → recibe código OTP por WhatsApp para confirmar y evitar reservas falsas (*anti-spam*).
  - Crea la cita directamente en la Agenda y notifica en tiempo real vía SSE a recepción.
- **`F8-E3` — Lista de Espera Inteligente (`waitlist_entries`):**
  - Cuando la agenda de un profesional está llena, recepción (o `/agendar`) anota al paciente en la lista de espera con preferencias de día/turno.
  - Al cancelarse una cita, el sistema dispara automáticamente una oferta por WhatsApp al siguiente candidato elegible con enlace de aceptación rápida (expira en 30–60 min; si no responde, pasa al siguiente).
- **`F8-E4` — WhatsApp Automático (Confirmación + Dosis de Vacunas/Imunoterapia):**
  - Integración desacoplada vía proveedor configurable (**Meta WhatsApp Cloud API** oficial recomendada para evitar baneos, con adaptador opcional para Evolution API).
  - **Confirmación automática 24h y recordatorio 2h antes:** Mensaje interactivo con botones/respuesta `"1 - Confirmar"` / `"2 - Remarcar/Cancelar"` que actualiza automáticamente `appointments.status` (`CONFIRMED` / `CANCELLED`) y refresca la Agenda en tiempo real vía SSE.
  - **Recordatorio automático de Imunoterapia (diferenciador único en Alergologia):** Job diario que lee `nextDoseDate` del módulo de Alergologia y envía recordatorio 48h antes de la próxima dosis de vacuna/alérgeno.

#### Tablas / Integraciones Clave
- **Migración `0007_agenda_automation_whatsapp.sql`:** `schedule_exceptions` (feriados/bloqueos), `waitlist_entries`, `whatsapp_messages` (log auditable sin PHI sensible, estado de entrega/lectura, correlación con `appointment_id`), `whatsapp_templates`, `patient_communication_preferences` (opt-in/opt-out LGPD).
- **Integraciones:** Meta WhatsApp Cloud API (webhooks firmados HMAC-SHA256) + scheduler ligero (`node-cron` / worker en contenedor) con idempotencia por clave de envío.

#### Esfuerzo Estimado vs. Impacto
- **Esfuerzo:** Medio (3–4 semanas).
- **Impacto:** **Muy Alto** (ROI operativo inmediato para secretaría y caída drástica del ausentismo).

#### Criterio de "Listo"
- Un paciente agenda en `/agendar` en menos de 90 segundos y la cita aparece instantáneamente en la Agenda de recepción.
- Responder `"1"` en WhatsApp marca la cita como `CONFIRMED` en PostgreSQL y en pantalla sin recargar; responder `"2"` libera el cupo y dispara oferta automática a la lista de espera.
- Pacientes de inmunoterapia con dosis programada reciben recordatorio automático 48h antes respetando su consentimiento LGPD.

---

### Fase 9 — Telemedicina CFM (Res. 2.314/2022) & Portal del Paciente

#### Objetivo
Habilitar consultas remotas 100% conformes a la **Resolução CFM nº 2.314/2022**, dar autonomía digital al paciente mediante su propio portal y entregar una **PWA Mobile** veloz para las doctoras (superando el talón de Aquiles del app móvil de MedX).

#### Épicas Concretas
- **`F9-E1` — Videoconsulta Embebida + TCLE de Telemedicina (CFM 2.314/2022):**
  - Sala de video WebRTC embebida (**LiveKit Cloud/Self-hosted** o **Daily.co**) integrada lado a lado con el editor SOAP en `/atendimento` (sin que médico ni paciente instalen apps externas).
  - Enlace único cifrado con expiración enviado por WhatsApp al paciente; antes de entrar a la sala, el paciente acepta el **TCLE de Telemedicina** obligatorio (CFM 2.314/2022), registrando IP, timestamp y confirmación en `patient_consents` y `audit_logs`.
  - Marcación automática del encuentro como `modality = 'TELEMEDICINE'` reflejada en el prontuario y documentos emitidos.
- **`F9-E2` — Portal del Paciente (`/paciente`):**
  - Acceso *passwordless* seguro (CPF + código OTP temporal vía WhatsApp/e-mail, sesión de corta duración).
  - Funcionalidades: ver próximas citas (y confirmar/reprogramar), descargar **Receitas**, **Atestados**, **Pedidos de Exames** y **Laudos** emitidos, y **subir exámenes de laboratorio/imágenes (PDF/JPG/PNG)** antes de la consulta para que aparezcan directamente en el panel de exámenes del médico.
  - Garantía LGPD/CFP: **jamás** expone notas psicológicas (`psychology_records`) ni borradores `DRAFT`.
- **`F9-E3` — PWA Mobile para Profesionales:**
  - Configuración completa de **Progressive Web App** (`manifest.json`, Service Worker, íconos adaptativos, Web Push Notifications).
  - Vista móvil optimizada (*mobile-first*) de *Minha Agenda*, *Minha Fila* en tiempo real (notificación push cuando recepción hace check-in), consulta rápida de alergias/medicaciones/resultados y descarga fluida de PDFs (sin crashes ni bloqueos como los reportados en la App Store de MedX).

#### Tablas / Integraciones Clave
- **Migración `0008_telemedicine_patient_portal.sql`:** `telemedicine_sessions` (room ID, timestamps de inicio/fin, modalidad, consentimiento vinculado), `patient_portal_otps` (hash + expiración + rate-limit), `patient_uploads` (cuarentena/validación MIME antes de vincular a `exam_orders`), `push_subscriptions`.
- **Integraciones:** LiveKit (self-hosted en Docker o Cloud) / Daily API, Web Push (VAPID keys), almacenamiento privado S3/MinIO.

#### Esfuerzo Estimado vs. Impacto
- **Esfuerzo:** Medio–Alto (4–5 semanas).
- **Impacto:** **Alto** (expande alcance geográfico más allá de Pau Brasil, reduce llamadas pidiendo copias de recetas y mejora calidad de vida del cuerpo clínico).

#### Criterio de "Listo"
- Una médica realiza una teleconsulta completa (video + SOAP + receta + PDF descargable) desde el navegador con el TCLE firmado y auditado conforme a CFM 2.314/2022.
- Un paciente inicia sesión vía OTP en `/paciente`, sube un hemograma en PDF desde su celular y el archivo aparece listo en la pantalla de consulta del médico.
- La PWA se instala en Android e iOS, recibe alertas de check-in y muestra la agenda del día con carga < 2 segundos.

---

### Fase 10 — Gestión Financiera Completa, Repasse Médico & Estoque Clínico

#### Objetivo
Evolucionar el actual **Caixa Particular** (`/financeiro`) hacia una gestión económico-operativa completa con control de insumos/vacunas (crítico para **Alergologia** y **Ultrassonografia**), cálculo automático de repasses médicos, DRE gerencial y emisión fiscal **NFS-e**.

#### Épicas Concretas
- **`F10-E1` — Contas a Pagar, Contas a Receber y Flujo de Caja:**
  - Registro de egresos fijos/variables (alquiler, energía, insumos, salarios, impuestos), categorías contables, centros de costo por especialidad, vencimientos con alertas y conciliación bancaria manual/OFX.
  - Vista de flujo de caja **proyectado vs. realizado** (diario, semanal y mensual).
- **`F10-E2` — Repasse Médico Automático:**
  - Reglas configurables por profesional y por servicio/procedimiento (`%` sobre valor neto/bruto o valor fijo, ej. 70% consulta particular, 60% ultrassom).
  - Generación automática de extracto mensual de repasse por profesional con detalle por atención, botón de aprobación/pago y exportación PDF/CSV para contabilidad.
- **`F10-E3` — Controle de Estoque Clínico de Insumos y Vacunas:**
  - Gestión de ítems críticos por **lote** y **fecha de vencimiento** (*FEFO — First Expired, First Out*): extractos alergénicos de Prick Test, frascos/diluciones de inmunoterapia, jeringas, gel de ultrasonido, papel térmico.
  - Descuento automático opcional al registrar dosis de inmunoterapia o procedimiento, con alertas tempranas en `/admin` cuando un lote vence en ≤30 días o cae debajo del stock mínimo.
- **`F10-E4` — DRE Gerencial & BI Operativo:**
  - Dashboard ejecutivo (`/admin/bi` y `/financeiro/dre`): **DRE simplificado** (Receita Bruta → Deducciones/Tasas → Repasses → Costos Fijos/Variables → Resultado Líquido), **ticket medio**, **tasa de retorno**, **tasa de ausentismo (*no-show*)**, **ocupación/ociosidad de agenda** por profesional y origen de ingresos por especialidad.
- **`F10-E5` — Emisión Integrada de NFS-e:**
  - Integración vía API fiscal brasileña (**Focus NFe** o **PlugNotas**) para emitir **Nota Fiscal de Serviço Eletrônica (NFS-e)** directamente desde un pago confirmado en `/financeiro`, almacenando XML + DANFSe PDF y enviándolo automáticamente al paciente por WhatsApp/e-mail.

#### Tablas / Integraciones Clave
- **Migración `0009_finance_repasse_inventory_nfse.sql`:** `financial_categories`, `payables_receivables`, `repasse_rules`, `repasse_settlements`, `repasse_items`, `inventory_items`, `inventory_lots`, `inventory_movements`, `nfse_invoices`.
- **Integraciones:** Focus NFe / PlugNotas API (certificado digital A1 de la clínica CNPJ `51.534.778/0001-11`).

#### Esfuerzo Estimado vs. Impacto
- **Esfuerzo:** Alto (5–6 semanas).
- **Impacto:** **Alto** (control financiero real de la clínica, cero pérdidas por vacunas vencidas y eliminación de planillas paralelas de repasse).

#### Criterio de "Listo"
- La dirección cierra el mes y genera el extracto de repasse de todos los médicos y el DRE en menos de 2 minutos.
- El sistema alerta automáticamente si un lote de extracto alergénico está a 30 días de vencer o por debajo del mínimo.
- Un pago particular confirmado emite una NFS-e válida (en ambiente de homologación/producción municipal) con XML y PDF descargables.

---

### Fase 11 — Convênios y Faturamento TISS 4.01 (ANS)

#### Objetivo
Habilitar la atención y facturación estructurada de **planos de saúde (*convênios*)** en Bahía (ej. Planserv, Bradesco Saúde, SulAmérica, Unimed, Cassi) conforme al estándar **TISS 4.01.00 (ANS)**, minimizando rechazos (*glosas*).

#### Épicas Concretas
- **`F11-E1` — Cadastro de Operadoras, Planos y Tablas TUSS:**
  - Gestión de operadoras (`registro ANS`, código prestador, reglas de autorización, plazos de retorno) y tabla de precios negociada por convênio.
  - Importación y búsqueda rápida de tablas oficiales **TUSS** (Terminologia Unificada da Saúde Suplementar: 22 Procedimentos, 18 Taxas, 19 Materiais, 20 Medicamentos).
  - Registro de datos de carteirinha del paciente (número, validez, titular/dependiente) en `patients`.
- **`F11-E2` — Emisión de Guías TISS (Consulta y SP/SADT):**
  - Generación de **Guia de Consulta** y **Guia de Serviço Profissional / SADT** (ideal para exámenes de Ultrassonografia y Prick Test) vinculadas a `appointments` / `encounters`, con campos obligatorios ANS (número de guía prestador/operadora, contraseña de autorización, CBO, conselho/UF, carácter de atención).
- **`F11-E3` — Generación y Validación de Lote XML TISS 4.01:**
  - Agrupación de guías por operadora y competencia mensual en **Lote XML TISS 4.01.00**, validación local contra los esquemas **XSD oficiales de la ANS** y cálculo automático del **hash MD5** del epílogo exigido por el estándar.
- **`F11-E4` — Módulo de Gestão de Glosas:**
  - Importación del archivo XML de retorno (*Demonstrativo de Retorno / Pagamento*) de la operadora, identificación automática de ítems glosados con código de motivo ANS, flujo de **Recurso de Glosa** y reflejo contable en Contas a Receber / Repasse Médico.

#### Tablas / Integraciones Clave
- **Migración `0010_convenios_tiss.sql`:** `health_insurers`, `patient_insurances`, `tuss_catalog`, `insurer_price_tables`, `tiss_guides`, `tiss_batches` (XML + hash + status), `tiss_glosas`.
- **Integraciones:** Esquemas XSD oficiales ANS TISS 4.01.00 (validación local en servidor), exportación XML para envío a portales de operadoras (con gancho futuro para WebService TISS directo).

#### Esfuerzo Estimado vs. Impacto
- **Esfuerzo:** Alto (6–8 semanas).
- **Impacto:** **Estratégico** (condicional a que Clínica Chang decida atender convênios o vender el software a clínicas conveniadas en Bahía; si opera 100% particular, puede diferirse sin impacto).

#### Criterio de "Listo"
- Un lote XML TISS 4.01 con guías de Consulta y SP/SADT pasa validación estricta contra los XSD oficiales de la ANS sin errores de esquema ni de hash.
- Al importar un archivo de retorno simulado con glosas, el sistema concilia automáticamente lo pagado vs. lo glosado y permite generar el recurso.

---

### Fase 12 — CRM de Pacientes, NPS, Multi-Unidade y Preparación SaaS

#### Objetivo
Convertir la clínica en una máquina de retención de pacientes (NPS + reactivación) y preparar la arquitectura de **Clínica Chang** para operar múltiples unidades o comercializarse como **SaaS vertical** a otras clínicas de Bahía, con ruta clara hacia certificación **SBIS/CFM NGS2** e interoperabilidad **RNDS**.

#### Épicas Concretas
- **`F12-E1` — Encuesta NPS Automática Post-Consulta:**
  - Envío automático por WhatsApp 2–4 horas después de finalizar la consulta (`status = 'FINISHED'`): pregunta de 0–10 + comentario opcional.
  - Cálculo continuo de NPS global, por profesional y por recepción; si llega un detractor (nota ≤ 6), dispara alerta inmediata a la dirección en `/admin`.
- **`F12-E2` — CRM de Pacientes y Campañas de Reactivación:**
  - Segmentación auditable (sin exponer diagnósticos sensibles ni datos de Psicología): cumpleaños del día, pacientes inactivos hace 6–12 meses, control anual de alergología/clínica general.
  - Disparo programado vía plantillas aprobadas de WhatsApp Cloud API con control estricto de frecuencia (*anti-spam*) y botón de baja LGPD (*opt-out*).
- **`F12-E3` — Arquitectura Multi-Tenant / Multi-Clínica (Potencial SaaS):**
  - Introducción de entidad `clinics` (tenants) y columna `clinic_id` en todas las tablas operativas y clínicas, reforzada con **PostgreSQL Row-Level Security (RLS)** basada en `current_setting('app.current_clinic_id')`.
  - Aislamiento de subdominios (`clinica-x.clinicachang.cloud` o dominio propio), branding configurable por tenant (logo, paleta, CNPJ, dirección), onboarding automatizado de nuevas clínicas y panel *SuperAdmin* con métricas de uso y facturación SaaS (Asaas/Stripe BR).
- **`F12-E4` — Ruta a Certificación SBIS/CFM NGS2 e Interoperabilidad RNDS (HL7 FHIR):**
  - **SBIS/CFM NGS2:** Firma digital ICP-Brasil en el cierre de prontuarios médicos, sellado de tiempo (*Carimbo do Tempo ICP-Brasil*), MFA obligatorio para cuentas clínicas/admin, políticas formales de ciclo de vida de claves y matriz de requisitos SBIS v5.2.
  - **RNDS / HL7 FHIR R4:** Generación y validación de perfiles brasileños FHIR (*Registro de Atendimento Clínico — RAC*, *Sumário de Alta*, *Alergias e Intolerâncias*) con integración a credenciales ICP-Brasil / Portal de Serviços DATASUS.

#### Tablas / Integraciones Clave
- **Migración `0011_crm_nps_multitenant.sql`:** `nps_responses`, `crm_campaigns`, `crm_campaign_deliveries`, `clinics` (tenants), `clinic_subscriptions`, políticas PostgreSQL RLS multi-tenant.
- **Integraciones:** Meta WhatsApp Cloud API, pasarela de cobro SaaS (Asaas / Pagar.me) si se comercializa, librería HL7 FHIR R4 y API RNDS/DATASUS.

#### Esfuerzo Estimado vs. Impacto
- **Esfuerzo:** Alto (6–10 semanas en total; NPS/CRM son rápidos — 2 semanas — mientras Multi-tenant y SBIS/RNDS son iniciativas mayores).
- **Impacto:** **Transformacional** (fidelización medible en la clínica propia + habilita un nuevo modelo de negocio SaaS regional en Bahía).

#### Criterio de "Listo"
- El panel `/admin` muestra el NPS en tiempo real y alerta inmediatamente ante evaluaciones detractoras.
- Dos clínicas ficticias operando en la misma instancia PostgreSQL pasan pruebas automatizadas de aislamiento cross-tenant (`0` fugas bajo RLS).
- Un registro clínico se exporta como Bundle **HL7 FHIR R4** válido conforme al perfil RNDS.

---

## Sección 4 — Priorización Recomendada (Matriz Esfuerzo × Impacto)

### 4.1 Mapa de Priorización

| Cuadrante | Iniciativas Recomendadas | Fase | Por qué priorizar aquí |
| :--- | :--- | :---: | :--- |
| **🟢 Quick Wins (Bajo/Medio Esfuerzo × Alto Impacto)** | 1. **Alertas de alergia cruzada e interacciones** en Receituário<br>2. **Bloqueios de agenda / Feriados / Férias**<br>3. **WhatsApp automático** (confirmación 24h `"1-Sim / 2-Não"` + dosis de vacunas)<br>4. **TCLE con firma táctil** (QR en consultorio)<br>5. **Encuesta NPS** automática post-consulta | F7, F8, F12 | Resuelven dolores diarios inmediatos de médicas y secretaría con 1–2 semanas cada uno y alto retorno visible. |
| **🟡 Mediano Plazo (Medio/Alto Esfuerzo × Alto Impacto)** | 6. **Agendamento Online público (`/agendar`)** + **Lista de Espera Inteligente**<br>7. **Prescrição Digital** (Memed o ICP-Brasil A1/nube)<br>8. **Construtor de Formulários** + **Curvas OMS** + **Comparador de Imágenes**<br>9. **Estoque de Insumos/Vacunas** + **Repasse Médico** + **Contas a Pagar/Receber** + **DRE/BI**<br>10. **Telemedicina CFM** + **Portal del Paciente** + **PWA Mobile** | F7, F8, F9, F10 | Igualan y superan la propuesta de valor central de **MEDX Business/Enterprise** sin pagar mensualidades por asiento. |
| **🔵 Horizonte Enterprise / SaaS (Alto Esfuerzo × Impacto Estratégico)** | 11. **Emisión automática de NFS-e**<br>12. **Convênios y Faturamento TISS 4.01 (ANS)** + **Glosas**<br>13. **CRM de reactivación** avanzado<br>14. **Multi-tenant / Multi-clínica (SaaS Bahía)**<br>15. **Certificación SBIS/CFM NGS2** + **RNDS / HL7 FHIR** | F10, F11, F12 | Desbloquean escala comercial, operación con planos de saúde y posible comercialización SaaS regional. |

### 4.2 Top 5 *Quick Wins* Recomendados para Ejecutar Primero (Próximos 30–45 días)

1. **Alertas de alergia cruzada e interacciones medicamentosas (`F7-E1`):** Aprovecha los catálogos de la Fase 6 (170 meds, 48 alérgenos) y las tablas `patient_allergies`/`patient_medications` ya en producción. Es el mayor salto de seguridad clínica por línea de código.
2. **Bloqueios de agenda, feriados y vacaciones (`F8-E1`):** Cierra el último hueco operativo de la Agenda visual antes de abrir el autoagendamento público.
3. **WhatsApp automático de confirmación 24h + recordatorio de vacunas (`F8-E4`):** Reduce el *no-show* en la primera semana de uso y genera un diferenciador tangible en **Alergologia / Imunoterapia** que ningún software genérico trae listo de fábrica.
4. **TCLE con firma táctil vía QR (`F7-E5`):** Elimina papel en consentimientos de Prick Test, Imunoterapia y procedimientos, protegiendo jurídicamente a la clínica.
5. **Prescrição Digital ICP-Brasil / Memed (`F7-E6`):** Permite que el paciente salga (o atienda remotamente) con receta 100% digital aceptada en cualquier farmacia de Brasil.

### 4.3 Comparación de Costo Total de Propiedad (TCO a 3 años)

| Escenario (Clínica con 8–10 usuarios) | Año 1 | Año 2 | Año 3 | Total 3 Años | Propiedad de Datos / Código |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **MEDX Care — Plan Enterprise** *(mínimo para >7 usuarios)* | R$ 6.600 | R$ 6.600 | R$ 6.600 | **R$ 19.800+** *(sin contar extras de WhatsApp/IA)* | ❌ SaaS cerrado (*vendor lock-in*) |
| **Clínica Chang** *(Self-hosted Coolify/Hostinger + Meta Cloud API uso real)* | ~R$ 1.200 | ~R$ 1.200 | ~R$ 1.200 | **~R$ 3.600** | ✅ **100% propia + potencial ingreso SaaS** |

> **Conclusión estratégica:** Clínica Chang no necesita imitar el bloat ni las cuotas de IA de MedX para ganar. Ejecutando el bloque de **Fases 7, 8 y 10 (Estoque/Repasse)** más **PWA Mobile (Fase 9)**, la clínica obtiene una plataforma **más rápida, más segura en Psicologia (CRP-03) y Alergologia, con mejor experiencia móvil y un 80%+ más económica** que MEDX Care Enterprise — dejando lista la base arquitectónica para escalar a convênios (Fase 11) o comercializarla a otras clínicas de Bahía (Fase 12).
