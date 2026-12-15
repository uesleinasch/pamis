import { describe, expect, it } from 'vitest'
import type { NotesOwner } from '@shared/types'
import { createDrawingStore, type DrawingStoreDeps } from './drawingStore'

const TASK: NotesOwner = { kind: 'task', id: 7 }
const PNG = new Uint8Array([1, 2, 3])

interface Fakes {
  db: Map<string, string | null>
  files: Map<string, Uint8Array>
  fail: { renames: number; write: boolean }
  store: ReturnType<typeof createDrawingStore>
}

function fakes(initial: string | null | 'sem dono' = null): Fakes {
  const db = new Map<string, string | null>()
  if (initial !== 'sem dono') db.set('task:7', initial)
  const files = new Map<string, Uint8Array>()
  const fail = { renames: 0, write: false }
  const deps: DrawingStoreDeps = {
    read: (o) => (db.has(`${o.kind}:${o.id}`) ? db.get(`${o.kind}:${o.id}`)! : undefined),
    write: (o, d) => {
      if (db.has(`${o.kind}:${o.id}`)) db.set(`${o.kind}:${o.id}`, d)
    },
    previewPath: (o) => `/d/${o.kind}-${o.id}.png`,
    writeFile: async (f, b) => {
      if (fail.write) throw new Error('disco cheio')
      files.set(f, b)
    },
    rename: async (from, to) => {
      await Promise.resolve()
      if (fail.renames > 0 && fail.renames--) throw new Error('EXDEV')
      files.set(to, files.get(from)!)
      files.delete(from)
    },
    remove: async (f) => {
      files.delete(f)
    }
  }
  return { db, files, fail, store: createDrawingStore(deps) }
}

describe('drawingStore', () => {
  it('grava JSON e PNG juntos, sem sobrar arquivo temporário', async () => {
    const f = fakes()
    expect(await f.store.save(TASK, { drawing: '{"a":1}', preview: PNG })).toBe('saved')
    expect(f.db.get('task:7')).toBe('{"a":1}')
    expect([...f.files.keys()]).toEqual(['/d/task-7.png'])
  })

  it('[CORE-15] desenho vazio (sem preview) apaga o PNG antigo', async () => {
    const f = fakes('{"old":1}')
    f.files.set('/d/task-7.png', PNG)
    expect(await f.store.save(TASK, { drawing: '{"elements":[]}', preview: null })).toBe('saved')
    expect(f.db.get('task:7')).toBe('{"elements":[]}')
    expect(f.files.size).toBe(0)
  })

  it('[CORE-15] dono apagado: não grava nada nem recria o PNG', async () => {
    const f = fakes('sem dono')
    expect(await f.store.save(TASK, { drawing: '{}', preview: PNG })).toBe('missing')
    expect(f.files.size).toBe(0)
  })

  it('[APP-15] PNG que não troca desfaz o JSON', async () => {
    const f = fakes('{"old":1}')
    f.files.set('/d/task-7.png', PNG)
    f.fail.renames = 1
    await expect(f.store.save(TASK, { drawing: '{"new":1}', preview: PNG })).rejects.toThrow(
      'EXDEV'
    )
    expect(f.db.get('task:7')).toBe('{"old":1}')
    expect([...f.files.keys()]).toEqual(['/d/task-7.png'])
  })

  it('[APP-15] PNG que não grava não toca no JSON', async () => {
    const f = fakes('{"old":1}')
    f.fail.write = true
    await expect(f.store.save(TASK, { drawing: '{"new":1}', preview: PNG })).rejects.toThrow()
    expect(f.db.get('task:7')).toBe('{"old":1}')
  })

  it('[CORE-01] expected diferente do banco recusa sem gravar', async () => {
    const f = fakes('{"tela":1}')
    const result = await f.store.save(TASK, { drawing: '{"mcp":1}', preview: PNG, expected: null })
    expect(result).toBe('changed')
    expect(f.db.get('task:7')).toBe('{"tela":1}')
    expect(f.files.size).toBe(0)
  })

  it('serializa gravações do mesmo dono e segue depois de uma falha', async () => {
    const f = fakes(null)
    f.fail.renames = 1
    const failed = f.store.save(TASK, { drawing: 'x', preview: PNG })
    const a = f.store.save(TASK, { drawing: 'a', preview: PNG, expected: null })
    const b = f.store.save(TASK, { drawing: 'b', preview: PNG, expected: 'a' })
    await expect(failed).rejects.toThrow()
    expect(await a).toBe('saved')
    expect(await b).toBe('saved')
    expect(f.db.get('task:7')).toBe('b')
  })
})
