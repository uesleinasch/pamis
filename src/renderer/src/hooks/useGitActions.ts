import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GitFile, GitOpResult, GitStatusResult } from '@shared/gitTypes'

export type GitAction = 'stage' | 'unstage' | 'commit' | 'push' | 'publish' | 'fetch' | 'pull'

export interface GitActions {
  busy: GitAction | null
  stage: (files: GitFile[] | null) => Promise<GitOpResult | null>
  unstage: (files: GitFile[] | null) => Promise<GitOpResult | null>
  commit: (message: string) => Promise<GitOpResult | null>
  push: () => Promise<GitOpResult | null>
  publish: () => Promise<GitOpResult | null>
  fetch: (auto?: boolean) => Promise<GitOpResult | null>
  pull: () => Promise<GitOpResult | null>
}

export function useGitActions(
  taskId: number | null,
  mutate: (status: GitStatusResult) => void
): GitActions {
  const [busy, setBusy] = useState<GitAction | null>(null)
  const inFlight = useRef(0)
  const currentTask = useRef(taskId)
  useEffect(() => {
    currentTask.current = taskId
  }, [taskId])

  const perform = useCallback(
    async (action: GitAction, call: (id: number) => Promise<GitOpResult>) => {
      if (taskId === null) return null
      inFlight.current++
      setBusy(action)
      try {
        const result = await call(taskId)
        if (result.status && currentTask.current === taskId) mutate(result.status)
        return result
      } finally {
        if (--inFlight.current === 0) setBusy(null)
      }
    },
    [taskId, mutate]
  )

  return useMemo(
    () => ({
      busy,
      stage: (files) =>
        perform('stage', (id) => window.api.gitStage(id, files && files.map((f) => f.path))),
      unstage: (files) =>
        perform('unstage', (id) =>
          window.api.gitUnstage(
            id,
            files && files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path]))
          )
        ),
      commit: (message) => perform('commit', (id) => window.api.gitCommit(id, message)),
      push: () => perform('push', (id) => window.api.gitPush(id)),
      publish: () => perform('publish', (id) => window.api.gitPublish(id)),
      fetch: (auto = false) => perform('fetch', (id) => window.api.gitFetch(id, { auto })),
      pull: () => perform('pull', (id) => window.api.gitPull(id))
    }),
    [busy, perform]
  )
}
