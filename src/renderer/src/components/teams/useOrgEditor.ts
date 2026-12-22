import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App } from 'antd'
import type { Agent, TeamMember, Workflow } from '@shared/types'
import type { WfCanvasApi } from '@renderer/components/workflow/WfCanvas'
import type { Selection } from '@renderer/components/workflow/workflowEditor'
import type { UseSaveState } from '@renderer/components/workflow/useSaveState'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { useEditHistory } from '@renderer/components/workflow/useEditHistory'
import { useRemoteChanges } from '@renderer/components/workflow/useRemoteChanges'
import { notFoundAsNull, sameData } from '@renderer/components/workflow/editorSync'
import { useClaudeAgents, type UseClaudeAgentsReturn } from '@renderer/hooks/useClaudeAgents'
import {
  arrangeIfStacked,
  canSave,
  orgIssues,
  orgPayload,
  realId,
  savableDraft,
  toDraft,
  type OrgDraft,
  type OrgIssue
} from './orgChart'

const AUTOSAVE_MS = 1500

export interface OrgEditor {
  members: OrgDraft[] | null
  loadError: unknown
  agents: Agent[]
  claude: UseClaudeAgentsReturn
  workflows: Workflow[]
  issues: OrgIssue[]
  selection: Selection
  setSelection: (selection: Selection) => void
  panelOpen: boolean
  setPanelOpen: (open: boolean) => void
  canvas: React.RefObject<WfCanvasApi | null>
  change: (update: (members: OrgDraft[]) => OrgDraft[], key?: string) => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  pick: (issue: OrgIssue) => void
  persist: () => Promise<boolean>
  savedId: (id: number) => number
  dirty: () => boolean
  conflict: boolean
  resolveConflict: (keep: boolean) => void
}

export function useOrgEditor(
  teamId: number,
  save: UseSaveState,
  initialMember: number | null,
  onGone: () => void,
  maxDepth: number
): OrgEditor {
  const { message } = App.useApp()
  const [members, setMembers] = useState<OrgDraft[] | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [workflows, setWorkflows] = useState<Workflow[]>([])
  const [selection, setSelection] = useState<Selection>(
    initialMember ? { kind: 'node', id: String(initialMember) } : null
  )
  const [panelOpen, setPanelOpen] = useState(false)
  const canvas = useRef<WfCanvasApi | null>(null)
  const latest = useRef<OrgDraft[] | null>(null)
  const dirty = useRef(false)
  const saved = useRef(new Map<number, number>())
  const { record, undo, redo, canUndo, canRedo, clear } = useEditHistory<OrgDraft[]>()
  const { track, markDirty, markSaved } = save

  const show = useCallback((list: TeamMember[]) => {
    const draft = arrangeIfStacked(list.map(toDraft))
    latest.current = draft
    setMembers(draft)
  }, [])
  const sync = useRemoteChanges<TeamMember[]>({
    initial: [],
    fetch: () => notFoundAsNull(window.api.listMembers(teamId)),
    same: sameData,
    pending: () => dirty.current,
    reload: (remote) => {
      dirty.current = false
      markSaved()
      clear()
      show(remote)
      setSelection((s) =>
        s?.kind === 'node' && !remote.some((m) => String(m.id) === s.id) ? null : s
      )
    },
    gone: () => {
      dirty.current = false
      onGone()
    }
  })
  const { run: serial, saved: savedBase, blocked: conflictOpen } = sync

  useEffect(() => {
    window.api
      .listMembers(teamId)
      .then((list) => {
        savedBase(list)
        show(list)
      })
      .catch(setLoadError)
  }, [teamId, savedBase, show])

  useEffect(() => {
    const load = (): void =>
      void Promise.all([window.api.listAgents(), window.api.listWorkflows()])
        .then(([a, w]) => {
          setAgents(a)
          setWorkflows(w)
        })
        .catch((error) =>
          message.error(`Não consegui carregar os agentes e workflows: ${errorMessage(error)}`)
        )
    load()
    return window.api.onWorkflowsRefresh(load)
  }, [message])

  const put = useCallback(
    (next: OrgDraft[]) => {
      latest.current = next
      dirty.current = true
      markDirty()
      setMembers(next)
    },
    [markDirty]
  )

  const change = useCallback(
    (update: (members: OrgDraft[]) => OrgDraft[], key?: string) => {
      const previous = latest.current
      if (!previous) return
      const next = update(previous)
      if (next === previous) return
      record(previous, key)
      put(next)
    },
    [record, put]
  )

  const travel = (step: (current: OrgDraft[]) => OrgDraft[] | null): void => {
    const next = latest.current && step(latest.current)
    if (!next) return
    put(next)
    setSelection((s) => (s?.kind === 'node' && !next.some((m) => String(m.id) === s.id) ? null : s))
  }

  const persist = useCallback(
    () =>
      serial(async () => {
        if (!dirty.current) return true
        const draft = latest.current && savableDraft(latest.current)
        if (!draft || !canSave(draft) || conflictOpen()) return false
        dirty.current = false
        const ok = await track(
          window.api
            .saveTeamOrg(teamId, orgPayload(draft, saved.current))
            .then((pairs) => pairs.forEach(([from, to]) => saved.current.set(from, to)))
            .catch((error: unknown) => {
              dirty.current = true
              throw error
            })
        )
        if (ok)
          await window.api
            .listMembers(teamId)
            .then(savedBase)
            .catch((error) => console.error('Falha ao reler o organograma salvo:', error))
        return ok
      }),
    [serial, savedBase, conflictOpen, teamId, track]
  )

  useEffect(() => {
    if (!dirty.current) return
    const timer = setTimeout(() => void persist(), AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [members, persist])

  useEffect(() => {
    const pending = dirty
    const current = latest
    const ids = saved.current
    return () => {
      const draft = current.current && savableDraft(current.current)
      if (pending.current && draft && canSave(draft) && !conflictOpen())
        void window.api
          .saveTeamOrg(teamId, orgPayload(draft, ids))
          .catch((error) => console.error('Falha ao salvar o organograma ao sair:', error))
    }
  }, [teamId, conflictOpen])

  const claude = useClaudeAgents(agents)
  const issues = useMemo(
    () => (members ? orgIssues(members, agents, claude.found, maxDepth) : []),
    [members, agents, claude.found, maxDepth]
  )

  const pick = (issue: OrgIssue): void => {
    if (!issue.node_id) return
    setSelection({ kind: 'node', id: issue.node_id })
    canvas.current?.focus(issue.node_id)
    setPanelOpen(true)
  }

  return {
    members,
    loadError,
    agents: agents ?? [],
    claude,
    workflows,
    issues,
    selection,
    setSelection,
    panelOpen,
    setPanelOpen,
    canvas,
    change,
    undo: () => travel(undo),
    redo: () => travel(redo),
    canUndo,
    canRedo,
    pick,
    persist,
    savedId: (id) => realId(id, saved.current),
    dirty: () => dirty.current,
    conflict: sync.conflict,
    resolveConflict: sync.resolve
  }
}
