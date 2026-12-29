import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeServer, type FakeServer, type Recorded, type Reply } from './fakeHttp'
import { e2eApp, until, type Json } from './harness'

interface FakeIssue {
  summary: string
  status: string
  category: string
  type: string
  hierarchyLevel: number
  parent?: string
  description: string
  /** Só no board 42 (a consulta JQL não acha). */
  boardOnly?: boolean
  onBoard?: boolean
}
const issues = new Map<string, FakeIssue>()
let worklogDelayMs = 0
let worklogDeleteStatus: (worklogId: string) => number = () => 204
let nextWorklog = 9100
let jira: FakeServer

const adf = (text: string): Json => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
})
const story = (summary: string, description = '', parent?: string): FakeIssue => ({
  summary,
  status: 'To Do',
  category: 'new',
  type: 'Story',
  hierarchyLevel: 0,
  parent,
  description
})

const TRANSITIONS = [
  { id: '21', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
  { id: '31', to: { name: 'Done', statusCategory: { key: 'done' } } }
]

function rawIssue(key: string): Json {
  const issue = issues.get(key)!
  return {
    key,
    fields: {
      summary: issue.summary,
      duedate: null,
      status: { name: issue.status, statusCategory: { key: issue.category } },
      project: { key: 'CONN', name: 'Connect' },
      issuetype: { name: issue.type, hierarchyLevel: issue.hierarchyLevel, subtask: false },
      ...(issue.parent && {
        parent: { key: issue.parent, fields: { summary: issues.get(issue.parent)?.summary } }
      })
    }
  }
}

function handleJira(req: Recorded): Reply {
  const path = req.path.split('?')[0]
  if (path === '/rest/api/3/myself') {
    return { body: { accountId: 'e2e', displayName: 'E2E', emailAddress: 'e2e@example.com' } }
  }
  if (path === '/rest/api/3/search/jql') {
    if ((req.body?.fields as string[]).includes('description')) {
      const keys = [...String(req.body?.jql).matchAll(/"([^"]+)"/g)].map((m) => m[1])
      return {
        body: {
          issues: keys
            .filter((key) => issues.has(key))
            .map((key) => ({
              key,
              fields: {
                description: issues.get(key)!.description ? adf(issues.get(key)!.description) : null
              }
            }))
        }
      }
    }
    const found = [...issues].filter(([, issue]) => !issue.boardOnly).map(([key]) => key)
    return { body: { issues: found.map(rawIssue) } }
  }
  if (path === '/rest/agile/1.0/board/42/issue') {
    const onBoard = [...issues].filter(([, i]) => i.boardOnly || i.onBoard).map(([key]) => key)
    return { body: { total: onBoard.length, issues: onBoard.map(rawIssue) } }
  }
  const transitions = /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/.exec(path)
  if (transitions) {
    const issue = issues.get(decodeURIComponent(transitions[1]))
    if (req.method === 'POST' && issue) {
      const to = TRANSITIONS.find((t) => t.id === req.body?.transition?.id)
      if (!to) return { status: 400, body: { errorMessages: ['transição inválida'] } }
      Object.assign(issue, { status: to.to.name, category: to.to.statusCategory.key })
      return { status: 204 }
    }
    return { body: { transitions: TRANSITIONS } }
  }
  const worklog = /^\/rest\/api\/3\/issue\/([^/]+)\/worklog(\/[^/]+)?$/.exec(path)
  if (worklog) {
    if (req.method === 'POST')
      return { delayMs: worklogDelayMs, body: { id: String(nextWorklog++) } }
    if (req.method === 'DELETE') return { status: worklogDeleteStatus(worklog[2].slice(1)) }
    return { status: 204 }
  }
  const issue = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(path)
  if (issue && req.method === 'PUT') {
    const text = JSON.stringify(req.body?.fields?.description ?? '')
    const current = issues.get(decodeURIComponent(issue[1]))
    if (current)
      current.description = [...text.matchAll(/"text":"([^"]*)"/g)].map((m) => m[1]).join('\n')
    return { status: 204 }
  }
  if (issue) return { body: rawIssue(decodeURIComponent(issue[1])) }
  return {
    status: 404,
    body: { errorMessages: [`rota falsa sem resposta: ${req.method} ${path}`] }
  }
}

beforeAll(async () => {
  jira = await fakeServer(handleJira)
})
afterAll(() => jira.close())

const app = e2eApp({
  env: () => ({ PAMIS_E2E_JIRA_URL: jira.url }),
  files: {
    'jira-config.json': {
      site: 'conn.atlassian.net',
      email: 'e2e@example.com',
      apiToken: 'token-e2e',
      tokenEncrypted: false,
      boardIds: [42],
      jqlQueries: ['project = CONN'],
      worklogSince: '2020-01-01T00:00:00.000Z'
    }
  }
})
const { mcp, call, query, restart } = app

const importNow = (): Promise<Json> => mcp('integrations', { action: 'jira_import' })
const taskOf = (key: string): Json => query('SELECT * FROM tasks WHERE jira_key = ?', [key])[0]
const puts = (key: string): Recorded[] =>
  jira.requests.filter((r) => r.method === 'PUT' && r.path.startsWith(`/rest/api/3/issue/${key}`))
const notesOf = async (id: number): Promise<string> =>
  (await mcp('read_notes', { task_id: id })).markdown as string

describe('Integrações: Jira (servidor falso)', () => {
  it('E2E-INT-09 importação por upsert, status independente e hierarquia', async () => {
    issues.set('CONN-300', { ...story('Resiliência do sync'), type: 'Epic', hierarchyLevel: 1 })
    issues.set('CONN-301', story('Ajustar retry', '', 'CONN-300'))
    issues.set('CONN-302', story('Medir latência', '', 'CONN-300'))
    await importNow()
    await importNow()
    const keys = ['CONN-300', 'CONN-301', 'CONN-302']
    expect(
      query(
        `SELECT jira_key, COUNT(*) AS n FROM tasks WHERE jira_key IN ('CONN-300','CONN-301','CONN-302') GROUP BY jira_key`
      )
    ).toEqual(keys.map((jira_key) => ({ jira_key, n: 1 })))
    expect(keys.map((k) => taskOf(k).parent_task_id)).toEqual([null, null, null])
    expect([taskOf('CONN-301').jira_parent_key, taskOf('CONN-302').jira_parent_key]).toEqual([
      'CONN-300',
      'CONN-300'
    ])

    const id = taskOf('CONN-301').id
    await mcp('work_session', { action: 'start', task_id: id })
    await mcp('work_session', { action: 'finish', task_id: id, summary: 'retry pronto' })
    Object.assign(issues.get('CONN-301')!, {
      status: 'In Review',
      category: 'indeterminate',
      summary: 'Ajustar retry (v2)'
    })
    await importNow()
    expect(taskOf('CONN-301')).toMatchObject({ status: 'finalizada', jira_status: 'In Review' })
    expect(taskOf('CONN-301').name).toContain('Ajustar retry (v2)')
    expect(jira.requests.filter((r) => r.path.includes('/transitions'))).toEqual([])
  })

  it('E2E-INT-10 descrição ↔ notas sem laço', async () => {
    issues.set('CONN-400', story('Critérios do login', 'Critérios: A e B'))
    await importNow()
    const id = taskOf('CONN-400').id
    await sleep(5_000)
    expect(await notesOf(id)).toContain('Critérios: A e B')
    expect(puts('CONN-400')).toEqual([])

    await mcp('write_notes', {
      task_id: id,
      markdown: 'Critério C acordado com o PO.',
      mode: 'append'
    })
    await sleep(5_000)
    expect(puts('CONN-400')).toHaveLength(1)
    const sent = JSON.stringify(puts('CONN-400')[0].body)
    expect(sent).toContain('Critérios: A e B')
    expect(sent).toContain('Critério C acordado com o PO.')

    const notes = await notesOf(id)
    await importNow()
    await importNow()
    await sleep(3_000)
    expect(puts('CONN-400')).toHaveLength(1)
    expect(await notesOf(id)).toBe(notes)
  })

  it('[APP-04] E2E-INT-11 descrição editada por um colega não é sobrescrita pelas notas locais', async () => {
    issues.set('CONN-410', story('Critérios do cadastro', 'Critérios: A e B'))
    await importNow()
    const id = taskOf('CONN-410').id
    await sleep(3_000)
    const marina = 'Critérios: A, B e D (revisado pela Marina)'
    issues.get('CONN-410')!.description = marina
    const since = jira.requests.length

    await mcp('write_notes', { task_id: id, markdown: 'Nota local.', mode: 'append' })
    await sleep(5_000)
    const overwrites = jira.requests
      .slice(since)
      .filter((r) => r.method === 'PUT' && !JSON.stringify(r.body).includes('revisado pela Marina'))
    expect(overwrites).toEqual([])

    await importNow()
    const notes = await notesOf(id)
    expect(notes).toContain('revisado pela Marina')
    const warned = query('SELECT id FROM feed_items WHERE task_id = ?', [id]).length > 0
    expect(notes.includes('Nota local.') || warned).toBe(true)
  })

  describe('E2E-INT-12 worklog enviado uma vez', () => {
    const worklogPosts = (key: string, seconds: number): Recorded[] =>
      jira.requests.filter(
        (r) =>
          r.method === 'POST' &&
          r.path.startsWith(`/rest/api/3/issue/${key}/worklog`) &&
          r.body?.timeSpentSeconds === seconds
      )

    it('sessão encerrada vira um worklog e não é reenviada depois de reabrir', async () => {
      issues.set('CONN-500', story('Sincronizar telemetria'))
      await importNow()
      const id = taskOf('CONN-500').id
      await mcp('timer', { action: 'add_manual_time', task_id: id, minutes: 25 })
      await until('o worklog de 25 min', async () => worklogPosts('CONN-500', 1500).length === 1)
      await until(
        'o id do worklog gravado',
        async () =>
          query(
            'SELECT jira_worklog_id FROM time_entries WHERE task_id = ? AND duration_seconds = 1500',
            [id]
          )[0]?.jira_worklog_id
      )
      await restart()
      await sleep(3_000)
      expect(worklogPosts('CONN-500', 1500)).toHaveLength(1)
    })

    it('[APP-07] app fechado com o envio em voo não duplica o worklog', async () => {
      const id = taskOf('CONN-500').id
      worklogDelayMs = 2_000
      await mcp('timer', { action: 'add_manual_time', task_id: id, minutes: 26 })
      await sleep(500)
      await app.stop('SIGTERM')
      worklogDelayMs = 0
      await app.start()
      await sleep(10_000)
      expect(worklogPosts('CONN-500', 1560)).toHaveLength(1)
      expect(
        query(
          'SELECT jira_worklog_id FROM time_entries WHERE task_id = ? AND duration_seconds = 1560',
          [id]
        )[0].jira_worklog_id
      ).toBeTruthy()
    }, 60_000)
  })

  it('[APP-08] E2E-INT-13 zerar o tempo apaga todos os worklogs, mesmo com erro no meio', async () => {
    issues.set('CONN-520', story('Zerar horas'))
    await importNow()
    const id = taskOf('CONN-520').id
    for (const minutes of [5, 6, 7]) {
      await mcp('timer', { action: 'add_manual_time', task_id: id, minutes })
    }
    const ids = await until('os três worklogs gravados', async () => {
      const rows = query(
        'SELECT jira_worklog_id FROM time_entries WHERE task_id = ? AND jira_worklog_id IS NOT NULL ORDER BY id',
        [id]
      )
      return rows.length === 3 && rows.map((row) => String(row.jira_worklog_id))
    })
    const deletes = (worklogId: string): Recorded[] =>
      jira.requests.filter(
        (r) =>
          r.method === 'DELETE' &&
          r.path.split('?')[0] === `/rest/api/3/issue/CONN-520/worklog/${worklogId}`
      )

    worklogDeleteStatus = (worklogId) => (worklogId === ids[0] ? 503 : 204)
    const token = (await call('time_entries', { action: 'reset', task_id: id })).body.confirm_token
    await mcp('time_entries', { action: 'reset', task_id: id, confirm_token: token })
    await until('os três DELETE', async () => ids.every((w) => deletes(w).length >= 1))

    worklogDeleteStatus = () => 204
    const before = deletes(ids[0]).length
    await restart()
    await until('o DELETE que falhou refeito', async () => deletes(ids[0]).length > before)
    await sleep(2_000)
    expect(deletes(ids[1])).toHaveLength(1)
    expect(deletes(ids[2])).toHaveLength(1)
  }, 60_000)

  it('[APP-18] E2E-INT-14 task importada e apagada volta com aviso no Feed', async () => {
    issues.set('CONN-600', story('Revisar contrato da API'))
    issues.set('CONN-601', story('Publicar changelog'))
    await importNow()
    const deleted = taskOf('CONN-600').id
    const token = (await call('delete_tasks', { ids: [deleted] })).body.confirm_token
    await mcp('delete_tasks', { ids: [deleted], confirm_token: token })
    await importNow()
    await importNow()

    expect(
      query(
        "SELECT jira_key, COUNT(*) AS n FROM tasks WHERE jira_key IN ('CONN-600','CONN-601') GROUP BY jira_key"
      )
    ).toEqual([
      { jira_key: 'CONN-600', n: 1 },
      { jira_key: 'CONN-601', n: 1 }
    ])
    const warnings = query(
      "SELECT id FROM feed_items WHERE origin = 'integracao' AND (title LIKE '%CONN-600%' OR body LIKE '%CONN-600%')"
    )
    expect(warnings.length).toBeGreaterThanOrEqual(1)
  })
  it('E2E-INT-16 board e consulta JQL na mesma importação, sem duplicar a issue dos dois', async () => {
    issues.set('CONN-700', { ...story('Só no board'), boardOnly: true })
    issues.set('CONN-701', { ...story('No board e na JQL'), onBoard: true })
    await importNow()

    expect(jira.requests.some((r) => r.path.startsWith('/rest/agile/1.0/board/42/issue'))).toBe(
      true
    )
    expect(
      query(
        "SELECT jira_key, COUNT(*) AS n FROM tasks WHERE jira_key IN ('CONN-700','CONN-701') GROUP BY jira_key"
      )
    ).toEqual([
      { jira_key: 'CONN-700', n: 1 },
      { jira_key: 'CONN-701', n: 1 }
    ])
  })

  it('E2E-INT-17 transição pede confirmação, muda só o status do Jira e não reaproveita o token', async () => {
    issues.set('CONN-800', story('Publicar release'))
    await importNow()
    const id = taskOf('CONN-800').id
    const localStatus = taskOf('CONN-800').status
    const posts = (): Recorded[] =>
      jira.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/CONN-800/transitions'))

    const listed = await mcp('integrations', { action: 'jira_transitions', task_id: id })
    expect(listed.transitions.map((t: Json) => t.name)).toEqual(['In Progress', 'Done'])

    const args = { action: 'jira_transition', task_id: id, transition_id: '31' }
    const ask = await call('integrations', args)
    expect(ask.body).toMatchObject({ code: 'needs_confirmation', jira_status: 'To Do' })
    expect(posts()).toEqual([])

    const done = await mcp('integrations', { ...args, confirm_token: ask.body.confirm_token })
    expect(done.jira_status).toBe('Done')
    expect(posts().map((r) => r.body?.transition?.id)).toEqual(['31'])
    expect(taskOf('CONN-800')).toMatchObject({ jira_status: 'Done', status: localStatus })

    const again = await call('integrations', { ...args, confirm_token: ask.body.confirm_token })
    expect(again.isError).toBe(true)
    expect(posts()).toHaveLength(1)
  })

  it('E2E-INT-18 sessão editada ou apagada leva o worklog junto', async () => {
    issues.set('CONN-900', story('Revisar logs'))
    await importNow()
    const id = taskOf('CONN-900').id
    const worklogOf = (minutes: number): Promise<Json> =>
      until(`o worklog da sessão de ${minutes} min`, async () =>
        query(
          'SELECT id, jira_worklog_id FROM time_entries WHERE task_id = ? AND duration_seconds = ? AND jira_worklog_id IS NOT NULL',
          [id, minutes * 60]
        ).at(0)
      )
    const sent = (method: string, worklogId: string): Recorded[] =>
      jira.requests.filter(
        (r) =>
          r.method === method &&
          r.path.split('?')[0] === `/rest/api/3/issue/CONN-900/worklog/${worklogId}`
      )
    const end = Date.now() - 3_600_000
    const span = (seconds: number): Json => ({
      start: new Date(end - seconds * 1000).toISOString(),
      end: new Date(end).toISOString()
    })

    await mcp('timer', { action: 'add_manual_time', task_id: id, minutes: 30 })
    const first = await worklogOf(30)
    await mcp('time_entries', { action: 'update', entry_id: first.id, ...span(45 * 60) })
    await until('o PUT do worklog editado', async () => sent('PUT', first.jira_worklog_id).length)
    expect(sent('PUT', first.jira_worklog_id)[0].body?.timeSpentSeconds).toBe(2700)

    await mcp('time_entries', { action: 'update', entry_id: first.id, ...span(30) })
    await until(
      'o DELETE do worklog curto',
      async () => sent('DELETE', first.jira_worklog_id).length
    )
    await until(
      'o vínculo do worklog limpo',
      async () =>
        query('SELECT jira_worklog_id FROM time_entries WHERE id = ?', [first.id])[0]
          .jira_worklog_id === null
    )

    await mcp('timer', { action: 'add_manual_time', task_id: id, minutes: 12 })
    const second = await worklogOf(12)
    const ask = await call('time_entries', { action: 'delete', entry_id: second.id })
    expect(ask.body.code).toBe('needs_confirmation')
    expect(sent('DELETE', second.jira_worklog_id)).toEqual([])
    await mcp('time_entries', {
      action: 'delete',
      entry_id: second.id,
      confirm_token: ask.body.confirm_token
    })
    await until(
      'o DELETE do worklog apagado',
      async () => sent('DELETE', second.jira_worklog_id).length
    )
  })
})
