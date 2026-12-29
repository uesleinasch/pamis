import { wordsOf } from './projectMemory'

const ENDINGS =
  'amentos imentos amento imento adoras adores adora ador acoes icoes acao icao ando endo indo adas idas ados idos ada ida ado ido ncia avel ivel mente ar er ir as es os am em ou a e o s'.split(
    ' '
  )

/** Radical aproximado: "publicar", "publica" e "publicação" viram a mesma palavra. */
export function stem(word: string): string {
  if (word.length < 5) return word
  const ending = ENDINGS.find((end) => word.endsWith(end) && word.length - end.length >= 4)
  return ending ? word.slice(0, -ending.length) : word
}

const stems = (text: string): Set<string> => new Set([...wordsOf(text)].map(stem))

/**
 * Os fatos com alguma palavra da busca, no texto ou nos sinônimos. Palavra presente em poucos fatos pesa
 * mais; no empate, vale a ordem recebida. Sem busca, devolve todos.
 */
export function searchMemory<T extends { text: string; words: string[] }>(
  facts: T[],
  query?: string
): T[] {
  if (!query?.trim()) return facts
  const indexed = facts.map((fact) => ({
    fact,
    found: stems([fact.text, ...fact.words].join(' '))
  }))
  const weights = [...stems(query)].map((word) => {
    const seen = indexed.filter(({ found }) => found.has(word)).length
    return { word, weight: seen ? Math.log(1 + facts.length / seen) : 0 }
  })
  return indexed
    .map(({ fact, found }) => ({
      fact,
      score: weights.reduce((sum, { word, weight }) => sum + (found.has(word) ? weight : 0), 0)
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ fact }) => fact)
}
