import { useState } from 'react'
import { Alert, App, Button, Flex, Typography, theme } from 'antd'
import type { Task, UpdateTaskInput } from '@shared/types'
import { mergeWorkMode, resolveWorkMode } from '@shared/workMode'
import { useLiveLoad } from '@renderer/hooks/useLiveLoad'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

interface SameRepoBannerProps {
  task: Task
  narrow: boolean
  update: (data: UpdateTaskInput) => Promise<void>
}

export function SameRepoBanner({
  task,
  narrow,
  update
}: SameRepoBannerProps): React.JSX.Element | null {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const [closed, setClosed] = useState(false)
  const active =
    task.status === 'executando' && !task.is_archived && !resolveWorkMode(task).parallel.value
  const { data } = useLiveLoad(
    active ? String(task.id) : null,
    () => window.api.gitNeighbors(task.id),
    { what: 'as tarefas do mesmo repositório', on: { tasks: true }, firstError: 'state' }
  )
  if (!active || closed || !data?.length) return null

  const goParallel = async (): Promise<void> => {
    try {
      await update({ work_mode: mergeWorkMode(task.work_mode, { parallel: true }) })
      message.success('Trabalho paralelo ligado nesta tarefa')
    } catch (error) {
      message.error(errorMessage(error))
    }
  }
  const action = (
    <Button size="small" onClick={() => void goParallel()}>
      Trabalhar em paralelo
    </Button>
  )
  return (
    <Alert
      type="warning"
      showIcon
      closable={{ 'aria-label': 'Fechar aviso', onClose: () => setClosed(true) }}
      style={{ marginBottom: 12 }}
      title={
        data.some((other) => other.same_dir)
          ? 'Outra tarefa está em andamento neste diretório'
          : 'Outra tarefa está em andamento neste repositório'
      }
      description={
        <Flex vertical gap={8} align="start">
          {data.map((other) => (
            <Typography.Link
              key={other.id}
              href={`#/task/${other.id}`}
              style={{ color: token.colorText, overflowWrap: 'anywhere' }}
            >
              <span style={{ fontFamily: token.fontFamilyCode }}>#{other.id}</span> {other.name}
            </Typography.Link>
          ))}
          {narrow && action}
        </Flex>
      }
      action={narrow ? undefined : action}
    />
  )
}
