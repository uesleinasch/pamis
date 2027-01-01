import { MEMORY_ORIGINS, type MemoryKind, type MemoryOrigin } from '@shared/memory'
import type { HistoryFile } from '@shared/types'
import { cleanFact } from './memoryRules'
import { factId } from './projectMemory'

const SUGGESTIONS_PER_TASK = 3

const KIND_OF: Record<MemoryOrigin, MemoryKind> = {
  correcao: 'regra',
  achado: 'regra',
  decisao: 'decisao'
}

export interface SuggestionCandidate {
  origin: MemoryOrigin
  text: string
  project_id: number
  task_id: number
  /** Sem eles, valem os citados no texto. */
  files?: HistoryFile[]
}

export interface QueuedText {
  text: string
  task_id: number | null
  concluded_id: number | null
}

export interface Conclusion {
  /** A task que o usuário ou o agente concluiu. */
  concluded: number
  /** As que fecharam nesta conclusão. */
  closed: number[]
  /** Em cada origem, os mais recentes primeiro. */
  candidates: SuggestionCandidate[]
  /** A fila inteira, com as expiradas. */
  queue: QueuedText[]
  /** Os textos da memória que vale no projeto, com os antigos. */
  textsIn: (projectId: number) => string[]
}

export type ChosenSuggestion = SuggestionCandidate & { kind: MemoryKind }

function cleanText({ text, project_id }: SuggestionCandidate): string | null {
  try {
    return cleanFact({ text, project_id, source: 'usuario' }).text
  } catch {
    return null
  }
}

export function chooseSuggestions(conclusion: Conclusion): ChosenSuggestion[] {
  const { concluded, closed, candidates, queue, textsIn } = conclusion
  const room = new Map(
    [concluded, ...closed].map((id) => [
      id,
      SUGGESTIONS_PER_TASK -
        queue.filter((row) => row.task_id === id || row.concluded_id === id).length
    ])
  )
  const taken = new Set(queue.map((row) => factId(row.text)))
  const known = new Map(
    [...new Set(candidates.map((item) => item.project_id))].map((id) => [
      id,
      new Set(textsIn(id).map(factId))
    ])
  )
  const chosen: ChosenSuggestion[] = []
  for (const origin of MEMORY_ORIGINS) {
    for (const candidate of candidates.filter((item) => item.origin === origin)) {
      const counted = [...new Set([concluded, candidate.task_id])].filter((id) => room.has(id))
      if (counted.some((id) => room.get(id)! <= 0)) continue
      const text = cleanText(candidate)
      if (!text) continue
      const key = factId(text)
      if (taken.has(key) || known.get(candidate.project_id)!.has(key)) continue
      taken.add(key)
      for (const id of counted) room.set(id, room.get(id)! - 1)
      chosen.push({ ...candidate, text, kind: KIND_OF[origin] })
    }
  }
  return chosen
}
