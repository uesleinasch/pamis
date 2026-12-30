import { useCallback, useEffect, useState } from 'react'
import { TOOL_ID } from '@shared/recommendedTools'
import type { ClaudeTool } from '@shared/types'

export interface ClaudeToolsLoad {
  /** null enquanto a descoberta não respondeu com sucesso. */
  tools: ClaudeTool[] | null
  failed: boolean
  reload: () => void
}

export function useClaudeTools(projectId: number | null): ClaudeToolsLoad {
  const [state, setState] = useState<{
    projectId: number | null
    tools: ClaudeTool[] | null
    failed: boolean
  }>({ projectId, tools: null, failed: false })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    window.api
      .discoverClaudeTools(projectId)
      .then((tools) => {
        const valid = tools.filter(({ id }) => TOOL_ID.test(id))
        if (current) setState({ projectId, tools: valid, failed: false })
      })
      .catch((error: unknown) => {
        console.error('Falha ao procurar as ferramentas do Claude Code:', error)
        if (current) setState({ projectId, tools: null, failed: true })
      })
    return () => {
      current = false
    }
  }, [projectId, attempt])

  const reload = useCallback(() => {
    setState((previous) => ({ ...previous, failed: false }))
    setAttempt((n) => n + 1)
  }, [])
  const fresh = state.projectId === projectId
  return { tools: fresh ? state.tools : null, failed: fresh && state.failed, reload }
}
