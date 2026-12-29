import type { MemoryFact, MemoryFactInput } from '@shared/memory'
import { MEMORY_LIMITS, factId, similarFacts } from './projectMemory'
import { pathInside } from './workFiles'

export const FACT_LIMITS = {
  text: MEMORY_LIMITS.text,
  facts: MEMORY_LIMITS.facts,
  words: 12,
  word: 40
}

const SECRETS = [
  /\b(?:sk|rk|pk)[-_][A-Za-z0-9_-]{12,}/,
  /\b(?:gh[pousr]_|github_pat_|glpat-|xox[abeoprs]-|ATATT|AIza|npm_)[A-Za-z0-9_-]{8,}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{12,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /:\/\/[^\s/:@]+:[^\s/@]+@/,
  /\bbearer\s+(?=\S*\d)[A-Za-z0-9._~+/-]{12,}/i,
  /(?:senha|password|passwd|pwd|secret|segredo|token|api[_-]?key)["'`]?\s*[:=]\s*["'`]?(?=\S*\d)\S{6,}/i
]

export const hasSecret = (...texts: (string | null | undefined)[]): boolean =>
  texts.some((text) => text && SECRETS.some((secret) => secret.test(text)))

const flat = (value: string): string => value.replace(/\s+/g, ' ').trim()

/** Lança com a mensagem para quem gravou quando o fato não pode ser guardado. */
export function cleanFact(input: MemoryFactInput): Required<MemoryFactInput> {
  const text = flat(input.text)
  if (!/[\p{L}\p{N}]/u.test(text)) throw new Error('O fato precisa ser uma frase.')
  if (text.length > FACT_LIMITS.text) {
    throw new Error(`O fato passa de ${FACT_LIMITS.text} caracteres.`)
  }
  const words = [
    ...new Map(
      (input.words ?? []).map(flat).map((word) => [word.toLowerCase(), word] as const)
    ).values()
  ].filter(Boolean)
  if (words.length > FACT_LIMITS.words || words.some((word) => word.length > FACT_LIMITS.word)) {
    throw new Error(
      `Use até ${FACT_LIMITS.words} sinônimos, com até ${FACT_LIMITS.word} caracteres cada.`
    )
  }
  const files = input.files ?? []
  if (hasSecret(text, ...words, ...files.map((file) => file.why))) {
    throw new Error('O fato parece ter uma senha ou um token: tire esse trecho.')
  }
  const folder = (input.folder ?? '').trim().replace(/^\.?\/*$/, '')
  if (input.project_id === null && (folder || files.length > 0)) {
    throw new Error('Pasta e arquivos só valem num fato de projeto.')
  }
  return {
    text,
    words,
    kind: input.kind ?? 'regra',
    source: input.source,
    project_id: input.project_id,
    folder: folder && pathInside(folder, null).replace(/\/+$/, ''),
    files,
    task_id: input.task_id ?? null,
    pinned: input.pinned ?? false
  }
}

export type FactPlan =
  | { kind: 'add' }
  | { kind: 'full' }
  | { kind: 'same'; fact: MemoryFact }
  | { kind: 'similar'; facts: MemoryFact[] }

/** `facts` são os que valem no mesmo projeto, com os que valem para todos. */
export function planFact(
  facts: MemoryFact[],
  { text, project_id }: { text: string; project_id: number | null },
  distinct = false
): FactPlan {
  const same = facts.find((fact) => factId(fact.text) === factId(text))
  if (same) return { kind: 'same', fact: same }
  const similar = distinct ? [] : similarFacts(facts, text)
  if (similar.length > 0) return { kind: 'similar', facts: similar }
  const siblings = facts.filter((fact) => fact.project_id === project_id)
  return { kind: siblings.length >= FACT_LIMITS.facts ? 'full' : 'add' }
}
