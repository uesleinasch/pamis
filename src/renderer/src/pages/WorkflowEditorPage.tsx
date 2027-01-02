import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Alert,
  App,
  Button,
  Drawer,
  Dropdown,
  Empty,
  Flex,
  Grid,
  Input,
  Space,
  Spin,
  Tooltip,
  Typography,
  type MenuProps
} from 'antd'
import {
  AlignHorizontalDistributeCenter,
  ArrowLeft,
  Bot,
  CalendarClock,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Ellipsis,
  Maximize,
  Network,
  PanelRightOpen,
  Play,
  Plus,
  Redo2,
  Save,
  Settings2,
  ShieldAlert,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  UsersRound
} from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import type {
  Agent,
  AgentSkill,
  Project,
  Workflow,
  WorkflowEditorContext,
  WorkflowGraph,
  WorkflowNode,
  WorkflowRunInput,
  WorkflowRunSummary
} from '@shared/types'
import {
  canConnect,
  effectiveRunSettings,
  validateWorkflowGraph,
  type Connection
} from '@shared/workflowGraph'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { projectAgentIssues } from '@shared/claudeAgents'
import { useAgents } from '@renderer/hooks/useAgents'
import { useClaudeAgents } from '@renderer/hooks/useClaudeAgents'
import { useSkills } from '@renderer/hooks/useSkills'
import { usePackages } from '@renderer/hooks/usePackages'
import { useProjects } from '@renderer/hooks/useProjects'
import { useClaudeStatus } from '@renderer/hooks/useWorkflows'
import { useTeams } from '@renderer/hooks/useTeams'
import { PackageModals } from '@renderer/components/packages/PackageModals'
import { CHANGED_ELSEWHERE, exportMenuItem } from '@renderer/components/packages/exportMenuItem'
import { entryOf } from '@renderer/components/teams/teamMeta'
import { inlineEditStyle } from '@renderer/lib/inlineEdit'
import { ExternalChangeAlert, SaveIndicator } from '@renderer/components/workflow/CatalogEditor'
import { useLeaveGuard } from '@renderer/components/workflow/useLeaveGuard'
import { useSaveState } from '@renderer/components/workflow/useSaveState'
import { useRemoteChanges } from '@renderer/components/workflow/useRemoteChanges'
import { notFoundAsNull, sameData } from '@renderer/components/workflow/editorSync'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { subscribeLive, useLiveLoad } from '@renderer/hooks/useLiveLoad'
import { RunWorkflowModal } from '@renderer/components/workflow/RunWorkflowModal'
import { activeRunFor, sharesOf } from '@renderer/components/workflow/sharedWorkflow'
import { RUN_STATES } from '@renderer/components/workflow/runStateMeta'
import { claudeState, runBlockedReason } from '@renderer/components/workflow/workflowCentral'
import {
  WfCanvas,
  type CanvasTarget,
  type HandleSides,
  type WfCanvasApi
} from '@renderer/components/workflow/WfCanvas'
import { useEditHistory } from '@renderer/components/workflow/useEditHistory'
import { catalogRoute } from '@renderer/components/workflow/catalog'
import { WfNodeCard, type WfView } from '@renderer/components/workflow/WfNode'
import { WfPalette } from '@renderer/components/workflow/WfPalette'
import { WfProps } from '@renderer/components/workflow/WfProps'
import {
  ProblemsButton,
  WfOptions,
  type WorkflowPatch
} from '@renderer/components/workflow/WfOptions'
import {
  DUPLICATE_OFFSET,
  PASTE_OFFSET,
  addSkill,
  connect,
  reconnect,
  copySelection,
  createNode,
  graphContext,
  markCopies,
  pasteClip,
  removeSelection,
  selectNodes,
  selectedNodeIds,
  stepSessions,
  teamOf,
  type Clip,
  type PaletteItem,
  type Selection
} from '@renderer/components/workflow/workflowEditor'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const AUTOSAVE_MS = 1500
const LOOP_CREATED =
  'Laço criado: volta até 3 vezes. Clique na ligação tracejada para mudar o limite.'
const NO_CONTEXT: WorkflowEditorContext = { teams: [], members: [] }

let clipboard: Clip | null = null

function keepExisting(selection: Selection, graph: WorkflowGraph): Selection {
  if (selection?.kind === 'edge')
    return graph.edges.some((e) => e.id === selection.id) ? selection : null
  return selectNodes(
    selectedNodeIds(selection).filter((id) => graph.nodes.some((n) => n.id === id))
  )
}

const toInput = (w: Workflow): WorkflowPatch & { graph: WorkflowGraph } => ({
  name: w.name.trim() || 'Workflow sem nome',
  description: w.description,
  team_id: w.team_id,
  project_id: w.project_id,
  working_dir: w.working_dir?.trim() || null,
  default_model: w.default_model?.trim() || null,
  session_mode: w.session_mode,
  permission_mode: w.permission_mode,
  step_timeout_seconds: w.step_timeout_seconds,
  step_budget_usd: w.step_budget_usd,
  schedule: w.schedule,
  schedule_enabled: w.schedule_enabled,
  by_task: w.by_task,
  lean_steps: w.lean_steps,
  helper_agents: w.helper_agents,
  step_toolset: w.step_toolset,
  short_output: w.short_output,
  member_session_mode: w.member_session_mode,
  allowed_tools: w.allowed_tools,
  graph: w.graph
})

export function WorkflowEditorPage(): React.JSX.Element {
  const { id } = useParams()
  const navigate = useNavigate()
  const workflowId = id && /^\d+$/.test(id) ? Number(id) : null
  const workflowLoad = useLiveLoad(
    workflowId === null ? null : String(workflowId),
    () => notFoundAsNull(window.api.getWorkflow(workflowId as number)),
    { what: 'o workflow', on: {}, firstError: 'state' }
  )
  const loaded = workflowId === null ? null : workflowLoad.data
  const [context, setContext] = useState<WorkflowEditorContext>(NO_CONTEXT)
  const { agents } = useAgents()
  const skills = useSkills()
  const { projects } = useProjects()

  useEffect(() => {
    const load = (): void =>
      void window.api
        .getWorkflowEditorContext()
        .then(setContext)
        .catch((error) => console.error('Falha ao carregar times e membros:', error))
    load()
    return window.api.onWorkflowsRefresh(load)
  }, [])

  if (loaded && agents && skills)
    return (
      <WorkflowEditor
        key={loaded.id}
        initial={loaded}
        agents={agents}
        skills={skills}
        projects={projects}
        context={context}
        onGone={() => workflowLoad.mutate(null)}
      />
    )
  return (
    <Flex className="h-full" vertical align="center" justify="center" gap={12}>
      {loaded === null ? (
        <>
          <Empty description="Este workflow não existe mais." />
          <Button icon={<ArrowLeft {...ICON} />} onClick={() => void navigate('/workflows')}>
            Workflows
          </Button>
        </>
      ) : loaded === undefined && workflowLoad.error ? (
        <LoadErrorAlert
          title="Não deu para carregar o workflow"
          error={workflowLoad.error}
          onRetry={workflowLoad.reload}
          style={{ maxWidth: 480, marginInline: 16 }}
        />
      ) : (
        <Spin />
      )}
    </Flex>
  )
}

interface EditorProps {
  initial: Workflow
  agents: Agent[]
  skills: AgentSkill[]
  projects: Project[]
  context: WorkflowEditorContext
  onGone: () => void
}

function WorkflowEditor({
  initial,
  agents,
  skills,
  projects,
  context,
  onGone
}: EditorProps): React.JSX.Element {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const screens = Grid.useBreakpoint()
  const wide = !!screens.xl
  const canEdit = !!screens.md
  const save = useSaveState()
  const [wf, setWf] = useState(initial)
  const [selection, setSelection] = useState<Selection>(null)
  const [locked, setLocked] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [propsOpen, setPropsOpen] = useState(false)
  const [runOpen, setRunOpen] = useState(false)
  const [activeRuns, setActiveRuns] = useState<WorkflowRunSummary[]>([])
  const active = activeRuns[0] ?? null
  const claude = useClaudeStatus()
  const packages = usePackages()
  const canvas = useRef<WfCanvasApi | null>(null)
  const editor = useRef<HTMLDivElement>(null)
  const latest = useRef(wf)
  const dirty = useRef(false)
  latest.current = wf
  const {
    record: recordHistory,
    undo: undoHistory,
    redo: redoHistory,
    canUndo,
    canRedo,
    clear: clearHistory
  } = useEditHistory<WorkflowGraph>()

  const { track, markDirty, markSaved } = save
  const showShares = (shared_with: Workflow['shared_with']): void =>
    setWf((w) => (sameData(w.shared_with, shared_with) ? w : { ...w, shared_with }))
  const sync = useRemoteChanges<Workflow>({
    initial,
    fetch: async () => {
      const remote = await notFoundAsNull(window.api.getWorkflow(initial.id))
      if (remote) showShares(remote.shared_with)
      return remote
    },
    same: (a, b) => sameData(toInput(a), toInput(b)),
    pending: () => dirty.current,
    reload: (remote) => {
      latest.current = remote
      dirty.current = false
      markSaved()
      clearHistory()
      setWf(remote)
      setSelection((s) => keepExisting(s, remote.graph))
    },
    gone: () => {
      dirty.current = false
      onGone()
    }
  })
  useLeaveGuard(sync.conflict, 'Este workflow')
  const { run: serial, saved, blocked: conflictOpen } = sync
  const persist = useCallback(
    () =>
      serial(async () => {
        if (!dirty.current) return true
        if (conflictOpen()) return false
        dirty.current = false
        const w = latest.current
        return track(
          window.api.updateWorkflow(w.id, toInput(w)).then(saved, (error: unknown) => {
            dirty.current = true
            throw error
          })
        )
      }),
    [serial, saved, conflictOpen, track]
  )

  useEffect(() => {
    if (!dirty.current) return
    const t = setTimeout(() => void persist(), AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [wf, persist])

  useEffect(() => {
    const pending = dirty
    const current = latest
    return () => {
      if (pending.current && !conflictOpen())
        void window.api
          .updateWorkflow(current.current.id, toInput(current.current))
          .catch((error) => console.error('Falha ao salvar o workflow ao sair:', error))
    }
  }, [conflictOpen])

  useEffect(() => {
    const load = (): void =>
      void window.api
        .listWorkflowRuns({
          workflow_id: initial.id,
          status: ['fila', 'rodando', 'pausada', 'aguardando']
        })
        .then(setActiveRuns)
        .catch((error) => console.error('Falha ao carregar as execuções:', error))
    load()
    return subscribeLive({ runs: true }, load)
  }, [initial.id])

  const change = useCallback(
    (patch: WorkflowPatch) => {
      dirty.current = true
      markDirty()
      setWf((w) => ({ ...w, ...patch }))
    },
    [markDirty]
  )
  const putGraph = useCallback(
    (graph: WorkflowGraph) => {
      latest.current = { ...latest.current, graph }
      dirty.current = true
      markDirty()
      setWf((w) => ({ ...w, graph }))
    },
    [markDirty]
  )
  const setGraph = useCallback(
    (update: (graph: WorkflowGraph) => WorkflowGraph, key?: string) => {
      const previous = latest.current.graph
      const next = update(previous)
      if (next === previous) return
      recordHistory(previous, key)
      putGraph(next)
    },
    [putGraph, recordHistory]
  )
  const travel = (step: (graph: WorkflowGraph) => WorkflowGraph | null): void => {
    const graph = step(latest.current.graph)
    if (!graph) return
    putGraph(graph)
    setSelection((s) => keepExisting(s, graph))
  }
  const undo = (): void => travel(undoHistory)
  const redo = (): void => travel(redoHistory)

  const team = teamOf(context.teams, wf.team_id)
  const teamSummaries = useTeams(true)
  const entry = entryOf(teamSummaries ?? [], wf.id, wf.team_id)
  const entryTeam = entry?.team.name ?? null
  const members = context.members
  const claudeAgents = useClaudeAgents(agents)
  const issues = useMemo(
    () => [
      ...validateWorkflowGraph(wf.graph, graphContext(wf, agents, members)),
      ...projectAgentIssues(wf.graph, agents, claudeAgents.found)
    ],
    [wf, agents, members, claudeAgents.found]
  )
  const errors = issues.filter((i) => i.level === 'erro').length
  const sessions = useMemo(
    () => stepSessions(wf.graph, wf.session_mode),
    [wf.graph, wf.session_mode]
  )
  const view = useMemo<WfView>(
    () => ({ workflow: wf, agents, skills, members, team, sessions, issues, entryTeam }),
    [wf, agents, skills, members, team, sessions, issues, entryTeam]
  )
  const renderNode = useCallback(
    (node: WorkflowNode, selected: boolean, sides: HandleSides) => (
      <WfNodeCard node={node} selected={selected} sides={sides} view={view} />
    ),
    [view]
  )

  const addItem = (
    item: PaletteItem,
    at?: { x: number; y: number },
    target?: string | null,
    known?: string
  ): void => {
    if (item.kind === 'claude') {
      void claudeAgents
        .adopt(item.name)
        .then(
          (picked) => picked && addItem({ kind: 'agent', id: picked.id }, at, target, picked.name)
        )
      return
    }
    if (item.kind === 'skill') {
      const nodeId =
        target !== undefined ? target : selection?.kind === 'node' ? selection.id : null
      const node = wf.graph.nodes.find((n) => n.id === nodeId)
      const name = skills.find((s) => s.id === item.id)?.name ?? 'A skill'
      if (node?.type !== 'agente' && node?.type !== 'membro') {
        message.info(
          target === undefined
            ? 'Selecione um nó Agente ou Membro, ou arraste a skill para cima dele.'
            : 'Solte a skill em cima de um nó Agente ou Membro.'
        )
        return
      }
      const next = addSkill(wf.graph, node.id, item.id, agents, members)
      if (!next) return void message.info(`Este passo já usa ${name}.`)
      setGraph(() => next)
      message.success(`${name} só neste passo`)
      return
    }
    const name =
      known ??
      (item.kind === 'agent'
        ? agents.find((a) => a.id === item.id)?.name
        : item.kind === 'member'
          ? members.find((m) => m.id === item.id)?.role
          : undefined)
    const node = createNode(
      wf.graph,
      item,
      at ?? canvas.current?.center() ?? { x: 320, y: 160 },
      name
    )
    setGraph((g) => ({ ...g, nodes: [...g.nodes, node] }))
    setSelection({ kind: 'node', id: node.id })
    setPaletteOpen(false)
  }

  const onDropItem = (data: string, at: { x: number; y: number }, target: string | null): void => {
    try {
      addItem(JSON.parse(data) as PaletteItem, { x: at.x - 40, y: at.y - 24 }, target)
    } catch {
      message.error('Não reconheci o item arrastado.')
    }
  }

  const onConnect = (conn: Connection): void => {
    const result = connect(wf.graph, conn)
    if ('error' in result) return void message.warning(result.error)
    setGraph(() => result.graph)
    if (result.loop) message.info(LOOP_CREATED)
  }

  const onReconnect = (edgeId: string, target: string): void => {
    const result = reconnect(wf.graph, edgeId, target)
    if ('error' in result) return void message.warning(result.error)
    if (result.graph === wf.graph) return
    setGraph(() => result.graph)
    if (result.newLoop) message.info(LOOP_CREATED)
  }

  const remove = (target: Selection = selection): void => {
    const node = target?.kind === 'node' && wf.graph.nodes.find((n) => n.id === target.id)
    if (node && node.type === 'inicio')
      return void message.info('O Início nasce com o workflow e não pode ser apagado.')
    setGraph((g) => removeSelection(g, target))
    setSelection(null)
  }

  const copy = (target: Selection = selection): void => {
    const clip = copySelection(latest.current.graph, target)
    if (!clip) return
    clipboard = clip
    message.success(clip.nodes.length === 1 ? 'Nó copiado' : `${clip.nodes.length} nós copiados`)
  }

  const paste = (clip: Clip | null, offset: number): void => {
    if (!clip) return
    const result = pasteClip(latest.current.graph, clip, offset)
    setGraph(() => result.graph)
    setSelection(selectNodes(result.ids))
  }

  const duplicate = (target: Selection = selection): void => {
    const clip = copySelection(latest.current.graph, target)
    paste(clip && markCopies(clip), DUPLICATE_OFFSET)
  }

  const selectAll = (): void => setSelection(selectNodes(wf.graph.nodes.map((n) => n.id)))

  const menuFor = (target: CanvasTarget): MenuProps => {
    if (target.kind === 'pane')
      return {
        items: [
          {
            key: 'paste',
            icon: <ClipboardPaste {...ICON} />,
            label: 'Colar',
            extra: 'Ctrl+V',
            disabled: !clipboard
          },
          {
            key: 'all',
            icon: <SquareDashedMousePointer {...ICON} />,
            label: 'Selecionar tudo',
            extra: 'Ctrl+A'
          },
          {
            key: 'arrange',
            icon: <AlignHorizontalDistributeCenter {...ICON} />,
            label: 'Organizar'
          },
          { key: 'fit', icon: <Maximize {...ICON} />, label: 'Ajustar à tela', extra: 'Shift+1' }
        ],
        onClick: ({ key }) => {
          if (key === 'paste') paste(clipboard, PASTE_OFFSET)
          else if (key === 'all') selectAll()
          else if (key === 'arrange') canvas.current?.arrange()
          else canvas.current?.fit()
        }
      }
    if (target.kind === 'edge')
      return {
        items: [
          { key: 'del', icon: <Trash2 {...ICON} />, label: 'Apagar', extra: 'Delete', danger: true }
        ],
        onClick: () => remove(target)
      }
    const node = wf.graph.nodes.find((n) => n.id === target.id)
    const start = !node || node.type === 'inicio'
    const agent = node?.type === 'agente' ? agents.find((a) => a.id === node.agent_id) : undefined
    const member =
      node?.type === 'membro' ? members.find((m) => m.id === node.member_id) : undefined
    return {
      items: [
        {
          key: 'dup',
          icon: <CopyPlus {...ICON} />,
          label: 'Duplicar',
          extra: 'Ctrl+D',
          disabled: start
        },
        {
          key: 'copy',
          icon: <Copy {...ICON} />,
          label: 'Copiar',
          extra: 'Ctrl+C',
          disabled: start
        },
        ...(node?.type === 'agente'
          ? [{ key: 'agent', icon: <Bot {...ICON} />, label: 'Abrir agente', disabled: !agent }]
          : []),
        ...(node?.type === 'membro'
          ? [
              {
                key: 'org',
                icon: <Network {...ICON} />,
                label: 'Abrir no organograma',
                disabled: !member
              }
            ]
          : []),
        ...(node?.type === 'inicio'
          ? [{ key: 'opts', icon: <CalendarClock {...ICON} />, label: 'Mudar gatilho' }]
          : []),
        { type: 'divider' as const },
        {
          key: 'del',
          icon: <Trash2 {...ICON} />,
          label: 'Apagar',
          extra: 'Delete',
          danger: true,
          disabled: start
        }
      ],
      onClick: ({ key }) => {
        if (key === 'dup') duplicate(target)
        else if (key === 'copy') copy(target)
        else if (key === 'del') remove(target)
        else if (key === 'opts') setOptionsOpen(true)
        else if (key === 'agent' && agent) void navigate(catalogRoute('agents', agent))
        else if (key === 'org' && member)
          void navigate(`/teams/${member.team_id}?member=${member.id}`)
      }
    }
  }

  const pick = (issue: (typeof issues)[number]): void => {
    if (issue.node_id) {
      setSelection({ kind: 'node', id: issue.node_id })
      canvas.current?.focus(issue.node_id)
    } else if (issue.edge_id) setSelection({ kind: 'edge', id: issue.edge_id })
    if (!wide) setPropsOpen(true)
  }

  const blocked = runBlockedReason(claude.status ? claudeState(claude.status, new Date()) : null)
  const tryRun = async (): Promise<void> => {
    if (errors)
      return void message.error(
        `Corrija ${errors} ${errors === 1 ? 'erro' : 'erros'} para rodar. O workflow fica salvo como rascunho.`
      )
    if (blocked) return void message.warning(blocked)
    if (conflictOpen())
      return void message.warning('Escolha entre manter as suas mudanças ou carregar a nova.')
    if (await persist()) setRunOpen(true)
  }
  const startRun = async (input: WorkflowRunInput): Promise<void> => {
    try {
      const created = await window.api.runWorkflow(input)
      setRunOpen(false)
      if (activeRunFor(activeRuns, wf, input.team_id ?? null)) {
        message.info(`Execução #${created.id} na fila: ${wf.name} já tem uma em andamento.`)
        void navigate('/workflows?tab=runs')
      } else void navigate(`/workflows/runs/${created.id}`)
    } catch (error) {
      message.error(`Não consegui rodar: ${errorMessage(error)}`)
    }
  }

  const keys = useRef({
    persist,
    tryRun,
    remove,
    undo,
    redo,
    copy,
    duplicate,
    paste,
    selectAll,
    canEdit
  })
  keys.current = { persist, tryRun, remove, undo, redo, copy, duplicate, paste, selectAll, canEdit }
  const hasSelection = useRef(selection)
  hasSelection.current = selection
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const k = keys.current
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod && key === 's') {
        e.preventDefault()
        void k.persist()
        return
      }
      if (mod && e.key === 'Enter') {
        e.preventDefault()
        void k.tryRun()
        return
      }
      const el = e.target as HTMLElement
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable
      if (typing || !(el === document.body || editor.current?.contains(el))) return
      const edit = (run: () => void): void => {
        e.preventDefault()
        if (k.canEdit) run()
      }
      if (mod && key === 'z') edit(e.shiftKey ? k.redo : k.undo)
      else if (mod && key === 'y') edit(k.redo)
      else if (mod && key === 'd') edit(() => k.duplicate())
      else if (mod && key === 'v') edit(() => k.paste(clipboard, PASTE_OFFSET))
      else if (mod && key === 'a') {
        e.preventDefault()
        k.selectAll()
      } else if (mod && key === 'c') {
        if (!window.getSelection()?.toString()) k.copy()
      } else if (e.shiftKey && e.code === 'Digit1') {
        e.preventDefault()
        canvas.current?.fit()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && hasSelection.current)
        edit(() => k.remove())
      else if (e.key === 'Escape') setSelection(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const project = projects.find((p) => p.id === wf.project_id)
  const total = effectiveRunSettings(wf, team).fullAccess
  const runTip = errors
    ? `Corrija ${errors} ${errors === 1 ? 'erro' : 'erros'} para rodar`
    : (blocked ??
      (active && !sharesOf(wf).length
        ? 'Já há uma execução em andamento: esta entra na fila (Ctrl+Enter)'
        : 'Rodar (Ctrl+Enter)'))
  const runTipId = useId()
  const activeState = active ? RUN_STATES[active.status] : null

  const palette = (
    <RegionBoundary region="paleta" resetKeys={[wf.id]}>
      <WfPalette
        team={team}
        agents={agents}
        pending={claudeAgents.pending}
        skills={skills}
        members={members}
        onAdd={(item) => addItem(item)}
      />
    </RegionBoundary>
  )
  const properties = (
    <RegionBoundary
      region="propriedades"
      resetKeys={[selection?.kind === 'nodes' ? 'nodes' : selection?.id]}
    >
      <WfProps
        view={view}
        claude={claudeAgents}
        projects={projects}
        selection={selection}
        onSelect={setSelection}
        onGraph={(update) =>
          setGraph(update, `props:${selection?.kind === 'nodes' ? '' : selection?.id}`)
        }
        onRemove={() => remove()}
        onDuplicate={() => duplicate()}
        onOptions={() => setOptionsOpen(true)}
        locked={locked || !canEdit}
        onReconnect={onReconnect}
        onConnect={onConnect}
      />
    </RegionBoundary>
  )
  const canvasRegion = (
    <RegionBoundary region="canvas do workflow" resetKeys={[wf.id]}>
      <WfCanvas
        graph={wf.graph}
        renderNode={renderNode}
        selection={selection}
        onSelect={setSelection}
        readOnly={!canEdit}
        locked={locked}
        onLockedChange={setLocked}
        typeColors
        label={canEdit ? 'Canvas do workflow' : 'Canvas do workflow, só leitura'}
        onGraph={(g, reason) => setGraph(() => g, reason === 'move' ? 'move' : undefined)}
        onConnect={onConnect}
        onReconnect={onReconnect}
        isValidConnection={(c) => canConnect(wf.graph, c).ok}
        onDropItem={onDropItem}
        acceptsSkill={(n) => n.type === 'agente' || n.type === 'membro'}
        menu={canEdit ? menuFor : undefined}
        apiRef={canvas}
        emptyHint="Arraste um nó da paleta para o canvas e ligue o Início a ele"
      />
    </RegionBoundary>
  )

  return (
    <div ref={editor} className={`ct-wf-editor h-full${screens.md ? '' : ' narrow'}`}>
      <div className="ct-wf-head">
        <Flex align="center" gap={4} style={{ minWidth: 0 }}>
          <Button
            size="small"
            type="text"
            icon={<ArrowLeft {...ICON} />}
            onClick={() => void navigate('/workflows')}
            style={{ marginInline: -7 }}
          >
            Workflows
          </Button>
          {project && (
            <>
              <Typography.Text type="secondary">/</Typography.Text>
              <Button
                size="small"
                type="text"
                onClick={() => void navigate(`/project/${project.id}`)}
                style={{ minWidth: 0, maxWidth: 260 }}
              >
                <Typography.Text type="secondary" ellipsis={{ tooltip: project.name }}>
                  {project.name}
                </Typography.Text>
              </Button>
            </>
          )}
        </Flex>
        <Flex align="center" gap={8} wrap="wrap" style={{ minWidth: 0 }}>
          <Flex align="center" gap={8} style={{ flex: '1 1 280px', minWidth: 0 }}>
            <span className="ct-autow" data-value={wf.name || 'Workflow sem nome'}>
              <Input
                variant="borderless"
                value={wf.name}
                placeholder="Workflow sem nome"
                aria-label="Nome do workflow"
                title={wf.name}
                onChange={(e) => change({ name: e.target.value })}
                onPressEnter={(e) => e.currentTarget.blur()}
                style={inlineEditStyle({ fontSize: 16, fontWeight: 600 })}
              />
            </span>
            <span className="ct-wf-team">
              <UsersRound {...ICON} />
              <Typography.Text type="secondary" ellipsis={{ tooltip: team?.name ?? 'Global' }}>
                {team?.name ?? 'Global'}
              </Typography.Text>
            </span>
            {total && (
              <Tooltip title="Roda com --dangerously-skip-permissions. Mude em Opções.">
                <Typography.Text type="warning" style={{ whiteSpace: 'nowrap' }}>
                  <ShieldAlert {...ICON} style={{ verticalAlign: -2 }} /> Acesso total
                </Typography.Text>
              </Tooltip>
            )}
            {active && activeState && (
              <Tooltip title="Ver a execução em andamento">
                <Button
                  size="small"
                  shape="round"
                  icon={
                    active.status === 'rodando' ? (
                      <span className="ct-wf-live ct-live" aria-hidden />
                    ) : (
                      <activeState.icon {...ICON} />
                    )
                  }
                  onClick={() => void navigate(`/workflows/runs/${active.id}`)}
                >
                  <span className="ct-wf-mono">#{active.id}</span> {activeState.label.toLowerCase()}
                </Button>
              </Tooltip>
            )}
          </Flex>
          <Flex align="center" gap={8} wrap="wrap" justify="end">
            <SaveIndicator state={save.state} />
            {canEdit && (
              <Space.Compact>
                <Tooltip title="Desfazer (Ctrl+Z)">
                  <Button
                    aria-label="Desfazer"
                    icon={<Undo2 {...ICON} />}
                    disabled={!canUndo}
                    onClick={undo}
                  />
                </Tooltip>
                <Tooltip title="Refazer (Ctrl+Shift+Z)">
                  <Button
                    aria-label="Refazer"
                    icon={<Redo2 {...ICON} />}
                    disabled={!canRedo}
                    onClick={redo}
                  />
                </Tooltip>
              </Space.Compact>
            )}
            <ProblemsButton issues={issues} graph={wf.graph} compact={!wide} onPick={pick} />
            <Tooltip title={wide ? '' : 'Opções do workflow'}>
              <Button
                aria-label="Opções do workflow"
                icon={<Settings2 {...ICON} />}
                onClick={() => setOptionsOpen(true)}
              >
                {wide ? 'Opções' : null}
              </Button>
            </Tooltip>
            <Tooltip title="Salvar agora (Ctrl+S)">
              <Button
                aria-label="Salvar"
                icon={<Save {...ICON} />}
                disabled={save.state === 'saved'}
                onClick={() => void persist()}
              >
                {screens.xxl ? 'Salvar' : null}
              </Button>
            </Tooltip>
            <Flex gap={8} style={{ flex: 'none', marginInlineStart: 'auto' }}>
              <Tooltip title={runTip}>
                <Button
                  type="primary"
                  icon={<Play {...ICON} />}
                  disabled={errors > 0 || !!blocked}
                  aria-describedby={runTipId}
                  onClick={() => void tryRun()}
                >
                  Rodar
                </Button>
              </Tooltip>
              <Dropdown
                trigger={['click']}
                placement="bottomRight"
                menu={{
                  items: [
                    exportMenuItem(
                      () => void packages.saveThenExport({ kind: 'workflow', id: wf.id }, persist),
                      sync.conflict ? CHANGED_ELSEWHERE : null
                    )
                  ]
                }}
              >
                <Button aria-label="Mais ações" icon={<Ellipsis {...ICON} />} />
              </Dropdown>
            </Flex>
            <span id={runTipId} className="sr-only">
              {runTip}
            </span>
          </Flex>
        </Flex>
      </div>
      {sync.conflict && (
        <ExternalChangeAlert
          subject="Este workflow"
          onReload={() => sync.resolve(false)}
          onKeep={() => {
            sync.resolve(true)
            void persist()
          }}
        />
      )}
      {wide ? (
        <div className="ct-wf-body">
          <aside className="ct-wf-panel" aria-label="Paleta">
            {palette}
          </aside>
          {canvasRegion}
          <aside className="ct-wf-panel" aria-label="Propriedades">
            {properties}
          </aside>
        </div>
      ) : (
        <Flex vertical gap={12} style={{ flex: 1, minHeight: 0 }}>
          {canEdit ? (
            <Flex gap={8}>
              <Button icon={<Plus {...ICON} />} onClick={() => setPaletteOpen(true)}>
                Adicionar nó
              </Button>
              <Button icon={<PanelRightOpen {...ICON} />} onClick={() => setPropsOpen(true)}>
                Propriedades
              </Button>
            </Flex>
          ) : (
            <Alert
              type="info"
              showIcon
              title="Para editar o canvas, use uma janela com pelo menos 768px. Aqui dá para ver, rodar e mudar as opções."
            />
          )}
          <div className="ct-wf-body narrow">{canvasRegion}</div>
          <Drawer
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            placement="left"
            size={280}
            title={null}
            closable={false}
            styles={{ body: { padding: 0 } }}
          >
            {palette}
          </Drawer>
          <Drawer
            open={propsOpen}
            onClose={() => setPropsOpen(false)}
            size={Math.min(380, window.innerWidth)}
            title={null}
            closable={false}
            styles={{ body: { padding: 0 } }}
          >
            {properties}
          </Drawer>
        </Flex>
      )}
      <WfOptions
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        workflow={wf}
        teams={context.teams}
        projects={projects}
        entry={entry}
        members={members}
        agents={agents}
        skills={skills}
        onChange={change}
        onSave={persist}
        onShared={showShares}
      />
      <PackageModals packages={packages} />
      <RunWorkflowModal
        workflow={runOpen ? wf : null}
        active={activeRuns}
        teams={context.teams}
        blocked={blocked}
        onClose={() => setRunOpen(false)}
        onRun={startRun}
      />
    </div>
  )
}
