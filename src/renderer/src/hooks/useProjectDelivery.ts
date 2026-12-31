import type { ProjectDelivery, ProjectDeliveryFilters, WorkflowRunStatus } from '@shared/types'
import { useLiveLoad } from './useLiveLoad'

export interface ProjectDeliveryState {
  /** undefined enquanto carrega; null quando o projeto nunca foi entregue. */
  delivery: ProjectDelivery | null | undefined
  /** Status da execução da tarefa da vez; null sem execução. */
  runStatus: WorkflowRunStatus | null
  error: unknown
  reload: () => void
}

async function loadDelivery(
  projectId: number
): Promise<{ delivery: ProjectDelivery | null; runStatus: WorkflowRunStatus | null }> {
  const delivery = await window.api.getProjectDelivery(projectId)
  const runId = delivery?.tasks.find((t) => t.result === 'andando')?.run_id ?? null
  if (runId === null) return { delivery, runStatus: null }
  const [run] = await window.api.listWorkflowRuns({ ids: [runId] })
  return { delivery, runStatus: run?.status ?? null }
}

export function useProjectDelivery(projectId: number): ProjectDeliveryState {
  const { data, error, reload } = useLiveLoad(String(projectId), () => loadDelivery(projectId), {
    what: 'a entrega do projeto',
    on: { tasks: true, workflows: true, runs: true },
    firstError: 'state'
  })
  return {
    delivery: data === undefined ? undefined : data.delivery,
    runStatus: data?.runStatus ?? null,
    error,
    reload
  }
}

export function useProjectDeliveries(
  key: string | null,
  filters: ProjectDeliveryFilters
): ProjectDelivery[] {
  const { data } = useLiveLoad(key, () => window.api.listProjectDeliveries(filters), {
    what: 'as entregas de projeto',
    on: { tasks: true, workflows: true, runs: true },
    firstError: 'state'
  })
  return data ?? []
}
