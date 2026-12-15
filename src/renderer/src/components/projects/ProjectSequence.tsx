import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { App, Button, Empty, Flex, Grid, Progress, Spin, Tooltip, Typography, theme } from 'antd'
import { ChevronDown, ChevronRight, CircleArrowRight, ListTodo, Lock, Plus, X } from 'lucide-react'
import { nextStep } from '@shared/sequence'
import type { Project, Task } from '@shared/types'
import { StatusChip } from '@renderer/components/chips/StatusChip'
import { chipStyle } from '@renderer/components/chips/chipStyle'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { Section } from '@renderer/components/shell/SectionHeader'
import { SequenceList } from '@renderer/components/tasks/SequenceList'
import { CATEGORY_COLORS } from '@renderer/theme/semantic'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { PALETTE } from '@renderer/theme/tokens'
import { splitSequence } from './projectList'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

function TaskLink({ task, weight = 500 }: { task: Task; weight?: number }): React.JSX.Element {
  const navigate = useNavigate()
  const { token } = theme.useToken()
  const done = task.status === 'finalizada'
  return (
    <Typography.Link
      href={`#/task/${task.id}`}
      onClick={(event) => {
        event.preventDefault()
        void navigate(`/task/${task.id}`)
      }}
      ellipsis
      title={task.name}
      style={{
        flex: 1,
        minWidth: 0,
        fontWeight: weight,
        color: done ? token.colorTextTertiary : token.colorText,
        textDecoration: done ? 'line-through' : undefined
      }}
    >
      {task.name}
    </Typography.Link>
  )
}

function TaskSummary({ task, next = false }: { task: Task; next?: boolean }): React.JSX.Element {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const total = task.subtask_count ?? 0
  const done = task.completed_subtask_count ?? 0
  const mono = {
    flex: 'none',
    fontSize: 12,
    fontFamily: token.fontFamilyCode,
    fontVariantNumeric: 'tabular-nums'
  } as const
  return (
    <div style={{ flex: '1 1 0', minWidth: 0 }}>
      {next && (
        <Flex
          gap={4}
          align="center"
          style={{ color: PALETTE[mode].primary, fontSize: 12, fontWeight: 600, marginBottom: 2 }}
        >
          <CircleArrowRight {...ICON} />
          Próxima ação
        </Flex>
      )}
      <Flex gap={8} align="baseline" style={{ minWidth: 0 }}>
        <Typography.Text type="secondary" style={mono}>
          #{task.id}
        </Typography.Text>
        <TaskLink task={task} />
      </Flex>
      <Flex gap={8} align="center" wrap="wrap" style={{ marginTop: 4 }}>
        <StatusChip status={task.status} />
        {task.is_blocked && (
          <span
            style={chipStyle(
              CATEGORY_COLORS.prioridade[mode].fg,
              CATEGORY_COLORS.prioridade[mode].bg,
              'transparent',
              token.borderRadiusSM
            )}
          >
            <Lock size={13} strokeWidth={2} aria-hidden />
            Bloqueada
          </span>
        )}
        {total > 0 && (
          <Flex gap={6} align="center">
            <Progress
              percent={Math.round((done / total) * 100)}
              size={[72, 4]}
              showInfo={false}
              aria-label={`${done} de ${total} subtarefas feitas`}
            />
            <Typography.Text type="secondary" style={mono}>
              {done}/{total}
            </Typography.Text>
          </Flex>
        )}
      </Flex>
    </div>
  )
}

function EpicSteps({ parent }: { parent: Task }): React.JSX.Element {
  const { message } = App.useApp()
  const [steps, setSteps] = useState<Task[] | null>(null)
  const indent = Grid.useBreakpoint().sm === false ? 8 : 36

  useEffect(() => {
    let current = true
    window.api
      .listSubtasks(parent.id)
      .then((list) => current && setSteps(list))
      .catch((error: unknown) => {
        if (!current) return
        setSteps([])
        message.error(errorMessage(error))
      })
    return () => {
      current = false
    }
  }, [parent, message])

  if (!steps) return <Spin size="small" style={{ margin: `4px 0 8px ${indent}px` }} />
  const next = nextStep(steps)?.task.id
  return (
    <div style={{ margin: '2px 0 6px', paddingInlineStart: indent }}>
      <SequenceList
        items={steps}
        label={`Passos de ${parent.name}`}
        onReorder={(ids) => window.api.reorderSubtasks(parent.id, ids)}
      >
        {(step, { lead, moves }) => (
          <Flex gap={8} align="center" style={{ minWidth: 0, padding: '4px 8px' }}>
            {lead}
            <TaskLink task={step} weight={step.id === next ? 600 : 400} />
            <StatusChip status={step.status} />
            {moves}
          </Flex>
        )}
      </SequenceList>
    </div>
  )
}

export function ProjectSequence({
  project,
  tasks
}: {
  project: Project
  tasks: Task[]
}): React.JSX.Element {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const { mode } = useThemeSettings()
  const nextId = project.next_action_id
  const [open, setOpen] = useState(() => new Set(nextId ? [nextId] : []))
  const { sequence, outside } = useMemo(() => splitSequence(tasks), [tasks])
  const order = useRef<number[]>([])
  useEffect(() => {
    order.current = sequence.map((task) => task.id)
  }, [sequence])

  const toggle = (id: number): void =>
    setOpen((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const save = async (next: number[]): Promise<void> => {
    const previous = order.current
    order.current = next
    try {
      await window.api.setProjectSequence(project.id, next)
    } catch (error) {
      order.current = previous
      throw error
    }
  }
  const change = (next: number[], success?: string): void => {
    save(next)
      .then(() => {
        if (success) message.success(success)
      })
      .catch((error: unknown) => message.error(errorMessage(error)))
  }
  const add = (task: Task): void =>
    change([...order.current, task.id], `Passo ${order.current.length + 1} da sequência`)
  const row = {
    minWidth: 0,
    padding: 8,
    border: `1px solid ${token.colorBorderSecondary}`,
    borderRadius: token.borderRadius,
    background: token.colorBgContainer
  }
  const nextRow = {
    ...row,
    border: `1px solid ${token.colorPrimary}`,
    background: PALETTE[mode].primarySoft
  }

  return (
    <Flex vertical gap={20}>
      {sequence.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            outside.length
              ? 'Nenhuma tarefa na sequência. Adicione as tarefas abaixo na ordem em que devem ser feitas.'
              : 'Nenhuma tarefa aberta neste projeto.'
          }
        />
      ) : (
        <SequenceList items={sequence} label="Sequência do projeto" gap={6} onReorder={save}>
          {(task, { lead, moves }) => {
            const next = task.id === nextId
            const expanded = open.has(task.id)
            return (
              <>
                <Flex gap={8} align="center" style={next ? nextRow : row}>
                  {lead}
                  {task.subtask_count ? (
                    <Button
                      size="small"
                      type="text"
                      aria-expanded={expanded}
                      aria-label={`${expanded ? 'Fechar' : 'Abrir'} os passos de ${task.name}`}
                      icon={expanded ? <ChevronDown {...ICON} /> : <ChevronRight {...ICON} />}
                      onClick={() => toggle(task.id)}
                      style={{ flex: 'none' }}
                    />
                  ) : (
                    <span style={{ width: 24, flex: 'none' }} />
                  )}
                  <TaskSummary task={task} next={next} />
                  {moves}
                  <Tooltip title="Tirar da sequência">
                    <Button
                      size="small"
                      type="text"
                      aria-label={`Tirar ${task.name} da sequência`}
                      icon={<X {...ICON} />}
                      onClick={() => change(order.current.filter((id) => id !== task.id))}
                      style={{ flex: 'none' }}
                    />
                  </Tooltip>
                </Flex>
                {expanded && !!task.subtask_count && <EpicSteps parent={task} />}
              </>
            )
          }}
        </SequenceList>
      )}
      {outside.length > 0 && (
        <Section icon={ListTodo} title="Fora da sequência" extra={outside.length}>
          <Flex vertical gap={6}>
            {outside.map((task) => (
              <Flex key={task.id} gap={8} align="center" style={task.id === nextId ? nextRow : row}>
                <TaskSummary task={task} next={task.id === nextId} />
                <Button
                  size="small"
                  icon={<Plus {...ICON} />}
                  aria-label={`Adicionar ${task.name} ao fim da sequência`}
                  onClick={() => add(task)}
                >
                  Adicionar
                </Button>
              </Flex>
            ))}
          </Flex>
          {outside.length > 1 && (
            <Button
              size="small"
              type="dashed"
              icon={<Plus {...ICON} />}
              onClick={() => change([...order.current, ...outside.map((task) => task.id)])}
              style={{ alignSelf: 'flex-start' }}
            >
              Adicionar todas no fim
            </Button>
          )}
        </Section>
      )}
    </Flex>
  )
}
