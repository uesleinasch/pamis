import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchedWords, searchMemory, stem } from './memorySearch'

interface Cases {
  facts: { key: string; text: string; words: string[] }[]
  questions: Record<string, { q: string; key: string }[]>
}
const { facts, questions } = JSON.parse(
  readFileSync(join(__dirname, 'memorySearch.cases.json'), 'utf8')
) as Cases

const fact = (key: string, text: string, words: string[] = []): Cases['facts'][number] => ({
  key,
  text,
  words
})
const keys = (list: Cases['facts'], query?: string): string[] =>
  searchMemory(list, query).map((item) => item.key)

it('formas da mesma palavra têm o mesmo radical, e palavra curta fica como está', () => {
  expect(new Set(['publicar', 'publica', 'publicacao', 'publicado'].map(stem)).size).toBe(1)
  expect(stem('tag')).toBe('tag')
})

describe('searchMemory', () => {
  const list = [
    fact('release', 'Release só sai quando o usuário pedir', ['publicar', 'versão']),
    fact('usuario', 'O usuário confere a tela no app'),
    fact('fila', 'O sync passa por uma fila única')
  ]

  it('acha pelo sinônimo, sem acento e em outra forma da palavra', () => {
    expect(keys(list, 'publicação da VERSAO')).toEqual(['release'])
  })

  it('a palavra rara pesa mais que a comum', () => {
    expect(keys(list, 'usuário fila')[0]).toBe('fila')
  })

  it('no empate vale a ordem recebida; sem busca, todos; sem palavra em comum, nenhum', () => {
    expect(keys(list, 'usuário')).toEqual(['release', 'usuario'])
    expect(keys(list, '  ')).toHaveLength(3)
    expect(keys(list, 'kubernetes')).toEqual([])
  })
})

it('matchedWords: as palavras da busca como foram escritas, no texto ou nos sinônimos', () => {
  const release = fact('release', 'Release só sai quando o usuário pedir', ['publicar', 'versão'])
  expect(matchedWords(release, 'a publicação da VERSÃO, do usuário no kubernetes')).toEqual([
    'publicação',
    'VERSÃO',
    'usuário'
  ])
  expect(matchedWords(release)).toEqual([])
})

describe('prova da busca', () => {
  it.each(Object.keys(questions))('%s: 9 em cada 10 entre os 3 primeiros', (name) => {
    const missed = questions[name].filter(({ q, key }) => !keys(facts, q).slice(0, 3).includes(key))
    expect(missed.length, missed.map(({ q }) => q).join(' | ')).toBeLessThanOrEqual(
      questions[name].length / 10
    )
  })
})
