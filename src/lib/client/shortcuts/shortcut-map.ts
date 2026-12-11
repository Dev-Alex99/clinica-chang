/**
 * The keyboard shortcuts of the app (spec 03, D11), declared once: `useShortcuts` binds them and
 * the "Atalhos do teclado" dialog lists them. Pure: no DOM, no React.
 */

export type ShortcutContext = "GLOBAL" | "HOME" | "WORKSPACE" | "SOAP_FIELD";

export const SHORTCUT_CONTEXT_LABELS: Readonly<Record<ShortcutContext, string>> = {
  GLOBAL: "Em qualquer tela",
  HOME: "Início",
  WORKSPACE: "Atendimento",
  SOAP_FIELD: "Campos S, O, A e P",
};

export type ShortcutId =
  | "help"
  | "patientSearch"
  | "patientSearchSlash"
  | "callNext"
  | "saveDraft"
  | "focusSubjective"
  | "focusObjective"
  | "focusAssessment"
  | "focusPlan"
  | "focusVitals"
  | "focusCodes"
  | "newPrescription"
  | "examRequest"
  | "snippetPicker"
  | "snippetExpand"
  | "closeAndCallNext";

/**
 * One key combination. `code` is the physical key (`KeyS`, `Digit1`), so a shortcut does not
 * depend on the keyboard layout; `key` is a character (`?`), for shortcuts named by what they
 * write. `mod` is Cmd on macOS and Ctrl elsewhere; `ctrl` is Ctrl on every platform.
 */
export interface KeyChord {
  readonly code?: string;
  readonly key?: string;
  readonly mod?: boolean;
  readonly ctrl?: boolean;
  readonly alt?: boolean;
  readonly shift?: boolean;
}

export interface ShortcutDefinition {
  readonly id: ShortcutId;
  readonly context: ShortcutContext;
  readonly chords: readonly KeyChord[];
  /** As the help dialog shows it, with Ctrl standing for Cmd on macOS. */
  readonly keys: string;
  readonly description: string;
  /** Whether it also fires while the focus is in a text field. */
  readonly inFields: boolean;
}

export const SHORTCUTS: readonly ShortcutDefinition[] = [
  {
    id: "help",
    context: "GLOBAL",
    chords: [{ key: "?" }],
    keys: "?",
    description: "Mostrar os atalhos do teclado",
    inFields: false,
  },
  {
    id: "patientSearch",
    context: "GLOBAL",
    chords: [{ code: "KeyK", mod: true }],
    keys: "Ctrl+K",
    description: "Buscar paciente",
    inFields: true,
  },
  {
    id: "patientSearchSlash",
    context: "GLOBAL",
    chords: [{ key: "/" }],
    keys: "/",
    description: "Abrir a busca de pacientes, fora de campos de texto",
    inFields: false,
  },
  {
    id: "callNext",
    context: "HOME",
    chords: [{ code: "KeyC", alt: true }],
    keys: "Alt+C",
    description: "Chamar o próximo paciente",
    inFields: false,
  },
  {
    id: "saveDraft",
    context: "WORKSPACE",
    chords: [{ code: "KeyS", mod: true }],
    keys: "Ctrl+S",
    description: "Salvar rascunho",
    inFields: true,
  },
  {
    id: "focusSubjective",
    context: "WORKSPACE",
    chords: [{ code: "Digit1", alt: true }],
    keys: "Alt+1",
    description: "Ir para S — Subjetivo",
    inFields: true,
  },
  {
    id: "focusObjective",
    context: "WORKSPACE",
    chords: [{ code: "Digit2", alt: true }],
    keys: "Alt+2",
    description: "Ir para O — Objetivo",
    inFields: true,
  },
  {
    id: "focusAssessment",
    context: "WORKSPACE",
    chords: [{ code: "Digit3", alt: true }],
    keys: "Alt+3",
    description: "Ir para A — Avaliação",
    inFields: true,
  },
  {
    id: "focusPlan",
    context: "WORKSPACE",
    chords: [{ code: "Digit4", alt: true }],
    keys: "Alt+4",
    description: "Ir para P — Plano",
    inFields: true,
  },
  {
    id: "focusVitals",
    context: "WORKSPACE",
    chords: [{ code: "KeyV", alt: true }],
    keys: "Alt+V",
    description: "Ir para os sinais vitais",
    inFields: true,
  },
  {
    id: "focusCodes",
    context: "WORKSPACE",
    chords: [{ code: "KeyD", alt: true }],
    keys: "Alt+D",
    description: "Buscar CID-10 ou CIAP-2",
    inFields: true,
  },
  {
    id: "newPrescription",
    context: "WORKSPACE",
    chords: [{ code: "KeyR", alt: true }],
    keys: "Alt+R",
    description: "Nova receita",
    inFields: true,
  },
  {
    id: "examRequest",
    context: "WORKSPACE",
    chords: [{ code: "KeyE", alt: true }],
    keys: "Alt+E",
    description: "Pedido de exames",
    inFields: true,
  },
  {
    id: "closeAndCallNext",
    context: "WORKSPACE",
    chords: [{ code: "Enter", mod: true, shift: true }],
    keys: "Ctrl+Shift+Enter",
    description: "Assinar, finalizar e chamar próximo",
    inFields: true,
  },
  {
    id: "snippetPicker",
    context: "SOAP_FIELD",
    chords: [{ code: "Space", ctrl: true }],
    keys: "Ctrl+Espaço",
    description: "Escolher um trecho SOAP",
    inFields: true,
  },
  {
    id: "snippetExpand",
    context: "SOAP_FIELD",
    chords: [{ code: "Tab" }],
    keys: ".atalho + Tab",
    description: "Expandir o trecho SOAP do atalho",
    inFields: true,
  },
];

/** The part of a `KeyboardEvent` a shortcut reads. */
export interface ShortcutKeyEvent {
  readonly code: string;
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

export type KeyboardPlatform = "mac" | "other";

function matchesChord(
  event: ShortcutKeyEvent,
  chord: KeyChord,
  platform: KeyboardPlatform,
): boolean {
  if (chord.key !== undefined) {
    // A character already carries its Shift (`?` is Shift+/ on one layout, Shift+W on another).
    return event.key === chord.key && !event.ctrlKey && !event.metaKey && !event.altKey;
  }
  const wantsMod = chord.mod === true;
  const wantsCtrl = chord.ctrl === true || (wantsMod && platform === "other");
  const wantsMeta = wantsMod && platform === "mac";
  return (
    event.code === chord.code &&
    event.ctrlKey === wantsCtrl &&
    event.metaKey === wantsMeta &&
    event.altKey === (chord.alt === true) &&
    event.shiftKey === (chord.shift === true)
  );
}

/** The shortcut of `context` (or a global one) the event presses, if any. */
export function matchShortcut(
  event: ShortcutKeyEvent,
  context: ShortcutContext,
  platform: KeyboardPlatform,
  shortcuts: readonly ShortcutDefinition[] = SHORTCUTS,
): ShortcutId | null {
  const found = shortcuts.find(
    (shortcut) =>
      (shortcut.context === context || shortcut.context === "GLOBAL") &&
      shortcut.chords.some((chord) => matchesChord(event, chord, platform)),
  );
  return found?.id ?? null;
}

export function shortcutById(id: ShortcutId): ShortcutDefinition | undefined {
  return SHORTCUTS.find((shortcut) => shortcut.id === id);
}

function combinationOf(chord: KeyChord): string {
  if (chord.key !== undefined) {
    return `key:${chord.key}`;
  }
  const parts = [
    chord.mod === true ? "mod" : null,
    chord.ctrl === true ? "ctrl" : null,
    chord.alt === true ? "alt" : null,
    chord.shift === true ? "shift" : null,
  ];
  return [...parts.filter((part): part is string => part !== null), chord.code ?? ""].join("+");
}

export interface ShortcutConflict {
  readonly first: ShortcutId;
  readonly second: ShortcutId;
  readonly context: ShortcutContext;
  readonly combination: string;
}

/** Pairs of shortcuts on one combination in one context; a global shortcut is in every context. */
export function findShortcutConflicts(
  shortcuts: readonly ShortcutDefinition[],
): readonly ShortcutConflict[] {
  const conflicts: ShortcutConflict[] = [];
  const seen: {
    readonly id: ShortcutId;
    readonly context: ShortcutContext;
    readonly combination: string;
  }[] = [];
  for (const shortcut of shortcuts) {
    for (const chord of shortcut.chords) {
      const combination = combinationOf(chord);
      const clash = seen.find(
        (entry) =>
          entry.combination === combination &&
          (entry.context === shortcut.context ||
            entry.context === "GLOBAL" ||
            shortcut.context === "GLOBAL"),
      );
      if (clash !== undefined) {
        conflicts.push({
          first: clash.id,
          second: shortcut.id,
          context: shortcut.context,
          combination,
        });
      }
      seen.push({ id: shortcut.id, context: shortcut.context, combination });
    }
  }
  return conflicts;
}
