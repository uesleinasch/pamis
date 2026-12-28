import type http from 'http'
import { getSessionTasks, getTask } from '../database'
import { HOOK_BODY_LIMIT, HOOK_INPUT, hookText } from './hookContext'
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
    subagentCapsule: (id) => subagentCapsule(getTask(id)!)
  })
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text }))
}
