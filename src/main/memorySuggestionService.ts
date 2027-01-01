import type { Task } from '@shared/types'
import { getTask, getTaskFindings, notebookDb } from './database'
import { broadcastRefresh } from './mcp/effects'
import { isProved, projectOf, sourceOf } from './mcp/tools/projectMemory'
import { suggestFacts } from './memoryActions'
import { projectFolder } from './memoryService'
import type { SuggestionCandidate } from './memorySuggestions'
import { listLessons } from './taskHistoryQueries'

function lessonsOf(tasks: Task[]): SuggestionCandidate[] {
  const projects = new Map(tasks.map((task) => [task.id, projectOf(task)?.id]))
  return listLessons(notebookDb(), [...projects.keys()]).flatMap(
    ({ task_id, corrections, decisions }) => {
      const project_id = projects.get(task_id)
      if (!project_id) return []
      const from = { task_id, project_id }
      return [
        ...corrections.map((text) => ({ ...from, origin: 'correcao' as const, text })),
        ...decisions.map((text) => ({ ...from, origin: 'decisao' as const, text }))
      ]
    }
  )
}

function findingsOf(tasks: Task[]): SuggestionCandidate[] {
  const found = new Map(
    tasks.flatMap((task) => getTaskFindings(task.id).map((item) => [item.id, { item, task }]))
  )
  return [...found.values()]
    .sort((a, b) => b.item.id - a.item.id)
    .flatMap(({ item, task }) => {
      const source = sourceOf(item) ?? task
      const project = projectOf(source) ?? projectOf(task)
      if (!project || !isProved(item, [task, source])) return []
      return {
        origin: 'achado' as const,
        text: item.text,
        project_id: project.id,
        task_id: source.id,
        files: item.checks.findLast((check) => check.kind === 'proved')?.files ?? item.files
      }
    })
}

/** Põe na fila "Para revisar" o que a conclusão ensinou. Nunca lança: a task já foi concluída. */
export function suggestFromTask(id: number, closed = [id]): void {
  try {
    const tasks = closed.map((item) => getTask(item)).filter((task) => task !== undefined)
    const candidates = [...lessonsOf(tasks), ...findingsOf(tasks)]
    if (candidates.length === 0) return
    const added = suggestFacts(notebookDb(), projectFolder, { concluded: id, closed, candidates })
    if (added > 0) broadcastRefresh()
  } catch (error) {
    console.error(`Erro ao sugerir fatos da task ${id} para a memória:`, error)
  }
}
