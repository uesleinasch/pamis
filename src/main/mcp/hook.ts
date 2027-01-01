import { app } from 'electron'
import type http from 'http'
import { dirname, isAbsolute, join, relative, resolve } from 'path'
import { getSessionTasks, getTask } from '../database'
import { findingBlock, shownIn, type RankedFinding } from '../findingRules'
import { shellQuote } from '../gnomeKeybinding'
import { launcherPath } from '../launcherPath'
import type { MemoryVia } from '../memoryFactQueries'
import { countDelivery, memoryToDeliver, projectFolder } from '../memoryService'
import { nestedWorktree, realPath, workFolder } from '../workFiles'
import { agentNotices as notices, type NoticeAgent } from './agentNotices'
import {
  HOOK_BODY_LIMIT,
  HOOK_INPUT,
  agentName,
  findingsTask,
  hookText,
  workTasks,
  type FileToolInput,
  type HookInput,
  type HookTask
} from './hookContext'
import {
  FILE_MEMORY_LIMIT,
  deepestRoot,
  factsOfFile,
  mayConcern,
  memoryBlock,
  memoryOn,
  neighborsOf,
  pinnedFirst,
  type MemoryBlock
} from './memoryDelivery'
import { currentIn, openFindings } from './tools/findings'
import { deliveryProject, factFolder, projectOf } from './tools/projectMemory'
import { workModeSummary } from './workModeGuide'
import {
  subagentCapsule,
  taskCapsule,
  taskContext,
  tasksOfDirectory,
  type TaskContext
} from './tools/workSession'

async function readBody(req: http.IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size <= HOOK_BODY_LIMIT) chunks.push(chunk)
  }
  if (size > HOOK_BODY_LIMIT) return null
  return Buffer.concat(chunks).toString('utf-8')
}

export const bridgeCommand = (): string =>
  [
    'ELECTRON_RUN_AS_NODE=1',
    shellQuote(launcherPath()),
    shellQuote(join(app.getPath('userData'), 'mcp-bridge.js'))
  ].join(' ')

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

function fileFindings(
  agent: NoticeAgent,
  candidates: HookTask[],
  taskId: number,
  paths: string[]
): RankedFinding[] {
  const task = getTask(taskId)
  if (!task) return []
  const known = candidates.length === 1
  const owners = known ? [task] : [task, ...candidates.map(({ id }) => getTask(id)!)]
  const folders = owners
    .map((owner) => workFolder(owner))
    .filter((folder) => folder !== null)
    .flatMap((folder) => [folder, realPath(folder)])
  const trees = folders.flatMap((folder) => paths.map((path) => nestedWorktree(folder, path)))
  const tree = trees.find((folder) => folder !== null)
  const saved = new Set(
    [...folders, ...(tree ? [tree] : [])].flatMap((folder) =>
      paths.map((path) => relative(folder, path))
    )
  )
  return openFindings(
    task,
    tree ?? (known ? undefined : null),
    (finding) => finding.files.some((file) => saved.has(file.path)) && notices.wants(agent, finding)
  )
}

/** A pasta do projeto ou o worktree dele que contém o caminho; `nested`, um worktree que nenhuma task registrou. */
function rootIn(
  project: number,
  candidates: HookTask[],
  paths: string[]
): { root: string; path: string; nested: boolean } | null {
  const tasks = [
    ...candidates.map(({ id }) => getTask(id)!),
    ...paths.flatMap((path) => tasksOfDirectory(dirname(path)).tasks)
  ].filter((task) => task.worktree_dir && projectOf(task)?.id === project)
  const folders = [projectFolder(project), ...tasks.map(factFolder)].filter((dir) => dir !== null)
  const found = deepestRoot(
    folders.flatMap((dir) => [dir, realPath(dir)]),
    paths
  )
  if (!found) return null
  const tree = nestedWorktree(found.root, `${found.root}/${found.path}`)
  const inTree = tree && deepestRoot([tree], paths)
  return inTree ? { ...inTree, nested: true } : { ...found, nested: false }
}

function fileMemory(
  agent: NoticeAgent,
  candidates: HookTask[],
  cwd: string,
  paths: string[]
): MemoryBlock | null {
  if (!memoryOn('arquivo')) return null
  const project = deliveryProject(
    candidates.map(({ id }) => id),
    cwd
  )
  if (!project) return null
  const facts = memoryToDeliver(project).filter(
    (fact) => mayConcern(fact, paths) && notices.wantsFact(agent, fact.id)
  )
  if (facts.length === 0) return null
  const found = rootIn(project, candidates, paths)
  if (!found) return null
  return memoryBlock(factsOfFile(facts, found.path), {
    title: 'Memória deste arquivo',
    max: FILE_MEMORY_LIMIT,
    session: agent.session,
    isCurrent: currentIn(found.root)
  })
}

function toolText(input: FileToolInput, agent: NoticeAgent, late: () => boolean): string {
  const { session_id, cwd, tool_name } = input
  const given = resolve(cwd, input.file_path)
  const file = realPath(given)
  const candidates = workTasks(getSessionTasks(session_id), cwd, tasksOfDirectory) ?? []
  if (tool_name !== 'Read') {
    notices.edited(agent, file, candidates.length === 1 ? candidates[0].id : undefined)
  }
  const taskId = findingsTask(candidates)
  const findings = taskId ? fileFindings(agent, candidates, taskId, [given, file]) : []
  const memory = fileMemory(agent, candidates, cwd, [given, file])
  if (late()) return ''
  const inside = relative(cwd, given)
  const shown = inside.startsWith('..') || isAbsolute(inside) ? given : inside
  const notice = notices.notice(agent, { file, shown, taskId, findings })
  const ids = memory?.shown.map(({ id }) => id) ?? []
  notices.receivedFacts(agent, ids)
  countDelivery(ids, { via: 'arquivo', session_id, task_id: taskId })
  return [notice, memory?.text].filter(Boolean).join('\n\n')
}

function startText(input: HookInput, agent: NoticeAgent, late: () => boolean): string {
  const compacted =
    input.hook_event_name === 'SessionStart' && ['compact', 'clear'].includes(input.source)
  if (compacted) notices.forget(agent)
  // Sem agent_id, a entrega ao subagente contaria como entrega à sessão principal.
  const anonymous = input.hook_event_name === 'SubagentStart' && !agent.id
  const delivered = (findings: RankedFinding[], text: string): string => {
    if (!anonymous && !late()) notices.received(agent, shownIn(findings, text))
    return text
  }

  const subagent = input.hook_event_name === 'SubagentStart'
  const given: { ids: number[]; via: MemoryVia; task_id?: number; neighbors?: number[] }[] = []
  const wants = (id: number): boolean =>
    (anonymous || notices.wantsFact(agent, id)) && !given.some(({ ids }) => ids.includes(id))
  const contexts = new Map<number, TaskContext>()
  const contextOf = (id: number): TaskContext => {
    if (!contexts.has(id)) contexts.set(id, taskContext(getTask(id)!))
    return contexts.get(id)!
  }

  // O worktree em que o agente está vale mais que o da task; sem ele, várias tasks irmãs não dizem a pasta.
  const folderOf = (project: number | null | undefined, tasks: HookTask[]): string | null => {
    const here = project ? rootIn(project, tasks, [`${input.cwd}/.`]) : null
    if (here?.nested) return here.root
    const only = tasks.length === 1 ? getTask(tasks[0].id)! : undefined
    if (only && projectOf(only)?.id === project) return factFolder(only)
    return subagent && tasks.length > 1 ? null : (here?.root ?? null)
  }

  const text = hookText(input, {
    openedBySession: getSessionTasks,
    ofDirectory: tasksOfDirectory,
    capsule: (id, sessionId) => {
      const task = getTask(id)!
      const { capsule, facts, neighbors } = taskCapsule(
        task,
        sessionId,
        wants,
        folderOf(projectOf(task)?.id, [task])
      )
      given.push({ ids: facts, via: 'capsula', task_id: id, neighbors })
      return delivered(openFindings(task), capsule)
    },
    workMode: (id) => workModeSummary(getTask(id)!),
    subagentCapsule: (id, limit) => subagentCapsule(contextOf(id), limit),
    memory: (tasks, max) => {
      const via = subagent ? 'subagente' : 'inicio'
      if (!memoryOn(via)) return ''
      const project = deliveryProject(
        tasks.map(({ id }) => id),
        input.cwd
      )
      if (project === undefined) return ''
      const taskId = findingsTask(tasks)
      const linked = subagent && taskId && getTask(taskId) ? contextOf(taskId).facts : []
      const block = memoryBlock(
        pinnedFirst(memoryToDeliver(project), linked).filter(({ id }) => wants(id)),
        {
          title: 'Memória do projeto',
          max,
          session: input.session_id,
          isCurrent: currentIn(folderOf(project, tasks))
        }
      )
      given.push({
        ids: block.shown.map(({ id }) => id),
        via,
        task_id: taskId,
        neighbors: neighborsOf(linked)
      })
      return block.text
    },
    findings: (taskId, max, name, known) => {
      const task = getTask(taskId)
      if (!task) return ''
      const findings = known ? openFindings(task) : openFindings(task, null)
      const command = bridgeCommand()
      return delivered(findings, findingBlock(findings, { taskId, agent: name, command, max }))
    }
  })
  if (late()) return ''
  for (const { ids, ...from } of given) {
    if (!anonymous) notices.receivedFacts(agent, ids)
    countDelivery(ids, { ...from, session_id: input.session_id })
  }
  if (!anonymous) notices.received(agent, [])
  return text
}

export async function handleHookRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  const body = await readBody(req)
  if (body === null) {
    res.writeHead(413).end()
    return
  }
  const input = HOOK_INPUT.safeParse(parseJson(body))
  if (!input.success) {
    res.writeHead(400).end()
    return
  }
  const { data } = input
  const id = 'agent_id' in data ? data.agent_id : undefined
  const name = 'agent_type' in data ? agentName(data.agent_type, id) : undefined
  const agent = { session: data.session_id, id, name }
  const late = (): boolean => Date.now() >= (data.expires_at ?? Infinity)
  const text =
    data.hook_event_name === 'PostToolUse'
      ? toolText(data, agent, late)
      : startText(data, agent, late)
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text }))
}
