import { useEffect, useRef, useState } from 'react'
import type {
  Workflow,
  WorkflowRunDetail,
  WorkflowRunSummary,
  WorkflowRunTimes
} from '@shared/types'
import { notFoundAsNull } from '@renderer/components/workflow/editorSync'
import { runEventConcerns } from '@renderer/lib/liveReload'
import { useLiveLoad } from './useLiveLoad'

const LOG_RELOAD_MS = 400
const TIMES_RELOAD_MS = 5000

export interface UseWorkflowRunReturn {
  run: WorkflowRunDetail | null | undefined
  workflow: Workflow | null
  intake: WorkflowRunSummary[]
  active: WorkflowRunSummary[]
  error: unknown
  reload: () => void
}

interface RunData {
  detail: WorkflowRunDetail
  workflow: Workflow
  intake: WorkflowRunSummary[]
  active: WorkflowRunSummary[]
}

async function loadRun(id: number): Promise<RunData | null> {
  const detail = await notFoundAsNull(window.api.getWorkflowRun(id))
  if (!detail) return null
  const [workflow, intake, active] = await Promise.all([
    notFoundAsNull(window.api.getWorkflow(detail.workflow_id)),
    detail.intake_id !== null
      ? window.api.listWorkflowRuns({ intake_id: detail.intake_id })
      : Promise.resolve([]),
    detail.status === 'fila'
      ? window.api.listWorkflowRuns({ status: ['rodando', 'pausada', 'aguardando'] })
      : Promise.resolve([])
  ])
  return workflow && { detail, workflow, intake, active }
}

export function useWorkflowRun(id: number | null): UseWorkflowRunReturn {
  const open = useRef({ id: id ?? 0, queued: false, related: [] as number[] })
  const { data, error, reload } = useLiveLoad(
    id === null ? null : String(id),
    () => loadRun(id as number),
    {
      what: 'a execução',
      on: { workflows: true, runs: (event) => runEventConcerns(event, open.current) },
      firstError: 'state'
    }
  )

  useEffect(() => {
    open.current = {
      id: id ?? 0,
      queued: data?.detail.status === 'fila',
      related: data ? [...data.intake, ...data.detail.sub_runs].map((r) => r.id) : []
    }
  }, [id, data])

  return {
    run: id === null ? null : data === undefined ? undefined : (data?.detail ?? null),
    workflow: data?.workflow ?? null,
    intake: data?.intake ?? [],
    active: data?.active ?? [],
    error,
    reload
  }
}

export function useStepLog(runId: number, stepId: number | null): string | null | undefined {
  const [raw, setRaw] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    if (stepId === null) return setRaw(null)
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const load = (): void =>
      void window.api
        .getWorkflowRunLog(runId, stepId)
        .then((text) => alive && setRaw(text))
        .catch(() => alive && setRaw(null))
    setRaw(undefined)
    load()
    const off = window.api.onWorkflowRunEvent((event) => {
      if (event.run_id !== runId || event.step_id !== stepId || timer) return
      timer = setTimeout(() => {
        timer = null
        load()
      }, LOG_RELOAD_MS)
    })
    return () => {
      alive = false
      off()
      if (timer) clearTimeout(timer)
    }
  }, [runId, stepId])

  return raw
}

export function useRunTimes(run: WorkflowRunDetail): WorkflowRunTimes {
  const [times, setTimes] = useState<WorkflowRunTimes>({})
  const { id, status } = run
  const live = status === 'rodando' || status === 'aguardando'

  useEffect(() => {
    let alive = true
    const load = (): void =>
      void window.api
        .getWorkflowRunTimes(id)
        .then((next) => alive && setTimes(next))
        .catch(() => {})
    load()
    const timer = live ? setInterval(load, TIMES_RELOAD_MS) : null
    return () => {
      alive = false
      if (timer) clearInterval(timer)
    }
  }, [id, live])

  return times
}
