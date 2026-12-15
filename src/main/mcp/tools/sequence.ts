import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { isActionable, nextStep, type SequenceOwner } from '@shared/sequence'
import type { Task } from '@shared/types'
import { z } from 'zod'
import {
  getProject,
  getSubtasks,
  getTask,
  listProjects,
  listTasks,
  placeTaskInSequence,
  setTaskSequence
} from '../../database'
import { broadcastRefresh, recordOperation } from '../effects'
import { sequenceChangedSummary } from '../operationSummary'
import { fail, ok } from '../reply'
import { resolveByName } from '../resolve'

const OUTSIDE_LIMIT = 50
const MAX_IDS = 500

function brief(task: Task): Record<string, unknown> {
  const total = task.subtask_count ?? 0
  return {
    id: task.id,
    name: task.name,
    status: task.status,
    ...(task.is_blocked && { is_blocked: true }),
    ...(total > 0 && { subtasks: `${task.completed_subtask_count ?? 0}/${total}` })
  }
}

const numbered = (tasks: Task[]): Record<string, unknown>[] =>
  tasks.map((task, index) => ({ position: index + 1, ...brief(task) }))

function stepOf(subtasks: Task[]): Record<string, unknown> | null {
  const next = nextStep(subtasks)
  return next && { step: `${next.step}/${next.total}`, ...brief(next.task) }
}

export function nextInSequence(projectId: number): Record<string, unknown> | null {
  const next = listTasks({ projectId, status: 'all', sort: 'sequence' }).find(
    (task) => task.sequence != null && isActionable(task)
  )
  return next ? { ...brief(next), next_step: stepOf(getSubtasks(next.id)) } : null
}

function view(owner: SequenceOwner): Record<string, unknown> {
  if (owner.kind === 'task') {
    const subtasks = getSubtasks(owner.id)
    return {
      parent_task_id: owner.id,
      sequence: numbered(subtasks),
      next_step: stepOf(subtasks)
    }
  }
  const open = listTasks({
    projectId: owner.id,
    status: 'all',
    excludeStatus: ['finalizada'],
    sort: 'sequence'
  })
  const outside = open.filter((task) => task.sequence == null)
  const nextId = getProject(owner.id)?.next_action_id
  const next = nextId ? getTask(nextId) : undefined
  return {
    project_id: owner.id,
    sequence: numbered(open.filter((task) => task.sequence != null)),
    next_action: next ? { ...brief(next), next_step: stepOf(getSubtasks(next.id)) } : null,
    outside_total: outside.length,
    outside: outside.slice(0, OUTSIDE_LIMIT).map(brief)
  }
}

export function registerSequenceTools(server: McpServer): void {
  server.registerTool(
    'task_sequence',
    {
      title: 'Ordem de execução',
      description:
        'Ordem em que as tasks de um projeto, ou as subtarefas de uma task, devem ser feitas. action=get devolve a sequência numerada e o que fazer agora (next_action no projeto, next_step nas subtarefas); no projeto, outside são as tasks abertas fora da sequência. Informe project ou parent_task_id. action=set grava a ordem inteira com task_ids: no projeto, task aberta que ficar de fora sai da sequência; nas subtarefas, a omitida mantém o lugar. action=place põe task_id em position (1 = primeira; sem position, no fim). action=remove tira task_id da sequência do projeto (subtarefa não sai). Pular na ordem não é bloqueio: para impedir o início antes de outra task use task_dependencies. No projeto, a primeira da sequência que dá para fazer vira a próxima ação, a menos que o usuário tenha escolhido outra.',
      inputSchema: {
        action: z.enum(['get', 'set', 'place', 'remove']),
        project: z
          .union([z.string(), z.number()])
          .optional()
          .describe('get/set: projeto (nome ou id).'),
        parent_task_id: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('get/set: task cujas subtarefas têm a ordem lida ou gravada.'),
        task_ids: z
          .array(z.number().int().positive())
          .max(MAX_IDS)
          .optional()
          .describe('set: ids na ordem de execução.'),
        task_id: z.number().int().positive().optional().describe('place/remove.'),
        position: z.number().int().positive().optional().describe('place: 1 = primeira.')
      }
    },
    async (args) => {
      if (args.action === 'place' || args.action === 'remove') {
        if (args.task_id === undefined) {
          return fail('validation', `action=${args.action} exige task_id.`)
        }
        if (!getTask(args.task_id)) return fail('not_found', `Task ${args.task_id} não existe.`)
        try {
          const owner = placeTaskInSequence(
            args.task_id,
            args.action === 'remove' ? null : (args.position ?? Infinity)
          )
          recordOperation(args.task_id, sequenceChangedSummary(args.action))
          broadcastRefresh()
          return ok(view(owner))
        } catch (error) {
          return fail('validation', error instanceof Error ? error.message : String(error))
        }
      }

      if ((args.project === undefined) === (args.parent_task_id === undefined)) {
        return fail('validation', 'Informe project ou parent_task_id, um dos dois.')
      }
      let owner: SequenceOwner
      if (args.parent_task_id !== undefined) {
        if (!getTask(args.parent_task_id)) {
          return fail('not_found', `Task ${args.parent_task_id} não existe.`)
        }
        owner = { kind: 'task', id: args.parent_task_id }
      } else {
        const project = resolveByName(listProjects(), args.project!)
        if (!project.ok) {
          return fail(project.code, 'Projeto não encontrado ou ambíguo.', {
            candidates: project.candidates
          })
        }
        owner = { kind: 'project', id: project.id }
      }
      if (args.action === 'get') return ok(view(owner))

      if (!args.task_ids) return fail('validation', 'action=set exige task_ids.')
      try {
        setTaskSequence(owner, args.task_ids)
      } catch (error) {
        return fail('validation', error instanceof Error ? error.message : String(error))
      }
      if (owner.kind === 'task') recordOperation(owner.id, sequenceChangedSummary('set'))
      broadcastRefresh()
      return ok(view(owner))
    }
  )
}
