import { beforeEach, describe, expect, it } from 'vitest'
import type { DriveApi, DriveFile } from './googleDriveApi'
import type { DriveFileRow } from './driveFileQueries'
import { folderKeys, syncTree, type DriveStore, type TreeFile } from './driveSync'

interface FakeEntry {
  id: string
  name: string
  parentId: string
  folder: boolean
  trashed: boolean
  data?: string
}

function fakeDrive(): { api: DriveApi; entries: Map<string, FakeEntry>; calls: string[] } {
  const entries = new Map<string, FakeEntry>()
  const calls: string[] = []
  let next = 1
  const view = (e: FakeEntry): DriveFile => ({ id: e.id, name: e.name, trashed: e.trashed })
  const add = (name: string, parentId: string, folder: boolean, data?: string): FakeEntry => {
    const entry = { id: `id${next++}`, name, parentId, folder, trashed: false, data }
    entries.set(entry.id, entry)
    return entry
  }
  const api: DriveApi = {
    async getFile(id) {
      const e = entries.get(id)
      return e ? view(e) : null
    },
    async createFolder(name, parentId) {
      calls.push(`folder:${name}`)
      return view(add(name, parentId, true))
    },
    async rename(id, name) {
      calls.push(`rename:${name}`)
      entries.get(id)!.name = name
    },
    async uploadNew(name, parentId, _mime, data) {
      calls.push(`new:${name}`)
      return view(add(name, parentId, false, Buffer.from(data).toString()))
    },
    async uploadUpdate(id, _mime, data) {
      const e = entries.get(id)
      if (!e) return null
      calls.push(`update:${e.name}`)
      e.data = Buffer.from(data).toString()
      return view(e)
    },
    async trash(id) {
      calls.push(`trash:${entries.get(id)?.name}`)
      const e = entries.get(id)
      if (e) e.trashed = true
    }
  }
  return { api, entries, calls }
}

function memoryStore(): DriveStore {
  const rows = new Map<string, Map<string, DriveFileRow>>()
  const scopeRows = (scope: string): Map<string, DriveFileRow> => {
    if (!rows.has(scope)) rows.set(scope, new Map())
    return rows.get(scope)!
  }
  return {
    list: (scope) => new Map(scopeRows(scope)),
    get: (scope, rel) => scopeRows(scope).get(rel) ?? null,
    upsert: (scope, rel, driveId, md5) => void scopeRows(scope).set(rel, { driveId, md5 }),
    remove: (scope, rels) => rels.forEach((rel) => scopeRows(scope).delete(rel)),
    clear: (scope) => void rows.delete(scope)
  }
}

const file = (relPath: string, text: string): TreeFile => ({
  relPath,
  mimeType: 'text/plain',
  data: Buffer.from(text),
  md5: `md5:${text}`
})

let drive: ReturnType<typeof fakeDrive>
let store: DriveStore

beforeEach(() => {
  drive = fakeDrive()
  store = memoryStore()
})

const sync = (files: TreeFile[], prune = true, rootName = '#7 Nota'): ReturnType<typeof syncTree> =>
  syncTree(drive.api, store, { scope: 'task:7', rootName, parentId: 'root', files, prune })

describe('folderKeys', () => {
  it('lista as pastas da mais rasa para a mais funda, sem repetir', () => {
    expect(folderKeys(['a.md', 'assets/x.png', 'S/sub/p.md', 'S/q.md'])).toEqual([
      'assets/',
      'S/',
      'S/sub/'
    ])
  })
})

describe('syncTree', () => {
  it('cria a pasta raiz, as subpastas e os arquivos na primeira vez', async () => {
    const result = await sync([file('Nota.md', 'v1'), file('assets/a.png', 'img')])
    expect(drive.calls).toEqual(['folder:#7 Nota', 'folder:assets', 'new:Nota.md', 'new:a.png'])
    expect(result.uploaded).toBe(2)
    const md = drive.entries.get(result.fileIds['Nota.md'])!
    expect(md.parentId).toBe(result.rootId)
    expect(drive.entries.get(result.fileIds['assets/a.png'])!.parentId).not.toBe(result.rootId)
  })

  it('só reenvia o que mudou', async () => {
    await sync([file('Nota.md', 'v1'), file('assets/a.png', 'img')])
    drive.calls.length = 0
    const result = await sync([file('Nota.md', 'v2'), file('assets/a.png', 'img')])
    expect(drive.calls).toEqual(['update:Nota.md'])
    expect(result.uploaded).toBe(1)
  })

  it('renomeia a pasta raiz quando o nome muda', async () => {
    await sync([file('Nota.md', 'v1')])
    drive.calls.length = 0
    await sync([file('Nota.md', 'v1')], true, '#7 Outro nome')
    expect(drive.calls).toEqual(['rename:#7 Outro nome'])
  })

  it('recria tudo quando a pasta raiz foi para a lixeira', async () => {
    const first = await sync([file('Nota.md', 'v1')])
    drive.entries.get(first.rootId)!.trashed = true
    drive.calls.length = 0
    const second = await sync([file('Nota.md', 'v1')])
    expect(second.rootId).not.toBe(first.rootId)
    expect(drive.calls).toEqual(['folder:#7 Nota', 'new:Nota.md'])
  })

  it('cria de novo o arquivo apagado no Drive', async () => {
    const first = await sync([file('Nota.md', 'v1')])
    drive.entries.delete(first.fileIds['Nota.md'])
    drive.calls.length = 0
    await sync([file('Nota.md', 'v2')])
    expect(drive.calls).toEqual(['new:Nota.md'])
  })

  it('recria o .md que foi para a lixeira mesmo sem mudança', async () => {
    const first = await sync([file('Nota.md', 'v1'), file('assets/a.png', 'img')])
    drive.entries.get(first.fileIds['Nota.md'])!.trashed = true
    drive.calls.length = 0
    const second = await sync([file('Nota.md', 'v1'), file('assets/a.png', 'img')])
    expect(drive.calls).toEqual(['new:Nota.md'])
    expect(second.fileIds['Nota.md']).not.toBe(first.fileIds['Nota.md'])
  })

  it('manda para a lixeira o que saiu, sem repetir o que está dentro de pasta removida', async () => {
    await sync([file('Nota.md', 'v1'), file('assets/a.png', 'a'), file('assets/b.png', 'b')])
    drive.calls.length = 0
    await sync([file('Novo.md', 'v1')])
    expect(drive.calls.sort()).toEqual(['new:Novo.md', 'trash:Nota.md', 'trash:assets'])
    expect([...store.list('task:7').keys()].sort()).toEqual(['', 'Novo.md'])
  })

  it('sem prune, mantém o que não veio no envio', async () => {
    await sync([file('S/a.md', 'a'), file('S/b.md', 'b')])
    drive.calls.length = 0
    await sync([file('S/a.md', 'a2')], false)
    expect(drive.calls).toEqual(['update:a.md'])
    expect(store.get('task:7', 'S/b.md')).not.toBeNull()
  })
})
