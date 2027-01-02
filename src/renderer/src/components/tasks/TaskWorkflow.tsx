import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, App, Button, Dropdown, Flex, Select, Space, Tooltip, Typography, theme } from 'antd'
import { ChevronDown, CirclePause, MessageCircleQuestion, Play, Waypoints } from 'lucide-react'
import type { Task, Workflow, WorkflowRunInput, WorkflowRunStatus } from '@shared/types'
import { SectionCard } from '@renderer/components/shell/SectionCard'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { RunStateChip } from '@renderer/components/workflow/RunStateChip'
import { RunWorkflowModal } from '@renderer/components/workflow/RunWorkflowModal'
import { sharesOf } from '@renderer/components/workflow/sharedWorkflow'
import {
  claudeState,
  runBlockedReason,
  runTimeLabel
} from '@renderer/components/workflow/workflowCentral'
import { useTeams } from '@renderer/hooks/useTeams'
import { useClaudeStatus, useWorkflowRuns } from '@renderer/hooks/useWorkflows'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const ACTIVE: WorkflowRunStatus[] = ['fila', 'rodando', 'pausada', 'aguardando']

function useActiveRuns(workflowId: number | null): ReturnType<typeof useWorkflowRuns> {
  return useWorkflowRuns(workflowId === null ? null : { workflow_id: workflowId, status: ACTIVE })
}

export function TaskRunWorkflowButton({
  task,
  workflows,
  showLabel,
  disabled,
  onRun
}: {
  task: Task
  workflows: Workflow[]
  showLabel: boolean
  disabled: boolean
  onRun: (workflow: Workflow) => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const [menuOpen, setMenuOpen] = useState(false)
  const current = workflows.find((w) => w.id === task.workflow_id) ?? null
  return (
    <Space.Compact>
      <Tooltip
        title={
          current
            ? `Rodar ${current.name} com esta tarefa`
            : 'Escolher um workflow para rodar com esta tarefa'
        }
      >
        <Button
          icon={<Play {...ICON} />}
          disabled={disabled}
          aria-label="Rodar workflow"
          onClick={() => (current ? onRun(current) : setMenuOpen(true))}
        >
          {showLabel ? 'Rodar workflow' : null}
        </Button>
      </Tooltip>
      <Dropdown
        open={menuOpen}
        onOpenChange={setMenuOpen}
        trigger={['click']}
        placement="bottomRight"
        menu={{
          items: workflows.length
            ? [
                {
                  type: 'group',
                  label: 'Rodar com esta tarefa',
                  children: workflows.map((w) => ({
                    key: String(w.id),
                    icon: <Waypoints {...ICON} />,
                    label: (
                      <span
                        className="ct-ellipsis"
                        style={{ display: 'block', maxWidth: 260 }}
                        title={w.name}
                      >
                        {w.name}
                        {w.id === task.workflow_id && (
                          <span style={{ color: token.colorTextSecondary, fontSize: 12 }}>
                            {' '}
                            · da tarefa
                          </span>
                        )}
                      </span>
                    )
                  }))
                }
              ]
            : [
                {
                  key: 'none',
                  disabled: true,
                  label: 'Nenhum workflow usa {{task.*}} no prompt'
                }
              ],
          onClick: ({ key }) => {
            setMenuOpen(false)
            const picked = workflows.find((w) => String(w.id) === key)
            if (picked) onRun(picked)
          }
        }}
      >
        <Button
          disabled={disabled}
          aria-label="Escolher o workflow"
          icon={<ChevronDown {...ICON} />}
        />
      </Dropdown>
    </Space.Compact>
  )
}

export function TaskRunWorkflowModal({
  workflow,
  taskId,
  onClose
}: {
  workflow: Workflow
  taskId: number
  onClose: () => void
}): React.JSX.Element {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const claude = useClaudeStatus()
  const active = useActiveRuns(workflow.id) ?? []
  const teams = useTeams(true) ?? []
  const blocked = runBlockedReason(claude.status ? claudeState(claude.status, new Date()) : null)

  const run = async (input: WorkflowRunInput): Promise<void> => {
    try {
      const created = await window.api.runWorkflow(input)
      onClose()
      if (created.status === 'fila')
        message.info(`Execução #${created.id} na fila. Ela aparece no Histórico da tarefa.`)
      else void navigate(`/workflows/runs/${created.id}`)
    } catch (error) {
      message.error(`Não consegui rodar: ${errorMessage(error)}`)
    }
  }

  return (
    <RunWorkflowModal
      workflow={workflow}
      active={active}
      teams={teams}
      blocked={blocked}
      presetTaskId={taskId}
      onClose={onClose}
      onRun={run}
    />
  )
}

export function TaskWorkflowSection({
  task,
  workflows,
  refreshTask,
  onRun
}: {
  task: Task
  workflows: Workflow[]
  refreshTask: () => Promise<void>
  onRun: (workflow: Workflow) => void
}): React.JSX.Element {
  const navigate = useNavigate()
  const { message } = App.useApp()
  const current = workflows.find((w) => w.id === task.workflow_id) ?? null
  const active = useActiveRuns(current?.id ?? null)?.[0] ?? null
  const last =
    useWorkflowRuns(
      current ? { task_id: task.id, workflow_id: current.id, limit: 1 } : null
    )?.[0] ?? null

  const choose = (value?: number): void =>
    void window.api
      .updateTask(task.id, { workflow_id: value ?? null })
      .then(refreshTask)
      .catch((error) => void message.error(errorMessage(error)))

  const openRun = (): void => {
    if (last) void navigate(`/workflows/runs/${last.id}`)
  }

  return (
    <SectionCard icon={Waypoints} title="Workflow" gap={16}>
      <Flex vertical gap={8}>
        <Select<number>
          allowClear
          showSearch={{ optionFilterProp: 'title' }}
          placeholder="Sem workflow"
          aria-label="Workflow da tarefa"
          value={current?.id}
          onChange={choose}
          style={{ width: '100%' }}
          options={workflows.map((w) => ({ value: w.id, title: w.name, label: w.name }))}
        />
        {!current && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Escolha um workflow para rodar com esta tarefa como entrada, na pasta de trabalho dela.
          </Typography.Text>
        )}
      </Flex>
      {current && (
        <Flex vertical gap={6}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Última execução
          </Typography.Text>
          {last ? (
            <Flex gap={10} align="center" wrap="wrap">
              <Typography.Link onClick={openRun} aria-label={`Abrir execução #${last.id}`}>
                <RunStateChip status={last.status} />
              </Typography.Link>
              <Typography.Link onClick={openRun} className="ct-wf-mono">
                #{last.id}
              </Typography.Link>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {runTimeLabel(last, new Date())}
              </Typography.Text>
            </Flex>
          ) : (
            <Typography.Text>Ainda não rodou nesta tarefa.</Typography.Text>
          )}
        </Flex>
      )}
      {(last?.status === 'pausada' || last?.status === 'aguardando') && (
        <Alert
          type="warning"
          showIcon
          icon={
            last.status === 'pausada' ? (
              <CirclePause {...ICON} />
            ) : (
              <MessageCircleQuestion {...ICON} />
            )
          }
          title={
            last.status === 'pausada'
              ? 'O laço chegou ao limite e espera você.'
              : 'A execução espera sua resposta.'
          }
          action={
            <Button size="small" onClick={openRun}>
              Ver
            </Button>
          }
        />
      )}
      {current && (
        <Flex gap={8} align="center" wrap="wrap">
          <Tooltip
            title={
              active && !sharesOf(current).length
                ? `Já há uma execução de ${current.name} em andamento (#${active.id}): a nova entra na fila`
                : 'Roda com esta tarefa como entrada, na pasta de trabalho dela'
            }
          >
            <Button icon={<Play {...ICON} />} onClick={() => onRun(current)}>
              Rodar workflow
            </Button>
          </Tooltip>
          <Button
            icon={<Waypoints {...ICON} />}
            onClick={() => void navigate(`/workflows/${current.id}`)}
          >
            Abrir
          </Button>
        </Flex>
      )}
    </SectionCard>
  )
}
