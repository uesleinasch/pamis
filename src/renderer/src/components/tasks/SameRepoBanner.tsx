import { Alert, App, Button, Flex, Typography, theme } from 'antd'
import type { Task, UpdateTaskInput } from '@shared/types'
import { mergeWorkMode, resolveWorkMode } from '@shared/workMode'
import { effectiveWorkingDir } from '@shared/workingDir'
import { useLiveLoad } from '@renderer/hooks/useLiveLoad'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

interface SameRepoBannerProps {
  task: Task
  narrow: boolean
  closed: boolean
  onClose: () => void
  update: (data: UpdateTaskInput) => Promise<void>
}

export function SameRepoBanner({
  task,
  narrow,
  closed,
  onClose,
  update
}: SameRepoBannerProps): React.JSX.Element | null {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const active =
    task.status === 'executando' && !task.is_archived && !resolveWorkMode(task).parallel.value
  const { data } = useLiveLoad(
    active ? `${task.id}:${effectiveWorkingDir(task).dir}` : null,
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
  const title =
    data.length > 1
      ? 'Outras tarefas estão em andamento neste repositório'
      : data[0].same_dir
        ? 'Outra tarefa está em andamento neste diretório'
        : 'Outra tarefa está em andamento neste repositório'
  return (
    <Alert
      type="warning"
      showIcon
      closable={{ 'aria-label': 'Fechar aviso', onClose }}
      style={{ marginBottom: 12 }}
      title={title}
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
