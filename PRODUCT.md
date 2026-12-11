# Product

<!-- impeccable:product-schema 1 -->

> Escrito el 2026-12-11 sin entrevista (lo redactó un agente a partir de `docs/01`–`08`, `wiki/decisions/brand-identity-and-theme.md` y `wiki/decisions/doctor-first-program.md`). Lo marcado **[supuesto]** es inferencia que Alejandro debe confirmar o corregir; lo demás está en esas fuentes. Entró al repositorio con la spec 05 (ticket 01) el 2026-12-11; a esa fecha no había decisión registrada sobre D-A…D-E de `.scratch/05-ui-polish/spec.md` (móvil del equipo, cabecera de las páginas del paciente, aterrizaje ADMIN+DOCTOR, contador de pendientes, dominios por defecto), así que los **[supuesto]** siguen abiertos. El sistema visual está en `DESIGN.md`.

## Platform

web

## Users

- **Secretária / Recepção (`SECRETARY`).** Normalmente una por clínica, a veces varias en turnos. Trabaja de pie o sentada en el mostrador, con monitor de escritorio (1280 px+), teclado y ratón, mientras atiende al paciente y el teléfono. Su trabajo: buscar o cadastrar al paciente (CPF/CNS), check-in con prioridad legal, triaje opcional, encaminhar a la fila del profesional, cobrar en Caixa y gestionar la agenda. Meta de docs/05: buscar, hacer check-in y encaminhar en < 15 s y ≤ 3 clics.
- **Médico(a) (`DOCTOR`).** 3–10 por clínica (Clínica Geral, Alergologia, Ultrassonografia; Pediatria y Gineco por formularios). Escritorio o tablet horizontal (1024 px+) junto a la camilla. Su trabajo: ver el día (fila, agenda, bandeja de pendientes), llamar, registrar SOAP o el formulario de su especialidad, emitir receita/atestado/exames/laudo y cerrar en un clic. Es el usuario prioritario del programa "doctor-first": cada clic cuenta (consulta típica ≤ 10 acciones).
- **Psicólogo(a) (`PSYCHOLOGIST`).** Mismo flujo que el médico con el Prontuário Psicológico aislado (CFP/CRP). MFA obligatorio.
- **Administração (`ADMIN`).** Suele ser una médica propietaria con doble rol (`ADMIN` + `DOCTOR`). Gestiona equipo e invitaciones, especialidades, salas, horarios, ajustes de clínica, indicadores y auditoría. Sin rol clínico no lee contenido clínico. MFA obligatorio.
- **Paciente (público, sin cuenta).** Llega por enlace: autocadastro (`/cadastro/[token]`), descarga de documento (`/documento/[token]`) y firma de TCLE (`/termo/[token]`), normalmente desde un móvil Android de gama media **[supuesto]**.
- **Sala de espera (TV).** `/painel` en una TV 16:9 vinculada; lo leen pacientes a varios metros.

## Product Purpose

CuraDesk es la plataforma multi-clínica de gestión y Prontuário Eletrônico (PEP) para clínicas ambulatorias de Bahia. Une dos cosas: la coordinación en tiempo real recepción → fila → consultorio, y un prontuario conforme a CFM, CFP/CRP, LGPD y e-SUS APS. Éxito: la recepción no usa papel ni planillas, el médico termina una consulta típica en ≤ 10 acciones sin perder nada clínicamente relevante, y ningún dato sensible sale de donde debe.

## Positioning

Hecho en y para Bahia: vocabulario e-SUS/CadSUS, Portaria 344, CRM-BA/CRP-03, nome social, prioridades legales y la zona `America/Bahia` son nativos, no una traducción. El Prontuário Psicológico está aislado por diseño (tabla, endpoints y RLS propios). Es "doctor-first": la ergonomía del médico (teclado, resumen del paciente, cierre en un clic) va antes que la automatización hacia el paciente.

## Operating Context

- Día de clínica: agenda → check-in → (triaje) → fila del profesional (tiempo real por SSE) → llamada (TV) → atendimento → documentos PDF → cierre → Caixa / retorno.
- Teclado como vía principal en el workspace clínico (`Ctrl+K`, `Alt+C`, `Alt+1…4`, `Ctrl+Shift+Enter`, `?`); ratón y teclado en recepción.
- Interrupciones constantes: bloqueo por inactividad, autoguardado del borrador, sesión que expira, cambio de clínica en otra pestaña.
- Cuentas globales que pueden pertenecer a varias clínicas (selector de clínica tras el login).
- Los PDFs clínicos llevan la identidad de cada clínica; la interfaz lleva la de la plataforma.

## Capabilities and Constraints

- Rutas: `/login`, `/selecionar-clinica`, `/configurar-mfa`, `/trocar-senha`, `/recepcao`, `/financeiro` (Caixa), `/atendimento` (Início del profesional) y `/atendimento/modelos`, `/atendimento/[encounterId]` (y `/psicologia`), `/pacientes/[patientId]/prontuario` (lectura, con motivo), `/admin`, `/painel` (TV), y las públicas `/cadastro`, `/documento`, `/termo`.
- Stack fijo: Next.js (App Router), React 19, Tailwind v4 con tokens en `src/app/globals.css` y `src/lib/brand/tokens.ts`, TypeScript estricto, Zod en las fronteras.
- Invariantes que el diseño no puede romper: psicología aislada (CRP-only), registros firmados inmutables (solo adendos), auditoría en cada lectura/escritura clínica, cero PII en logs.
- Seguridad clínica en la UI: valor crítico = rojo sólido + octágono + palabra "Crítico"; las alergias y alertas nunca se ocultan ni se pliegan fuera de la vista en pantallas clínicas; las prioridades legales usan icono + texto.
- Idiomas: UI, validaciones y PDFs en pt-BR; código en inglés; documentación en español.
- **[supuesto]** No hay modo oscuro en el producto (la paleta tiene tonos `-dark-bg` y `-on-dark` para superficies concretas como la TV, no para un tema).
- Decidido fuera de alcance en docs/01 pero hoy existente: Caixa (`/financeiro`). **[supuesto]** su alcance actual es caja simple de la recepción, sin TISS.

## Brand Commitments

- Nombre de plataforma: **CuraDesk** (`getPlatformName()`); Clínica Chang es un tenant, nunca la plataforma.
- Identidad **"B · Acolhida"** (2026-12-11): marca de arco de entrada (jade) con su umbral iluminado (lavanda); componentes `CuraDeskMark`/`CuraDeskLogo` en `src/components/brand/curadesk-logo.tsx`.
- Paleta: primario jade (600 = acción, 700 = enlaces/texto), neutrales con tinte verde, acento lavanda `#bfb2f9` solo para foco, selección y el interior de la marca; `danger` reservado a peligro; success `#338004` distinto del jade. Ningún matiz nativo de Tailwind en la UI.
- Tipografía: IBM Plex Sans (interfaz), Sora (títulos `h1`–`h3`), autoalojadas.
- Voz: pt-BR claro y profesional, trato directo, sin jerga técnica (ni "404", ni "token", ni nombres de roles en inglés) **[supuesto: tono]**.

## Evidence on Hand

- Logos y propuestas de marca: `.scratch/brand/` (SVG, `tokens.json`, `index.html`).
- Datos de demo bahianos en la semilla (`src/db/seed*.ts`); son ficticios y no deben aparecer como testimonios ni en material externo.
- No hay testimonios, métricas de uso real ni clientes publicables: no inventarlos.

## Product Principles

1. **La tarea primero.** Cada pantalla sirve a un trabajo concreto del día clínico; lo que no ayuda a ese trabajo se quita o se esconde tras una acción.
2. **La seguridad clínica nunca se negocia por limpieza visual.** Alergias, valores críticos, prioridades y el aislamiento de psicología se ven siempre y con la misma forma en todas partes.
3. **El mismo gesto en todas partes.** Un botón, un badge, un estado vacío o un diálogo se ve y se comporta igual en recepción, en el workspace y en administración.
4. **Teclado y velocidad.** Si una acción se repite varias veces al día, tiene atajo y no exige ratón.
5. **La plataforma acoge, la clínica firma.** La interfaz es CuraDesk; la identidad de la clínica aparece como contexto y en sus documentos.

## Accessibility & Inclusion

- WCAG 2.1 AA (docs/05): contraste 4.5:1, navegación completa por teclado, foco visible (lavanda), sin depender solo del color; `axe` sin violaciones serious/critical en E2E y tests de componentes.
- Texto mínimo 14 px en formularios densos y 16 px en lectura clínica.
- Nome social respetado en toda la interfaz y en la TV; modo de privacidad en la TV para no exponer la especialidad (psicología).
- Público de pacientes con móviles modestos y alfabetización digital variada **[supuesto]**: páginas públicas cortas, un solo propósito, objetivos táctiles ≥ 44 px.
