import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskStatus } from '@shared/types'
import {
  BLOCKED_PARENT_MESSAGE,
  BLOCKED_TASK_MESSAGE,
  BLOCKED_WITH_SUBTASKS_MESSAGE,
  applyStatusChange,
  isUntouchedOccurrence,
  startTaskTimer,
  type NextOccurrence,
  type StatusChangeDeps
} from './taskStatusService'

interface FakeTask {
  id: number
  name: string
  status: TaskStatus
  is_blocked: boolean
  is_running: boolean
  parent_task_id: number | null
  recurrence_rule: string | null
}

let tasks: Map<number, FakeTask>
let deps: StatusChangeDeps
let calls: string[]
let occurrences: NextOccurrence[]
let suggested: [number, number[]][]

function occurrence(o: Partial<NextOccurrence> & { id: number }): NextOccurrence {
  return {
    status: 'inbox',
    total_seconds: 0,
    notes_text: null,
    has_drawing: false,
    time_entries: 0,
    subtasks: 0,
    history: 0,
    note_assets: 0,
    dependencies: 0,
    ...o
  }
}

function add(task: Partial<FakeTask> & { id: number }): void {
  tasks.set(task.id, {
    name: `task ${task.id}`,
    status: 'proximas',
    is_blocked: false,
    is_running: false,
    parent_task_id: null,
    recurrence_rule: null,
    ...task
  })
}

beforeEach(() => {
  tasks = new Map()
  calls = []
  suggested = []
  occurrences = [occurrence({ id: 100 })]
  deps = {
    getTask: (id) => tasks.get(id),
    getSubtasks: (id) => [...tasks.values()].filter((t) => t.parent_task_id === id),
    updateTaskStatus: (id, status) => {
      tasks.get(id)!.status = status
    },
    stopTimer: (id) => {
      tasks.get(id)!.is_running = false
      calls.push(`stop:${id}`)
    },
    createNextRecurrence: vi.fn((id: number) => {
      calls.push(`recurrence:${id}`)
      return { id: 100 }
    }),
    getNextOccurrences: () => occurrences,
    deleteTasks: (ids) => calls.push(`delete:${ids.join(',')}`),
    getTaskDependents: () => [],
    syncCalendar: (ids) => calls.push(`sync:${ids.join(',')}`),
    autoSync: (id) => calls.push(`autoSync:${id}`),
    notifyUnblocked: (id, name) => calls.push(`unblocked:${id}:${name}`),
    suggestMemory: (id, closed) => suggested.push([id, closed])
  }
})

describe('applyStatusChange', () => {
  it('ignora task inexistente', () => {
    expect(() => applyStatusChange(deps, 9, 'executando')).not.toThrow()
    expect(calls).toEqual([])
  })

  it('barra executando em task bloqueada e não grava nada', () => {
    add({ id: 1, is_blocked: true })
    expect(() => applyStatusChange(deps, 1, 'executando')).toThrow(BLOCKED_TASK_MESSAGE)
    expect(tasks.get(1)!.status).toBe('proximas')
    expect(calls).toEqual([])
  })

  it('barra concluir subtarefa de pai bloqueado', () => {
    add({ id: 1, is_blocked: true })
    add({ id: 2, parent_task_id: 1 })
    expect(() => applyStatusChange(deps, 2, 'finalizada')).toThrow(BLOCKED_PARENT_MESSAGE)
    expect(tasks.get(2)!.status).toBe('proximas')
  })

  it('cria a próxima recorrência ao finalizar, uma vez só', () => {
    add({ id: 1, recurrence_rule: '{"type":"daily"}' })
    applyStatusChange(deps, 1, 'finalizada')
    applyStatusChange(deps, 1, 'finalizada')
    expect(calls).toEqual(['recurrence:1', 'sync:100', 'autoSync:1', 'autoSync:1'])
  })

  it('não cria recorrência para subtarefa', () => {
    add({ id: 1 })
    add({ id: 2, parent_task_id: 1, recurrence_rule: '{"type":"daily"}' })
    applyStatusChange(deps, 2, 'finalizada')
    expect(deps.createNextRecurrence).not.toHaveBeenCalled()
  })

  it('reabrir apaga a próxima ocorrência intocada', () => {
    add({ id: 1, status: 'finalizada', recurrence_rule: '{"type":"daily"}' })
    applyStatusChange(deps, 1, 'proximas')
    expect(calls).toEqual(['delete:100', 'autoSync:1'])
  })

  it('reabrir mantém a próxima ocorrência trabalhada ligada à anterior', () => {
    add({ id: 1, status: 'finalizada', recurrence_rule: '{"type":"daily"}' })
    occurrences = [
      occurrence({ id: 100, time_entries: 2, total_seconds: 7200 }),
      occurrence({ id: 101 })
    ]
    applyStatusChange(deps, 1, 'proximas')
    expect(calls).toEqual(['delete:101', 'autoSync:1'])
  })

  it('reabrir sem próxima ocorrência não apaga nada', () => {
    add({ id: 1, status: 'finalizada', recurrence_rule: '{"type":"daily"}' })
    occurrences = []
    applyStatusChange(deps, 1, 'proximas')
    expect(calls).toEqual(['autoSync:1'])
  })

  it('mantém o pai aberto, com o timer dele, quando a última subtarefa termina', () => {
    add({ id: 1, status: 'executando', is_running: true })
    add({ id: 2, parent_task_id: 1 })
    applyStatusChange(deps, 2, 'finalizada')
    expect(tasks.get(1)!.status).toBe('executando')
    expect(tasks.get(1)!.is_running).toBe(true)
    expect(calls).toEqual(['autoSync:2'])
  })

  it('avisa só os dependentes que ficaram livres', () => {
    add({ id: 1 })
    add({ id: 2, name: 'livre' })
    add({ id: 3, name: 'ainda presa', is_blocked: true })
    deps.getTaskDependents = () => [2, 3, 99]
    applyStatusChange(deps, 1, 'finalizada')
    expect(calls).toEqual(['unblocked:2:livre', 'autoSync:1'])
  })

  it('para o timer da task ao finalizar', () => {
    add({ id: 1, status: 'executando', is_running: true })
    applyStatusChange(deps, 1, 'finalizada')
    expect(tasks.get(1)!.is_running).toBe(false)
    expect(calls).toEqual(['stop:1', 'autoSync:1'])
  })

  it('para o timer de task já finalizada que ficou rodando', () => {
    add({ id: 1, status: 'finalizada', is_running: true })
    applyStatusChange(deps, 1, 'finalizada')
    expect(calls).toEqual(['stop:1', 'autoSync:1'])
  })

  it.each(['aguardando', 'proximas', 'inbox', 'someday'] as const)(
    'para o timer ao sair de executando para %s',
    (status) => {
      add({ id: 1, status: 'executando', is_running: true })
      applyStatusChange(deps, 1, status)
      expect(tasks.get(1)!.is_running).toBe(false)
      expect(calls).toEqual(['stop:1', 'autoSync:1'])
    }
  )

  it('finalizar o pai finaliza as subtarefas abertas e para o timer delas', () => {
    add({ id: 1, status: 'executando' })
    add({ id: 2, parent_task_id: 1, status: 'executando', is_running: true })
    add({ id: 3, parent_task_id: 1, status: 'aguardando' })
    add({ id: 4, parent_task_id: 1, status: 'finalizada' })
    add({ id: 5, parent_task_id: 3, status: 'inbox' })
    applyStatusChange(deps, 1, 'finalizada')
    expect([1, 2, 3, 4, 5].map((id) => tasks.get(id)!.status)).toEqual(Array(5).fill('finalizada'))
    expect(tasks.get(2)!.is_running).toBe(false)
    expect(calls).toEqual(['stop:2', 'autoSync:2', 'autoSync:5', 'autoSync:3', 'autoSync:1'])
  })

  it('subtarefa já finalizada fica como está', () => {
    add({ id: 1 })
    add({ id: 2, parent_task_id: 1, status: 'finalizada' })
    applyStatusChange(deps, 1, 'finalizada')
    expect(calls).toEqual(['autoSync:1'])
  })

  it('recusa finalizar pai bloqueado com subtarefa aberta e não grava nada', () => {
    add({ id: 1, is_blocked: true })
    add({ id: 2, parent_task_id: 1 })
    expect(() => applyStatusChange(deps, 1, 'finalizada')).toThrow(BLOCKED_WITH_SUBTASKS_MESSAGE)
    expect(tasks.get(1)!.status).toBe('proximas')
    expect(tasks.get(2)!.status).toBe('proximas')
    expect(calls).toEqual([])
  })

  it('recusa sem gravar nada quando uma subtarefa de nível abaixo não pode fechar', () => {
    add({ id: 1 })
    add({ id: 2, parent_task_id: 1 })
    add({ id: 3, parent_task_id: 1, is_blocked: true })
    add({ id: 4, parent_task_id: 3 })
    expect(() => applyStatusChange(deps, 1, 'finalizada')).toThrow(BLOCKED_WITH_SUBTASKS_MESSAGE)
    expect([1, 2, 3, 4].map((id) => tasks.get(id)!.status)).toEqual(Array(4).fill('proximas'))
    expect(calls).toEqual([])
  })

  it('finalizar pai bloqueado sem subtarefa aberta continua valendo', () => {
    add({ id: 1, is_blocked: true })
    add({ id: 2, parent_task_id: 1, status: 'finalizada' })
    applyStatusChange(deps, 1, 'finalizada')
    expect(tasks.get(1)!.status).toBe('finalizada')
  })

  it('sugere memória uma vez por conclusão, com as que fecharam junto', () => {
    add({ id: 1 })
    add({ id: 2, parent_task_id: 1 })
    add({ id: 3, parent_task_id: 1, status: 'finalizada' })
    applyStatusChange(deps, 1, 'finalizada')
    expect(suggested).toEqual([[1, [2, 1]]])
    applyStatusChange(deps, 1, 'finalizada')
    applyStatusChange(deps, 1, 'proximas')
    expect(suggested).toHaveLength(1)
  })

  it('mantém o timer em executando', () => {
    add({ id: 1, status: 'executando', is_running: true })
    applyStatusChange(deps, 1, 'executando')
    expect(tasks.get(1)!.is_running).toBe(true)
    expect(calls).toEqual(['autoSync:1'])
  })
})

describe('isUntouchedOccurrence', () => {
  it('aceita a ocorrência recém-criada', () => {
    expect(isUntouchedOccurrence(occurrence({ id: 1 }))).toBe(true)
    expect(isUntouchedOccurrence(occurrence({ id: 1, notes_text: '  ' }))).toBe(true)
  })

  it.each<[string, Partial<NextOccurrence>]>([
    ['status mudado', { status: 'proximas' }],
    ['tempo acumulado', { total_seconds: 60 }],
    ['sessão de tempo', { time_entries: 1 }],
    ['notas', { notes_text: 'rascunho' }],
    ['imagem nas notas', { note_assets: 1 }],
    ['desenho', { has_drawing: true }],
    ['subtarefa', { subtasks: 1 }],
    ['histórico', { history: 1 }],
    ['dependência', { dependencies: 1 }]
  ])('recusa com %s', (_, touched) => {
    expect(isUntouchedOccurrence(occurrence({ id: 1, ...touched }))).toBe(false)
  })
})

describe('startTaskTimer', () => {
  let open: Set<number>

  function startDeps(): Parameters<typeof startTaskTimer>[0] {
    return {
      ...deps,
      hasOpenEntry: (id) => open.has(id),
      startTimer: (id) => {
        open.add(id)
        calls.push(`start:${id}`)
      }
    }
  }

  beforeEach(() => {
    open = new Set()
  })

  it('move para executando e abre a sessão', () => {
    add({ id: 1 })
    expect(startTaskTimer(startDeps(), 1)).toBe(true)
    expect(tasks.get(1)!.status).toBe('executando')
    expect(calls).toEqual(['autoSync:1', 'start:1'])
  })

  it('não abre segunda sessão quando já há uma aberta', () => {
    add({ id: 1, status: 'executando' })
    open.add(1)
    expect(startTaskTimer(startDeps(), 1)).toBe(false)
    expect(calls).toEqual([])
  })

  it('clique duplo abre uma sessão só', () => {
    add({ id: 1 })
    startTaskTimer(startDeps(), 1)
    startTaskTimer(startDeps(), 1)
    expect(calls.filter((c) => c.startsWith('start:'))).toEqual(['start:1'])
  })

  it('recusa task bloqueada, mesmo já em executando', () => {
    add({ id: 1, is_blocked: true })
    add({ id: 2, status: 'executando', is_blocked: true })
    expect(() => startTaskTimer(startDeps(), 1)).toThrow(BLOCKED_TASK_MESSAGE)
    expect(() => startTaskTimer(startDeps(), 2)).toThrow(BLOCKED_TASK_MESSAGE)
    expect(tasks.get(1)!.status).toBe('proximas')
    expect(calls).toEqual([])
  })

  it('em recorrente finalizada desfaz a próxima ocorrência intocada', () => {
    add({ id: 1, status: 'finalizada', recurrence_rule: '{"type":"daily"}' })
    startTaskTimer(startDeps(), 1)
    expect(calls).toEqual(['delete:100', 'autoSync:1', 'start:1'])
  })

  it('ignora task inexistente', () => {
    expect(startTaskTimer(startDeps(), 9)).toBe(false)
    expect(calls).toEqual([])
  })
})
