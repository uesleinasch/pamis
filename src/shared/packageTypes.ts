import type {
  TeamIntakeMode,
  WorkflowEdge,
  WorkflowMemberSessionMode,
  WorkflowNode,
  WorkflowSchedule,
  WorkflowSessionMode
} from './types'

export const PACKAGE_FORMAT = 'pamis-package'
/** A 2 só sai com workflow compartilhado, com um apoio do passo desligado ou com limite de turnos no time; o resto sai na 1. */
export const PACKAGE_VERSION = 2
export const PACKAGE_EXTENSION = '.pamis.json'
export const PACKAGE_MAX_BYTES = 10 * 1024 * 1024
export const PACKAGE_KINDS = ['team', 'workflow', 'agent', 'skill'] as const

export type PackageKind = (typeof PACKAGE_KINDS)[number]

// ===================== ARQUIVO =====================

/** Nome de um item dentro do pacote (`agent-1`), nunca o id do banco. */
export type PackageRef = string

export interface PackageMember {
  ref: PackageRef
  role: string
  responsibility: string
  agent: PackageRef | null
  reports_to: PackageRef | null
  can_delegate: boolean
  iterative: boolean
  pos_x: number
  pos_y: number
  workflows: PackageRef[]
  support_agents: { agent: PackageRef; when_to_use: string }[]
}

export interface PackageTeam {
  ref: PackageRef
  name: string
  color: string | null
  default_model: string | null
  permission_mode: string | null
  max_delegation_depth: number
  max_delegations_per_run: number
  run_budget_usd: number
  max_step_turns?: number
  members: PackageMember[]
  entry: { workflow: PackageRef; mode: TeamIntakeMode; enabled: boolean }[]
}

export type PackageNode = Omit<WorkflowNode, 'member_id' | 'agent_id' | 'skill_ids'> & {
  member?: PackageRef
  agent?: PackageRef
  skills?: PackageRef[]
}

export interface PackageWorkflow {
  ref: PackageRef
  team: PackageRef | null
  name: string
  description: string
  graph: { nodes: PackageNode[]; edges: WorkflowEdge[] }
  default_model: string | null
  session_mode: WorkflowSessionMode
  permission_mode: string | null
  step_timeout_seconds: number
  step_budget_usd: number | null
  schedule: WorkflowSchedule | null
  schedule_enabled: boolean
  by_task: boolean
  lean_steps?: boolean
  helper_agents?: boolean
  step_toolset?: boolean
  short_output?: boolean
  member_session_mode?: WorkflowMemberSessionMode
  allowed_tools: string[]
  shared_with?: PackageShare[]
}

export interface PackageShare {
  team: PackageRef
  /** `owner` é do time do workflow; `member`, do outro time. */
  members: { owner: PackageRef; member: PackageRef }[]
}

export interface PackageAgent {
  ref: PackageRef
  team: PackageRef | null
  name: string
  description: string
  instructions: string
  model: string | null
  allowed_tools: string[]
  skills: PackageRef[]
}

export interface PackageSkill {
  ref: PackageRef
  team: PackageRef | null
  name: string
  description: string
  body: string
}

export interface PackageContent {
  root: PackageRef
  teams: PackageTeam[]
  workflows: PackageWorkflow[]
  agents: PackageAgent[]
  skills: PackageSkill[]
}

export interface PackageFile extends PackageContent {
  format: typeof PACKAGE_FORMAT
  version: 1 | typeof PACKAGE_VERSION
  app_version: string
  exported_at: string
}

// ===================== CANAIS =====================

export type PackageError =
  | 'not_found'
  | 'claude_missing'
  | 'invalid'
  | 'newer_version'
  | 'too_large'
  | 'expired'
  | 'io'

export interface PackageFailure {
  ok: false
  reason: PackageError
  message: string
}

export type PackageResult<T> = { ok: true; data: T } | PackageFailure

export interface PackageItem {
  ref: PackageRef
  kind: PackageKind
  name: string
  description: string
}

/** Com `ref`, a mensagem não repete o nome do item: a tela agrupa as iguais e lista os nomes. */
export interface PackageNotice {
  ref: PackageRef | null
  message: string
}

export interface PackageTarget {
  kind: PackageKind
  id: number
}

/** `items` inclui a raiz. */
export interface ExportPreview {
  root: PackageItem
  items: PackageItem[]
  notices: PackageNotice[]
}

export interface ExportedPackage {
  path: string
}

export interface ImportPreviewItem extends PackageItem {
  match: { id: number; same: boolean } | null
}

/** `items` inclui a raiz; `full_access` e `schedules` são refs. */
export interface ImportPreview {
  token: string
  root: PackageItem
  items: ImportPreviewItem[]
  full_access: PackageRef[]
  tools: { ref: PackageRef; rules: string[] }[]
  schedules: PackageRef[]
  notices: PackageNotice[]
}

export type ImportChoice = 'criar' | 'usar'

export interface ImportInput {
  token: string
  choices: Record<PackageRef, ImportChoice>
  keep_permissions: boolean
}

export interface ImportResult {
  root: { kind: PackageKind; id: number; route: string }
  created: Record<PackageKind, number>
  reused: number
}
