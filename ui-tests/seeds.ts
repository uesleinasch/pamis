import type { Json, Pamis } from './app'

export const at = (x: number, y = 0): Json => ({ x, y })
export const edge = (
  source: string,
  target: string,
  output?: 'sim' | 'nao',
  extra: Json = {}
): Json => ({
  id: `${source}-${target}-${output ?? ''}`,
  source,
  target,
  ...(output ? { output } : {}),
  ...extra
})

/** Início → passo(s) → Fim, em linha. */
export function line(...steps: Json[]): Json {
  const nodes = [
    { id: 'inicio', type: 'inicio', position: at(0) },
    ...steps.map((s, i) => ({ id: `p${i + 1}`, position: at(280 * (i + 1)), ...s })),
    { id: 'fim', type: 'fim', position: at(280 * (steps.length + 1)), result: 'ok' }
  ]
  const ids = nodes.map((n) => n.id as string)
  return { nodes, edges: ids.slice(1).map((id, i) => edge(ids[i], id)) }
}

export async function seedAgent(
  app: Pamis,
  name = 'Revisor E2E',
  extra: Json = {}
): Promise<number> {
  const agent = await app.mcp('manage_agents', {
    kind: 'agent',
    action: 'create',
    fields: { name, instructions: 'Revise o que o prompt pede.', ...extra }
  })
  return (agent.agent?.id ?? agent.id) as number
}

export async function seedSkill(
  app: Pamis,
  name = 'checar-lint',
  agentId?: number
): Promise<number> {
  const skill = await app.mcp('manage_agents', {
    kind: 'skill',
    action: 'create',
    fields: { name, description: 'Roda o lint.', body: 'Rode `npm run lint` e leia a saída.' }
  })
  const id = (skill.skill?.id ?? skill.id) as number
  if (agentId)
    await app.mcp('manage_agents', {
      kind: 'agent',
      action: 'update',
      id: agentId,
      fields: { skill_ids: [id] }
    })
  return id
}

export async function seedTeam(
  app: Pamis,
  agentId: number,
  name = 'Squad E2E'
): Promise<{ team: number; lead: number; engineer: number }> {
  const team = (
    await app.mcp('manage_teams', {
      entity: 'team',
      action: 'create',
      fields: { default_model: 'Haiku 5.5', name }
    })
  ).id as number
  const member = async (fields: Json): Promise<number> =>
    (
      await app.mcp('manage_teams', {
        entity: 'member',
        action: 'create',
        team_id: team,
        fields: { responsibility: 'Entrega.', agent_id: agentId, ...fields }
      })
    ).member.id as number
  const lead = await member({ role: 'Tech Lead' })
  const engineer = await member({ role: 'Engenheiro', reports_to_member_id: lead })
  return { team, lead, engineer }
}

export async function seedWorkflow(
  app: Pamis,
  name: string,
  graph: Json,
  extra: Json = {}
): Promise<number> {
  return (await app.mcp('write_workflow', { name, graph, ...extra })).workflow.id as number
}

export const ecoGraph = (agentId: number, prompt = '{{entrada}}'): Json =>
  line({ type: 'agente', agent_id: agentId, title: 'Revisar', prompt })

export const askGraph = (question = 'Publicar agora?'): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'perg', type: 'pergunta', position: at(280), prompt: question, ask: 'confirmar' },
    { id: 'ok', type: 'fim', position: at(560, -120), result: 'ok' },
    { id: 'falhou', type: 'fim', position: at(560, 120), result: 'falhou' }
  ],
  edges: [edge('inicio', 'perg'), edge('perg', 'ok', 'sim'), edge('perg', 'falhou', 'nao')]
})

export async function seedTask(
  app: Pamis,
  title = 'Tarefa E2E',
  extra: Json = {}
): Promise<number> {
  const task = await app.mcp('create_task', { name: title, status: 'proximas', ...extra })
  return (task.task?.id ?? task.id) as number
}

export const runWorkflow = async (
  app: Pamis,
  workflowId: number,
  input?: string
): Promise<number> =>
  (await app.mcp('run_workflow', { workflow_id: workflowId, input })).run_id as number

export const getRun = (app: Pamis, runId: number): Promise<Json> =>
  app.mcp('workflow_runs', { action: 'get', run_id: runId })
