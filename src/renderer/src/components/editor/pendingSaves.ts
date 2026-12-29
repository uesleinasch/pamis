const pending = new Set<() => Promise<void>>()

export function registerPendingSave(save: () => Promise<void>): () => void {
  pending.add(save)
  return () => {
    pending.delete(save)
  }
}

export async function flushPendingSaves(): Promise<void> {
  await Promise.allSettled([...pending].map((save) => save()))
}
