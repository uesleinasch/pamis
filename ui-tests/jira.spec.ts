import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { fakeServer, type FakeServer, type Recorded, type Reply } from '../e2e/fakeHttp'
import { choose, setupPamis, until, type Json, type Pamis } from './app'

interface FakeIssue {
  summary: string
  status: string
  category: string
  priority: string
}
const PRIORITIES = [
  { id: '1', name: 'Alta' },
  { id: '3', name: 'Média' }
]
const TRANSITIONS = [
  { id: '21', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
  { id: '31', to: { name: 'Done', statusCategory: { key: 'done' } } }
]
const issues = new Map<string, FakeIssue>()
let jira: FakeServer
const env: Record<string, string> = {}

function rawIssue(key: string, editmeta: boolean): Json {
  const issue = issues.get(key)!
  return {
    key,
    fields: {
      summary: issue.summary,
      duedate: null,
      status: { name: issue.status, statusCategory: { key: issue.category } },
      project: { key: 'CONN', name: 'Connect' },
      issuetype: { name: 'Story', hierarchyLevel: 0, subtask: false },
      priority: PRIORITIES.find((p) => p.id === issue.priority)
    },
    ...(editmeta && {
      editmeta: {
        fields: {
          summary: {
            name: 'Resumo',
            required: true,
            schema: { type: 'string', system: 'summary' },
            operations: ['set']
          },
          priority: {
            name: 'Prioridade',
            required: false,
            schema: { type: 'priority', system: 'priority' },
            allowedValues: PRIORITIES,
            operations: ['set']
          }
        }
      }
    })
  }
}

function handleJira(req: Recorded): Reply {
  const [path, search = ''] = req.path.split('?')
  if (path === '/rest/api/3/myself') {
    return { body: { accountId: 'acc-1', displayName: 'Pessoa E2E', emailAddress: 'e@x.com' } }
  }
  if (path === '/rest/agile/1.0/board') {
    const location = { projectKey: 'CONN', projectName: 'Connect' }
    return { body: { values: [{ id: 42, name: 'Board Connect', location }], isLast: true } }
  }
  if (path === '/rest/agile/1.0/board/42/issue') {
    return {
      body: { total: issues.size, issues: [...issues.keys()].map((k) => rawIssue(k, false)) }
    }
  }
  if (path === '/rest/api/3/search/jql') {
    if ((req.body?.fields as string[]).includes('description')) return { body: { issues: [] } }
    return { body: { issues: [...issues.keys()].map((k) => rawIssue(k, false)) } }
  }
  const transitions = /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/.exec(path)
  if (transitions) {
    if (req.method === 'POST') {
      const to = TRANSITIONS.find((t) => t.id === req.body?.transition?.id)!
      Object.assign(issues.get(transitions[1])!, {
        status: to.to.name,
        category: to.to.statusCategory.key
      })
      return { status: 204 }
    }
    return { body: { transitions: TRANSITIONS } }
  }
  const issue = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(path)
  if (issue && req.method === 'PUT') {
    const current = issues.get(issue[1])!
    const fields = req.body?.fields ?? {}
    if (fields.summary) current.summary = fields.summary
    if (fields.priority) current.priority = fields.priority.id
    return { status: 204 }
  }
  if (issue) return { body: rawIssue(issue[1], search.includes('expand=editmeta')) }
  return {
    status: 404,
    body: { errorMessages: [`rota falsa sem resposta: ${req.method} ${path}`] }
  }
}

test.beforeAll(async () => {
  jira = await fakeServer(handleJira)
  env.PAMIS_E2E_JIRA_URL = jira.url
})
test.afterAll(() => jira.close())

const configOf = (pamis: Pamis): Json =>
  JSON.parse(readFileSync(join(pamis.userData, 'jira-config.json'), 'utf8'))
const taskOf = (pamis: Pamis, key: string): Json =>
  pamis.sql('SELECT * FROM tasks WHERE jira_key = ?', key)[0]

test.describe('Configurações → Jira', () => {
  const pamis = setupPamis({ env })

  test('conectar testa a conta, o board marcado alimenta a importação e desconectar mantém as tasks', async () => {
    const { page } = pamis
    issues.set('CONN-10', {
      summary: 'Painel de vendas',
      status: 'To Do',
      category: 'new',
      priority: '3'
    })
    issues.set('CONN-11', {
      summary: 'Exportar CSV',
      status: 'To Do',
      category: 'new',
      priority: '3'
    })
    await pamis.goto('/settings?section=jira')

    await page
      .getByRole('textbox', { name: 'Site do Jira Cloud' })
      .fill('https://conn.atlassian.net/')
    await page.getByRole('textbox', { name: 'E-mail da conta Atlassian' }).fill('e2e@example.com')
    await page.getByLabel('API token do Jira').fill('token-ui')
    await page.getByRole('button', { name: 'Salvar e testar' }).click()
    await expect(page.getByText('Jira conectado como Pessoa E2E.')).toBeVisible()
    expect(configOf(pamis)).toMatchObject({ site: 'conn.atlassian.net', email: 'e2e@example.com' })

    await page.getByRole('button', { name: 'Carregar boards' }).click()
    const board = page.getByRole('checkbox', { name: 'Board Connect' })
    await board.click()
    await expect(board).toBeChecked()
    await until('o board salvo', async () => configOf(pamis).boardIds?.includes(42))
    await page.getByRole('button', { name: 'Importar', exact: true }).click()
    await expect(page.getByText('Jira: 2 novas, 0 atualizadas, 0 sem mudança.')).toBeVisible()
    expect(taskOf(pamis, 'CONN-10')).toMatchObject({ jira_status: 'To Do' })

    await page.getByRole('textbox', { name: 'E-mail da conta Atlassian' }).fill('outra@example.com')
    await page.getByRole('button', { name: 'Salvar e testar' }).click()
    await expect(
      page.getByText('Ao trocar site ou e-mail, informe o API token novamente.')
    ).toBeVisible()
    expect(configOf(pamis).email).toBe('e2e@example.com')

    await page.getByRole('button', { name: 'Desconectar' }).click()
    await page.getByRole('tooltip').getByRole('button', { name: 'Desconectar' }).click()
    await expect(page.getByText('Jira desconectado.')).toBeVisible()
    expect(configOf(pamis).site).toBeUndefined()
    expect(taskOf(pamis, 'CONN-11')).toBeTruthy()
  })
})

test.describe('Campos do Jira', () => {
  const pamis = setupPamis({
    env,
    beforeStart: (dir) =>
      writeFileSync(
        join(dir, 'user-data', 'jira-config.json'),
        JSON.stringify({
          site: 'conn.atlassian.net',
          email: 'e2e@example.com',
          apiToken: 'token-ui',
          tokenEncrypted: false,
          jqlQueries: ['project = CONN']
        })
      )
  })

  test('[A11Y-40] o painel lê o editmeta, grava cada campo com PUT e a troca de status muda só o status do Jira', async () => {
    const { page } = pamis
    issues.clear()
    issues.set('CONN-20', {
      summary: 'Login social',
      status: 'To Do',
      category: 'new',
      priority: '3'
    })
    await pamis.mcp('integrations', { action: 'jira_import' })
    const task = taskOf(pamis, 'CONN-20')
    const puts = (): Json[] =>
      jira.requests
        .filter((r) => r.method === 'PUT' && r.path.startsWith('/rest/api/3/issue/CONN-20'))
        .map((r) => r.body?.fields)

    await pamis.goto(`/task/${task.id}`, 'Tarefa')
    await page.getByRole('button', { name: 'Campos do Jira' }).click()
    const sheet = page.getByRole('dialog', { name: 'Campos do Jira · CONN-20' })
    const summary = sheet.getByRole('textbox', { name: 'Resumo' })
    await expect(summary).toHaveValue('Login social')

    await summary.fill('Login social com Google')
    await summary.press('Enter')
    await until('o nome relido do Jira', async () =>
      String(taskOf(pamis, 'CONN-20').name).includes('Login social com Google')
    )
    expect(puts()).toEqual([{ summary: 'Login social com Google' }])

    await choose(page, sheet.getByRole('combobox', { name: 'Prioridade' }), 'Alta')
    await until('o PUT da prioridade', async () => puts().length === 2)
    expect(puts()[1]).toEqual({ priority: { id: '1' } })

    await choose(page, sheet.getByRole('combobox', { name: 'Status no Jira' }), 'Done')
    await expect(page.getByText('Jira: Done')).toBeVisible()
    expect(taskOf(pamis, 'CONN-20')).toMatchObject({ jira_status: 'Done', status: task.status })
  })
})
