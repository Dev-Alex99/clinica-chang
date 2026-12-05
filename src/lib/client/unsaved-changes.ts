/** Registry of screens holding unsaved work, consulted before locking or signing out. */
export interface UnsavedWork {
  readonly hasUnsaved: () => boolean;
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

export async function flushUnsavedWork(): Promise<boolean> {
  const results = await Promise.all(
    [...registry].map((work) => (work.hasUnsaved() ? work.flush() : Promise.resolve(true))),
  );
  return results.every(Boolean) && !hasUnsavedWork();
}
