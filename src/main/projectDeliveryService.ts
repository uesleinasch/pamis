import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { BrowserWindow } from 'electron'
import type { ProjectDelivery, ProjectDeliveryPreview, ProjectDeliveryTarget } from '@shared/types'
import { markdownToProsemirror } from '@shared/markdownToProsemirror'
import { addTaskHistory, createTask, updateTaskNotes, workflowDb } from './database'
import { tellFeed } from './feedService'
import { afterTaskWrite } from './mcp/effects'
import * as engine from './projectDeliveryEngine'
import {
  DELIVERY_FILTERS,
  DELIVERY_RESUME,
  DELIVERY_RESUME_OPTIONS,
  DELIVERY_TARGET,
  ID,
  START_DELIVERY,
  parseInput
} from './workflowSchemas'
import { onDeliveryRuns, queueCancelled, queueChanged } from './workflowRunner'

const PLAN_NOTE = [
  'Esta tarefa só planeja o projeto. Ela foi criada pela entrega do projeto e roda antes das outras.',
  '',
  '- Leia o resultado desejado, a descrição e as tarefas que o projeto já tem.',
  '- Crie no projeto as tarefas que faltam para chegar ao resultado, na ordem em que devem rodar, cada uma com o que precisa ser feito e o critério de pronto.',
  '- Não implemente nada aqui: as tarefas criadas rodam em seguida, uma por vez, nesta mesma entrega.'
].join('\n')

function resolveDir(dir: string): string {
  try {
    return realpathSync(dir)
  } catch {
    return resolve(dir)
  }
}

function createPlanTask(project: { id: number; name: string }): number {
  const task = createTask({
    name: `Planejar o projeto ${project.name}`,
    description: 'Só planeja: cria no projeto as tarefas que faltam. Não implementa.',
    project_id: project.id
  })
  updateTaskNotes(task.id, JSON.stringify(markdownToProsemirror(PLAN_NOTE)))
  afterTaskWrite(task.id)
  return task.id
}

const effects = (quiet = false): engine.DeliveryEffects => ({
  home: homedir(),
  resolveDir,
  createPlanTask,
  addHistory: (taskId, summary) =>
    addTaskHistory({ task_id: taskId, kind: 'operation', summary }, 'app'),
  notify: tellFeed,
  runsChanged: queueChanged,
  queueCancelled,
  quiet
})

function refresh(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('workflows:refresh')
    win.webContents.send('tasks:refresh')
  }
}

function changed<T>(result: T): T {
  refresh()
  return result
}

export const previewProjectDelivery = (
  projectId: unknown,
  target: unknown
): ProjectDeliveryPreview =>
  engine.previewDelivery(
    workflowDb(),
    effects(),
    parseInput(ID, projectId),
    parseInput(DELIVERY_TARGET, target)
  )

export const startProjectDelivery = (input: unknown): ProjectDelivery =>
  changed(engine.startDelivery(workflowDb(), effects(), parseInput(START_DELIVERY, input)))

export const getProjectDelivery = (projectId: unknown): ProjectDelivery | null =>
  engine.latestDelivery(workflowDb(), parseInput(ID, projectId))

export const listProjectDeliveries = (filters: unknown = {}): ProjectDelivery[] =>
  engine.listDeliveries(workflowDb(), parseInput(DELIVERY_FILTERS, filters))

export const countProjectDeliveries = (filters: unknown = {}): number =>
  engine.countDeliveries(workflowDb(), parseInput(DELIVERY_FILTERS, filters))

export const pauseProjectDelivery = (id: unknown): ProjectDelivery =>
  changed(engine.pauseDelivery(workflowDb(), effects(), parseInput(ID, id)))

export const resumeProjectDelivery = (
  id: unknown,
  action: unknown,
  options: unknown = {}
): ProjectDelivery =>
  changed(
    engine.resumeDelivery(
      workflowDb(),
      effects(),
      parseInput(ID, id),
      parseInput(DELIVERY_RESUME, action),
      parseInput(DELIVERY_RESUME_OPTIONS, options ?? {})
    )
  )

export const stopProjectDelivery = (id: unknown): ProjectDelivery =>
  changed(engine.stopDelivery(workflowDb(), effects(), parseInput(ID, id)))

export const reopenDeliveryAttempt = (runId: number): void =>
  engine.reopenAttempt(workflowDb(), runId)

/** Chamar antes de apagar o projeto. */
export function stopDeliveriesOfProject(projectId: number): void {
  engine.stopProjectDeliveries(workflowDb(), effects(), projectId)
  refresh()
}

export const projectDeliveryRefusal = (target: ProjectDeliveryTarget): string | null =>
  engine.openDeliveryRefusal(workflowDb(), target)

export function sweepProjectDeliveries(): void {
  if (engine.sweepDeliveries(workflowDb(), effects())) refresh()
}

/** Antes de initWorkflowRunner: fechar as execuções interrompidas já chama o gancho. */
export function initProjectDeliveries(): void {
  onDeliveryRuns((runIds, closing) => {
    if (engine.runsSettled(workflowDb(), effects(closing), runIds) && !closing) refresh()
  })
}
