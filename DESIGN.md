---
name: CuraDesk
description: Gestión clínica y Prontuário Eletrônico para clínicas ambulatorias de Bahia; identidad "B · Acolhida".
colors:
  jade-action: "#028058"
  jade-deep: "#016747"
  jade-wash: "#edfbf3"
  lavender-focus: "#bfb2f9"
  lavender-ring: "#6d60a1"
  ink: "#141a18"
  ink-soft: "#505754"
  ink-muted: "#6e7572"
  hairline: "#e0e8e5"
  control-border: "#ced6d3"
  paper: "#f4fcf9"
  surface: "#ffffff"
  danger-solid: "#ca0521"
  danger-text: "#980316"
  danger-bg: "#fef0ee"
  warning-text: "#6f4502"
  warning-bg: "#fdf1e5"
  success-solid: "#338004"
  success-text: "#245f01"
  success-bg: "#ecf7e9"
  info-text: "#19508f"
  info-bg: "#ecf4ff"
typography:
  headline:
    fontFamily: "Sora, IBM Plex Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: "2rem"
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Sora, IBM Plex Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: "1.625rem"
    letterSpacing: "-0.015em"
  body-clinical:
    fontFamily: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: "1.5rem"
  body:
    fontFamily: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  label:
    fontFamily: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: "1.25rem"
  meta:
    fontFamily: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: "1rem"
rounded:
  md: "6px"
  lg: "8px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.jade-action}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.jade-deep}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  button-ghost:
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-danger:
    backgroundColor: "{colors.danger-solid}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  input-invalid:
    backgroundColor: "{colors.danger-bg}"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "16px"
  status-badge:
    rounded: "{rounded.full}"
    padding: "2px 8px"
    typography: "{typography.meta}"
  critical-badge:
    backgroundColor: "{colors.danger-solid}"
    textColor: "{colors.surface}"
    rounded: "{rounded.full}"
---

# Design System: CuraDesk

## Overview

**Creative North Star: "La sala de espera tranquila"**

CuraDesk es una herramienta de trabajo (modo *Operate*): la recepcionista atiende el mostrador y el teléfono a la vez, el médico escribe con el paciente delante. La interfaz acoge sin distraer: superficies blancas sobre un papel verde muy pálido, una sola acción jade por contexto, el lavanda solo donde está el foco del teclado y en el interior de la marca. La personalidad vive en los detalles (el arco de la marca, el foco lavanda, el jade de la acción principal), no en decoración.

La densidad es la de una mesa de trabajo, no la de un folleto: texto de 14 px para la interfaz, 16 px para leer lo clínico, 12 px solo para metadatos. La seguridad clínica manda sobre la limpieza visual: alergias, valores críticos, prioridades legales y la cinta del Prontuário Psicológico se ven siempre, con la misma forma en todas partes.

Las primitivas de `src/components/ui/` son la gramática compartida (spec 05, D2). Tienen pocas variantes y no aceptan `className`: si una pantalla necesita otra forma, se discute aquí antes de inventarla.

**Key Characteristics:**
- Una acción primaria (jade) por contexto; las demás, secundarias o en "Mais ações".
- Rojo reservado al peligro clínico y a confirmar lo destructivo.
- Estado = icono + palabra + tono; nunca solo color.
- Sentence case en todo el texto, pt-BR sin jerga técnica.
- Teclado primero: foco visible lavanda, atajos, menús con flechas.

## Colors

Una paleta de jade con neutros teñidos de verde, un acento lavanda para el foco y semánticos clínicos separados del jade. Los valores normativos están en `src/lib/brand/tokens.ts` y `src/app/globals.css` (`@theme`); el frontmatter recoge los que usan las primitivas.

### Primary
- **Jade de acción** (`jade-action`): el fondo del único botón primario de un contexto, la pestaña o sección actual y el subrayado de la navegación.
- **Jade profundo** (`jade-deep`): enlaces, texto de la sección actual y el *hover* del primario.
- **Lavado jade** (`jade-wash`): fondo del estado "en curso" (Em atendimento, Confirmado).

### Secondary
- **Lavanda de umbral** (`lavender-focus`): selección de texto y el interior de la marca. No pinta controles.
- **Anillo lavanda** (`lavender-ring`): el contorno de foco de teclado (2 px, separado 2 px), con contraste ≥ 3:1 sobre blanco y sobre el papel.

### Neutral
- **Tinta** (`ink`): texto principal.
- **Tinta suave** (`ink-soft`) y **tinta apagada** (`ink-muted`): texto secundario y metadatos; nunca para texto de menos de 14 px sobre fondos tintados.
- **Filete** (`hairline`) y **borde de control** (`control-border`): divisores de paneles y bordes de botones secundarios y campos.
- **Papel** (`paper`): el fondo de la página. **Superficie** (`surface`): paneles, diálogos, menús.

### Semánticos
- **Peligro** (`danger-*`): valor crítico (rojo sólido + octágono + "Crítico"), alergias, errores de validación y la confirmación de una acción destructiva.
- **Aviso** (`warning-*`): lo que espera a alguien (Aguardando, Pendente, Rascunho) y avisos no bloqueantes.
- **Éxito** (`success-*`): lo terminado (Finalizado, Assinado, Pago). Es otro verde, distinto del jade, para que "hecho" no se confunda con "acción".
- **Información** (`info-*`): lo programado (Agendado, Chamado) y avisos neutros.

**The Red Means Danger Rule.** El rojo solo aparece ante un riesgo clínico, un error o la confirmación de algo destructivo. Ningún estado de flujo (Faltou, Cancelado) es rojo, y una acción destructiva nunca es el botón visible por defecto de una fila.

**The No Native Hue Rule.** Ningún matiz propio de Tailwind (`slate`, `red`, `amber`, `emerald`…) en la interfaz: solo los tokens de la marca. `brand-tokens.test.ts` lo vigila.

## Typography

**Display Font:** Sora (con IBM Plex Sans y la sans del sistema)
**Body Font:** IBM Plex Sans (con la sans del sistema)

**Character:** Sora da a los títulos una geometría amable y abierta; IBM Plex Sans es sobria, muy legible en tamaños densos y tiene cifras claras para horas, CPF y dosis.

### Hierarchy
- **Headline** (Sora 600, 24 px / 32 px, `text-2xl`): el `h1` de la página, uno por pantalla.
- **Title** (Sora 600, 18 px / 26 px, `text-lg`; 16 px en paneles): `h2` de diálogos y paneles.
- **Body clinical** (Plex 400, 16 px / 24 px, `text-base`): SOAP, prontuario, documentos; líneas de 65–75 caracteres.
- **Body** (Plex 400, 14 px / 20 px, `text-sm`): la interfaz densa (tablas, formularios, menús, botones).
- **Label** (Plex 500, 14 px): etiquetas de campos y botones.
- **Meta** (Plex 400, 12 px / 16 px, `text-xs`): solo metadatos (hora de llegada, autor, badges).

**The 12 px Floor Rule.** Nada por debajo de `text-xs` (12 px). La regla de lint `no-tiny-text` (`eslint-rules/no-tiny-text.mjs`) rechaza `text-[10px]`, `text-[11px]` y sus equivalentes en `rem`. Desde el 2026-12-12 ningún fichero los usa y la lista `tinyText` de `eslint-rules/ratchets.json` está vacía: no se añaden excepciones.

**The Sentence Case Rule.** Títulos, botones, pestañas y badges en *sentence case* ("Sala de espera", no "Sala De Espera"). Sin `uppercase` ni `capitalize` de CSS: las fechas se escriben con `formatLongDatePtBr`/`formatWeekdayPtBr` (`src/lib/format/dates.ts`), con mayúscula solo cuando abren la frase.

## Layout

Escritorio de recepción a 1280 px o más; tablet horizontal de 1024 px para los profesionales; a 390 px todas las rutas son legibles y sin desbordamiento horizontal (consulta rápida, no flujo principal). La TV se diseña para 1920×1080.

- Ritmo de espaciado en múltiplos de 4 px: 8 px dentro de un grupo, 16 px entre bloques de un panel, 24 px entre paneles.
- La página: `PageHeader` (h1, descripción, acciones, `SubNav`) y debajo paneles sobre el papel. Las cabeceras pegajosas se colocan bajo la barra de la app con `--app-header-h` (spec 05, ticket 02).
- Objetivos táctiles de 44 px en `pointer: coarse` (botones, campos, pestañas, ítems de menú).
- Las tablas que no caben pasan a lista apilada con etiquetas mediante `@container`; si quedan como tabla, su región desplazable lleva nombre accesible.

## Elevation & Depth

El sistema es plano: la profundidad la dan el papel frente a la superficie blanca y los filetes de 1 px. La sombra solo aparece en lo que flota sobre la página.

### Shadow Vocabulary
- **Menú flotante** (`shadow-lg` de Tailwind): `ActionMenu` y desplegables.
- **Diálogo** (`shadow-xl`): `DialogFrame`, sobre un fondo `rgb(20 26 24 / 0.45)` con desenfoque de 2 px.

**The Flat Panel Rule.** Los paneles no llevan sombra ni se anidan: un panel dentro de otro se resuelve con espacio o un divisor.

## Shapes

Esquinas suaves y constantes: 6 px (`rounded-md`) en controles (botones, campos, ítems de menú), 8 px (`rounded-lg`) en paneles, diálogos, menús y avisos, y píldora (`rounded-full`) solo para badges. Bordes de 1 px en neutros; ninguna barra de color en un solo lado de una caja.

## Components

Todas viven en `src/components/ui/` y se importan desde su fichero. Ninguna acepta `className`.

### Buttons
- **Shape:** esquinas de 6 px; alturas de 32 px (`sm`, filas densas) y 40 px (`md`), 44 px en pantallas táctiles.
- **Primary:** jade de acción con texto blanco; una por contexto (la acción que la persona vino a hacer).
- **Secondary:** blanco con borde de control; el resto de acciones.
- **Ghost:** sin fondo; acciones de poco peso dentro de filas y barras.
- **Danger:** rojo sólido; solo dentro de una confirmación o en un `ActionMenu` (en el menú, texto rojo).
- **Hover / Focus:** el fondo se oscurece un paso; foco con el anillo lavanda.
- **Loading:** `loading` desactiva, marca `aria-busy` y cambia el icono por un *spinner*; la etiqueta no cambia.
- `ButtonLink` tiene el mismo aspecto para navegar (es un enlace).

### Status badges
- **Style:** píldora de 12 px con icono, borde del tono y fondo lavado.
- `StatusBadge` es el único vocabulario de estados (ver la tabla de abajo); `statusLabel()` da la misma etiqueta para filtros y anuncios.
- `CriticalBadge` y `PriorityBadge` se reexportan sin cambios desde `clinical-badges.ts`: su forma es parte del contrato clínico.

### Cards / Containers
- **Panel:** superficie blanca, borde de filete, esquinas de 8 px, cabecera opcional con `h2` y acciones (máximo una primaria), cuerpo con 16 px de margen interior.
- **PageHeader:** `h1`, una línea de contexto, acciones y la `SubNav` del área.

### Inputs / Fields
- **Field:** etiqueta encima, pista entre la etiqueta y el control (el teclado del móvil no la tapa), control de 6 px de radio con borde de control.
- **Focus:** borde jade y anillo lavanda.
- **Error:** solo tras salir del campo o enviar el formulario: fondo y borde de peligro, `aria-invalid` y el mensaje con icono enlazado por `aria-describedby`. Desaparece en cuanto el error se corrige.
- Sin *placeholders* numéricos en medidas: la unidad va en la etiqueta y el rango de referencia en la pista.

### Navigation
- **SubNav:** enlaces con `aria-current="page"` para secciones con URL propia; la actual en jade profundo con un subrayado jade de 2 px.
- **Tabs:** pestañas para paneles de la misma página; una sola parada de Tab, flechas, Inicio y Fin; solo se monta el panel visible (`mount="visited"` conserva los ya abiertos). Con `splitFrom="xl"` la fila de pestañas desaparece desde 1280 px y todos los paneles se ven a la vez como columnas de la rejilla de `panelsClassName` (Início: fila y agenda a la izquierda, pendencias a la derecha). Es la única forma de pestañas de la app: no se escriben `role="tab"` a mano.

### Feedback
- **InlineAlert:** info, éxito, aviso y error con icono y texto; los errores se anuncian con `role="alert"`, el resto con `role="status"`.
- **EmptyState:** qué está vacío y el siguiente paso.
- **LoadingState:** esqueleto con la forma del contenido, no un *spinner* en el centro; su pulso se detiene con movimiento reducido.

### Overlays
- **DialogFrame:** `<dialog>` modal nativo (sobre `ModalDialog`, que pide confirmación antes de descartar lo escrito); cabecera con `h2` y "×" con el nombre "Fechar", cuerpo con su propio *scroll* y pie con las acciones (secundaria primero, primaria a la derecha). Se marca con `data-autofocus` el primer campo o la acción segura de una confirmación destructiva. Al cerrar, el foco vuelve a quien lo abrió.
- **Cierre de diálogos (una sola regla, sin opción por diálogo):** Esc, la "×" y un clic fuera del diálogo cierran todos los diálogos. Si el usuario ya escribió en un campo (los buscadores no cuentan), cualquiera de esos cierres pide antes el `ConfirmDialog` "Descartar os dados digitados?", y recargar o cerrar la pestaña muestra el aviso `beforeunload` del navegador. En un `ConfirmDialog`, el clic fuera equivale a la opción segura. Nunca se cierra mientras está ocupado (`busy`).
- **Foco al cerrar:** vuelve a quien abrió el diálogo. Si ya no está en la página (la fila se recargó, el horario se ocupó), va al contenedor `data-focus-return="<clave única>"` más cercano que siga en ella (tarjeta, fila, columna; se busca también por su clave si se volvió a montar en otro lugar) y, si no hay ninguno, al `<main>`; nunca al `<body>`. Las tarjetas y filas con acciones que abren diálogos llevan `data-focus-return`.
- **Tour (`ProductTour`), excepción a la regla de cierre:** un clic en el fondo no cierra el tour; solo Esc, "Pular tour" y "Concluir". El fondo es la página que el tour está explicando, y un clic perdido no debe tirar el recorrido. El foco está en "Próximo" (o "Concluir") en cada paso, una vez colocada la tarjeta, así que Enter recorre el tour entero; entre dos pasos lo sostiene el propio `<dialog>`, nunca el `<body>`. El foco de luz deja el destino entero bajo la barra de la app (`--app-header-h` como `scroll-margin-top`). Esc o "Pular tour" al revisar un tour ya concluido en esta versión no cambian su resultado: sigue `COMPLETED`. "Pular tour" en la oferta lleva el foco al `<main>`.
- **ActionMenu:** el botón "Mais ações" (icono de tres puntos con nombre accesible que dice de quién son las acciones) abre un menú `popover="auto"` anclado con *anchor positioning* (y colocación por script donde no existe). Flechas, Inicio y Fin recorren los ítems; Esc y Tab lo cierran; elegir un ítem cierra el menú y devuelve el foco antes de ejecutar la acción.

### Status vocabulary

| Tipo | Estado | Etiqueta | Tono |
| :--- | :--- | :--- | :--- |
| encounter | `WAITING` | Aguardando | aviso |
| encounter | `CALLED` | Chamado | información |
| encounter | `IN_PROGRESS` | Em atendimento | en curso (jade) |
| encounter | `FINISHED` | Finalizado | éxito |
| encounter | `CANCELLED` | Cancelado | neutro |
| encounter | `NO_SHOW` | Faltou | neutro |
| appointment | `SCHEDULED` | Agendado | información |
| appointment | `CONFIRMED` | Confirmado | en curso (jade) |
| appointment | `CHECKED_IN` | Chegou | aviso |
| appointment | `COMPLETED` | Concluído | éxito |
| appointment | `CANCELLED` | Cancelado | neutro |
| appointment | `NO_SHOW` | Faltou | neutro |
| record | `DRAFT` | Rascunho | aviso |
| record | `SIGNED` | Assinado | éxito |
| payment | `PENDING` | Pendente | aviso |
| payment | `PAID` | Pago | éxito |
| payment | `CANCELLED` | Estornado | neutro |

`WAITING` se llama "Aguardando" en todas partes; "Na fila" deja de usarse (una cita con check-in es "Chegou" y el paciente en la fila es "Aguardando"). Un estado nuevo en un enum sin etiqueta rompe el *typecheck* y `status-badge.test.tsx`.

## Do's and Don'ts

### Do:
- **Do** usar una sola acción primaria (jade) por panel, diálogo o fila.
- **Do** llevar las acciones secundarias y destructivas de filas y tarjetas a `ActionMenu`, y confirmar las destructivas en un `DialogFrame` con el foco en la acción segura.
- **Do** escribir tamaños con la escala (`text-xs` a `text-2xl`) y radios con `rounded-md`, `rounded-lg` o `rounded-full` (la regla de lint `radius-scale` rechaza los demás).
- **Do** acompañar cada color de estado con icono y palabra.
- **Do** mostrar alergias, valores críticos y prioridades siempre, también a 390 px y al hacer *scroll*.
- **Do** dar a cada tarjeta o fila de la cola como mucho dos insignias, el estado y la prioridad legal (una prioridad normal no se muestra), con la espera a la derecha como texto con icono; profesional, sala, hora de llegada, edad, tipo de atención, nota y triagem van como texto secundario separado por `·` (`QueueCardHeading` y `QueueVisitFacts` en `src/components/shared/`, que comparten la recepción y "Próximos na fila").

### Don't:
- **Don't** usar `text-[10px]`, `text-[11px]` ni otro tamaño por debajo de 12 px.
- **Don't** pintar de rojo un estado de flujo ni poner "Excluir", "Cancelar", "Faltou" o "Inativar" como botón visible por defecto de una fila.
- **Don't** usar `uppercase` o `capitalize` de CSS para dar forma al texto.
- **Don't** anidar paneles ni poner una barra de color en un solo lado de una caja.
- **Don't** usar `role="tab"` para navegar entre URLs (es `SubNav`), ni un `<div>` con `onClick` en lugar de un botón.
- **Don't** repetir en la página, con un `SubNav`, las secciones que la barra de la aplicación ya lista: la recepción no tiene segundo menú.
- **Don't** pasar `className` a las primitivas para cambiar su forma: si hace falta otra variante, se añade aquí y en el componente.

## Copy

La interfaz habla pt-BR claro y profesional, en trato directo; la documentación, en español.

- **Sentence case** en títulos, botones, pestañas, badges y menús.
- **Verbos en los botones**, con su objeto cuando no es obvio: "Chamar próximo", "Assinar e finalizar", "Encaminhar", "Salvar rascunho". Nunca "OK" ni "Sim/Não" en una confirmación: el botón repite la acción ("Marcar falta").
- **Errores** que dicen qué pasó y cómo seguir: "Não foi possível salvar. Verifique a conexão e tente de novo." Sin códigos ("404", "500"), sin "token", "payload", "ID" ni nombres de roles en inglés (`DOCTOR` es "Médico(a)", `SECRETARY` es "Recepção").
- **Glosario** de `docs/01-vision-y-alcance.md` §5: Prontuário, Prontuário Psicológico, Recepção, Cadastro de paciente, Agendamento, Encaixe, Triagem / Sinais vitais, Encaminhamento (interno y externo), Fila de espera, Chamada, Anamnese, Evolução clínica, Adendo, Atestado médico, Declaração de comparecimento, Receituário, Laudo, Pedido de exames, Nome social, CPF, CNS, CID-10, CIAP-2, CRM/RQE, CRP.
- **Fechas** con `formatLongDatePtBr`: "sexta-feira, 11 de dezembro"; "Sexta-feira, 11 de dezembro" solo al abrir la frase.
- **Nome social** antes que el nombre civil, en toda la interfaz y en la TV.
