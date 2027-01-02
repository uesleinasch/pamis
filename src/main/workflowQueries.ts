import { join } from 'node:path'
import { currentMcpTool } from './claudeArgs'
import type {
  RunDeliveryProject,
  Agent,
  AgentMemberUsage,
  AgentUsage,
  AgentSkill,
  CreateAgentInput,
  CreateAgentSkillInput,
  CreateWorkflowInput,
  CreateWorkflowRunInput,
  CreateWorkflowRunStepInput,
  Team,
  TeamMember,
  TeamSnapshot,
  UpdateAgentInput,
  UpdateAgentSkillInput,
  UpdateWorkflowInput,
  UpdateWorkflowRunInput,
  UpdateWorkflowRunStepInput,
  Workflow,
  WorkflowGraph,
  WorkflowMemberMap,
  WorkflowRun,
  WorkflowRunFilters,
  WorkflowRunStatus,
  WorkflowRunStep,
  WorkflowRunStepNode,
  WorkflowRunSummary,
  WorkflowShare,
  WorkflowStepStatus,
  WorkflowUsage
} from '@shared/types'
import {
  graphForTeam,
  graphMemberIds,
  linkProblem,
  RUN_RETENTION_DAYS
} from '@shared/workflowGraph'
import { teamModelRefusal } from '@shared/teamTree'
import { keepOrigins, normalizeAllowedTools } from '@shared/allowedTools'
import type { StepTelemetry } from '@shared/stepTelemetry'
import type { SqliteLike, SqliteParam } from './tagQueries'
import { insertId, setFields } from './notebookQueries'

export const DEFAULT_STEP_TIMEOUT_SECONDS = 30 * 60

// team_id e member_id ficam sem FOREIGN KEY: agent_teams e team_members ainda não existem quando
// este schema roda, e o SQLite recusa qualquer INSERT na filha se a tabela pai não existe.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    model TEXT,
    allowed_tools TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT 'local',
    external_name TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS agent_skills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'local',
    external_name TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS agent_skill_links (
    agent_id INTEGER NOT NULL,
    skill_id INTEGER NOT NULL,
    PRIMARY KEY (agent_id, skill_id),
    FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE CASCADE,
    FOREIGN KEY (skill_id) REFERENCES agent_skills(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS workflows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER,
    project_id INTEGER,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    graph TEXT NOT NULL,
    default_model TEXT,
    session_mode TEXT NOT NULL DEFAULT 'unica',
    working_dir TEXT,
    permission_mode TEXT,
    step_timeout_seconds INTEGER NOT NULL DEFAULT ${DEFAULT_STEP_TIMEOUT_SECONDS},
    step_budget_usd REAL,
    schedule TEXT,
    schedule_enabled INTEGER NOT NULL DEFAULT 0,
    last_scheduled_at DATETIME,
    by_task INTEGER NOT NULL DEFAULT 0,
    lean_steps INTEGER NOT NULL DEFAULT 1,
    helper_agents INTEGER NOT NULL DEFAULT 1,
    step_toolset INTEGER NOT NULL DEFAULT 1,
    short_output INTEGER NOT NULL DEFAULT 1,
    member_session_mode TEXT NOT NULL DEFAULT 'nova',
    allowed_tools TEXT NOT NULL DEFAULT '[]',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workflow_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workflow_id INTEGER NOT NULL,
    graph_snapshot TEXT NOT NULL,
    team_snapshot TEXT,
    origin TEXT NOT NULL,
    task_id INTEGER,
    team_id INTEGER,
    intake_id INTEGER,
    intake_position INTEGER,
    intake_mode TEXT,
    parent_step_id INTEGER,
    input TEXT,
    output TEXT,
    status TEXT NOT NULL DEFAULT 'fila',
    pause_reason TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME,
    ended_at DATETIME,
    error TEXT,
    cost_usd REAL NOT NULL DEFAULT 0,
    working_dir TEXT,
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL,
    FOREIGN KEY (parent_step_id) REFERENCES workflow_run_steps(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow ON workflow_runs(workflow_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_workflow_runs_task ON workflow_runs(task_id)`,
  `CREATE INDEX IF NOT EXISTS idx_workflow_runs_team ON workflow_runs(team_id)`,
  `CREATE INDEX IF NOT EXISTS idx_workflow_runs_status ON workflow_runs(status, ended_at)`,
  `CREATE TABLE IF NOT EXISTS workflow_run_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL,
    node_id TEXT,
    node_type TEXT NOT NULL,
    member_id INTEGER,
    parent_step_id INTEGER,
    delegated_by_member_id INTEGER,
    depth INTEGER NOT NULL DEFAULT 0,
    instruction TEXT,
    iteration INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'rodando',
    model TEXT,
    claude_session_id TEXT,
    session_mode TEXT,
    output TEXT,
    error TEXT,
    cost_usd REAL NOT NULL DEFAULT 0,
    session_cost_usd REAL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cache_read_tokens INTEGER,
    cache_creation_tokens INTEGER,
    num_turns INTEGER,
    tool_calls TEXT,
    bash_seconds REAL,
    other_tool_seconds REAL,
    actual_model TEXT,
    first_turn_tokens INTEGER,
    toolset_calls INTEGER,
    exit_code INTEGER,
    max_turns INTEGER,
    stop_reason TEXT,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME,
    FOREIGN KEY (run_id) REFERENCES workflow_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_step_id) REFERENCES workflow_run_steps(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_workflow_run_steps_run ON workflow_run_steps(run_id, id)`,
  // Sem chave estrangeira de propósito: a poda de 7 dias apaga a execução e o passo, e esta linha fica.
  `CREATE TABLE IF NOT EXISTS workflow_step_telemetry (
    step_id INTEGER PRIMARY KEY,
    run_id INTEGER NOT NULL,
    workflow_id INTEGER NOT NULL,
    team_id INTEGER,
    node_id TEXT,
    node_type TEXT NOT NULL,
    member_role TEXT,
    iteration INTEGER NOT NULL DEFAULT 0,
    recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cost_usd REAL NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
    num_turns INTEGER NOT NULL DEFAULT 0,
    bash_seconds REAL NOT NULL DEFAULT 0,
    other_tool_seconds REAL NOT NULL DEFAULT 0,
    agent_calls INTEGER NOT NULL DEFAULT 0,
    actual_model TEXT,
    seconds REAL NOT NULL DEFAULT 0,
    first_turn_tokens INTEGER NOT NULL DEFAULT 0,
    toolset_calls INTEGER NOT NULL DEFAULT 0,
    exit_code INTEGER,
    parent_step_id INTEGER,
    status TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_workflow_step_telemetry_workflow
     ON workflow_step_telemetry(workflow_id, recorded_at)`
]

const TELEMETRY_COLUMNS = [
  ['input_tokens', 'INTEGER'],
  ['output_tokens', 'INTEGER'],
  ['cache_read_tokens', 'INTEGER'],
  ['cache_creation_tokens', 'INTEGER'],
  ['num_turns', 'INTEGER'],
  ['tool_calls', 'TEXT'],
  ['bash_seconds', 'REAL'],
  ['other_tool_seconds', 'REAL'],
  ['actual_model', 'TEXT'],
  ['first_turn_tokens', 'INTEGER'],
  ['toolset_calls', 'INTEGER']
] as const

const DURABLE_COLUMNS = [
  ['seconds', 'REAL NOT NULL DEFAULT 0'],
  ['first_turn_tokens', 'INTEGER NOT NULL DEFAULT 0'],
  ['toolset_calls', 'INTEGER NOT NULL DEFAULT 0'],
  ['exit_code', 'INTEGER'],
  ['parent_step_id', 'INTEGER'],
  ['status', 'TEXT']
] as const

export function ensureWorkflowSchema(db: SqliteLike): void {
  for (const sql of SCHEMA) db.prepare(sql).run()
  const columns = db.prepare("PRAGMA table_info('tasks')").all() as { name: string }[]
  if (!columns.some((c) => c.name === 'workflow_id')) {
    db.prepare(
      'ALTER TABLE tasks ADD COLUMN workflow_id INTEGER REFERENCES workflows(id) ON DELETE SET NULL'
    ).run()
  }
  const wfColumns = db.prepare("PRAGMA table_info('workflows')").all() as { name: string }[]
  if (!wfColumns.some((c) => c.name === 'step_budget_usd')) {
    db.prepare('ALTER TABLE workflows ADD COLUMN step_budget_usd REAL').run()
  }
  if (!wfColumns.some((c) => c.name === 'by_task')) {
    db.prepare('ALTER TABLE workflows ADD COLUMN by_task INTEGER NOT NULL DEFAULT 0').run()
    const rows = db.prepare('SELECT id, graph FROM workflows').all() as WorkflowRow[]
    const setByTask = db.prepare('UPDATE workflows SET by_task = 1 WHERE id = ?')
    for (const row of rows) if (/\{\{\s*task\./.test(row.graph)) setByTask.run(row.id)
  }
  if (!wfColumns.some((c) => c.name === 'allowed_tools')) {
    db.prepare("ALTER TABLE workflows ADD COLUMN allowed_tools TEXT NOT NULL DEFAULT '[]'").run()
  }
  if (!wfColumns.some((c) => c.name === 'lean_steps')) {
    db.prepare('ALTER TABLE workflows ADD COLUMN lean_steps INTEGER NOT NULL DEFAULT 1').run()
  }
  for (const column of ['helper_agents', 'step_toolset', 'short_output']) {
    if (!wfColumns.some((c) => c.name === column)) {
      db.prepare(`ALTER TABLE workflows ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 1`).run()
    }
  }
  if (!wfColumns.some((c) => c.name === 'member_session_mode')) {
    db.prepare(
      "ALTER TABLE workflows ADD COLUMN member_session_mode TEXT NOT NULL DEFAULT 'nova'"
    ).run()
  }
  const runColumns = db.prepare("PRAGMA table_info('workflow_runs')").all() as { name: string }[]
  if (!runColumns.some((c) => c.name === 'working_dir')) {
    db.prepare('ALTER TABLE workflow_runs ADD COLUMN working_dir TEXT').run()
  }
  if (!runColumns.some((c) => c.name === 'engine_state')) {
    db.prepare('ALTER TABLE workflow_runs ADD COLUMN engine_state TEXT').run()
  }
  if (!runColumns.some((c) => c.name === 'settings_snapshot')) {
    db.prepare('ALTER TABLE workflow_runs ADD COLUMN settings_snapshot TEXT').run()
  }
  if (!runColumns.some((c) => c.name === 'auto_mode')) {
    db.prepare('ALTER TABLE workflow_runs ADD COLUMN auto_mode INTEGER NOT NULL DEFAULT 0').run()
  }
  if (!runColumns.some((c) => c.name === 'delivery_id')) {
    db.prepare('ALTER TABLE workflow_runs ADD COLUMN delivery_id INTEGER').run()
  }
  db.prepare(
    'CREATE INDEX IF NOT EXISTS idx_workflow_runs_delivery ON workflow_runs(delivery_id)'
  ).run()
  const stepColumns = db.prepare("PRAGMA table_info('workflow_run_steps')").all() as {
    name: string
  }[]
  if (!stepColumns.some((c) => c.name === 'pid')) {
    db.prepare('ALTER TABLE workflow_run_steps ADD COLUMN pid INTEGER').run()
  }
  if (!stepColumns.some((c) => c.name === 'session_cost_usd')) {
    db.prepare('ALTER TABLE workflow_run_steps ADD COLUMN session_cost_usd REAL').run()
  }
  for (const [name, type] of TELEMETRY_COLUMNS) {
    if (!stepColumns.some((c) => c.name === name)) {
      db.prepare(`ALTER TABLE workflow_run_steps ADD COLUMN ${name} ${type}`).run()
    }
  }
  if (!stepColumns.some((c) => c.name === 'exit_code')) {
    db.prepare('ALTER TABLE workflow_run_steps ADD COLUMN exit_code INTEGER').run()
  }
  if (!stepColumns.some((c) => c.name === 'max_turns')) {
    db.prepare('ALTER TABLE workflow_run_steps ADD COLUMN max_turns INTEGER').run()
  }
  if (!stepColumns.some((c) => c.name === 'stop_reason')) {
    db.prepare('ALTER TABLE workflow_run_steps ADD COLUMN stop_reason TEXT').run()
  }
  const durableColumns = db.prepare("PRAGMA table_info('workflow_step_telemetry')").all() as {
    name: string
  }[]
  for (const [name, type] of DURABLE_COLUMNS) {
    if (!durableColumns.some((c) => c.name === name)) {
      db.prepare(`ALTER TABLE workflow_step_telemetry ADD COLUMN ${name} ${type}`).run()
    }
  }
  renameLegacyMcpTools(db)
}

function renameLegacyMcpTools(db: SqliteLike): void {
  const rows = db
    .prepare(
      `SELECT id, allowed_tools FROM agents
       WHERE allowed_tools LIKE '%mcp__crafytask%' OR allowed_tools LIKE '%mcp__ticktask%'`
    )
    .all() as { id: number; allowed_tools: string }[]
  const update = db.prepare('UPDATE agents SET allowed_tools = ? WHERE id = ?')
  for (const row of rows) {
    const tools = [...new Set((JSON.parse(row.allowed_tools) as string[]).map(currentMcpTool))]
    update.run(JSON.stringify(tools), row.id)
  }
}

function requireName(name: string, what: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error(`O nome do ${what} não pode ficar vazio.`)
  return trimmed
}

function optionalName(name: string | undefined, what: string): string | undefined {
  return name === undefined ? undefined : requireName(name, what)
}

function json(value: unknown): string | null | undefined {
  if (value === undefined) return undefined
  return value === null ? null : JSON.stringify(value)
}

export function usageNames(usage: WorkflowUsage[]): string {
  return [...new Set(usage.map((u) => u.workflow_name))].join(', ')
}

// ===================== AGENTES =====================

type AgentRow = Omit<Agent, 'allowed_tools' | 'skill_ids'> & {
  allowed_tools: string
  skill_ids: string | null
}

const AGENT_SELECT = `SELECT a.*, (
    SELECT group_concat(skill_id) FROM agent_skill_links WHERE agent_id = a.id
  ) AS skill_ids FROM agents a`

function toAgent(row: AgentRow): Agent {
  return {
    ...row,
    allowed_tools: JSON.parse(row.allowed_tools),
    skill_ids: row.skill_ids
      ? row.skill_ids
          .split(',')
          .map(Number)
          .sort((a, b) => a - b)
      : []
  }
}

export function listClaudeProjectDirs(db: SqliteLike): { name: string; dir: string }[] {
  return db
    .prepare(
      `SELECT name, trim(working_dir) AS dir FROM projects
       WHERE status IN ('active', 'someday') AND trim(coalesce(working_dir, '')) <> ''
       ORDER BY name COLLATE NOCASE, id`
    )
    .all() as { name: string; dir: string }[]
}

export function getClaudeProjectDir(
  db: SqliteLike,
  projectId: number
): { name: string; dir: string } | undefined {
  return db
    .prepare(
      `SELECT name, trim(working_dir) AS dir FROM projects
       WHERE id = ? AND trim(coalesce(working_dir, '')) <> ''`
    )
    .get(projectId) as { name: string; dir: string } | undefined
}

export function listAgents(db: SqliteLike): Agent[] {
  return (db.prepare(`${AGENT_SELECT} ORDER BY a.name, a.id`).all() as AgentRow[]).map(toAgent)
}

export function getAgent(db: SqliteLike, id: number): Agent | undefined {
  const row = db.prepare(`${AGENT_SELECT} WHERE a.id = ?`).get(id) as AgentRow | undefined
  return row && toAgent(row)
}

function writeAgentSkills(db: SqliteLike, agentId: number, skillIds: number[]): void {
  db.prepare('DELETE FROM agent_skill_links WHERE agent_id = ?').run(agentId)
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO agent_skill_links (agent_id, skill_id) VALUES (?, ?)'
  )
  for (const skillId of skillIds) stmt.run(agentId, skillId)
}

export function createAgent(db: SqliteLike, input: CreateAgentInput): Agent {
  const name = requireName(input.name, 'agente')
  const external = input.source === 'claude' ? input.external_name?.trim() : undefined
  let id = 0
  db.transaction(() => {
    const existing = external
      ? (db
          .prepare(
            `SELECT id FROM agents WHERE source = 'claude' AND external_name = ? ORDER BY id LIMIT 1`
          )
          .get(external) as { id: number } | undefined)
      : undefined
    if (existing) {
      id = existing.id
      return
    }
    id = insertId(
      db
        .prepare(
          `INSERT INTO agents (team_id, name, description, instructions, model, allowed_tools,
             source, external_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.team_id ?? null,
          name,
          input.description ?? '',
          input.instructions ?? '',
          input.model ?? null,
          JSON.stringify(input.allowed_tools ?? []),
          input.source ?? 'local',
          input.external_name ?? null
        )
    )
    writeAgentSkills(db, id, input.skill_ids ?? [])
  })()
  return getAgent(db, id) as Agent
}

export function updateAgent(db: SqliteLike, id: number, input: UpdateAgentInput): void {
  db.transaction(() => {
    setFields(db, 'agents', id, {
      team_id: input.team_id,
      name: optionalName(input.name, 'agente'),
      description: input.description,
      instructions: input.instructions,
      model: input.model,
      allowed_tools: json(input.allowed_tools),
      source: input.source,
      external_name: input.external_name
    })
    if (input.skill_ids) writeAgentSkills(db, id, input.skill_ids)
  })()
}

/** Nós de workflow que usam o agente. Cópias de grafo nas runs não contam. */
export function agentUsage(db: SqliteLike, agentId: number): WorkflowUsage[] {
  return db
    .prepare(
      `SELECT w.id AS workflow_id, w.name AS workflow_name, json_extract(n.value, '$.id') AS node_id
       FROM workflows w, json_each(w.graph, '$.nodes') n
       WHERE json_extract(n.value, '$.agent_id') = ?
       ORDER BY w.name, w.id`
    )
    .all(agentId) as WorkflowUsage[]
}

const MEMBER_AGENT_USAGE = `SELECT * FROM (
    SELECT m.agent_id, m.id AS member_id, m.role, t.id AS team_id, t.name AS team_name, 0 AS support,
      '' AS when_to_use
    FROM team_members m JOIN agent_teams t ON t.id = m.team_id
    WHERE m.agent_id IS NOT NULL
    UNION ALL
    SELECT s.agent_id, m.id, m.role, t.id, t.name, 1, s.when_to_use
    FROM team_member_agents s JOIN team_members m ON m.id = s.member_id
    JOIN agent_teams t ON t.id = m.team_id
  )`

type MemberAgentUsageRow = Omit<AgentMemberUsage, 'support'> & { agent_id: number; support: number }

const toMemberUsage = (row: MemberAgentUsageRow): AgentMemberUsage => ({
  member_id: row.member_id,
  role: row.role,
  team_id: row.team_id,
  team_name: row.team_name,
  support: row.support === 1,
  when_to_use: row.when_to_use
})

export function agentMembers(db: SqliteLike, agentId: number): AgentMemberUsage[] {
  return (
    db
      .prepare(`${MEMBER_AGENT_USAGE} WHERE agent_id = ? ORDER BY team_name, role, member_id`)
      .all(agentId) as MemberAgentUsageRow[]
  ).map(toMemberUsage)
}

export function listAgentUsage(db: SqliteLike): AgentUsage[] {
  const byAgent = new Map<number, AgentUsage>()
  const entry = (agentId: number): AgentUsage => {
    let usage = byAgent.get(agentId)
    if (!usage) {
      usage = { agent_id: agentId, workflows: [], members: [] }
      byAgent.set(agentId, usage)
    }
    return usage
  }
  const workflows = db
    .prepare(
      `SELECT DISTINCT used.agent_id, used.workflow_id, used.workflow_name FROM (
         SELECT CASE json_extract(n.value, '$.type') WHEN 'membro' THEN m.agent_id
                  ELSE json_extract(n.value, '$.agent_id') END AS agent_id,
                w.id AS workflow_id, w.name AS workflow_name
         FROM workflows w
         JOIN json_each(w.graph, '$.nodes') n
         LEFT JOIN team_members m ON m.id = json_extract(n.value, '$.member_id')
       ) used
       WHERE used.agent_id IS NOT NULL
       ORDER BY used.workflow_name, used.workflow_id`
    )
    .all() as { agent_id: number; workflow_id: number; workflow_name: string }[]
  for (const { agent_id, ...workflow } of workflows) entry(agent_id).workflows.push(workflow)
  const members = db
    .prepare(`${MEMBER_AGENT_USAGE} ORDER BY team_name, role, member_id`)
    .all() as MemberAgentUsageRow[]
  for (const row of members) entry(row.agent_id).members.push(toMemberUsage(row))
  return [...byAgent.values()]
}

export function deleteAgent(db: SqliteLike, id: number): void {
  const usage = agentUsage(db, id)
  if (usage.length > 0) {
    throw new Error(`O agente está em uso nos workflows: ${usageNames(usage)}.`)
  }
  const members = agentMembers(db, id)
  if (members.length > 0) {
    const names = members
      .map((m) => `${m.support ? 'apoio de ' : ''}${m.role} (${m.team_name})`)
      .join(', ')
    throw new Error(`O agente está em uso pelos membros: ${names}.`)
  }
  db.prepare('DELETE FROM agents WHERE id = ?').run(id)
}

// ===================== SKILLS =====================

export function listSkills(db: SqliteLike): AgentSkill[] {
  return db.prepare('SELECT * FROM agent_skills ORDER BY name, id').all() as AgentSkill[]
}

export function getSkill(db: SqliteLike, id: number): AgentSkill | undefined {
  return db.prepare('SELECT * FROM agent_skills WHERE id = ?').get(id) as AgentSkill | undefined
}

export function createSkill(db: SqliteLike, input: CreateAgentSkillInput): AgentSkill {
  const id = insertId(
    db
      .prepare(
        `INSERT INTO agent_skills (team_id, name, description, body, source, external_name)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.team_id ?? null,
        requireName(input.name, 'skill'),
        input.description ?? '',
        input.body ?? '',
        input.source ?? 'local',
        input.external_name ?? null
      )
  )
  return getSkill(db, id) as AgentSkill
}

export function updateSkill(db: SqliteLike, id: number, input: UpdateAgentSkillInput): void {
  setFields(db, 'agent_skills', id, {
    team_id: input.team_id,
    name: optionalName(input.name, 'skill'),
    description: input.description,
    body: input.body,
    source: input.source,
    external_name: input.external_name
  })
}

export function skillUsage(db: SqliteLike, skillId: number): WorkflowUsage[] {
  return db
    .prepare(
      `SELECT w.id AS workflow_id, w.name AS workflow_name, json_extract(n.value, '$.id') AS node_id
       FROM workflows w, json_each(w.graph, '$.nodes') n, json_each(n.value, '$.skill_ids') s
       WHERE s.value = ?
       ORDER BY w.name, w.id`
    )
    .all(skillId) as WorkflowUsage[]
}

export function deleteSkill(db: SqliteLike, id: number): void {
  const usage = skillUsage(db, id)
  if (usage.length > 0) {
    throw new Error(`A skill está em uso nos workflows: ${usageNames(usage)}.`)
  }
  db.prepare('DELETE FROM agent_skills WHERE id = ?').run(id)
}

// ===================== WORKFLOWS =====================

export function emptyWorkflowGraph(): WorkflowGraph {
  return { nodes: [{ id: 'inicio', type: 'inicio', position: { x: 0, y: 0 } }], edges: [] }
}

type WorkflowRow = Omit<
  Workflow,
  | 'graph'
  | 'schedule'
  | 'schedule_enabled'
  | 'by_task'
  | 'lean_steps'
  | 'helper_agents'
  | 'step_toolset'
  | 'short_output'
  | 'allowed_tools'
  | 'shared_with'
> & {
  graph: string
  allowed_tools: string
  schedule: string | null
  schedule_enabled: number
  by_task: number
  lean_steps: number
  helper_agents: number
  step_toolset: number
  short_output: number
}

export type ShareSource = Pick<Workflow, 'graph' | 'team_id' | 'working_dir' | 'project_id'>

/** O vínculo do workflow com outro time, com o que falta para ele rodar. */
export function describeShare(
  db: SqliteLike,
  workflow: ShareSource,
  team: { id: number; name: string },
  map: WorkflowMemberMap
): WorkflowShare {
  const members = db
    .prepare('SELECT id, role, team_id FROM team_members WHERE team_id IN (?, ?)')
    .all(team.id, workflow.team_id) as { id: number; role: string; team_id: number }[]
  const ofOwner = (table: 'agents' | 'agent_skills', ids: number[]): string[] => {
    if (ids.length === 0) return []
    const rows = db
      .prepare(
        `SELECT name FROM ${table} WHERE team_id IS NOT NULL AND team_id <> ?
         AND id IN (${placeholders(ids)}) ORDER BY id`
      )
      .all(team.id, ...ids) as { name: string }[]
    return rows.map((r) => `«${r.name}»`)
  }
  const { nodes } = workflow.graph
  const agents = ofOwner(
    'agents',
    nodes.flatMap((n) => (n.type === 'agente' && n.agent_id != null ? [n.agent_id] : []))
  )
  const skills = ofOwner(
    'agent_skills',
    nodes.flatMap((n) => n.skill_ids ?? [])
  )
  const project =
    workflow.project_id == null
      ? undefined
      : (db.prepare('SELECT working_dir FROM projects WHERE id = ?').get(workflow.project_id) as
          | { working_dir: string | null }
          | undefined)
  const dir = workflow.working_dir ?? project?.working_dir
  const notices = [
    dir &&
      `A pasta do workflow (${dir}) vale no lugar da pasta do time; a da tarefa continua vencendo.`,
    skills.length > 0 && `Skills de outro time não vão no passo: ${skills.join(', ')}.`
  ].filter(Boolean)
  return {
    team_id: team.id,
    team_name: team.name,
    member_map: map,
    problem:
      linkProblem(
        workflow.graph,
        map,
        members.filter((m) => m.team_id === team.id).map((m) => m.id),
        new Map(members.map((m) => [m.id, m.role]))
      ) ??
      (agents.length > 0
        ? `o time não enxerga ${agents.join(', ')}: deixe o agente sem time`
        : null),
    notice: notices.length > 0 ? notices.join(' ') : null
  }
}

/** Grava o par do time sem conferir se está completo: quem chama confere, ou aceita o aviso na leitura. */
export function writeTeamLink(
  db: SqliteLike,
  workflowId: number,
  teamId: number,
  map: WorkflowMemberMap
): void {
  db.prepare(
    `INSERT INTO workflow_team_links (workflow_id, team_id, member_map) VALUES (?, ?, ?)
     ON CONFLICT (workflow_id, team_id) DO UPDATE SET member_map = excluded.member_map`
  ).run(workflowId, teamId, JSON.stringify(map))
}

/** Por que o time não roda o workflow; null se roda. Dono e workflow sem nó Membro dispensam vínculo. */
export function teamRunProblem(workflow: Workflow, teamId: number | null): string | null {
  if (teamId === null || workflow.team_id === null || workflow.team_id === teamId) return null
  const share = workflow.shared_with.find((s) => s.team_id === teamId)
  if (share) return share.problem
  return graphMemberIds(workflow.graph).length > 0 ? 'o time não está ligado a ele' : null
}

/** O próprio time quando ele está ligado ao workflow; senão null, e a execução fica com o dono. */
export function linkedTeam(
  db: SqliteLike,
  workflowId: number,
  teamId: number | null
): number | null {
  const link = db
    .prepare('SELECT team_id FROM workflow_team_links WHERE workflow_id = ? AND team_id = ?')
    .get(workflowId, teamId)
  return link ? teamId : null
}

function toWorkflow(db: SqliteLike, row: WorkflowRow): Workflow {
  const workflow = parseWorkflow(row)
  const links = db
    .prepare(
      `SELECT l.team_id AS id, t.name, l.member_map FROM workflow_team_links l
       JOIN agent_teams t ON t.id = l.team_id WHERE l.workflow_id = ? ORDER BY l.team_id`
    )
    .all(row.id) as { id: number; name: string; member_map: string }[]
  return {
    ...workflow,
    shared_with: links.map((l) => describeShare(db, workflow, l, JSON.parse(l.member_map)))
  }
}

function parseWorkflow(row: WorkflowRow): Omit<Workflow, 'shared_with'> {
  return {
    ...row,
    graph: JSON.parse(row.graph),
    schedule: row.schedule ? JSON.parse(row.schedule) : null,
    schedule_enabled: row.schedule_enabled === 1,
    by_task: row.by_task === 1,
    lean_steps: row.lean_steps === 1,
    helper_agents: row.helper_agents === 1,
    step_toolset: row.step_toolset === 1,
    short_output: row.short_output === 1,
    allowed_tools: normalizeAllowedTools(JSON.parse(row.allowed_tools))
  }
}

export function listWorkflows(db: SqliteLike): Workflow[] {
  const rows = db.prepare('SELECT * FROM workflows ORDER BY name, id').all() as WorkflowRow[]
  return rows.map((row) => toWorkflow(db, row))
}

export function getWorkflow(db: SqliteLike, id: number): Workflow | undefined {
  const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as WorkflowRow | undefined
  return row && toWorkflow(db, row)
}

export function createWorkflow(db: SqliteLike, input: CreateWorkflowInput): Workflow {
  const id = insertId(
    db
      .prepare(
        `INSERT INTO workflows (team_id, project_id, name, description, graph, default_model,
           session_mode, working_dir, permission_mode, step_timeout_seconds, step_budget_usd,
           schedule, schedule_enabled, by_task, lean_steps, helper_agents, step_toolset,
           short_output, member_session_mode, allowed_tools)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.team_id ?? null,
        input.project_id ?? null,
        requireName(input.name, 'workflow'),
        input.description ?? '',
        JSON.stringify(input.graph ?? emptyWorkflowGraph()),
        input.default_model ?? null,
        input.session_mode ?? 'unica',
        input.working_dir ?? null,
        input.permission_mode ?? null,
        input.step_timeout_seconds ?? DEFAULT_STEP_TIMEOUT_SECONDS,
        input.step_budget_usd ?? null,
        json(input.schedule ?? null) as string | null,
        input.schedule_enabled ? 1 : 0,
        input.by_task ? 1 : 0,
        input.lean_steps === false ? 0 : 1,
        input.helper_agents === false ? 0 : 1,
        input.step_toolset === false ? 0 : 1,
        input.short_output === false ? 0 : 1,
        input.member_session_mode ?? 'nova',
        JSON.stringify(input.allowed_tools ?? [])
      )
  )
  return getWorkflow(db, id) as Workflow
}

export function updateWorkflow(db: SqliteLike, id: number, input: UpdateWorkflowInput): void {
  const allowedTools =
    input.allowed_tools &&
    keepOrigins(getWorkflow(db, id)?.allowed_tools ?? [], input.allowed_tools)
  setFields(db, 'workflows', id, {
    team_id: input.team_id,
    project_id: input.project_id,
    name: optionalName(input.name, 'workflow'),
    description: input.description,
    graph: input.graph === undefined ? undefined : JSON.stringify(input.graph),
    default_model: input.default_model,
    session_mode: input.session_mode,
    working_dir: input.working_dir,
    permission_mode: input.permission_mode,
    step_timeout_seconds: input.step_timeout_seconds,
    step_budget_usd: input.step_budget_usd,
    schedule: json(input.schedule),
    schedule_enabled:
      input.schedule_enabled === undefined ? undefined : input.schedule_enabled ? 1 : 0,
    by_task: input.by_task === undefined ? undefined : input.by_task ? 1 : 0,
    lean_steps: input.lean_steps === undefined ? undefined : input.lean_steps ? 1 : 0,
    helper_agents: input.helper_agents === undefined ? undefined : input.helper_agents ? 1 : 0,
    step_toolset: input.step_toolset === undefined ? undefined : input.step_toolset ? 1 : 0,
    short_output: input.short_output === undefined ? undefined : input.short_output ? 1 : 0,
    member_session_mode: input.member_session_mode,
    allowed_tools: json(allowedTools),
    last_scheduled_at: input.last_scheduled_at
  })
  if (input.team_id != null) {
    db.prepare('DELETE FROM workflow_team_links WHERE workflow_id = ? AND team_id = ?').run(
      id,
      input.team_id
    )
  }
}

export const ACTIVE_RUN_STATUSES: WorkflowRunStatus[] = ['fila', 'rodando', 'pausada', 'aguardando']
export const ENDED_RUN_STATUSES: WorkflowRunStatus[] = ['ok', 'falhou', 'cancelada']

export function placeholders(values: unknown[]): string {
  return values.map(() => '?').join(', ')
}

/** Apaga o workflow e as runs dele. Devolve os ids das runs, para apagar as pastas de log. */
export function deleteWorkflow(db: SqliteLike, id: number): number[] {
  const active = db
    .prepare(
      `SELECT COUNT(*) AS n FROM workflow_runs
       WHERE workflow_id = ? AND status IN (${placeholders(ACTIVE_RUN_STATUSES)})`
    )
    .get(id, ...ACTIVE_RUN_STATUSES) as { n: number }
  if (active.n > 0) throw new Error('O workflow tem execução na fila, rodando ou parada.')
  const runIds = (
    db.prepare('SELECT id FROM workflow_runs WHERE workflow_id = ?').all(id) as { id: number }[]
  ).map((r) => r.id)
  db.prepare('DELETE FROM workflows WHERE id = ?').run(id)
  return runIds
}

// ===================== RUNS =====================

const RUN_TRANSITIONS: Record<WorkflowRunStatus, WorkflowRunStatus[]> = {
  fila: ['rodando', 'falhou', 'cancelada'],
  rodando: ['pausada', 'aguardando', 'ok', 'falhou', 'cancelada'],
  pausada: ['rodando', 'falhou', 'cancelada'],
  aguardando: ['rodando', 'falhou', 'cancelada'],
  ok: [],
  falhou: [],
  cancelada: []
}

export const RUN_SUMMARY_COLUMNS = `r.id, r.workflow_id, w.name AS workflow_name, r.origin, r.task_id,
  r.team_id, r.intake_id, r.intake_position, r.intake_mode, r.parent_step_id, r.input, r.output,
  r.status, r.pause_reason, r.created_at, r.started_at, r.ended_at, r.error, r.cost_usd,
  r.working_dir, r.delivery_id`

export const DELIVERY_PROJECT_COLUMNS =
  'dp.id AS delivery_project_id, dp.name AS delivery_project_name'

/** Sobre uma consulta com workflow_runs r. */
export const DELIVERY_PROJECT_JOIN = `LEFT JOIN project_deliveries pd ON pd.id = r.delivery_id
  LEFT JOIN projects dp ON dp.id = pd.project_id`

type DeliveryProjectRow = {
  delivery_project_id: number | null
  delivery_project_name: string | null
}

export function withDeliveryProject<T extends DeliveryProjectRow>(
  row: T
): Omit<T, keyof DeliveryProjectRow> & { delivery_project: RunDeliveryProject } {
  const { delivery_project_id, delivery_project_name, ...rest } = row
  return {
    ...rest,
    delivery_project:
      delivery_project_id === null
        ? null
        : { id: delivery_project_id, name: delivery_project_name! }
  }
}

export function runDeliveryProject(db: SqliteLike, runId: number): RunDeliveryProject {
  const row = db
    .prepare(
      `SELECT ${DELIVERY_PROJECT_COLUMNS} FROM workflow_runs r ${DELIVERY_PROJECT_JOIN}
       WHERE r.id = ?`
    )
    .get(runId) as DeliveryProjectRow | undefined
  return row ? withDeliveryProject(row).delivery_project : null
}

type RunRow = Omit<WorkflowRun, 'graph_snapshot' | 'team_snapshot'> & {
  graph_snapshot: string
  team_snapshot: string | null
}

export type MemberRow = Omit<
  TeamMember,
  'can_delegate' | 'iterative' | 'workflow_ids' | 'support_agents'
> & {
  can_delegate: number
  iterative: number
  workflow_ids: string | null
  support_agents: string | null
}

export const MEMBER_SELECT = `SELECT m.*, (
    SELECT group_concat(workflow_id) FROM team_member_workflows WHERE member_id = m.id
  ) AS workflow_ids, (
    SELECT json_group_array(json_object('agent_id', agent_id, 'when_to_use', when_to_use))
    FROM (SELECT agent_id, when_to_use FROM team_member_agents
          WHERE member_id = m.id ORDER BY position)
  ) AS support_agents FROM team_members m`

export function toMember(row: MemberRow): TeamMember {
  return {
    ...row,
    can_delegate: row.can_delegate === 1,
    iterative: row.iterative === 1,
    workflow_ids: row.workflow_ids
      ? row.workflow_ids
          .split(',')
          .map(Number)
          .sort((a, b) => a - b)
      : [],
    support_agents: row.support_agents ? JSON.parse(row.support_agents) : []
  }
}

function teamSnapshot(db: SqliteLike, teamId: number): TeamSnapshot {
  const rows = db
    .prepare(
      `SELECT m.*, a.name AS agent_name, a.instructions AS agent_instructions
       FROM (${MEMBER_SELECT} WHERE m.team_id = ?) m LEFT JOIN agents a ON a.id = m.agent_id
       ORDER BY m.id`
    )
    .all(teamId) as (MemberRow & { agent_name: string | null; agent_instructions: string | null })[]
  const names = new Map(
    (db.prepare('SELECT id, name FROM agents').all() as { id: number; name: string }[]).map((a) => [
      a.id,
      a.name
    ])
  )
  return {
    members: rows.map(({ agent_name, agent_instructions, ...row }) => {
      const member = toMember(row)
      return {
        ...member,
        agent_name,
        agent_instructions,
        support_agents: member.support_agents.map((s) => ({
          ...s,
          agent_name: names.get(s.agent_id) ?? null
        }))
      }
    })
  }
}

/**
 * A run guarda uma cópia do grafo e do organograma do time no momento da criação. Nasce na fila. De
 * um time ligado, o grafo já sai com os membros dele.
 */
export function createRun(db: SqliteLike, input: CreateWorkflowRunInput): WorkflowRun {
  const workflow = getWorkflow(db, input.workflow_id)
  if (!workflow) throw new Error('Workflow não encontrado.')
  const teamId = input.team_id ?? workflow.team_id
  if (teamId != null) {
    const team = db
      .prepare('SELECT name, default_model FROM agent_teams WHERE id = ?')
      .get(teamId) as Pick<Team, 'name' | 'default_model'> | undefined
    const refusal = teamModelRefusal(team)
    if (refusal) throw new Error(refusal)
    const problem = teamRunProblem(workflow, teamId)
    if (problem) {
      throw new Error(
        `O time ${team?.name ?? teamId} não roda o workflow "${workflow.name}": ${problem}.`
      )
    }
  }
  const share = workflow.shared_with.find((s) => s.team_id === teamId)
  const result = db
    .prepare(
      `INSERT INTO workflow_runs (workflow_id, graph_snapshot, team_snapshot, origin, task_id,
         team_id, intake_id, intake_position, intake_mode, parent_step_id, input, delivery_id,
         auto_mode)
       SELECT id, COALESCE(?, graph), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM workflows WHERE id = ?`
    )
    .run(
      share ? JSON.stringify(graphForTeam(workflow.graph, share.member_map)) : null,
      teamId == null ? null : JSON.stringify(teamSnapshot(db, teamId)),
      input.origin,
      input.task_id ?? null,
      teamId,
      input.intake_id ?? null,
      input.intake_position ?? null,
      input.intake_mode ?? null,
      input.parent_step_id ?? null,
      input.input ?? null,
      input.delivery_id ?? null,
      input.auto_mode ? 1 : 0,
      input.workflow_id
    ) as { changes: number | bigint }
  if (Number(result.changes) === 0) throw new Error('Workflow não encontrado.')
  return getRun(db, insertId(result)) as WorkflowRun
}

export function getRun(db: SqliteLike, id: number): WorkflowRun | undefined {
  const row = db
    .prepare(
      `SELECT ${RUN_SUMMARY_COLUMNS}, r.graph_snapshot, r.team_snapshot
       FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id WHERE r.id = ?`
    )
    .get(id) as RunRow | undefined
  if (!row) return undefined
  return {
    ...row,
    graph_snapshot: JSON.parse(row.graph_snapshot),
    team_snapshot: row.team_snapshot ? withSupportAgents(JSON.parse(row.team_snapshot)) : null
  }
}

/** Cópias gravadas antes dos agentes de apoio não têm a lista. */
function withSupportAgents(snapshot: TeamSnapshot): TeamSnapshot {
  return {
    ...snapshot,
    members: snapshot.members.map((m) => ({ ...m, support_agents: m.support_agents ?? [] }))
  }
}

export function listRuns(db: SqliteLike, filters: WorkflowRunFilters = {}): WorkflowRunSummary[] {
  const where: string[] = []
  const params: SqliteParam[] = []
  for (const key of ['workflow_id', 'team_id', 'task_id', 'intake_id'] as const) {
    if (filters[key] === undefined) continue
    where.push(`r.${key} = ?`)
    params.push(filters[key])
  }
  if (filters.parent_run_id !== undefined) {
    where.push('r.parent_step_id IN (SELECT id FROM workflow_run_steps WHERE run_id = ?)')
    params.push(filters.parent_run_id)
  }
  if (filters.ids) {
    where.push(`r.id IN (${placeholders(filters.ids)})`)
    params.push(...filters.ids)
  }
  if (filters.status?.length) {
    where.push(`r.status IN (${placeholders(filters.status)})`)
    params.push(...filters.status)
  }
  let sql = `SELECT ${RUN_SUMMARY_COLUMNS} FROM workflow_runs r
    JOIN workflows w ON w.id = r.workflow_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY r.created_at DESC, r.id DESC`
  if (filters.limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?'
    params.push(filters.limit, filters.offset ?? 0)
  }
  return db.prepare(sql).all(...params) as WorkflowRunSummary[]
}

/**
 * Muda o estado conforme RUN_TRANSITIONS: entrar em `rodando` marca o início (só na primeira vez),
 * um estado final marca o fim, sair de `pausada` limpa o motivo da pausa e sair de `aguardando`
 * apaga o estado do motor guardado.
 */
export function updateRun(db: SqliteLike, id: number, input: UpdateWorkflowRunInput): void {
  const current = db.prepare('SELECT status FROM workflow_runs WHERE id = ?').get(id) as
    | { status: WorkflowRunStatus }
    | undefined
  if (!current) throw new Error('Execução não encontrada.')
  const status = input.status ?? current.status
  if (status !== current.status && !RUN_TRANSITIONS[current.status].includes(status)) {
    throw new Error(`A execução não pode ir de ${current.status} para ${status}.`)
  }
  const sets: string[] = ['status = ?']
  const params: SqliteParam[] = [status]
  const fields = {
    input: input.input,
    output: input.output,
    error: input.error,
    cost_usd: input.cost_usd,
    working_dir: input.working_dir,
    pause_reason: status === 'pausada' ? input.pause_reason : null
  }
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    sets.push(`${key} = ?`)
    params.push(value)
  }
  if (status !== 'aguardando') sets.push('engine_state = NULL')
  if (status === 'rodando') sets.push('started_at = COALESCE(started_at, CURRENT_TIMESTAMP)')
  if (status !== current.status && ENDED_RUN_STATUSES.includes(status)) {
    sets.push('ended_at = CURRENT_TIMESTAMP')
  }
  db.prepare(`UPDATE workflow_runs SET ${sets.join(', ')} WHERE id = ?`).run(...params, id)
}

/**
 * O estado do motor de uma run em aguardando, ou da que falhou num passo que parou no limite de
 * turnos, guardado para seguir depois de reiniciar o app.
 */
export function saveEngineState(db: SqliteLike, id: number, state: string): void {
  db.prepare(
    "UPDATE workflow_runs SET engine_state = ? WHERE id = ? AND status IN ('aguardando', 'falhou')"
  ).run(state, id)
}

/** A run que falhou no limite de turnos volta a aguardando no mesmo passo, com o estado guardado. */
export function reopenStoppedRun(db: SqliteLike, runId: number, stepId: number): void {
  db.transaction(() => {
    db.prepare(
      `UPDATE workflow_run_steps SET status = 'aguardando', stop_reason = NULL, error = NULL,
         ended_at = NULL WHERE id = ? AND run_id = ? AND status = 'falhou' AND stop_reason = 'turns'`
    ).run(stepId, runId)
    db.prepare(
      `UPDATE workflow_runs SET status = 'aguardando', error = NULL, ended_at = NULL
       WHERE id = ? AND status = 'falhou' AND engine_state IS NOT NULL`
    ).run(runId)
    syncTelemetryStatus(db, 's.id = ?', stepId)
  })()
}

/** Workflow, time e membros como estavam quando a execução começou: a retomada usa estes. */
export interface RunSettings {
  workflow: Workflow
  team: Team | null
  members: TeamMember[]
  task_mode?: RunTaskMode | null
  /** Contexto do projeto, quando a execução é de uma entrega: a retomada usa o mesmo texto. */
  delivery_context?: string | null
}

/** O que o modo de trabalho da task manda na execução. */
export interface RunTaskMode {
  model: string | null
  max_subagents: number | null
  parallel: boolean
  /** Texto das ferramentas recomendadas; falta na execução começada numa versão anterior. */
  tools?: string
}

export function saveRunSettings(db: SqliteLike, id: number, settings: RunSettings): void {
  db.prepare('UPDATE workflow_runs SET settings_snapshot = ? WHERE id = ?').run(
    JSON.stringify(settings),
    id
  )
}

export function readRunSettings(db: SqliteLike, id: number): RunSettings | null {
  const row = db.prepare('SELECT settings_snapshot FROM workflow_runs WHERE id = ?').get(id) as
    | { settings_snapshot: string | null }
    | undefined
  return row?.settings_snapshot ? JSON.parse(row.settings_snapshot) : null
}

export function readEngineState(db: SqliteLike, id: number): string | null {
  const row = db.prepare('SELECT engine_state FROM workflow_runs WHERE id = ?').get(id) as
    | { engine_state: string | null }
    | undefined
  return row?.engine_state ?? null
}

/** Encerra de uma vez as runs nesses estados e os passos ainda rodando delas. Devolve os ids. */
export function closeRuns(
  db: SqliteLike,
  from: WorkflowRunStatus[],
  status: 'falhou' | 'cancelada',
  error: string | null
): number[] {
  const ids = (
    db
      .prepare(`SELECT id FROM workflow_runs WHERE status IN (${placeholders(from)}) ORDER BY id`)
      .all(...from) as { id: number }[]
  ).map((r) => r.id)
  return closeRunIds(db, ids, status, error)
}

/**
 * Sub-execuções em aguardando que ninguém vai receber: só a run pai em aguardando no passo que
 * rodou o run_workflow é retomada (--resume) com o resultado delas.
 */
export function orphanWaitingSubRuns(db: SqliteLike): number[] {
  return (
    db
      .prepare(
        `SELECT r.id FROM workflow_runs r
         JOIN workflow_run_steps s ON s.id = r.parent_step_id
         JOIN workflow_runs p ON p.id = s.run_id
         WHERE r.status = 'aguardando'
           AND NOT (p.status = 'aguardando'
             AND json_extract(p.engine_state, '$.waiting.step_id') IS s.id)
         ORDER BY r.id`
      )
      .all() as { id: number }[]
  ).map((r) => r.id)
}

/**
 * Sub-execuções já encerradas cuja run de topo ainda espera no passo que as rodou: o app fechou
 * com a sub-execução rodando depois da resposta e ninguém entregou o resultado. Fica de fora o
 * passo que espera uma pergunta própria aberta no Feed.
 */
export function undeliveredSubRuns(db: SqliteLike): number[] {
  return (
    db
      .prepare(
        `SELECT r.id FROM workflow_runs p
         JOIN workflow_runs r ON r.id = (
           SELECT MAX(id) FROM workflow_runs
           WHERE parent_step_id = json_extract(p.engine_state, '$.waiting.step_id'))
         WHERE p.status = 'aguardando' AND p.parent_step_id IS NULL
           AND json_extract(p.engine_state, '$.waiting.kind') = 'passo'
           AND r.status IN ('ok', 'falhou', 'cancelada')
           AND NOT EXISTS (SELECT 1 FROM feed_items f
             WHERE f.step_id = r.parent_step_id AND f.ask_state = 'aguardando')
         ORDER BY r.id`
      )
      .all() as { id: number }[]
  ).map((r) => r.id)
}

export function closeRunIds(
  db: SqliteLike,
  ids: number[],
  status: 'falhou' | 'cancelada',
  error: string | null
): number[] {
  if (ids.length === 0) return []
  db.prepare(
    `UPDATE workflow_run_steps SET status = ?, ended_at = CURRENT_TIMESTAMP
     WHERE status IN ('rodando', 'aguardando') AND run_id IN (${placeholders(ids)})`
  ).run(status, ...ids)
  syncTelemetryStatus(db, `s.run_id IN (${placeholders(ids)})`, ...ids)
  db.prepare(
    `UPDATE workflow_runs SET status = ?, error = COALESCE(?, error), pause_reason = NULL,
       ended_at = CURRENT_TIMESTAMP WHERE id IN (${placeholders(ids)})`
  ).run(status, error, ...ids)
  return ids
}

/** Run encerrada: os passos dela que esperavam resposta encerram junto. */
export function closeWaitingSteps(
  db: SqliteLike,
  runId: number,
  status: 'falhou' | 'cancelada'
): void {
  db.prepare(
    `UPDATE workflow_run_steps SET status = ?, ended_at = CURRENT_TIMESTAMP
     WHERE run_id = ? AND status = 'aguardando'`
  ).run(status, runId)
  syncTelemetryStatus(db, 's.run_id = ?', runId)
}

export function activeTaskRuns(
  db: SqliteLike,
  taskIds: number[]
): Pick<WorkflowRun, 'id' | 'status'>[] {
  if (taskIds.length === 0) return []
  return db
    .prepare(
      `SELECT id, status FROM workflow_runs
       WHERE task_id IN (${placeholders(taskIds)}) AND status IN (${placeholders(ACTIVE_RUN_STATUSES)})
       ORDER BY id`
    )
    .all(...taskIds, ...ACTIVE_RUN_STATUSES) as Pick<WorkflowRun, 'id' | 'status'>[]
}

export function deleteRuns(db: SqliteLike, ids: number[]): void {
  if (ids.length === 0) return
  db.prepare(`DELETE FROM workflow_runs WHERE id IN (${placeholders(ids)})`).run(...ids)
}

/**
 * Runs encerradas há mais de RUN_RETENTION_DAYS e os logs dos passos delas, no formato
 * `<runsDir>/<run>/<passo>.jsonl` que o runner grava.
 */
export function prunableRuns(
  db: SqliteLike,
  runsDir: string,
  now: Date = new Date()
): { run_ids: number[]; log_paths: string[] } {
  const rows = db
    .prepare(
      `SELECT r.id AS run_id, s.id AS step_id FROM workflow_runs r
       LEFT JOIN workflow_run_steps s ON s.run_id = r.id
       WHERE r.status IN (${placeholders(ENDED_RUN_STATUSES)})
         AND r.ended_at < datetime(?, '-${RUN_RETENTION_DAYS} days')
       ORDER BY r.id, s.id`
    )
    .all(...ENDED_RUN_STATUSES, now.toISOString().slice(0, 19).replace('T', ' ')) as {
    run_id: number
    step_id: number | null
  }[]
  return {
    run_ids: [...new Set(rows.map((r) => r.run_id))],
    log_paths: rows
      .filter((r) => r.step_id !== null)
      .map((r) => join(runsDir, String(r.run_id), `${r.step_id}.jsonl`))
  }
}

/** Pastas de `<runsDir>` sem run no banco: as de um backup restaurado reusariam o id. */
export function orphanRunDirs(db: SqliteLike, names: string[]): string[] {
  const known = new Set(
    (db.prepare('SELECT id FROM workflow_runs').all() as { id: number }[]).map((r) => String(r.id))
  )
  return names.filter((name) => /^\d+$/.test(name) && !known.has(name))
}

// ===================== PASSOS =====================

const ENDED_STEP_STATUSES: WorkflowStepStatus[] = ['ok', 'falhou', 'cancelada', 'recusada']

type StepRow = Omit<WorkflowRunStep, 'tool_calls'> & { tool_calls: string | null }

const stepOf = (row: StepRow): WorkflowRunStep => ({
  ...row,
  tool_calls: row.tool_calls ? (JSON.parse(row.tool_calls) as Record<string, number>) : null
})

export function getRunStep(db: SqliteLike, id: number): WorkflowRunStep | undefined {
  const row = db.prepare('SELECT * FROM workflow_run_steps WHERE id = ?').get(id) as
    | StepRow
    | undefined
  return row && stepOf(row)
}

export function listRunSteps(db: SqliteLike, runId: number): WorkflowRunStep[] {
  return (
    db
      .prepare('SELECT * FROM workflow_run_steps WHERE run_id = ? ORDER BY id')
      .all(runId) as StepRow[]
  ).map(stepOf)
}

// A árvore da execução raiz da run `?`: ela, as sub-runs e as sub-runs delas.
const RUN_TREE = `WITH RECURSIVE up(id, parent_step_id, level) AS (
     SELECT id, parent_step_id, 0 FROM workflow_runs WHERE id = ?
     UNION ALL
     SELECT r.id, r.parent_step_id, up.level + 1 FROM up
       JOIN workflow_run_steps s ON s.id = up.parent_step_id
       JOIN workflow_runs r ON r.id = s.run_id
   ),
   tree(id) AS (
     SELECT * FROM (SELECT id FROM up ORDER BY level DESC LIMIT 1)
     UNION ALL
     SELECT r.id FROM tree
       JOIN workflow_run_steps s ON s.run_id = tree.id
       JOIN workflow_runs r ON r.parent_step_id = s.id
   )`

/** Delegações e sub-runs de run_workflow da árvore inteira da execução raiz. */
export function countDelegations(db: SqliteLike, runId: number): number {
  const row = db
    .prepare(
      `${RUN_TREE}
       SELECT (SELECT COUNT(*) FROM workflow_run_steps
               WHERE run_id IN (SELECT id FROM tree) AND node_type = 'delegacao'
                 AND status != 'recusada')
            + (SELECT MAX(COUNT(*) - 1, 0) FROM tree) AS n`
    )
    .get(runId) as { n: number }
  return row.n
}

/** Ids da árvore da execução raiz de `runId`: o que um passo dela pode ver. */
export function runTreeIds(db: SqliteLike, runId: number): number[] {
  return (
    db.prepare(`${RUN_TREE} SELECT id FROM tree ORDER BY id`).all(runId) as { id: number }[]
  ).map((r) => r.id)
}

/** Últimos passos `ok` do membro na árvore da execução raiz, do mais antigo ao mais novo. */
export function memberDeliveries(
  db: SqliteLike,
  runId: number,
  memberId: number,
  limit: number
): { id: number; output: string }[] {
  return (
    db
      .prepare(
        `${RUN_TREE}
         SELECT id, output FROM workflow_run_steps
         WHERE run_id IN (SELECT id FROM tree) AND member_id = ? AND status = 'ok'
           AND TRIM(COALESCE(output, '')) != ''
         ORDER BY id DESC LIMIT ?`
      )
      .all(runId, memberId, limit) as { id: number; output: string }[]
  ).reverse()
}

/** Auto mode da árvore da execução: fica na execução raiz e vale para as sub-execuções. */
export function runAutoMode(db: SqliteLike, runId: number): boolean {
  const row = db
    .prepare(
      `${RUN_TREE} SELECT auto_mode FROM workflow_runs WHERE id = (SELECT MIN(id) FROM tree)`
    )
    .get(runId) as { auto_mode: number } | undefined
  return row?.auto_mode === 1
}

export function setRunAutoMode(db: SqliteLike, runId: number, on: boolean): void {
  db.prepare(
    `${RUN_TREE} UPDATE workflow_runs SET auto_mode = ? WHERE id = (SELECT MIN(id) FROM tree)`
  ).run(runId, on ? 1 : 0)
}

/** O passo nasce rodando, com a hora de início. */
export function createRunStep(db: SqliteLike, input: CreateWorkflowRunStepInput): WorkflowRunStep {
  const id = insertId(
    db
      .prepare(
        `INSERT INTO workflow_run_steps (run_id, node_id, node_type, member_id, parent_step_id,
           delegated_by_member_id, depth, instruction, iteration, model, claude_session_id,
           session_mode, max_turns) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.run_id,
        input.node_id ?? null,
        input.node_type,
        input.member_id ?? null,
        input.parent_step_id ?? null,
        input.delegated_by_member_id ?? null,
        input.depth ?? 0,
        input.instruction ?? null,
        input.iteration ?? 0,
        input.model ?? null,
        input.claude_session_id ?? null,
        input.session_mode ?? null,
        input.max_turns ?? null
      )
  )
  return getRunStep(db, id) as WorkflowRunStep
}

/** Passo encerrado não volta a rodar; encerrar marca o fim. */
export function setStepPid(db: SqliteLike, id: number, pid: number): void {
  db.prepare('UPDATE workflow_run_steps SET pid = ? WHERE id = ?').run(pid, id)
}

export function setStepSessionCost(db: SqliteLike, id: number, usd: number): void {
  db.prepare('UPDATE workflow_run_steps SET session_cost_usd = ? WHERE id = ?').run(usd, id)
}

export function setStepTelemetry(db: SqliteLike, id: number, t: StepTelemetry): void {
  db.prepare(
    `UPDATE workflow_run_steps SET input_tokens = ?, output_tokens = ?, cache_read_tokens = ?,
       cache_creation_tokens = ?, num_turns = ?, tool_calls = ?, bash_seconds = ?,
       other_tool_seconds = ?, actual_model = ?, first_turn_tokens = ?, toolset_calls = ?
     WHERE id = ?`
  ).run(
    t.input_tokens,
    t.output_tokens,
    t.cache_read_tokens,
    t.cache_creation_tokens,
    t.num_turns,
    JSON.stringify(t.tool_calls),
    t.bash_seconds,
    t.other_tool_seconds,
    t.actual_model,
    t.first_turn_tokens,
    t.toolset_calls,
    id
  )
}

const STEP_SECONDS = `CAST(strftime('%s', COALESCE(s.ended_at, CURRENT_TIMESTAMP)) AS INTEGER)
  - CAST(strftime('%s', s.started_at) AS INTEGER)`

/** Leva à telemetria durável o status, a duração e o código de saída dos passos que mudaram. */
function syncTelemetryStatus(db: SqliteLike, where: string, ...params: SqliteParam[]): void {
  db.prepare(
    `UPDATE workflow_step_telemetry SET status = s.status, seconds = ${STEP_SECONDS},
       exit_code = s.exit_code
     FROM workflow_run_steps s WHERE s.id = workflow_step_telemetry.step_id AND ${where}`
  ).run(...params)
}

/**
 * Cópia durável da telemetria que `setStepTelemetry` acabou de gravar; o nó Comando não tem log do
 * Claude Code e entra com os tokens em zero. Tokens e turnos são do log inteiro e trocam; `costUsd`
 * é só o deste lançamento e soma, como o `cost_usd` do passo.
 */
export function recordStepTelemetry(db: SqliteLike, stepId: number, costUsd: number): void {
  db.prepare(
    `INSERT INTO workflow_step_telemetry (step_id, run_id, workflow_id, team_id, node_id, node_type,
       member_role, iteration, cost_usd, input_tokens, output_tokens, cache_read_tokens,
       cache_creation_tokens, num_turns, bash_seconds, other_tool_seconds, agent_calls, actual_model,
       seconds, first_turn_tokens, toolset_calls, exit_code, parent_step_id, status)
     SELECT s.id, s.run_id, r.workflow_id, r.team_id, s.node_id, s.node_type, m.role, s.iteration, ?,
       COALESCE(s.input_tokens, 0), COALESCE(s.output_tokens, 0), COALESCE(s.cache_read_tokens, 0),
       COALESCE(s.cache_creation_tokens, 0), COALESCE(s.num_turns, 0), COALESCE(s.bash_seconds, 0),
       COALESCE(s.other_tool_seconds, 0), COALESCE(json_extract(s.tool_calls, '$.Agent'), 0),
       s.actual_model, ${STEP_SECONDS}, COALESCE(s.first_turn_tokens, 0),
       COALESCE(s.toolset_calls, 0), s.exit_code, s.parent_step_id, s.status
     FROM workflow_run_steps s
     JOIN workflow_runs r ON r.id = s.run_id
     LEFT JOIN team_members m ON m.id = s.member_id
     WHERE s.id = ? AND (s.input_tokens IS NOT NULL OR s.node_type = 'comando')
     ON CONFLICT(step_id) DO UPDATE SET
       cost_usd = cost_usd + excluded.cost_usd,
       input_tokens = excluded.input_tokens,
       output_tokens = excluded.output_tokens,
       cache_read_tokens = excluded.cache_read_tokens,
       cache_creation_tokens = excluded.cache_creation_tokens,
       num_turns = excluded.num_turns,
       bash_seconds = excluded.bash_seconds,
       other_tool_seconds = excluded.other_tool_seconds,
       agent_calls = excluded.agent_calls,
       actual_model = excluded.actual_model,
       seconds = excluded.seconds,
       first_turn_tokens = excluded.first_turn_tokens,
       toolset_calls = excluded.toolset_calls,
       status = excluded.status,
       recorded_at = CURRENT_TIMESTAMP`
  ).run(costUsd, stepId)
}

export interface StepTelemetryFilter {
  run_id?: number
  workflow_id?: number
  team_id?: number
  /** Dias em UTC, `AAAA-MM-DD`, os dois inclusive. */
  from?: string
  to?: string
}

export interface StepTelemetryTotals {
  workflow_id: number
  runs: number
  steps: number
  cost_usd: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_creation_tokens: number
  num_turns: number
  bash_seconds: number
  other_tool_seconds: number
  agent_calls: number
  seconds: number
  toolset_calls: number
}

export interface StepTelemetryGroup extends StepTelemetryTotals {
  node_id: string | null
  node_type: string
  member_role: string | null
  actual_model: string | null
}

export interface StepTelemetryRow extends Omit<StepTelemetryGroup, 'runs' | 'steps'> {
  step_id: number
  run_id: number
  team_id: number | null
  parent_step_id: number | null
  iteration: number
  /** null na linha gravada antes da coluna. */
  status: string | null
  exit_code: number | null
  first_turn_tokens: number
  recorded_at: string
}

const TELEMETRY_SUMS = `COUNT(DISTINCT run_id) AS runs, COUNT(*) AS steps, SUM(cost_usd) AS cost_usd,
  SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
  SUM(cache_read_tokens) AS cache_read_tokens, SUM(cache_creation_tokens) AS cache_creation_tokens,
  SUM(num_turns) AS num_turns, SUM(bash_seconds) AS bash_seconds,
  SUM(other_tool_seconds) AS other_tool_seconds, SUM(agent_calls) AS agent_calls,
  SUM(seconds) AS seconds, SUM(toolset_calls) AS toolset_calls`

/** Telemetria durável somada por workflow e por nó, membro e modelo; com `run_id`, também passo a passo. */
export function stepTelemetryReport(
  db: SqliteLike,
  filter: StepTelemetryFilter = {}
): { workflows: StepTelemetryTotals[]; steps: StepTelemetryGroup[]; rows?: StepTelemetryRow[] } {
  const where: string[] = []
  const params: (string | number)[] = []
  const add = (sql: string, value: string | number | undefined): void => {
    if (value === undefined) return
    where.push(sql)
    params.push(value)
  }
  add('run_id = ?', filter.run_id)
  add('workflow_id = ?', filter.workflow_id)
  add('team_id = ?', filter.team_id)
  add('recorded_at >= ?', filter.from)
  add("recorded_at < date(?, '+1 day')", filter.to)
  const from = `FROM workflow_step_telemetry ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`
  const group = 'workflow_id, node_id, node_type, member_role, actual_model'
  return {
    workflows: db
      .prepare(
        `SELECT workflow_id, ${TELEMETRY_SUMS} ${from} GROUP BY workflow_id ORDER BY workflow_id`
      )
      .all(...params) as StepTelemetryTotals[],
    steps: db
      .prepare(`SELECT ${group}, ${TELEMETRY_SUMS} ${from} GROUP BY ${group} ORDER BY ${group}`)
      .all(...params) as StepTelemetryGroup[],
    ...(filter.run_id !== undefined && {
      rows: db.prepare(`SELECT * ${from} ORDER BY step_id`).all(...params) as StepTelemetryRow[]
    })
  }
}

/** Quanto a sessão do Claude Code já tinha gasto. Passo de antes da coluna guardava o acumulado em cost_usd. */
export function sessionCostUsd(db: SqliteLike, sessionId: string): number {
  const row = db
    .prepare(
      `SELECT MAX(COALESCE(session_cost_usd, cost_usd)) AS usd FROM workflow_run_steps
       WHERE claude_session_id = ?`
    )
    .get(sessionId) as { usd: number | null }
  return row.usd ?? 0
}

export interface LiveStepProcess {
  id: number
  run_id: number
  pid: number
}

/** Passos que o banco ainda dá como rodando e que tinham processo. */
export function liveStepProcesses(db: SqliteLike): LiveStepProcess[] {
  return db
    .prepare(
      `SELECT id, run_id, pid FROM workflow_run_steps
       WHERE status IN ('rodando', 'aguardando') AND pid IS NOT NULL ORDER BY id`
    )
    .all() as LiveStepProcess[]
}

export function updateRunStep(db: SqliteLike, id: number, input: UpdateWorkflowRunStepInput): void {
  const current = getRunStep(db, id)
  if (!current) throw new Error('Passo não encontrado.')
  const status = input.status ?? current.status
  if (status !== current.status && ENDED_STEP_STATUSES.includes(current.status)) {
    throw new Error(`O passo não pode ir de ${current.status} para ${status}.`)
  }
  const sets: string[] = ['status = ?']
  const params: SqliteParam[] = [status]
  const fields = {
    claude_session_id: input.claude_session_id,
    output: input.output,
    error: input.error,
    cost_usd: input.cost_usd,
    exit_code: input.exit_code,
    stop_reason: input.stop_reason
  }
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    sets.push(`${key} = ?`)
    params.push(value)
  }
  if (status !== current.status && ENDED_STEP_STATUSES.includes(status)) {
    sets.push('ended_at = CURRENT_TIMESTAMP')
  }
  db.prepare(`UPDATE workflow_run_steps SET ${sets.join(', ')} WHERE id = ?`).run(...params, id)
  if (status !== current.status) syncTelemetryStatus(db, 's.id = ?', id)
}

export function recordRefusedDelegation(
  db: SqliteLike,
  input: Omit<CreateWorkflowRunStepInput, 'node_type'>,
  reason: string
): WorkflowRunStep {
  const step = createRunStep(db, { ...input, node_type: 'delegacao' })
  updateRunStep(db, step.id, { status: 'recusada', error: reason })
  return getRunStep(db, step.id) as WorkflowRunStep
}

/** Passos em árvore: os filhos (delegação) ficam sob o passo pai, na ordem de criação. */
export function runStepTree(steps: WorkflowRunStep[]): WorkflowRunStepNode[] {
  const nodes = new Map(steps.map((s) => [s.id, { ...s, children: [] as WorkflowRunStepNode[] }]))
  const roots: WorkflowRunStepNode[] = []
  for (const node of nodes.values()) {
    const parent = node.parent_step_id !== null ? nodes.get(node.parent_step_id) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}
