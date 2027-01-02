import type {
  Agent,
  Team,
  TeamMember,
  Workflow,
  WorkflowEffort,
  WorkflowNode,
  WorkflowStepSessionMode
} from '@shared/types'
import { dirname } from 'node:path'
import {
  effectiveRunSettings,
  FULL_ACCESS,
  jsonOutputFields,
  outputJsonSchema,
  resolveMaxTurns,
  resolveModel
} from '@shared/workflowGraph'
import { HELPER_AGENTS_INSTRUCTION, memberIdentity } from '@shared/teamTree'
import { agentHandle } from '@shared/claudeAgents'
import { PERMISSION_TOOL } from './permissionPrompt'
import { ASK_USER_TOOL } from './askUser'
import type { ClaudeAgentDefinition } from './claudeDiscovery'

export { agentHandle, FULL_ACCESS, memberIdentity }

export const MCP_SERVER_NAME = 'pamis'
export const MCP_SERVER_TOOLS = `mcp__${MCP_SERVER_NAME}`
const LEGACY_TOOL_PREFIX = /^mcp__(crafytask|ticktask)(?=__|$)/

export const currentMcpTool = (tool: string): string =>
  tool.replace(LEGACY_TOOL_PREFIX, MCP_SERVER_TOOLS)
export const DELEGATE_TOOL = `${MCP_SERVER_TOOLS}__delegate_to_member`
export const PERMISSION_PROMPT_TOOL = `${MCP_SERVER_TOOLS}__${PERMISSION_TOOL}`

export interface MemberContext {
  member: TeamMember
  teamName: string
  boss: TeamMember | null
  reports: TeamMember[]
  delegationBlocked?: boolean
  support?: { handle: string; name: string; whenToUse: string }[]
}

export interface StepSession {
  mode: WorkflowStepSessionMode
  id: string | null
  previousIdentity?: string | null
}

/** MAX_ARG_STRLEN do Linux (32 páginas, com o NUL final): argumento maior falha com E2BIG. */
export const MAX_ARG_BYTES = 32 * 4096 - 1

export interface ClaudeStepInput {
  mcpConfigPath: string
  agentsFile?: string | null
  node?: WorkflowNode | null
  agent?: Agent | null
  supportAgents?: { agent: Agent; whenToUse: string }[]
  installedAgents?: string[]
  /** Arquivos dos agentes do Claude Code do passo; com lean_steps, o passo não os acha sozinho. */
  claudeAgents?: Record<string, ClaudeAgentDefinition>
  member?: MemberContext | null
  workflow?:
    | (Pick<Workflow, 'default_model' | 'permission_mode'> & {
        allowed_tools?: string[]
        lean_steps?: boolean
        helper_agents?: boolean
        step_toolset?: boolean
        short_output?: boolean
      })
    | null
  team?:
    | (Pick<Team, 'default_model' | 'permission_mode'> & { max_step_turns?: number | null })
    | null
  taskModel?: string | null
  taskTools?: string | null
  /** Contexto do projeto de uma execução com entrega; fica fora do stepIdentity, como taskTools. */
  projectContext?: string | null
  /** Arquivo do material longo do passo, na pasta da execução. */
  longOutputFile?: string | null
  pluginDir?: string | null
  // Só com o MCP no ar: sem a tool, o Claude Code sai com erro.
  permissionPrompt?: boolean
  commandGuard?: string | null
  session?: StepSession | null
  budget?: {
    stepUsd?: number | null
    runRemainingUsd?: number | null
    sessionSpentUsd?: number
  }
}

export function canDelegate(input: ClaudeStepInput): boolean {
  const ctx = input.member
  if (!ctx || ctx.delegationBlocked) return false
  return ctx.member.can_delegate && input.node?.can_delegate !== false && ctx.reports.length > 0
}

export function supportHandles(
  support: NonNullable<ClaudeStepInput['supportAgents']>
): NonNullable<MemberContext['support']> {
  return support.flatMap(({ agent, whenToUse }) => {
    const handle = agentHandle(agent)
    return handle ? [{ handle, name: agent.name, whenToUse }] : []
  })
}

export function closedAgentList(input: ClaudeStepInput): boolean {
  return !!input.member && (input.supportAgents?.length ?? 0) > 0
}

export function deniedAgents(input: ClaudeStepInput, installed: string[]): string[] {
  if (!closedAgentList(input)) return []
  const allowed = new Set(
    [input.agent, ...(input.supportAgents ?? []).map((s) => s.agent)].map(
      (a) => a && agentHandle(a)
    )
  )
  return installed.filter((name) => !allowed.has(name))
}

const SUPPORT_DISALLOWED_TOOLS = [
  'Agent',
  DELEGATE_TOOL,
  `${MCP_SERVER_TOOLS}__run_workflow`,
  `${MCP_SERVER_TOOLS}__${ASK_USER_TOOL}`
]

const READ_ONLY_TOOLS = ['Read', 'Grep', 'Glob']

export const HELPER_AGENTS: Record<string, object> = {
  'pamis-coletor': {
    description:
      'Busca e leitura com alvo claro: achar arquivos, ler trechos, procurar um texto com grep. Devolve só o que achou, com caminho e linha.',
    prompt:
      'Você coleta informação para outro agente. Faça só a busca ou a leitura pedida, sem decidir nem sugerir mudanças. Responda curto: o que achou, com caminho e linha, ou que não achou.',
    tools: READ_ONLY_TOOLS,
    model: 'claude-haiku-5-5',
    effort: 'low'
  },
  'pamis-resumidor': {
    description:
      'Resume material longo já gravado ou colado (diff, log, saída de teste ou de comando) num texto curto com o que importa.',
    prompt:
      'Você resume material longo para outro agente. Leia o que foi pedido e devolva só o essencial: erros, números, arquivos e linhas que importam. Não opine sobre o que fazer.',
    tools: READ_ONLY_TOOLS,
    model: 'claude-haiku-5-5',
    effort: 'low'
  }
}

function agentFlags(input: ClaudeStepInput): { name: string | null; json: string | null } {
  const definitions: Record<string, object> =
    input.node?.type === 'condicao' || input.workflow?.helper_agents === false
      ? {}
      : { ...HELPER_AGENTS }
  const main = input.agent
  const name = main ? agentHandle(main) : null
  if (main && name && main.source !== 'claude') {
    definitions[name] = {
      description: main.description.trim() || main.name,
      prompt: main.instructions
    }
  } else if (name && input.claudeAgents?.[name]) {
    definitions[name] = input.claudeAgents[name]
  }
  for (const { agent, whenToUse } of input.supportAgents ?? []) {
    if (agent.source === 'claude') {
      const handle = agentHandle(agent)
      const file = handle ? input.claudeAgents?.[handle] : undefined
      if (handle && file) {
        definitions[handle] = {
          ...file,
          description: whenToUse.trim() || file.description || agent.name,
          disallowedTools: [
            ...new Set([...(file.disallowedTools ?? []), ...SUPPORT_DISALLOWED_TOOLS])
          ]
        }
      }
      continue
    }
    definitions[`crafytask-agent-${agent.id}`] = {
      description: whenToUse.trim() || agent.description.trim() || agent.name,
      prompt: agent.instructions,
      ...(agent.model ? { model: agent.model } : {}),
      disallowedTools: SUPPORT_DISALLOWED_TOOLS
    }
  }
  return { name, json: Object.keys(definitions).length ? JSON.stringify(definitions) : null }
}

/** JSON do --agents que não cabe num argumento: vai para arquivo (o CLI aceita o caminho com -p). */
export function oversizedAgentsJson(input: ClaudeStepInput): string | null {
  const { json } = agentFlags(input)
  return json && Buffer.byteLength(json) > MAX_ARG_BYTES ? json : null
}

function identityOf(input: ClaudeStepInput): string | null {
  if (!input.member) return null
  return memberIdentity(input.member, canDelegate(input), {
    toolset: input.workflow?.step_toolset !== false,
    helpers: input.workflow?.helper_agents !== false
  })
}

export function stepIdentity(input: ClaudeStepInput): string {
  const agent = agentFlags(input)
  return JSON.stringify([agent.name, agent.json, identityOf(input)])
}

function stepBudget(budget: ClaudeStepInput['budget']): number | null {
  const limits = [budget?.stepUsd, budget?.runRemainingUsd].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  )
  return limits.length ? Math.max(0, Math.min(...limits)) + (budget?.sessionSpentUsd ?? 0) : null
}

/** No --resume, o total_cost_usd e o --max-budget-usd do Claude Code contam a sessão inteira, não só este passo. */
export const ownCostUsd = (reportedUsd: number, sessionSpentUsd: number): number =>
  reportedUsd >= sessionSpentUsd ? reportedUsd - sessionSpentUsd : reportedUsd

const budgetArgs = (budget: ClaudeStepInput['budget']): string[] => {
  const usd = stepBudget(budget)
  return usd === null ? [] : ['--max-budget-usd', String(usd)]
}

export const CONDITION_ARGS = [
  '--setting-sources',
  '',
  '--tools',
  '',
  '--disable-slash-commands',
  '--max-turns',
  '1',
  '--effort',
  'low'
]

const EFFORT_FLAG: Record<WorkflowEffort, string> = { baixo: 'low', medio: 'medium', alto: 'high' }

/** Sem user: tira plugins, skills, agentes, hooks e settings pessoais; os CLAUDE.md (global e do projeto) ficam. */
export const LEAN_SETTING_SOURCES = 'project,local'

export const outputInstruction = (file: string): string =>
  `A sua resposta final é o que o próximo passo recebe. Ela traz o resultado ou o veredito que o pedido exige, no formato pedido (inclusive a primeira linha, quando o pedido a define), e um resumo curto do que foi feito. Só o material longo de apoio (relatório completo, lista grande, log, plano detalhado) vai para o arquivo ${file}, e a resposta cita esse caminho.`

export function buildClaudeArgs(input: ClaudeStepInput): string[] {
  const args = ['-p', '--output-format', 'stream-json', '--verbose']

  const model = resolveModel({
    node: input.node?.model,
    agent: input.agent?.model,
    task: input.taskModel,
    workflow: input.workflow?.default_model,
    team: input.team?.default_model
  })
  if (model) args.push('--model', model)

  args.push('--mcp-config', input.mcpConfigPath, '--strict-mcp-config')

  // O runner grava o --mcp-config da condição sem servidores: o caminho fica só para orphanStepGroups.
  if (input.node?.type === 'condicao')
    return [...args, ...CONDITION_ARGS, ...budgetArgs(input.budget)]

  if (input.workflow?.lean_steps) args.push('--setting-sources', LEAN_SETTING_SOURCES)

  const session = input.session
  if (session && session.mode !== 'nova' && session.id) {
    args.push('--resume', session.id)
    if (session.mode === 'bifurcar') args.push('--fork-session')
    if (session.previousIdentity !== stepIdentity(input)) {
      args.push('--system-prompt-snapshot', 'off')
    }
  }

  const agent = agentFlags(input)
  if (agent.json) args.push('--agents', input.agentsFile ?? agent.json)
  if (agent.name) args.push('--agent', agent.name)

  if (input.pluginDir) args.push('--plugin-dir', input.pluginDir)

  const delegate = canDelegate(input)
  const longOutputFile = input.workflow?.short_output === false ? null : input.longOutputFile
  const system = [
    input.member
      ? identityOf(input)
      : input.workflow?.helper_agents !== false && HELPER_AGENTS_INSTRUCTION,
    longOutputFile && outputInstruction(longOutputFile),
    input.taskTools,
    input.projectContext
  ]
    .filter(Boolean)
    .join('\n\n')
  if (system) args.push('--append-system-prompt', system)

  const longDir = longOutputFile ? dirname(longOutputFile) : null
  if (longDir) args.push('--add-dir', longDir)

  if (effectiveRunSettings(input.workflow, input.team).fullAccess) {
    args.push('--dangerously-skip-permissions')
  } else {
    const allowed = new Set([
      MCP_SERVER_TOOLS,
      ...[input.agent, ...(input.supportAgents ?? []).map((s) => s.agent)]
        .flatMap((a) => a?.allowed_tools ?? [])
        .concat(input.workflow?.allowed_tools ?? [])
        .filter((tool) => !tool.trim().startsWith('-'))
        .map(currentMcpTool),
      // "//" abre caminho absoluto na regra de permissão do Claude Code; "/" seria relativo ao settings.
      ...(longDir ? [`Write(/${longDir}/**)`, `Edit(/${longDir}/**)`] : [])
    ])
    args.push('--permission-mode', 'default', '--allowedTools', ...allowed)
  }
  if (input.permissionPrompt) args.push('--permission-prompt-tool', PERMISSION_PROMPT_TOOL)
  if (input.commandGuard) args.push('--settings', commandGuardSettings(input.commandGuard))

  const disallowed = [
    ...(delegate ? [] : [DELEGATE_TOOL]),
    ...deniedAgents(input, input.installedAgents ?? []).map((name) => `Agent(${name})`)
  ]
  if (disallowed.length) args.push('--disallowedTools', ...disallowed)

  const maxTurns = resolveMaxTurns(input.node, input.team)
  if (maxTurns) args.push('--max-turns', String(maxTurns))
  if (input.node?.effort) args.push('--effort', EFFORT_FLAG[input.node.effort])
  const fields = jsonOutputFields(input.node)
  if (fields) args.push('--json-schema', JSON.stringify(outputJsonSchema(fields)))

  return [...args, ...budgetArgs(input.budget)]
}

const singleQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`

export const commandGuardCommand = (execPath: string, script: string): string =>
  `ELECTRON_RUN_AS_NODE=1 ${singleQuote(execPath)} ${singleQuote(script)}`

// O hook vê o comando antes de outros hooks o reescreverem (ex.: rtk), e o "ask" dele vence o
// "allow" deles e o --dangerously-skip-permissions; sem --permission-prompt-tool vira negação.
// O comando embutido no corpo de uma skill não passa pelo PreToolUse, só pelo PreSkillShellCommand
// (Claude Code 2.1.332+; antes disso ele roda sem guarda). Ali o "ask" bloqueia, sem perguntar.
export function commandGuardSettings(command: string): string {
  const guard = [{ matcher: 'Bash', hooks: [{ type: 'command', command, onFailure: 'block' }] }]
  return JSON.stringify({ hooks: { PreToolUse: guard, PreSkillShellCommand: guard } })
}

export function stepMcpConfig(opts: { url: string; token: string; timeoutMs: number }): string {
  return JSON.stringify({
    mcpServers: {
      [MCP_SERVER_NAME]: {
        type: 'http',
        url: opts.url,
        headers: { Authorization: `Bearer ${opts.token}` },
        timeout: opts.timeoutMs
      }
    }
  })
}
