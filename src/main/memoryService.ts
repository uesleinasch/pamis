import { setImmediate } from 'node:timers/promises'
import type {
  MemoryAcceptOptions,
  MemoryDraft,
  MemoryEdit,
  MemoryFact,
  MemoryFactView,
  MemorySaveOptions,
  MemorySaveResult,
  MemorySuggestionView
} from '@shared/memory'
import { getProject, notebookDb } from './database'
import { broadcastRefresh } from './mcp/effects'
import * as actions from './memoryActions'
import { factsForProject, listMemoryFacts, removeMemoryFact } from './memoryFactQueries'
import { afterPageContentChange } from './notebookService'
import { workFolder } from './workFiles'
import { tellFeed } from './feedService'

export const projectFolder: actions.FolderOf = (projectId) =>
  projectId === null
    ? null
    : workFolder({ project_working_dir: getProject(projectId)?.working_dir ?? null })

function written<T>(result: T): T {
  broadcastRefresh()
  return result
}

function resultOf(outcome: actions.SaveOutcome): MemorySaveResult {
  switch (outcome.kind) {
    case 'add':
    case 'replace':
    case 'merge':
      return { kind: 'saved', id: outcome.id }
    case 'same':
      return { kind: 'same', id: outcome.fact.id }
    case 'similar': {
      const [{ id, text, scope }] = outcome.facts
      return { kind: 'similar', fact: { id, text, scope } }
    }
    case 'full':
      throw new Error(actions.FULL_MESSAGE)
    default:
      throw new Error('O fato antigo não existe mais.')
  }
}

export const listMemory = (): Promise<MemoryFactView[]> =>
  actions.withFileStates(listMemoryFacts(notebookDb()), projectFolder, () => setImmediate())

export const createMemory = (
  { files, ...draft }: MemoryDraft,
  options?: MemorySaveOptions
): MemorySaveResult =>
  resultOf(
    written(
      actions.saveFact(
        notebookDb(),
        projectFolder,
        { ...draft, files: files?.map((path) => ({ path })), source: 'usuario' },
        options
      )
    )
  )

export const editMemory = (id: number, edit: MemoryEdit): void =>
  written(actions.editFact(notebookDb(), projectFolder, id, edit))

export const pinMemory = (id: number, pinned: boolean): void =>
  written(actions.pinFact(notebookDb(), id, pinned))

export const keepMemory = (id: number): void =>
  written(actions.keepFact(notebookDb(), projectFolder, id))

export const confirmMemory = (id: number): void => written(actions.confirmFact(notebookDb(), id))

export const removeMemory = (id: number): void => written(removeMemoryFact(notebookDb(), id))

export const listMemorySuggestions = (): MemorySuggestionView[] =>
  actions.listSuggestions(notebookDb())

export const countMemorySuggestions = (): number => actions.countSuggestions(notebookDb())

export const acceptMemorySuggestion = (
  id: number,
  options?: MemoryAcceptOptions
): MemorySaveResult =>
  resultOf(written(actions.acceptSuggestion(notebookDb(), projectFolder, id, options)))

export const refuseMemorySuggestion = (id: number): void =>
  written(actions.refuseSuggestion(notebookDb(), id))

export const memoryOfProject = (projectId: number): MemoryFact[] =>
  factsForProject(notebookDb(), projectId)

/** Escrita de agente num projeto: nunca troca o que vale para todos. */
export const saveAgentFact = (
  draft: actions.FactDraft & { source: 'agente' | 'comprovado' },
  options: MemorySaveOptions
): actions.SaveOutcome =>
  written(actions.saveFact(notebookDb(), projectFolder, draft, { ...options, ownOnly: true }))

export function importOldMemory(): void {
  const { done, refused, unread } = actions.importMemory(notebookDb(), projectFolder)
  for (const pageId of done) afterPageContentChange(pageId)
  for (const [pageId, facts] of Map.groupBy(refused, (id) => id)) {
    tellFeed({
      origin: 'sistema',
      tone: 'aviso',
      title:
        facts.length === 1
          ? '1 fato ficou fora da Memória'
          : `${facts.length} fatos ficaram fora da Memória`,
      body: 'Parece haver uma senha ou um token no texto. O original continua na página antiga.',
      route: `/notebooks?page=${pageId}`
    })
  }
  for (const pageId of unread) {
    tellFeed({
      origin: 'sistema',
      tone: 'aviso',
      title: 'Uma página de memória não pôde ser lida',
      body: 'Os fatos dela não foram para a Memória.',
      route: `/notebooks?page=${pageId}`,
      dedupe_key: `memoria:pagina:${pageId}`
    })
  }
}
