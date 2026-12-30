import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, App, Button, Flex, Popconfirm, Select, Tooltip, Typography, theme } from 'antd'
import {
  CirclePause,
  CircleStop,
  Info,
  Lock,
  MessageCircleQuestion,
  SendHorizontal,
  UsersRound
} from 'lucide-react'
import type { Task, TeamEntryWorkflow } from '@shared/types'
import { BLOCKED_FOR_TEAM } from '@shared/teamTree'
import { StatusChip } from '@renderer/components/chips/StatusChip'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { SectionCard } from '@renderer/components/shell/SectionCard'
import { Field } from '@renderer/components/shell/SectionHeader'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { useTeams } from '@renderer/hooks/useTeams'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { IntakeRunRow, MemberNow } from '@renderer/components/teams/TeamWorkTabs'
import {
  TASK_TEAM_ANCHOR,
  currentRun,
  intakeProgress,
  isActiveIntake
} from '@renderer/components/teams/teamWork'
import { isTeamConfirmed, markTeamConfirmed } from '@renderer/components/teams/teamIntakeConfirm'
import type { TaskTeam } from '@renderer/components/teams/useTaskTeam'
import { plural } from './bulkActionText'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export function EntryList({ entries }: { entries: TeamEntryWorkflow[] }): React.JSX.Element {
  return (
    <ol style={{ margin: 0, paddingInlineStart: 20, fontSize: 13 }}>
      {entries.map((entry) => (
        <li key={entry.id}>
          <span style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
            <Typography.Text ellipsis={{ tooltip: entry.workflow_name }} style={{ minWidth: 0 }}>
              {entry.workflow_name}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12, flex: 'none' }}>
              · {entry.mode === 'isolado' ? 'isolado' : 'em cadeia'}
            </Typography.Text>
          </span>
        </li>
      ))}
    </ol>
  )
}

export function NewTaskTeamPreview({
  entries
}: {
  entries: TeamEntryWorkflow[] | null
}): React.JSX.Element | null {
  const { token } = theme.useToken()
  if (!entries) return null
  return (
    <Flex
      vertical
      gap={4}
      style={{
        marginTop: 12,
        padding: '8px 12px',
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadius
      }}
    >
      {entries.length ? (
        <>
          <Typography.Text style={{ fontSize: 13 }}>
            Ao criar, o time roda {plural(entries.length, 'workflow', 'workflows')} com esta tarefa,
            um por vez:
          </Typography.Text>
          <EntryList entries={entries} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Enquanto a fila dela anda, a tarefa fica em Executando. Escolher o time aqui já é a
            confirmação.
          </Typography.Text>
        </>
      ) : (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          O time não tem workflow de entrada: a tarefa fica só marcada nele.
        </Typography.Text>
      )}
    </Flex>
  )
}

export function TaskTeamSection({
  task,
  team,
  error,
  onRetry,
  refreshTask
}: {
  task: Task
  team: TaskTeam | null
  error?: unknown
  onRetry?: () => void
  refreshTask: () => Promise<void>
}): React.JSX.Element {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const { message, modal } = App.useApp()
  const teams = useTeams(true) ?? []
  const [refused, setRefused] = useState(false)
  const teamId = task.team_id ?? null

  useEffect(() => {
    if (!task.is_blocked) setRefused(false)
  }, [task.is_blocked])

  const intake = team?.intake ?? null
  const active = !!intake && isActiveIntake(intake)
  const waiting = intake ? intake.runs.filter((r) => r.status === 'fila').length : 0
  const run = intake ? currentRun(intake) : null
  const paused = intake?.runs.find((r) => r.status === 'pausada' || r.status === 'aguardando')
  const asking = paused?.status === 'aguardando'
  const nameOf = (id: number): string => teams.find((t) => t.id === id)?.name ?? `#${id}`
  const fail = (error: unknown): void => void message.error(errorMessage(error))

  const apply = async (next: number | null): Promise<void> => {
    try {
      await window.api.updateTask(task.id, { team_id: next })
      await refreshTask()
    } catch (error) {
      if (errorMessage(error) === BLOCKED_FOR_TEAM) setRefused(true)
      else fail(error)
      return
    }
    if (next === null)
      return void message.info('Tarefa fora do time. O status dela volta a ser só seu.')
    markTeamConfirmed(next)
    const entries = await window.api.teamIntakePreview(next).catch(() => [])
    message.success(
      entries.length
        ? `Entregue ao time ${nameOf(next)}: ${plural(entries.length, 'workflow', 'workflows')} na fila.`
        : `Tarefa marcada no time ${nameOf(next)}. O time não tem workflow de entrada.`
    )
  }

  const confirmFirst = async (next: number | null): Promise<void> => {
    if (next === null || isTeamConfirmed(next)) return apply(next)
    const entries = await window.api.teamIntakePreview(next).catch(() => [])
    if (!entries.length) return apply(next)
    modal.confirm({
      title: `Entregar a tarefa ao time ${nameOf(next)}?`,
      icon: (
        <UsersRound
          size={22}
          strokeWidth={1.75}
          aria-hidden
          color={token.colorPrimary}
          style={{ marginInlineEnd: 12 }}
        />
      ),
      width: 480,
      content: (
        <Flex vertical gap={8}>
          <span>Ao receber, o time roda estes workflows, um por vez:</span>
          <EntryList entries={entries} />
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            Enquanto a fila anda, a tarefa fica em Executando; pausada, em Aguardando; ao fim, volta
            para Próximas para você revisar. Só perguntamos na primeira vez com este time.
          </Typography.Text>
        </Flex>
      ),
      okText: 'Entregar ao time',
      cancelText: 'Cancelar',
      onOk: () => apply(next)
    })
  }

  const change = (value?: number): void => {
    const next = value ?? null
    if (next === teamId) return
    if (next !== null && task.is_blocked) return setRefused(true)
    setRefused(false)
    if (!team || !active) return void confirmFirst(next)
    const running = run && run.status !== 'fila' ? run : null
    modal.confirm({
      title: next ? 'Trocar o time da tarefa?' : 'Tirar a tarefa do time?',
      width: 460,
      content: [
        `A fila desta tarefa no time ${team.state.team_name} é cancelada (${plural(waiting, 'execução esperando', 'execuções esperando')}).`,
        running && `A execução #${running.id}, em andamento, termina e fica no histórico.`,
        next && `Depois a tarefa entra na fila do time ${nameOf(next)}.`
      ]
        .filter(Boolean)
        .join(' '),
      okText: next ? 'Trocar de time' : 'Tirar do time',
      cancelText: 'Manter',
      onOk: () => confirmFirst(next)
    })
  }

  const resend = (): void =>
    void window.api
      .resendToTeam(task.id)
      .then(() => void message.success(`Enviada de novo ao time ${team?.state.team_name}.`))
      .catch(fail)

  const cancelQueue = (): Promise<void> =>
    window.api
      .cancelTeamQueue(teamId as number, task.id)
      .then(
        () =>
          void message.info(
            'Fila cancelada. A tarefa volta para Próximas quando a execução em curso terminar.'
          )
      )
      .catch(fail)

  const secondary = (text: string): React.JSX.Element => (
    <Typography.Text type="secondary">{text}</Typography.Text>
  )

  const body = (): React.ReactNode => {
    if (teamId === null)
      return (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Entregue a tarefa a um time: os workflows de entrada dele rodam em fila, com esta tarefa
          como entrada.
        </Typography.Text>
      )
    if (!team)
      return error && onRetry ? (
        <LoadErrorAlert
          title="Não deu para carregar o time da tarefa"
          error={error}
          onRetry={onRetry}
        />
      ) : null
    if (!team.entries.length && !intake)
      return (
        <Alert
          type="info"
          showIcon
          title="O time não tem workflow de entrada"
          description="A tarefa fica só marcada no time. Escolha os workflows na aba Entrada do time."
          action={
            <Button size="small" onClick={() => void navigate(`/teams/${teamId}?tab=entrada`)}>
              Abrir
            </Button>
          }
        />
      )
    return (
      <Flex vertical gap={10}>
        <Field label="Status">
          <Flex align="center" gap={6} wrap="wrap">
            <StatusChip status={task.status} />
            <Tooltip title="Fila andando = Executando · execução pausada = Aguardando · tudo concluído = Próximas, para você revisar">
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                <Info {...ICON} style={{ verticalAlign: -2 }} /> muda sozinho pela fila
              </Typography.Text>
            </Tooltip>
          </Flex>
        </Field>
        <Field label="Em curso">
          {intake
            ? (() => {
                const progress = intakeProgress(intake)
                return progress ? (
                  <Typography.Text ellipsis={{ tooltip: progress }} style={{ display: 'block' }}>
                    {progress}
                  </Typography.Text>
                ) : (
                  secondary(intake.state === 'marcada' ? 'Fila cancelada' : 'Fila concluída')
                )
              })()
            : secondary('Ainda não recebida: use Enviar de novo ao time')}
        </Field>
        <Field label="Membro">
          {run?.status === 'rodando' ? (
            <MemberNow run={run} members={team.members} withDepth />
          ) : (
            secondary(
              run?.status === 'pausada' || run?.status === 'aguardando'
                ? 'Ninguém: a execução espera você'
                : run
                  ? 'Esperando a vez'
                  : '—'
            )
          )}
        </Field>
        {paused && (
          <Alert
            type="warning"
            showIcon
            icon={asking ? <MessageCircleQuestion {...ICON} /> : <CirclePause {...ICON} />}
            title={
              asking
                ? 'A execução espera sua resposta e a fila parou.'
                : 'A execução pausou e a fila parou.'
            }
            description={asking ? undefined : (paused.pause_reason ?? undefined)}
            action={
              <Button size="small" onClick={() => void navigate(`/workflows/runs/${paused.id}`)}>
                Ver
              </Button>
            }
          />
        )}
        {intake && (
          <div
            style={{
              border: `1px solid ${token.colorBorderSecondary}`,
              borderRadius: token.borderRadius,
              padding: 4
            }}
          >
            {intake.runs.map((r) => (
              <IntakeRunRow key={r.id} run={r} total={intake.runs.length} />
            ))}
          </div>
        )}
        <Flex gap={8} wrap="wrap">
          <Tooltip
            title={
              !team.entries.length
                ? 'O time não tem workflow de entrada ligado'
                : task.is_blocked
                  ? 'Tarefa bloqueada por dependências: conclua-as antes de enviar ao time'
                  : active
                    ? 'A fila desta tarefa ainda anda: o novo recebimento entra depois dela'
                    : 'Roda de novo os workflows de entrada, na mesma ordem'
            }
          >
            <Button
              icon={<SendHorizontal {...ICON} />}
              disabled={!team.entries.length || !!task.is_blocked}
              onClick={resend}
            >
              Enviar de novo ao time
            </Button>
          </Tooltip>
          {active && (
            <Popconfirm
              title="Cancelar a fila desta tarefa?"
              description={`Cancela ${plural(waiting, 'execução que espera', 'execuções que esperam')}. A que está rodando termina.`}
              okText="Cancelar fila"
              cancelText="Voltar"
              disabled={!waiting}
              onConfirm={cancelQueue}
            >
              <Tooltip
                title={waiting ? undefined : 'Nada esperando a vez: a execução em curso termina'}
              >
                <Button icon={<CircleStop {...ICON} />} disabled={!waiting}>
                  Cancelar fila
                </Button>
              </Tooltip>
            </Popconfirm>
          )}
          <Button
            type="text"
            icon={<UsersRound {...ICON} />}
            onClick={() => void navigate(`/teams/${teamId}?tab=fila`)}
          >
            Abrir time
          </Button>
        </Flex>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Cada execução deixa uma entrada no Histórico da tarefa, com resultado, custo e link.
        </Typography.Text>
      </Flex>
    )
  }

  return (
    <div id={TASK_TEAM_ANCHOR}>
      <SectionCard icon={UsersRound} title="Time">
        <Field label="Time">
          <Select<number>
            allowClear
            showSearch={{ optionFilterProp: 'title' }}
            placeholder="Sem time"
            aria-label="Time da tarefa"
            value={teamId ?? undefined}
            onChange={change}
            style={{ width: '100%' }}
            options={teams.map((t) => ({
              value: t.id,
              title: t.name,
              label: <TeamLabel team={t} />
            }))}
          />
        </Field>
        {refused && (
          <Alert
            type="warning"
            showIcon
            icon={<Lock {...ICON} />}
            title={BLOCKED_FOR_TEAM}
            description="Conclua as dependências em Relações e escolha o time de novo."
            closable={{ onClose: () => setRefused(false) }}
          />
        )}
        {body()}
      </SectionCard>
    </div>
  )
}
