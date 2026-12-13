/** Registry of screens holding unsaved work, consulted before locking or signing out. */
export interface UnsavedWork {
  readonly hasUnsaved: () => boolean;
  /** Whether `flush` can persist this work (a draft); `false` for work only the user can save. */
  readonly canFlush: () => boolean;
  readonly flush: () => Promise<boolean>;
}

const registry = new Set<UnsavedWork>();

export function registerUnsavedWork(work: UnsavedWork): () => void {
  registry.add(work);
  return () => {
    registry.delete(work);
  };
}

export function hasUnsavedWork(): boolean {
  return [...registry].some((work) => work.hasUnsaved());
}

/** Unsaved work exists and all of it can be saved by `flushUnsavedWork` (drafts only). */
export function canFlushUnsavedWork(): boolean {
  const unsaved = [...registry].filter((work) => work.hasUnsaved());
  return unsaved.length > 0 && unsaved.every((work) => work.canFlush());
}

export async function flushUnsavedWork(): Promise<boolean> {
  const results = await Promise.all(
    [...registry].map((work) => (work.hasUnsaved() ? work.flush() : Promise.resolve(true))),
  );
  return results.every(Boolean) && !hasUnsavedWork();
}
