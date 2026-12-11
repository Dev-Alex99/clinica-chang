import { describe, expect, it } from "vitest";
import { findShortcutConflicts, matchShortcut, SHORTCUTS } from "./shortcut-map";
import type { ShortcutDefinition, ShortcutKeyEvent } from "./shortcut-map";

function keyEvent(overrides: Partial<ShortcutKeyEvent>): ShortcutKeyEvent {
  return {
    code: "",
    key: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  };
}

describe("shortcut map", () => {
  it("has no key combination bound twice in the same context, nor one that shadows a global shortcut", () => {
    expect(findShortcutConflicts(SHORTCUTS)).toEqual([]);
  });

  it("reports two shortcuts of one context on the same combination", () => {
    const clash: readonly ShortcutDefinition[] = [
      ...SHORTCUTS,
      {
        id: "focusPlan",
        context: "WORKSPACE",
        chords: [{ code: "KeyS", mod: true }],
        keys: "Ctrl+S",
        description: "x",
        inFields: true,
      },
    ];

    expect(findShortcutConflicts(clash)).toEqual([
      { first: "saveDraft", second: "focusPlan", context: "WORKSPACE", combination: "mod+KeyS" },
    ]);
  });

  it("reports a workspace shortcut on the combination of a global one", () => {
    const clash: readonly ShortcutDefinition[] = [
      {
        id: "help",
        context: "GLOBAL",
        chords: [{ key: "?" }],
        keys: "?",
        description: "x",
        inFields: false,
      },
      {
        id: "focusSubjective",
        context: "WORKSPACE",
        chords: [{ key: "?" }],
        keys: "?",
        description: "x",
        inFields: false,
      },
    ];

    expect(findShortcutConflicts(clash)).toHaveLength(1);
  });

  it("matches the physical key, whatever character the keyboard layout writes", () => {
    // Alt+C on macOS writes "ç"; the physical key is still KeyC.
    expect(matchShortcut(keyEvent({ code: "KeyC", key: "ç", altKey: true }), "HOME", "mac")).toBe(
      "callNext",
    );
    expect(
      matchShortcut(keyEvent({ code: "Digit2", key: "@", altKey: true }), "WORKSPACE", "other"),
    ).toBe("focusObjective");
  });

  it("takes Cmd as the modifier on macOS and only Ctrl elsewhere", () => {
    expect(
      matchShortcut(keyEvent({ code: "KeyS", key: "s", metaKey: true }), "WORKSPACE", "mac"),
    ).toBe("saveDraft");
    expect(
      matchShortcut(keyEvent({ code: "KeyS", key: "s", ctrlKey: true }), "WORKSPACE", "other"),
    ).toBe("saveDraft");
    expect(
      matchShortcut(keyEvent({ code: "KeyS", key: "s", metaKey: true }), "WORKSPACE", "other"),
    ).toBeNull();
  });

  it("signs, finishes and calls the next patient with Ctrl+Shift+Enter (Cmd on macOS), not with Ctrl+Enter", () => {
    expect(
      matchShortcut(
        keyEvent({ code: "Enter", key: "Enter", ctrlKey: true, shiftKey: true }),
        "WORKSPACE",
        "other",
      ),
    ).toBe("closeAndCallNext");
    expect(
      matchShortcut(
        keyEvent({ code: "Enter", key: "Enter", metaKey: true, shiftKey: true }),
        "WORKSPACE",
        "mac",
      ),
    ).toBe("closeAndCallNext");
    expect(
      matchShortcut(keyEvent({ code: "Enter", key: "Enter", ctrlKey: true }), "WORKSPACE", "other"),
    ).toBeNull();
  });

  it("needs the exact modifiers: Alt+Shift+1 is not Alt+1", () => {
    expect(
      matchShortcut(
        keyEvent({ code: "Digit1", key: "!", altKey: true, shiftKey: true }),
        "WORKSPACE",
        "other",
      ),
    ).toBeNull();
  });

  it("finds a context's shortcuts and the global ones, never another context's", () => {
    const help = keyEvent({ code: "Minus", key: "?", shiftKey: true });
    expect(matchShortcut(help, "WORKSPACE", "other")).toBe("help");
    expect(
      matchShortcut(keyEvent({ code: "KeyC", key: "c", altKey: true }), "WORKSPACE", "other"),
    ).toBeNull();
  });

  it("opens the patient search from any screen with Ctrl+K (Cmd+K on macOS) or /", () => {
    expect(
      matchShortcut(keyEvent({ code: "KeyK", key: "k", ctrlKey: true }), "WORKSPACE", "other"),
    ).toBe("patientSearch");
    expect(matchShortcut(keyEvent({ code: "KeyK", key: "k", metaKey: true }), "HOME", "mac")).toBe(
      "patientSearch",
    );
    expect(matchShortcut(keyEvent({ code: "Slash", key: "/" }), "HOME", "other")).toBe(
      "patientSearchSlash",
    );
  });
});
