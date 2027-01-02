import { useState } from 'react'
import {
  Alert,
  App,
  Button,
  Card,
  Flex,
  Grid,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Tooltip,
  Typography,
  theme
} from 'antd'
import {
  ArrowDownToLine,
  ChevronDown,
  ChevronUp,
  CirclePause,
  Clock,
  GripVertical,
  Link,
  ListOrdered,
  Unlink,
  X,
  type LucideIcon
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { Team, TeamEntryWorkflow, TeamIntakeMode } from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { useLiveLoad } from '@renderer/hooks/useLiveLoad'
import { useTeams } from '@renderer/hooks/useTeams'
import { SharedMark } from '@renderer/components/workflow/SharedMark'
import {
  teamWorkflowOptions,
  teamWorkflowProblem
} from '@renderer/components/workflow/sharedWorkflow'
import { WorkflowProblem } from './WorkflowProblem'
import { CardTitle } from './TeamConfigTab'
import { entrySummary, moveItem } from './teamWork'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

const MODES: Record<TeamIntakeMode, { label: string; icon: LucideIcon }> = {
  cadeia: { label: 'Em cadeia', icon: Link },
  isolado: { label: 'Isolado', icon: Unlink }
}

export function TeamEntryTab({ team }: { team: Team }): React.JSX.Element {
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()
  const navigate = useNavigate()
  const { message } = App.useApp()
  const [drag, setDrag] = useState<number | null>(null)
  const entry = useLiveLoad(
    String(team.id),
    () => Promise.all([window.api.listTeamEntry(team.id), window.api.listWorkflows()]),
    { what: 'a entrada do time', on: { workflows: true } }
  )
  const teams = useTeams(true) ?? []
  const list = entry.data?.[0] ?? null
  const workflows = entry.data?.[1] ?? []
  const setList = (next: TeamEntryWorkflow[]): void => entry.mutate([next, workflows])

  if (!list)
    return (
      <Flex justify="center" style={{ padding: 32 }}>
        <Spin />
      </Flex>
    )

  const save = (next: TeamEntryWorkflow[], done?: string): void => {
    setList(next)
    window.api
      .setTeamEntry(
        team.id,
        next.map(({ workflow_id, mode, enabled }) => ({ workflow_id, mode, enabled }))
      )
      .then((saved) => {
        setList(saved)
        if (done) message.success(done)
      })
      .catch((error: unknown) => {
        message.error(`Não deu para salvar a entrada: ${errorMessage(error)}`)
        entry.reload()
      })
  }
  const set = (i: number, patch: Partial<TeamEntryWorkflow>): void =>
    save(list.map((e, k) => (k === i ? { ...e, ...patch } : e)))
  const move = (from: number, to: number): void => save(moveItem(list, from, to))

  const globals = new Set(workflows.filter((w) => w.team_id === null).map((w) => w.id))
  const options = teamWorkflowOptions(workflows, team.id)
    .filter((o) => !list.some((e) => e.workflow_id === o.value))
    .map((o) => (globals.has(o.value) ? { ...o, label: `${o.label} · Global` } : o))

  const add = (id: number): void => {
    const w = workflows.find((x) => x.id === id)
    if (!w) return
    save(
      [
        ...list,
        {
          id: 0,
          team_id: team.id,
          workflow_id: w.id,
          workflow_name: w.name,
          position: list.length + 1,
          mode: 'cadeia',
          enabled: true
        }
      ],
      `${w.name} entra no fim da lista, em cadeia.`
    )
  }

  const steps = entrySummary(list)
  const secondary = { fontSize: 12 }
  const rule = (Icon: LucideIcon, text: string): React.JSX.Element => (
    <Typography.Text type="secondary" style={secondary}>
      <Flex component="span" gap={6} align="baseline">
        <Icon {...ICON} style={{ flex: 'none', position: 'relative', top: 2 }} />
        <span>{text}</span>
      </Flex>
    </Typography.Text>
  )

  return (
    <Flex vertical gap={16}>
      <Card
        size="small"
        title={<CardTitle icon={ArrowDownToLine}>Workflows de entrada</CardTitle>}
        extra={
          <Select
            size="small"
            placeholder="Adicionar workflow…"
            value={null}
            options={options}
            showSearch={{ optionFilterProp: 'label' }}
            notFoundContent="Nenhum workflow do time, compartilhado ou global sobrando"
            style={{ width: screens.sm ? 240 : 160 }}
            aria-label="Adicionar workflow de entrada"
            onChange={add}
          />
        }
      >
        {list.length ? (
          <Flex vertical gap={4}>
            {list.map((e, i) => {
              const w = workflows.find((x) => x.id === e.workflow_id)
              const description = w?.description.trim()
              const problem = w ? teamWorkflowProblem(w, team.id) : null
              return (
                <div
                  key={e.workflow_id}
                  draggable
                  onDragStart={() => setDrag(i)}
                  onDragEnd={() => setDrag(null)}
                  onDragOver={(ev) => ev.preventDefault()}
                  onDrop={() => {
                    if (drag !== null && drag !== i) move(drag, i)
                    setDrag(null)
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    padding: 8,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    borderRadius: token.borderRadius,
                    background: drag === i ? token.colorBgLayout : token.colorBgContainer,
                    opacity: e.enabled ? 1 : 0.6
                  }}
                >
                  <GripVertical
                    {...ICON}
                    style={{ color: token.colorTextTertiary, cursor: 'grab', flex: 'none' }}
                  />
                  <span
                    className="ct-wf-mono"
                    style={{ width: 18, color: token.colorTextSecondary, flex: 'none' }}
                  >
                    {i + 1}
                  </span>
                  <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <Typography.Link
                      ellipsis
                      title={e.workflow_name}
                      href={`#/workflows/${e.workflow_id}`}
                      onClick={(ev) => {
                        ev.preventDefault()
                        void navigate(`/workflows/${e.workflow_id}`)
                      }}
                      style={{
                        display: 'block',
                        color: token.colorText,
                        fontWeight: 500
                      }}
                    >
                      {e.workflow_name}
                    </Typography.Link>
                    {(description || w?.team_id === null) && (
                      <Typography.Text
                        type="secondary"
                        style={{ ...secondary, display: 'block' }}
                        ellipsis={{ tooltip: description }}
                      >
                        {[w?.team_id === null && 'Global', description].filter(Boolean).join(' · ')}
                      </Typography.Text>
                    )}
                    {w && <SharedMark workflow={w} teams={teams} />}
                    {problem && <WorkflowProblem problem={problem} />}
                  </div>
                  <Segmented<TeamIntakeMode>
                    size="small"
                    value={e.mode}
                    onChange={(mode) => set(i, { mode })}
                    options={(Object.keys(MODES) as TeamIntakeMode[]).map((key) => {
                      const { label, icon: Icon } = MODES[key]
                      return { value: key, icon: <Icon {...ICON} />, label }
                    })}
                  />
                  <Tooltip title={e.enabled ? 'Ligado' : 'Desligado: não roda'}>
                    <Switch
                      size="small"
                      checked={e.enabled}
                      onChange={(enabled) => set(i, { enabled })}
                      aria-label={`Ligar ${e.workflow_name}`}
                    />
                  </Tooltip>
                  <Space.Compact>
                    <Tooltip title="Subir">
                      <Button
                        size="small"
                        aria-label={`Subir ${e.workflow_name}`}
                        disabled={i === 0}
                        icon={<ChevronUp {...ICON} />}
                        onClick={() => move(i, i - 1)}
                      />
                    </Tooltip>
                    <Tooltip title="Descer">
                      <Button
                        size="small"
                        aria-label={`Descer ${e.workflow_name}`}
                        disabled={i === list.length - 1}
                        icon={<ChevronDown {...ICON} />}
                        onClick={() => move(i, i + 1)}
                      />
                    </Tooltip>
                  </Space.Compact>
                  <Tooltip title="Tirar da entrada">
                    <Button
                      size="small"
                      type="text"
                      aria-label={`Tirar ${e.workflow_name} da entrada`}
                      icon={<X {...ICON} />}
                      onClick={() => save(list.filter((_, k) => k !== i))}
                    />
                  </Tooltip>
                </div>
              )
            })}
          </Flex>
        ) : (
          <Alert
            type="info"
            showIcon
            title="Sem workflow de entrada"
            description="Uma tarefa entregue a este time fica só marcada. Adicione um workflow: o Início dele passa a mostrar o gatilho Tarefa recebida."
          />
        )}
      </Card>
      {steps.length > 0 && (
        <Card size="small" title={<CardTitle icon={ListOrdered}>Ao receber uma tarefa</CardTitle>}>
          <ol
            style={{
              margin: '0 0 10px',
              paddingInlineStart: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 4
            }}
          >
            {steps.map((step) => (
              <li key={step.workflow_id} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography.Text strong>{step.name}</Typography.Text>{' '}
                <Typography.Text type="secondary">· {step.note}</Typography.Text>
              </li>
            ))}
          </ol>
          <Flex vertical gap={4}>
            {rule(
              Clock,
              'Um por vez, nesta ordem, com a tarefa como entrada e a pasta de trabalho dela. Sem paralelismo.'
            )}
            {rule(
              Link,
              'Se um em cadeia falha ou é cancelado, os próximos em cadeia são cancelados (cadeia interrompida). Os isolados seguem.'
            )}
            {rule(CirclePause, 'Se uma execução pausa, a fila do time para até você decidir.')}
          </Flex>
        </Card>
      )}
    </Flex>
  )
}
