# 05 — Especificación de Pantallas y Experiencia de Usuario (UX)

> **Proyecto:** CuraDesk (Bahia, Brasil)  
> **Objetivo UX:** Reducir la fricción operativa en recepción (check-in y encaminhamento en segundos) y ofrecer a médicos y psicólogos un espacio clínico limpio, seguro y sin distracciones.  
> **Idioma de la Interfaz (UI):** Português do Brasil (PT-BR).

---

## 1. Principios de Diseño UX para una Clínica Real

1. **Velocidad en Recepción (Regla de los 3 Clics):** Buscar un paciente, hacer check-in y encaminharlo a un médico debe tomar menos de **15 segundos** y máximo 3 clics (o 2 atajos de teclado).
2. **Jerarquía Visual de Seguridad Clínica:**
   - Las **Alertas de Alergia** se muestran siempre en un banner fijo superior de alto contraste (rojo/ámbar) en todas las pantallas médicas, imposible de perder al hacer scroll.
   - Las **Prioridades Legales** (80+, 60+, Gestante, PCD, TEA, Urgência) usan badges inequívocos con icono + texto (no depender solo del color).
   - El **Prontuário Psicológico** incluye un indicador visual de privacidad (icono de candado + tono diferenciado) para reforzar la conciencia de confidencialidad.
3. **Tiempo Real sin Recargar Página:** La sala de espera y la fila del profesional se sincronizan automáticamente (**SSE — Server-Sent Events**). Si una secretaria encamina un paciente, el médico lo ve aparecer al instante con un aviso discreto.
4. **Tolerancia a Errores y Autoguardado:** Los borradores de prontuário (`RASCUNHO`) se autoguardan cada 10 segundos y al perder foco, evitando pérdida de notas clínicas ante cortes de luz o internet.
5. **Responsividad Real (Desktop + Tablet):**
   - **Recepción:** Optimizado para monitores Desktop (`1280px+`) con operación intensiva de teclado y ratón.
   - **Profesionales:** Optimizado para Desktop y **Tablet horizontal (`1024px+`)** para médicos que consultan o realizan ultrassom junto a la camilla.
6. **Accesibilidad (WCAG 2.1 AA):** Contraste mínimo 4.5:1, tamaños de fuente legibles (mín. `14px` en formularios densos, `16px` en lectura clínica), navegación completa por teclado.

---

## 2. Inventario Completo de Pantallas

| ID | Pantalla (Nombre UI PT-BR) | Workspace / Rol | Propósito Principal |
| :--- | :--- | :--- | :--- |
| `SCR-01` | **Login** | Global | Autenticación por e-mail/CPF y contraseña, recuperación de acceso. |
| `SCR-02` | **Seleção de Contexto / Consultório** | `MEDICO`, `PSICOLOGO`, Multi-rol | Selección de consultorio del día (ej. *Consultório 02*) y modo activo si el usuario tiene doble rol (`MEDICO` / `ADMIN`). |
| `SCR-03` | **Agenda do Dia / Semana** | `SECRETARIA` | Grilla multi-profissional por columnas, creación de citas, encaixes, cancelaciones y bloqueos. |
| `SCR-04` | **Busca Rápida & Cadastro de Paciente** | `SECRETARIA` (edición) / Clínicos (lectura) | Búsqueda global (`Ctrl+K`) y formulario completo e-SUS APS con validación de CPF/CNS y duplicados. |
| `SCR-05` | **Painel de Sala de Espera & Encaminhamento** | `SECRETARIA` | Tablero en tiempo real de pacientes del día, prioridades, tiempos de espera, asignación a médico/consultorio y alertas de retorno. |
| `SCR-06` | **Minha Fila Hoje** | `MEDICO`, `PSICOLOGO` | Lista en tiempo real de pacientes encaminhados al profesional, botón **"Chamar Paciente"** y estado del consultorio. |
| `SCR-07` | **Tela de Atendimento (Prontuário)** | `MEDICO`, `PSICOLOGO` | Workspace principal de consulta: header fijo con alergias + timeline de historial + área de registro clínico. |
| `SCR-08` | **Módulos de Especialidade (Subvistas)** | `MEDICO`, `PSICOLOGO` | Formularios dinámicos dentro de `SCR-07`: Clínica Geral (SOAP), Psicologia (Sigilo), Alergologia (Prick/Imunoterapia/Anafilaxia), Ultrassonografia (Laudo/Imagens). |
| `SCR-09` | **Emissão de Documentos & Pós-Consulta** | `MEDICO`, `PSICOLOGO` | Modal/drawer para emitir Receita, Atestado, Pedido de Exames, Laudo, Encaminhamento Interno y Sugestão de Retorno con vista previa PDF. |
| `SCR-10` | **Histórico Longitudinal do Paciente** | `MEDICO`, `PSICOLOGO` | Vista cronológica filtrable de atenciones, exámenes y documentos previos (aislando Psicología). |
| `SCR-11` | **Painel de Chamada (TV Sala de Espera)** | Público *(Fase 2 / Opcional)* | Pantalla de TV en recepción que muestra paciente llamado y consultorio con opción de modo privacidad. |
| `SCR-12` | **Gestão de Profissionais e Usuários** | `ADMIN` | Alta/baja de cuentas, roles, CRM/CRP, especialidades y permisos de doble rol. |
| `SCR-13` | **Gestão de Consultórios e Especialidades** | `ADMIN` | Alta de salas físicas, especialidades, duraciones por defecto y colores de agenda. |
| `SCR-14` | **Grade de Horários e Bloqueios** | `ADMIN` | Configuración de turnos semanales por profesional, feriados y vacaciones. |
| `SCR-15` | **Templates de Laudos e Documentos** | `ADMIN`, `MEDICO` | Editor de plantillas de laudos de ultrassom, membrete institucional y textos frecuentes. |
| `SCR-16` | **Auditoria e Indicadores Operacionais** | `ADMIN` | Métricas de operación (tiempos de espera, volumen, ausentismo) y visor filtrable de logs de auditoría. |
| `SCR-17` | **Prontuário (somente leitura)** | `MEDICO`, `PSICOLOGO` | `/pacientes/[patientId]/prontuario`: cabecera de resumen, línea de tiempo, exámenes y documentos emitidos, sin ninguna edición. Sin atendimento hoy, pide primero el motivo del acceso (spec 03, D5). A una psicóloga solo le muestra sus propias sesiones. |

---

## 2.1 Navegación por rol y sistema de componentes (spec 05, 2026-12-12)

La pulida completa de la UI (spec 05) fijó una sola gramática de navegación. Lo que sigue describe lo que hay en el código a esa fecha.

### Barra de la aplicación

De izquierda a derecha: marca CuraDesk → nombre de la clínica activa (solo texto) → navegación del rol → "Buscar paciente" (`Ctrl K`) → menú de cuenta. Desde 1024 px ocupa **una sola fila de 64 px**; con más de cinco entradas (ADMIN + DOCTOR) las agrupa en dos menús, "Atendimento" y "Clínica", en lugar de partir la fila. Por debajo de 1024 px es una barra de **56 px** con el botón "Menu" (cajón de navegación sobre `<dialog>` modal), la marca, la búsqueda y la cuenta. Su altura se publica en `--app-header-h`, y las cabeceras pegajosas del workspace (paciente, alergias) se colocan debajo con la utilidad `top-app-header`, así la franja de alergias nunca queda tapada al hacer scroll.

El **menú de cuenta** agrupa nombre, conselho, roles (texto), clínica activa y "Trocar clínica ou usar convite", "Alterar senha", "Verificação em duas etapas" (con los dispositivos lembrados), "Atalhos do teclado (?)", "Bloquear tela" y "Sair".

### Mapa por rol

| Rol | Navegación principal | Sub-navegación | Aterriza en |
| :--- | :--- | :--- | :--- |
| `SECRETARY` | Recepção · Agenda · Pacientes · Caixa | Agenda: Dia / Semana / Lista | `/recepcao` |
| `DOCTOR` | Início · Pacientes (abre la búsqueda) · Modelos | Início: "Fila e agenda" y "Pendências" (columnas desde 1280 px, pestañas por debajo) | `/atendimento` |
| `PSYCHOLOGIST` | Início · Pacientes · Modelos | Igual que `DOCTOR`, sin nada médico | `/atendimento` |
| `ADMIN` (solo) | Administração | Visão geral · Equipe e convites · Clínica · Consultórios e especialidades · Registro de atividades | `/admin` |
| `ADMIN` + `DOCTOR` | Atendimento (Início · Pacientes · Modelos) · Clínica (Recepção · Agenda · Cadastro · Caixa · Administração; "Cadastro" es `/recepcao/pacientes`, porque su "Pacientes" es Meus pacientes) | Como arriba | `/atendimento` |
| `ADMIN` + `SECRETARY` | Recepção · Agenda · Pacientes · Caixa · Administração | Como arriba | `/recepcao` |

### Rutas de recepción y administración

- Recepción: `/recepcao` (sala de espera; "Painel TV" vive en su cabecera), `/recepcao/agenda` (día), `/recepcao/agenda/semana`, `/recepcao/agenda/lista` y `/recepcao/pacientes`. Son rutas con `Link` y `aria-current`, no pestañas: se pueden enlazar y el botón "Atrás" funciona. Desde 09/03 (2026-12-12) la barra de la aplicación es su única navegación: la página no repite las secciones con un `SubNav` y su título nombra la sección como la barra ("Recepção", "Agenda", "Pacientes"). La ficha de un paciente sigue en `/recepcao?paciente=<id>` (la abre la búsqueda `Ctrl+K`).
- Administración: `/admin` (Visão geral), `/admin/equipe`, `/admin/clinica`, `/admin/consultorios` y `/admin/auditoria`, con la sub-navegación lateral desde 1024 px y desplegable por debajo.

### Componentes

Las pantallas se construyen con las primitivas de `src/components/ui/` (documentadas en `DESIGN.md`): `Button`/`ButtonLink` (una sola acción primaria jade por contexto), `StatusBadge` (vocabulario único de estados: `WAITING` es "Aguardando" en todas partes; un pago cancelado es "Estornado", también en el recibo PDF y el CSV), `Panel`, `PageHeader`, `SubNav` (secciones con URL), `Tabs` (paneles en la misma URL; con `splitFrom="xl"` se vuelven columnas en pantallas anchas), `EmptyState`, `LoadingState`, `InlineAlert`, `Field`, `DialogFrame` y `ActionMenu` (acciones secundarias y destructivas de filas y tarjetas). Nada baja de 12 px (`text-xs`): el trinquete `tinyText` de `eslint-rules/ratchets.json` está vacío y no admite excepciones nuevas.

### Responsive

Escritorio 1280 px+ (recepción), tablet horizontal 1024 px (profesionales) y móvil 390 px "sin desbordamiento y legible" (decisión D-A). La puerta `e2e/ui-responsive.spec.ts` recorre cada ruta de `SECRETARY`, `DOCTOR`, `PSYCHOLOGIST` (con MFA) y `ADMIN` + `DOCTOR` a 1440, 1024 y 390 px y falla si hay desbordamiento horizontal, una violación axe `serious`/`critical`, una barra más alta de 64 px (≥ 1024) o 56 px (390), o si la franja de alergias del workspace sale de la vista tras hacer scroll.

---

## 3. Especificación Funcional y Wireframes por Workspace

### 3.1 Workspace da Secretária (Recepção)

#### `SCR-05` — Painel de Sala de Espera & Encaminhamento (Pantalla Principal de Recepción)
- **Propósito:** Ser el "centro de control" en tiempo real de la clínica.
- **Elementos clave:**
  - **Barra superior:** Buscador global (`Ctrl+K`), botón `+ Novo Paciente`, botón `+ Encaixe Rápido`, filtro por profesional/especialidad y estado de conexión en tiempo real (`● Conectado`).
  - **Tarjetas de paciente:** Muestran nombre (y Nome Social si existe), hora agendada, profesional/consultorio asignado, **badges de prioridad legal** (`80+`, `60+`, `Gestante`, `PCD`, `Urgência`), y **cronómetro de espera** con código de color:
    - Verde: `< 15 min`
    - Amarillo: `15–30 min`
    - Rojo: `> 30 min`
  - **Acción de Encaminhar / Reencaminhar:** Clic rápido (o drag-and-drop sobre la columna/chip del profesional) abre un popover con Médico + Consultório activo + botón `Encaminhar`.
  - **Bandeja lateral "Ações Pós-Consulta":** Muestra en tiempo real cuando un médico finaliza una consulta con *Sugestão de Retorno*, *Encaminhamento Interno* o *Laudo de Ultrassom liberado para impressão*.

```text
+---------------------------------------------------------------------------------------------------+
| [Clínica Chang]  [ Buscar paciente (Ctrl+K)... ]  [+ Novo Paciente] [+ Encaixe]   Maria (Recepção)|
+---------------------------------------------------------------------------------------------------+
|  AGENDA HOJE (28)  |  SALA DE ESPERA (6)  |  EM ATENDIMENTO (3)  |  PÓS-CONSULTA / PENDÊNCIAS (2) |
+--------------------+----------------------+----------------------+--------------------------------+
| 09:00 João Silva   | [★ 80+] Maria Souza  | ● Cons. 01 - Dra Ana | ✔ Carlos Lima (Clín. Geral)    |
|  Clín. Geral       |  Dra. Ana | Cons. 01 |   Pedro Rocha (18m)  |   ↳ Retorno sugerido: 30 dias  |
|  [Fazer Check-in]  |  Espera: 22m (AMAR)  |   Clínica Geral      |   [Agendar Retorno]            |
|                    |  [Reencaminhar]      |                      |                                |
| 09:15 Ana Costa    |                      | ● Cons. 02 - Dr Rui  | ✔ Lucia Dias (Ultrassom)       |
|  Psicologia        | [Gestante] Carla Luz |   Bruno Alves (12m)  |   ↳ Laudo liberado p/ entrega  |
|  [Fazer Check-in]  |  Dr. Rui | Sala US   |   Ultrassonografia   |   [Imprimir Laudo PDF]         |
|                    |  Espera: 08m (VERDE) |                      |                                |
| 09:30 Lucas Melo   |  [Reencaminhar]      | ● Cons. 03 - Psi Lea |                                |
|  Alergologia       |                      |   [Paciente] (35m)   |                                |
|  [Fazer Check-in]  | ⚠ CHAMADO (09:18)    |   Psicologia         |                                |
|                    |  José Neto → Cons.01 |                      |                                |
+---------------------------------------------------------------------------------------------------+
```

#### `SCR-03` — Agenda do Dia / Semana
- Vista por columnas (1 columna por profesional o consultorio) con bloques coloreados por especialidad/estado (`Agendado`, `Aguardando`, `Em Atendimento`, `Finalizado`, `Faltou`).
- Al hacer clic en un espacio vacío, abre drawer lateral de **Agendamento Rápido** (paciente + tipo + duración precargada por especialidad + observaciones administrativas).
- Indicador visual cuando otra secretaria está editando o acaba de reservar un slot.

#### `SCR-04` — Cadastro de Paciente (e-SUS APS)
- Organizado en 3 pestañas/secciones claras para no saturar:
  1. **Dados Essenciais (Obligatorios en 30 seg):** Nome Completo, Nome Social (opcional), Data de Nascimento (calcula edad y sugiere `Idoso 60+` / `80+` o exige `Responsável Legal` si `< 18`), CPF (con máscara y validación de dígito), CNS, Telefone/WhatsApp.
  2. **Dados e-SUS & Endereço:** Sexo biológico, Identidade de Gênero, Nome da Mãe, Raça/Cor, CEP (autocompleta logradouro/bairro/cidade-BA).
  3. **Responsável Legal & LGPD:** Campos condicionales para menores, contacto de emergencia, casilla de ciencia de privacidad LGPD.
- **Banner anti-duplicados:** Al escribir CPF o Nome + Data de Nascimento, si existe coincidencia muestra *"Já existe um cadastro semelhante: [Ver Paciente]"*.

---

### 3.2 Workspace do Profissional (Médico / Psicólogo)

#### `SCR-06` — Minha Fila Hoje
- Vista limpia y enfocada únicamente en los pacientes asignados al profesional en el día.
- Selector superior de consultorio activo (ej. `Atendendo em: Consultório 01`).
- Lista ordenada automáticamente por **Prioridad Legal > Hora de Check-in / Hora Agendada**.
- Cada fila muestra: Prioridad, Nombre, Edad, Tipo (`1ª Vez` / `Retorno` / `Encaixe`), Tiempo de espera y botón primario **`Chamar Paciente`**.
- Una vez llamado (`CHAMADO`), el botón cambia a **`Iniciar Atendimento`** (primario) y **`Chamar Novamente`** / **`Não Compareceu`** (secundarios).

#### `SCR-07` y `SCR-08` — Tela de Atendimento (Prontuário & Especialidades)
- **Layout de 3 zonas:**
  1. **Header Clínico Fijo (siempre visible):** Nombre, edad, sexo, tipo de consulta, **Banner Rojo de Alergias** (ej. `⚠ ALERGIAS: Dipirona (Anafilaxia), Amendoim (Grave)`) con acceso rápido para agregar nueva alergia, y botón de estado de autoguardado (`Salvo às 09:24`).
  2. **Panel Izquierdo (Colapsable — 280px):** Timeline de atenciones previas en la clínica (solo especialidades médicas para `MEDICO`; solo sesiones propias para `PSICOLOGO`), lista de medicamentos en uso y problemas activos.
  3. **Área Central (Registro de la Consulta):** Pestañas dinámicas según la especialidad de la cita.

```text
+---------------------------------------------------------------------------------------------------+
| ← Minha Fila | JOÃO SILVA (42a, M) • CPF 123.***.***-45 • Retorno          [● Salvo 09:24] [Finalizar]
| [⚠ ALERGIAS: Dipirona (Grave - Anafilaxia), Camarão (Moderada)] [+ Adicionar Alergia]             |
+----------------------------+----------------------------------------------------------------------+
| HISTÓRICO & RESUMO         |  [SOAP / Evolução]  [Sinais Vitais]  [Módulo Especialidade]  [Docs]  |
|                            +----------------------------------------------------------------------+
| • Medicamentos em uso:     |  S — Subjetivo (Queixa principal / HDA)                              |
|   - Losartana 50mg (1x/d)  |  +----------------------------------------------------------------+  |
|                            |  | Paciente relata melhora da rinite após início de...            |  |
| • Atendimentos anteriores: |  +----------------------------------------------------------------+  |
|   12/10/2026 - Alergologia |  O — Objetivo (Exame físico)                                         |
|   04/09/2026 - Ultrassom   |  +----------------------------------------------------------------+  |
|   15/07/2026 - Clín. Geral |  | PA 120/80 | FC 72 | SpO2 99% | Ausculta pulmonar limpa...      |  |
|                            |  +----------------------------------------------------------------+  |
| [Ver Histórico Completo]   |  A — Avaliação (CID-10 / CIAP-2)                                     |
|                            |  [ Buscar CID-10 / CIAP-2... ]  Chips: [J30.4 Rinite alérgica x]     |
|                            |  P — Plano / Conduta                                                 |
|                            |  +----------------------------------------------------------------+  |
|                            |  | Manter esquema de imunoterapia. Solicitar IgE total...         |  |
|                            |  +----------------------------------------------------------------+  |
|                            |  [+ Receita] [+ Atestado] [+ Exames] [+ Encaminhar] [Sugerir Retorno]|
+----------------------------+----------------------------------------------------------------------+
```

- **Particularidades por Especialidad en `SCR-08`:**
  - **Psicologia:** Reemplaza SOAP por *Anamnese Psicológica*, *Evolução da Sessão* y *Plano Terapêutico*. Barra superior muestra badge violeta/índigo `🔒 Prontuário Psicológico Sigiloso (CRP)`.
  - **Alergologia:** Añade pestañas *Prick Test* (grilla rápida con controles Pos/Neg y pápula/eritema en mm), *Imunoterapia/Vacinas* (historial de dosis + temporizador de observación 30 min) y botón directo *Gerar Plano de Anafilaxia*.
  - **Ultrassonografia:** Muestra selector de *Template de Laudo* arriba, editor estructurado por órgano/región con mediciones rápidas, zona de drag-and-drop para **Imagens/PDFs** del ecógrafo, y casilla `☑ Liberar laudo para entrega na recepção`.

#### `SCR-09` — Emissão de Documentos & Pós-Consulta
- Drawer lateral o modal limpio que no saca al médico de la consulta.
- Permite emitir en segundos: **Receita**, **Atestado**, **Pedido de Exames**, **Laudo de Ultrassom**, **Declaração Psicológica**, **Encaminhamento Interno** y **Sugestão de Retorno** (`15d`, `30d`, `60d`, `Data específica`).
- Incluye botón **Visualizar PDF / Imprimir** (formato A4 o A5 térmico/receituário).

---

### 3.3 Painel de Chamada — TV Sala de Espera (`SCR-11`, Fase 2 / Opcional)

- Diseñado para pantallas TV 16:9 (1080p) en la sala de espera, en modo kiosko de solo lectura.
- **Modo Privacidade (Configurable por clínica):**
  - *Estándar:* Muestra Nome Completo + Consultório (ej. `MARIA SOUZA — CONSULTÓRIO 01`).
  - *Privacidade Reforçada:* Oculta el nombre de la especialidad (especialmente Psicologia) o muestra solo Primer Nombre + Iniciales / Senha (ej. `MARIA S. — CONSULTÓRIO 03`), evitando exposición estigmatizante en sala de espera.

```text
+---------------------------------------------------------------------------------+
|  CLÍNICA CHANG                                                    09:24 • 26/11 |
+-----------------------------------------------------+---------------------------+
|                                                     |  ÚLTIMAS CHAMADAS         |
|                   CHAMANDO AGORA                    |  -----------------------  |
|                                                     |  PEDRO ROCHA              |
|                  MARIA DE SOUZA                     |  Consultório 01   09:10   |
|                                                     |  -----------------------  |
|                  CONSULTÓRIO 01                     |  BRUNO ALVES              |
|                   Dra. Ana Lima                     |  Sala Ultrassom   09:05   |
|                                                     |  -----------------------  |
|                                                     |  CARLA LUZ                |
|                                                     |  Consultório 03   08:55   |
+-----------------------------------------------------+---------------------------+
```

---

### 3.4 Painel Administrativo (`SCR-12` a `SCR-16`)

- **Navegación lateral clara** (rutas `/admin/<sección>` desde la spec 05, ver §2.1): *Visão geral*, *Equipe e convites*, *Clínica*, *Consultórios e especialidades* y *Registro de atividades*. Los horarios y bloqueios se configuran desde la Agenda de recepción.
- **Gestión de Usuarios (`SCR-12`):** Permite asignar múltiples roles (ej. marcar `ADMIN` + `MEDICO` con registro CRM), activar/inactivar usuarios y ver estado de sesiones activas.
- **Auditoría (`SCR-16`, *Registro de atividades*):** Tabla filtrable por persona, tipo de actividad (*Leitura*, *Escrita*, *Acesso*, *Administração*), área y período; los filtros quedan en la URL. Cada acción se muestra con su rótulo pt-BR, nunca con su código. Desde 09/04 los eventos repetidos consecutivos de la misma persona, acción y recurso se agrupan en una fila ("Lista de pacientes consultada · 4 eventos", con el intervalo de horas) que se despliega en una fila por evento; el pie cuenta siempre todos los eventos y la agrupación es solo de la vista (`audit_logs` no cambia). **Nunca** muestra contenido clínico, solo metadatos de acceso. *Exportar CSV* descarga cada evento que cumple los filtros, sin agrupar, con el rótulo y el código de la acción, para cumplimiento LGPD.

---

## 4. Atajos de Teclado y Micro-Interacciones Clave

Todos los atajos salen de un único mapa declarativo (`src/lib/client/shortcuts/shortcut-map.ts`, spec 03 D11) que lee el hook `useShortcuts`. Usan la tecla física (`event.code`), así que no dependen del layout del teclado (ABNT2 o US); en macOS `Cmd` sustituye a `Ctrl`; ignoran la composición IME y no actúan mientras haya abierto un diálogo ajeno. El diálogo **"Atalhos do teclado"** (`?`) se genera desde ese mismo mapa, y un test comprueba que no hay dos atajos con la misma combinación en el mismo contexto.

| Atajo | Contexto | Acción |
| :--- | :--- | :--- |
| `Ctrl+K`, `/` | Global | Busca de paciente (CPF, CNS, nombre, teléfono). |
| `Alt+C` | Início del profesional (`SCR-06`) | Chamar próximo paciente de la fila. |
| `Ctrl+S` | Workspace (`SCR-07`) | Salvar rascunho de inmediato. |
| `Alt+1`…`Alt+4` | Workspace | Foco en S / O / A / P. |
| `Alt+V` · `Alt+D` · `Alt+R` · `Alt+E` | Workspace | Sinais vitais · Búsqueda de CID-10/CIAP-2 · Nova receita · Pedido de exames. |
| `Alt+S` | Workspace (tablet) | Mostrar/ocultar resumo. |
| `Ctrl+Espaço` · `.atalho`+`Tab` | Campo SOAP | Snippets (`SOAP_SNIPPET`): selector filtrado por sección o expansión del atajo en el cursor, deshecha con un solo `Ctrl+Z`. |
| `Ctrl+Enter` | Panel de documentos | Emitir. |
| `Ctrl+Shift+Enter` | Workspace | Assinar, finalizar e chamar próximo. |
| `Alt+T` | Fila de recepción | Triagem del paciente con foco. |
| `?` | Global (fuera de campos) | Ayuda de atajos ("Atalhos do teclado"). |

En la búsqueda de CID (combobox "Buscar CID-10 ou CIAP-2"): `↑`/`↓` recorren la lista, `Enter` añade el código (principal si no hay ninguno; si no, secundario), `Shift+Enter` lo añade como principal, `Backspace` con el campo vacío quita el último código y `Esc` cierra la lista.

Cada atajo entra en el mapa con el ticket que implementa su acción; el diálogo `?` solo lista los que ya funcionan.

`Ctrl+Enter` del constructor de receta solo emite sin `Shift` ni `Alt`: `Ctrl+Shift+Enter` llega al cierre aunque el foco esté en la receta, y no vuelve a emitirla.

**El foco sigue a la consulta (spec 03, ticket 18).** En el Início, cuando el médico llama a un paciente (`Alt+C` o "Chamar"), el foco pasa a su "Iniciar Atendimento"; al iniciar, pasa a "Abrir Prontuário Clínico". Así, `Alt+C`, `Enter` y `Enter` llevan de la fila al prontuario sin clic ni `Tab`. "Assinar, finalizar e chamar próximo" vuelve al Início con el foco en "Iniciar Atendimento" del paciente llamado.

**Triagem en O (spec 03, D3 y ticket 18).** La tarjeta "Coletado na recepção às HH:MM por <nome>" está en los sinais vitais de O. Si el borrador aún no tiene ningún sinal vital, los valores de la triaje se copian solos al abrir el prontuario, con `vital_signs.triageId`, y la tarjeta lo indica: *"Sinais vitais preenchidos com a triagem. Revise e edite se necessário."* Siguen siendo editables. Si el médico ya escribió algún valor, no se sobrescribe nada: la tarjeta ofrece "Usar no prontuário", que copia la triaje encima de lo escrito.

### Consulta típica y accesibilidad (puerta de la spec 03)
- **Techo de acciones.** El E2E `e2e/typical-consult.spec.ts` recorre una consulta de Clínica Geral con triaje de recepción (Chamar → Iniciar → Abrir prontuário → `.exn`+`Tab` → CID `Enter` → Documentos → favorito `Enter` → `Ctrl+Enter` → "Assinar, finalizar e chamar próximo" → `Enter`) y afirma **≤ 10 acciones** (clics y teclas; escribir texto no cuenta) y **≤ 8 clics**. El 2026-12-11 midió **10 acciones, 5 de ellas clics** (eran 14 en el ticket 01 y 20–25 en la auditoría).
- **Solo teclado.** Un segundo escenario hace la misma consulta sin ningún clic después del login: `Alt+C`, `Enter`, `Enter`, `Alt+1`, `Alt+2`, `.exn`+`Tab`, `Alt+D`, `Alt+R`, `Ctrl+Enter`, `Ctrl+Shift+Enter` y `Enter`.
- **axe.** Ese escenario pasa `@axe-core/playwright` (reglas WCAG 2.x A y AA) por el Início, el workspace, el prontuario de lectura (`SCR-17`), la paleta `Ctrl+K`, el formulario de triaje y el diálogo de cierre. No admite ninguna violación `serious` ni `critical`. Los nombres accesibles de los botones empiezan por su texto visible ("Faltou: registrar falta de…", "Resolver <problema>"), y el texto secundario usa como mínimo `#263547` al 80 % sobre blanco, por contraste.

**Búsqueda de pacientes (`Ctrl+K`, o `/` fuera de un campo editable; spec 03 D5, [ADR 0003](./adr/0003-acceso-al-prontuario-sin-atendimento-asignado.md)).** Es una paleta global del `AppShell` con `combobox` y `listbox` (`aria-activedescendant`): desde 3 caracteres, con debounce, busca por nombre, CPF, CNS o teléfono reutilizando `GET /patients` (audita `PATIENTS_LISTED`). Cada resultado muestra el nombre, la edad y el CPF enmascarado (`***.456.789-**`). `↑`/`↓` recorren la lista, `Enter` abre el destino y `Esc` cierra y devuelve el foco donde estaba. Con `Enter`:
- Un clínico con un atendimento asignado hoy para ese paciente va al workspace (`/atendimento/[encounterId]`).
- Un clínico sin atendimento asignado va al prontuario de lectura (`SCR-17`), que abre el diálogo "Motivo do acesso ao prontuário" al recibir `CHART_ACCESS_REASON_REQUIRED`; "Voltar" regresa a la fila.
- Una secretaria (o una ADMIN) va a la ficha del paciente en recepción (`/recepcao?paciente=`).

### Estados Vacíos y Manejo de Errores
- **Fila vacía:** Mensaje amigable (*"Nenhum paciente aguardando no momento. Você será notificado assim que a recepção encaminhar o próximo."*) sin ruido visual.
- **Conflicto de concurrencia en recepción:** Toast informativo en amarillo con recarga automática de la tarjeta afectada (nunca sobrescribe silenciosamente el trabajo de otra secretaria).
- **Caída momentánea de red:** Banner discreto superior (*"Conexão instável — salvando rascunho localmente..."*) con reintento automático al restablecer conexión.
