import {
  DELEGATION_RULE_INSTRUCTION,
  HELPER_AGENTS_INSTRUCTION,
  LEAD_CHECK_INSTRUCTION,
  LONG_STEP_INSTRUCTION,
  REPORT_CHECK_INSTRUCTION,
  TOOLSET_INSTRUCTION
} from '@shared/teamTree'
import { describe, expect, it } from 'vitest'
import type { Agent, TeamMember, WorkflowNode } from '@shared/types'
import {
  DELEGATE_TOOL,
  HELPER_AGENTS,
  LEAN_SETTING_SOURCES,
  MAX_ARG_BYTES,
  agentHandle,
  buildClaudeArgs,
  ownCostUsd,
  outputInstruction,
  commandGuardCommand,
  commandGuardSettings,
  closedAgentList,
  deniedAgents,
  memberIdentity,
  oversizedAgentsJson,
  stepIdentity,
  stepMcpConfig,
  supportHandles,
  type ClaudeStepInput,
  type MemberContext
} from './claudeArgs'

const agent = (over: Partial<Agent> = {}): Agent => ({
  id: 7,
  team_id: null,
  name: 'Engenheiro',
  description: 'Escreve código',
  instructions: 'Você escreve código limpo.',
  model: null,
  allowed_tools: [],
  source: 'local',
  external_name: null,
  skill_ids: [],
  created_at: '',
  updated_at: '',
  ...over
})

const member = (over: Partial<TeamMember> = {}): TeamMember => ({
  id: 1,
  team_id: 1,
  role: 'CEO',
  responsibility: 'Define prioridades',
  agent_id: 7,
  reports_to_member_id: null,
  can_delegate: true,
  iterative: false,
  pos_x: 0,
  pos_y: 0,
  workflow_ids: [],
  created_at: '',
  updated_at: '',
  ...over
})

const node = (over: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id: 'n1',
  type: 'agente',
  position: { x: 0, y: 0 },
  ...over
})

const base: ClaudeStepInput = { mcpConfigPath: '/run/1/mcp.json' }

const flag = (args: string[], name: string): string | undefined => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}

const leader = member()
const engineer = member({
  id: 2,
  role: 'Engenheiro',
  responsibility: 'Implementa',
  reports_to_member_id: 1
})
const ctx = (over: Partial<MemberContext> = {}): MemberContext => ({
  member: leader,
  teamName: 'Produto',
  boss: null,
  reports: [engineer],
  ...over
})

describe('buildClaudeArgs', () => {
  it('roda sem interface e lê eventos', () => {
    const args = buildClaudeArgs(base)
    expect(args.slice(0, 4)).toEqual(['-p', '--output-format', 'stream-json', '--verbose'])
  })

  it('o prompt vai por stdin: nenhum argumento posicional', () => {
    const args = buildClaudeArgs({
      ...base,
      team: { default_model: null, permission_mode: null }
    })
    expect(args).not.toContain('--')
    expect(args.at(-1)).toBe(DELEGATE_TOOL)
  })

  it('modelo do nó vence agente, workflow e time; sem nenhum, não passa --model', () => {
    const args = buildClaudeArgs({
      ...base,
      node: node({ model: 'opus' }),
      agent: agent({ model: 'sonnet' }),
      workflow: { default_model: 'haiku', permission_mode: null },
      team: { default_model: 'haiku', permission_mode: null }
    })
    expect(flag(args, '--model')).toBe('opus')
    expect(flag(buildClaudeArgs({ ...base, agent: agent({ model: 'sonnet' }) }), '--model')).toBe(
      'sonnet'
    )
    expect(buildClaudeArgs(base)).not.toContain('--model')
  })

  it('modelo da task vence workflow e time, e perde para o agente', () => {
    const input = {
      ...base,
      taskModel: 'claude-opus-5-6',
      workflow: { default_model: 'haiku', permission_mode: null },
      team: { default_model: 'haiku', permission_mode: null }
    }
    expect(flag(buildClaudeArgs(input), '--model')).toBe('claude-opus-5-6')
    const withAgent = { ...input, agent: agent({ model: 'claude-sonnet-5-6' }) }
    expect(flag(buildClaudeArgs(withAgent), '--model')).toBe('claude-sonnet-5-6')
  })

  it('agente local vai por --agents com --agent', () => {
    const args = buildClaudeArgs({ ...base, agent: agent() })
    expect(flag(args, '--agent')).toBe('crafytask-agent-7')
    expect(JSON.parse(flag(args, '--agents')!)).toEqual({
      ...HELPER_AGENTS,
      'crafytask-agent-7': { description: 'Escreve código', prompt: 'Você escreve código limpo.' }
    })
  })

  it('agente local grande demais para um argumento vai por arquivo', () => {
    expect(oversizedAgentsJson({ ...base, agent: agent() })).toBeNull()
    expect(
      oversizedAgentsJson({ ...base, agent: agent({ source: 'claude', external_name: 'x' }) })
    ).toBeNull()
    const big = agent({ instructions: 'ação '.repeat(MAX_ARG_BYTES / 6) })
    const json = oversizedAgentsJson({ ...base, agent: big })
    expect(json && JSON.parse(json)['crafytask-agent-7'].prompt).toBe(big.instructions)
    const args = buildClaudeArgs({ ...base, agent: big, agentsFile: '/run/1/5.agents.json' })
    expect(flag(args, '--agents')).toBe('/run/1/5.agents.json')
    expect(flag(args, '--agent')).toBe('crafytask-agent-7')
  })

  it('agente instalado no Claude Code vai só por --agent; o --agents leva só os apoios da Pamis', () => {
    const args = buildClaudeArgs({
      ...base,
      agent: agent({ source: 'claude', external_name: 'code-reviewer' })
    })
    expect(flag(args, '--agent')).toBe('code-reviewer')
    expect(JSON.parse(flag(args, '--agents')!)).toEqual(HELPER_AGENTS)
  })

  it('todo passo de trabalho leva os apoios da Pamis em Haiku, só leitura e esforço baixo; a condição não', () => {
    const helpers = JSON.parse(flag(buildClaudeArgs(base), '--agents')!)
    expect(Object.keys(helpers)).toEqual(['pamis-coletor', 'pamis-resumidor'])
    for (const def of Object.values(helpers) as Record<string, unknown>[]) {
      expect(def).toMatchObject({
        model: 'claude-haiku-5-5',
        effort: 'low',
        tools: ['Read', 'Grep', 'Glob']
      })
    }
    for (const type of ['agente', 'instrucao', 'membro'] as const) {
      expect(flag(buildClaudeArgs({ ...base, node: node({ type }) }), '--agents')).toBeDefined()
    }
    expect(buildClaudeArgs({ ...base, node: node({ type: 'condicao' }) })).not.toContain('--agents')
    expect(flag(buildClaudeArgs(base), '--append-system-prompt')).toBe(HELPER_AGENTS_INSTRUCTION)
    expect(HELPER_AGENTS_INSTRUCTION).toMatch(
      /pamis-coletor[^]*pamis-resumidor[^]*Decisão, código e revisão ficam com você/
    )
  })

  it('skills locais por --plugin-dir', () => {
    const args = buildClaudeArgs({ ...base, pluginDir: '/data/workflow-plugin/3' })
    expect(flag(args, '--plugin-dir')).toBe('/data/workflow-plugin/3')
    expect(buildClaudeArgs(base)).not.toContain('--plugin-dir')
  })

  it('MCP do passo com --strict-mcp-config', () => {
    const args = buildClaudeArgs(base)
    expect(flag(args, '--mcp-config')).toBe('/run/1/mcp.json')
    expect(args[args.indexOf('--mcp-config') + 2]).toBe('--strict-mcp-config')
  })

  it('identidade do membro por --append-system-prompt', () => {
    const args = buildClaudeArgs({
      ...base,
      member: ctx({ member: engineer, boss: leader, reports: [] })
    })
    expect(flag(args, '--append-system-prompt')).toBe(
      `Você é Engenheiro do time Produto.\nSua responsabilidade: Implementa\nVocê responde a CEO.\n${REPORT_CHECK_INSTRUCTION}\n${TOOLSET_INSTRUCTION}\n${LONG_STEP_INSTRUCTION}\n${HELPER_AGENTS_INSTRUCTION}`
    )
  })

  it('membro que delega recebe a regra de delegar no --append-system-prompt', () => {
    const args = buildClaudeArgs({ ...base, member: ctx() })
    expect(flag(args, '--append-system-prompt')).toContain(DELEGATION_RULE_INSTRUCTION)
  })

  it('ferramentas da tarefa entram no prompt de sistema, sem mudar permissão nem MCP', () => {
    const plain = buildClaudeArgs(base)
    const args = buildClaudeArgs({ ...base, taskTools: 'Use skill:tdd.' })
    expect(flag(args, '--append-system-prompt')).toBe(
      `${HELPER_AGENTS_INSTRUCTION}\n\nUse skill:tdd.`
    )
    const at = args.indexOf('--append-system-prompt')
    const plainAt = plain.indexOf('--append-system-prompt')
    expect([...args.slice(0, at), ...args.slice(at + 2)]).toEqual([
      ...plain.slice(0, plainAt),
      ...plain.slice(plainAt + 2)
    ])

    const member = ctx({ member: engineer, boss: leader, reports: [] })
    const both = flag(
      buildClaudeArgs({ ...base, member, taskTools: 'Use skill:tdd.' }),
      '--append-system-prompt'
    )
    expect(both).toMatch(/^Você é Engenheiro[^]*\n\nUse skill:tdd\.$/)
  })

  it('contexto do projeto entra por último no prompt de sistema, sem mudar o resto nem a identidade', () => {
    const plain = buildClaudeArgs(base)
    const args = buildClaudeArgs({ ...base, projectContext: 'Projeto: Loja' })
    expect(flag(args, '--append-system-prompt')).toBe(
      `${HELPER_AGENTS_INSTRUCTION}\n\nProjeto: Loja`
    )
    const at = args.indexOf('--append-system-prompt')
    const plainAt = plain.indexOf('--append-system-prompt')
    expect([...args.slice(0, at), ...args.slice(at + 2)]).toEqual([
      ...plain.slice(0, plainAt),
      ...plain.slice(plainAt + 2)
    ])

    const member = ctx({ member: engineer, boss: leader, reports: [] })
    const input = { ...base, member, taskTools: 'Use skill:tdd.' }
    expect(
      flag(buildClaudeArgs({ ...input, projectContext: 'Projeto: Loja' }), '--append-system-prompt')
    ).toMatch(/^Você é Engenheiro[^]*\n\nUse skill:tdd\.\n\nProjeto: Loja$/)
    expect(stepIdentity({ ...input, projectContext: 'Projeto: Loja' })).toBe(stepIdentity(input))
  })

  it('tira a tool de delegação de quem não pode delegar', () => {
    const blocked = (input: ClaudeStepInput): boolean =>
      flag(buildClaudeArgs(input), '--disallowedTools') === DELEGATE_TOOL
    expect(blocked({ ...base, member: ctx() })).toBe(false)
    expect(blocked(base)).toBe(true)
    expect(blocked({ ...base, member: ctx({ reports: [] }) })).toBe(true)
    expect(blocked({ ...base, member: ctx({ member: member({ can_delegate: false }) }) })).toBe(
      true
    )
    expect(blocked({ ...base, member: ctx({ delegationBlocked: true }) })).toBe(true)
    expect(
      blocked({ ...base, member: ctx(), node: node({ type: 'membro', can_delegate: false }) })
    ).toBe(true)
  })

  it('permissão restrita libera o MCP e as ferramentas do agente', () => {
    const args = buildClaudeArgs({
      ...base,
      agent: agent({ allowed_tools: ['Read', 'Bash(git log:*)'] }),
      team: { default_model: null, permission_mode: null }
    })
    expect(flag(args, '--permission-mode')).toBe('default')
    const from = args.indexOf('--allowedTools') + 1
    expect(args.slice(from, from + 3)).toEqual(['mcp__pamis', 'Read', 'Bash(git log:*)'])
    expect(args).not.toContain('--dangerously-skip-permissions')
  })

  it('item de allowed_tools que começa com "-" nunca vira flag', () => {
    const args = buildClaudeArgs({
      ...base,
      agent: agent({ allowed_tools: ['--dangerously-skip-permissions', ' -p', 'Read'] })
    })
    expect(args).not.toContain('--dangerously-skip-permissions')
    expect(args).not.toContain(' -p')
    const from = args.indexOf('--allowedTools') + 1
    expect(args.slice(from)).toEqual([
      'mcp__pamis',
      'Read',
      '--disallowedTools',
      'mcp__pamis__delegate_to_member'
    ])
  })

  it('tools salvas com o nome antigo do MCP passam a apontar para pamis', () => {
    const args = buildClaudeArgs({
      ...base,
      agent: agent({
        allowed_tools: ['mcp__crafytask', 'mcp__ticktask__get_task', 'mcp__crafytaskx', 'Read']
      })
    })
    const from = args.indexOf('--allowedTools') + 1
    expect(args.slice(from, args.indexOf('--disallowedTools'))).toEqual([
      'mcp__pamis',
      'mcp__pamis__get_task',
      'mcp__crafytaskx',
      'Read'
    ])
  })

  it('permissão restrita soma as ferramentas do workflow e pede o resto pelo Feed', () => {
    const args = buildClaudeArgs({
      ...base,
      workflow: {
        default_model: null,
        permission_mode: null,
        allowed_tools: ['WebFetch(domain:electronjs.org)', '--verbose-x']
      },
      agent: agent({ allowed_tools: ['Read'] }),
      permissionPrompt: true
    })
    const from = args.indexOf('--allowedTools') + 1
    expect(args.slice(from, from + 3)).toEqual([
      'mcp__pamis',
      'Read',
      'WebFetch(domain:electronjs.org)'
    ])
    expect(args).not.toContain('--verbose-x')
    expect(flag(args, '--permission-prompt-tool')).toBe('mcp__pamis__ask_permission')
    expect(buildClaudeArgs(base)).not.toContain('--permission-prompt-tool')
  })

  it('acesso total usa --dangerously-skip-permissions; o workflow vence o time', () => {
    const args = buildClaudeArgs({
      ...base,
      workflow: { default_model: null, permission_mode: 'total' },
      team: { default_model: null, permission_mode: 'restrita' },
      permissionPrompt: true
    })
    expect(args).toContain('--dangerously-skip-permissions')
    expect(args).not.toContain('--allowedTools')
    expect(args).not.toContain('--permission-mode')
    expect(flag(args, '--permission-prompt-tool')).toBe('mcp__pamis__ask_permission')
  })

  it('o hook de comando destrutivo vai em todo modo de permissão', () => {
    const command = commandGuardCommand(
      '/opt/TickTask App/ticktask',
      "/home/u/.config/it's/command-guard.js"
    )
    expect(command).toBe(
      "ELECTRON_RUN_AS_NODE=1 '/opt/TickTask App/ticktask' '/home/u/.config/it'\\''s/command-guard.js'"
    )
    for (const permission_mode of ['restrita', 'total'] as const) {
      const args = buildClaudeArgs({
        ...base,
        workflow: { default_model: null, permission_mode },
        commandGuard: command
      })
      const guard = [{ matcher: 'Bash', hooks: [{ type: 'command', command, onFailure: 'block' }] }]
      expect(JSON.parse(flag(args, '--settings')!)).toEqual({
        hooks: { PreToolUse: guard, PreSkillShellCommand: guard }
      })
    }
    expect(buildClaudeArgs(base)).not.toContain('--settings')
  })

  it('teto de gasto é o menor entre o do passo e o que sobra da run', () => {
    expect(
      flag(
        buildClaudeArgs({ ...base, budget: { stepUsd: 2, runRemainingUsd: 0.5 } }),
        '--max-budget-usd'
      )
    ).toBe('0.5')
    expect(flag(buildClaudeArgs({ ...base, budget: { stepUsd: 1.25 } }), '--max-budget-usd')).toBe(
      '1.25'
    )
    expect(buildClaudeArgs(base)).not.toContain('--max-budget-usd')
  })

  it('esforço do nó vira --effort low, medium ou high; vazio usa o padrão do modelo', () => {
    const effort = { baixo: 'low', medio: 'medium', alto: 'high' } as const
    for (const type of ['membro', 'agente', 'instrucao'] as const) {
      for (const [value, cli] of Object.entries(effort)) {
        const args = buildClaudeArgs({
          ...base,
          node: node({ type, effort: value as keyof typeof effort })
        })
        expect(flag(args, '--effort')).toBe(cli)
        expect(args.filter((a) => a === '--effort')).toHaveLength(1)
      }
    }
    expect(buildClaudeArgs({ ...base, node: node() })).not.toContain('--effort')
    expect(buildClaudeArgs({ ...base, node: node({ effort: null }) })).not.toContain('--effort')
    const condition = buildClaudeArgs({
      ...base,
      node: node({ type: 'condicao', effort: 'alto' })
    })
    expect(flag(condition, '--effort')).toBe('low')
    expect(condition.filter((a) => a === '--effort')).toHaveLength(1)
  })

  it('saída JSON do nó vira --json-schema com os campos; texto curto não passa esquema', () => {
    const output = {
      kind: 'json' as const,
      fields: [
        { name: 'veredito', type: 'texto' as const },
        { name: 'falhas', type: 'numero' as const }
      ]
    }
    for (const type of ['membro', 'agente', 'instrucao'] as const) {
      const schema = flag(
        buildClaudeArgs({ ...base, node: node({ type, output }) }),
        '--json-schema'
      )
      expect(JSON.parse(schema!)).toEqual({
        type: 'object',
        properties: { veredito: { type: 'string' }, falhas: { type: 'number' } },
        required: ['veredito', 'falhas'],
        additionalProperties: false
      })
    }
    expect(
      buildClaudeArgs({ ...base, node: node({ output: { ...output, kind: 'texto' } }) })
    ).not.toContain('--json-schema')
    expect(buildClaudeArgs({ ...base, node: node({ type: 'condicao', output }) })).not.toContain(
      '--json-schema'
    )
  })

  it('material longo: instrução com o arquivo, --add-dir da pasta e escrita liberada só nela', () => {
    const file = '/data/workflow-runs/7/passos/rev-12.md'
    const args = buildClaudeArgs({
      ...base,
      longOutputFile: file,
      agent: agent({ allowed_tools: ['Read'] })
    })
    expect(flag(args, '--append-system-prompt')).toBe(
      `${HELPER_AGENTS_INSTRUCTION}\n\n${outputInstruction(file)}`
    )
    expect(outputInstruction(file)).toContain(file)
    const [answer, longMaterial] = outputInstruction(file).split('Só o material longo de apoio')
    expect(answer).toContain('o resultado ou o veredito que o pedido exige')
    expect(answer).toContain('inclusive a primeira linha, quando o pedido a define')
    expect(answer).toContain('um resumo curto do que foi feito')
    expect(answer).not.toContain(file)
    expect(longMaterial).toContain(`vai para o arquivo ${file}`)
    expect(flag(args, '--add-dir')).toBe('/data/workflow-runs/7/passos')
    const from = args.indexOf('--allowedTools') + 1
    expect(args.slice(from, from + 4)).toEqual([
      'mcp__pamis',
      'Read',
      'Write(//data/workflow-runs/7/passos/**)',
      'Edit(//data/workflow-runs/7/passos/**)'
    ])
    const full = buildClaudeArgs({
      ...base,
      longOutputFile: file,
      workflow: { default_model: null, permission_mode: 'total' }
    })
    expect(flag(full, '--add-dir')).toBe('/data/workflow-runs/7/passos')
    expect(full).not.toContain('--allowedTools')
    expect(buildClaudeArgs(base)).not.toContain('--add-dir')
  })

  it('max_turns do nó vira --max-turns; sem valor, não limita', () => {
    for (const type of ['membro', 'agente', 'instrucao'] as const) {
      expect(
        flag(buildClaudeArgs({ ...base, node: node({ type, max_turns: 12 }) }), '--max-turns')
      ).toBe('12')
    }
    expect(buildClaudeArgs({ ...base, node: node() })).not.toContain('--max-turns')
    expect(buildClaudeArgs({ ...base, node: node({ max_turns: null }) })).not.toContain(
      '--max-turns'
    )
  })

  it('sem max_turns no nó, o membro e a delegação usam o limite do time', () => {
    const team = { default_model: null, permission_mode: null, max_step_turns: 60 }
    const turnsOf = (extra: Parameters<typeof node>[0]): string | undefined =>
      flag(buildClaudeArgs({ ...base, team, node: node(extra) }), '--max-turns')
    expect(turnsOf({ type: 'membro' })).toBe('60')
    expect(turnsOf({ type: 'membro', max_turns: 12 })).toBe('12')
    expect(turnsOf({ type: 'condicao' })).toBe('1')
    expect(
      buildClaudeArgs({ ...base, team: { ...team, max_step_turns: null }, node: node() })
    ).not.toContain('--max-turns')
  })

  it('condição por IA: um turno, esforço baixo, sem ferramentas, plugin, skills nem config do usuário', () => {
    const args = buildClaudeArgs({
      ...base,
      node: node({ type: 'condicao', model: 'claude-haiku-5-5', max_turns: 30 }),
      agent: agent({ allowed_tools: ['Bash'] }),
      member: ctx(),
      workflow: { default_model: null, permission_mode: 'total', allowed_tools: ['Edit'] },
      pluginDir: '/run/1/2.plugin',
      permissionPrompt: true,
      commandGuard: 'guard',
      taskTools: 'use a skill X',
      budget: { stepUsd: 0.5 }
    })
    expect(flag(args, '--model')).toBe('claude-haiku-5-5')
    expect(flag(args, '--mcp-config')).toBe('/run/1/mcp.json')
    expect(args).toContain('--strict-mcp-config')
    expect(flag(args, '--max-turns')).toBe('1')
    expect(flag(args, '--effort')).toBe('low')
    expect(flag(args, '--tools')).toBe('')
    expect(flag(args, '--setting-sources')).toBe('')
    expect(args).toContain('--disable-slash-commands')
    expect(flag(args, '--max-budget-usd')).toBe('0.5')
    for (const absent of [
      '--plugin-dir',
      '--agents',
      '--agent',
      '--append-system-prompt',
      '--allowedTools',
      '--dangerously-skip-permissions',
      '--permission-prompt-tool',
      '--settings',
      '--disallowedTools',
      '--resume'
    ]) {
      expect(args).not.toContain(absent)
    }
    expect(args.filter((a) => a === '--max-turns')).toHaveLength(1)
  })

  it('sessão retomada: o teto soma o que a sessão já gastou, e o custo do passo é só a diferença', () => {
    expect(
      flag(
        buildClaudeArgs({ ...base, budget: { runRemainingUsd: 3, sessionSpentUsd: 5.07 } }),
        '--max-budget-usd'
      )
    ).toBe('8.07')
    expect(buildClaudeArgs({ ...base, budget: { sessionSpentUsd: 5.07 } })).not.toContain(
      '--max-budget-usd'
    )
    expect(ownCostUsd(6.12, 5.07)).toBeCloseTo(1.05)
    expect(ownCostUsd(2.16, 0)).toBe(2.16)
    expect(ownCostUsd(0.4, 5.07)).toBe(0.4)
  })

  it('sessão continuar: --resume, e só --resume com a mesma identidade', () => {
    const input: ClaudeStepInput = { ...base, agent: agent() }
    const same = buildClaudeArgs({
      ...input,
      session: { mode: 'continuar', id: 'abc', previousIdentity: stepIdentity(input) }
    })
    expect(flag(same, '--resume')).toBe('abc')
    expect(same).not.toContain('--fork-session')
    expect(same).not.toContain('--system-prompt-snapshot')
  })

  it('sessão continuar com agente ou identidade diferente desliga o snapshot', () => {
    const previousIdentity = stepIdentity({ ...base, agent: agent() })
    const otherAgent = buildClaudeArgs({
      ...base,
      agent: agent({ id: 8 }),
      session: { mode: 'continuar', id: 'abc', previousIdentity }
    })
    expect(flag(otherAgent, '--system-prompt-snapshot')).toBe('off')
    const otherRole = buildClaudeArgs({
      ...base,
      agent: agent(),
      member: ctx(),
      session: { mode: 'continuar', id: 'abc', previousIdentity }
    })
    expect(flag(otherRole, '--system-prompt-snapshot')).toBe('off')
  })

  it('sessão bifurcar: --resume com --fork-session', () => {
    const args = buildClaudeArgs({
      ...base,
      session: { mode: 'bifurcar', id: 'abc', previousIdentity: stepIdentity(base) }
    })
    expect(flag(args, '--resume')).toBe('abc')
    expect(args).toContain('--fork-session')
  })

  it('sessão nova, ou sem sessão anterior: nenhuma flag de sessão', () => {
    for (const session of [
      { mode: 'nova' as const, id: 'abc' },
      { mode: 'continuar' as const, id: null }
    ]) {
      const args = buildClaudeArgs({ ...base, session })
      expect(args).not.toContain('--resume')
      expect(args).not.toContain('--fork-session')
      expect(args).not.toContain('--system-prompt-snapshot')
    }
  })
})

describe('agentes de apoio', () => {
  const tester = agent({
    id: 9,
    name: 'Testador',
    description: 'Escreve testes',
    instructions: 'Você testa.',
    model: 'haiku',
    allowed_tools: ['Bash(npm test)', 'Read']
  })
  const reviewer = agent({ id: 10, name: 'Revisor', description: '', instructions: 'Revise.' })
  const installed = agent({ id: 11, source: 'claude', external_name: ' code-reviewer ' })
  const noSupport: ClaudeStepInput = {
    ...base,
    agent: agent({ allowed_tools: ['Read'] }),
    member: ctx(),
    node: node({ type: 'membro', member_id: 1 }),
    pluginDir: '/run/1/plugin',
    budget: { stepUsd: 1 }
  }

  it('membro sem apoio gera os mesmos argumentos de antes, mais os apoios da Pamis', () => {
    const input = { ...noSupport, supportAgents: [], installedAgents: ['general-purpose', 'x:y'] }
    expect(closedAgentList(input)).toBe(false)
    expect(buildClaudeArgs(input)).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--mcp-config',
      '/run/1/mcp.json',
      '--strict-mcp-config',
      '--agents',
      JSON.stringify({
        ...HELPER_AGENTS,
        'crafytask-agent-7': { description: 'Escreve código', prompt: 'Você escreve código limpo.' }
      }),
      '--agent',
      'crafytask-agent-7',
      '--plugin-dir',
      '/run/1/plugin',
      '--append-system-prompt',
      memberIdentity(ctx(), true),
      '--permission-mode',
      'default',
      '--allowedTools',
      'mcp__pamis',
      'Read',
      '--max-budget-usd',
      '1'
    ])
  })

  it('apoio local entra no JSON; o do Claude Code não', () => {
    const args = buildClaudeArgs({
      ...base,
      agent: agent(),
      supportAgents: [
        { agent: tester, whenToUse: ' Para escrever testes ' },
        { agent: reviewer, whenToUse: '' },
        { agent: installed, whenToUse: 'Para revisar' }
      ]
    })
    const disallowedTools = [
      'Agent',
      DELEGATE_TOOL,
      'mcp__pamis__run_workflow',
      'mcp__pamis__ask_user'
    ]
    expect(JSON.parse(flag(args, '--agents')!)).toEqual({
      ...HELPER_AGENTS,
      'crafytask-agent-7': { description: 'Escreve código', prompt: 'Você escreve código limpo.' },
      'crafytask-agent-9': {
        description: 'Para escrever testes',
        prompt: 'Você testa.',
        model: 'haiku',
        disallowedTools
      },
      'crafytask-agent-10': { description: 'Revisor', prompt: 'Revise.', disallowedTools }
    })
    expect(flag(args, '--agent')).toBe('crafytask-agent-7')
  })

  it('o nome do apoio: external_name aparado ou crafytask-agent-<id>', () => {
    expect(agentHandle(installed)).toBe('code-reviewer')
    expect(agentHandle(tester)).toBe('crafytask-agent-9')
    expect(agentHandle(agent({ source: 'claude', external_name: ' ' }))).toBeNull()
  })

  it('my_team e a identidade listam o apoio pelo nome técnico, sem o que não tem nome', () => {
    const broken = agent({ id: 12, source: 'claude', external_name: null })
    expect(
      supportHandles([
        { agent: tester, whenToUse: 'Para escrever testes' },
        { agent: installed, whenToUse: '' },
        { agent: broken, whenToUse: 'x' }
      ])
    ).toEqual([
      { handle: 'crafytask-agent-9', name: 'Testador', whenToUse: 'Para escrever testes' },
      { handle: 'code-reviewer', name: installed.name, whenToUse: '' }
    ])
  })

  it('membro sem principal e com apoio local: --agents sem --agent', () => {
    const args = buildClaudeArgs({ ...base, supportAgents: [{ agent: tester, whenToUse: '' }] })
    expect(Object.keys(JSON.parse(flag(args, '--agents')!))).toEqual([
      ...Object.keys(HELPER_AGENTS),
      'crafytask-agent-9'
    ])
    expect(args).not.toContain('--agent')
  })

  it('principal instalado com apoio do Claude Code: --agents só com os apoios da Pamis', () => {
    const args = buildClaudeArgs({
      ...base,
      agent: agent({ source: 'claude', external_name: 'chefe' }),
      supportAgents: [{ agent: installed, whenToUse: '' }]
    })
    expect(JSON.parse(flag(args, '--agents')!)).toEqual(HELPER_AGENTS)
    expect(flag(args, '--agent')).toBe('chefe')
  })

  it('--allowedTools junta as ferramentas do principal e dos apoios', () => {
    const args = buildClaudeArgs({
      ...base,
      agent: agent({ allowed_tools: ['Read', 'mcp__crafytask__get_task'] }),
      supportAgents: [
        { agent: tester, whenToUse: '' },
        { agent: agent({ id: 12, allowed_tools: ['-x', 'Write'] }), whenToUse: '' }
      ]
    })
    const from = args.indexOf('--allowedTools') + 1
    expect(args.slice(from, args.indexOf('--disallowedTools'))).toEqual([
      'mcp__pamis',
      'Read',
      'mcp__pamis__get_task',
      'Bash(npm test)',
      'Write'
    ])
  })

  it('com acesso total não há --allowedTools', () => {
    const args = buildClaudeArgs({
      ...base,
      supportAgents: [{ agent: tester, whenToUse: '' }],
      workflow: { default_model: null, permission_mode: 'total' }
    })
    expect(args).not.toContain('--allowedTools')
  })

  it('stepIdentity muda com a lista de apoio e com o "quando usar"', () => {
    const support = (whenToUse: string): ClaudeStepInput['supportAgents'] => [
      { agent: tester, whenToUse }
    ]
    const withCtx = (whenToUse: string): ClaudeStepInput => ({
      ...noSupport,
      supportAgents: support(whenToUse),
      member: ctx({ support: [{ handle: 'crafytask-agent-9', name: 'Testador', whenToUse }] })
    })
    const ids = [stepIdentity(noSupport), stepIdentity(withCtx('a')), stepIdentity(withCtx('b'))]
    expect(new Set(ids).size).toBe(3)
    expect(stepIdentity(withCtx('a'))).toBe(stepIdentity(withCtx('a')))
  })

  it('oversizedAgentsJson devolve o JSON com os apoios quando passa do limite', () => {
    const big = agent({ id: 13, instructions: 'ação '.repeat(MAX_ARG_BYTES / 6) })
    const input: ClaudeStepInput = {
      ...base,
      agent: agent(),
      supportAgents: [{ agent: big, whenToUse: '' }]
    }
    const json = oversizedAgentsJson(input)
    expect(json && Object.keys(JSON.parse(json))).toEqual([
      ...Object.keys(HELPER_AGENTS),
      'crafytask-agent-7',
      'crafytask-agent-13'
    ])
    expect(oversizedAgentsJson({ ...input, supportAgents: [] })).toBeNull()
  })

  describe('lista fechada', () => {
    const installedList = ['code-reviewer', 'chefe', 'outro', 'meu-plugin:auditor']
    const closed: ClaudeStepInput = {
      ...noSupport,
      agent: agent({ source: 'claude', external_name: 'chefe' }),
      supportAgents: [
        { agent: tester, whenToUse: '' },
        { agent: installed, whenToUse: '' }
      ],
      installedAgents: installedList
    }
    const denied = (args: string[]): string[] =>
      args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--max-budget-usd'))

    it('nega os instalados fora da lista, sem negar apoio nem principal', () => {
      expect(closedAgentList(closed)).toBe(true)
      expect(deniedAgents(closed, installedList)).toEqual(['outro', 'meu-plugin:auditor'])
      expect(deniedAgents(closed, ['chefe', 'pamis-opus-5-6'])).toEqual(['pamis-opus-5-6'])
    })

    it('sem membro ou sem apoio não nega nada', () => {
      expect(deniedAgents({ ...closed, member: null }, installedList)).toEqual([])
      expect(deniedAgents({ ...closed, supportAgents: [] }, installedList)).toEqual([])
      expect(closedAgentList({ ...closed, member: null })).toBe(false)
    })

    it('junta Agent(...) com a tool de delegação numa flag só', () => {
      const args = buildClaudeArgs({ ...closed, member: ctx({ reports: [] }) })
      expect(args.filter((a) => a === '--disallowedTools')).toHaveLength(1)
      expect(denied(args)).toEqual([DELEGATE_TOOL, 'Agent(outro)', 'Agent(meu-plugin:auditor)'])
    })

    it('quem pode delegar só nega os agentes', () => {
      expect(denied(buildClaudeArgs(closed))).toEqual(['Agent(outro)', 'Agent(meu-plugin:auditor)'])
    })
  })
})

describe('passo enxuto (lean_steps)', () => {
  const lean = { default_model: null, permission_mode: null, lean_steps: true }
  const full = { default_model: null, permission_mode: null, lean_steps: false }
  const reviewer = agent({ id: 11, source: 'claude', external_name: 'feature-dev:code-reviewer' })
  const designer = agent({ id: 12, source: 'claude', external_name: 'design-reviewer' })
  const files = {
    'feature-dev:code-reviewer': {
      description: 'Revisa código',
      prompt: 'Você revisa.',
      tools: ['Read', 'Grep'],
      disallowedTools: ['Write']
    },
    'design-reviewer': { description: 'Revisa design', prompt: 'Você revisa o design.' }
  }
  const stepInput: ClaudeStepInput = {
    ...base,
    agent: designer,
    member: ctx(),
    node: node({ type: 'membro', member_id: 1 }),
    pluginDir: '/run/1/plugin',
    permissionPrompt: true,
    commandGuard: 'guard'
  }

  it('ligado: só as fontes do projeto, sem mexer no plugin, no guarda nem na permissão', () => {
    const args = buildClaudeArgs({ ...stepInput, workflow: lean })
    expect(LEAN_SETTING_SOURCES).toBe('project,local')
    expect(flag(args, '--setting-sources')).toBe('project,local')
    expect(flag(args, '--plugin-dir')).toBe('/run/1/plugin')
    expect(flag(args, '--permission-prompt-tool')).toBe('mcp__pamis__ask_permission')
    expect(flag(args, '--settings')).toBe(commandGuardSettings('guard'))
    expect(args).toContain('--strict-mcp-config')
  })

  it('desligado ou sem o campo: carrega a configuração do usuário, como antes', () => {
    expect(buildClaudeArgs({ ...stepInput, workflow: full })).not.toContain('--setting-sources')
    expect(buildClaudeArgs(stepInput)).not.toContain('--setting-sources')
  })

  it('condição por IA segue sem fonte nenhuma, com ou sem passo enxuto', () => {
    const args = buildClaudeArgs({ ...base, node: node({ type: 'condicao' }), workflow: lean })
    expect(args.filter((a) => a === '--setting-sources')).toHaveLength(1)
    expect(flag(args, '--setting-sources')).toBe('')
  })

  it('agente principal e apoio do Claude Code vão no --agents, lidos do arquivo', () => {
    const args = buildClaudeArgs({
      ...stepInput,
      workflow: lean,
      claudeAgents: files,
      supportAgents: [{ agent: reviewer, whenToUse: ' Para revisar ' }]
    })
    expect(flag(args, '--agent')).toBe('design-reviewer')
    expect(JSON.parse(flag(args, '--agents')!)).toEqual({
      ...HELPER_AGENTS,
      'design-reviewer': { description: 'Revisa design', prompt: 'Você revisa o design.' },
      'feature-dev:code-reviewer': {
        description: 'Para revisar',
        prompt: 'Você revisa.',
        tools: ['Read', 'Grep'],
        disallowedTools: [
          'Write',
          'Agent',
          DELEGATE_TOOL,
          'mcp__pamis__run_workflow',
          'mcp__pamis__ask_user'
        ]
      }
    })
  })

  it('sem o arquivo lido, o agente do Claude Code fica fora do JSON, como antes', () => {
    const args = buildClaudeArgs({
      ...stepInput,
      workflow: full,
      supportAgents: [{ agent: reviewer, whenToUse: 'Para revisar' }]
    })
    expect(JSON.parse(flag(args, '--agents')!)).toEqual(HELPER_AGENTS)
    expect(flag(args, '--agent')).toBe('design-reviewer')
  })
})

describe('chaves dos apoios do passo', () => {
  const on = { default_model: null, permission_mode: null }
  const file = '/data/workflow-runs/7/passos/rev-12.md'
  const step: ClaudeStepInput = { ...base, longOutputFile: file, pluginDir: '/run/1/plugin' }
  const asMember: ClaudeStepInput = {
    ...step,
    member: ctx(),
    node: node({ type: 'membro', member_id: 1 })
  }
  const system = (input: ClaudeStepInput): string | undefined =>
    flag(buildClaudeArgs(input), '--append-system-prompt')

  it('ligadas ou ausentes (retrato antigo): os mesmos argumentos', () => {
    const all = { ...on, helper_agents: true, step_toolset: true, short_output: true }
    for (const input of [step, asMember]) {
      expect(buildClaudeArgs({ ...input, workflow: all })).toEqual(
        buildClaudeArgs({ ...input, workflow: on })
      )
    }
  })

  it('helper_agents desligado tira os agentes da Pamis e a instrução, e só isso', () => {
    const workflow = { ...on, helper_agents: false }
    expect(buildClaudeArgs({ ...step, workflow })).not.toContain('--agents')
    expect(system({ ...step, workflow })).toBe(outputInstruction(file))
    expect(
      Object.keys(
        JSON.parse(flag(buildClaudeArgs({ ...step, agent: agent(), workflow }), '--agents')!)
      )
    ).toEqual(['crafytask-agent-7'])
    expect(system({ ...asMember, workflow })).toBe(
      system({ ...asMember, workflow: on })!.replace(`\n${HELPER_AGENTS_INSTRUCTION}`, '')
    )
    expect(stepIdentity({ ...asMember, workflow })).not.toBe(stepIdentity(asMember))
  })

  it('step_toolset desligado tira só a instrução das ferramentas', () => {
    const workflow = { ...on, step_toolset: false }
    expect(system({ ...asMember, workflow })).toBe(
      system({ ...asMember, workflow: on })!.replace(`${TOOLSET_INSTRUCTION}\n`, '')
    )
    expect(flag(buildClaudeArgs({ ...asMember, workflow }), '--plugin-dir')).toBe('/run/1/plugin')
    expect(stepIdentity({ ...asMember, workflow })).not.toBe(stepIdentity(asMember))
  })

  it('short_output desligado tira a instrução, o --add-dir e a escrita em passos/', () => {
    const args = buildClaudeArgs({ ...step, workflow: { ...on, short_output: false } })
    expect(flag(args, '--append-system-prompt')).toBe(HELPER_AGENTS_INSTRUCTION)
    expect(args).not.toContain('--add-dir')
    expect(args.join(' ')).not.toContain('/passos')
    expect(JSON.parse(flag(args, '--agents')!)).toEqual(HELPER_AGENTS)
  })

  it('todas desligadas e sem membro: sem --append-system-prompt', () => {
    const workflow = { ...on, helper_agents: false, step_toolset: false, short_output: false }
    expect(buildClaudeArgs({ ...step, workflow })).not.toContain('--append-system-prompt')
  })
})

describe('memberIdentity', () => {
  it('líder com subordinados e direito de delegar', () => {
    expect(memberIdentity(ctx(), true)).toBe(
      [
        'Você é CEO do time Produto.',
        'Sua responsabilidade: Define prioridades',
        'Você é o líder do time.',
        'Abaixo de você:',
        '- Engenheiro (membro 2): Implementa',
        'Para passar trabalho a um deles use `delegate_to_member`. Se não precisar, entregue a resposta.',
        DELEGATION_RULE_INSTRUCTION,
        LEAD_CHECK_INSTRUCTION,
        TOOLSET_INSTRUCTION,
        LONG_STEP_INSTRUCTION,
        HELPER_AGENTS_INSTRUCTION
      ].join('\n')
    )
  })

  it('membro em modo iterativo ganha a instrução do ask_user', () => {
    expect(memberIdentity(ctx(), false)).not.toContain('ask_user')
    expect(
      memberIdentity(ctx({ member: member({ iterative: true }) }), false)
        .split('\n')
        .at(-1)
    ).toBe(
      'Se faltar uma decisão que só o usuário pode tomar, pergunte com `ask_user` e espere a resposta; no resto, decida e siga.'
    )
  })
})

describe('stepMcpConfig', () => {
  it('aponta o servidor pamis para o MCP embutido com o token e o timeout do passo', () => {
    expect(
      JSON.parse(
        stepMcpConfig({ url: 'http://127.0.0.1:3845/mcp', token: 'tk', timeoutMs: 400000 })
      )
    ).toEqual({
      mcpServers: {
        pamis: {
          type: 'http',
          url: 'http://127.0.0.1:3845/mcp',
          headers: { Authorization: 'Bearer tk' },
          timeout: 400000
        }
      }
    })
  })
})
