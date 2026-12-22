import type { GitStatusResult } from '@shared/gitTypes'
import { useLiveLoad, type LiveLoad } from './useLiveLoad'
import { useWindowFocus } from './useWindowFocus'

export function useGitStatus(taskId: number | null): LiveLoad<GitStatusResult> {
  const live = useLiveLoad(
    taskId === null ? null : String(taskId),
    () => window.api.gitStatus(taskId as number),
    { what: 'o git da tarefa', on: { tasks: true }, firstError: 'state' }
  )
  useWindowFocus(taskId === null ? null : live.reload)
  return live
}
