import type {
  CreateTeamInput,
  CreateTeamMemberInput,
  MemberSupportAgent,
  Team,
  TeamEntryWorkflow,
  TeamEntryWorkflowInput,
  TeamMember,
  TeamOrgMemberInput,
  TeamOrgSaved,
  TeamSummary,
  UpdateTeamInput,
  UpdateTeamMemberInput,
  WorkflowUsage
} from '@shared/types'
import {
  TEAM_DEFAULT_LIMITS,
  checkMemberRemoval,
  checkOrg,
  checkReportsTo,
  checkSupportAgents,
  normalizeWhenToUse,
  teamLeader,
  type OrgMember
} from '@shared/teamTree'
import { visibleAgentIds } from '@shared/workflowGraph'
import type { SqliteLike } from './tagQueries'
import { insertId, setFields } from './notebookQueries'
import {
  ACTIVE_RUN_STATUSES,
  MEMBER_SELECT,
  listAgents,
  placeholders,
  toMember,
  usageNames,
  type MemberRow
} from './workflowQueries'

export { TEAM_DEFAULT_LIMITS }

// Os triggers limpam as colunas de time e membro que workflowQueries criou sem FOREIGN KEY.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS agent_teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT,
    working_dir TEXT,
    default_model TEXT,
    permission_mode TEXT,
    max_delegation_depth INTEGER NOT NULL DEFAULT ${TEAM_DEFAULT_LIMITS.max_delegation_depth},
    max_delegations_per_run INTEGER NOT NULL DEFAULT ${TEAM_DEFAULT_LIMITS.max_delegations_per_run},
    run_budget_usd REAL NOT NULL DEFAULT ${TEAM_DEFAULT_LIMITS.run_budget_usd},
    max_step_turns INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS team_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    responsibility TEXT NOT NULL DEFAULT '',
    agent_id INTEGER,
    reports_to_member_id INTEGER,
    can_delegate INTEGER NOT NULL DEFAULT 1,
    pos_x REAL NOT NULL DEFAULT 0,
    pos_y REAL NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (team_id) REFERENCES agent_teams(id) ON DELETE CASCADE,
    FOREIGN KEY (agent_id) REFERENCES agents(id),
    FOREIGN KEY (reports_to_member_id) REFERENCES team_members(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members(team_id)`,
  `CREATE TABLE IF NOT EXISTS team_member_workflows (
    member_id INTEGER NOT NULL,
    workflow_id INTEGER NOT NULL,
    PRIMARY KEY (member_id, workflow_id),
    FOREIGN KEY (member_id) REFERENCES team_members(id) ON DELETE CASCADE,
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS team_member_agents (
    member_id INTEGER NOT NULL,
    agent_id INTEGER NOT NULL,
    when_to_use TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (member_id, agent_id),
    FOREIGN KEY (member_id) REFERENCES team_members(id) ON DELETE CASCADE,
    FOREIGN KEY (agent_id) REFERENCES agents(id)
  )`,
  `CREATE TABLE IF NOT EXISTS team_entry_workflows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL,
    workflow_id INTEGER NOT NULL,
    position INTEGER NOT NULL,
    mode TEXT NOT NULL DEFAULT 'cadeia',
    enabled INTEGER NOT NULL DEFAULT 1,
    UNIQUE (team_id, workflow_id),
    FOREIGN KEY (team_id) REFERENCES agent_teams(id) ON DELETE CASCADE,
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
  )`,
  // O time dono (workflows.team_id) nunca tem linha aqui.
  `CREATE TABLE IF NOT EXISTS workflow_team_links (
    workflow_id INTEGER NOT NULL,
    team_id INTEGER NOT NULL,
    member_map TEXT NOT NULL,
    PRIMARY KEY (workflow_id, team_id),
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
    FOREIGN KEY (team_id) REFERENCES agent_teams(id) ON DELETE CASCADE
  )`,
  `CREATE TRIGGER IF NOT EXISTS agent_teams_clear_refs AFTER DELETE ON agent_teams BEGIN
    UPDATE agents SET team_id = NULL WHERE team_id = OLD.id;
    UPDATE agent_skills SET team_id = NULL WHERE team_id = OLD.id;
    UPDATE workflows SET team_id = NULL WHERE team_id = OLD.id;
    UPDATE workflow_runs SET team_id = NULL WHERE team_id = OLD.id;
  END`,
  // O passo guarda o id do membro apagado: a tela da execução acha o cargo no team_snapshot.
  'DROP TRIGGER IF EXISTS team_members_clear_refs'
]

/** Roda depois de ensureWorkflowSchema: as tabelas daqui apontam para agents e workflows. */
export function ensureTeamSchema(db: SqliteLike): void {
  for (const sql of SCHEMA) db.prepare(sql).run()
  const teamColumns = db.prepare("PRAGMA table_info('agent_teams')").all() as { name: string }[]
  if (teamColumns.some((c) => c.name === 'allowed_tools')) {
    db.prepare('ALTER TABLE agent_teams DROP COLUMN allowed_tools').run()
  }
  if (!teamColumns.some((c) => c.name === 'max_step_turns')) {
    db.prepare('ALTER TABLE agent_teams ADD COLUMN max_step_turns INTEGER').run()
  }
  const columns = db.prepare("PRAGMA table_info('tasks')").all() as { name: string }[]
  if (!columns.some((c) => c.name === 'team_id')) {
    db.prepare('ALTER TABLE tasks ADD COLUMN team_id INTEGER REFERENCES agent_teams(id)').run()
  }
  db.prepare('CREATE INDEX IF NOT EXISTS idx_tasks_team ON tasks(team_id)').run()
  const memberColumns = db.prepare("PRAGMA table_info('team_members')").all() as { name: string }[]
  if (!memberColumns.some((c) => c.name === 'iterative')) {
    db.prepare('ALTER TABLE team_members ADD COLUMN iterative INTEGER NOT NULL DEFAULT 0').run()
  }
}

function requireText(value: string, message: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new Error(message)
  return trimmed
}

function checkLimits(input: UpdateTeamInput): void {
  const {
    max_delegation_depth: depth,
    max_delegations_per_run: count,
    run_budget_usd: budget,
    max_step_turns: turns
  } = input
  if (depth !== undefined && !(Number.isInteger(depth) && depth >= 1)) {
    throw new Error('A profundidade de delegação precisa ser um inteiro a partir de 1.')
  }
  if (count !== undefined && !(Number.isInteger(count) && count >= 0)) {
    throw new Error('O máximo de delegações por execução precisa ser um inteiro a partir de 0.')
  }
  if (budget !== undefined && !(Number.isFinite(budget) && budget >= 0)) {
    throw new Error('O teto de gasto por execução não pode ser negativo (0 é sem teto).')
  }
  if (turns != null && !(Number.isInteger(turns) && turns >= 1)) {
    throw new Error('O limite de turnos por passo precisa ser um inteiro a partir de 1.')
  }
}

// ===================== TIMES =====================

export function listTeams(db: SqliteLike): Team[] {
  return db.prepare('SELECT * FROM agent_teams ORDER BY name, id').all() as Team[]
}

export function getTeam(db: SqliteLike, id: number): Team | undefined {
  return db.prepare('SELECT * FROM agent_teams WHERE id = ?').get(id) as Team | undefined
}

export function createTeam(db: SqliteLike, input: CreateTeamInput): Team {
  checkLimits(input)
  const id = insertId(
    db
      .prepare(
        `INSERT INTO agent_teams (name, color, working_dir, default_model, permission_mode,
           max_delegation_depth, max_delegations_per_run, run_budget_usd,
           max_step_turns)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        requireText(input.name, 'O nome do time não pode ficar vazio.'),
        input.color ?? null,
        input.working_dir ?? null,
        input.default_model ?? null,
        input.permission_mode ?? null,
        input.max_delegation_depth ?? TEAM_DEFAULT_LIMITS.max_delegation_depth,
        input.max_delegations_per_run ?? TEAM_DEFAULT_LIMITS.max_delegations_per_run,
        input.run_budget_usd ?? TEAM_DEFAULT_LIMITS.run_budget_usd,
        input.max_step_turns ?? null
      )
  )
  return getTeam(db, id) as Team
}

export function updateTeam(db: SqliteLike, id: number, input: UpdateTeamInput): void {
  checkLimits(input)
  setFields(db, 'agent_teams', id, {
    name:
      input.name === undefined
        ? undefined
        : requireText(input.name, 'O nome do time não pode ficar vazio.'),
    color: input.color,
    working_dir: input.working_dir,
    default_model: input.default_model,
    permission_mode: input.permission_mode,
    max_delegation_depth: input.max_delegation_depth,
    max_delegations_per_run: input.max_delegations_per_run,
    run_budget_usd: input.run_budget_usd,
    max_step_turns: input.max_step_turns
  })
}

/** Resumo da lista de times; custo só das execuções de topo, que já somam as sub-execuções. */
export function listTeamSummaries(db: SqliteLike): TeamSummary[] {
  const rows = db
    .prepare(
      `SELECT t.*,
         (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS member_count,
         l.role AS leader_role, a.name AS leader_agent,
         (SELECT json_group_array(role) FROM (SELECT role FROM team_members
            WHERE team_id = t.id AND reports_to_member_id IS NULL
            ORDER BY id LIMIT -1 OFFSET 1)) AS other_leaders,
         (SELECT COUNT(*) FROM tasks k WHERE k.team_id = t.id) AS task_count,
         (SELECT COUNT(*) FROM workflow_runs r WHERE r.team_id = t.id
            AND r.parent_step_id IS NULL AND r.status IN ('fila', 'rodando')) AS running_runs,
         (SELECT COUNT(*) FROM workflow_runs r WHERE r.team_id = t.id
            AND r.parent_step_id IS NULL AND r.status IN ('pausada', 'aguardando')) AS paused_runs,
         (SELECT r.task_id FROM workflow_runs r WHERE r.team_id = t.id
            AND r.parent_step_id IS NULL AND r.status = 'rodando' AND r.task_id IS NOT NULL
            ORDER BY r.id LIMIT 1) AS running_task_id,
         (SELECT COALESCE(SUM(r.cost_usd), 0) FROM workflow_runs r WHERE r.team_id = t.id
            AND r.parent_step_id IS NULL
            AND r.created_at >= datetime('now', '-7 days')) AS cost_7d
       FROM agent_teams t
       LEFT JOIN team_members l ON l.id = (
         SELECT id FROM team_members WHERE team_id = t.id AND reports_to_member_id IS NULL
         ORDER BY id LIMIT 1)
       LEFT JOIN agents a ON a.id = l.agent_id
       ORDER BY t.name, t.id`
    )
    .all() as (Team &
    Omit<TeamSummary, keyof Team | 'entry' | 'other_leaders'> & {
      other_leaders: string
    })[]
  return rows.map((row) => ({
    ...row,
    other_leaders: JSON.parse(row.other_leaders) as string[],
    entry: listEntryWorkflows(db, row.id).map(({ workflow_id, workflow_name, mode, enabled }) => ({
      workflow_id,
      workflow_name,
      mode,
      enabled
    }))
  }))
}

/** Recusa time com tarefas, workflows (do time, ligados a ele ou com nó de membro dele) ou execução ativa. */
export function deleteTeam(db: SqliteLike, id: number): void {
  const tasks = db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE team_id = ?').get(id) as {
    n: number
  }
  if (tasks.n > 0) throw new Error(`O time tem ${tasks.n} tarefa(s) atrelada(s).`)
  const workflows = db
    .prepare(
      `SELECT DISTINCT w.name FROM workflows w
       WHERE w.team_id = ? OR EXISTS (
         SELECT 1 FROM json_each(w.graph, '$.nodes') n
         JOIN team_members m ON m.id = json_extract(n.value, '$.member_id')
         WHERE m.team_id = ?)
         OR EXISTS (SELECT 1 FROM workflow_team_links l WHERE l.workflow_id = w.id AND l.team_id = ?)
       ORDER BY w.name`
    )
    .all(id, id, id) as { name: string }[]
  if (workflows.length > 0) {
    throw new Error(`O time é usado pelos workflows: ${workflows.map((w) => w.name).join(', ')}.`)
  }
  const runs = db
    .prepare(
      `SELECT COUNT(*) AS n FROM workflow_runs
       WHERE team_id = ? AND status IN (${placeholders(ACTIVE_RUN_STATUSES)})`
    )
    .get(id, ...ACTIVE_RUN_STATUSES) as { n: number }
  if (runs.n > 0) throw new Error('O time tem execução na fila, rodando ou parada.')
  db.prepare('DELETE FROM agent_teams WHERE id = ?').run(id)
}

// ===================== MEMBROS =====================

export function listMembers(db: SqliteLike, teamId: number): TeamMember[] {
  return (
    db.prepare(`${MEMBER_SELECT} WHERE m.team_id = ? ORDER BY m.id`).all(teamId) as MemberRow[]
  ).map(toMember)
}

export function getMember(db: SqliteLike, id: number): TeamMember | undefined {
  const row = db.prepare(`${MEMBER_SELECT} WHERE m.id = ?`).get(id) as MemberRow | undefined
  return row && toMember(row)
}

/** O time inteiro, mais o chefe pedido quando ele é de outro time. */
function orgOf(db: SqliteLike, teamId: number, extraId: number | null = null): OrgMember[] {
  return db
    .prepare(
      'SELECT id, team_id, reports_to_member_id FROM team_members WHERE team_id = ? OR id = ? ORDER BY id'
    )
    .all(teamId, extraId) as OrgMember[]
}

function assertReportsTo(
  db: SqliteLike,
  member: { id: number | null; team_id: number },
  reportsTo: number | null
): void {
  const error = checkReportsTo(orgOf(db, member.team_id, reportsTo), member, reportsTo)
  if (error) throw new Error(error)
}

function writeMemberWorkflows(db: SqliteLike, memberId: number, workflowIds: number[]): void {
  db.prepare('DELETE FROM team_member_workflows WHERE member_id = ?').run(memberId)
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO team_member_workflows (member_id, workflow_id) VALUES (?, ?)'
  )
  for (const workflowId of workflowIds) stmt.run(memberId, workflowId)
}

function assertSupportAgents(
  db: SqliteLike,
  teamId: number,
  agentId: number | null,
  support: MemberSupportAgent[]
): void {
  const error = checkSupportAgents(agentId, support, visibleAgentIds(listAgents(db), teamId))
  if (error) throw new Error(error)
}

function writeMemberAgents(db: SqliteLike, memberId: number, support: MemberSupportAgent[]): void {
  db.prepare('DELETE FROM team_member_agents WHERE member_id = ?').run(memberId)
  const stmt = db.prepare(
    'INSERT INTO team_member_agents (member_id, agent_id, when_to_use, position) VALUES (?, ?, ?, ?)'
  )
  support.forEach((s, i) => stmt.run(memberId, s.agent_id, normalizeWhenToUse(s.when_to_use), i))
}

/** Sem `reports_to_member_id`, o membro novo responde ao líder (ou vira líder do time vazio). */
export function createMember(db: SqliteLike, input: CreateTeamMemberInput): TeamMember {
  const role = requireText(input.role, 'O cargo não pode ficar vazio.')
  const reportsTo =
    input.reports_to_member_id === undefined
      ? (teamLeader(orgOf(db, input.team_id), input.team_id)?.id ?? null)
      : input.reports_to_member_id
  assertReportsTo(db, { id: null, team_id: input.team_id }, reportsTo)
  const support = input.support_agents ?? []
  assertSupportAgents(db, input.team_id, input.agent_id ?? null, support)
  let id = 0
  db.transaction(() => {
    id = insertId(
      db
        .prepare(
          `INSERT INTO team_members (team_id, role, responsibility, agent_id,
             reports_to_member_id, can_delegate, iterative, pos_x, pos_y)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.team_id,
          role,
          input.responsibility ?? '',
          input.agent_id ?? null,
          reportsTo,
          input.can_delegate === false ? 0 : 1,
          input.iterative ? 1 : 0,
          input.pos_x ?? 0,
          input.pos_y ?? 0
        )
    )
    writeMemberWorkflows(db, id, input.workflow_ids ?? [])
    writeMemberAgents(db, id, support)
  })()
  return getMember(db, id) as TeamMember
}

export function updateMember(db: SqliteLike, id: number, input: UpdateTeamMemberInput): void {
  const current = getMember(db, id)
  if (!current) throw new Error('Membro não encontrado.')
  if (input.reports_to_member_id !== undefined) {
    assertReportsTo(db, current, input.reports_to_member_id)
  }
  if (input.agent_id !== undefined || input.support_agents) {
    assertSupportAgents(
      db,
      current.team_id,
      input.agent_id === undefined ? current.agent_id : input.agent_id,
      input.support_agents ?? current.support_agents
    )
  }
  db.transaction(() => {
    setFields(db, 'team_members', id, {
      role:
        input.role === undefined
          ? undefined
          : requireText(input.role, 'O cargo não pode ficar vazio.'),
      responsibility: input.responsibility,
      agent_id: input.agent_id,
      reports_to_member_id: input.reports_to_member_id,
      can_delegate: input.can_delegate === undefined ? undefined : input.can_delegate ? 1 : 0,
      iterative: input.iterative === undefined ? undefined : input.iterative ? 1 : 0,
      pos_x: input.pos_x,
      pos_y: input.pos_y
    })
    if (input.workflow_ids) writeMemberWorkflows(db, id, input.workflow_ids)
    if (input.support_agents) writeMemberAgents(db, id, input.support_agents)
  })()
}

/** O membro vai para o topo e todo líder atual (pode haver mais de um ramo) passa a responder a ele. */
export function setTeamLeader(db: SqliteLike, memberId: number): void {
  const member = getMember(db, memberId)
  if (!member) throw new Error('Membro não encontrado.')
  db.transaction(() => {
    db.prepare(
      `UPDATE team_members SET reports_to_member_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE team_id = ? AND reports_to_member_id IS NULL AND id <> ?`
    ).run(memberId, member.team_id, memberId)
    db.prepare(
      'UPDATE team_members SET reports_to_member_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(memberId)
  })()
}

/** Nós de workflow que chamam o membro, direto ou pelo vínculo do time dele. Cópias de grafo nas runs não contam. */
export function memberUsage(db: SqliteLike, memberId: number): WorkflowUsage[] {
  return db
    .prepare(
      `SELECT w.id AS workflow_id, w.name AS workflow_name, json_extract(n.value, '$.id') AS node_id
       FROM workflows w, json_each(w.graph, '$.nodes') n
       WHERE json_extract(n.value, '$.member_id') = ?
         OR EXISTS (SELECT 1 FROM workflow_team_links l, json_each(l.member_map) e
           WHERE l.workflow_id = w.id AND e.value = ?
             AND e.key = CAST(json_extract(n.value, '$.member_id') AS TEXT))
       ORDER BY w.name, w.id`
    )
    .all(memberId, memberId) as WorkflowUsage[]
}

/** A execução ativa usa o organograma de quando começou: tirar alguém dele a quebraria. */
function refuseWithActiveRun(db: SqliteLike, teamId: number, who: string): void {
  const runs = db
    .prepare(
      `SELECT COUNT(*) AS n FROM workflow_runs
       WHERE team_id = ? AND status IN (${placeholders(ACTIVE_RUN_STATUSES)})`
    )
    .get(teamId, ...ACTIVE_RUN_STATUSES) as { n: number }
  if (runs.n > 0) {
    throw new Error(
      `${who} não sai do time enquanto ele tem execução na fila, rodando ou parada: espere terminar ou cancele.`
    )
  }
}

/** Os subordinados diretos passam ao chefe do membro. */
export function deleteMember(db: SqliteLike, id: number): void {
  const member = getMember(db, id)
  if (!member) throw new Error('Membro não encontrado.')
  const usage = memberUsage(db, id)
  if (usage.length > 0) {
    throw new Error(`O membro está em uso nos workflows: ${usageNames(usage)}.`)
  }
  refuseWithActiveRun(db, member.team_id, member.role)
  const error = checkMemberRemoval(orgOf(db, member.team_id), id)
  if (error) throw new Error(error)
  db.transaction(() => {
    db.prepare(
      `UPDATE team_members SET reports_to_member_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE reports_to_member_id = ?`
    ).run(member.reports_to_member_id, id)
    db.prepare('DELETE FROM team_members WHERE id = ?').run(id)
  })()
}

/**
 * Grava o organograma inteiro numa transação: some quem não veio, entra quem é novo e o resto é
 * atualizado. Um id positivo que não existe mais volta com o mesmo id (refazer depois de apagar);
 * a validação vale para o resultado, não para cada passo.
 */
export function saveOrg(db: SqliteLike, teamId: number, input: TeamOrgMemberInput[]): TeamOrgSaved {
  const current = listMembers(db, teamId)
  const kept = new Set(input.map((m) => m.id))
  const removed = current.filter((m) => !kept.has(m.id))
  for (const m of removed) {
    const usage = memberUsage(db, m.id)
    if (usage.length > 0)
      throw new Error(`${m.role} está em uso nos workflows: ${usageNames(usage)}.`)
    refuseWithActiveRun(db, teamId, m.role)
  }
  const roles = input.map((m) => ({
    ...m,
    role: requireText(m.role, 'O cargo não pode ficar vazio.')
  }))
  const error = checkOrg(
    roles.map((m) => ({
      id: m.id,
      team_id: teamId,
      reports_to_member_id: m.reports_to_member_id
    }))
  )
  if (error) throw new Error(error)
  const agentIds = visibleAgentIds(listAgents(db), teamId)
  for (const m of roles) {
    const supportError = checkSupportAgents(m.agent_id, m.support_agents, agentIds)
    if (supportError) throw new Error(`${m.role}: ${supportError}`)
  }

  const existing = new Set(current.map((m) => m.id))
  const saved: TeamOrgSaved = []
  db.transaction(() => {
    const ids = new Map<number, number>()
    for (const m of roles) {
      if (existing.has(m.id)) {
        ids.set(m.id, m.id)
        continue
      }
      const id = insertId(
        db
          .prepare('INSERT INTO team_members (id, team_id, role) VALUES (?, ?, ?)')
          .run(m.id > 0 ? m.id : null, teamId, m.role)
      )
      ids.set(m.id, id)
      if (m.id < 0) saved.push([m.id, id])
    }
    for (const m of roles) {
      const id = ids.get(m.id) as number
      setFields(db, 'team_members', id, {
        role: m.role,
        responsibility: m.responsibility,
        agent_id: m.agent_id,
        reports_to_member_id:
          m.reports_to_member_id === null ? null : (ids.get(m.reports_to_member_id) ?? null),
        can_delegate: m.can_delegate ? 1 : 0,
        iterative: m.iterative ? 1 : 0,
        pos_x: m.pos_x,
        pos_y: m.pos_y
      })
      writeMemberWorkflows(db, id, m.workflow_ids)
      writeMemberAgents(db, id, m.support_agents)
    }
    for (const m of removed) db.prepare('DELETE FROM team_members WHERE id = ?').run(m.id)
  })()
  return saved
}

// ===================== WORKFLOWS DE ENTRADA =====================

export function listEntryWorkflows(db: SqliteLike, teamId: number): TeamEntryWorkflow[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.team_id, e.workflow_id, w.name AS workflow_name, e.position, e.mode, e.enabled
       FROM team_entry_workflows e JOIN workflows w ON w.id = e.workflow_id
       WHERE e.team_id = ? ORDER BY e.position, e.id`
    )
    .all(teamId) as (Omit<TeamEntryWorkflow, 'enabled'> & { enabled: number })[]
  return rows.map((r) => ({ ...r, enabled: r.enabled === 1 }))
}

/** Troca a lista inteira; a ordem do array vira a ordem da fila. */
export function setEntryWorkflows(
  db: SqliteLike,
  teamId: number,
  entries: TeamEntryWorkflowInput[]
): void {
  if (new Set(entries.map((e) => e.workflow_id)).size !== entries.length) {
    throw new Error('Cada workflow entra uma vez só na lista do time.')
  }
  db.transaction(() => {
    db.prepare('DELETE FROM team_entry_workflows WHERE team_id = ?').run(teamId)
    const stmt = db.prepare(
      `INSERT INTO team_entry_workflows (team_id, workflow_id, position, mode, enabled)
       VALUES (?, ?, ?, ?, ?)`
    )
    entries.forEach((e, i) =>
      stmt.run(teamId, e.workflow_id, i, e.mode ?? 'cadeia', e.enabled === false ? 0 : 1)
    )
  })()
}
