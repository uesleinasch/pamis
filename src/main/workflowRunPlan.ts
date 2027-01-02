import { join } from 'node:path'
import type {
  Agent,
  AgentSkill,
  PublishFeedInput,
  TaskDirChange,
  TaskDirPatch,
  Workflow,
  WorkflowNode,
  WorkflowRun,
  WorkflowRunStatus
} from '@shared/types'
import { MAX_CONCURRENT_RUNS, turns } from '@shared/workflowGraph'
import type { LoopSignal } from '@shared/stepLoop'
import { effectiveWorkingDir } from '@shared/workingDir'
import { permissionInputText, type ToolInput } from './permissionPrompt'
import { protectedDirError } from './protectedPaths'
import { TOOLSET_SKILL } from './stepToolset'
import type { SqliteLike } from './tagQueries'
import type { RunSettings } from './workflowQueries'
import { runRoute } from './teamIntake'

export const SKILL_PLUGIN_NAME = 'crafytask'

export interface FailedLaunch {
  ok: false
  output: null
  error: string
  sessionId: null
  costUsd: 0
  identity: ''
}

export async function guardLaunch<T>(launch: () => Promise<T>): Promise<T | FailedLaunch> {
  try {
    return await launch()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      output: null,
      error: `Não consegui iniciar o Claude Code: ${message}`,
      sessionId: null,
      costUsd: 0,
      identity: ''
    }
  }
}

/** Como addEventListener('abort'), mas também dispara se o sinal já estava abortado. */
export function onAbort(signal: AbortSignal, fn: () => void): () => void {
  signal.addEventListener('abort', fn, { once: true })
  if (signal.aborted) fn()
  return () => signal.removeEventListener('abort', fn)
}

export interface QueuedRun {
  id: number
  workflow_id: number
  team_id: number | null
  status: WorkflowRunStatus
  parent_step_id?: number | null
}

const lane = (r: Pick<QueuedRun, 'workflow_id' | 'team_id'>): string =>
  r.team_id != null ? `t${r.team_id}` : `w${r.workflow_id}`

const holdsLane = (r: QueuedRun): boolean =>
  r.status === 'rodando' || r.status === 'pausada' || r.status === 'aguardando'

/**
 * Runs da fila que podem começar agora, na ordem de chegada: uma por time, uma por workflow fora
 * de time, no máximo `max` rodando no app. Run pausada ou aguardando resposta segura a vez do time
 * ou do workflow, mas não ocupa vaga no app. Sub-run (disparada por um passo, que espera por ela)
 * não passa pela fila.
 */
export function runsToStart(all: QueuedRun[], max = MAX_CONCURRENT_RUNS): number[] {
  const runs = all.filter((r) => r.parent_step_id == null)
  const busy = new Set(runs.filter(holdsLane).map(lane))
  let running = runs.filter((r) => r.status === 'rodando').length
  const start: number[] = []
  for (const r of runs.filter((r) => r.status === 'fila').sort((a, b) => a.id - b.id)) {
    if (running >= max) break
    if (busy.has(lane(r))) continue
    busy.add(lane(r))
    running++
    start.push(r.id)
  }
  return start
}

/** Retomar ocupa vaga no app; encerrar não. Sub-run não conta, como em runsToStart. */
export function resumeRefusal(
  all: QueuedRun[],
  runId: number,
  action: { type: string },
  max = MAX_CONCURRENT_RUNS
): string | null {
  const runs = all.filter((r) => r.parent_step_id == null)
  if (action.type === 'encerrar' || !runs.some((r) => r.id === runId)) return null
  return runs.filter((r) => r.status === 'rodando').length >= max
    ? `Já há ${max} execuções rodando: retome quando uma terminar.`
    : null
}

/** Retomar a run que falhou ocupa vaga e a vez do time ou do workflow, como começar outra. */
export function retryRefusal(active: QueuedRun[], run: QueuedRun): string | null {
  const others = active.filter((r) => r.parent_step_id == null && r.id !== run.id)
  const busy = others.find((r) => holdsLane(r) && lane(r) === lane(run))
  if (busy) {
    return `A execução #${busy.id} ${run.team_id != null ? 'do mesmo time' : 'do mesmo workflow'} está em andamento: retome quando ela terminar.`
  }
  return resumeRefusal([...others, run], run.id, { type: 'continuar' })
}

/** Run pausada ou aguardando resposta que segura a vez da faixa (time ou workflow) de quem quer rodar. */
export function pausedInLane(
  target: Pick<QueuedRun, 'workflow_id' | 'team_id'>,
  all: QueuedRun[]
): QueuedRun | undefined {
  return all.find(
    (r) =>
      r.parent_step_id == null &&
      (r.status === 'pausada' || r.status === 'aguardando') &&
      lane(r) === lane(target)
  )
}

/** Título é a primeira linha da pergunta; o corpo, o resto (ou a pergunta inteira, se não couber). */
export function questionFeedText(question: string): { title: string; body: string } {
  const text = question.trim() || 'Pergunta sem texto'
  const [first, ...rest] = text.split('\n')
  if (first.length <= 200) return { title: first, body: rest.join('\n').trim() }
  return { title: `${first.slice(0, 199)}…`, body: text }
}

/** Uma pasta por passo, dentro da pasta da execução (apagada com ela na poda). */
export const skillPluginDir = (runsDir: string, runId: number, stepId: number): string =>
  join(runsDir, String(runId), `${stepId}.plugin`)

/** A retomada usa o retrato do começo; só as regras de "Sempre permitir" valem as de agora. */
export function runSettingsFor(saved: RunSettings | null, current: RunSettings): RunSettings {
  if (!saved) return current
  return {
    ...saved,
    workflow: { ...saved.workflow, allowed_tools: current.workflow.allowed_tools }
  }
}

export const LONG_OUTPUT_DIR = 'passos'

/** Material longo do passo; o id do nó vira nome de arquivo seguro. */
export const longOutputFile = (
  runsDir: string,
  runId: number,
  nodeId: string,
  stepId: number
): string =>
  join(runsDir, String(runId), LONG_OUTPUT_DIR, `${nodeId.replace(/[^\w-]/g, '_')}-${stepId}.md`)

/** Na pasta da execução, só os logs (`<passo>.jsonl`) e o material longo ficam depois que o passo acaba. */
export const stepLeftovers = (names: string[]): string[] =>
  names.filter((name) => !name.endsWith('.jsonl') && name !== LONG_OUTPUT_DIR)

/** As skills do agente mais as extras do nó, só as que o time da execução enxerga. */
export function stepSkills(
  skills: AgentSkill[],
  agent: Pick<Agent, 'skill_ids'> | null,
  node: Pick<WorkflowNode, 'skill_ids'>,
  teamId: number | null
): AgentSkill[] {
  const ids = new Set([...(agent?.skill_ids ?? []), ...(node.skill_ids ?? [])])
  return skills.filter((s) => ids.has(s.id) && (s.team_id === null || s.team_id === teamId))
}

export function withSupportSkills(
  agent: Pick<Agent, 'skill_ids'> | null,
  support: { agent: Pick<Agent, 'skill_ids'> }[]
): Pick<Agent, 'skill_ids'> {
  return { skill_ids: [...(agent?.skill_ids ?? []), ...support.flatMap((s) => s.agent.skill_ids)] }
}

export const COMMAND_STEP_ENV = 'PAMIS_COMMAND_STEP'

export const commandStepMark = (runsDir: string, runId: number, stepId: number): string =>
  join(runsDir, String(runId), `${stepId}.cmd`)

/**
 * Grupos de processo de passos que ficaram vivos depois de um crash. O PID pode ter sido reusado:
 * só conta o processo cuja linha de comando ainda traz o --mcp-config daquele passo, ou, no nó
 * Comando, cujo ambiente traz a marca do passo (o sh pode ter virado o comando por exec).
 */
export function orphanStepGroups(
  steps: { id: number; run_id: number; pid: number }[],
  runsDir: string,
  processText: (pid: number) => string | null
): number[] {
  return steps
    .filter((s) => {
      const text = processText(s.pid)
      return (
        !!text &&
        (text.includes(join(runsDir, String(s.run_id), `${s.id}.mcp.json`)) ||
          text.includes(`${COMMAND_STEP_ENV}=${commandStepMark(runsDir, s.run_id, s.id)}\0`))
      )
    })
    .map((s) => s.pid)
}

export interface ClaudeBinaryLookup {
  home: string
  pathEnv: string
  chosen?: string | null
  isExecutable: (path: string) => boolean
  listDir?: (path: string) => string[]
}

export function claudeBinaryCandidates(
  home: string,
  pathEnv: string,
  listDir: (path: string) => string[] = () => []
): string[] {
  const nvm = join(home, '.nvm', 'versions', 'node')
  const nvmBins = listDir(nvm)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((version) => join(nvm, version, 'bin'))
  const dirs = [
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.volta', 'bin'),
    ...nvmBins,
    ...pathEnv.split(':').filter(Boolean),
    '/usr/local/bin',
    '/usr/bin'
  ]
  return [...new Set(dirs.map((dir) => join(dir, 'claude')))]
}

export function findClaudeBinary({
  home,
  pathEnv,
  chosen,
  isExecutable,
  listDir
}: ClaudeBinaryLookup): string | null {
  if (chosen && isExecutable(chosen)) return chosen
  return claudeBinaryCandidates(home, pathEnv, listDir).find(isExecutable) ?? null
}

export const LOGIN_SHELL_PATH_MARKER = '__crafytask_path__'

export const loginShellPathCommand = (): string =>
  `printf '\\n${LOGIN_SHELL_PATH_MARKER}%s\\n' "$PATH"`

export function loginShellPath(stdout: string): string {
  const line = stdout
    .split('\n')
    .reverse()
    .find((l) => l.startsWith(LOGIN_SHELL_PATH_MARKER))
  return line ? line.slice(LOGIN_SHELL_PATH_MARKER.length).trim() : ''
}

/** O app aberto pelo menu não herda o PATH do shell: sem ele, `node` do nvm não existe para o passo. */
export const stepPath = (loginPath: string, appPath: string): string =>
  [...new Set(`${loginPath}:${appPath}`.split(':').filter(Boolean))].join(':')

/** `pamis-check` e `pamis-diff` ficam em `<plugin>/bin`, na frente do PATH do passo. */
export const toolsetPath = (pluginDir: string, path: string): string =>
  `${join(pluginDir, 'bin')}:${path}`

export const isClaudeVersionOutput = (stdout: string): boolean => /\(Claude Code\)/.test(stdout)

export function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export type PluginFile = { path: string; content: string; mode?: number }

/** Arquivos do plugin que leva as skills locais e o toolset ao Claude Code (`--plugin-dir`). */
export function skillPluginFiles(skills: AgentSkill[], toolset: PluginFile[] = []): PluginFile[] {
  const files: PluginFile[] = [
    {
      path: join('.claude-plugin', 'plugin.json'),
      content: JSON.stringify({ name: SKILL_PLUGIN_NAME, version: '1.0.0' }, null, 2)
    },
    ...toolset
  ]
  const used = new Set<string>(toolset.length ? [TOOLSET_SKILL] : [])
  for (const skill of skills.filter((s) => s.source === 'local')) {
    let name = slug(skill.name) || `skill-${skill.id}`
    if (used.has(name)) name = `${name}-${skill.id}`
    used.add(name)
    const description = (skill.description.trim() || skill.name).replace(/\s+/g, ' ')
    files.push({
      path: join('skills', name, 'SKILL.md'),
      content: `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${skill.body.trim()}\n`
    })
  }
  return files
}

export interface RunDirs {
  task: string | null
  workflow: string | null
  project: string | null
  team: string | null
}

export function runWorkingDir(dirs: RunDirs, home: string): string {
  return dirs.task || dirs.workflow || dirs.project || dirs.team || home
}

export function runDirRefusal(dirs: RunDirs, home: string, fullAccess: boolean): string | null {
  const dir = dirs.task || dirs.workflow || dirs.project || dirs.team
  if (dir) return protectedDirError(dir)
  return fullAccess
    ? `Sem pasta de trabalho, o workflow rodaria com permissão total na sua pasta pessoal (${home}). Defina a pasta na task, no projeto, no workflow ou no time.`
    : null
}

type DirRow = { working_dir: string | null } | undefined

export function readRunDirs(
  db: SqliteLike,
  workflow: Pick<Workflow, 'working_dir' | 'project_id' | 'team_id'>,
  taskId: number | null
): RunDirs {
  const dirOf = (table: 'projects' | 'agent_teams', id: number | null): string | null =>
    id == null
      ? null
      : ((db.prepare(`SELECT working_dir FROM ${table} WHERE id = ?`).get(id) as DirRow)
          ?.working_dir ?? null)
  const task =
    taskId == null
      ? undefined
      : (db
          .prepare(
            `SELECT t.working_dir, p.working_dir AS project_working_dir
             FROM tasks t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ?`
          )
          .get(taskId) as
          | { working_dir: string | null; project_working_dir: string | null }
          | undefined)
  return {
    task: task ? effectiveWorkingDir(task).dir : null,
    workflow: workflow.working_dir,
    project: dirOf('projects', workflow.project_id),
    team: dirOf('agent_teams', workflow.team_id)
  }
}

export interface RunDirCheck {
  workflow: string
  fullAccess: boolean
  confirmed: string
  dir: string
}

export function fullAccessDirChanges(checks: RunDirCheck[]): string[] {
  const changes = checks
    .filter((c) => c.fullAccess && c.dir !== c.confirmed)
    .map((c) => `permissão total na pasta ${c.dir} (workflow "${c.workflow}")`)
  return [...new Set(changes)]
}

export interface QueuedFullAccessRun {
  run_id: number
  workflow: Pick<Workflow, 'name' | 'working_dir' | 'project_id'>
  team_id: number | null
  team: string | null
}

export function queuedTaskDirChanges(
  db: SqliteLike,
  taskId: number,
  patch: TaskDirPatch,
  runs: QueuedFullAccessRun[],
  home: string
): TaskDirChange[] {
  if (runs.length === 0 || (patch.working_dir === undefined && patch.project_id === undefined)) {
    return []
  }
  const dirs = (): string[] =>
    runs.map((r) =>
      runWorkingDir(readRunDirs(db, { ...r.workflow, team_id: r.team_id }, taskId), home)
    )
  const before = dirs()
  const after = rolledBack(db, () => {
    if (patch.working_dir !== undefined) {
      db.prepare('UPDATE tasks SET working_dir = ? WHERE id = ?').run(
        patch.working_dir || null,
        taskId
      )
    }
    if (patch.project_id !== undefined) {
      db.prepare('UPDATE tasks SET project_id = ? WHERE id = ?').run(patch.project_id, taskId)
    }
    return dirs()
  })
  return runs.flatMap((r, i) =>
    before[i] === after[i]
      ? []
      : [
          {
            run_id: r.run_id,
            workflow: r.workflow.name,
            team: r.team,
            from: before[i],
            to: after[i]
          }
        ]
  )
}

export const taskDirChangeTexts = (changes: TaskDirChange[]): string[] =>
  fullAccessDirChanges(
    changes.map((c) => ({ workflow: c.workflow, fullAccess: true, confirmed: c.from, dir: c.to }))
  )

const ROLLBACK = Symbol('rollback')

export function rolledBack<T>(db: SqliteLike, fn: () => T): T {
  let result: T | undefined
  try {
    db.transaction(() => {
      result = fn()
      throw ROLLBACK
    })()
  } catch (error) {
    if (error !== ROLLBACK) throw error
  }
  return result as T
}

export function closeFailedNotice(
  ctx: {
    run: Pick<WorkflowRun, 'id' | 'task_id'>
    workflow: Pick<Workflow, 'id' | 'name'>
    team: { id: number } | null
  },
  error: string
): PublishFeedInput {
  return {
    origin: 'workflow',
    tone: 'erro',
    title: `${ctx.workflow.name}: a execução #${ctx.run.id} não fechou`,
    body: `Não consegui gravar o fim da execução: ${error}`,
    workflow_id: ctx.workflow.id,
    run_id: ctx.run.id,
    task_id: ctx.run.task_id ?? null,
    team_id: ctx.team?.id ?? null,
    route: runRoute(ctx.run.id)
  }
}

const LOOP_CALL_MAX_CHARS = 200

interface NoticeContext {
  run: Pick<WorkflowRun, 'id' | 'task_id'>
  workflow: Pick<Workflow, 'id'>
  team: { id: number } | null
}

/** Substitui o aviso de falha da execução quando o último passo dela parou no limite de turnos. */
export function turnsStopNotice(
  ctx: NoticeContext,
  step: { id: number; label: string | null },
  maxTurns: number
): PublishFeedInput {
  return {
    origin: 'workflow',
    tone: 'aviso',
    title: `${step.label ? `Passo ${step.label}` : 'Um passo'} parou no limite de ${turns(maxTurns)}`,
    body: 'A execução falhou antes de o passo terminar. Abra a execução e use Retomar passo para continuar de onde parou.',
    workflow_id: ctx.workflow.id,
    run_id: ctx.run.id,
    step_id: step.id,
    step_label: step.label,
    task_id: ctx.run.task_id ?? null,
    team_id: ctx.team?.id ?? null,
    route: runRoute(ctx.run.id)
  }
}

export function stepLoopNotice(
  ctx: NoticeContext,
  step: { id: number; label: string | null },
  signal: LoopSignal
): PublishFeedInput {
  const text = signal.input ? permissionInputText(signal.input as ToolInput) : ''
  const call = text.length > LOOP_CALL_MAX_CHARS ? `${text.slice(0, LOOP_CALL_MAX_CHARS)}…` : text
  const what =
    signal.kind === 'repeat'
      ? `repetiu a mesma chamada ${signal.count} vezes`
      : `teve ${signal.count} pedidos negados seguidos`
  return {
    origin: 'workflow',
    tone: 'aviso',
    title: `${step.label ? `Passo ${step.label}` : 'Um passo'} ${what}`,
    body: `${signal.tool}${call ? `: ${call}` : ''}. A execução continua. Abra para ver o que o passo está fazendo ou cancelar.`,
    workflow_id: ctx.workflow.id,
    run_id: ctx.run.id,
    step_id: step.id,
    step_label: step.label,
    task_id: ctx.run.task_id ?? null,
    team_id: ctx.team?.id ?? null,
    route: runRoute(ctx.run.id),
    dedupe_key: `passo:laco:${step.id}:${signal.kind}`
  }
}
