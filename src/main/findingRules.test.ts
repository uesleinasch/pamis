import { describe, expect, it } from 'vitest'
import type { HistoryFile } from '@shared/types'
import {
  findingBlock,
  findingIndex,
  findingKey,
  judgeFinding,
  rankFindings,
  type Finding,
  type FindingCheck,
  type RankedFinding
} from './findingRules'

const at = (version?: string): HistoryFile[] => [{ path: 'src/a.ts', version }]
const check = (kind: FindingCheck['kind'], agent: string, version = 'v1'): FindingCheck => ({
  kind,
  agent,
  session_id: null,
  proof: null,
  files: at(version),
  created_at: ''
})

const finding = (checks: FindingCheck[] = [], patch: Partial<Finding> = {}): Finding => ({
  id: 1,
  task_id: 1,
  source_task_id: 1,
  agent: 'ana',
  session_id: null,
  text: 'O CSV sai em UTF-8',
  files: at('v1'),
  symbols: [],
  snippet: null,
  created_at: '',
  checks,
  ...patch
})

const on =
  (version: string) =>
  (files: HistoryFile[]): boolean =>
    files.every((file) => file.version === version)

describe('judgeFinding', () => {
  it.each([
    ['novo', [], 'v1', 'não conferido', 0],
    ['conferido por outro', [check('checked', 'bia')], 'v1', 'conferido', 1],
    [
      'o mesmo agente duas vezes conta uma',
      [check('checked', 'bia'), check('checked', ' BIA ')],
      'v1',
      'conferido',
      1
    ],
    ['dois agentes', [check('checked', 'bia'), check('checked', 'caio')], 'v1', 'conferido', 2],
    ['conferido só pelo autor não conta', [check('checked', 'Ana')], 'v1', 'não conferido', 0],
    ['comprovado, até pelo autor', [check('proved', 'ana')], 'v1', 'comprovado', 10],
    ['novo com arquivo mudado', [], 'v2', 'conferir de novo', -1],
    ['mudou depois da prova', [check('proved', 'bia')], 'v2', 'conferir de novo', -1],
    [
      'mudou e foi conferido de novo',
      [check('proved', 'bia'), check('checked', 'caio', 'v2')],
      'v2',
      'conferido',
      1
    ],
    [
      'quem lê a versão antiga vê a prova dela',
      [check('proved', 'bia'), check('checked', 'caio', 'v2')],
      'v1',
      'comprovado',
      10
    ],
    [
      'a última confirmação vale mais que a versão do registro',
      [check('checked', 'bia', 'v2')],
      'v1',
      'conferir de novo',
      -1
    ],
    [
      'contestado vence prova e conferência anteriores',
      [check('proved', 'bia'), check('checked', 'caio'), check('contradicted', 'davi')],
      'v1',
      'contestado',
      -1
    ],
    [
      'conferir não derruba a contestação',
      [check('contradicted', 'davi'), check('checked', 'caio')],
      'v1',
      'contestado',
      -1
    ],
    [
      'prova posterior derruba a contestação',
      [check('contradicted', 'davi'), check('proved', 'caio')],
      'v1',
      'comprovado',
      10
    ]
  ] as const)('%s', (_, checks, version, status, score) => {
    expect(judgeFinding(finding([...checks]), on(version))).toEqual({ status, score })
  })
})

describe('rankFindings', () => {
  it('ordena por confiança, depois pelo mais novo, e tira o contestado', () => {
    const ranked = rankFindings(
      [
        finding([], { id: 1 }),
        finding([check('contradicted', 'bia')], { id: 2 }),
        finding([], { id: 3, files: at('v0') }),
        finding([check('checked', 'bia')], { id: 4 }),
        finding([check('proved', 'bia')], { id: 5 }),
        finding([], { id: 6 })
      ],
      on('v1')
    )
    expect(ranked.map((item) => item.id)).toEqual([5, 4, 6, 1, 3])
  })
})

describe('findingKey', () => {
  it('ignora caixa, espaços, ponto final e ordem dos arquivos', () => {
    const [a, b] = [{ path: 'a.ts', version: '1' }, { path: 'b.ts' }]
    expect(findingKey(' O  CSV sai\nem UTF-8. ', [a, b])).toBe(
      findingKey('o csv sai em utf-8', [b, { path: 'a.ts', version: '2' }])
    )
    expect(findingKey('x', [a])).not.toBe(findingKey('x', [b]))
    expect(findingKey('x', [a])).not.toBe(findingKey('y', [a]))
  })
})

const ranked = (
  count: number,
  text = 'O CSV sai em UTF-8 com separador do locale'
): RankedFinding[] =>
  Array.from({ length: count }, (_, index) => ({
    ...finding([], { id: 100 + index, text }),
    status: 'não conferido',
    score: 0
  }))

describe('findingIndex', () => {
  it('uma linha por achado, com quantos arquivos a mais', () => {
    const [item] = ranked(1, 'x')
    expect(findingIndex([item], 700, 'mais')).toBe('- #100 [não conferido] x (src/a.ts)')
    const two = { ...item, files: [...item.files, { path: 'b.ts' }] }
    expect(findingIndex([two], 700, 'mais')).toBe('- #100 [não conferido] x (src/a.ts +1)')
  })

  it('corta em linha inteira e soma o que ficou de fora', () => {
    const lines = findingIndex(ranked(50), 700, 'mais').split('\n')
    expect(lines.join('\n').length).toBeLessThanOrEqual(700)
    expect(lines.at(-1)).toBe(`- e mais ${50 - (lines.length - 1)}: mais`)
    expect(lines.slice(0, -1).every((line) => line.endsWith('(src/a.ts)'))).toBe(true)
  })

  it('sem espaço nem para o aviso, nada', () => {
    expect(findingIndex(ranked(3), 5, 'mais')).toBe('')
  })
})

describe('findingBlock', () => {
  const options = { taskId: 7, agent: 'Explore-a1', command: 'PONTE', max: 1200 }

  it('sem achado, só como gravar, com o nome do agente', () => {
    const text = findingBlock([], options)
    expect(text).not.toContain('##')
    expect(text).toContain('task_findings action=add task_id=7 agent="Explore-a1"')
    expect(text).toContain('PONTE finding --task 7 --agent "Explore-a1" --file')
    expect(findingBlock([], { ...options, agent: undefined })).toContain('<nome só seu>')
  })

  it.each([1, 10, 200])('com %i, respeita o teto e diz como abrir e gravar', (count) => {
    const text = findingBlock(ranked(count), options)
    expect(text.length).toBeLessThanOrEqual(1200)
    expect(text).toContain('## Achados')
    expect(text).toContain('- #100 [não conferido]')
    expect(text).toContain('action=get task_id=7')
    expect(text).toContain('action=add task_id=7')
  })

  it('com pouco espaço, fica só como gravar; com menos ainda, nada', () => {
    expect(findingBlock(ranked(3), { ...options, max: 200 })).toMatch(/^Descobriu[^\n]*$/)
    expect(findingBlock(ranked(3), { ...options, max: 50 })).toBe('')
  })
})
