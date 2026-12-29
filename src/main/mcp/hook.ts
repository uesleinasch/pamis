import { app } from 'electron'
import type http from 'http'
import { join } from 'path'
import { getSessionTasks, getTask } from '../database'
import { findingBlock } from '../findingRules'
import { shellQuote } from '../gnomeKeybinding'
import { launcherPath } from '../launcherPath'
import { HOOK_BODY_LIMIT, HOOK_INPUT, hookText } from './hookContext'
import { openFindings } from './tools/findings'
import { subagentCapsule, taskCapsule, tasksOfDirectory } from './tools/workSession'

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

const bridgeCommand = (): string =>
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
  const text = hookText(input.data, {
    openedBySession: getSessionTasks,
    ofDirectory: tasksOfDirectory,
    capsule: (id, sessionId) => taskCapsule(getTask(id)!, sessionId).capsule,
    subagentCapsule: (id, limit) => subagentCapsule(getTask(id)!, limit),
    findings: (taskId, max, agent, known) => {
      const task = getTask(taskId)
      if (!task) return ''
      const findings = known ? openFindings(task) : openFindings(task, null)
      return findingBlock(findings, { taskId, agent, command: bridgeCommand(), max })
    }
  })
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text }))
}
