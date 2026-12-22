import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FILES_MAX_BYTES, entryNameError } from '@shared/filesTypes'
import {
  countInside,
  createEntry,
  deleteEntry,
  listDir,
  readFileText,
  renameEntry,
  resolveInside,
  writeMermaid
} from './files'

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pamis-files-'))
  mkdirSync(join(dir, '.git'))
  mkdirSync(join(dir, 'src'))
  mkdirSync(join(dir, 'docs'))
  writeFileSync(join(dir, 'README.md'), '# Projeto\n')
  writeFileSync(join(dir, '.env'), 'A=1\n')
  writeFileSync(join(dir, 'src', 'b.ts'), 'b')
  writeFileSync(join(dir, 'src', 'a.ts'), 'a')
  return dir
}

const outside = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'pamis-outside-'))
  writeFileSync(join(dir, 'segredo.txt'), 'x')
  return dir
}

const isRoot = process.getuid?.() === 0

describe('entryNameError', () => {
  it('recusa barra, nomes reservados e nomes longos', () => {
    expect(entryNameError('a/b')).toBe('slash')
    for (const name of ['', '.', '..', '.git', '.GIT', 'a\0b', 'x'.repeat(256)]) {
      expect(entryNameError(name)).toBe('reserved')
    }
    expect(entryNameError('ç'.repeat(127))).toBeNull()
    expect(entryNameError('ç'.repeat(128))).toBe('reserved')
    expect(entryNameError('.github')).toBeNull()
  })
})

describe('resolveInside', () => {
  it('sem pasta e pasta que sumiu', async () => {
    expect(await resolveInside(null, '')).toEqual({ ok: false, reason: 'no-dir' })
    const gone = join(tmpdir(), 'pamis-nao-existe-' + Date.now())
    expect(await resolveInside(gone, '')).toEqual({
      ok: false,
      reason: 'dir-missing',
      message: gone
    })
  })

  it('recusa caminho que sai da pasta ou passa por link', async () => {
    const dir = workspace()
    symlinkSync(outside(), join(dir, 'fora'))
    expect(await resolveInside(dir, '../x')).toMatchObject({ reason: 'invalid-name' })
    expect(await resolveInside(dir, '/etc/passwd')).toMatchObject({ reason: 'invalid-name' })
    expect(await resolveInside(dir, '.git/config')).toMatchObject({ reason: 'invalid-name' })
    expect(await resolveInside(dir, 'fora/segredo.txt')).toMatchObject({
      ok: false,
      reason: 'error'
    })
    expect(await resolveInside(dir, 'fora')).toMatchObject({ rel: 'fora' })
  })
})

describe('listDir', () => {
  it('lista pastas antes dos arquivos, esconde só o .git', async () => {
    const dir = workspace()
    const result = await listDir(dir, '')
    expect(result).toEqual({
      ok: true,
      truncated: false,
      entries: [
        { name: 'docs', path: 'docs', kind: 'dir' },
        { name: 'src', path: 'src', kind: 'dir' },
        { name: '.env', path: '.env', kind: 'file' },
        { name: 'README.md', path: 'README.md', kind: 'file' }
      ]
    })
    expect(await listDir(dir, 'src')).toMatchObject({
      entries: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }]
    })
  })

  it('corta no limite e não entra em link', async () => {
    const dir = workspace()
    symlinkSync(outside(), join(dir, 'fora'))
    const cut = await listDir(dir, '', 3)
    expect(cut).toMatchObject({ ok: true, truncated: true })
    expect(cut.ok && cut.entries).toHaveLength(3)
    expect(await listDir(dir, 'fora')).toEqual({ ok: false, reason: 'missing' })
    expect(await listDir(dir, 'README.md')).toEqual({ ok: false, reason: 'missing' })
  })

  it.skipIf(isRoot)('pasta sem permissão de leitura', async () => {
    const dir = workspace()
    mkdirSync(join(dir, 'fechada'))
    chmodSync(join(dir, 'fechada'), 0o000)
    expect(await listDir(dir, 'fechada')).toEqual({ ok: false, reason: 'denied' })
    chmodSync(join(dir, 'fechada'), 0o755)
  })
})

describe('readFileText', () => {
  it('texto, binário, grande e link', async () => {
    const dir = workspace()
    writeFileSync(join(dir, 'img.png'), Buffer.from([0x89, 0x50, 0, 1]))
    writeFileSync(join(dir, 'latin1.txt'), Buffer.from([0x63, 0xe7, 0x61]))
    writeFileSync(join(dir, 'grande.json'), Buffer.alloc(FILES_MAX_BYTES + 1, 0x61))
    symlinkSync(join(outside(), 'segredo.txt'), join(dir, 'link'))
    expect(await readFileText(dir, 'README.md')).toMatchObject({
      ok: true,
      kind: 'text',
      text: '# Projeto\n'
    })
    expect(await readFileText(dir, 'img.png')).toEqual({ ok: true, kind: 'binary' })
    expect(await readFileText(dir, 'latin1.txt')).toEqual({ ok: true, kind: 'binary' })
    expect(await readFileText(dir, 'grande.json')).toEqual({ ok: true, kind: 'too-big' })
    expect(await readFileText(dir, 'link')).toMatchObject({ ok: true, kind: 'link' })
    expect(await readFileText(dir, 'sumiu.md')).toEqual({ ok: false, reason: 'missing' })
  })
})

describe('writeMermaid', () => {
  it('só grava .mmd e confere a versão no disco', async () => {
    const dir = workspace()
    expect(await writeMermaid(dir, { path: 'README.md', text: 'x', base: null })).toEqual({
      ok: false,
      reason: 'read-only'
    })
    writeFileSync(join(dir, 'a.mmd'), 'graph TD\n')
    const read = await readFileText(dir, 'a.mmd')
    if (!read.ok || read.kind !== 'text') throw new Error('leitura')
    const saved = await writeMermaid(dir, {
      path: 'a.mmd',
      text: 'graph LR\n',
      base: read.mtimeMs
    })
    expect(saved.ok).toBe(true)
    expect(readFileSync(join(dir, 'a.mmd'), 'utf8')).toBe('graph LR\n')

    utimesSync(join(dir, 'a.mmd'), new Date(), new Date(Date.now() + 5000))
    expect(
      await writeMermaid(dir, { path: 'a.mmd', text: 'x', base: saved.ok ? saved.mtimeMs : 0 })
    ).toEqual({ ok: false, reason: 'changed' })
    expect(await writeMermaid(dir, { path: 'b.mmd', text: 'x', base: 1 })).toEqual({
      ok: false,
      reason: 'missing'
    })
    expect(await writeMermaid(dir, { path: 'b.mmd', text: 'graph TD', base: null })).toMatchObject({
      ok: true
    })
    expect(readFileSync(join(dir, 'b.mmd'), 'utf8')).toBe('graph TD')
  })

  it('não segue link nem passa de 1 MB', async () => {
    const dir = workspace()
    const out = outside()
    symlinkSync(join(out, 'segredo.txt'), join(dir, 'x.mmd'))
    expect(await writeMermaid(dir, { path: 'x.mmd', text: 'y', base: null })).toEqual({
      ok: false,
      reason: 'read-only'
    })
    expect(readFileSync(join(out, 'segredo.txt'), 'utf8')).toBe('x')
    expect(
      await writeMermaid(dir, { path: 'g.mmd', text: 'a'.repeat(FILES_MAX_BYTES + 1), base: null })
    ).toEqual({ ok: false, reason: 'too-big' })
  })
})

describe('criar, renomear, contar e excluir', () => {
  it('cria arquivo e pasta sem sobrescrever', async () => {
    const dir = workspace()
    expect(await createEntry(dir, { parent: 'src', name: 'c.ts', kind: 'file' })).toEqual({
      ok: true,
      path: 'src/c.ts'
    })
    expect(await createEntry(dir, { parent: '', name: 'novo', kind: 'dir' })).toEqual({
      ok: true,
      path: 'novo'
    })
    expect(await createEntry(dir, { parent: '', name: 'README.md', kind: 'file' })).toEqual({
      ok: false,
      reason: 'exists'
    })
    expect(await createEntry(dir, { parent: '', name: '..', kind: 'dir' })).toEqual({
      ok: false,
      reason: 'invalid-name'
    })
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toBe('# Projeto\n')
  })

  it.skipIf(isRoot)('pasta sem permissão de escrita', async () => {
    const dir = workspace()
    chmodSync(join(dir, 'docs'), 0o555)
    expect(await createEntry(dir, { parent: 'docs', name: 'x', kind: 'file' })).toEqual({
      ok: false,
      reason: 'denied'
    })
    chmodSync(join(dir, 'docs'), 0o755)
  })

  it('renomeia na mesma pasta e recusa nome que já existe', async () => {
    const dir = workspace()
    expect(await renameEntry(dir, { path: 'src/a.ts', name: 'b.ts' })).toEqual({
      ok: false,
      reason: 'exists'
    })
    expect(await renameEntry(dir, { path: 'src', name: 'lib' })).toEqual({ ok: true, path: 'lib' })
    expect(existsSync(join(dir, 'lib', 'a.ts'))).toBe(true)
    expect(await renameEntry(dir, { path: 'lib/a.ts', name: '../a.ts' })).toEqual({
      ok: false,
      reason: 'invalid-name'
    })
  })

  it('conta até o limite sem seguir link', async () => {
    const dir = workspace()
    symlinkSync(dir, join(dir, 'src', 'laço'))
    expect(await countInside(dir, 'src')).toEqual({ ok: true, count: 3, more: false })
    expect(await countInside(dir, '', 2)).toEqual({ ok: true, count: 2, more: true })
  })

  it('exclui pasta inteira e, num link, só o link', async () => {
    const dir = workspace()
    const out = outside()
    symlinkSync(out, join(dir, 'fora'))
    symlinkSync(out, join(dir, 'src', 'fora'))
    expect(await deleteEntry(dir, 'fora')).toEqual({ ok: true })
    expect(await deleteEntry(dir, 'src')).toEqual({ ok: true })
    expect(existsSync(join(dir, 'src'))).toBe(false)
    expect(statSync(join(out, 'segredo.txt')).isFile()).toBe(true)
    expect(await deleteEntry(dir, '')).toEqual({ ok: false, reason: 'invalid-name' })
    expect(await deleteEntry(dir, 'sumiu')).toEqual({ ok: false, reason: 'missing' })
  })
})
