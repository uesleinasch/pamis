import { expect, test, type Page } from '@playwright/test'
import { setupPamis, until, type Json, type Pamis } from './app'
import { askGraph, getRun, line, runWorkflow, seedAgent, seedWorkflow } from './seeds'

const publish = async (app: Pamis, title: string, extra: Json = {}): Promise<Json> =>
  (await app.mcp('feed', { action: 'publish', kind: 'informativo', title, ...extra })).item

const questionOf = (app: Pamis, runId: number): Promise<Json> =>
  until(`a pergunta da execução #${runId}`, async () =>
    ((await app.mcp('feed', { action: 'list', state: 'aguardando' })).items as Json[]).find(
      (item) => item.run_id === runId
    )
  )

const waitStatus = (app: Pamis, runId: number, status: string): Promise<Json> =>
  until(`a execução #${runId} em ${status}`, async () => {
    const run = await getRun(app, runId)
    return run.status === status && run
  })

const bell = (page: Page): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name: /^Feed: / })

const detail = (page: Page): ReturnType<Page['getByRole']> =>
  page.getByRole('dialog', { name: 'Item do Feed' })

const navItem = (page: Page, label: string): ReturnType<Page['getByRole']> =>
  page.getByRole('menuitem', { name: new RegExp(`^${label}`) })

async function allowedTools(app: Pamis, wfId: number): Promise<Json[]> {
  const { workflows } = await app.mcp('list_workflows', {})
  return ((workflows as Json[]).find((w) => w.id === wfId)?.allowed_tools ?? []) as Json[]
}

test.describe('sino', () => {
  const pamis = setupPamis()

  test('UI-FEED-01 sino: contagem, cor de aviso e rótulo acessível', async () => {
    const { page } = pamis
    await expect(bell(page)).toHaveAccessibleName('Feed: Nenhum não lido')
    for (const title of ['Aviso 1', 'Aviso 2', 'Aviso 3']) await publish(pamis, title)
    const agent = await seedAgent(pamis)
    void agent
    const run = await runWorkflow(pamis, await seedWorkflow(pamis, 'Pergunta', askGraph()))
    await questionOf(pamis, run)
    await expect(bell(page)).toHaveAccessibleName('Feed: 4 não lidos, 1 precisa de você')
    await publish(pamis, 'Aviso 4')
    await expect(bell(page)).toHaveAccessibleName('Feed: 5 não lidos, 1 precisa de você')

    await bell(page).click()
    const panel = page.getByRole('dialog', { name: 'Feed' })
    await expect(panel).toBeVisible()
    const lists = panel.getByRole('list')
    await expect(lists.first()).toHaveAccessibleName('Precisam de você')
    await expect(lists.first()).toContainText('Publicar agora?')
  })
})

test.describe('respostas', () => {
  const pamis = setupPamis()
  let agent = 0
  let seq = 0
  const name = (base: string): string => `${base} ${++seq}`
  const permGraph = (prompt: string): Json =>
    line({ type: 'agente', agent_id: agent, title: 'Testar', prompt })

  test.beforeAll(async () => {
    agent = await seedAgent(pamis)
  })

  test.afterEach(async () => {
    const { runs } = await pamis.mcp('workflow_runs', { action: 'list', limit: 50 })
    for (const run of runs as Json[])
      if (['fila', 'rodando', 'pausada', 'aguardando'].includes(run.status))
        await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run.id })
  })

  test('UI-FEED-03 [A11Y-07] responder confirmar pelo Feed retoma a execução', async () => {
    const wf = name('Pergunta')
    const run = await runWorkflow(pamis, await seedWorkflow(pamis, wf, askGraph()))
    await questionOf(pamis, run)
    const { page } = pamis
    await expect(navItem(page, 'Workflows')).toHaveAccessibleName(/1 execução aguardando/)
    await expect(navItem(page, 'Feed')).toHaveAccessibleName(/1 precisa de você/)

    await pamis.goto('/feed', 'Feed')
    const alert = page.getByRole('alert').filter({ hasText: 'sua resposta' })
    await expect(alert).toContainText('1 pergunta espera sua resposta')
    await alert.getByRole('button', { name: 'Mostrar só elas' }).click()
    await expect(page).toHaveURL(/state=aguardando/)
    await page.getByRole('button', { name: 'Publicar agora?', exact: true }).click()
    const drawer = detail(page)
    await expect(drawer).toContainText('Sua resposta')
    await expect(drawer).toContainText('Contexto')
    await expect(drawer).toContainText(wf)
    await expect(drawer).toContainText(new RegExp(`Execução\\s*#${run}`))
    await expect(drawer).toContainText(/Passo\s*Pergunta/)
    await expect(drawer.getByRole('button', { name: `Abrir execução #${run}` })).toBeVisible()

    await drawer.getByRole('button', { name: 'Confirmar' }).click()
    await expect(page.getByText(`Resposta enviada: a execução #${run} segue.`)).toBeVisible()
    await expect(drawer).toContainText('Respondida')
    await expect(drawer).toContainText(/Você respondeu Confirmado às \d\d:\d\d\./)
    await waitStatus(pamis, run, 'ok')
    await expect(navItem(page, 'Workflows')).toHaveAccessibleName('Workflows')
    await expect(navItem(page, 'Feed')).not.toHaveAccessibleName(/precisa de você/)
  })

  test('UI-FEED-05 permissão pelo Feed com "Sempre permitir"', async () => {
    const wfId = await seedWorkflow(pamis, name('Permissão'), permGraph('PERMISSAO'), {
      permission_mode: 'restrito'
    })
    const run = await runWorkflow(pamis, wfId)
    const item = await questionOf(pamis, run)
    const { page } = pamis
    await pamis.goto(`/feed?id=${item.id}`, 'Feed')
    const drawer = detail(page)
    await expect(drawer).toContainText('Bash')
    await expect(drawer).toContainText('npm test')
    await expect(drawer).toContainText('Só o passo que pediu recebe a resposta.')
    const always = drawer.getByRole('checkbox', { name: /^Sempre permitir .+ neste workflow$/ })
    const rule = /^Sempre permitir (.+) neste workflow$/
      .exec(((await drawer.getByText(/^Sempre permitir/).textContent()) ?? '').trim())?.[1]
      .trim()
    await always.check()
    await drawer.getByRole('button', { name: 'Permitir' }).click()
    await expect(drawer).toContainText(/Você respondeu Permitido \(sempre neste workflow\) às/)

    const saved = await allowedTools(pamis, wfId)
    expect(saved.map((t) => t.rule)).toEqual([rule])
    expect(saved[0].origin).toMatchObject({ run_id: run, feed_item_id: item.id })
    await waitStatus(pamis, run, 'ok')

    await pamis.goto(`/workflows/${wfId}`, 'Workflow')
    await page.getByRole('button', { name: 'Opções do workflow' }).first().click()
    const rules = page.getByRole('list', { name: 'Ferramentas permitidas' })
    await expect(rules).toContainText(rule ?? '')
    await rules.getByText('Ver no Feed').click()
    await expect(page).toHaveURL(new RegExp(`#/feed\\?id=${item.id}$`))
  })

  test('UI-FEED-06 comando destrutivo no Feed não oferece "Sempre permitir"', async () => {
    const wfId = await seedWorkflow(pamis, name('Destrutivo'), permGraph('COMANDO_DESTRUTIVO'), {
      permission_mode: 'restrito'
    })
    const run = await runWorkflow(pamis, wfId)
    const item = await questionOf(pamis, run)
    const { page } = pamis
    await pamis.goto('/', 'Tarefas')

    await bell(page).click()
    const panel = page.getByRole('dialog', { name: 'Feed' })
    const entry = panel.getByRole('listitem').filter({ hasText: 'git push --force origin main' })
    await expect(entry).toBeVisible()
    await expect(entry.getByRole('checkbox')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()

    await pamis.goto(`/feed?id=${item.id}`, 'Feed')
    const drawer = detail(page)
    await expect(drawer).toContainText('git push --force origin main')
    await expect(drawer.getByRole('checkbox')).toHaveCount(0)
    await expect(drawer).toContainText('Comando destrutivo pede a sua permissão a cada vez.')
    await drawer.getByRole('button', { name: 'Negar' }).click()
    const done = await waitStatus(pamis, run, 'ok')
    expect(JSON.stringify(done)).toContain('\\"behavior\\":\\"deny\\"')
    expect(await allowedTools(pamis, wfId)).toEqual([])
  })
})

test.describe('apagar', () => {
  const pamis = setupPamis()

  test('UI-FEED-08 pergunta de execução esperando não apaga', async () => {
    await seedAgent(pamis)
    const run = await runWorkflow(pamis, await seedWorkflow(pamis, 'Pergunta', askGraph()))
    const asked = await questionOf(pamis, run)
    await publish(pamis, 'Informativo A')
    await publish(pamis, 'Informativo B')
    await pamis.mcp('feed', { action: 'publish', kind: 'confirmar', title: 'Pergunta solta?' })
    const { page } = pamis

    await pamis.goto(`/feed?id=${asked.id}`, 'Feed')
    const drawer = detail(page)
    await expect(drawer.getByRole('button', { name: 'Apagar' })).toBeDisabled()
    await expect(drawer).toContainText('Responda ou cancele a execução antes de apagar.')
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()

    for (const title of ['Publicar agora?', 'Informativo A', 'Informativo B', 'Pergunta solta?'])
      await page
        .getByRole('row', { name: new RegExp(title.replace('?', '\\?')) })
        .getByRole('checkbox')
        .check()
    await page.getByRole('button', { name: 'Apagar', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: 'Apagar 3 itens do Feed?' })
    await expect(confirm).toContainText('1 pergunta esperando resposta fica no Feed')
    await confirm.getByRole('button', { name: 'Apagar' }).click()
    await expect(
      page.getByText(
        '3 itens apagados. 1 pergunta esperando resposta ficou: responda ou cancele a execução.'
      )
    ).toBeVisible()
    const { items } = await pamis.mcp('feed', { action: 'list' })
    expect((items as Json[]).map((i) => i.id)).toEqual([asked.id])
    await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run })
  })
})

test.describe('painel', () => {
  const pamis = setupPamis()

  test('UI-FEED-02 painel: abas, vazio e "Marcar todas como lidas"', async () => {
    const { page } = pamis
    await bell(page).click()
    const panel = page.getByRole('dialog', { name: 'Feed' })
    await expect(panel).toContainText('O Feed está vazio.')
    await expect(panel).toContainText('Lidos e respondidos somem em 30 dias')
    await panel
      .getByRole('radio', { name: /^Precisam de você/ })
      .locator('xpath=..')
      .click()
    await expect(panel).toContainText('Nenhuma pergunta esperando você.')
    await page.keyboard.press('Escape')

    await seedAgent(pamis)
    for (const title of ['Aviso 1', 'Aviso 2']) await publish(pamis, title)
    const run = await runWorkflow(pamis, await seedWorkflow(pamis, 'Pergunta', askGraph()))
    await questionOf(pamis, run)
    const counts = await pamis.mcp('feed', { action: 'counts' })
    await bell(page).click()
    await expect(
      panel.getByRole('radio', { name: new RegExp(`^Não lidos\\s*${counts.unread}$`) })
    ).toBeAttached()
    await expect(
      panel.getByRole('radio', { name: new RegExp(`^Precisam de você\\s*${counts.pending}$`) })
    ).toBeAttached()
    await panel
      .getByRole('radio', { name: /^Todos/ })
      .locator('xpath=..')
      .click()
    await expect(panel.getByRole('listitem')).toHaveCount(counts.total)

    await panel.getByRole('button', { name: 'Marcar todas como lidas' }).click()
    await panel
      .getByRole('radio', { name: /^Não lidos/ })
      .locator('xpath=..')
      .click()
    await expect(panel).toContainText('Tudo lido.')
    await expect(panel.getByRole('button', { name: 'Marcar todas como lidas' })).toBeDisabled()
    await panel
      .getByRole('radio', { name: /^Precisam de você/ })
      .locator('xpath=..')
      .click()
    await expect(panel.getByRole('listitem').filter({ hasText: 'Publicar agora?' })).toBeVisible()
    await panel.getByRole('button', { name: 'Abrir o Feed' }).click()
    await expect(page).toHaveURL(/#\/feed\?state=aguardando$/)
    await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run })
  })
})

test.describe('detalhe', () => {
  const pamis = setupPamis()
  let agent = 0
  let seq = 0
  const name = (base: string): string => `${base} ${++seq}`

  test.beforeAll(async () => {
    agent = await seedAgent(pamis)
  })

  test.afterEach(async () => {
    const { runs } = await pamis.mcp('workflow_runs', { action: 'list', limit: 50 })
    for (const run of runs as Json[])
      if (['fila', 'rodando', 'pausada', 'aguardando'].includes(run.status))
        await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run.id })
  })

  test('UI-FEED-04 responder texto pelo painel do sino', async () => {
    const graph = line(
      { type: 'pergunta', ask: 'texto', prompt: 'Qual o título?' },
      { type: 'agente', agent_id: agent, title: 'Revisar', prompt: '{{anterior}}' }
    )
    const run = await runWorkflow(pamis, await seedWorkflow(pamis, name('Texto'), graph))
    await questionOf(pamis, run)
    const { page } = pamis
    await pamis.goto('/', 'Tarefas')
    await bell(page).click()
    const panel = page.getByRole('dialog', { name: 'Feed' })
    const pending = panel.getByRole('list', { name: 'Precisam de você' })
    const field = pending.getByRole('textbox', { name: 'Responder: Qual o título?' })
    await expect(pending.getByRole('button', { name: 'Responder' })).toBeDisabled()
    await field.fill('Relatório de julho')
    await pending.getByRole('button', { name: 'Responder' }).click()
    await expect(panel.getByRole('list', { name: 'Precisam de você' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    const done = await waitStatus(pamis, run, 'ok')
    expect(JSON.stringify(done)).toContain('ECO: Relatório de julho')
  })

  test('UI-FEED-07 "Abrir no Feed" da execução abre o item certo', async () => {
    const run = await runWorkflow(pamis, await seedWorkflow(pamis, name('Pergunta'), askGraph()))
    const item = await questionOf(pamis, run)
    const { page } = pamis
    await pamis.goto(`/workflows/runs/${run}`)
    await expect(page.getByText(`Execução #${run}`, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Abrir no Feed' }).click()
    await expect(page).toHaveURL(new RegExp(`#/feed\\?state=aguardando&id=${item.id}$`))
    await expect(detail(page)).toContainText('Publicar agora?')
    await expect(page.getByRole('combobox', { name: 'Status' })).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Publicar agora?', exact: true })
    ).toHaveAttribute('aria-current', 'true')
    await detail(page).getByRole('button', { name: 'Fechar' }).click()
    await expect(detail(page)).toBeHidden()
    await expect(
      page.getByRole('button', { name: 'Publicar agora?', exact: true })
    ).not.toHaveAttribute('aria-current', 'true')
    await pamis.goto('/feed?id=999999', 'Feed')
    await expect(detail(page)).toContainText('Este item não existe mais.')
  })

  test('[WF-18] UI-FEED-09 pergunta com run_id de execução já encerrada não fica presa', async () => {
    const run = await runWorkflow(
      pamis,
      await seedWorkflow(
        pamis,
        name('Eco'),
        line({ type: 'agente', agent_id: agent, prompt: 'oi' })
      )
    )
    await waitStatus(pamis, run, 'ok')
    const item = await pamis.mcp('feed', {
      action: 'publish',
      kind: 'confirmar',
      title: 'Pergunta tardia?',
      run_id: run
    })
    const { page } = pamis
    await pamis.goto(`/feed?id=${item.item.id}`, 'Feed')
    const drawer = detail(page)
    await expect(drawer).toContainText('Pergunta tardia?')
    await expect(drawer.getByRole('button', { name: 'Apagar' })).toBeEnabled()
  })

  test('UI-FEED-10 cancelar a execução expira a pergunta', async () => {
    const run = await runWorkflow(pamis, await seedWorkflow(pamis, name('Pergunta'), askGraph()))
    const item = await questionOf(pamis, run)
    const { page } = pamis
    await pamis.goto(`/feed?id=${item.id}`, 'Feed')
    const drawer = detail(page)
    await expect(drawer.getByRole('button', { name: 'Apagar' })).toBeDisabled()
    await expect(navItem(page, 'Feed')).toHaveAccessibleName(/1 precisa de você/)
    await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run })
    await expect(drawer).toContainText('Expirada')
    await expect(drawer).toContainText('Expirou sem resposta.')
    await expect(drawer.getByRole('button', { name: 'Confirmar' })).toHaveCount(0)
    await expect(drawer.getByRole('button', { name: 'Apagar' })).toBeEnabled()
    await expect(navItem(page, 'Feed')).not.toHaveAccessibleName(/precisa de você/)
  })

  test('UI-FEED-12 marcar lido, não lido e clicar leva ao destino', async () => {
    const task = await pamis.mcp('create_task', { name: 'Tarefa E2E', status: 'proximas' })
    const taskId = (task.task?.id ?? task.id) as number
    await publish(pamis, 'Aviso da tarefa', { task_id: taskId })
    await publish(pamis, 'Aviso solto')
    const { page } = pamis
    await pamis.goto('/', 'Tarefas')
    await bell(page).click()
    const panel = page.getByRole('dialog', { name: 'Feed' })
    await panel.getByRole('button', { name: 'Não lido: Aviso da tarefa' }).click()
    await expect(page).toHaveURL(new RegExp(`#/task/${taskId}$`))
    const read = async (title: string): Promise<boolean> =>
      !!((await pamis.mcp('feed', { action: 'list', search: title })).items as Json[])[0]?.read_at
    await until('o aviso da tarefa lido', () => read('Aviso da tarefa'))

    const before = await pamis.mcp('feed', { action: 'counts' })
    await bell(page).click()
    await panel
      .getByRole('listitem')
      .filter({ hasText: 'Aviso da tarefa' })
      .getByRole('button', { name: 'Marcar como não lido' })
      .click()
    await expect(bell(page)).toHaveAccessibleName(new RegExp(`Feed: ${before.unread + 1} não lido`))
    await panel.getByRole('button', { name: 'Não lido: Aviso solto' }).click()
    await expect(panel).toBeVisible()
    await until('o aviso solto lido', () => read('Aviso solto'))
    await page.keyboard.press('Escape')
  })

  test('UI-FEED-14 falha na primeira leitura tem "Tentar de novo"', async () => {
    const item = await publish(pamis, 'Fora da página')
    for (let i = 0; i < 100; i++) await publish(pamis, `Recente ${i}`)
    const { page } = pamis
    await pamis.goto('/', 'Tarefas')
    await page.reload()
    await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible()
    await pamis.failIpc('feed:list')
    try {
      await bell(page).click()
      const panel = page.getByRole('dialog', { name: 'Feed' })
      await expect(panel).toContainText('Não deu para carregar o Feed.')
      await page.keyboard.press('Escape')
      await pamis.goto('/feed', 'Feed')
      await expect(page.getByText('Não deu para carregar o Feed.')).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible()
    } finally {
      await pamis.restoreIpc('feed:list')
    }
    await page.getByRole('button', { name: 'Tentar de novo' }).click()
    await expect(page.getByRole('button', { name: 'Recente 99', exact: true })).toBeVisible()

    await pamis.goto('/', 'Tarefas')
    await pamis.failIpc('feed:get')
    try {
      await pamis.goto(`/feed?id=${item.id}`, 'Feed')
      await expect(detail(page)).toContainText('Não deu para carregar o item')
    } finally {
      await pamis.restoreIpc('feed:get')
    }
    await detail(page).getByRole('button', { name: 'Tentar de novo' }).click()
    await expect(detail(page)).toContainText('Fora da página')
  })
})

test.describe('tela', () => {
  const pamis = setupPamis()

  const pick = async (page: Page, filter: string, steps: number): Promise<void> => {
    await page.getByRole('combobox', { name: filter }).focus()
    for (let i = 0; i <= steps; i++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
  }

  test('UI-FEED-11 tela: busca, origem, status na URL e páginas', async () => {
    const agent = await seedAgent(pamis)
    const run = await runWorkflow(
      pamis,
      await seedWorkflow(pamis, 'Eco', line({ type: 'agente', agent_id: agent, prompt: 'oi' }))
    )
    await waitStatus(pamis, run, 'ok')
    const ids: number[] = []
    for (let i = 0; i < 128; i++) ids.push((await publish(pamis, `Aviso ${i}`)).id)
    await publish(pamis, 'Relatório especial')
    await pamis.mcp('feed', { action: 'mark', ids: ids.slice(0, 10), read: true })
    const total = (await pamis.mcp('feed', { action: 'counts' })).total
    expect(total).toBe(130)

    const { page } = pamis
    await pamis.goto('/feed', 'Feed')
    const titles = page.getByRole('cell').getByRole('button')
    await expect(page.getByText('1–100', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Mais antigos' }).click()
    await expect(page.getByText('101–130', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Mais recentes' }).click()
    await expect(page.getByText('1–100', { exact: true })).toBeVisible()

    await page.getByRole('textbox', { name: 'Buscar no Feed' }).fill('especial')
    await expect(titles).toHaveText(['Relatório especial'])
    await page.getByRole('textbox', { name: 'Buscar no Feed' }).fill('')
    await page.getByRole('button', { name: 'Mais antigos' }).click()
    await pick(page, 'Origem', 5)
    await expect(page.getByText('1–100', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Eco terminou', exact: true })).toHaveCount(0)

    await pick(page, 'Status', 1)
    await expect(page).toHaveURL(/state=nao_lido/)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Feed' })).toBeVisible()
    await expect(page).toHaveURL(/state=nao_lido/)
    await expect(page.getByRole('button', { name: 'Aviso 0', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Aviso 127', exact: true })).toBeVisible()

    await page.getByRole('textbox', { name: 'Buscar no Feed' }).fill('zzzz-nada')
    await expect(page.getByText('Nenhum item com esses filtros.')).toBeVisible()
    await page.getByRole('button', { name: 'Limpar filtros' }).click()
    await expect(page.getByText('1–100', { exact: true })).toBeVisible()

    await pamis.goto('/feed?state=qualquercoisa', 'Feed')
    await expect(
      page.getByRole('combobox', { name: 'Status' }).locator('xpath=../..')
    ).toContainText('Qualquer status')
  })

  test('UI-FEED-13 Feed só com teclado', async () => {
    const run = await runWorkflow(pamis, await seedWorkflow(pamis, 'Pergunta', askGraph()))
    await questionOf(pamis, run)
    const { page } = pamis
    await pamis.goto('/', 'Tarefas')
    await bell(page).focus()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Feed' })
    await expect(panel).toBeVisible()
    await expect
      .poll(() =>
        panel.evaluate((el) => {
          const active = document.activeElement
          return !!active && (el.contains(active) || active.contains(el))
        })
      )
      .toBe(true)
    await expect(
      panel.getByRole('list', { name: 'Precisam de você' }).getByRole('listitem')
    ).toHaveCount(1)
    const confirm = panel.getByRole('button', { name: 'Confirmar' })
    for (let i = 0; i < 30; i++) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break
      await page.keyboard.press('Tab')
    }
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Enter')
    await waitStatus(pamis, run, 'ok')
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(bell(page)).toBeFocused()
  })
})

test.describe('texto longo', () => {
  const pamis = setupPamis()

  const overflow = (root: ReturnType<Page['getByRole']>): Promise<string[]> =>
    root.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return [...el.querySelectorAll('*')]
        .filter((child) => {
          const r = child.getBoundingClientRect()
          return r.width > 0 && r.right > box.right + 1
        })
        .map((child) => `${child.tagName}.${child.className}`)
    })

  test('UI-FEED-15 texto longo não vaza do painel nem do detalhe', async () => {
    const agent = await seedAgent(pamis)
    const longTitle = 'T'.repeat(200)
    const longCommand = `echo ${'x'.repeat(400)}`
    const item = await publish(pamis, longTitle)
    const run = await runWorkflow(
      pamis,
      await seedWorkflow(
        pamis,
        'Comando longo',
        line({
          type: 'agente',
          agent_id: agent,
          title: 'Testar',
          prompt: `PERMISSAO_CMD ${longCommand}`
        }),
        { permission_mode: 'restrito' }
      )
    )
    const asked = await questionOf(pamis, run)
    const { page } = pamis

    await bell(page).click()
    const panel = page.getByRole('dialog', { name: 'Feed' })
    await expect(panel).toContainText(longCommand)
    expect(await overflow(panel)).toEqual([])
    await page.keyboard.press('Escape')

    for (const id of [item.id, asked.id]) {
      await pamis.goto(`/feed?id=${id}`, 'Feed')
      await expect(detail(page)).toBeVisible()
      expect(await overflow(detail(page))).toEqual([])
    }
    await expect(detail(page)).toContainText(longCommand)

    await pamis.goto(`/workflows/runs/${run}`)
    const alert = page.getByRole('alert').filter({ hasText: 'Aguardando sua resposta desde' })
    await expect(alert).toContainText(longCommand)
    expect(await overflow(alert)).toEqual([])
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run })
  })
})
