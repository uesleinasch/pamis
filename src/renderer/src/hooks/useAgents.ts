import type { Agent, AgentUsage } from '@shared/types'
import { useLiveLoad } from './useLiveLoad'

export interface UseAgentsReturn {
  agents: Agent[] | null
  usage: Map<number, AgentUsage>
}

const NO_USAGE = new Map<number, AgentUsage>()

async function loadAgents(): Promise<UseAgentsReturn> {
  const [agents, used] = await Promise.all([window.api.listAgents(), window.api.listAgentUsage()])
  return { agents, usage: new Map(used.map((u) => [u.agent_id, u])) }
}

export function useAgents(): UseAgentsReturn {
  const { data } = useLiveLoad('agents', loadAgents, {
    what: 'os agentes',
    on: { workflows: true }
  })
  return data ?? { agents: null, usage: NO_USAGE }
}
