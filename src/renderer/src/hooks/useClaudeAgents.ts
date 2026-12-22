import { useCallback, useMemo, useRef, useState } from 'react'
import { App } from 'antd'
import type { Agent, ClaudeItem } from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { unstoredClaudeAgents } from '@renderer/components/workflow/catalog'
import { useClaudeDiscovery } from './useWorkflows'

export interface UseClaudeAgentsReturn {
  found: ClaudeItem[]
  pending: ClaudeItem[]
  busy: boolean
  adopt: (name: string) => Promise<Agent | null>
}

export function useClaudeAgents(agents: Agent[] | null): UseClaudeAgentsReturn {
  const { message } = App.useApp()
  const { found } = useClaudeDiscovery()
  const pending = useMemo(
    () => unstoredClaudeAgents(agents ?? [], found.agents),
    [agents, found.agents]
  )

  const inFlight = useRef(new Map<string, Promise<Agent | null>>())
  const [busy, setBusy] = useState(false)

  const adopt = useCallback(
    (name: string): Promise<Agent | null> => {
      const stored = agents?.find((a) => a.source === 'claude' && a.external_name === name)
      if (stored) return Promise.resolve(stored)
      const running = inFlight.current.get(name)
      if (running) return running
      setBusy(true)
      const request = window.api
        .createAgent({
          name,
          description: found.agents.find((i) => i.name === name)?.description ?? '',
          source: 'claude',
          external_name: name
        })
        .catch((error: unknown) => {
          message.error(`Não consegui usar o agente ${name}: ${errorMessage(error)}`)
          return null
        })
        .finally(() => {
          inFlight.current.delete(name)
          setBusy(inFlight.current.size > 0)
        })
      inFlight.current.set(name, request)
      return request
    },
    [agents, found.agents, message]
  )

  return { found: found.agents, pending, busy, adopt }
}
