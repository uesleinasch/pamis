import type { TaskDirChange } from '@shared/types'

export type TaskDirChangeRow = TaskDirChange & { task_id?: number; task_name?: string }

export interface TaskDirGroup<T extends TaskDirChange = TaskDirChangeRow> {
  from: string
  to: string
  runs: T[]
}

export function groupTaskDirChanges<T extends TaskDirChange>(changes: T[]): TaskDirGroup<T>[] {
  const groups: TaskDirGroup<T>[] = []
  for (const change of changes) {
    const group = groups.find((g) => g.from === change.from && g.to === change.to)
    if (group) group.runs.push(change)
    else groups.push({ from: change.from, to: change.to, runs: [change] })
  }
  return groups
}

export function taskDirChangeText(
  changes: TaskDirChangeRow[],
  what: 'pasta' | 'projeto',
  selected = 1
): { lead: string; footer: string } {
  const one = changes.length === 1
  const runsGo = one ? 'a execução roda' : 'as execuções rodam'
  const tail =
    'na fila com acesso total. Quando sair da fila, o Claude Code roda sem pedir permissão na pasta nova.'
  if (selected <= 1) {
    return {
      lead: `${one ? 'Uma execução desta tarefa está' : `${changes.length} execuções desta tarefa estão`} ${tail}`,
      footer: `Manter a pasta deixa ${what === 'projeto' ? 'o projeto e a pasta como estão' : 'a pasta como está'}. Rodar na pasta nova grava a mudança e ${runsGo} lá.`
    }
  }
  const tasks = new Set(changes.map((c) => c.task_id)).size
  return {
    lead: `${tasks === 1 ? 'Uma' : tasks} das ${selected} tarefas selecionadas ${tasks === 1 ? 'tem' : 'têm'} ${one ? 'uma execução' : `${changes.length} execuções`} ${tail}`,
    footer: `Manter a pasta não move nenhuma das ${selected} tarefas. Rodar na pasta nova move todas e ${runsGo} lá.`
  }
}
