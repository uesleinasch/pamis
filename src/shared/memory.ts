import { parseSqlTime } from './healthLimits'
import type { HistoryFile } from './types'

export const MEMORY_KINDS = ['regra', 'armadilha', 'decisao'] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]

export const MEMORY_SOURCES = ['usuario', 'comprovado', 'agente'] as const
export type MemorySource = (typeof MEMORY_SOURCES)[number]

export const MEMORY_ORIGINS = ['correcao', 'achado', 'decisao'] as const
export type MemoryOrigin = (typeof MEMORY_ORIGINS)[number]

export const MEMORY_RATINGS = ['util', 'velha', 'errada'] as const
export type MemoryRating = (typeof MEMORY_RATINGS)[number]

export const MEMORY_TEXT_MAX = 240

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
  /** O último sinal de vida: gravação, texto novo, "Ainda vale" ou "Confirmar". Fixar e mudar o resto não contam. */
  updated_at: string
  history: MemoryOldText[]
  delivered: number
  last_delivered_at: string | null
  last_useful_at: string | null
  ratings: Record<MemoryRating, number>
}

export const MEMORY_IDLE_DAYS = 90

/** Esquecido: sem fixar e sem sinal de vida há 90 dias. Ser entregue não é sinal de vida. */
export function isIdle(
  fact: Pick<MemoryFact, 'pinned' | 'updated_at' | 'last_useful_at'>,
  now: Date
): boolean {
  if (fact.pinned) return false
  const signs = [fact.updated_at, fact.last_useful_at].flatMap((at) =>
    at ? [parseSqlTime(at).getTime()] : []
  )
  return now.getTime() - Math.max(...signs) >= MEMORY_IDLE_DAYS * 86_400_000
}

export type SimilarFact = Pick<MemoryFact, 'id' | 'text' | 'scope'>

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

/** `existe`: gravado sem versão, não dá para saber se mudou. `desconhecido`: o projeto não tem pasta no disco. */
export type MemoryFileState = 'igual' | 'mudou' | 'sumiu' | 'existe' | 'desconhecido'

export interface MemoryFactView extends Omit<MemoryFact, 'files'> {
  files: (HistoryFile & { state: MemoryFileState })[]
}

export interface MemoryDraft {
  text: string
  words?: string[]
  kind?: MemoryKind
  /** `null` vale para todos os projetos. */
  project_id: number | null
  folder?: string
  files?: string[]
  pinned?: boolean
}

/** Campo ausente fica como está. */
export type MemoryEdit = Partial<MemoryDraft> & { why?: string }

export interface MemorySaveOptions {
  /** Id do fato que sai de cena; o texto dele vai para o histórico. */
  replaces?: number
  /** Guarda mesmo havendo fato parecido. */
  distinct?: boolean
}

export interface MemoryAcceptOptions extends MemorySaveOptions {
  edit?: Partial<MemoryDraft>
}

export type MemorySaveResult =
  | { kind: 'saved'; id: number }
  /** Já existia um fato igual: nada foi gravado. */
  | { kind: 'same'; id: number }
  | { kind: 'similar'; fact: SimilarFact }

export interface MemorySuggestion {
  id: number
  text: string
  words: string[]
  kind: MemoryKind
  origin: MemoryOrigin
  project_id: number | null
  folder: string
  files: HistoryFile[]
  task_id: number | null
  created_at: string
  expires_at: string
}

export interface MemorySuggestionView extends MemorySuggestion {
  similar: SimilarFact | null
}
