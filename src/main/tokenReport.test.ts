import { describe, expect, it } from 'vitest'
import {
  addLine,
  buildReport,
  measureContent,
  newTranscript,
  pamisCalls,
  percentile
} from '../../scripts/token-report.mjs'

type Line = Record<string, unknown>

let nextId = 0
const id = (): string => `id-${++nextId}`
const at = (minute: number): string => new Date(Date.UTC(2026, 11, 1, 12, minute)).toISOString()

const usage = {
  input_tokens: 1,
  cache_creation_input_tokens: 10,
  cache_read_input_tokens: 100,
  output_tokens: 5
}

const ask = (minute: number, messageId = id()): Line => ({
  type: 'assistant',
  timestamp: at(minute),
  message: { id: messageId, usage, content: [{ type: 'text', text: 'ok' }] }
})

function call(minute: number, name: string, input: Line, result: unknown = 'ok'): Line[] {
  const toolId = id()
  return [
    {
      type: 'assistant',
      timestamp: at(minute),
      message: { id: id(), usage, content: [{ type: 'tool_use', id: toolId, name, input }] }
    },
    {
      type: 'user',
      uuid: id(),
      timestamp: at(minute),
      message: { content: [{ type: 'tool_result', tool_use_id: toolId, content: result }] }
    }
  ]
}

const start = (minute: number, task: number): Line[] =>
  call(minute, 'mcp__pamis__work_session', { action: 'start', task_id: task })

const compact = (minute: number): Line => ({
  type: 'system',
  subtype: 'compact_boundary',
  uuid: id(),
  timestamp: at(minute)
})

function report(
  files: { session?: string; agent?: string; lines: Line[] }[],
  period = {}
): ReturnType<typeof buildReport> {
  const seen = new Map()
  const transcripts = files.map(({ session = 's1', agent, lines }) => {
    const t = newTranscript({ project: 'p', session, agent })
    for (const line of lines) addLine(t, line, seen)
    return t
  })
  return buildReport(transcripts, period)
}

describe('tokens', () => {
  it('conta uma vez a resposta gravada em várias linhas', () => {
    const { tokens } = report([{ lines: [ask(0, 'm1'), ask(0, 'm1'), ask(1, 'm2')] }])
    expect(tokens.main).toEqual({
      requests: 2,
      input: 2,
      cacheCreation: 20,
      cacheRead: 200,
      output: 10
    })
  })

  it('não conta de novo as linhas copiadas por uma sessão retomada, mas mantém a task', () => {
    const original = [...start(0, 7), ask(1)]
    const result = report([
      { session: 's1', lines: original },
      { session: 's2', lines: [...original, ask(2)] }
    ])
    expect(result.tokens.main.requests).toBe(3)
    expect(result.firstContext.main).toEqual({ n: 1, median: 111, p90: 111 })
    expect(result.tasks.find((t) => t.task === '#7')).toMatchObject({
      sessions: 2,
      main: { requests: 2 }
    })
  })

  it('só soma o que está no período', () => {
    const lines = [ask(0), ask(10)]
    expect(report([{ lines }], { since: Date.parse(at(5)) }).tokens.main.requests).toBe(1)
  })

  it('o subagente que abre a própria work_session start conta na task dela', () => {
    const { tasks } = report([
      { lines: start(1, 7) },
      { agent: 'a', lines: [ask(2), ...start(3, 9), ask(4)] }
    ])
    const requests = Object.fromEntries(tasks.map((t) => [t.task, t.subagents.requests]))
    expect(requests).toEqual({ 'sem task': 0, '#7': 2, '#9': 1 })
  })

  it('atribui à última work_session start, e o subagente herda a task de quando nasceu', () => {
    const { tasks } = report([
      { lines: [ask(0), ...start(1, 7), ask(2), ...start(5, 8), ask(6)] },
      { agent: 'a', lines: [ask(3), ask(7)] }
    ])
    const requests = Object.fromEntries(
      tasks.map((t) => [t.task, [t.main.requests, t.subagents.requests]])
    )
    expect(requests).toEqual({ 'sem task': [2, 0], '#7': [2, 2], '#8': [1, 0] })
  })
})

describe('texto de ferramentas', () => {
  it('deixa imagem e base64 fora do texto', () => {
    const image = { type: 'image', source: { type: 'base64', data: 'A'.repeat(5000) } }
    const content = [{ type: 'text', text: 'abc data:image/png;base64,AAAA==' }, image]
    expect(measureContent(content)).toEqual({ text: 'abc ', chars: 4, images: 1 })
    const result = report([{ lines: call(0, 'Read', { file_path: '/a.png' }, [image]) }])
    expect(result.images).toBe(1)
    expect(result.pamis.main.toolChars).toBe(0)
  })

  it('mede só o que foi lido antes do primeiro edit', () => {
    const lines = [
      ...call(0, 'Read', { file_path: '/a' }, '12345'),
      ...call(1, 'Edit', { file_path: '/a' }, 'feito'),
      ...call(2, 'Read', { file_path: '/b' }, '12345')
    ]
    expect(report([{ lines }]).charsBeforeEdit.main.median).toBe(5)
  })

  it('usa a mediana e o p90 da lista ordenada', () => {
    const values = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
    expect([percentile(values, 0.5), percentile(values, 0.9), percentile([], 0.5)]).toEqual([
      5,
      9,
      null
    ])
  })
})

describe('Pamis', () => {
  it('lê as chamadas de dentro do execute', () => {
    const code = `const task_id = 12
      await pamis.work_session({ action: 'start', task_id })
      await pamis.task_history({ action: 'add', task_id: 13, summary: 'x' })`
    expect(pamisCalls('mcp__pamis__execute', { code })).toEqual([
      { tool: 'work_session', action: 'start', task: 12, summary: false },
      { tool: 'task_history', action: 'add', task: 13, summary: true }
    ])
    expect(pamisCalls('mcp__crafytask__get_task', { task_id: 3 })[0].tool).toBe('get_task')
    expect(pamisCalls('Bash', { command: 'pamis.get_task(1)' })).toEqual([])
  })

  it('classifica a releitura da task depois de compactar', () => {
    const bash = (n: number): Line[] =>
      Array.from({ length: n }, () => call(3, 'Bash', { command: 'ls' })).flat()
    const viaExecute = call(4, 'mcp__pamis__execute', { code: 'pamis.get_task({ task_id: 1 })' })
    const checkpoint = call(4, 'mcp__pamis__task_history', { action: 'add', task_id: 1 })
    const before = (): Line[] => [...start(0, 1), compact(2)]
    const { compactions, pamis } = report([
      { session: 'rapida', lines: [...before(), ...bash(9), ...viaExecute] },
      { session: 'tarde', lines: [...before(), ...bash(10), ...start(4, 1)] },
      { session: 'nunca', lines: [...before(), ...bash(2), ...checkpoint] },
      { session: 'sem-pamis', lines: [ask(0), compact(2), ...bash(1)] }
    ])
    expect(compactions).toEqual({ total: 3, quick: 1, late: 1, never: 1 })
    expect(pamis).toMatchObject({ sessions: 4, used: 3, started: 3, checkpointed: 1 })
  })
})

describe('subagentes irmãos', () => {
  it('separa o relido antes de nascer do relido durante a vida', () => {
    const read = (minute: number, file: string, text: string, offset = 1): Line[] =>
      call(minute, 'Read', { file_path: file, offset }, text)
    const { siblings } = report([
      { lines: [ask(0)] },
      { agent: 'a', lines: [...read(1, '/x', 'aaaa'), ...read(6, '/y', 'bb')] },
      { agent: 'b', lines: [ask(5), ...read(7, '/x', 'aaaa'), ...read(8, '/y', 'cc', 50)] },
      { agent: 'c', lines: read(20, '/z', 'z') },
      { session: 's2', agent: 'd', lines: read(21, '/x', 'aaaa') }
    ])
    expect(siblings).toEqual({
      agents: 4,
      withLiveSibling: 2,
      readChars: 17,
      beforeBirth: 4,
      duringLife: 2,
      sameExcerpt: 4
    })
  })
})
