import { describe, expect, it } from 'vitest'
import { noteReferences, taskReading, type ReadingTask } from './taskReading'

function item(id: number, patch: Partial<ReadingTask> = {}): ReadingTask {
  return {
    id,
    name: `T${id}`,
    status: 'proximas',
    notes_markdown: '',
    has_drawing: false,
    ...patch
  }
}

describe('noteReferences', () => {
  it('lê menções de task e página e ignora projeto', () => {
    expect(noteReferences('ver @[Login](task:12), @[Spec](page:3) e @[Pamis](project:1)')).toEqual([
      { kind: 'task', id: 12, label: 'Login' },
      { kind: 'page', id: 3, label: 'Spec' }
    ])
  })
})

describe('taskReading', () => {
  it('traz as notas das subtarefas abertas e pede para ler desenhos e citações', () => {
    const reading = taskReading(
      item(1, { has_drawing: true, notes_markdown: 'base @[Spec](page:3) e @[Sub](task:2)' }),
      [
        item(2, {
          notes_markdown: 'faz X, ver @[Outra](task:9) e @[Spec](page:3)',
          has_drawing: true
        }),
        item(3, { status: 'finalizada', notes_markdown: '@[Velha](task:8)', has_drawing: true }),
        item(4, { notes_markdown: '  ' })
      ]
    )

    expect(reading.open_subtasks.map((s) => [s.id, s.notes_markdown])).toEqual([
      [2, 'faz X, ver @[Outra](task:9) e @[Spec](page:3)'],
      [4, null]
    ])
    expect(reading.references).toEqual([
      { kind: 'page', id: 3, label: 'Spec' },
      { kind: 'task', id: 9, label: 'Outra' }
    ])
    expect(reading.must_read).toEqual([
      'read_drawing task_id=1',
      'read_drawing task_id=2',
      'read_page page_id=3',
      'get_task id=9'
    ])
    expect(reading.rules.length).toBeGreaterThan(0)
  })

  it('sem nada a ler, must_read fica vazio', () => {
    expect(taskReading(item(1), []).must_read).toEqual([])
  })
})
