import { useEffect, useRef, useState } from 'react'
import { Alert, App, Button, Flex, Form, Modal, Select, Tooltip, Typography, theme } from 'antd'
import { Lock, SendHorizontal } from 'lucide-react'
import type { Task, TeamSummary } from '@shared/types'
import { BLOCKED_FOR_TEAM } from '@shared/teamTree'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { useLiveLoad } from '@renderer/hooks/useLiveLoad'
import { markTeamConfirmed } from '@renderer/components/teams/teamIntakeConfirm'
import { EntryList } from './TaskTeamSection'
import { plural } from './bulkActionText'
import { planTeamSend, teamSendSummary } from './teamSend'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export function SendToTeamModal({
  ids,
  taskById,
  teams,
  onClose,
  onSent
}: {
  ids: number[] | null
  taskById: (id: number) => Task | undefined
  teams: TeamSummary[]
  onClose: () => void
  onSent: () => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const [teamId, setTeamId] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const open = ids !== null

  useEffect(() => {
    if (open) setTeamId(null)
  }, [open])

  const preview = useLiveLoad(
    teamId === null ? null : String(teamId),
    async () => {
      const id = teamId as number
      const [entries, counts] = await Promise.all([
        window.api.teamIntakePreview(id),
        window.api.teamQueueCounts()
      ])
      const count = counts.find((c) => c.team_id === id)
      return { entries, busy: !!count && count.working_tasks + count.waiting_tasks > 0 }
    },
    { what: 'a entrada do time', on: {}, firstError: 'state' }
  )
  const entries = preview.data?.entries ?? null
  const busy = preview.data?.busy ?? false

  const team = teams.find((t) => t.id === teamId) ?? null
  const list = (ids ?? []).map(taskById).filter((t): t is Task => !!t)
  const plan = planTeamSend(list, teamId)
  const fresh = plan.fresh.length
  const ok = !!team && fresh > 0 && entries !== null && !sending
  const mono = { fontFamily: token.fontFamilyCode, fontVariantNumeric: 'tabular-nums' }
  const n = (value: number): React.JSX.Element => <span style={mono}>{value}</span>
  const secondary = (text: React.ReactNode, style?: React.CSSProperties): React.JSX.Element => (
    <Typography.Text type="secondary" style={{ fontSize: 12, ...style }}>
      {text}
    </Typography.Text>
  )
  const teamName = (id: number): string => teams.find((t) => t.id === id)?.name ?? `#${id}`

  const send = async (): Promise<void> => {
    if (!ok || !team || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    const refused: number[] = []
    let sent = 0
    let failure: string | null = null
    for (const task of plan.fresh) {
      try {
        await window.api.updateTask(task.id, { team_id: team.id })
        sent++
      } catch (error) {
        if (errorMessage(error) === BLOCKED_FOR_TEAM) refused.push(task.id)
        else {
          failure = errorMessage(error)
          break
        }
      }
    }
    refused.push(...plan.blocked.map((t) => t.id))
    if (sent) markTeamConfirmed(team.id)
    const { success, warning } = teamSendSummary(team.name, sent, refused, entries.length > 0)
    if (success) message.success(success)
    if (warning) message.warning(warning)
    if (failure) message.error(failure)
    sendingRef.current = false
    setSending(false)
    onSent()
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="Enviar ao time"
      width={560}
      destroyOnHidden
      footer={
        <Flex justify="end" gap={8} align="center">
          <Button onClick={onClose}>Cancelar</Button>
          <Tooltip title="Ctrl+Enter">
            <Button
              type="primary"
              icon={<SendHorizontal {...ICON} />}
              disabled={!ok}
              loading={sending}
              onClick={() => void send()}
            >
              {team ? `Enviar ${plural(fresh, 'tarefa', 'tarefas')}` : 'Enviar'}
            </Button>
          </Tooltip>
        </Flex>
      }
    >
      <div
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault()
            void send()
          }
        }}
      >
        <Form layout="vertical" component="div">
          <Form.Item label="Time" style={{ marginBottom: 14 }}>
            <Select
              autoFocus
              placeholder="Escolha o time"
              aria-label="Time"
              value={teamId ?? undefined}
              onChange={(value: number) => setTeamId(value)}
              showSearch={{ optionFilterProp: 'title' }}
              options={teams.map((t) => ({
                value: t.id,
                title: t.name,
                label: <TeamLabel team={t} />
              }))}
              style={{ width: '100%' }}
            />
          </Form.Item>
          <Form.Item
            label={
              <span>
                Tarefas{' '}
                <span style={{ ...mono, color: token.colorTextTertiary }}>{list.length}</span>
              </span>
            }
            style={{ marginBottom: 14 }}
          >
            <div
              style={{
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
                maxHeight: 176,
                overflowY: 'auto',
                padding: '4px 0'
              }}
            >
              {list.map((task) => {
                const isSame = plan.same.includes(task)
                const isBlocked = plan.blocked.includes(task)
                const from = plan.moving.includes(task) ? teamName(task.team_id as number) : null
                return (
                  <Flex
                    key={task.id}
                    align="center"
                    gap={8}
                    style={{ padding: '4px 10px', minWidth: 0, opacity: isSame ? 0.6 : 1 }}
                  >
                    <span style={{ ...mono, fontSize: 12, color: token.colorTextTertiary }}>
                      #{task.id}
                    </span>
                    <Typography.Text
                      ellipsis={{ tooltip: task.name }}
                      style={{ flex: '1 1 0', minWidth: 96 }}
                    >
                      {task.name}
                    </Typography.Text>
                    {isSame && secondary('já está no time', { flex: 'none' })}
                    {isBlocked && (
                      <Tooltip title={BLOCKED_FOR_TEAM}>
                        {secondary(
                          <>
                            <Lock {...ICON} size={12} />
                            bloqueada
                          </>,
                          { flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }
                        )}
                      </Tooltip>
                    )}
                    {from && (
                      <Flex
                        gap={4}
                        style={{ flex: '0 1 auto', minWidth: 0, maxWidth: '45%' }}
                        align="baseline"
                      >
                        {secondary('sai de', { flex: 'none' })}
                        <Typography.Text
                          type="secondary"
                          ellipsis={{ tooltip: from }}
                          style={{ fontSize: 12, minWidth: 0 }}
                        >
                          {from}
                        </Typography.Text>
                      </Flex>
                    )}
                  </Flex>
                )
              })}
            </div>
          </Form.Item>
        </Form>
        {team && !!preview.error && (
          <LoadErrorAlert
            title="Não deu para carregar a entrada do time"
            error={preview.error}
            onRetry={preview.reload}
          />
        )}
        {team &&
          entries &&
          (entries.length ? (
            <Flex
              vertical
              gap={6}
              style={{
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
                padding: '8px 12px'
              }}
            >
              <Typography.Text style={{ fontSize: 13 }}>
                Cada tarefa roda estes workflows, um por vez:
              </Typography.Text>
              <EntryList entries={entries} />
              {secondary(
                <>
                  {n(fresh)} {fresh === 1 ? 'recebimento' : 'recebimentos'} × {n(entries.length)}{' '}
                  {entries.length === 1 ? 'workflow' : 'workflows'} = {n(fresh * entries.length)}{' '}
                  {fresh * entries.length === 1 ? 'execução' : 'execuções'}, na ordem da seleção.{' '}
                  {busy
                    ? fresh === 1
                      ? 'O time já está trabalhando: ela entra depois do que está na fila.'
                      : 'O time já está trabalhando: elas entram depois do que está na fila.'
                    : fresh === 1
                      ? 'Começa agora.'
                      : 'A primeira começa agora; as outras esperam a vez.'}
                </>
              )}
            </Flex>
          ) : (
            <Alert
              type="info"
              showIcon
              title="O time não tem workflow de entrada"
              description="As tarefas ficam só marcadas no time. Escolha os workflows na aba Entrada do time."
            />
          ))}
        {team &&
          plan.same.length > 0 &&
          secondary(
            `${plural(plan.same.length, 'tarefa já está', 'tarefas já estão')} neste time e ${
              plan.same.length === 1 ? 'fica como está' : 'ficam como estão'
            }. Para rodar de novo, use Enviar de novo ao time na tarefa.`,
            { display: 'block', marginTop: 10 }
          )}
        {team &&
          plan.blocked.length > 0 &&
          secondary(
            `${plural(plan.blocked.length, 'tarefa bloqueada fica', 'tarefas bloqueadas ficam')} de fora: conclua as dependências antes de enviar ao time.`,
            { display: 'block', marginTop: 10 }
          )}
        {plan.moving.length > 0 && (
          <Alert
            type="warning"
            showIcon
            style={{ marginTop: 10 }}
            title={`${plural(plan.moving.length, 'tarefa troca', 'tarefas trocam')} de time`}
            description={`${
              plan.moving.length === 1 ? 'A fila pendente dela' : 'A fila pendente delas'
            } no time antigo é cancelada; a execução em andamento termina e fica no histórico.`}
          />
        )}
        {team &&
          !!entries?.length &&
          secondary(
            'Esta confirmação vale para o lote. A que está em curso fica em Executando; pausada, em Aguardando; ao fim, volta para Próximas.',
            { display: 'block', marginTop: 10 }
          )}
      </div>
    </Modal>
  )
}
