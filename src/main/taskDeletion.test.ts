import { describe, expect, it } from 'vitest'
import { deleteTasksWithEffects, type TaskDeletionDeps } from './taskDeletion'

function fakeDeps(): { deps: TaskDeletionDeps; calls: string[] } {
  const calls: string[] = []
  const log = (name: string) => (ids: number[]) => void calls.push(`${name}:${ids.join(',')}`)
  const deps: TaskDeletionDeps = {
    withSubtasks: (ids) => [...ids, ...ids.map((id) => id * 10)],
    calendarIds: (ids) => ids.filter((id) => id !== 1),
    cancelRuns: log('runs'),
    disposeTerminals: log('terminals'),
    archiveInNotion: log('notion'),
    runningTimers: (ids) => ids.filter((id) => id === 10),
    deleteRows: log('rows'),
    notifyDeleted: log('notify'),
    removeFiles: async (ids) => log('files')(ids),
    deleteFromGoogle: log('google')
  }
  return { deps, calls }
}

describe('deleteTasksWithEffects', () => {
  it('leva as subtarefas a todos os efeitos; aviso à tela, arquivos e Google saem depois das linhas', async () => {
    const { deps, calls } = fakeDeps()
    expect(await deleteTasksWithEffects([1, 2], deps)).toEqual([1, 2, 10, 20])
    expect(calls).toEqual([
      'runs:1,2,10,20',
      'terminals:1,2,10,20',
      'notion:1,2,10,20',
      'rows:1,2',
      'notify:10',
      'files:1,2,10,20',
      'google:2,10,20'
    ])
  })

  it('lista vazia não faz nada', async () => {
    const { deps, calls } = fakeDeps()
    expect(await deleteTasksWithEffects([], deps)).toEqual([])
    expect(calls).toEqual([])
  })
})
