import type {
  TeamWorkflowProblem,
  Workflow,
  WorkflowMemberMap,
  WorkflowMergePreview,
  WorkflowSharePlan
} from '@shared/types'
import { effectiveRunSettings, graphMemberIds, suggestMemberMap } from '@shared/workflowGraph'
import { openDeliveryRefusal } from './projectDeliveryEngine'
import type { SqliteLike } from './tagQueries'
import { getTeam, listMembers } from './teamQueries'
import {
  ACTIVE_RUN_STATUSES,
  describeShare,
  getWorkflow,
  listWorkflows,
  placeholders,
  teamRunProblem,
  writeTeamLink,
  type ShareSource
} from './workflowQueries'
import { readRunDirs, runWorkingDir } from './workflowRunPlan'

export type ShareDraft = ShareSource & Pick<Workflow, 'permission_mode'>

function requireWorkflow(db: SqliteLike, id: number): Workflow {
  const workflow = getWorkflow(db, id)
  if (!workflow) throw new Error('Workflow não encontrado.')
  return workflow
}

/** O vínculo como ficaria. Sem mapa, sugere os pares; nada é gravado. */
export function planShare(
  db: SqliteLike,
  home: string,
  workflow: ShareDraft,
  teamId: number,
  map: WorkflowMemberMap = {}
): WorkflowSharePlan {
  const team = getTeam(db, teamId)
  if (!team) throw new Error('Time não encontrado.')
  if (workflow.team_id === teamId) {
    throw new Error(`O time ${team.name} já é o dono do workflow.`)
  }
  const used = graphMemberIds(workflow.graph)
  const given =
    Object.keys(map).length > 0
      ? map
      : suggestMemberMap(
          workflow.team_id === null
            ? []
            : listMembers(db, workflow.team_id).filter((m) => used.includes(m.id)),
          listMembers(db, teamId)
        )
  const pairs = used.flatMap((id) => (given[id] === undefined ? [] : [[id, given[id]] as const]))

  const risks: string[] = []
  const settings = effectiveRunSettings(workflow, team)
  if (settings.fullAccess) {
    if (!effectiveRunSettings(null, team).fullAccess) {
      risks.push(`permissão total para o time ${team.name}, que é restrito`)
    }
    const dirFor = (source: Pick<Workflow, 'working_dir' | 'project_id'>): string =>
      runWorkingDir(readRunDirs(db, { ...source, team_id: teamId }, null), home)
    const dir = dirFor(workflow)
    if (dir !== dirFor({ working_dir: null, project_id: null })) {
      risks.push(`permissão total do time ${team.name} na pasta ${dir}`)
    }
  }
  return { ...describeShare(db, workflow, team, Object.fromEntries(pairs)), risks }
}

/** Grava o vínculo só com todos os membros ligados e, se a permissão aumenta, com a confirmação. */
export function linkWorkflowTeam(
  db: SqliteLike,
  home: string,
  workflowId: number,
  teamId: number,
  map: WorkflowMemberMap,
  confirmed = false
): void {
  const workflow = requireWorkflow(db, workflowId)
  const plan = planShare(db, home, workflow, teamId, map)
  if (plan.problem) {
    throw new Error(
      `O time ${plan.team_name} não pode usar o workflow "${workflow.name}": ${plan.problem}.`
    )
  }
  if (plan.risks.length > 0 && !confirmed) {
    throw new Error(`Confirme antes de ligar o time: ${plan.risks.join('; ')}.`)
  }
  writeTeamLink(db, workflowId, teamId, plan.member_map)
}

const count = (db: SqliteLike, sql: string, ...params: (number | string)[]): number =>
  (db.prepare(sql).get(...params) as { n: number }).n

export function unlinkWorkflowTeam(db: SqliteLike, workflowId: number, teamId: number): void {
  const team = getTeam(db, teamId)
  const who = `O time ${team?.name ?? teamId}`
  const active = count(
    db,
    `SELECT COUNT(*) AS n FROM workflow_runs WHERE workflow_id = ? AND team_id = ?
     AND status IN (${placeholders(ACTIVE_RUN_STATUSES)})`,
    workflowId,
    teamId,
    ...ACTIVE_RUN_STATUSES
  )
  if (active > 0) {
    throw new Error(`${who} tem execução deste workflow na fila, rodando ou parada.`)
  }
  const roles = listMembers(db, teamId)
    .filter((m) => m.workflow_ids.includes(workflowId))
    .map((m) => m.role)
  if (roles.length > 0) {
    throw new Error(`${who} usa este workflow nos membros: ${roles.join(', ')}.`)
  }
  const entries = count(
    db,
    'SELECT COUNT(*) AS n FROM team_entry_workflows WHERE workflow_id = ? AND team_id = ?',
    workflowId,
    teamId
  )
  if (entries > 0) throw new Error(`${who} usa este workflow na entrada.`)
  db.prepare('DELETE FROM workflow_team_links WHERE workflow_id = ? AND team_id = ?').run(
    workflowId,
    teamId
  )
}

/** Recusa só o que entra agora; o que já estava gravado segue e aparece em teamWorkflowProblems. */
export function assertTeamWorkflows(
  db: SqliteLike,
  teamId: number,
  ids: number[],
  stored: number[]
): void {
  for (const id of ids) {
    const workflow = requireWorkflow(db, id)
    const problem = stored.includes(id) ? null : teamRunProblem(workflow, teamId)
    if (problem) {
      throw new Error(
        `O time ${getTeam(db, teamId)?.name ?? teamId} não pode usar o workflow "${workflow.name}": ${problem}.`
      )
    }
  }
}

export function teamWorkflowProblems(db: SqliteLike, teamId: number): TeamWorkflowProblem[] {
  const used = new Set(
    (
      db
        .prepare(
          `SELECT workflow_id FROM team_entry_workflows WHERE team_id = ?
           UNION SELECT w.workflow_id FROM team_member_workflows w
             JOIN team_members m ON m.id = w.member_id WHERE m.team_id = ?`
        )
        .all(teamId, teamId) as { workflow_id: number }[]
    ).map((r) => r.workflow_id)
  )
  return listWorkflows(db).flatMap((w) => {
    const problem = used.has(w.id) ? teamRunProblem(w, teamId) : null
    return problem ? [{ workflow_id: w.id, workflow_name: w.name, problem }] : []
  })
}

// ===================== JUNTAR DUPLICATA =====================

function mergeRefusal(
  db: SqliteLike,
  duplicate: Workflow,
  kept: Workflow,
  share: WorkflowSharePlan | null
): string | null {
  if (duplicate.id === kept.id) return 'Escolha dois workflows diferentes para juntar.'
  for (const w of [duplicate, kept]) {
    const active = count(
      db,
      `SELECT COUNT(*) AS n FROM workflow_runs WHERE workflow_id = ?
       AND status IN (${placeholders(ACTIVE_RUN_STATUSES)})`,
      w.id,
      ...ACTIVE_RUN_STATUSES
    )
    if (active > 0) return `O workflow "${w.name}" tem execução na fila, rodando ou parada.`
    if (openDeliveryRefusal(db, { kind: 'workflow', id: w.id })) {
      return `O workflow "${w.name}" tem entrega de projeto aberta (encerre no projeto).`
    }
  }
  if (duplicate.shared_with.length > 0) {
    const teams = duplicate.shared_with.map((s) => s.team_name).join(', ')
    return `A duplicata é usada por outros times (${teams}): ligue-os ao workflow mantido e desfaça os vínculos dela antes.`
  }
  return share?.problem ? `O time ${share.team_name} não roda o mantido: ${share.problem}.` : null
}

/** O que a junção vai mudar; `refusal` diz por que ela não pode ser feita agora. */
export function previewMerge(
  db: SqliteLike,
  home: string,
  duplicateId: number,
  keptId: number,
  map?: WorkflowMemberMap
): WorkflowMergePreview {
  const duplicate = requireWorkflow(db, duplicateId)
  const kept = requireWorkflow(db, keptId)
  const share =
    duplicate.team_id === null || duplicate.team_id === kept.team_id
      ? null
      : planShare(db, home, kept, duplicate.team_id, map)
  const pointing = (table: string): number =>
    count(db, `SELECT COUNT(*) AS n FROM ${table} WHERE workflow_id = ?`, duplicateId)
  const tasks = pointing('tasks')
  const rules = new Set(kept.allowed_tools.map((t) => t.rule))
  const owner = kept.team_id === null ? null : getTeam(db, kept.team_id)?.name
  const notices = [
    tasks > 0 &&
      share &&
      `Tarefas que apontam para a duplicata, ao rodar sem escolher o time, usam o dono do mantido (${owner ?? 'nenhum time'}).`,
    duplicate.schedule_enabled &&
      'A agenda da duplicata some: a do mantido roda só para o time dono.',
    share?.notice
  ].filter((n): n is string => !!n)
  return {
    duplicate: { id: duplicate.id, name: duplicate.name },
    kept: { id: kept.id, name: kept.name },
    share,
    refusal: mergeRefusal(db, duplicate, kept, share),
    runs: pointing('workflow_runs'),
    tasks,
    members: pointing('team_member_workflows'),
    entries: pointing('team_entry_workflows'),
    feed_items: pointing('feed_items'),
    deliveries: count(
      db,
      "SELECT COUNT(*) AS n FROM project_deliveries WHERE target_kind = 'workflow' AND target_id = ?",
      duplicateId
    ),
    allowed_tools: duplicate.allowed_tools.map((t) => t.rule).filter((rule) => !rules.has(rule)),
    notices
  }
}

/**
 * Passa tudo o que aponta para a duplicata ao workflow mantido e só então a apaga. As execuções
 * mudam de dono: o DELETE levaria em cascata as que ainda apontassem para ela.
 */
export function mergeWorkflowInto(
  db: SqliteLike,
  home: string,
  duplicateId: number,
  keptId: number,
  map?: WorkflowMemberMap,
  confirmed = false
): void {
  db.transaction(() => {
    const { refusal, share } = previewMerge(db, home, duplicateId, keptId, map)
    if (refusal) throw new Error(refusal)
    if (share) linkWorkflowTeam(db, home, keptId, share.team_id, share.member_map, confirmed)

    for (const table of ['workflow_runs', 'workflow_step_telemetry', 'tasks', 'feed_items']) {
      db.prepare(`UPDATE ${table} SET workflow_id = ? WHERE workflow_id = ?`).run(
        keptId,
        duplicateId
      )
    }
    db.prepare(
      "UPDATE project_deliveries SET target_id = ? WHERE target_kind = 'workflow' AND target_id = ?"
    ).run(keptId, duplicateId)
    db.prepare(
      `INSERT OR IGNORE INTO team_member_workflows (member_id, workflow_id)
       SELECT member_id, ? FROM team_member_workflows WHERE workflow_id = ?`
    ).run(keptId, duplicateId)
    // Time com os dois na entrada fica com a linha do mantido, ligada se alguma das duas estava.
    db.prepare(
      `UPDATE team_entry_workflows SET enabled = 1 WHERE workflow_id = ? AND team_id IN (
         SELECT team_id FROM team_entry_workflows WHERE workflow_id = ? AND enabled = 1)`
    ).run(keptId, duplicateId)
    db.prepare(
      'UPDATE OR IGNORE team_entry_workflows SET workflow_id = ? WHERE workflow_id = ?'
    ).run(keptId, duplicateId)

    const kept = requireWorkflow(db, keptId).allowed_tools
    const added = requireWorkflow(db, duplicateId).allowed_tools.filter(
      (t) => !kept.some((k) => k.rule === t.rule)
    )
    db.prepare(
      'UPDATE workflows SET allowed_tools = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(JSON.stringify([...kept, ...added]), keptId)
    db.prepare('DELETE FROM workflows WHERE id = ?').run(duplicateId)
  })()
}
