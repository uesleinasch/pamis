import { useEffect, useId, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Descriptions,
  Flex,
  Form,
  Input,
  Modal,
  Select,
  Tooltip,
  Typography,
  theme
} from 'antd'
import { modelText, resolveWorkMode } from '@shared/workMode'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import { Play, ShieldAlert, ShieldCheck } from 'lucide-react'
import type {
  TaskListItem,
  Team,
  Workflow,
  WorkflowRunInput,
  WorkflowRunSummary
} from '@shared/types'
import { KeyCombo } from '@renderer/components/shell/Kbd'
import { RUN_STATES } from './runStateMeta'
import { effectiveWorkingDir } from '@shared/workingDir'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import {
  MISSING_MEMBERS,
  activeRunFor,
  initialRunTeam,
  shareProblem,
  sharesOf
} from './sharedWorkflow'
import {
  runFolderText,
  runModalSettings,
  stepLimitsText,
  type InheritedDirs
} from './workflowCentral'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

interface RunWorkflowModalProps {
  workflow: Workflow | null
  active: readonly WorkflowRunSummary[]
  teams: readonly Pick<Team, 'id' | 'name' | 'color'>[]
  blocked: string | null
  presetTaskId?: number | null
  defaultTeamId?: number | null
  onClose: () => void
  onRun: (input: WorkflowRunInput) => Promise<void>
}

export function RunWorkflowModal({
  workflow,
  active: activeRuns,
  teams,
  blocked,
  presetTaskId = null,
  defaultTeamId = null,
  onClose,
  onRun
}: RunWorkflowModalProps): React.JSX.Element {
  const { token } = theme.useToken()
  const inputId = useId()
  const inputRef = useRef<TextAreaRef>(null)
  const [input, setInput] = useState('')
  const [taskId, setTaskId] = useState<number | null>(null)
  const [ack, setAck] = useState(false)
  const [running, setRunning] = useState(false)
  const [tasks, setTasks] = useState<TaskListItem[]>([])
  const [taskDir, setTaskDir] = useState<string | null>(null)
  const [taskModel, setTaskModel] = useState<string | null>(null)
  const [pickedTeam, setPickedTeam] = useState<number | null>(null)
  const [team, setTeam] = useState<Team | null | undefined>()
  const [teamFailed, setTeamFailed] = useState(false)
  const [project, setProject] = useState<string | null | undefined>()
  const shares = workflow ? sharesOf(workflow) : []
  const teamId = pickedTeam ?? (workflow && initialRunTeam(workflow, defaultTeamId))
  const active = workflow && activeRunFor(activeRuns, workflow, teamId)
  const withTask = !!workflow && (workflow.by_task || presetTaskId != null)

  useEffect(() => {
    setInput('')
    setTaskId(presetTaskId)
    setAck(false)
    setPickedTeam(null)
    if (!workflow || !(workflow.by_task || presetTaskId != null)) return
    window.api
      .listActiveTasksLight()
      .then(setTasks)
      .catch((error) => console.error('Falha ao carregar as tasks:', error))
  }, [workflow, presetTaskId])

  useEffect(() => {
    setTeam(undefined)
    setTeamFailed(false)
    if (!workflow || teamId == null) return
    let alive = true
    window.api
      .getTeam(teamId)
      .then((loaded) => {
        if (alive) setTeam(loaded ?? null)
      })
      .catch((error) => {
        console.error('Falha ao carregar o time:', error)
        if (alive) setTeamFailed(true)
      })
    return () => {
      alive = false
    }
  }, [workflow, teamId])

  useEffect(() => {
    setProject(undefined)
    if (!workflow || workflow.working_dir || workflow.project_id == null) return
    let alive = true
    window.api
      .getProject(workflow.project_id)
      .then((loaded) => {
        if (alive) setProject(loaded?.working_dir ?? null)
      })
      .catch((error) => console.error('Falha ao carregar a pasta herdada:', error))
    return () => {
      alive = false
    }
  }, [workflow])

  useEffect(() => {
    setTaskDir(null)
    setTaskModel(null)
    if (taskId == null) return
    let alive = true
    window.api
      .getTask(taskId)
      .then((task) => {
        if (!alive) return
        setTaskDir(task ? effectiveWorkingDir(task).dir : null)
        setTaskModel(task ? resolveWorkMode(task).model.value : null)
      })
      .catch((error) => console.error('Falha ao carregar a task:', error))
    return () => {
      alive = false
    }
  }, [taskId])

  const settings = workflow ? runModalSettings(workflow, team, taskModel) : null
  const total = !!settings?.fullAccess
  const ok = !!settings?.ready && !blocked && (!total || ack) && !running
  const mono = { fontFamily: token.fontFamilyCode, fontSize: 12 }

  const submit = async (): Promise<void> => {
    if (!ok || !workflow) return
    setRunning(true)
    try {
      await onRun({
        workflow_id: workflow.id,
        ...(shares.length ? { team_id: teamId } : {}),
        task_id: taskId,
        input: input.trim() || null
      })
    } finally {
      setRunning(false)
    }
  }

  const inherited: InheritedDirs | undefined =
    workflow &&
    !workflow.working_dir &&
    (workflow.project_id == null || project !== undefined) &&
    (workflow.team_id == null || team !== undefined)
      ? { project: project ?? null, team: team?.working_dir ?? null }
      : undefined
  const folder = workflow ? runFolderText(workflow, taskDir, inherited) : ''

  return (
    <Modal
      open={!!workflow}
      onCancel={onClose}
      title={workflow ? `Rodar ${workflow.name}` : undefined}
      width={560}
      destroyOnHidden
      afterOpenChange={(open) => open && inputRef.current?.focus()}
      footer={
        <Flex justify="end" gap={8} align="center">
          <Button onClick={onClose}>Cancelar</Button>
          <Tooltip title={<KeyCombo keys={['Ctrl', 'Enter']} />}>
            <Button
              type="primary"
              icon={<Play {...ICON} />}
              disabled={!ok}
              loading={running}
              onClick={() => void submit()}
            >
              {active ? 'Pôr na fila' : 'Rodar'}
            </Button>
          </Tooltip>
        </Flex>
      }
    >
      {workflow && (
        <div
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
          }}
        >
          <Form layout="vertical" component="div">
            {shares.length > 0 && (
              <Form.Item
                label="Rodar com o time"
                extra="Os membros são os deste time. O que o workflow não define também vem dele."
                style={{ marginBottom: 14 }}
              >
                <Select<number>
                  aria-label="Rodar com o time"
                  value={teamId ?? undefined}
                  onChange={(id) => {
                    setPickedTeam(id)
                    setAck(false)
                  }}
                  style={{ width: '100%' }}
                  options={[
                    { id: workflow.team_id as number, name: '', note: 'dono', off: false },
                    ...shares.map((share) => {
                      const note = shareProblem(workflow.graph, share)
                      return { id: share.team_id, name: share.team_name, note, off: note !== null }
                    })
                  ].map(({ id, name, note, off }) => {
                    const known = teams.find((t) => t.id === id) ?? { name, color: null }
                    return {
                      value: id,
                      disabled: off,
                      title: note ? `${known.name} · ${note}` : known.name,
                      'aria-label': note ? `${known.name}, ${note}` : known.name,
                      label: (
                        <Flex align="center" gap={8} style={{ minWidth: 0, height: '100%' }}>
                          <TeamLabel team={known} />
                          {note && (
                            <Typography.Text
                              type="secondary"
                              className="ct-ellipsis"
                              style={{
                                fontSize: 12,
                                flex: !off || note === MISSING_MEMBERS ? 'none' : undefined
                              }}
                            >
                              {note}
                            </Typography.Text>
                          )}
                        </Flex>
                      )
                    }
                  })}
                />
              </Form.Item>
            )}
            <Form.Item
              label="Entrada"
              htmlFor={inputId}
              extra="Chega ao primeiro passo como {{entrada}}. Opcional."
              style={{ marginBottom: 14 }}
            >
              <Input.TextArea
                id={inputId}
                ref={inputRef}
                autoFocus
                autoSize={{ minRows: 2, maxRows: 6 }}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ex.: foque no caso de lista vazia"
              />
            </Form.Item>
            {withTask && (
              <Form.Item
                label="Task"
                extra="Chega como {{task.nome}} e {{task.notas}}."
                style={{ marginBottom: 14 }}
              >
                <Select
                  allowClear
                  showSearch={{ optionFilterProp: 'title' }}
                  placeholder="Sem task"
                  value={taskId ?? undefined}
                  onChange={(value?: number) => setTaskId(value ?? null)}
                  style={{ width: '100%' }}
                  options={tasks.map((task) => ({
                    value: task.id,
                    title: `#${task.id} ${task.name}`,
                    label: (
                      <span className="ct-ellipsis" style={{ display: 'block' }}>
                        <span style={{ ...mono, color: token.colorTextTertiary }}>#{task.id}</span>{' '}
                        {task.name}
                      </span>
                    )
                  }))}
                />
              </Form.Item>
            )}
          </Form>
          <Descriptions
            size="small"
            column={1}
            colon={false}
            bordered
            styles={{ label: { width: 110 } }}
            items={[
              {
                key: 'dir',
                label: 'Pasta',
                children: (
                  <Typography.Text
                    ellipsis={{ tooltip: folder }}
                    style={{ ...mono, display: 'block' }}
                  >
                    {folder}
                  </Typography.Text>
                )
              },
              {
                key: 'model',
                label: 'Modelo',
                children: (
                  <span style={mono}>
                    {modelText(settings?.model) ??
                      (team ? 'o time está sem modelo' : 'padrão do Claude Code')}
                  </span>
                )
              },
              {
                key: 'perm',
                label: 'Permissão',
                children: total ? (
                  <Flex align="center" gap={6} style={{ color: token.colorWarningText }}>
                    <ShieldAlert {...ICON} /> Acesso total
                  </Flex>
                ) : (
                  <Flex align="center" gap={6}>
                    <ShieldCheck {...ICON} style={{ color: token.colorTextTertiary }} /> Restrita
                  </Flex>
                )
              },
              {
                key: 'limits',
                label: 'Limites',
                children: (
                  <Typography.Text
                    ellipsis={{ tooltip: stepLimitsText(workflow) }}
                    style={{ ...mono, display: 'block' }}
                  >
                    {stepLimitsText(workflow)}
                  </Typography.Text>
                )
              }
            ]}
          />
          {active && (
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 12 }}
              title={`Já há uma execução de ${workflow.name} em andamento (#${active.id}, ${RUN_STATES[active.status].label.toLowerCase()}).`}
              description={`Uma execução por ${shares.length ? 'time' : 'workflow'} de cada vez: esta entra na fila e começa quando a outra terminar.`}
            />
          )}
          {blocked && <Alert type="warning" showIcon style={{ marginTop: 12 }} title={blocked} />}
          {teamFailed && (
            <Alert
              type="error"
              showIcon
              style={{ marginTop: 12 }}
              title="Não foi possível carregar o time deste workflow"
              description="Sem ele não dá para saber a permissão herdada. Feche e abra de novo."
            />
          )}
          {total && (
            <Alert
              type="warning"
              showIcon
              icon={<ShieldAlert size={16} strokeWidth={1.75} aria-hidden />}
              style={{ marginTop: 12 }}
              title="Acesso total à máquina"
              description={
                <Flex vertical gap={8}>
                  <span>
                    Este workflow roda sem limite de ferramentas: o agente pode alterar e apagar
                    arquivos e rodar comandos, sem perguntar.
                  </span>
                  <Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)}>
                    Entendo e quero rodar com acesso total
                  </Checkbox>
                </Flex>
              }
            />
          )}
        </div>
      )}
    </Modal>
  )
}
