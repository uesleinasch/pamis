import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { getFileFindings, getLastCheckpointsFor, getTask, getTaskGraph } from '../../database'
import { rankFindings } from '../../findingRules'
import {
  findingsInScope,
  GRAPH_LIMITS,
  linkedTasks,
  pathBetween,
  projectScopes,
  scopesOfDirectory,
  tasksOfFile,
  taskScopes,
  withoutFlood,
  type GraphTask,
  type TaskGraph
} from '../../taskGraphQueries'
import { pathInside, realPath, workFolder } from '../../workFiles'
import { fail, ok } from '../reply'
import { normalizeDir } from '../workDirMatch'
import { currentIn } from './findings'
import { resolveProject } from './tasks'

const LIMITS = { tasks: 15, maxTasks: 50, findings: 10, files: 3, context: 140, name: 100 }
const MAX_CHARS = { tasks: 4000, findings: 3000 }

export const cut = (value: string | null | undefined, max: number): string => {
  const flat = value?.replace(/\s+/g, ' ').trim() ?? ''
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

export function fit<T>(items: T[], max: number): T[] {
  let room = max
  const end = items.findIndex((item) => (room -= JSON.stringify(item).length + 1) < 0)
  return end < 0 ? items : items.slice(0, end)
}

interface Entry {
  task: GraphTask
  links: string[]
  files?: string[]
  why?: string
}

function rows(entries: Entry[]): Record<string, unknown>[] {
  const checkpoints = getLastCheckpointsFor(entries.map(({ task }) => task.id))
  return entries.map(({ task, links, files = [], why }) => {
    const context = cut(
      why || checkpoints.get(task.id)?.summary || task.description,
      LIMITS.context
    )
    return {
      id: task.id,
      name: cut(task.name, LIMITS.name),
      status: task.status,
      ...(task.is_archived && { is_archived: true }),
      ...(links.length > 0 && { links }),
      ...(files.length > 0 && { files: files.slice(0, LIMITS.files) }),
      ...(context && { context })
    }
  })
}

interface FileScope {
  by: 'task' | 'project' | 'directory'
  root: string | null
  scopes: string[]
}

interface ScopeArgs {
  task_id?: number
  project?: string | number
  directory?: string
  file: string
}

function scopeOf(graph: TaskGraph, args: ScopeArgs): FileScope | { response: CallToolResult } {
  if (args.task_id !== undefined) {
    const task = graph.tasks.get(args.task_id)!
    const scopes = taskScopes(graph, task)
    if (scopes.length > 0) return { by: 'task', root: workFolder(task), scopes }
    return {
      response: fail(
        'validation',
        `A task ${task.id} não tem projeto nem pasta de trabalho: informe project ou directory.`
      )
    }
  }
  if (args.project !== undefined) {
    const found = resolveProject(args.project)
    if (!found.ok) return found
    const project = graph.projects.find(({ id }) => id === found.id)!
    const root = project.working_dir && normalizeDir(project.working_dir, graph.home)
    return { by: 'project', root, scopes: projectScopes(graph, project) }
  }
  const file = normalizeDir(args.file, graph.home)
  const directory = args.directory
    ? normalizeDir(args.directory, graph.home)
    : isAbsolute(file)
      ? dirname(file)
      : null
  if (!directory || !isAbsolute(directory)) {
    return {
      response: fail(
        'validation',
        'O mesmo caminho relativo existe em vários projetos: informe task_id, project, directory (pasta completa) ou file com o caminho completo.'
      )
    }
  }
  const found = scopesOfDirectory(graph, directory) ?? scopesOfDirectory(graph, realPath(directory))
  if (found) return { by: 'directory', ...found }
  return {
    response: fail(
      'not_found',
      `Nenhuma task ou projeto usa a pasta ${directory}: informe task_id ou project.`
    )
  }
}

/** Relativo à raiz do escopo; aceita o caminho completo pelo worktree, pela pasta ou pelo caminho real. */
function pathIn(graph: TaskGraph, scope: FileScope, args: ScopeArgs): string {
  const given = normalizeDir(args.file, graph.home)
  const { root } = scope
  if (!root) return pathInside(given, null)
  const base = scope.by === 'directory' && args.directory
  const full = base ? resolve(normalizeDir(base, graph.home), given) : given
  if (!isAbsolute(full)) return pathInside(full, root)
  const folders = scope.scopes
    .filter((item) => item.startsWith('folder:'))
    .map((item) => item.slice('folder:'.length))
  const roots = [root, ...folders].flatMap((dir) => [dir, realPath(dir)])
  return pathInside(full, roots.find((dir) => full.startsWith(`${dir}/`)) ?? root)
}

const ID = z.number().int().positive().optional()

export function registerGraphTools(server: McpServer): void {
  server.registerTool(
    'task_graph',
    {
      title: 'Grafo das tasks',
      description:
        'O que já foi feito perto disto? Só leitura; tasks finalizadas entram. action=neighbors (task_id): as tasks ligadas a ela, da ligação mais forte para a mais fraca. links diz o que a task listada é para a consultada: pai, filha, requisito (a consultada depende dela), dependente (depende da consultada), citada (nas notas da consultada), cita (cita a consultada), mesmo_pr, mesma_branch, mesmo_arquivo (files diz quais), mesmo_marco, irma e mesmo_projeto; só com as duas últimas, no máximo 5 de cada. total e by_link contam todas. action=path (from, to): a cadeia mais curta entre duas tasks, até 5 ligações; links de cada passo é em relação ao anterior. action=file (file): as tasks que registraram o arquivo num checkpoint ou achado e os achados sobre ele, dos mais confiáveis para os menos, sem os contestados. O escopo vem de task_id, project ou directory, nesta ordem, ou do caminho completo em file; scope diz qual valeu. Para o detalhe, use get_task, task_history ou task_findings action=get.',
      inputSchema: {
        action: z.enum(['neighbors', 'path', 'file']),
        task_id: ID.describe('neighbors: a task consultada. file: a task que dá o escopo.'),
        from: ID.describe('path: task de partida.'),
        to: ID.describe('path: task de chegada.'),
        file: z
          .string()
          .trim()
          .min(1)
          .max(4096)
          .optional()
          .describe('file: caminho relativo à pasta do escopo, ou completo.'),
        project: z
          .union([z.string(), z.number()])
          .optional()
          .describe('file: escopo por projeto (nome ou id).'),
        directory: z
          .string()
          .trim()
          .min(1)
          .max(4096)
          .optional()
          .describe('file: a pasta em que você está; file relativo parte dela.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(LIMITS.maxTasks)
          .optional()
          .describe(`neighbors/file: teto de tasks. Padrão: ${LIMITS.tasks}.`),
        include_archived: z.boolean().optional()
      }
    },
    async ({ action, task_id, from, to, file, project, directory, limit, include_archived }) => {
      const required = { neighbors: { task_id }, path: { from, to }, file: { file } }[action]
      const missing = Object.entries(required).filter(([, value]) => value === undefined)
      if (missing.length > 0) {
        return fail('validation', `action=${action} exige ${missing.map(([k]) => k).join(' e ')}.`)
      }
      const include = (action === 'path' ? [from, to] : [task_id]).filter((id) => id !== undefined)
      const absent = include.find((id) => !getTask(id))
      if (absent !== undefined) return fail('not_found', `Task ${absent} não existe.`)

      const graph = getTaskGraph({ include, archived: include_archived })
      const shown = (entries: Entry[]): Record<string, unknown>[] =>
        fit(rows(entries.slice(0, limit ?? LIMITS.tasks)), MAX_CHARS.tasks)

      if (action === 'neighbors') {
        const found = linkedTasks(graph, task_id!)
        const by_link: Record<string, number> = {}
        for (const link of found.flatMap((item) => item.links)) {
          by_link[link] = (by_link[link] ?? 0) + 1
        }
        return ok({
          task: rows([{ task: graph.tasks.get(task_id!)!, links: [] }])[0],
          total: found.length,
          by_link,
          tasks: shown(withoutFlood(found))
        })
      }

      if (action === 'path') {
        const path = pathBetween(graph, from!, to!)
        if (path.tasks.length > 0) {
          return ok({ found: true, length: path.tasks.length - 1, tasks: rows(path.tasks) })
        }
        return ok({
          found: false,
          message: path.cut
            ? `A busca parou em ${GRAPH_LIMITS.visited} tasks visitadas: pode haver uma ligação mais longe.`
            : `Nenhuma ligação em até ${GRAPH_LIMITS.depth} passos.`
        })
      }

      const args = { task_id, project, directory, file: file! }
      const scope = scopeOf(graph, args)
      if ('response' in scope) return scope.response
      let path: string
      try {
        path = pathIn(graph, scope, args)
      } catch (error) {
        return fail('validation', (error as Error).message)
      }
      const tasks = tasksOfFile(graph, path, scope.scopes)
      const findings = rankFindings(
        findingsInScope(graph, getFileFindings(path), scope.scopes),
        currentIn(scope.root)
      )
      return ok({
        file: path,
        scope: {
          by: scope.by,
          projects: graph.projects
            .filter(({ id }) => scope.scopes.includes(`project:${id}`))
            .map(({ name }) => name),
          directory: scope.root
        },
        total: tasks.length,
        tasks: shown(tasks),
        findings_total: findings.length,
        findings: fit(
          findings
            .slice(0, LIMITS.findings)
            .map(({ id, task_id, status, text }) => ({ id, task_id, status, text })),
          MAX_CHARS.findings
        )
      })
    }
  )
}
