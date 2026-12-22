import { App, theme } from 'antd'
import { ShieldAlert } from 'lucide-react'
import type { TaskDirPatch } from '@shared/types'
import { TaskDirChangeBody } from './TaskDirChangeBody'
import type { TaskDirChangeRow } from './taskDirChanges'

export type TaskDirConfirm = (taskId: number, patch: TaskDirPatch) => Promise<boolean>
export type TaskDirAsk = (
  changes: TaskDirChangeRow[],
  what: 'pasta' | 'projeto',
  selected?: number
) => Promise<boolean>

export function useTaskDirAsk(): TaskDirAsk {
  const { modal } = App.useApp()
  const { token } = theme.useToken()
  return (changes, what, selected = 1) =>
    new Promise((resolve) => {
      modal.confirm({
        title: 'Rodar com acesso total em outra pasta?',
        width: 480,
        focusable: { autoFocusButton: 'cancel' },
        icon: (
          <ShieldAlert
            size={22}
            strokeWidth={1.75}
            aria-hidden
            color={token.colorWarning}
            style={{ marginInlineEnd: 12, flexShrink: 0 }}
          />
        ),
        content: <TaskDirChangeBody changes={changes} what={what} selected={selected} />,
        okText: 'Rodar na pasta nova',
        cancelText: 'Manter a pasta',
        onOk: () => resolve(true),
        onCancel: () => resolve(false)
      })
    })
}

export function useTaskDirConfirm(): TaskDirConfirm {
  const ask = useTaskDirAsk()
  return async (taskId, patch) => {
    const changes = await window.api.taskDirChanges(taskId, patch)
    if (changes.length === 0) return true
    return ask(changes, patch.project_id !== undefined ? 'projeto' : 'pasta')
  }
}

export function useTaskDirPick(): (taskId: number, current: string | null) => Promise<boolean> {
  const confirmDir = useTaskDirConfirm()
  return async (taskId, current) => {
    const dir = await window.api.pickWorkflowDirectory(current)
    if (!dir || !(await confirmDir(taskId, { working_dir: dir }))) return false
    await window.api.terminalSetTaskWorkspace(taskId, { working_dir: dir }, { confirmDir: true })
    return true
  }
}
