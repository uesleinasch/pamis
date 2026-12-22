import { describe, expect, it } from 'vitest'
import { groupTaskDirChanges, taskDirChangeText, type TaskDirChangeRow } from './taskDirChanges'

describe('groupTaskDirChanges', () => {
  it('junta as execuções que vão da mesma pasta para a mesma pasta, na ordem', () => {
    const run = (
      run_id: number,
      from: string,
      to: string
    ): Parameters<typeof groupTaskDirChanges>[0][number] => ({
      run_id,
      workflow: 'W',
      team: null,
      from,
      to
    })
    expect(
      groupTaskDirChanges([run(1, '/a', '/b'), run(2, '/w', '/b'), run(3, '/a', '/b')])
    ).toEqual([
      { from: '/a', to: '/b', runs: [run(1, '/a', '/b'), run(3, '/a', '/b')] },
      { from: '/w', to: '/b', runs: [run(2, '/w', '/b')] }
    ])
    expect(groupTaskDirChanges([])).toEqual([])
  })
})

describe('taskDirChangeText', () => {
  const change = (run_id: number, task_id?: number): TaskDirChangeRow => ({
    run_id,
    workflow: 'W',
    team: null,
    from: '/a',
    to: '/b',
    task_id
  })

  it('uma tarefa fala desta tarefa e do que Manter deixa', () => {
    expect(taskDirChangeText([change(1)], 'projeto')).toEqual({
      lead: 'Uma execução desta tarefa está na fila com acesso total. Quando sair da fila, o Claude Code roda sem pedir permissão na pasta nova.',
      footer:
        'Manter a pasta deixa o projeto e a pasta como estão. Rodar na pasta nova grava a mudança e a execução roda lá.'
    })
    expect(taskDirChangeText([change(1), change(2)], 'pasta').lead).toMatch(
      /^2 execuções desta tarefa estão na fila/
    )
  })

  it('no lote conta as tarefas selecionadas com execução e move todas ou nenhuma', () => {
    expect(taskDirChangeText([change(1, 702)], 'projeto', 2)).toEqual({
      lead: 'Uma das 2 tarefas selecionadas tem uma execução na fila com acesso total. Quando sair da fila, o Claude Code roda sem pedir permissão na pasta nova.',
      footer:
        'Manter a pasta não move nenhuma das 2 tarefas. Rodar na pasta nova move todas e a execução roda lá.'
    })
    expect(
      taskDirChangeText([change(1, 702), change(2, 702), change(3, 740)], 'projeto', 5).lead
    ).toMatch(/^2 das 5 tarefas selecionadas têm 3 execuções na fila/)
  })
})
