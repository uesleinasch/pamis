import { describe, expect, it } from 'vitest'
import type { FilesListResult } from '@shared/filesTypes'
import {
  PENDING_KEY,
  defaultView,
  dropPaths,
  errorFirstLine,
  fileKind,
  mermaidErrorLine,
  movePath,
  movePaths,
  parseDrawingFile,
  toTreeData,
  treeWidth
} from './filesView'

describe('fileKind e defaultView', () => {
  it('escolhe o tipo pelo nome e pelo tipo de entrada', () => {
    expect(fileKind({ path: 'docs', kind: 'dir' })).toBe('dir')
    expect(fileKind({ path: 'README.md', kind: 'file' })).toBe('md')
    expect(fileKind({ path: 'fluxo.MMD', kind: 'file' })).toBe('mmd')
    expect(fileKind({ path: 'docs/Fluxo.excalidraw', kind: 'file' })).toBe('draw')
    expect(fileKind({ path: 'src/a.ts', kind: 'file' })).toBe('text')
    expect(fileKind({ path: 'logo.png', kind: 'file' })).toBe('bin')
    expect(fileKind({ path: 'fluxo.mmd', kind: 'link' })).toBe('bin')
    expect(fileKind({ path: 'fifo', kind: 'other' })).toBe('bin')
  })

  it('lê o desenho do Excalidraw e recusa o que não é desenho', () => {
    const box = { id: 'a', type: 'rectangle' }
    const text = JSON.stringify({
      type: 'excalidraw',
      elements: [box, { ...box, id: 'b', isDeleted: true }, null],
      appState: { viewBackgroundColor: '#fff', openDialog: { name: 'help' } },
      files: { f1: { id: 'f1' } }
    })
    expect(parseDrawingFile(text)).toEqual({
      elements: [box],
      appState: { viewBackgroundColor: '#fff' },
      files: { f1: { id: 'f1' } }
    })
    expect(parseDrawingFile('{"elements":[]}')?.elements).toEqual([])
    for (const bad of ['', 'null', '[]', '{"elements":', '{"elements":{}}'])
      expect(parseDrawingFile(bad)).toBeNull()
  })

  it('.excalidraw abre em Desenho', () => {
    expect(defaultView('draw', '')).toBe('draw')
  })

  it('.mmd vazio abre em Código', () => {
    expect(defaultView('mmd', '  \n')).toBe('code')
    expect(defaultView('mmd', 'graph TD')).toBe('diag')
    expect(defaultView('md', '')).toBe('fmt')
    expect(defaultView('text', '')).toBe('raw')
  })
})

describe('toTreeData', () => {
  const dirs: Record<string, FilesListResult> = {
    '': {
      ok: true,
      truncated: false,
      entries: [
        { name: 'docs', path: 'docs', kind: 'dir' },
        { name: 'fechada', path: 'fechada', kind: 'dir' },
        { name: 'src', path: 'src', kind: 'dir' },
        { name: 'a.md', path: 'a.md', kind: 'file' }
      ]
    },
    docs: { ok: true, truncated: true, entries: [{ name: 'x', path: 'docs/x', kind: 'file' }] },
    fechada: { ok: false, reason: 'denied' }
  }

  it('monta pastas lidas, notas de corte e de permissão', () => {
    const tree = toTreeData(dirs, '', null)
    expect(tree.map((n) => n.key)).toEqual(['docs', 'fechada', 'src', 'a.md'])
    expect(tree[0].children?.map((n) => n.note ?? n.key)).toEqual(['docs/x', 'truncated'])
    expect(tree[1].children?.map((n) => n.note)).toEqual(['denied'])
    expect(tree[2].children).toBeUndefined()
    expect(tree[3].isLeaf).toBe(true)
  })

  it('põe o campo de novo item no topo da pasta', () => {
    expect(toTreeData(dirs, '', '')[0].key).toBe(PENDING_KEY)
    expect(toTreeData(dirs, '', 'docs')[0].children?.[0].pending).toBe(true)
  })
})

describe('movePaths e dropPaths', () => {
  it('leva o que está dentro junto', () => {
    expect(movePath('src/a/b.ts', 'src/a', 'src/z')).toBe('src/z/b.ts')
    expect(movePath('src/ab.ts', 'src/a', 'src/z')).toBe('src/ab.ts')
    expect(movePaths({ 'src/a': 1, 'src/a/x': 2, outro: 3 }, 'src/a', 'lib')).toEqual({
      lib: 1,
      'lib/x': 2,
      outro: 3
    })
    expect(dropPaths({ 'src/a': 1, 'src/a/x': 2, 'src/ab': 3 }, 'src/a')).toEqual({ 'src/ab': 3 })
  })
})

describe('erros do Mermaid', () => {
  it('acha a linha na mensagem ou no hash do parser', () => {
    expect(mermaidErrorLine(new Error('Parse error on line 3:\n...A -->\n---^'))).toBe(3)
    expect(mermaidErrorLine({ hash: { loc: { first_line: 5 } } })).toBe(5)
    expect(
      mermaidErrorLine(new Error('No diagram type detected matching given configuration'))
    ).toBeNull()
    expect(errorFirstLine(new Error('Parse error on line 3:\nresto'))).toBe(
      'Parse error on line 3:'
    )
  })
})

describe('treeWidth', () => {
  it('mantém a largura pedida que cabe no painel', () => {
    expect(treeWidth(320, 1000)).toEqual({ width: 320, min: 200, max: 600 })
  })

  it('prende a largura entre 200 e 600', () => {
    expect(treeWidth(50, 1400).width).toBe(200)
    expect(treeWidth(900, 1400).width).toBe(600)
    expect(treeWidth(-10, 1400).width).toBe(200)
  })

  it('deixa pelo menos 360px para o arquivo, descontada a divisória', () => {
    expect(treeWidth(600, 720)).toEqual({ width: 356, min: 200, max: 356 })
    expect(treeWidth(600, 963.5).max).toBe(599)
    expect(treeWidth(600, 964).max).toBe(600)
  })

  it('arredonda para pixel inteiro', () => {
    expect(treeWidth(300.6, 1000).width).toBe(301)
  })

  it('vale antes da primeira medida e com o painel escondido', () => {
    expect(treeWidth(320, Infinity)).toEqual({ width: 320, min: 200, max: 600 })
    expect(treeWidth(320, 0)).toEqual({ width: 200, min: 200, max: 200 })
  })

  it('volta ao padrão com valor que não é número', () => {
    for (const bad of [NaN, Infinity, null, undefined, 'abc', '320', {}]) {
      expect(treeWidth(bad as number, 1000).width).toBe(280)
    }
  })
})
