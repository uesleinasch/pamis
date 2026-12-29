import { describe, expect, it } from 'vitest'
import { markdownToProsemirror, type PMDoc } from '@shared/markdownToProsemirror'
import { prosemirrorToMarkdown } from '@shared/notesMarkdown'
import {
  MEMORY_LIMITS,
  appendFact,
  changeFact,
  factId,
  factNode,
  linkedFacts,
  planAdd,
  readFacts,
  searchFacts,
  similarFacts,
  type Fact
} from './projectMemory'

const page = (markdown: string): PMDoc => markdownToProsemirror(markdown)
const toMarkdown = (doc: PMDoc): string =>
  prosemirrorToMarkdown(JSON.stringify(doc), undefined, { mentionLinks: true })
const fact = (text: string, patch: Partial<Fact> = {}): Fact => ({
  id: factId(text),
  text,
  task_id: null,
  date: null,
  ...patch
})
const node = (text: string): ReturnType<typeof factNode> =>
  factNode(text, { id: 12, name: 'Exportar CSV' }, '2026-12-29')

describe('ler', () => {
  it('lê o que grava, com task e data, e o Markdown vai e volta sem trocar o id', () => {
    const doc = appendFact(page('Introdução'), node('Rode `npm test` (sem watch)'))
    const [saved] = readFacts(doc)
    expect(saved).toEqual({
      id: factId('Rode `npm test` (sem watch)'),
      text: 'Rode `npm test` (sem watch)',
      task_id: 12,
      date: '2026-12-29'
    })
    expect(toMarkdown(doc)).toContain(
      '- Rode `npm test` (sem watch) (@[Exportar CSV](task:12), 2026-12-29)'
    )
    const [again] = readFacts(page(toMarkdown(doc)))
    expect(again).toMatchObject({ id: saved.id, task_id: 12, date: '2026-12-29' })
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
    expect(readFacts(appendFact(page(''), node(text)))[0]).toMatchObject({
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

describe('mudar', () => {
  const doc = page('# Meu título\n\nIntro\n\n- um\n- dois\n\n## Outra\n\n- três\n\nFim **forte**')

  it('acrescenta na última lista e não mexe em mais nada', () => {
    const next = appendFact(doc, node('quatro'))
    expect(readFacts(next).map((item) => item.text)).toEqual(['um', 'dois', 'três', 'quatro'])
    expect(next.content.filter((_, index) => index !== 4)).toEqual(
      doc.content.filter((_, index) => index !== 4)
    )
    expect(appendFact(page('Só texto'), node('a')).content.map(({ type }) => type)).toEqual([
      'paragraph',
      'bulletList'
    ])
  })

  it('troca no lugar; tirar o último item tira a lista, e o resto fica idêntico', () => {
    const swapped = changeFact(doc, factId('um'), node('novo'))
    expect(readFacts(swapped).map((item) => item.text)).toEqual(['novo', 'dois', 'três'])
    const removed = changeFact(doc, factId('três'))
    expect(removed.content).toEqual(doc.content.filter((_, index) => index !== 4))
    expect(changeFact(doc, 'nenhum')).toEqual(doc)
  })

  it('tirar um item preserva a lista aninhada nele', () => {
    const paragraph = (text: string): PMDoc['content'][number] => ({
      type: 'paragraph',
      content: [{ type: 'text', text }]
    })
    const nested: PMDoc = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                paragraph('mãe'),
                {
                  type: 'taskList',
                  content: [
                    { type: 'taskItem', attrs: { checked: true }, content: [paragraph('filha')] }
                  ]
                }
              ]
            }
          ]
        }
      ]
    }
    expect(readFacts(nested).map((item) => item.text)).toEqual(['mãe', 'filha'])
    expect(changeFact(nested, factId('mãe')).content).toEqual([
      { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('filha')] }] }
    ])
    const swapped = changeFact(nested, factId('mãe'), node('nova'))
    expect(readFacts(swapped).map((item) => item.text)).toEqual(['nova', 'filha'])
  })

  it('fato repetido à mão: trocar deixa um só', () => {
    const twice = page('- igual\n- outro\n- Igual.')
    const next = changeFact(twice, factId('igual'), node('novo'))
    expect(readFacts(next).map((item) => item.text)).toEqual(['novo', 'outro'])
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

  it('planAdd: cada caminho', () => {
    const [deploy, port] = facts
    const plan = (text: string, options = {}): string => planAdd(facts, text, options).kind
    expect(plan('Datas são gravadas em UTC')).toBe('add')
    expect(plan('o deploy sai só por TAG em production.')).toBe('same')
    expect(plan('O deploy sai só por merge em production')).toBe('similar')
    expect(plan('O deploy sai só por merge em production', { distinct: true })).toBe('add')
    expect(plan('O deploy sai só por merge', { replaces: deploy.id })).toBe('replace')
    expect(plan(port.text, { replaces: deploy.id })).toBe('merge')
    expect(plan('Qualquer', { replaces: 'sumiu' })).toBe('missing')
  })

  it('no teto só entra trocando', () => {
    const full = Array.from({ length: MEMORY_LIMITS.facts }, (_, i) =>
      fact(`assunto${i} valor${i}`)
    )
    expect(planAdd(full, 'Datas são gravadas em UTC').kind).toBe('full')
    expect(planAdd(full, 'Datas são gravadas em UTC', { replaces: full[0].id }).kind).toBe(
      'replace'
    )
  })

  it('busca: sem query, tudo do mais novo ao mais antigo; com ela, por acertos', () => {
    expect(searchFacts(facts).map((item) => item.id)).toEqual(facts.map((f) => f.id).reverse())
    expect(searchFacts(facts, 'porta do deploy em production')[0]).toBe(facts[0])
    expect(searchFacts(facts, 'nada disso')).toEqual([])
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

  it('sem ligação, nada', () => {
    expect(linkedFacts([fact('Datas em UTC', { task_id: 7 })], none)).toEqual([])
    expect(
      linkedFacts([fact('O relatório é mensal')], { ...none, about: 'Exportar o relatório' })
    ).toEqual([])
  })
})
