import {
  hasSecret,
  type MemoryFact,
  type MemoryFactInput,
  type MemoryFileState
} from '@shared/memory'
import type { HistoryFile } from '@shared/types'
import { MEMORY_LIMITS, factId, similarFacts } from './projectMemory'
import { WORK_FILE_LIMITS, pathInside, type FileNow } from './workFiles'

export const FACT_LIMITS = {
  text: MEMORY_LIMITS.text,
  facts: MEMORY_LIMITS.facts,
  words: 12,
  word: 40
}

export const flat = (value: string): string => value.replace(/\s+/g, ' ').trim()

/** Lança com a mensagem para quem gravou quando o fato não pode ser guardado. */
export function cleanFact(
  input: MemoryFactInput,
  { sameText = false, orphan = false }: { sameText?: boolean; orphan?: boolean } = {}
): Required<MemoryFactInput> {
  const text = flat(input.text)
  if (!/[\p{L}\p{N}]/u.test(text)) throw new Error('O fato precisa ser uma frase.')
  // O texto importado da página pode passar do limite, e fixar ou confirmar não pode esbarrar nele.
  if (!sameText && text.length > FACT_LIMITS.text) {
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
  if (files.length > WORK_FILE_LIMITS.files) {
    throw new Error(`Use até ${WORK_FILE_LIMITS.files} arquivos.`)
  }
  if (hasSecret(text, ...words, ...files.map((file) => file.why))) {
    throw new Error('O fato parece ter uma senha ou um token: tire esse trecho.')
  }
  const folder = (input.folder ?? '').trim().replace(/^\.?\/*$/, '')
  if (/^[/~]/.test(folder)) throw new Error('Use uma pasta com caminho relativo à do projeto.')
  if (input.project_id === null && !orphan && (folder || files.length > 0)) {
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

export function fileState(file: HistoryFile, now: FileNow): MemoryFileState {
  if (!now) return 'desconhecido'
  if (!now.exists) return 'sumiu'
  if (!file.version) return 'existe'
  return file.version === now.version ? 'igual' : 'mudou'
}
