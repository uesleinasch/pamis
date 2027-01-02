import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  App,
  Button,
  Divider,
  Empty,
  Flex,
  Grid,
  InputNumber,
  Popconfirm,
  Space,
  Spin,
  Switch,
  Tooltip,
  Typography
} from 'antd'
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Bell,
  CalendarClock,
  CircleSlash,
  CircleStop,
  Clock,
  Coins,
  Copy,
  CirclePause,
  Forward,
  Hash,
  Gauge,
  ListOrdered,
  MessageCircleQuestion,
  MessagesSquare,
  Network,
  Play,
  Repeat,
  RotateCcw,
  Timer,
  Waypoints
} from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { useNow } from '@renderer/hooks/useNow'
import type {
  Agent,
  Team,
  TeamMember,
  Workflow,
  WorkflowEditorContext,
  WorkflowNode,
  WorkflowRunDetail,
  WorkflowRunSummary
} from '@shared/types'
import {
  effectiveRunSettings,
  MAX_CONCURRENT_RUNS,
  MAX_LOOPS_LIMIT,
  turns
} from '@shared/workflowGraph'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { useAgents } from '@renderer/hooks/useAgents'
import { useSkills } from '@renderer/hooks/useSkills'
import { useRunTimes, useWorkflowRun } from '@renderer/hooks/useWorkflowRun'
import { useFeed } from '@renderer/hooks/useFeed'
import { FeedAnswer } from '@renderer/components/feed/FeedAnswer'
import { useTeams } from '@renderer/hooks/useTeams'
import { DeliveryOrigin } from '@renderer/components/projects/DeliveryParts'
import { entryOf } from '@renderer/components/teams/teamMeta'
import { useTerminalStore } from '@renderer/stores/terminalStore'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { WfCanvas, type HandleSides } from '@renderer/components/workflow/WfCanvas'
import { WfNodeCard, type WfView } from '@renderer/components/workflow/WfNode'
import { RunStateChip } from '@renderer/components/workflow/RunStateChip'
import { RUN_ORIGINS } from '@renderer/components/workflow/runStateMeta'
import { RunStepDetail, RunStepList, type RunPick } from '@renderer/components/workflow/RunSteps'
import { RunTotals } from '@renderer/components/workflow/RunTime'
import {
  ACTIVE_RUN,
  clockOf,
  elapsedSeconds,
  failureCommand,
  flattenSteps,
  formatSeconds,
  keptUntil,
  loopLabels,
  nodeRuns,
  pausedLoop,
  queueWait,
  resumeCommand,
  runCounters,
  runMembers,
  runResumeDir,
  stepTitle,
  sumUsage,
  takenEdges
} from '@renderer/components/workflow/runView'
import { formatCount } from '@renderer/components/dashboard/dashboardFormat'
import { formatUsd, runTimeLabel } from '@renderer/components/workflow/workflowCentral'
import {
  nodeTitle,
  stepSessions,
  teamOf,
  type Selection
} from '@renderer/components/workflow/workflowEditor'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const NO_CONTEXT: WorkflowEditorContext = { teams: [], members: [] }
const BUDGET_WARNING = 0.8
const DEFAULT_EXTRA_LOOPS = 2

const runIds = (ids: number[]): string => ids.map((id) => `#${id}`).join(' ou a ')

function RouteLink({ to, children }: { to: string; children: React.ReactNode }): React.JSX.Element {
  const navigate = useNavigate()
  return (
    <Typography.Link
      href={`#${to}`}
      onClick={(e) => {
        e.preventDefault()
        void navigate(to)
      }}
    >
      {children}
    </Typography.Link>
  )
}

export function WorkflowRunPage(): React.JSX.Element {
  const { id } = useParams()
  const navigate = useNavigate()
  const runId = id && /^\d+$/.test(id) ? Number(id) : null
  const { run, workflow, intake, active, error, reload } = useWorkflowRun(runId)
  const { agents } = useAgents()
  const skills = useSkills()
  const [context, setContext] = useState<WorkflowEditorContext>(NO_CONTEXT)

  useEffect(() => {
    const load = (): void =>
      void window.api
        .getWorkflowEditorContext()
        .then(setContext)
        .catch((error) => console.error('Falha ao carregar times e membros:', error))
    load()
    return window.api.onWorkflowsRefresh(load)
  }, [])

  if (run && workflow && agents && skills)
    return (
      <RunScreen
        key={run.id}
        run={run}
        workflow={workflow}
        agents={agents}
        view={{ workflow, agents, skills, context }}
        intake={intake}
        active={active}
      />
    )
  return (
    <Flex className="h-full" vertical align="center" justify="center" gap={12}>
      {run === null ? (
        <>
          <Empty description="Esta execução não existe mais. Execuções terminadas ficam 7 dias." />
          <Button
            icon={<ArrowLeft {...ICON} />}
            onClick={() => void navigate('/workflows?tab=runs')}
          >
            Execuções
          </Button>
        </>
      ) : run === undefined && error ? (
        <LoadErrorAlert
          title="Não deu para carregar a execução"
          error={error}
          onRetry={reload}
          style={{ maxWidth: 480, marginInline: 16 }}
        />
      ) : (
        <Spin />
      )}
    </Flex>
  )
}

interface ScreenProps {
  run: WorkflowRunDetail
  workflow: Workflow
  agents: Agent[]
  view: Pick<WfView, 'workflow' | 'agents' | 'skills'> & { context: WorkflowEditorContext }
  intake: WorkflowRunSummary[]
  active: WorkflowRunSummary[]
}

function RunScreen({
  run,
  workflow,
  agents,
  view,
  intake,
  active
}: ScreenProps): React.JSX.Element {
  const { message, modal } = App.useApp()
  const navigate = useNavigate()
  const screens = Grid.useBreakpoint()
  const wide = !!screens.xl
  const now = useNow(run.status === 'rodando' || run.status === 'aguardando')
  const [pick, setPick] = useState<RunPick>(null)
  const [extra, setExtra] = useState(DEFAULT_EXTRA_LOOPS)
  const [tab, setTab] = useState('log')
  const [busy, setBusy] = useState(false)
  const [autoBusy, setAutoBusy] = useState(false)

  const graph = run.graph_snapshot
  const team: Team | null = teamOf(view.context.teams, run.team_id)
  const entryTeam = entryOf(useTeams(true) ?? [], workflow.id)?.team.name ?? null
  const members: TeamMember[] = useMemo(
    () => runMembers(run, view.context.members),
    [run, view.context.members]
  )
  const all = useMemo(() => flattenSteps(run.steps), [run.steps])
  const runs = useMemo(() => nodeRuns(graph, run, now), [graph, run, now])
  const loops = useMemo(() => loopLabels(graph, run.steps), [graph, run.steps])
  const paused = useMemo(() => pausedLoop(graph, run), [graph, run])
  const taken = useMemo(() => takenEdges(graph, runs, run.steps), [graph, runs, run.steps])
  const counters = runCounters(run.steps)
  const usage = sumUsage(all)
  const { items: asks } = useFeed(
    ACTIVE_RUN.includes(run.status) ? { run_id: run.id, state: 'aguardando' } : null
  )
  const sessions = useMemo(
    () => stepSessions(graph, workflow.session_mode),
    [graph, workflow.session_mode]
  )
  const wfView = useMemo<WfView>(
    () => ({
      workflow: view.workflow,
      agents: view.agents,
      skills: view.skills,
      members,
      team,
      sessions,
      issues: [],
      entryTeam
    }),
    [view.workflow, view.agents, view.skills, members, team, sessions, entryTeam]
  )

  const focus = [...run.steps].reverse().find((s) => s.status !== 'ok') ?? run.steps.at(-1) ?? null
  const current: RunPick = pick ?? (focus ? { kind: 'step', id: focus.id } : null)
  const step = current?.kind === 'step' ? (all.find((s) => s.id === current.id) ?? null) : null
  const pendingNode =
    current?.kind === 'node' ? (graph.nodes.find((n) => n.id === current.id) ?? null) : null
  const selectedNode = step?.node_id ?? pendingNode?.id ?? null
  const selection = useMemo<Selection>(
    () => (selectedNode ? { kind: 'node', id: selectedNode } : null),
    [selectedNode]
  )

  const onSelect = useCallback(
    (sel: Selection) => {
      if (sel?.kind !== 'node') return
      const last = [...run.steps].reverse().find((s) => s.node_id === sel.id)
      setPick(last ? { kind: 'step', id: last.id } : { kind: 'node', id: sel.id })
    },
    [run.steps]
  )
  const renderNode = useCallback(
    (node: WorkflowNode, selected: boolean, sides: HandleSides) => (
      <WfNodeCard
        node={node}
        selected={selected}
        sides={sides}
        view={wfView}
        run={runs.get(node.id)}
      />
    ),
    [wfView, runs]
  )

  const times = useRunTimes(run)
  const liveCost =
    all.reduce((sum, s) => sum + s.cost_usd, 0) +
    run.sub_runs.reduce((sum, r) => sum + r.cost_usd, 0)
  const cost = Math.max(run.cost_usd, liveCost)
  const budget = team && team.run_budget_usd > 0 ? team.run_budget_usd : null
  const nearBudget = budget !== null && cost / budget >= BUDGET_WARNING
  const atDelegationLimit = !!team && counters.delegations >= team.max_delegations_per_run
  const isActive = ACTIVE_RUN.includes(run.status)
  const failed = [...run.steps].reverse().find((s) => s.status === 'falhou')
  // Só a execução de topo retoma, e só quando o último passo dela foi o que parou.
  const last = run.steps.at(-1)
  const stopped =
    run.status === 'falhou' && run.parent_step_id === null && last?.stop_reason === 'turns'
      ? last
      : null
  const resumeDir = runResumeDir(run, workflow.working_dir, team?.working_dir)
  const failCommand = failureCommand(
    [run.error, failed?.error],
    failed?.claude_session_id,
    resumeDir
  )
  const origin = RUN_ORIGINS[run.origin]
  const nextIntake =
    run.intake_position !== null
      ? intake.find((r) => r.intake_position === (run.intake_position ?? 0) + 1)
      : undefined
  const kept = keptUntil(run.ended_at)
  const openRun = (id: number): void => void navigate(`/workflows/runs/${id}`)

  const act = async (work: () => Promise<unknown>, done: string): Promise<void> => {
    setBusy(true)
    try {
      await work()
      message.success(done)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const autoScope =
    run.origin === 'membro' ? 'a execução de topo e as sub-execuções dela' : 'esta execução'
  const autoHint = `Aprova os pedidos de permissão e responde Sim às confirmações de ${autoScope}. Comando destrutivo ou edição de arquivo fora da pasta do projeto, git push forçado e pergunta de texto continuam esperando você.`
  const toggleAuto = async (on: boolean): Promise<void> => {
    setAutoBusy(true)
    try {
      await window.api.setWorkflowRunAutoMode(run.id, on)
      message.success(on ? 'Auto mode ligado' : 'Auto mode desligado')
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setAutoBusy(false)
    }
  }

  const rerun = async (): Promise<void> => {
    const total = effectiveRunSettings(workflow, team).fullAccess
    if (
      total &&
      !(await modal.confirm({
        title: 'Rodar de novo com acesso total?',
        content:
          'O Claude Code roda sem pedir permissão para nada (--dangerously-skip-permissions), com a mesma entrada.',
        okText: 'Rodar com acesso total',
        cancelText: 'Voltar'
      }))
    )
      return
    try {
      const created = await window.api.runWorkflow({
        workflow_id: run.workflow_id,
        task_id: run.task_id,
        input: run.input
      })
      message.success(
        created.status === 'fila'
          ? `Execução #${created.id} na fila: ${workflow.name} já tem outra em andamento.`
          : `Execução #${created.id} começou com a mesma entrada.`
      )
      openRun(created.id)
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const openTerminal = async (sessionId: string): Promise<void> => {
    const owner =
      run.task_id !== null
        ? ({ kind: 'task', id: run.task_id } as const)
        : workflow.project_id !== null
          ? ({ kind: 'project', id: workflow.project_id } as const)
          : null
    const command = resumeCommand(sessionId, resumeDir)
    if (!owner) {
      await navigator.clipboard.writeText(command).catch(() => undefined)
      return void message.info(
        'O terminal embutido abre numa task ou num projeto, e esta execução não tem nenhum. O comando foi copiado.'
      )
    }
    const store = useTerminalStore.getState()
    if (!(await store.createSession(owner))) return
    const terminalId = useTerminalStore.getState().activeId
    if (terminalId) await window.api.terminalWrite(terminalId, `${command}\r`)
  }

  const alerts: React.JSX.Element[] = []
  for (const ask of asks ?? []) {
    const fromNode = graph.nodes.find((n) => n.id === ask.node_id)?.type === 'pergunta'
    alerts.push(
      <Alert
        key={`ask${ask.id}`}
        type="warning"
        showIcon
        icon={<MessageCircleQuestion {...ICON} />}
        title={
          <span style={{ overflowWrap: 'anywhere' }}>
            Aguardando sua resposta desde{' '}
            <span className="ct-wf-mono">{clockOf(ask.created_at)}</span>: {ask.title}
          </span>
        }
        description={
          <Flex vertical gap={10}>
            {ask.body && <span style={{ overflowWrap: 'anywhere' }}>{ask.body}</span>}
            <FeedAnswer item={ask} size="small" />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {fromNode
                ? 'Pode fechar o app: a pergunta fica no Feed e a execução segue quando você responder.'
                : `O tempo esperando não conta no limite de ${Math.round(workflow.step_timeout_seconds / 60)} min do passo. Pode fechar o app: a pergunta fica no Feed e, quando você responder, o passo retoma pela sessão do Claude Code (--resume).`}
              {team ? ` A fila do time ${team.name} espera junto.` : ''}
            </Typography.Text>
          </Flex>
        }
        action={
          <Button
            size="small"
            icon={<Bell {...ICON} />}
            onClick={() => void navigate(`/feed?state=aguardando&id=${ask.id}`)}
          >
            Abrir no Feed
          </Button>
        }
      />
    )
  }
  if (run.status === 'pausada')
    alerts.push(
      <Alert
        key="pausa"
        type="warning"
        showIcon
        icon={<CirclePause {...ICON} />}
        title={
          paused
            ? `Pausada: o laço ${nodeTitle(paused.from)} → ${nodeTitle(paused.to)} chegou ao limite de ${paused.edge.max_loops} ${paused.edge.max_loops === 1 ? 'volta' : 'voltas'}.`
            : 'Pausada no limite do laço.'
        }
        description={
          <Flex vertical gap={10}>
            <span>
              {run.pause_reason ? `${run.pause_reason} ` : ''}
              {team ? `A fila do time ${team.name} espera esta execução. ` : ''}Escolha como seguir:
            </span>
            <Flex gap={8} wrap="wrap" align="center">
              {paused && (
                <Space.Compact>
                  <InputNumber
                    min={1}
                    max={MAX_LOOPS_LIMIT}
                    value={extra}
                    onChange={(v) => setExtra(v ?? 1)}
                    aria-label="Voltas a mais"
                    style={{ width: 64 }}
                  />
                  <Button
                    icon={<Repeat {...ICON} />}
                    loading={busy}
                    onClick={() =>
                      void act(
                        () =>
                          window.api.resumeWorkflowRunLoop(run.id, {
                            type: 'continuar',
                            loops: extra
                          }),
                        `Mais ${extra} ${extra === 1 ? 'volta' : 'voltas'}: a execução segue por ${nodeTitle(paused.to)}.`
                      )
                    }
                  >
                    Continuar mais {extra} {extra === 1 ? 'volta' : 'voltas'}
                  </Button>
                </Space.Compact>
              )}
              {paused?.exit && (
                <Button
                  icon={<ArrowRight {...ICON} />}
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => window.api.resumeWorkflowRunLoop(run.id, { type: 'sair' }),
                      `Segue pela saída ${paused.exit?.branch === 'sim' ? 'Sim' : 'Não'}.`
                    )
                  }
                >
                  Seguir por {paused.exit.branch === 'sim' ? 'Sim' : 'Não'}
                  {paused.exit.target ? ` (${nodeTitle(paused.exit.target)})` : ''}
                </Button>
              )}
              <Button
                icon={<Ban {...ICON} />}
                disabled={busy}
                onClick={() =>
                  void act(
                    () => window.api.resumeWorkflowRunLoop(run.id, { type: 'encerrar' }),
                    'Execução encerrada. Os passos ficam no histórico.'
                  )
                }
              >
                Encerrar
              </Button>
            </Flex>
          </Flex>
        }
      />
    )
  const failActions = (size: 'small' | 'middle'): React.JSX.Element => (
    <>
      {failed && (
        <Button size={size} onClick={() => setPick({ kind: 'step', id: failed.id })}>
          Ver nó
        </Button>
      )}
      {failCommand && (
        <Tooltip title={failCommand}>
          <Button
            size={size}
            icon={<Copy {...ICON} />}
            onClick={() =>
              void navigator.clipboard
                .writeText(failCommand)
                .then(() => message.success(`Copiado: ${failCommand}`))
                .catch(() => message.error('Não consegui copiar o comando.'))
            }
          >
            Copiar comando
          </Button>
        </Tooltip>
      )}
    </>
  )
  if (stopped?.max_turns)
    alerts.push(
      <Alert
        key="limite"
        type="error"
        showIcon
        title={
          <span style={{ overflowWrap: 'anywhere' }}>
            {stepTitle(stopped, graph, members)}: parou no limite de {turns(stopped.max_turns)}
          </span>
        }
        description={
          <Flex vertical gap={10}>
            <span>
              O que ele já fez está na pasta. Chegou um aviso no Feed às{' '}
              <span className="ct-wf-mono">{clockOf(run.ended_at ?? stopped.started_at)}</span>. Ao
              retomar, o passo continua de onde parou, com mais {turns(stopped.max_turns)}.
            </span>
            <Flex gap={8} wrap="wrap" align="center">
              <Button
                icon={<Play {...ICON} />}
                loading={busy}
                onClick={() =>
                  void act(
                    () => window.api.retryWorkflowRunStep(run.id),
                    `O passo ${stepTitle(stopped, graph, members)} continua de onde parou.`
                  )
                }
              >
                Retomar passo
              </Button>
              {failActions('middle')}
            </Flex>
          </Flex>
        }
      />
    )
  else if (run.status === 'falhou')
    alerts.push(
      <Alert
        key="falhou"
        type="error"
        showIcon
        title={
          failed
            ? `Problema no nó ${stepTitle(failed, graph, members)}${failed.iteration > 0 ? ` (volta ${failed.iteration + 1})` : ''}`
            : 'A execução falhou'
        }
        description={run.error ?? failed?.error ?? undefined}
        action={
          <Flex vertical gap={6}>
            {failActions('small')}
          </Flex>
        }
      />
    )
  if (run.status === 'fila') {
    const wait = queueWait(run, active)
    alerts.push(
      <Alert
        key="fila"
        type="info"
        showIcon
        icon={<Clock {...ICON} />}
        title={
          wait.lane
            ? team
              ? `Esperando a vez no time ${team.name}`
              : 'Esperando a vez deste workflow'
            : 'Esperando vaga'
        }
        description={[
          wait.lane
            ? `Começa quando a ${runIds(wait.ids)} terminar.`
            : `No máximo ${MAX_CONCURRENT_RUNS} execuções ao mesmo tempo. ${wait.ids.length ? `Começa quando a ${runIds(wait.ids)} terminar.` : 'Começa em instantes.'}`,
          run.intake_mode === 'isolado'
            ? 'Isolado: recebe só a tarefa, não a saída da anterior.'
            : run.intake_mode === 'cadeia'
              ? 'Em cadeia: recebe a saída da anterior em {{entrada}}.'
              : ''
        ]
          .filter(Boolean)
          .join(' ')}
      />
    )
  }
  if (nearBudget && budget !== null)
    alerts.push(
      <Alert
        key="teto"
        type="warning"
        showIcon
        icon={<Gauge {...ICON} />}
        title={`Gasto perto do teto do time: ${formatUsd(cost)} de ${formatUsd(budget)}.`}
        description={`O próximo passo recebe só ${formatUsd(Math.max(0, budget - cost))} em --max-budget-usd. Suba o teto na configuração do time se precisar.`}
        action={
          team && (
            <Button size="small" onClick={() => void navigate(`/teams/${team.id}?tab=config`)}>
              Configurar
            </Button>
          )
        }
      />
    )
  if (atDelegationLimit && team)
    alerts.push(
      <Alert
        key="delegacoes"
        type="info"
        showIcon
        icon={<CircleSlash {...ICON} />}
        title={`Limite de delegações atingido: ${counters.delegations} de ${team.max_delegations_per_run}.`}
        description="A próxima delegação é recusada com o motivo e o membro entrega o que tem. A execução segue."
      />
    )
  if (run.status === 'cancelada')
    alerts.push(
      <Alert
        key="cancelada"
        type="info"
        showIcon
        icon={<Ban {...ICON} />}
        title="Execução cancelada"
        description="Os passos que já rodaram e as transcrições ficam guardados por 7 dias."
      />
    )

  const meta = (
    <Flex
      gap={14}
      wrap="wrap"
      align="center"
      style={{ fontSize: 13, color: 'var(--ant-color-text-secondary)', minWidth: 0 }}
    >
      {run.delivery_project && (
        <DeliveryOrigin
          projectId={run.delivery_project.id}
          projectName={run.delivery_project.name}
        />
      )}
      <span className="ct-wf-step-meta" style={{ minWidth: 0 }}>
        <origin.icon {...ICON} />
        {run.origin === 'membro' && run.parent_run_id !== null ? (
          <>
            Sub-execução de
            <RouteLink to={`/workflows/runs/${run.parent_run_id}`}>
              <span className="ct-wf-mono">#{run.parent_run_id}</span>
            </RouteLink>
          </>
        ) : run.origin === 'time' && team ? (
          <Typography.Text
            type="secondary"
            ellipsis={{ tooltip: team.name }}
            style={{ maxWidth: 180 }}
          >
            Time <RouteLink to={`/teams/${team.id}?tab=fila`}>{team.name}</RouteLink>
          </Typography.Text>
        ) : run.origin === 'task' && run.task_id !== null ? null : (
          origin.label
        )}
        {run.task_id !== null && run.origin !== 'membro' && (
          <RouteLink to={`/task/${run.task_id}`}>
            {run.origin === 'task' ? '' : '· '}Task{' '}
            <span className="ct-wf-mono">#{run.task_id}</span>
          </RouteLink>
        )}
        {run.intake_position !== null && (
          <span>
            · {run.intake_position} de {Math.max(intake.length, run.intake_position)}
            {run.intake_mode ? `, ${run.intake_mode === 'cadeia' ? 'em cadeia' : 'isolado'}` : ''}
          </span>
        )}
      </span>
      {nextIntake && (
        <span className="ct-wf-step-meta" style={{ minWidth: 0 }}>
          <ArrowRight {...ICON} />
          Próxima:
          <RouteLink to={`/workflows/runs/${nextIntake.id}`}>
            <span className="ct-wf-mono">#{nextIntake.id}</span>
          </RouteLink>
          <Typography.Text
            type="secondary"
            ellipsis={{ tooltip: nextIntake.workflow_name }}
            style={{ maxWidth: 160 }}
          >
            {nextIntake.workflow_name}
          </Typography.Text>
        </span>
      )}
      <Tooltip title="Início">
        <span className="ct-wf-step-meta ct-wf-mono">
          <CalendarClock {...ICON} />
          {runTimeLabel(run, now)}
        </span>
      </Tooltip>
      <Tooltip title="Duração">
        <span className="ct-wf-step-meta ct-wf-mono">
          <Timer {...ICON} />
          {formatSeconds(elapsedSeconds(run.started_at, run.ended_at, now))}
        </span>
      </Tooltip>
      <Tooltip
        title={
          budget !== null
            ? `Custo da execução · teto do time ${formatUsd(budget)} por execução`
            : workflow.step_budget_usd
              ? `Custo da execução · teto de ${formatUsd(workflow.step_budget_usd)} por passo`
              : team
                ? 'Custo da execução · time sem teto de gasto'
                : 'Custo da execução'
        }
      >
        <span
          className="ct-wf-step-meta ct-wf-mono"
          style={nearBudget ? { color: 'var(--ant-color-warning-text)' } : undefined}
        >
          <Coins {...ICON} />
          {formatUsd(cost)}
          {budget !== null ? ` de ${formatUsd(budget)}` : ''}
        </span>
      </Tooltip>
      {team && run.status !== 'fila' && (
        <>
          <Tooltip
            title={`Delegações nesta execução, somando níveis e voltas · limite do time ${team.max_delegations_per_run}`}
          >
            <span
              className="ct-wf-step-meta"
              style={atDelegationLimit ? { color: 'var(--ant-color-warning-text)' } : undefined}
            >
              <Forward {...ICON} />
              <span className="ct-wf-mono">{counters.delegations}</span> de{' '}
              <span className="ct-wf-mono">{team.max_delegations_per_run}</span> delegações
            </span>
          </Tooltip>
          <Tooltip
            title={`Nível mais fundo alcançado · limite do time ${team.max_delegation_depth}`}
          >
            <span className="ct-wf-step-meta">
              <Network {...ICON} />
              nível <span className="ct-wf-mono">{counters.depth}</span> de{' '}
              <span className="ct-wf-mono">{team.max_delegation_depth}</span>
            </span>
          </Tooltip>
        </>
      )}
      {usage && (
        <Tooltip
          title={`Tokens da execução, com as delegações: ${formatCount(usage.input)} de entrada e ${formatCount(usage.output)} de saída, fora o cache. O detalhe fica abaixo dos passos.`}
        >
          <span className="ct-wf-step-meta ct-wf-mono">
            <Hash {...ICON} />
            {formatCount(usage.input + usage.output)} tokens
          </span>
        </Tooltip>
      )}
      <Tooltip title="Sessões do Claude Code usadas">
        <span className="ct-wf-step-meta">
          <MessagesSquare {...ICON} />
          {counters.sessions} {counters.sessions === 1 ? 'sessão' : 'sessões'}
        </span>
      </Tooltip>
    </Flex>
  )

  const head = (
    <div className="ct-wf-head">
      <Flex align="center" gap={4} style={{ minWidth: 0 }}>
        <Button
          size="small"
          type="text"
          icon={<ArrowLeft {...ICON} />}
          onClick={() => void navigate('/workflows?tab=runs')}
          style={{ marginInline: -7 }}
        >
          Execuções
        </Button>
        <Typography.Text type="secondary">/</Typography.Text>
        <Button
          size="small"
          type="text"
          onClick={() => void navigate(`/workflows/${workflow.id}`)}
          style={{ minWidth: 0, maxWidth: 320 }}
        >
          <Typography.Text type="secondary" ellipsis={{ tooltip: workflow.name }}>
            {workflow.name}
          </Typography.Text>
        </Button>
      </Flex>
      <Flex align="center" gap={10} wrap="wrap" style={{ minWidth: 0, rowGap: 6 }}>
        <Typography.Text strong style={{ fontSize: 16, whiteSpace: 'nowrap' }}>
          Execução{' '}
          <span className="ct-wf-mono" style={{ fontSize: 16 }}>
            #{run.id}
          </span>
        </Typography.Text>
        <span role="status">
          <RunStateChip status={run.status} />
        </span>
        <div style={{ flex: '1 1 320px', minWidth: 0 }}>{meta}</div>
        <Flex gap={8} wrap="wrap" justify="end" align="center">
          {isActive ? (
            <Tooltip title={autoHint} trigger={['hover', 'focus']}>
              <Flex align="center" gap={6}>
                <Switch
                  id={`run-auto-${run.id}`}
                  size="small"
                  checked={run.auto_mode}
                  loading={autoBusy}
                  aria-describedby={`run-auto-hint-${run.id}`}
                  onChange={(on) => void toggleAuto(on)}
                />
                <label htmlFor={`run-auto-${run.id}`} style={{ whiteSpace: 'nowrap' }}>
                  Auto mode
                </label>
                <span id={`run-auto-hint-${run.id}`} className="sr-only">
                  {autoHint}
                </span>
              </Flex>
            </Tooltip>
          ) : null}
          {isActive ? (
            <Popconfirm
              title={`Cancelar a execução #${run.id}?`}
              description="O passo em andamento é interrompido. O que já foi feito fica."
              okText="Cancelar execução"
              cancelText="Voltar"
              onConfirm={() =>
                act(() => window.api.cancelWorkflowRun(run.id), `Execução #${run.id} cancelada`)
              }
            >
              <Button icon={<CircleStop {...ICON} />} loading={busy}>
                Cancelar
              </Button>
            </Popconfirm>
          ) : (
            <Tooltip
              title={
                run.origin === 'membro'
                  ? 'Sub-execução de um membro: rode de novo a execução que a disparou'
                  : 'Roda de novo com a mesma entrada'
              }
            >
              <Button
                icon={<RotateCcw {...ICON} />}
                disabled={run.origin === 'membro'}
                onClick={() => void rerun()}
              >
                Rodar de novo
              </Button>
            </Tooltip>
          )}
          <Tooltip title={wide ? '' : 'Abrir workflow'}>
            <Button
              aria-label="Abrir workflow"
              icon={<Waypoints {...ICON} />}
              onClick={() => void navigate(`/workflows/${workflow.id}`)}
            >
              {wide ? 'Abrir workflow' : null}
            </Button>
          </Tooltip>
        </Flex>
      </Flex>
    </div>
  )

  const canvas = (
    <RegionBoundary region="canvas da execução" resetKeys={[run.id]}>
      <WfCanvas
        graph={graph}
        renderNode={renderNode}
        selection={selection}
        onSelect={onSelect}
        readOnly
        label={`Canvas da execução #${run.id}, só leitura`}
        loopLabels={loops}
        takenEdges={taken}
        runStates={runs}
      />
    </RegionBoundary>
  )

  const panel = (
    <aside className="ct-wf-panel" aria-label="Passos">
      <div className="ct-wf-panel-head">
        <ListOrdered size={16} strokeWidth={1.75} aria-hidden />
        <span style={{ flex: 1 }}>Passos</span>
        <Typography.Text type="secondary" className="ct-wf-mono" style={{ fontWeight: 400 }}>
          {all.length}
        </Typography.Text>
      </div>
      <div className="ct-wf-panel-body" style={{ paddingInline: 8 }}>
        <RegionBoundary region="passos da execução" resetKeys={[run.id]}>
          <RunStepList
            run={run}
            graph={graph}
            members={members}
            pick={current}
            onPick={setPick}
            onOpenRun={openRun}
            now={now}
          />
          <RunTotals steps={run.steps} times={times} />
          <Divider style={{ margin: '12px 0' }} />
          <div style={{ padding: '0 8px' }}>
            {step ? (
              <RunStepDetail
                key={step.id}
                run={run}
                step={step}
                graph={graph}
                members={members}
                agents={agents}
                team={team}
                stepBudgetUsd={workflow.step_budget_usd}
                times={times}
                now={now}
                paused={!!paused && run.steps.at(-1)?.id === step.id}
                tab={tab}
                onTab={setTab}
                workingDir={resumeDir}
                onTerminal={(sid) => void openTerminal(sid)}
              />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  pendingNode
                    ? `${nodeTitle(pendingNode)} ainda não rodou nesta execução.`
                    : 'Nenhum passo rodou ainda.'
                }
              />
            )}
          </div>
        </RegionBoundary>
        <Typography.Text
          type="secondary"
          style={{ fontSize: 12, display: 'block', padding: '12px 8px 0' }}
        >
          {kept
            ? `Guardada até ${kept.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}, com a transcrição de cada passo. Depois disso é apagada.`
            : 'Fica guardada por 7 dias depois de terminar, com a transcrição de cada passo.'}
        </Typography.Text>
      </div>
    </aside>
  )

  return (
    <div
      className={`ct-wf-editor h-full${screens.md ? '' : ' narrow'}`}
      style={wide ? undefined : { overflowY: 'auto' }}
    >
      {head}
      {alerts}
      {wide ? (
        <div className="ct-wf-body run">
          {canvas}
          {panel}
        </div>
      ) : (
        <Flex vertical gap={12}>
          <div className="ct-wf-body narrow" style={{ height: 380, flex: 'none' }}>
            {canvas}
          </div>
          {panel}
        </Flex>
      )}
    </div>
  )
}
