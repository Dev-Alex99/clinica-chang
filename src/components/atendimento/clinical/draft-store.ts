"use client";

import { useCallback, useSyncExternalStore } from "react";
import { markEditedSections } from "./copy-forward-draft";
import type { SoapDraft } from "./soap-draft";

type Listener = () => void;
type DraftField = keyof SoapDraft;

/**
 * The prontuário draft, held outside React. Each editor subscribes only to the field it shows,
 * so typing in one SOAP section re-renders that section alone; the autosave, the signature and
 * the leave guards read the current snapshot instead of component state.
 */
export interface DraftStore {
  readonly getSnapshot: () => SoapDraft;
  /** Notified on every change to any field. */
  readonly subscribe: (listener: Listener) => () => void;
  /** Notified only when `field` changes. */
  readonly subscribeField: (field: DraftField, listener: Listener) => () => void;
  readonly setField: <K extends DraftField>(field: K, value: SoapDraft[K]) => void;
  readonly updateField: <K extends DraftField>(
    field: K,
    update: (previous: SoapDraft[K]) => SoapDraft[K],
  ) => void;
  /** Replaces the whole draft (the record loaded from the server, a copied section); marks nothing reviewed. */
  readonly replace: (draft: SoapDraft) => void;
}

const DRAFT_FIELDS: readonly DraftField[] = [
  "subjective",
  "objective",
  "assessment",
  "plan",
  "primaryCid10Code",
  "secondaryCid10Codes",
  "ciap2Codes",
  "vitalSigns",
  "specialtyPayload",
  "copyForward",
];

export function createDraftStore(initial: SoapDraft): DraftStore {
  let snapshot = initial;
  const listeners = new Set<Listener>();
  const fieldListeners = new Map<DraftField, Set<Listener>>();

  function notify(changed: readonly DraftField[]): void {
    for (const field of changed) {
      fieldListeners.get(field)?.forEach((listener) => {
        listener();
      });
    }
    listeners.forEach((listener) => {
      listener();
    });
  }

  function setField<K extends DraftField>(field: K, value: SoapDraft[K]): void {
    if (Object.is(snapshot[field], value)) {
      return;
    }
    const previous = snapshot;
    // An edit of a copied section marks it reviewed ("Copiado — revise" goes away).
    snapshot =
      field === "copyForward"
        ? { ...previous, [field]: value }
        : markEditedSections(previous, { ...previous, [field]: value });
    notify(
      snapshot.copyForward === previous.copyForward || field === "copyForward"
        ? [field]
        : [field, "copyForward"],
    );
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeField: (field, listener) => {
      const set = fieldListeners.get(field) ?? new Set<Listener>();
      fieldListeners.set(field, set);
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    setField,
    updateField: (field, update) => {
      setField(field, update(snapshot[field]));
    },
    replace: (draft) => {
      const previous = snapshot;
      snapshot = draft;
      notify(DRAFT_FIELDS.filter((field) => !Object.is(previous[field], draft[field])));
    },
  };
}

/** Re-renders the caller only when `field` changes. */
export function useDraftField<K extends DraftField>(store: DraftStore, field: K): SoapDraft[K] {
  const subscribe = useCallback(
    (listener: Listener) => store.subscribeField(field, listener),
    [store, field],
  );
  const getField = useCallback(() => store.getSnapshot()[field], [store, field]);
  return useSyncExternalStore(subscribe, getField, getField);
}

/** Re-renders the caller on every change; only for the autosave and other whole-draft readers. */
export function useDraftSnapshot(store: DraftStore): SoapDraft {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
