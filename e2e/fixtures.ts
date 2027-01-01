import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { at, edge, until, type Json } from './harness'

type Mcp = (name: string, args: Json) => Promise<Json>

/** inicio → a (instrucao) → fim */
export const linear = (prompt: string): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'a', type: 'instrucao', position: at(280), prompt },
    { id: 'fim', type: 'fim', position: at(560) }
  ],
  edges: [edge('inicio', 'a'), edge('a', 'fim')]
})

/** inicio → membro → fim */
export const ofMember = (memberId: number, prompt = '{{entrada}}', node: Json = {}): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'membro', type: 'membro', position: at(280), member_id: memberId, prompt, ...node },
    { id: 'fim', type: 'fim', position: at(560) }
  ],
  edges: [edge('inicio', 'membro'), edge('membro', 'fim')]
})

/** inicio → agente → fim */
export const ofAgent = (agentId: number, prompt: string, node: Json = {}): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'a', type: 'agente', position: at(280), agent_id: agentId, prompt, ...node },
    { id: 'fim', type: 'fim', position: at(560) }
  ],
  edges: [edge('inicio', 'a'), edge('a', 'fim')]
})

/** inicio → a → fim marcado como falha */
export const failing = (): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'a', type: 'instrucao', position: at(280), prompt: 'x' },
    { id: 'fim', type: 'fim', position: at(560), result: 'falhou' }
  ],
  edges: [edge('inicio', 'a'), edge('a', 'fim')]
})

/** inicio → a → c (contém ECO, sempre sim) -sim→ a (max_loops n); -nao→ fim */
export const loop = (n: number, prompt = 'volta'): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'a', type: 'instrucao', position: at(280), prompt },
    {
      id: 'c',
      type: 'condicao',
      position: at(560),
      condition: { type: 'regra', rule: 'contem', value: 'ECO' }
    },
    { id: 'fim', type: 'fim', position: at(840) }
  ],
  edges: [
    edge('inicio', 'a'),
    edge('a', 'c'),
    { ...edge('c', 'a', 'sim'), max_loops: n },
    edge('c', 'fim', 'nao')
  ]
})

/** inicio → q (Pergunta confirmar) -sim→ a → fim; -nao→ fim */
export const asking = (prompt: string): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'q', type: 'pergunta', position: at(280), prompt: 'Seguir?', ask: 'confirmar' },
    { id: 'a', type: 'instrucao', position: at(560), prompt },
    { id: 'fim', type: 'fim', position: at(840) }
  ],
  edges: [edge('inicio', 'q'), edge('q', 'a', 'sim'), edge('q', 'fim', 'nao'), edge('a', 'fim')]
})

/** Faz as duas chamadas do confirm_token: o preview e a confirmação. */
export async function confirmed(mcp: Mcp, fail: Mcp, name: string, args: Json): Promise<Json> {
  const preview = await fail(name, args)
  if (preview.code !== 'needs_confirmation') {
    throw new Error(`${name} devia pedir confirmação: ${JSON.stringify(preview)}`)
  }
  return mcp(name, { ...args, confirm_token: preview.confirm_token })
}

export const tempDir = (prefix = 'pamis-e2e-pasta-'): string => mkdtempSync(join(tmpdir(), prefix))

/** Linhas da saída do Claude falso com CHAMAR: [{ ok, ...payload }] na ordem das chamadas. */
export const toolReplies = (output: string): Json[] =>
  output
    .split('\n')
    .filter((line) => /^(TOOL|ERRO) /.test(line))
    .map((line) => ({ ok: line.startsWith('TOOL '), ...JSON.parse(line.slice(5)) }))

export const ACTIVE = ['fila', 'rodando', 'pausada', 'aguardando']

export interface Api {
  active: (filters?: Json) => Promise<Json[]>
  write: (name: string, graph: Json, extra?: Json) => Promise<number>
  run: (workflowId: number, input?: string, extra?: Json) => Promise<number>
  cancel: (runId: number) => Promise<Json>
  cancelAll: () => Promise<true>
  agent: (name: string, fields?: Json) => Promise<number>
  team: (name: string, fields?: Json) => Promise<number>
  member: (teamId: number, role: string, agentId: number, fields?: Json) => Promise<number>
}

/** Atalhos de workflow, time e agente sobre o MCP do app de teste. */
export function api(mcp: Mcp, fail: Mcp): Api {
  const active = async (filters: Json = {}): Promise<Json[]> =>
    (await mcp('workflow_runs', { action: 'list', status: ACTIVE, limit: 100, ...filters })).runs
  return {
    active,
    async write(name: string, graph: Json, extra: Json = {}): Promise<number> {
      const args = { name, graph, ...extra }
      const risky = extra.permission_mode === 'total' || extra.working_dir !== undefined
      const reply = risky
        ? await confirmed(mcp, fail, 'write_workflow', args)
        : await mcp('write_workflow', args)
      return reply.workflow.id
    },
    async run(workflowId: number, input?: string, extra: Json = {}): Promise<number> {
      return (await mcp('run_workflow', { workflow_id: workflowId, input, ...extra })).run_id
    },
    cancel: (runId: number): Promise<Json> =>
      mcp('workflow_runs', { action: 'cancel', run_id: runId }),
    /** Cancela tudo o que está ativo até não sobrar nada (a fila anda a cada cancelamento). */
    cancelAll: (): Promise<true> =>
      until('nenhuma execução ativa', async () => {
        const runs = await active()
        for (const run of runs) await mcp('workflow_runs', { action: 'cancel', run_id: run.id })
        return runs.length === 0
      }),
    async agent(name: string, fields: Json = {}): Promise<number> {
      return (
        await mcp('manage_agents', {
          kind: 'agent',
          action: 'create',
          fields: { name, instructions: 'Faça o que o prompt pede.', ...fields }
        })
      ).id
    },
    async team(name: string, fields: Json = {}): Promise<number> {
      const args = {
        entity: 'team',
        action: 'create',
        fields: { default_model: 'Haiku 5.5', name, ...fields }
      }
      const risky = fields.permission_mode === 'total' || fields.working_dir !== undefined
      return (
        risky ? await confirmed(mcp, fail, 'manage_teams', args) : await mcp('manage_teams', args)
      ).id
    },
    async member(
      teamId: number,
      role: string,
      agentId: number,
      fields: Json = {}
    ): Promise<number> {
      return (
        await mcp('manage_teams', {
          entity: 'member',
          action: 'create',
          team_id: teamId,
          fields: { role, responsibility: 'Testa.', agent_id: agentId, ...fields }
        })
      ).member.id
    }
  }
}
