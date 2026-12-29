import type { HistoryFile } from './types'

export const MEMORY_KINDS = ['regra', 'armadilha', 'decisao'] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]

export const MEMORY_SOURCES = ['usuario', 'comprovado', 'agente'] as const
export type MemorySource = (typeof MEMORY_SOURCES)[number]

export const MEMORY_RATINGS = ['util', 'velha', 'errada'] as const
export type MemoryRating = (typeof MEMORY_RATINGS)[number]

export interface MemoryOldText {
  text: string
  source: MemorySource
  until: string
  why: string | null
}

export interface MemoryFact {
  id: number
  text: string
  words: string[]
  kind: MemoryKind
  source: MemorySource
  /** `projeto` com `project_id` nulo é fato de projeto apagado: fica guardado e não vale para ninguém. */
  scope: 'todos' | 'projeto'
  project_id: number | null
  /** Relativa à pasta do projeto; vazia vale para o projeto inteiro. */
  folder: string
  files: HistoryFile[]
  task_id: number | null
  pinned: boolean
  created_at: string
  updated_at: string
  history: MemoryOldText[]
  delivered: number
  last_delivered_at: string | null
  ratings: Record<MemoryRating, number>
}

export interface MemoryFactInput {
  text: string
  words?: string[]
  kind?: MemoryKind
  source: MemorySource
  /** `null` vale para todos os projetos. */
  project_id: number | null
  folder?: string
  files?: HistoryFile[]
  task_id?: number | null
  pinned?: boolean
}
