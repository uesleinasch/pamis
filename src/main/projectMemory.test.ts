import { describe, expect, it } from 'vitest'
import { markdownToProsemirror, type PMDoc } from '@shared/markdownToProsemirror'
import { factId, linkedFacts, readFacts, similarFacts, type Fact } from './projectMemory'

const page = (markdown: string): PMDoc => markdownToProsemirror(markdown)
const SOURCE = '(@[Exportar CSV](task:12), 2026-12-29)'
const fact = (text: string, patch: Partial<Fact> = {}): Fact => ({
  id: factId(text),
  text,
  task_id: null,
  date: null,
  ...patch
})

describe('ler', () => {
  it('lê a frase, a task e a data', () => {
    const text = 'Rode `npm test` (sem watch)'
    expect(readFacts(page(`Introdução\n\n- ${text} ${SOURCE}`))).toEqual([
      { id: factId(text), text: 'Rode npm test (sem watch)', task_id: 12, date: '2026-12-29' }
    ])
  })

  it('lê também a lista aninhada', () => {
    const paragraph = (text: string): PMDoc['content'][number] => ({
      type: 'paragraph',
      content: [{ type: 'text', text }]
    })
    const inner = {
      type: 'taskList',
      content: [{ type: 'taskItem', content: [paragraph('filha')] }]
    }
    const doc: PMDoc = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [paragraph('mãe'), inner] }]
        }
      ]
    }
    expect(readFacts(doc).map((item) => item.text)).toEqual(['mãe', 'filha'])
  })

  it('item editado à mão continua sendo fato, sem task, sem data ou com o resto fora do lugar', () => {
    const doc = page(
      [
        'Texto solto (2026-01-01)',
        '- só a frase',
        '- com data (2026-12-01)',
        '- com task (@[A](task:3))',
        '- **negrito** (@[A](task:3), 2026-12-02) e um resto',
        '- cita @[B](task:4) no meio',
        '',
        '1. numerada',
        '',
        '- [x] marcada',
        '> - citação'
      ].join('\n')
    )
    expect(readFacts(doc).map(({ text, task_id, date }) => [text, task_id, date])).toEqual([
      ['só a frase', null, null],
      ['com data', null, '2026-12-01'],
      ['com task', 3, null],
      ['negrito e um resto', 3, '2026-12-02'],
      ['cita @B no meio', 4, null],
      ['numerada', null, null],
      ['marcada', null, null]
    ])
  })

  it('o parêntese do próprio fato não é confundido com a origem', () => {
    const text = 'O contrato vence (2026-01-01)'
    expect(readFacts(page(`- ${text} ${SOURCE}`))[0]).toMatchObject({
      text,
      date: '2026-12-29'
    })
  })

  it('id: igual sem contar caixa, espaço e ponto final; muda com a frase', () => {
    expect(factId('O deploy  sai por TAG.')).toBe(factId('o deploy sai por tag'))
    expect(factId('O deploy sai por tag')).not.toBe(factId('O deploy sai por merge'))
    expect(factId('x')).toMatch(/^[0-9a-f]{8}$/)
  })
})

describe('parecido', () => {
  const facts = [
    'O deploy sai só por tag em production',
    'A porta do MCP é 39237',
    'Os testes e2e rodam com xvfb-run no CI'
  ].map((text) => fact(text))
  const similar = (text: string): string[] => similarFacts(facts, text).map((item) => item.text)

  it('reconhece a versão nova do mesmo fato e o fato que cabe no outro', () => {
    expect(similar('O deploy sai só por merge em production')).toEqual([facts[0].text])
    expect(similar('A porta do MCP é 40000')).toEqual([facts[1].text])
    expect(
      similar('A porta padrão do MCP é 39237 no app instalado, e 39238 em desenvolvimento')
    ).toEqual([facts[1].text])
  })

  it('assunto em comum não basta', () => {
    expect(similar('Os testes unitários usam node:sqlite')).toEqual([])
    expect(similar('O MCP não abre o navegador')).toEqual([])
    expect(similar('de a o')).toEqual([])
  })
})

describe('ligados à task', () => {
  const none = { family: [], files: [], about: '' }

  it('família, arquivo em comum ou duas palavras; o mais ligado primeiro', () => {
    const family = fact('Datas em UTC', { task_id: 7 })
    const file = fact('O separador de src/main/csv.ts é ponto e vírgula')
    const words = fact('Exportar relatório pede aprovação')
    const other = fact('O relatório é mensal', { task_id: 9 })
    const linked = linkedFacts([other, words, file, family], {
      family: [6, 7],
      files: ['./src/main/csv.ts'],
      about: 'Exportar o relatório de vendas'
    })
    expect(linked).toEqual([family, file, words])
  })

  it('liga também pelos arquivos do fato, sem o caminho no texto', () => {
    const own = { ...fact('Separador fixo'), files: [{ path: 'src/csv.ts' }] }
    expect(linkedFacts([own], { ...none, files: ['./src/csv.ts'] })).toEqual([own])
    expect(linkedFacts([own], { ...none, files: ['src/xcsv.ts'] })).toEqual([])
  })

  it('vizinha: depois do arquivo e antes das palavras; só marca o que não entraria sem ela', () => {
    const about = 'Exportar o relatório de vendas'
    const facts = {
      words: fact('Exportar relatório pede aprovação', { task_id: 9 }),
      near: fact('Fila roda no Redis', { task_id: 20 }),
      both: fact('Relatório de vendas é mensal', { task_id: 20 }),
      file: fact('O separador de src/csv.ts é fixo', { task_id: 20 }),
      family: fact('Datas em UTC', { task_id: 7 })
    }
    const context = { family: [7], neighbors: [20, 7], files: ['src/csv.ts'], about }
    expect(linkedFacts(Object.values(facts), context)).toEqual([
      facts.family,
      facts.file,
      facts.both,
      { ...facts.near, neighbor: true },
      facts.words
    ])
    expect(linkedFacts([facts.near], { ...context, neighbors: [] })).toEqual([])
  })

  it('a nota desempata só dentro da mesma ligação', () => {
    const at = (day: number): string => `2026-12-0${day} 10:00:00`
    const make = (text: string, task_id: number, merit = {}): Fact => ({
      ...fact(text, { task_id }),
      ...merit
    })
    const facts = [
      make('Ruim', 7, { disliked: true, last_useful_at: at(9) }),
      make('Sem nota', 7),
      make('Útil antes', 7, { last_useful_at: at(1) }),
      make('Útil depois', 7, { last_useful_at: at(2) }),
      make('Relatório de vendas aprovado', 9, { last_useful_at: at(9) })
    ]
    const linked = linkedFacts(facts, { ...none, family: [7], about: 'Relatório de vendas' })
    expect(linked.map(({ text }) => text)).toEqual([
      'Útil depois',
      'Útil antes',
      'Sem nota',
      'Ruim',
      'Relatório de vendas aprovado'
    ])
  })

  it('sem ligação, nada', () => {
    expect(linkedFacts([fact('Datas em UTC', { task_id: 7 })], none)).toEqual([])
    expect(
      linkedFacts([fact('O relatório é mensal')], { ...none, about: 'Exportar o relatório' })
    ).toEqual([])
  })
})
