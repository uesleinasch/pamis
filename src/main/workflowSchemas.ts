import { z } from 'zod'
import {
  COMMAND_TIMEOUT_MAX_MINUTES,
  MAX_LOOPS_LIMIT,
  MAX_OUTPUT_FIELDS,
  MAX_QUESTION_DEADLINE_MINUTES
} from '@shared/workflowGraph'
import { MAX_SUPPORT_AGENTS, MAX_WHEN_TO_USE } from '@shared/teamTree'

const id = z.number().int().positive()
export const name = z.string().trim().min(1).max(200)
const text = z.string().max(100_000)
const model = z.string().trim().min(1).max(100).nullable()
const workingDir = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .refine((v) => v.startsWith('/'), 'A pasta de trabalho precisa ser um caminho absoluto.')
  .nullable()

export const PERMISSION_MODE = z.enum(['restrito', 'total']).nullable()
export const RUN_STATUS = z.enum([
  'fila',
  'rodando',
  'pausada',
  'aguardando',
  'ok',
  'falhou',
  'cancelada'
])

export const TOOL_RULE = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !v.startsWith('-'), 'Ferramenta permitida não pode começar com "-".')
const allowedTools = z.array(TOOL_RULE)

const workflowAllowedTools = z
  .array(
    z.union([
      TOOL_RULE,
      z.object({
        rule: TOOL_RULE,
        origin: z
          .object({ run_id: id, feed_item_id: id, at: z.string().trim().min(1).max(40) })
          .optional()
      })
    ])
  )
  .transform((tools) => tools.map((t) => (typeof t === 'string' ? { rule: t } : t)))
  .refine(
    (tools) => new Set(tools.map((t) => t.rule)).size === tools.length,
    'Ferramenta permitida repetida.'
  )

export const node = z.object({
  id: z.string().min(1).max(100),
  type: z.enum([
    'inicio',
    'membro',
    'agente',
    'instrucao',
    'condicao',
    'pergunta',
    'comando',
    'fim'
  ]),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }),
  title: z.string().max(200).optional(),
  prompt: text.optional(),
  model: model.optional(),
  session: z.enum(['padrao', 'continuar', 'nova', 'bifurcar']).optional(),
  member_id: id.nullable().optional(),
  agent_id: id.nullable().optional(),
  skill_ids: z.array(id).optional(),
  can_delegate: z.boolean().optional(),
  condition: z
    .discriminatedUnion('type', [
      z.object({
        type: z.literal('regra'),
        rule: z.enum(['deu_certo', 'falhou', 'contem', 'regex']).nullable(),
        value: z.string().max(1000).optional(),
        field: z.string().max(64).optional()
      }),
      z.object({ type: z.literal('ia'), criterion: z.string().max(4000) })
    ])
    .optional(),
  result: z.enum(['ok', 'falhou']).optional(),
  ask: z.enum(['confirmar', 'texto']).optional(),
  deadline_minutes: z
    .number()
    .int()
    .min(1)
    .max(MAX_QUESTION_DEADLINE_MINUTES)
    .nullable()
    .optional(),
  max_turns: z.number().int().min(1).nullable().optional(),
  effort: z.enum(['baixo', 'medio', 'alto']).nullable().optional(),
  output: z
    .object({
      kind: z.enum(['texto', 'json']),
      fields: z
        .array(
          z.object({
            name: z.string().max(64),
            type: z.enum(['texto', 'numero', 'booleano', 'lista'])
          })
        )
        .max(MAX_OUTPUT_FIELDS)
        .optional()
    })
    .nullable()
    .optional(),
  command: z.string().max(4000).optional(),
  timeout_minutes: z.number().int().min(1).max(COMMAND_TIMEOUT_MAX_MINUTES).optional(),
  output_var: z.string().max(100).optional()
})

export const edge = z.object({
  id: z.string().min(1).max(100),
  source: z.string().min(1),
  target: z.string().min(1),
  output: z.enum(['sim', 'nao']).optional(),
  max_loops: z.number().int().min(1).max(MAX_LOOPS_LIMIT).optional()
})

export const uniqueIds = (items: { id: string }[], ctx: z.RefinementCtx): void => {
  const seen = new Set<string>()
  items.forEach((item, i) => {
    if (seen.has(item.id))
      ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `id "${item.id}" repetido.` })
    seen.add(item.id)
  })
}

export const WORKFLOW_GRAPH = z.object({
  nodes: z.array(node).max(500).superRefine(uniqueIds),
  edges: z.array(edge).max(2000).superRefine(uniqueIds)
})

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

const schedule = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('diario'), time }),
    z.object({
      type: z.literal('semanal'),
      days: z.array(z.number().int().min(0).max(6)).min(1),
      time
    }),
    z.object({ type: z.literal('intervalo'), minutes: z.number().int().min(1).max(10_080) })
  ])
  .nullable()

export const CREATE_WORKFLOW = z.object({
  name,
  team_id: id.nullable().optional(),
  project_id: id.nullable().optional(),
  description: text.optional(),
  graph: WORKFLOW_GRAPH.optional(),
  default_model: model.optional(),
  session_mode: z.enum(['unica', 'nova']).optional(),
  working_dir: workingDir.optional(),
  permission_mode: PERMISSION_MODE.optional(),
  step_timeout_seconds: z
    .number()
    .int()
    .min(30)
    .max(24 * 60 * 60)
    .optional(),
  step_budget_usd: z.number().positive().max(1000).nullable().optional(),
  schedule: schedule.optional(),
  schedule_enabled: z.boolean().optional(),
  by_task: z.boolean().optional(),
  lean_steps: z.boolean().optional(),
  helper_agents: z.boolean().optional(),
  step_toolset: z.boolean().optional(),
  short_output: z.boolean().optional(),
  member_session_mode: z.enum(['nova', 'continuar']).optional(),
  allowed_tools: workflowAllowedTools.optional()
})

export const UPDATE_WORKFLOW = CREATE_WORKFLOW.partial()

export const MEMBER_MAP = z.record(z.string().regex(/^[1-9]\d*$/), id)

export const MERGE_WORKFLOW = z.object({
  duplicate_id: id,
  kept_id: id,
  member_map: MEMBER_MAP.optional(),
  confirmed: z.boolean().optional()
})

const source = z.enum(['local', 'claude'])
const externalName = z.string().trim().min(1).max(200).nullable()

export const CREATE_AGENT = z.object({
  name,
  team_id: id.nullable().optional(),
  description: text.optional(),
  instructions: text.optional(),
  model: model.optional(),
  allowed_tools: allowedTools.optional(),
  source: source.optional(),
  external_name: externalName.optional(),
  skill_ids: z.array(id).optional()
})

export const UPDATE_AGENT = CREATE_AGENT.partial()

export const CREATE_SKILL = z.object({
  name,
  team_id: id.nullable().optional(),
  description: text.optional(),
  body: text.optional(),
  source: source.optional(),
  external_name: externalName.optional()
})

export const UPDATE_SKILL = CREATE_SKILL.partial()

export const CREATE_TEAM = z.object({
  name,
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable()
    .optional(),
  working_dir: workingDir.optional(),
  default_model: model.optional(),
  permission_mode: PERMISSION_MODE.optional(),
  max_delegation_depth: z.number().int().min(1).max(5).optional(),
  max_delegations_per_run: z.number().int().min(1).max(50).optional(),
  run_budget_usd: z.union([z.literal(0), z.number().min(0.5).max(100)]).optional(),
  max_step_turns: z.number().int().min(1).max(500).nullable().optional()
})

export const UPDATE_TEAM = CREATE_TEAM.partial()

const supportAgents = z
  .array(z.object({ agent_id: id, when_to_use: z.string().max(MAX_WHEN_TO_USE) }))
  .max(MAX_SUPPORT_AGENTS)

export const TEAM_ORG = z
  .array(
    z.object({
      id: z
        .number()
        .int()
        .refine((v) => v !== 0),
      role: z.string().max(200),
      responsibility: z.string().max(4000),
      agent_id: id.nullable(),
      reports_to_member_id: z.number().int().nullable(),
      can_delegate: z.boolean(),
      iterative: z.boolean(),
      pos_x: z.number().finite(),
      pos_y: z.number().finite(),
      workflow_ids: z.array(id).max(200),
      support_agents: supportAgents
    })
  )
  .max(200)

export const CREATE_MEMBER = z.object({
  team_id: id,
  role: name,
  responsibility: z.string().max(4000).optional(),
  agent_id: id.nullable().optional(),
  reports_to_member_id: id.nullable().optional(),
  can_delegate: z.boolean().optional(),
  iterative: z.boolean().optional(),
  pos_x: z.number().finite().optional(),
  pos_y: z.number().finite().optional(),
  workflow_ids: z.array(id).max(200).optional(),
  support_agents: supportAgents.optional()
})

export const UPDATE_MEMBER = CREATE_MEMBER.omit({ team_id: true }).partial()

export const TEAM_ENTRY = z
  .array(
    z.object({
      workflow_id: id,
      mode: z.enum(['cadeia', 'isolado']).optional(),
      enabled: z.boolean().optional()
    })
  )
  .max(50)

export const RUN_INPUT = z.object({
  workflow_id: id,
  team_id: id.nullable().optional(),
  task_id: id.nullable().optional(),
  input: text.nullable().optional()
})

export const RUN_FILTERS = z.object({
  workflow_id: id.optional(),
  team_id: id.optional(),
  task_id: id.optional(),
  intake_id: id.optional(),
  parent_run_id: id.optional(),
  ids: z.array(id).optional(),
  status: z.array(RUN_STATUS).optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional()
})

export const AUTO_MODE = z.boolean()

export const RESUME_ACTION = z.discriminatedUnion('type', [
  z.object({ type: z.literal('continuar'), loops: z.number().int().min(1).max(MAX_LOOPS_LIMIT) }),
  z.object({ type: z.literal('sair') }),
  z.object({ type: z.literal('encerrar') })
])

const deliveryBudget = z.number().finite().positive().nullable()
const deliveryDirs = z.array(z.string().trim().min(1).max(4096)).max(500)

export const DELIVERY_TARGET = z.object({ kind: z.enum(['team', 'workflow']), id })

export const START_DELIVERY = z.object({
  project_id: id,
  target: DELIVERY_TARGET,
  plan_first: z.boolean(),
  budget_usd: deliveryBudget,
  confirmed_dirs: deliveryDirs
})

export const DELIVERY_FILTERS = z.object({
  team_id: id.optional(),
  workflow_id: id.optional(),
  open: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).optional()
})

export const DELIVERY_RESUME = z.enum(['continuar', 'repetir', 'pular'])

export const DELIVERY_RESUME_OPTIONS = z.object({
  budget_usd: deliveryBudget.optional(),
  confirmed_dirs: deliveryDirs.optional()
})

export const ID = id

/** Valida a entrada vinda do renderer ou do MCP; o erro diz qual campo falhou. */
export function parseInput<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const path = issue.path.join('.')
  throw new Error(`Entrada inválida${path ? ` em ${path}` : ''}: ${issue.message}`)
}
