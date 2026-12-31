import {
  Alert,
  App,
  Button,
  Card,
  Dropdown,
  Empty,
  Flex,
  Grid,
  Popconfirm,
  Spin,
  Table,
  Tooltip,
  Typography,
  theme,
  type MenuProps,
  type TableColumnsType
} from 'antd'
import {
  CirclePause,
  CirclePlay,
  CircleStop,
  Clock,
  Ellipsis,
  FileText,
  History,
  Link,
  ListTodo,
  MessageCircleQuestion,
  SendHorizontal,
  Unlink,
  UserMinus
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { Task, Team, TeamMember } from '@shared/types'
import { StatusChip } from '@renderer/components/chips/StatusChip'
import { LiveDot } from '@renderer/components/chips/LiveDot'
import { chipStyle } from '@renderer/components/chips/chipStyle'
import { Field } from '@renderer/components/shell/SectionHeader'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { RunStateChip } from '@renderer/components/workflow/RunStateChip'
import { RUN_STATES } from '@renderer/components/workflow/runStateMeta'
import { formatUsd, runTimeLabel } from '@renderer/components/workflow/workflowCentral'
import { useNow } from '@renderer/hooks/useNow'
import { useProjectDeliveries } from '@renderer/hooks/useProjectDelivery'
import { DeliveryOrigin } from '@renderer/components/projects/DeliveryParts'
import { deliveryOfRun } from '@renderer/components/projects/projectDelivery'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { MenuRow } from '@renderer/components/shell/MenuRow'
import { RowMenuContext } from '@renderer/components/shell/rowMenuContext'
import { CardTitle } from './TeamConfigTab'
import { TeamDeliveriesCard } from './TeamDeliveriesCard'
import { useTeamWork, type TeamWork } from './useTeamWork'
import {
  TASK_QUEUE,
  chainNote,
  currentRun,
  intakeCost,
  intakeOutcome,
  intakeProgress,
  latestIntakeByTask,
  queueView,
  type Intake,
  type IntakeRun,
  type TaskQueueState
} from './teamWork'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

type Members = Pick<TeamMember, 'id' | 'role'>[] | null

const roleOf = (members: Members, id: number | null | undefined): string | null =>
  (id != null && members?.find((m) => m.id === id)?.role) || null

const receivedAt = (intake: Intake, now: Date): string =>
  runTimeLabel({ ...intake.runs[0], started_at: null }, now)

function Loading(): React.JSX.Element {
  return (
    <Flex justify="center" style={{ padding: 32 }}>
      <Spin />
    </Flex>
  )
}

function TaskLink({
  id,
  name,
  strong
}: {
  id: number
  name: string | null | undefined
  strong?: boolean
}): React.JSX.Element {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const label = name ? `#${id} ${name}` : `#${id}`
  return (
    <Typography.Link
      ellipsis
      title={label}
      href={`#/task/${id}`}
      onClick={(e) => {
        e.preventDefault()
        void navigate(`/task/${id}`)
      }}
      style={{
        display: 'block',
        minWidth: 0,
        color: token.colorText,
        fontWeight: strong ? 500 : undefined
      }}
    >
      <span className="ct-wf-mono" style={{ color: token.colorTextTertiary, fontSize: 'inherit' }}>
        #{id}
      </span>
      {name ? ` ${name}` : ''}
    </Typography.Link>
  )
}

function TaskQueueChip({ state }: { state: TaskQueueState }): React.JSX.Element {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const { label, icon: Icon, colors } = TASK_QUEUE[state]
  const { fg, bg } = colors[mode]
  return (
    <span style={{ ...chipStyle(fg, bg, 'transparent', token.borderRadiusSM), flex: 'none' }}>
      <Icon size={13} strokeWidth={2} aria-hidden />
      {label}
      {state === 'andando' && <LiveDot />}
    </span>
  )
}

export function MemberNow({
  run,
  members,
  withDepth
}: {
  run: IntakeRun | null
  members: Members
  withDepth?: boolean
}): React.JSX.Element {
  const role = run?.status === 'rodando' ? roleOf(members, run.current_member_id) : null
  if (!role) return <Typography.Text type="secondary">—</Typography.Text>
  const by = roleOf(members, run?.current_delegated_by_member_id)
  const detail = by
    ? withDepth
      ? `delegado pelo ${by} · nível ${run?.current_depth ?? 1}`
      : `· delegado pelo ${by}`
    : null
  return (
    <Flex component="span" align="center" gap={6} style={{ minWidth: 0 }}>
      <LiveDot />
      <Typography.Text
        ellipsis={{ tooltip: by ? `${role}, delegado pelo ${by}` : role }}
        style={{ minWidth: 0 }}
      >
        {role}
        {detail && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {` ${detail}`}
          </Typography.Text>
        )}
      </Typography.Text>
    </Flex>
  )
}

export function IntakeRunRow({ run, total }: { run: IntakeRun; total: number }): React.JSX.Element {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const chain = run.intake_mode !== 'isolado'
  const ModeIcon = chain ? Link : Unlink
  const position = run.intake_position ?? 0
  return (
    <button
      type="button"
      className="ct-wf-step"
      onClick={() => void navigate(`/workflows/runs/${run.id}`)}
      aria-label={`${position} de ${total}, ${run.workflow_name}, ${chain ? 'em cadeia' : 'isolado'}: ${RUN_STATES[run.status].label}${run.cost_usd ? `, ${formatUsd(run.cost_usd)}` : ''}. Abrir a execução #${run.id}`}
    >
      <span className="ct-wf-step-num" style={{ width: 18 }}>
        {position}
      </span>
      <Tooltip
        title={chain ? 'Em cadeia: recebe a saída do anterior' : 'Isolado: recebe só a tarefa'}
      >
        <span className="ct-wf-step-icon" style={{ color: token.colorTextTertiary }}>
          <ModeIcon {...ICON} />
        </span>
      </Tooltip>
      <Typography.Text className="ct-wf-step-name" ellipsis={{ tooltip: run.workflow_name }}>
        {run.workflow_name}
      </Typography.Text>
      <RunStateChip status={run.status} />
      <span
        className="ct-wf-mono"
        style={{ width: 72, textAlign: 'right', color: token.colorTextSecondary, flex: 'none' }}
      >
        {run.cost_usd ? formatUsd(run.cost_usd) : '—'}
      </span>
      <span
        className="ct-wf-mono"
        style={{ width: 40, textAlign: 'right', color: token.colorPrimary, flex: 'none' }}
      >
        #{run.id}
      </span>
    </button>
  )
}

const taskName = (work: TeamWork, intake: Intake): string | null =>
  work.tasks.find((t) => t.id === intake.task_id)?.name ??
  intake.runs.find((r) => r.task_name)?.task_name ??
  null

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export function TeamQueueTab({
  team,
  members
}: {
  team: Team
  members: Members
}): React.JSX.Element {
  const { token } = theme.useToken()
  const work = useTeamWork(team.id)
  const now = useNow(false)
  const navigate = useNavigate()
  const { message } = App.useApp()
  // shortcut: só as 50 entregas mais novas do time; trocar quando a fila trouxer o nome do projeto
  const {
    deliveries,
    error: deliveriesError,
    reload: reloadDeliveries
  } = useProjectDeliveries(`team:${team.id}`, { team_id: team.id, limit: 50 })
  if (!work) return <Loading />

  const { current, waiting, recent } = queueView(work.intakes)
  const originOf = (intake: Intake): React.JSX.Element | null => {
    const delivery = deliveryOfRun(
      deliveries,
      intake.runs.find((r) => r.delivery_id != null)?.delivery_id ?? null
    )
    return delivery ? (
      <DeliveryOrigin projectId={delivery.project_id} projectName={delivery.project_name} />
    ) : null
  }
  const currentOrigin = current ? originOf(current) : null
  const run = current ? currentRun(current) : null
  const paused =
    current?.state === 'parada'
      ? current.runs.find((r) => r.status === 'pausada' || r.status === 'aguardando')
      : null
  const asking = paused?.status === 'aguardando'
  const StopIcon = asking ? MessageCircleQuestion : CirclePause
  const task = current ? work.tasks.find((t) => t.id === current.task_id) : undefined

  const unqueue = (intake: Intake): Promise<void> =>
    window.api
      .cancelTeamQueue(team.id, intake.task_id)
      .then(() => void message.info('Tarefa fora da fila. Ela continua no time, sem rodar.'))
      .catch((error: unknown) => void message.error(errorMessage(error)))

  return (
    <Flex vertical gap={16}>
      <Typography.Text type="secondary">
        Um recebimento por vez, em ordem de chegada. Você é avisado no fim, em falha e em pausa.
      </Typography.Text>
      {paused && current && (
        <Alert
          type="warning"
          showIcon
          icon={<StopIcon size={16} strokeWidth={1.75} aria-hidden />}
          title={
            <strong>
              Fila parada: a execução #{paused.id} {asking ? 'espera sua resposta' : 'pausou'}.
            </strong>
          }
          description={`${!asking && paused.pause_reason ? `${paused.pause_reason} ` : ''}As próximas esperam você ${asking ? 'responder' : 'decidir'}. A tarefa #${current.task_id} está em Aguardando.`}
          action={
            <Button size="small" onClick={() => void navigate(`/workflows/runs/${paused.id}`)}>
              Resolver
            </Button>
          }
        />
      )}
      {current ? (
        <Card
          size="small"
          title={<CardTitle icon={paused ? StopIcon : CirclePlay}>Agora</CardTitle>}
          extra={
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              recebida às <span className="ct-wf-mono">{receivedAt(current, now)}</span>
            </Typography.Text>
          }
        >
          <Flex vertical gap={10}>
            <Flex align="center" gap={8} style={{ minWidth: 0 }}>
              <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                <TaskLink id={current.task_id} name={taskName(work, current)} strong />
              </div>
              {task ? <StatusChip status={task.status} /> : <TaskQueueChip state={current.state} />}
            </Flex>
            {currentOrigin && <Field label="Origem">{currentOrigin}</Field>}
            <Field label="Membro">
              {paused ? (
                <Typography.Text type="secondary">Ninguém: a execução espera você</Typography.Text>
              ) : (
                <MemberNow run={run} members={members} withDepth />
              )}
            </Field>
            <div
              style={{
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
                padding: 4
              }}
            >
              {current.runs.map((r) => (
                <IntakeRunRow key={r.id} run={r} total={current.runs.length} />
              ))}
            </div>
          </Flex>
        </Card>
      ) : (
        <Card size="small">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <span>
                Nada na fila.
                <br />
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Entregue uma tarefa pelo campo Time dela, ou peça ao Claude Code pelo MCP.
                </Typography.Text>
              </span>
            }
          />
        </Card>
      )}
      {current && (
        <Card
          size="small"
          title={<CardTitle icon={Clock}>Esperando a vez</CardTitle>}
          extra={
            <span className="ct-wf-mono" style={{ color: token.colorTextTertiary }}>
              {waiting.length}
            </span>
          }
        >
          {waiting.length ? (
            <Flex vertical gap={4}>
              {waiting.map((intake) => (
                <Flex
                  key={intake.id}
                  align="center"
                  gap={8}
                  wrap="wrap"
                  style={{ padding: '4px 0' }}
                >
                  <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <TaskLink id={intake.task_id} name={taskName(work, intake)} />
                  </div>
                  {originOf(intake)}
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    recebida às <span className="ct-wf-mono">{receivedAt(intake, now)}</span> ·{' '}
                    {plural(intake.runs.length, 'workflow', 'workflows')}
                  </Typography.Text>
                  <Popconfirm
                    title="Tirar esta tarefa da fila?"
                    description="Ela continua no time, sem rodar. Use Enviar de novo ao time na tarefa para pôr de volta."
                    okText="Tirar da fila"
                    cancelText="Voltar"
                    onConfirm={() => unqueue(intake)}
                  >
                    <Button size="small" icon={<CircleStop {...ICON} />}>
                      Tirar da fila
                    </Button>
                  </Popconfirm>
                </Flex>
              ))}
            </Flex>
          ) : (
            <Typography.Text type="secondary">Ninguém esperando.</Typography.Text>
          )}
        </Card>
      )}
      {deliveriesError ? (
        <LoadErrorAlert
          title="Não deu para carregar os projetos entregues"
          error={deliveriesError}
          onRetry={reloadDeliveries}
        />
      ) : (
        <TeamDeliveriesCard deliveries={deliveries} />
      )}
      {recent.length > 0 && (
        <Card size="small" title={<CardTitle icon={History}>Recebimentos recentes</CardTitle>}>
          <Flex vertical>
            {recent.map((intake, i) => {
              const note = chainNote(intake)
              return (
                <Flex
                  key={intake.id}
                  vertical
                  gap={2}
                  style={{
                    padding: '6px 0',
                    borderBottom:
                      i < recent.length - 1 ? `1px solid ${token.colorBorderSecondary}` : undefined
                  }}
                >
                  <Flex align="center" gap={8} wrap="wrap">
                    <RunStateChip status={intakeOutcome(intake)} />
                    <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                      <TaskLink id={intake.task_id} name={taskName(work, intake)} />
                    </div>
                    <Typography.Text type="secondary" className="ct-wf-mono">
                      {receivedAt(intake, now)} · {intake.runs.length} exec. ·{' '}
                      {formatUsd(intakeCost(intake))}
                    </Typography.Text>
                  </Flex>
                  {note && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {note}
                    </Typography.Text>
                  )}
                </Flex>
              )
            })}
          </Flex>
        </Card>
      )}
    </Flex>
  )
}

function inCourse(intake: Intake | undefined): string | null {
  if (!intake || (intake.state !== 'andando' && intake.state !== 'parada')) return null
  return intakeProgress(intake)
}

const IDLE_TEXT: Record<TaskQueueState, string> = {
  andando: '—',
  espera: 'Esperando a vez',
  parada: 'Esperando você',
  concluida: 'Fila concluída',
  marcada: '—'
}

export function TeamTasksTab({
  team,
  members
}: {
  team: Team
  members: Members
}): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const navigate = useNavigate()
  const { message, modal } = App.useApp()
  const work = useTeamWork(team.id)
  if (!work) return <Loading />

  const latest = latestIntakeByTask(work.intakes)
  const stateOf = (task: Task): TaskQueueState => latest.get(task.id)?.state ?? 'marcada'
  const fail = (error: unknown): void => void message.error(errorMessage(error))

  const removeFromTeam = (task: Task): void =>
    void modal.confirm({
      title: 'Tirar a tarefa do time?',
      width: 460,
      content:
        stateOf(task) === 'andando' || stateOf(task) === 'parada'
          ? 'A fila desta tarefa é cancelada. A execução em andamento termina e fica no histórico.'
          : `Ela sai do time ${team.name}. O status dela volta a ser só seu.`,
      okText: 'Tirar do time',
      cancelText: 'Manter',
      onOk: () =>
        window.api
          .updateTask(task.id, { team_id: null })
          .then(() => void message.info('Tarefa fora do time'))
          .catch(fail)
    })

  const menuFor = (task: Task): MenuProps => {
    const intake = latest.get(task.id)
    const state = stateOf(task)
    const run = intake ? (currentRun(intake) ?? intake.runs[intake.runs.length - 1]) : null
    return {
      items: [
        { key: 'open', icon: <FileText {...ICON} />, label: 'Abrir tarefa' },
        run
          ? { key: 'run', icon: <CirclePlay {...ICON} />, label: `Abrir execução #${run.id}` }
          : null,
        {
          key: 'again',
          icon: <SendHorizontal {...ICON} />,
          label: 'Enviar de novo ao time',
          disabled: state !== 'concluida' && state !== 'marcada'
        },
        state === 'espera'
          ? { key: 'unq', icon: <CircleStop {...ICON} />, label: 'Tirar da fila' }
          : null,
        { type: 'divider' as const },
        { key: 'del', icon: <UserMinus {...ICON} />, label: 'Tirar do time…', danger: true }
      ].filter((item) => item !== null),
      onClick: ({ key, domEvent }) => {
        domEvent.stopPropagation()
        if (key === 'open') void navigate(`/task/${task.id}`)
        if (key === 'run' && run) void navigate(`/workflows/runs/${run.id}`)
        if (key === 'again')
          window.api
            .resendToTeam(task.id)
            .then(() => void message.success(`#${task.id} entrou de novo na fila do time`))
            .catch(fail)
        if (key === 'unq')
          window.api
            .cancelTeamQueue(team.id, task.id)
            .then(() => void message.info('Tarefa fora da fila. Ela continua no time, sem rodar.'))
            .catch(fail)
        if (key === 'del') removeFromTeam(task)
      }
    }
  }

  const nameWidth = screens.xxl ? 340 : screens.xl ? 260 : screens.md ? 320 : 200
  const columns: TableColumnsType<Task> = [
    {
      title: 'Tarefa',
      key: 'name',
      render: (_, task) => (
        <div style={{ maxWidth: nameWidth, minWidth: 0 }}>
          <TaskLink id={task.id} name={task.name} strong />
        </div>
      )
    },
    ...(screens.md
      ? [
          {
            title: 'Status',
            key: 'status',
            width: 132,
            render: (_: unknown, task: Task) => <StatusChip status={task.status} />
          }
        ]
      : []),
    {
      title: 'Fila',
      key: 'queue',
      width: 136,
      render: (_, task) => <TaskQueueChip state={stateOf(task)} />
    },
    ...(screens.xl
      ? [
          {
            title: 'Workflow em curso',
            key: 'current',
            width: 200,
            render: (_: unknown, task: Task) => {
              const intake = latest.get(task.id)
              const text = inCourse(intake)
              return (
                <div style={{ maxWidth: 184, minWidth: 0 }}>
                  {text ? (
                    <Typography.Text ellipsis={{ tooltip: text }} style={{ display: 'block' }}>
                      {text}
                    </Typography.Text>
                  ) : (
                    <Typography.Text type="secondary">{IDLE_TEXT[stateOf(task)]}</Typography.Text>
                  )}
                </div>
              )
            }
          },
          {
            title: 'Membro agora',
            key: 'member',
            width: 180,
            render: (_: unknown, task: Task) => {
              const intake = latest.get(task.id)
              return (
                <div style={{ maxWidth: 164, minWidth: 0 }}>
                  <MemberNow run={intake ? currentRun(intake) : null} members={members} />
                </div>
              )
            }
          }
        ]
      : []),
    {
      title: '',
      key: 'actions',
      width: 48,
      render: (_, task) => (
        <Dropdown menu={menuFor(task)} trigger={['click']} placement="bottomRight">
          <Button
            size="small"
            type="text"
            aria-label={`Mais ações de #${task.id}`}
            icon={<Ellipsis {...ICON} />}
          />
        </Dropdown>
      )
    }
  ]

  return (
    <Flex vertical gap={16}>
      <Flex align="center" gap={8} wrap="wrap">
        <Typography.Text type="secondary" style={{ flex: '1 1 320px', minWidth: 0 }}>
          Tarefas entregues a este time. O status de cada uma muda sozinho pela fila; a ordem de
          execução está na aba Fila.
        </Typography.Text>
        {work.tasks.length > 0 && (
          <Button
            icon={<ListTodo {...ICON} />}
            onClick={() => void navigate(`/?status=all&time=${team.id}`)}
          >
            Ver na lista
          </Button>
        )}
      </Flex>
      {work.tasks.length ? (
        <Card size="small" styles={{ body: { padding: 0 } }}>
          <RowMenuContext.Provider
            value={(key) => {
              const task = work.tasks.find((t) => String(t.id) === key)
              return task ? menuFor(task) : null
            }}
          >
            <Table<Task>
              rowKey="id"
              size="small"
              columns={columns}
              dataSource={work.tasks}
              pagination={false}
              scroll={{ x: 'max-content' }}
              components={{ body: { row: MenuRow } }}
            />
          </RowMenuContext.Provider>
        </Card>
      ) : (
        <Card size="small">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <span>
                Nenhuma tarefa com este time.
                <br />
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Entregue pelo campo Time da tarefa, ao criar, por Enviar ao time… na lista (várias
                  de uma vez) ou pelo Claude Code, via MCP.
                </Typography.Text>
              </span>
            }
          >
            <Button icon={<ListTodo {...ICON} />} onClick={() => void navigate('/')}>
              Ir para Tarefas
            </Button>
          </Empty>
        </Card>
      )}
    </Flex>
  )
}
