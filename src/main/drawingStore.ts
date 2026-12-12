import type { NotesOwner } from '@shared/types'

export interface DrawingStoreDeps {
  read: (owner: NotesOwner) => string | null | undefined
  write: (owner: NotesOwner, drawing: string | null) => void
  previewPath: (owner: NotesOwner) => string
  writeFile: (file: string, bytes: Uint8Array) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  remove: (file: string) => Promise<void>
}

export interface DrawingSave {
  drawing: string | null
  preview: Uint8Array | null
  expected?: string | null
}

export type DrawingSaveResult = 'saved' | 'missing' | 'changed'

export interface DrawingStore {
  save: (owner: NotesOwner, input: DrawingSave) => Promise<DrawingSaveResult>
}

export function createDrawingStore(deps: DrawingStoreDeps): DrawingStore {
  const queues = new Map<string, Promise<unknown>>()
  let seq = 0

  async function commit(
    owner: NotesOwner,
    { drawing, preview, expected }: DrawingSave
  ): Promise<DrawingSaveResult> {
    const target = deps.previewPath(owner)
    let tmp = drawing !== null && preview ? `${target}.${++seq}.tmp` : null
    try {
      if (tmp) await deps.writeFile(tmp, preview!)
      const before = deps.read(owner)
      if (before === undefined) return 'missing'
      if (expected !== undefined && before !== expected) return 'changed'
      deps.write(owner, drawing)
      try {
        if (tmp) {
          await deps.rename(tmp, target)
          tmp = null
        } else {
          await deps.remove(target)
        }
      } catch (e) {
        deps.write(owner, before)
        throw e
      }
      return 'saved'
    } finally {
      if (tmp) await deps.remove(tmp).catch(() => undefined)
    }
  }

  return {
    save(owner, input) {
      const key = `${owner.kind}:${owner.id}`
      const run = (queues.get(key) ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => commit(owner, input))
      queues.set(key, run)
      run
        .finally(() => {
          if (queues.get(key) === run) queues.delete(key)
        })
        .catch(() => undefined)
      return run
    }
  }
}
