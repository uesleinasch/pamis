import {
  hasSecret,
  isIdle,
  type MemoryDraft,
  type MemoryFactView,
  type MemoryFileState,
  type MemoryKind,
  type MemorySuggestion
} from '@shared/memory'
import { matchesQuery } from '@renderer/components/shell/paletteCommands'
import { parseArchivedAt } from '@renderer/components/tasks/archiveView'

export type MemorySituation = 'all' | 'conferir' | 'semprova' | 'inutil'

export interface MemoryFilters {
  query: string
  /** `null` são os que valem para todos os projetos. */
  project: number | null | 'all'
  kind: MemoryKind | 'all'
  situation: MemorySituation
}

export const NO_FILTERS: MemoryFilters = {
  query: '',
  project: 'all',
  kind: 'all',
  situation: 'all'
}

export interface MemoryGroup {
  key: 'fixados' | 'outros'
  name: string
  facts: MemoryFactView[]
}

export const needsCheck = (state: MemoryFileState): boolean =>
  state === 'mudou' || state === 'sumiu'

export const isChanged = (fact: MemoryFactView): boolean =>
  fact.files.some((file) => needsCheck(file.state))

/** A conferir: um arquivo mudou ou sumiu, ou o fato foi esquecido. */
export const isDoubtful = (fact: MemoryFactView, now = new Date()): boolean =>
  isChanged(fact) || isIdle(fact, now)

export const isMissingFile = (fact: MemoryFactView): boolean =>
  fact.files.some((file) => file.state === 'sumiu')

export const isUnproven = (fact: MemoryFactView): boolean => fact.source === 'agente'

export const isOrphan = (fact: Pick<MemoryFactView, 'scope' | 'project_id'>): boolean =>
  fact.scope === 'projeto' && fact.project_id === null

const SITUATION: Record<MemorySituation, (fact: MemoryFactView, now?: Date) => boolean> = {
  all: () => true,
  conferir: isDoubtful,
  semprova: isUnproven,
  inutil: (fact) => fact.delivered > 0 && fact.ratings.util === 0
}

export function filterFacts(
  facts: MemoryFactView[],
  filters: MemoryFilters,
  now?: Date
): MemoryFactView[] {
  const { query, project, kind, situation } = filters
  return facts.filter(
    (fact) =>
      (project === 'all' ||
        (project === null ? fact.scope === 'todos' : fact.project_id === project)) &&
      (kind === 'all' || fact.kind === kind) &&
      SITUATION[situation](fact, now) &&
      matchesQuery(
        [fact.text, ...fact.words, fact.folder, ...fact.files.map((file) => file.path)].join(' '),
        query
      )
  )
}

export function groupFacts(facts: MemoryFactView[]): MemoryGroup[] {
  const groups: MemoryGroup[] = [
    { key: 'fixados', name: 'Fixados', facts: facts.filter((fact) => fact.pinned) },
    { key: 'outros', name: 'Outros fatos', facts: facts.filter((fact) => !fact.pinned) }
  ]
  return groups.filter((group) => group.facts.length > 0)
}

export function daysLeft(expiresAt: string, now: Date): number {
  const end = parseArchivedAt(expiresAt)
  return end ? Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 86_400_000)) : 1
}

export interface FactFields {
  text: string
  words: string[]
  kind: MemoryKind
  /** `null` vale para todos; `undefined` é projeto ainda não escolhido, ou apagado. */
  project_id: number | null | undefined
  folder: string
  files: string[]
  pinned: boolean
  why: string
}

export const newFields = (project: number | null | undefined): FactFields => ({
  text: '',
  words: [],
  kind: 'regra',
  project_id: project,
  folder: '',
  files: [],
  pinned: false,
  why: ''
})

export const factFields = (fact: MemoryFactView): FactFields => ({
  text: fact.text,
  words: fact.words,
  kind: fact.kind,
  project_id: isOrphan(fact) ? undefined : fact.project_id,
  folder: fact.folder,
  files: fact.files.map((file) => file.path),
  pinned: fact.pinned,
  why: ''
})

export const suggestionFields = (suggestion: MemorySuggestion): FactFields => ({
  text: suggestion.text,
  words: suggestion.words,
  kind: suggestion.kind,
  project_id: suggestion.project_id,
  folder: suggestion.folder,
  files: suggestion.files.map((file) => file.path),
  pinned: false,
  why: ''
})

export const isRewritten = (before: FactFields, now: FactFields): boolean =>
  now.text.trim() !== before.text

export const draftOf = (fields: FactFields): MemoryDraft => ({
  text: fields.text.trim(),
  words: fields.words,
  kind: fields.kind,
  project_id: fields.project_id ?? null,
  folder: fields.folder,
  files: fields.files,
  pinned: fields.pinned
})

/** Só o que mudou, para não desfazer o que um agente gravou com o formulário aberto. */
export function changesOf(before: FactFields, now: FactFields): Partial<MemoryDraft> {
  const { text, ...rest } = draftOf(now)
  const old = draftOf(before)
  const changed = Object.entries(rest).filter(
    ([key, value]) => JSON.stringify(value) !== JSON.stringify(old[key as keyof MemoryDraft])
  )
  return {
    ...Object.fromEntries(changed),
    ...(isRewritten(before, now) && { text }),
    ...(now.project_id !== before.project_id && { project_id: now.project_id ?? null })
  }
}

export interface FieldProblems {
  text?: 'senha' | 'vazio'
  words?: 'senha'
  why?: 'senha'
  project?: 'vazio'
}

export function problemsOf(
  fields: FactFields,
  { tried, orphan, rewritten }: { tried: boolean; orphan: boolean; rewritten: boolean }
): FieldProblems {
  return {
    ...(hasSecret(fields.text)
      ? { text: 'senha' as const }
      : tried && !/[\p{L}\p{N}]/u.test(fields.text) && { text: 'vazio' as const }),
    ...(hasSecret(...fields.words) && { words: 'senha' as const }),
    ...(rewritten && hasSecret(fields.why) && { why: 'senha' as const }),
    ...(tried && fields.project_id === undefined && !orphan && { project: 'vazio' as const })
  }
}
