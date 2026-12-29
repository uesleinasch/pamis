import { useCallback, useEffect, useState } from 'react'
import type {
  ClaudeDiscovery,
  ClaudeStatus,
  Workflow,
  WorkflowRunFilters,
  WorkflowRunSummary
} from '@shared/types'
import { fetchWorkflowRuns } from '@renderer/components/workflow/workflowCentral'
import { useLiveLoad } from './useLiveLoad'

export interface UseWorkflowsReturn {
  workflows: Workflow[] | null
  runs: WorkflowRunSummary[]
  runsError: unknown
  reloadRuns: () => void
}

const CENTRAL_SOURCES = { workflows: true, runs: true }

export function useWorkflows(): UseWorkflowsReturn {
  const { data: workflows } = useLiveLoad('all', () => window.api.listWorkflows(), {
    what: 'os workflows',
    on: CENTRAL_SOURCES
  })
  const runs = useLiveLoad('all', () => window.api.listWorkflowRuns(), {
    what: 'as execuções',
    on: CENTRAL_SOURCES,
    firstError: 'state'
  })
  return {
    workflows: workflows ?? null,
    runs: runs.data ?? [],
    runsError: runs.error,
    reloadRuns: runs.reload
  }
}

export function useWorkflowList(): Workflow[] | null {
  const [workflows, setWorkflows] = useState<Workflow[] | null>(null)

  useEffect(() => {
    let stale = false
    const reload = (): void =>
      void window.api
        .listWorkflows()
        .then((list) => {
          if (!stale) setWorkflows(list)
        })
        .catch((error) => console.error('Falha ao carregar os workflows:', error))
    reload()
    const off = window.api.onWorkflowsRefresh(reload)
    return () => {
      stale = true
      off()
    }
  }, [])

  return workflows
}

export function useWorkflowRuns(filters: WorkflowRunFilters | null): WorkflowRunSummary[] | null {
  const key = JSON.stringify(filters)
  const { data } = useLiveLoad(
    key,
    () =>
      fetchWorkflowRuns(JSON.parse(key) as WorkflowRunFilters | null, (f) =>
        window.api.listWorkflowRuns(f)
      ),
    { what: 'as execuções', on: { workflows: true, runs: true } }
  )
  return data ?? null
}

export interface UseClaudeStatusReturn {
  status: ClaudeStatus | null
  checking: boolean
  recheck: () => Promise<ClaudeStatus | null>
  pickBinary: () => Promise<ClaudeStatus | null>
}

export function useClaudeStatus(): UseClaudeStatusReturn {
  const [status, setStatus] = useState<ClaudeStatus | null>(null)
  const [checking, setChecking] = useState(true)

  const recheck = useCallback(async () => {
    setChecking(true)
    try {
      const next = await window.api.getClaudeStatus()
      setStatus(next)
      return next
    } catch (error) {
      console.error('Falha ao conferir o Claude Code:', error)
      return null
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    void recheck()
  }, [recheck])

  const pickBinary = useCallback(async () => {
    const next = await window.api.pickClaudeBinary()
    if (next) setStatus(next)
    return next
  }, [])

  return { status, checking, recheck, pickBinary }
}

export interface UseClaudeDiscoveryReturn {
  found: ClaudeDiscovery
  searching: boolean
  search: () => Promise<ClaudeDiscovery | null>
}

const NOTHING_FOUND: ClaudeDiscovery = { agents: [], skills: [] }

export function useClaudeDiscovery(): UseClaudeDiscoveryReturn {
  const [found, setFound] = useState<ClaudeDiscovery>(NOTHING_FOUND)
  const [searching, setSearching] = useState(true)

  const search = useCallback(async () => {
    setSearching(true)
    try {
      const next = await window.api.discoverClaude()
      setFound(next)
      return next
    } catch (error) {
      console.error('Falha ao procurar no Claude Code:', error)
      return null
    } finally {
      setSearching(false)
    }
  }, [])

  useEffect(() => {
    void search()
  }, [search])

  return { found, searching, search }
}
