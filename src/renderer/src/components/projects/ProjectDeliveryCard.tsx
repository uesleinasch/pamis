import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert,
  App,
  Button,
  Checkbox,
  Flex,
  Progress,
  Skeleton,
  Tooltip,
  Typography,
  theme
} from 'antd'
import {
  CirclePause,
  CirclePlay,
  CircleStop,
  Gauge,
  Hourglass,
  MessageCircleQuestion,
  RotateCcw,
  SendHorizontal,
  ShieldAlert,
  SkipForward,
  Waypoints
} from 'lucide-react'
import type { Project, ProjectDelivery, ProjectDeliveryTask } from '@shared/types'
import { parseSqlTime } from '@shared/healthLimits'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { SectionCard } from '@renderer/components/shell/SectionCard'
import { Field } from '@renderer/components/shell/SectionHeader'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { RunStateChip } from '@renderer/components/workflow/RunStateChip'
import type { ProjectDeliveryState } from '@renderer/hooks/useProjectDelivery'
import { useTeams } from '@renderer/hooks/useTeams'
import {
  DeliveryBudgetField,
  DeliveryDirs,
  DeliveryResultChip,
  DeliveryStateChip
} from './DeliveryParts'
import {
  DELIVERY_ANCHOR,
  DELIVERY_RECENT_ROWS,
  DELIVERY_STUCK_ID,
  budgetIsLow,
  cardView,
  resumeOptions,
  retryStarted,
  spendView,
  stopWarning,
  type DeliveryAlert
} from './projectDelivery'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const ALERT_ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const WRAP = { overflowWrap: 'anywhere' } as const

const pad = (n: number): string => String(n).padStart(2, '0')

function endedAt(value: string): string {
  const at = parseSqlTime(value)
  return `${pad(at.getDate())}/${pad(at.getMonth() + 1)} ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

function useGo(): (to: string) => { href: string; onClick: (e: React.MouseEvent) => void } {
  const navigate = useNavigate()
  return (to) => ({
    href: `#${to}`,
    onClick: (e) => {
      e.preventDefault()
      void navigate(to)
    }
  })
}

function TaskName({
  task,
  strong
}: {
  task: ProjectDeliveryTask
  strong?: boolean
}): React.JSX.Element {
  const { token } = theme.useToken()
  const go = useGo()
  if (task.task_id === null)
    return (
      <span
        className="ct-ellipsis"
        style={{ display: 'block' }}
        title={`${task.task_name} (tarefa excluída)`}
      >
        {task.task_name}{' '}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          (excluída)
        </Typography.Text>
      </span>
    )
  return (
    <Typography.Link
      ellipsis
      title={`#${task.task_id} ${task.task_name}`}
      {...go(`/task/${task.task_id}`)}
      style={{
        display: 'block',
        minWidth: 0,
        color: token.colorText,
        fontWeight: strong ? 500 : undefined
      }}
    >
      <span
        className="ct-wf-mono"
        style={{ color: token.colorTextTertiary, fontSize: 'inherit', fontWeight: 400 }}
      >
        #{task.task_id}
      </span>{' '}
      {task.task_name}
    </Typography.Link>
  )
}

function TriedRow({ task }: { task: ProjectDeliveryTask }): React.JSX.Element {
  const go = useGo()
  return (
    <li className="ct-deliver-row">
      <span className="ct-deliver-name">
        <TaskName task={task} />
      </span>
      <DeliveryResultChip result={task.result} />
      {task.run_id !== null ? (
        <Typography.Link
          className="ct-wf-mono"
          aria-label={`Abrir execução #${task.run_id}`}
          {...go(`/workflows/runs/${task.run_id}`)}
        >
          #{task.run_id}
        </Typography.Link>
      ) : (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          sem execução
        </Typography.Text>
      )}
    </li>
  )
}

function AlertBox({
  alert,
  ack,
  onAck
}: {
  alert: DeliveryAlert
  ack: boolean
  onAck: (value: boolean) => void
}): React.JSX.Element {
  const go = useGo()
  const section = { section: { minWidth: 0, ...WRAP } }
  if (alert.kind === 'execucao') {
    const Icon = alert.action === 'Responder' ? MessageCircleQuestion : CirclePause
    return (
      <Alert
        type="warning"
        showIcon
        icon={<Icon {...ALERT_ICON} />}
        title={alert.title}
        styles={section}
        description={
          <Button size="small" {...go(`/workflows/runs/${alert.runId}`)}>
            {alert.action}
          </Button>
        }
      />
    )
  }
  if (alert.kind === 'pasta' || alert.kind === 'falha') {
    const failed = alert.kind === 'falha'
    return (
      <Alert
        type={failed ? 'error' : 'warning'}
        showIcon
        icon={failed ? undefined : <ShieldAlert {...ALERT_ICON} />}
        title={alert.title}
        styles={section}
        description={
          alert.dirs.length === 0 ? (
            alert.text
          ) : (
            <Flex vertical gap={8}>
              {alert.text && <span>{alert.text}</span>}
              <span>
                O agente pode alterar e apagar arquivos e rodar comandos, sem perguntar.{' '}
                {alert.dirsLabel}
              </span>
              <DeliveryDirs dirs={alert.dirs} />
              <Checkbox checked={ack} onChange={(e) => onAck(e.target.checked)}>
                Entendo e quero continuar com acesso total
              </Checkbox>
            </Flex>
          )
        }
      />
    )
  }
  return (
    <Alert
      type={alert.kind === 'aguardando' ? 'info' : 'warning'}
      showIcon
      icon={
        alert.kind === 'aguardando' ? (
          <Hourglass {...ALERT_ICON} />
        ) : (
          <CirclePause {...ALERT_ICON} />
        )
      }
      title={alert.title}
      description={alert.text}
      styles={section}
    />
  )
}

type Busy = 'pausar' | 'continuar' | 'repetir' | 'pular' | null

function DeliveryBody({
  project,
  delivery,
  state,
  blocked,
  onDeliver
}: {
  project: Pick<Project, 'id' | 'name' | 'status'>
  delivery: ProjectDelivery
  state: ProjectDeliveryState
  blocked: string | null
  onDeliver: () => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const { message, modal } = App.useApp()
  const go = useGo()
  const teams = useTeams(true)
  const [all, setAll] = useState(false)
  const [draft, setDraft] = useState<number | null | undefined>(undefined)
  const [ack, setAck] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const busyRef = useRef(false)
  const dirsKey = delivery.pending_dirs.join('\n')

  useEffect(() => {
    setDraft(undefined)
    setAck(false)
    setRefused(null)
  }, [delivery.id, delivery.status, delivery.pause_kind, dirsKey])

  const view = cardView(
    delivery,
    state.runStatus,
    { budget: draft, ack },
    project.status === 'active'
  )
  const budget = draft === undefined ? delivery.budget_usd : draft
  const spend = spendView(delivery)
  const { current, tried } = view
  const last = delivery.tasks.at(-1)
  const lastRef = last?.task_id != null ? `#${last.task_id}` : 'A tarefa'

  const act = async (
    kind: Exclude<Busy, null>,
    call: () => Promise<ProjectDelivery>,
    done: (result: ProjectDelivery) => void,
    keepError = false
  ): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(kind)
    setRefused(null)
    try {
      done(await call())
      state.reload()
    } catch (error) {
      if (keepError) setRefused(errorMessage(error))
      else void message.error(errorMessage(error))
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }

  const stop = (): void =>
    void modal.confirm({
      title: `Encerrar a entrega do projeto ${project.name}?`,
      width: 460,
      focusable: { autoFocusButton: 'cancel' },
      content: stopWarning(delivery, state.runStatus),
      okText: 'Encerrar entrega',
      okButtonProps: { danger: true },
      cancelText: 'Voltar',
      onOk: () =>
        window.api
          .stopProjectDelivery(delivery.id)
          .then(() => {
            void message.info('Entrega encerrada')
            state.reload()
          })
          .catch((error: unknown) => void message.error(errorMessage(error)))
    })

  const deliver = (
    <Tooltip title={blocked}>
      <Button icon={<SendHorizontal {...ICON} />} disabled={!!blocked} onClick={onDeliver}>
        Entregar projeto
      </Button>
    </Tooltip>
  )

  const team =
    delivery.target.kind === 'team'
      ? (teams?.find((t) => t.id === delivery.target.id) ?? {
          name: delivery.target.name,
          color: null
        })
      : null

  return (
    <div className="ct-deliver-cols">
      <Flex vertical gap={12} style={{ minWidth: 0 }}>
        <Field label="Entregue a">
          <Typography.Link
            {...go(
              team ? `/teams/${delivery.target.id}?tab=fila` : `/workflows/${delivery.target.id}`
            )}
            style={{ display: 'flex', minWidth: 0, color: token.colorText }}
          >
            {team ? (
              <TeamLabel team={team} />
            ) : (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <Waypoints {...ICON} style={{ flex: 'none' }} />
                <span className="ct-ellipsis" title={delivery.target.name}>
                  {delivery.target.name}
                </span>
              </span>
            )}
          </Typography.Link>
        </Field>
        {view.alert && <AlertBox alert={view.alert} ack={ack} onAck={setAck} />}
        {refused && (
          <Alert
            type="error"
            showIcon
            role="alert"
            title="Não deu para tentar de novo"
            description={refused}
            styles={{ section: { minWidth: 0, ...WRAP } }}
          />
        )}
        {current && (
          <Field label={view.currentLabel} align="start">
            <Flex vertical gap={4} align="flex-start" style={{ minWidth: 0 }}>
              <div style={{ minWidth: 0, maxWidth: '100%' }}>
                <TaskName task={current} strong />
              </div>
              <Flex gap={8} align="center" wrap="wrap">
                <RunStateChip status={view.runState} />
                {current.run_id !== null && (
                  <Typography.Link {...go(`/workflows/runs/${current.run_id}`)}>
                    Abrir execução{' '}
                    <span className="ct-wf-mono" style={{ fontSize: 'inherit' }}>
                      #{current.run_id}
                    </span>
                  </Typography.Link>
                )}
              </Flex>
            </Flex>
          </Field>
        )}
        <div>
          <Flex
            justify="space-between"
            gap={8}
            wrap="wrap"
            style={{ fontSize: 12, color: token.colorTextSecondary }}
          >
            <span>
              <span className="ct-wf-mono">{view.done}</span> {view.done === 1 ? 'feita' : 'feitas'}
            </span>
            <span>
              <span className="ct-wf-mono">{delivery.remaining}</span>{' '}
              {delivery.remaining === 1 ? 'restante' : 'restantes'}
            </span>
          </Flex>
          <Progress
            percent={view.percent}
            showInfo={false}
            size="small"
            status="normal"
            style={{ margin: 0 }}
            aria-label={`${view.done} feitas, ${delivery.remaining} restantes`}
          />
        </div>
        <Field label="Gasto">
          <span
            className="ct-wf-mono"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 13,
              color: spend.near ? token.colorWarning : undefined
            }}
          >
            {spend.near && <Gauge {...ICON} />}
            {spend.text}
          </span>
          {spend.noBudget && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {' '}
              sem teto
            </Typography.Text>
          )}
        </Field>
        {view.endedLabel && delivery.ended_at && (
          <Field label={view.endedLabel}>
            <span className="ct-wf-mono" style={{ fontSize: 13 }}>
              {endedAt(delivery.ended_at)}
            </span>
          </Field>
        )}
        {view.note && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {view.note}
          </Typography.Text>
        )}
        {view.showBudget && (
          <DeliveryBudgetField
            value={budget}
            onChange={setDraft}
            invalid={draft !== undefined && budgetIsLow(delivery, budget)}
          />
        )}
        <Flex gap={8} wrap="wrap">
          {view.actions.includes('repetir') && (
            <Tooltip title={view.stuck}>
              <Button
                icon={<RotateCcw {...ICON} />}
                loading={busy === 'repetir'}
                disabled={!!view.stuck || (busy !== null && busy !== 'repetir')}
                onClick={() =>
                  void act(
                    'repetir',
                    () =>
                      window.api.resumeProjectDelivery(
                        delivery.id,
                        'repetir',
                        resumeOptions(delivery, budget, ack)
                      ),
                    (result) => {
                      if (retryStarted(result)) void message.success(`${lastRef} vai rodar de novo`)
                    },
                    true
                  )
                }
              >
                Tentar de novo
              </Button>
            </Tooltip>
          )}
          {view.actions.includes('pular') && (
            <Button
              icon={<SkipForward {...ICON} />}
              loading={busy === 'pular'}
              disabled={busy !== null && busy !== 'pular'}
              onClick={() =>
                void act(
                  'pular',
                  () => window.api.resumeProjectDelivery(delivery.id, 'pular'),
                  () => void message.info(`${lastRef} pulada. Ela fica no projeto, como está.`)
                )
              }
            >
              Pular
            </Button>
          )}
          {view.actions.includes('continuar') && (
            <Tooltip title={view.stuck}>
              <Button
                icon={<CirclePlay {...ICON} />}
                loading={busy === 'continuar'}
                disabled={!!view.stuck}
                onClick={() =>
                  void act(
                    'continuar',
                    () =>
                      window.api.resumeProjectDelivery(
                        delivery.id,
                        'continuar',
                        resumeOptions(delivery, budget, ack)
                      ),
                    () => void message.success('A entrega continua')
                  )
                }
              >
                Continuar
              </Button>
            </Tooltip>
          )}
          {view.actions.includes('pausar') && (
            <Button
              icon={<CirclePause {...ICON} />}
              loading={busy === 'pausar'}
              onClick={() =>
                void act(
                  'pausar',
                  () => window.api.pauseProjectDelivery(delivery.id),
                  () =>
                    void message.info(
                      current ? 'Entrega pausada. A tarefa em curso termina.' : 'Entrega pausada'
                    )
                )
              }
            >
              Pausar
            </Button>
          )}
          {view.actions.includes('encerrar') && (
            <Button icon={<CircleStop {...ICON} />} disabled={busy !== null} onClick={stop}>
              Encerrar…
            </Button>
          )}
          {view.actions.includes('entregar') && deliver}
        </Flex>
        {view.stuck && (
          <Typography.Text id={DELIVERY_STUCK_ID} type="secondary" style={{ fontSize: 12 }}>
            {view.stuck}
          </Typography.Text>
        )}
        {!view.open && blocked && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {blocked}
          </Typography.Text>
        )}
      </Flex>
      {tried.length > 0 && (
        <section style={{ minWidth: 0 }} aria-label="Tarefas que já rodaram">
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Tarefas que já rodaram
          </Typography.Text>
          <ul className="ct-deliver-rows">
            {(all ? tried : tried.slice(0, DELIVERY_RECENT_ROWS)).map((task, i) => (
              <TriedRow key={i} task={task} />
            ))}
          </ul>
          {tried.length > DELIVERY_RECENT_ROWS && (
            <Button
              type="link"
              size="small"
              style={{ padding: 0 }}
              aria-expanded={all}
              onClick={() => setAll(!all)}
            >
              {all ? 'Mostrar só as últimas' : `Mostrar todas (${tried.length})`}
            </Button>
          )}
        </section>
      )}
    </div>
  )
}

export function ProjectDeliveryCard({
  project,
  state,
  blocked,
  onDeliver
}: {
  project: Pick<Project, 'id' | 'name' | 'status'>
  state: ProjectDeliveryState
  blocked: string | null
  onDeliver: () => void
}): React.JSX.Element {
  const { delivery, error, reload } = state
  return (
    <div id={DELIVERY_ANCHOR} tabIndex={-1} className="ct-deliver-card">
      <SectionCard
        icon={SendHorizontal}
        title="Entrega"
        extra={
          <span role="status">{delivery && <DeliveryStateChip status={delivery.status} />}</span>
        }
      >
        {error ? (
          <LoadErrorAlert title="Não deu para carregar a entrega" error={error} onRetry={reload} />
        ) : delivery === undefined ? (
          <div role="status" aria-busy="true" aria-label="Carregando a entrega">
            <Skeleton active title={false} paragraph={{ rows: 3 }} />
          </div>
        ) : delivery === null ? (
          <Flex vertical gap={8} align="flex-start">
            <Typography.Text type="secondary">
              Entregue o projeto a um time ou a um workflow. As tarefas rodam sozinhas, uma por vez.
            </Typography.Text>
            <Tooltip title={blocked}>
              <Button icon={<SendHorizontal {...ICON} />} disabled={!!blocked} onClick={onDeliver}>
                Entregar projeto
              </Button>
            </Tooltip>
            {blocked && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {blocked}
              </Typography.Text>
            )}
          </Flex>
        ) : (
          <DeliveryBody
            project={project}
            delivery={delivery}
            state={state}
            blocked={blocked}
            onDeliver={onDeliver}
          />
        )}
      </SectionCard>
    </div>
  )
}
