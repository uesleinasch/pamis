#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { createReadStream, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const ROOT = join(homedir(), '.claude/projects')
const TRANSCRIPT = /^([^/]+)\/([^/]+)(?:\/subagents\/(?:.+\/)?agent-([^/]+))?\.jsonl$/
const PAMIS_TOOL = /^mcp__(?:pamis|crafytask|ticktask)__(.+)$/
const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])
const BASE64 = /data:[^;,\s]*;base64,[A-Za-z0-9+/=]+|[A-Za-z0-9+/=]{1000,}/g
const NO_TASK = 'sem task'
const QUICK_REREAD = 10
const TOP = 10

const TASK_RULE =
  'Task: a última work_session start com task_id antes da requisição; sem ela, "sem task". ' +
  'Até abrir a própria, o subagente herda a task da sessão principal no momento em que nasceu.'

/** Texto e imagens de um tool_result; base64 fica fora da contagem de texto. */
export function measureContent(content) {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? [])
  const text = blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.text.replace(BASE64, ''))
    .join('')
  return { text, chars: text.length, images: blocks.filter((b) => b.type === 'image').length }
}

/** Chamadas à Pamis de um tool_use: direta, ou cada pamis.<tool>(...) do código do execute. */
export function pamisCalls(name, input = {}) {
  const tool = PAMIS_TOOL.exec(name)?.[1]
  if (!tool) return []
  if (tool !== 'execute' && tool !== 'execute_write') {
    return [
      { tool, action: input.action, task: input.task_id, summary: input.summary !== undefined }
    ]
  }
  const code = String(input.code ?? '')
  const found = [...code.matchAll(/\bpamis\.(\w+)\s*\(/g)]
  return found.map((match, i) => {
    const args = code.slice(match.index + match[0].length, found[i + 1]?.index)
    const ref = /\btask_id\b(?:\s*:\s*(\w+))?/.exec(args)
    const value = ref && (ref[1] ?? 'task_id')
    const task = /^\d+$/.test(value ?? '')
      ? value
      : value && new RegExp(`\\b${value}\\s*=\\s*(\\d+)`).exec(code)?.[1]
    return {
      tool: match[1],
      action: /\baction\s*:\s*['"`](\w+)/.exec(args)?.[1],
      task: task ? Number(task) : undefined,
      summary: /\bsummary\b/.test(args)
    }
  })
}

const isStart = (c) => c.tool === 'work_session' && c.action === 'start'
const isReread = (c) =>
  c.tool === 'get_task' ||
  c.tool === 'read_notes' ||
  (c.tool === 'task_history' && c.action === 'read') ||
  isStart(c)
const isCheckpoint = (c) =>
  (c.tool === 'task_history' && c.action === 'add') ||
  (c.tool === 'work_session' && ['pause', 'finish'].includes(c.action) && c.summary)

export function newTranscript({ project, session, agent = null }) {
  return {
    project,
    session,
    agent,
    birth: null,
    end: null,
    resumed: false,
    task: NO_TASK,
    tasks: [],
    requests: [],
    results: [],
    reads: [],
    marks: [],
    compactions: [],
    pending: new Map(),
    usesPamis: false,
    edited: false,
    charsBeforeEdit: 0,
    editMeasured: false
  }
}

/**
 * Soma uma linha ao transcript. `seen` é comum a todos: mensagem que já apareceu em outro arquivo é
 * cópia de retomada ou bifurcação, que muda o estado (task, uso da Pamis) mas não conta de novo.
 */
export function addLine(t, line, seen) {
  const boundary = line.type === 'system' && line.subtype === 'compact_boundary'
  if (line.type !== 'user' && line.type !== 'assistant' && !boundary) return
  const message = line.message ?? {}
  const key = line.type === 'assistant' ? message.id : line.uuid
  const owner = seen.get(key)
  if (!owner) seen.set(key, t)
  const copied = owner !== undefined && owner !== t
  const ts = Date.parse(line.timestamp)

  if (copied) t.resumed = true
  else {
    t.birth ??= ts
    t.end = ts
  }

  if (boundary) {
    if (!copied) t.compactions.push({ ts, usedPamis: t.usesPamis, calls: 0, rereadAt: null })
    return
  }

  if (line.type === 'assistant' && !owner && message.usage && message.model !== '<synthetic>') {
    const u = message.usage
    t.requests.push({
      ts,
      task: t.task,
      input: u.input_tokens ?? 0,
      cacheCreation: u.cache_creation_input_tokens ?? 0,
      cacheRead: u.cache_read_input_tokens ?? 0,
      output: u.output_tokens ?? 0
    })
  }

  if (!Array.isArray(message.content)) return
  for (const block of message.content) {
    if (block.type === 'tool_use') addToolUse(t, block, ts, copied)
    else if (block.type === 'tool_result') addToolResult(t, block, ts, copied)
  }
}

function addToolUse(t, { id, name, input }, ts, copied) {
  t.pending.set(id, { name, input })
  if (EDIT_TOOLS.has(name) && !t.edited) {
    t.edited = true
    t.editMeasured = !copied
  }
  const calls = pamisCalls(name, input)
  if (PAMIS_TOOL.test(name)) t.usesPamis = true
  const compaction = t.compactions.at(-1)
  if (compaction && !copied) {
    compaction.calls++
    if (calls.some(isReread)) compaction.rereadAt ??= compaction.calls
  }
  for (const call of calls) {
    if (isStart(call) && call.task) {
      t.task = `#${call.task}`
      t.tasks.push({ ts, task: t.task })
    }
    if (copied) continue
    if (isStart(call)) t.marks.push({ ts, kind: 'start' })
    if (isCheckpoint(call)) t.marks.push({ ts, kind: 'checkpoint' })
  }
}

function addToolResult(t, block, ts, copied) {
  const call = t.pending.get(block.tool_use_id)
  t.pending.delete(block.tool_use_id)
  if (copied) return
  const { text, chars, images } = measureContent(block.content)
  t.results.push({ ts, agent: t.agent, chars, images, pamis: PAMIS_TOOL.test(call?.name ?? '') })
  if (!t.edited) t.charsBeforeEdit += chars
  if (call?.name === 'Read' && chars > 0 && !block.is_error) {
    const { file_path: file, offset = 1, limit = '' } = call.input
    const hash = createHash('md5').update(text).digest('base64')
    t.reads.push({ ts, file, range: `${offset}:${limit}`, hash, chars })
  }
}

export function percentile(values, p) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]
}

const emptyTokens = () => ({ requests: 0, input: 0, cacheCreation: 0, cacheRead: 0, output: 0 })

function addTokens(total, request) {
  total.requests++
  for (const k of ['input', 'cacheCreation', 'cacheRead', 'output']) total[k] += request[k]
}

const distribution = (values) => ({
  n: values.length,
  median: percentile(values, 0.5),
  p90: percentile(values, 0.9)
})

function siblingReads(agents, allAgents) {
  const out = { readChars: 0, beforeBirth: 0, duringLife: 0, sameExcerpt: 0 }
  const byFile = new Map()
  for (const agent of allAgents) {
    for (const read of agent.reads) {
      const key = `${agent.session}\0${read.file}`
      if (!byFile.has(key)) byFile.set(key, [])
      byFile.get(key).push({ ...read, agent })
    }
  }
  for (const agent of agents) {
    for (const read of agent.reads) {
      out.readChars += read.chars
      const earlier = byFile
        .get(`${agent.session}\0${read.file}`)
        .filter((r) => r.agent !== agent && r.ts < read.ts)
      if (!earlier.length) continue
      out[earlier.some((r) => r.ts < agent.birth) ? 'beforeBirth' : 'duringLife'] += read.chars
      if (earlier.some((r) => r.range === read.range || r.hash === read.hash)) {
        out.sameExcerpt += read.chars
      }
    }
  }
  return out
}

export function buildReport(transcripts, { since = -Infinity, until = Infinity } = {}) {
  const inPeriod = (ts) => ts >= since && ts <= until
  const active = transcripts.filter((t) => t.requests.some((r) => inPeriod(r.ts)))
  const mains = active.filter((t) => !t.agent)
  const allAgents = transcripts.filter((t) => t.agent && t.requests.length)
  const agents = allAgents.filter((t) => inPeriod(t.birth))
  const mainOf = new Map(transcripts.filter((t) => !t.agent).map((t) => [t.session, t]))

  const tokens = { main: emptyTokens(), subagents: emptyTokens() }
  const sessions = new Map()
  const tasks = new Map()
  for (const t of active) {
    const side = t.agent ? 'subagents' : 'main'
    const inherited =
      t.agent && (mainOf.get(t.session)?.tasks.findLast((s) => s.ts <= t.birth)?.task ?? NO_TASK)
    if (!sessions.has(t.session)) {
      sessions.set(t.session, {
        project: t.project,
        session: t.session,
        agents: 0,
        main: emptyTokens(),
        subagents: emptyTokens()
      })
    }
    const session = sessions.get(t.session)
    if (t.agent) session.agents++
    for (const request of t.requests.filter((r) => inPeriod(r.ts))) {
      const name = inherited && request.task === NO_TASK ? inherited : request.task
      if (!tasks.has(name)) {
        tasks.set(name, {
          task: name,
          sessions: new Set(),
          main: emptyTokens(),
          subagents: emptyTokens()
        })
      }
      const task = tasks.get(name)
      task.sessions.add(t.session)
      for (const total of [tokens, session, task]) addTokens(total[side], request)
    }
  }

  const firstContext = (list) =>
    distribution(
      list
        .map((t) => t.requests[0])
        .filter((r) => inPeriod(r.ts))
        .map((r) => r.input + r.cacheCreation + r.cacheRead)
    )
  const beforeEdit = (list) =>
    distribution(
      list
        .filter((t) => t.editMeasured && !t.resumed && inPeriod(t.birth))
        .map((t) => t.charsBeforeEdit)
    )
  const pamisMains = mains.filter((t) => t.usesPamis)
  const withMark = (kind) =>
    pamisMains.filter((t) => t.marks.some((m) => m.kind === kind && inPeriod(m.ts))).length
  const compactions = transcripts
    .flatMap((t) => t.compactions)
    .filter((c) => c.usedPamis && inPeriod(c.ts))
  const quick = compactions.filter((c) => c.rereadAt && c.rereadAt <= QUICK_REREAD).length
  const never = compactions.filter((c) => !c.rereadAt).length
  const results = transcripts.flatMap((t) => t.results).filter((r) => inPeriod(r.ts))
  const sum = (list, field) => list.reduce((total, item) => total + item[field], 0)
  const pamisText = (list) => ({
    chars: sum(
      list.filter((r) => r.pamis),
      'chars'
    ),
    toolChars: sum(list, 'chars')
  })
  const bySize = (a, b) => weight(b) - weight(a)

  return {
    tokens,
    firstContext: {
      main: firstContext(mains.filter((t) => !t.resumed)),
      subagents: firstContext(agents)
    },
    charsBeforeEdit: { main: beforeEdit(mains), subagents: beforeEdit(agents) },
    siblings: {
      agents: agents.length,
      withLiveSibling: agents.filter((a) =>
        allAgents.some(
          (b) => b !== a && b.session === a.session && b.birth <= a.end && a.birth <= b.end
        )
      ).length,
      ...siblingReads(agents, allAgents)
    },
    compactions: {
      total: compactions.length,
      quick,
      late: compactions.length - quick - never,
      never
    },
    pamis: {
      sessions: mains.length,
      used: pamisMains.length,
      started: withMark('start'),
      checkpointed: withMark('checkpoint'),
      main: pamisText(results.filter((r) => !r.agent)),
      subagents: pamisText(results.filter((r) => r.agent))
    },
    images: sum(results, 'images'),
    sessions: [...sessions.values()].sort(bySize),
    tasks: [...tasks.values()].map((t) => ({ ...t, sessions: t.sessions.size })).sort(bySize)
  }
}

const totalOf = (t) => t.input + t.cacheCreation + t.cacheRead + t.output
const weight = (row) => totalOf(row.main) + totalOf(row.subagents)
const num = (n) => (n === null ? '-' : n.toLocaleString('pt-BR'))
const pct = (part, total) => (total ? `${Math.round((100 * part) / total)}%` : '-')
const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n')

export function toMarkdown(report) {
  const { tokens, firstContext, charsBeforeEdit, siblings, compactions, pamis } = report
  const tokenRow = (label, t) => [
    label,
    ...[t.requests, t.input, t.cacheCreation, t.cacheRead, t.output].map(num)
  ]
  const spread = (d) => `mediana ${num(d.median)}, p90 ${num(d.p90)} (${num(d.n)})`
  const share = (part, total) => `${num(part)} de ${num(total)} (${pct(part, total)})`
  const top = (rows, label) =>
    rows
      .slice(0, TOP)
      .map((r) => [...label(r), num(totalOf(r.main)), num(totalOf(r.subagents)), num(weight(r))])

  return [
    '## Tokens',
    table(
      ['', 'Requisições', 'Entrada', 'Cache criado', 'Cache lido', 'Saída'],
      [tokenRow('Principal', tokens.main), tokenRow('Subagentes', tokens.subagents)]
    ),
    '## Medidas',
    table(
      ['Medida', 'Valor'],
      [
        ['1ª requisição, principal (tokens)', spread(firstContext.main)],
        ['1ª requisição, subagente (tokens)', spread(firstContext.subagents)],
        ['Texto antes do 1º edit, principal (caracteres)', spread(charsBeforeEdit.main)],
        ['Texto antes do 1º edit, subagente (caracteres)', spread(charsBeforeEdit.subagents)],
        [
          'Cache lido por subagentes',
          share(tokens.subagents.cacheRead, tokens.main.cacheRead + tokens.subagents.cacheRead)
        ],
        ['Subagentes com irmão vivo', share(siblings.withLiveSibling, siblings.agents)],
        [
          'Read de arquivo que um irmão leu antes de o agente nascer',
          share(siblings.beforeBirth, siblings.readChars)
        ],
        [
          'Read de arquivo que um irmão leu durante a vida do agente',
          share(siblings.duringLife, siblings.readChars)
        ],
        [
          'Do repetido, o mesmo trecho',
          share(siblings.sameExcerpt, siblings.beforeBirth + siblings.duringLife)
        ],
        [
          `Compactações: task relida em até ${QUICK_REREAD} chamadas / depois / nunca`,
          `${compactions.quick} / ${compactions.late} / ${compactions.never} (${compactions.total})`
        ],
        ['Sessões que usaram a Pamis', share(pamis.used, pamis.sessions)],
        ['Dessas, com work_session start', share(pamis.started, pamis.used)],
        ['Dessas, com checkpoint', share(pamis.checkpointed, pamis.used)],
        [
          'Pamis no texto de ferramentas, principal (caracteres)',
          share(pamis.main.chars, pamis.main.toolChars)
        ],
        [
          'Pamis no texto de ferramentas, subagentes (caracteres)',
          share(pamis.subagents.chars, pamis.subagents.toolChars)
        ],
        ['Imagens (fora do texto)', num(report.images)]
      ]
    ),
    `## Tasks com mais tokens (${Math.min(TOP, report.tasks.length)} de ${report.tasks.length})`,
    table(
      ['Task', 'Sessões', 'Principal', 'Subagentes', 'Total'],
      top(report.tasks, (r) => [r.task, r.sessions])
    ),
    `## Sessões com mais tokens (${Math.min(TOP, report.sessions.length)} de ${report.sessions.length})`,
    table(
      ['Sessão', 'Pasta', 'Subagentes (nº)', 'Principal', 'Subagentes', 'Total'],
      top(report.sessions, (r) => [r.session.slice(0, 8), r.project, r.agents])
    ),
    TASK_RULE
  ].join('\n\n')
}

// O readline também quebra em U+2028 e U+2029, que aparecem crus dentro do JSON.
async function* readLines(path) {
  let rest = ''
  for await (const chunk of createReadStream(path, { encoding: 'utf8', highWaterMark: 1 << 20 })) {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    yield* lines
  }
  if (rest) yield rest
}

function findTranscripts(project) {
  return (
    readdirSync(ROOT, { recursive: true })
      .map((path) => ({ path: join(ROOT, path), match: TRANSCRIPT.exec(path) }))
      .filter(({ match }) => match?.[1].includes(project))
      .map(({ path, match }) => ({
        path,
        project: match[1],
        session: match[2],
        agent: match[3],
        created: statSync(path).birthtimeMs
      }))
      // O original vem antes da cópia: sessão principal primeiro, depois a ordem de criação.
      .sort((a, b) => Number(!!a.agent) - Number(!!b.agent) || a.created - b.created)
  )
}

async function main() {
  const { values } = parseArgs({
    options: {
      projeto: { type: 'string', default: '' },
      desde: { type: 'string' },
      ate: { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  })
  const day = (value, time) => {
    const ts = Date.parse(`${value}T${time}`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(ts)) {
      throw new Error(`Data inválida: ${value}. Use AAAA-MM-DD.`)
    }
    return ts
  }
  const since = values.desde && day(values.desde, '00:00:00')
  const until = values.ate && day(values.ate, '23:59:59.999')

  const seen = new Map()
  const transcripts = []
  let invalid = 0
  for (const file of findTranscripts(values.projeto)) {
    const t = newTranscript(file)
    for await (const text of readLines(file.path)) {
      if (!text) continue
      try {
        addLine(t, JSON.parse(text), seen)
      } catch {
        invalid++
      }
    }
    transcripts.push(t)
  }

  const report = buildReport(transcripts, { since, until })
  const filters = { projeto: values.projeto || null, desde: values.desde, ate: values.ate }
  if (values.json) {
    console.log(
      JSON.stringify({ filters, invalidLines: invalid, taskRule: TASK_RULE, ...report }, null, 2)
    )
    return
  }
  console.log(
    `# Uso de tokens do Claude Code\n\nPastas: ${values.projeto || 'todas'}. ` +
      `Período: ${values.desde ?? 'início'} a ${values.ate ?? 'hoje'}. Linhas inválidas: ${invalid}.\n`
  )
  console.log(toMarkdown(report))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
