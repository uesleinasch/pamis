import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  App,
  Button,
  Checkbox,
  Flex,
  Form,
  Modal,
  Segmented,
  Select,
  Skeleton,
  Tooltip,
  Typography,
  theme
} from 'antd'
import {
  CircleCheck,
  CirclePlay,
  Hourglass,
  Lightbulb,
  Lock,
  Repeat,
  SendHorizontal,
  ShieldAlert,
  TriangleAlert,
  UsersRound,
  Waypoints,
  type LucideIcon
} from 'lucide-react'
import type {
  Project,
  ProjectDelivery,
  ProjectDeliveryPreview,
  ProjectDeliveryTarget
} from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { useLiveLoad } from '@renderer/hooks/useLiveLoad'
import { useTeams } from '@renderer/hooks/useTeams'
import { useWorkflowList } from '@renderer/hooks/useWorkflows'
import { DeliveryBudgetField, DeliveryDirs } from './DeliveryParts'
import { deliveredMessage, modalView } from './projectDelivery'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

type Reason = [LucideIcon, string]
type WaitingReason = ProjectDeliveryPreview['waiting'][number]['reason']
type SkippedReason = ProjectDeliveryPreview['skipped'][number]['reason']

const WAITING: Record<WaitingReason, Reason> = {
  bloqueada: [Lock, 'bloqueada'],
  aguardando: [Hourglass, 'em Aguardando'],
  executando: [CirclePlay, 'em Executando']
}

const SKIPPED: Record<SkippedReason, Reason> = {
  someday: [Lightbulb, 'em Someday'],
  recorrente: [Repeat, 'recorrente'],
  outro_time: [UsersRound, 'de outro time'],
  ja_entregue: [CircleCheck, 'já entregue']
}

function TaskList<R extends string>({
  title,
  hint,
  rows,
  reasons,
  numbered
}: {
  title: string
  hint?: string | null
  rows: { id: number; name: string; reason?: R }[]
  reasons?: Record<R, Reason>
  numbered?: boolean
}): React.JSX.Element | null {
  const { token } = theme.useToken()
  if (!rows.length) return null
  return (
    <section aria-label={title}>
      <h4 className="ct-pkg-sub">
        {title}{' '}
        <span className="ct-wf-mono" style={{ fontWeight: 400, color: token.colorTextTertiary }}>
          {rows.length}
        </span>
      </h4>
      {hint && (
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
          {hint}
        </Typography.Text>
      )}
      <ul className="ct-deliver-list">
        {rows.map((row, i) => {
          const why = reasons && row.reason ? reasons[row.reason] : null
          const Why = why?.[0]
          return (
            <li key={row.id}>
              {numbered && <span className="ct-wf-mono ct-deliver-n">{i + 1}</span>}
              <span className="ct-wf-mono" style={{ color: token.colorTextTertiary, flex: 'none' }}>
                #{row.id}
              </span>
              <span className="ct-ellipsis" style={{ flex: '1 1 0' }} title={row.name}>
                {row.name}
              </span>
              {why && Why && (
                <span className="ct-deliver-why">
                  <Why {...ICON} size={12} />
                  {why[1]}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

interface DeliverProjectModalProps {
  project: Pick<Project, 'id' | 'name' | 'color'> | null
  onClose: () => void
  onDelivered: (delivery: ProjectDelivery) => void
}

export function DeliverProjectModal(props: DeliverProjectModalProps): React.JSX.Element | null {
  const [opened, setOpened] = useState(false)
  if (props.project && !opened) setOpened(true)
  return opened ? <DeliverModal {...props} /> : null
}

function DeliverModal({
  project,
  onClose,
  onDelivered
}: DeliverProjectModalProps): React.JSX.Element {
  const { message } = App.useApp()
  const teams = useTeams(true) ?? []
  const workflows = (useWorkflowList() ?? []).filter((w) => w.by_task)
  const [kind, setKind] = useState<ProjectDeliveryTarget['kind']>('team')
  const [targetId, setTargetId] = useState<number | null>(null)
  const [plan, setPlan] = useState<boolean | null>(null)
  const [budget, setBudget] = useState<number | null>(null)
  const [ack, setAck] = useState(false)
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const sendingRef = useRef(false)
  const open = project !== null
  const projectId = project?.id ?? null

  useEffect(() => {
    if (!open) return
    setKind('team')
    setTargetId(null)
    setPlan(null)
    setBudget(null)
    setAck(false)
    setFailure(null)
  }, [open, projectId])

  const pick = (id: number | null): void => {
    setTargetId(id)
    setPlan(null)
    setAck(false)
    setFailure(null)
  }

  const preview = useLiveLoad(
    projectId === null || targetId === null ? null : `${projectId}:${kind}:${targetId}`,
    () => window.api.previewProjectDelivery(projectId as number, { kind, id: targetId as number }),
    { what: 'as tarefas do projeto', on: {}, firstError: 'state' }
  )
  const data = preview.data ?? null
  const view = modalView(data, plan, ack)
  const ready = data && !data.refusal ? data : null
  const canSend = view.canSend && !sending
  const targetName =
    kind === 'team'
      ? teams.find((t) => t.id === targetId)?.name
      : workflows.find((w) => w.id === targetId)?.name

  const send = async (): Promise<void> => {
    if (!canSend || !ready || projectId === null || targetId === null || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setFailure(null)
    try {
      const delivery = await window.api.startProjectDelivery({
        project_id: projectId,
        target: { kind, id: targetId },
        plan_first: view.planOn,
        budget_usd: budget,
        confirmed_dirs: view.fullAccess ? ready.full_access_dirs : []
      })
      message.success(deliveredMessage({ kind, name: targetName ?? delivery.target.name }))
      onDelivered(delivery)
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  return (
    <Modal
      open={open}
      onCancel={sending ? undefined : onClose}
      title="Entregar projeto"
      width={600}
      style={{ top: 48 }}
      closable={{ disabled: sending }}
      mask={{ closable: !sending }}
      keyboard={!sending}
      destroyOnHidden
      footer={
        <Flex justify="end" gap={8} align="center" wrap="wrap">
          <Button onClick={onClose} disabled={sending}>
            Cancelar
          </Button>
          <Tooltip title="Ctrl+Enter">
            <Button
              type="primary"
              icon={<SendHorizontal {...ICON} />}
              loading={sending}
              disabled={!canSend && !sending}
              onClick={() => void send()}
            >
              {view.button}
            </Button>
          </Tooltip>
        </Flex>
      }
    >
      <div
        className="ct-pkg"
        tabIndex={0}
        role="group"
        aria-label="Entrega do projeto"
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault()
            void send()
          }
        }}
      >
        <Flex align="center" gap={8} style={{ minWidth: 0 }}>
          <span aria-hidden className="ct-dot" style={{ background: project?.color }} />
          <h3 className="ct-pkg-title ct-ellipsis" title={project?.name}>
            {project?.name}
          </h3>
        </Flex>
        <Form layout="vertical" component="div">
          <Form.Item label="Entregar a" style={{ marginBottom: 0 }}>
            <Flex gap={8} wrap="wrap">
              <Segmented<ProjectDeliveryTarget['kind']>
                value={kind}
                disabled={sending}
                aria-label="Tipo de destino"
                onChange={(value) => {
                  setKind(value)
                  pick(null)
                }}
                options={[
                  { value: 'team', label: 'Time', icon: <UsersRound {...ICON} /> },
                  { value: 'workflow', label: 'Workflow', icon: <Waypoints {...ICON} /> }
                ]}
              />
              <Select
                key={kind}
                disabled={sending}
                placeholder={kind === 'team' ? 'Escolha o time' : 'Escolha o workflow'}
                aria-label={kind === 'team' ? 'Time' : 'Workflow'}
                value={targetId ?? undefined}
                onChange={(value: number) => pick(value)}
                showSearch={{ optionFilterProp: 'title' }}
                style={{ flex: '1 1 220px', minWidth: 0 }}
                options={
                  kind === 'team'
                    ? teams.map((t) => ({
                        value: t.id,
                        title: t.name,
                        label: (<TeamLabel team={t} />) as React.ReactNode
                      }))
                    : workflows.map((w) => ({ value: w.id, title: w.name, label: w.name }))
                }
              />
            </Flex>
          </Form.Item>
        </Form>
        {targetId === null && (
          <Typography.Text type="secondary">
            As tarefas rodam uma por vez, na ordem do projeto. Você é avisado no fim, em falha e em
            pausa.
          </Typography.Text>
        )}
        {targetId !== null && !data && !preview.error && (
          <div role="status" aria-busy="true" aria-label="Carregando as tarefas do projeto">
            <Skeleton active title={false} paragraph={{ rows: 5 }} />
          </div>
        )}
        {targetId !== null && !!preview.error && (
          <LoadErrorAlert
            title="Não deu para carregar as tarefas do projeto"
            error={preview.error}
            onRetry={preview.reload}
          />
        )}
        {view.refusal && (
          <Alert
            type="warning"
            showIcon
            icon={<TriangleAlert size={16} strokeWidth={1.75} aria-hidden />}
            title="Este projeto não pode ser entregue agora"
            styles={{ section: { minWidth: 0 } }}
            description={<span style={{ overflowWrap: 'anywhere' }}>{view.refusal}</span>}
          />
        )}
        {ready && (
          <>
            <strong role="status">{view.summary}</strong>
            {failure && (
              <Alert
                type="error"
                showIcon
                role="alert"
                title="Não deu para entregar o projeto"
                description={<span style={{ overflowWrap: 'anywhere' }}>{failure}</span>}
              />
            )}
            <div>
              <Checkbox
                checked={view.planOn}
                disabled={sending}
                onChange={(e) => setPlan(e.target.checked)}
              >
                Planejar antes
              </Checkbox>
              <Typography.Text
                type="secondary"
                style={{
                  fontSize: 12,
                  display: 'block',
                  paddingInlineStart: 24,
                  overflowWrap: 'anywhere'
                }}
              >
                Primeiro roda a tarefa “Planejar o projeto {project?.name}”, que cria as tarefas que
                faltam. Elas entram nesta entrega.
              </Typography.Text>
            </div>
            {view.nothing && (
              <Alert
                type="info"
                showIcon
                title="Nenhuma tarefa pode entrar"
                description="Ligue Planejar antes ou crie tarefas em Próximas."
              />
            )}
            <DeliveryBudgetField value={budget} onChange={setBudget} disabled={sending} />
            {view.fullAccess && (
              <Alert
                type="warning"
                showIcon
                icon={<ShieldAlert size={16} strokeWidth={1.75} aria-hidden />}
                title="Acesso total à máquina"
                styles={{ section: { minWidth: 0 } }}
                description={
                  <Flex vertical gap={8}>
                    <span>
                      O agente pode alterar e apagar arquivos e rodar comandos, sem perguntar. As
                      perguntas Confirmar são respondidas Sim sozinhas; comando destrutivo fora da
                      pasta e perguntas de texto ainda esperam você. As tarefas rodam nestas pastas:
                    </span>
                    <DeliveryDirs dirs={ready.full_access_dirs} />
                    <Checkbox
                      checked={ack}
                      disabled={sending}
                      onChange={(e) => setAck(e.target.checked)}
                    >
                      Entendo e quero entregar com acesso total
                    </Checkbox>
                  </Flex>
                }
              />
            )}
            <section>
              <h4 className="ct-pkg-sub">
                {ready.workflows.length === 1
                  ? 'Cada tarefa roda este workflow'
                  : 'Cada tarefa roda estes workflows, um por vez'}
              </h4>
              <ol style={{ margin: '4px 0 0', paddingInlineStart: 20, fontSize: 13 }}>
                {ready.workflows.map((w) => (
                  <li key={w.id}>
                    <Typography.Text ellipsis={{ tooltip: w.name }} style={{ maxWidth: '100%' }}>
                      {w.name}
                    </Typography.Text>
                  </li>
                ))}
              </ol>
            </section>
            <TaskList
              title="Entram, nesta ordem"
              numbered
              rows={ready.tasks}
              hint={
                view.overLimit ? 'Cada entrega roda até 50 tarefas. Depois disso ela pausa.' : null
              }
            />
            <TaskList
              title="Esperam ser liberadas"
              rows={ready.waiting}
              reasons={WAITING}
              hint="A entrega espera por elas depois de rodar as outras."
            />
            <TaskList title="Ficam de fora" rows={ready.skipped} reasons={SKIPPED} />
          </>
        )}
      </div>
    </Modal>
  )
}
