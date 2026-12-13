import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { setupPamis, until } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis()

const notesOf = async (taskId: number): Promise<string> =>
  ((await pamis.mcp('read_notes', { task_id: taskId })).markdown as string | null) ?? ''

const savedWith = (taskId: number, text: string): Promise<string> =>
  until(`a nota com "${text}"`, async () => {
    const md = await notesOf(taskId)
    return md.includes(text) && md
  })

const mentionList = (): Locator =>
  pamis.page.getByRole('listbox', { name: 'Mencionar tarefa, página, projeto ou contexto' })

const projectId = (name: string): number =>
  pamis.sql('SELECT id FROM projects WHERE name = ?', name)[0].id as number

async function openNotes(taskId: number): Promise<Locator> {
  await pamis.goto(`/task/${taskId}`, 'Tarefa')
  const editor = pamis.page.getByRole('textbox', { name: 'Notas' })
  await expect(editor).toHaveAttribute('contenteditable', 'true')
  await editor.click()
  await expect(editor).toBeFocused()
  await pamis.page.keyboard.press('Control+End')
  return editor
}

test.describe('menção @ nas notas', () => {
  test('[UI-603] @ busca tarefas e projetos em grupos; ↑↓ escolhe com volta e Enter grava o chip', async () => {
    const { page } = pamis
    await pamis.mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Fatura anual'
    })
    const march = await createTask(pamis, 'Fatura de março')
    const april = await createTask(pamis, 'Fatura de abril')
    const id = await createTask(pamis, 'Fechar o mês')
    const editor = await openNotes(id)

    await page.keyboard.type('Conferir @Fatura')
    const list = mentionList()
    await expect(list.getByRole('group', { name: 'Tarefas' }).getByRole('option')).toHaveCount(2)
    const options = list.getByRole('option')
    await expect(options.last()).toContainText('Fatura anual')
    await expect(options.first()).toHaveAttribute('aria-selected', 'true')

    await page.keyboard.press('ArrowUp')
    await expect(options.last()).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    const chosen = (await options.nth(1).locator('.ct-mention-title').textContent()) ?? ''
    expect(['Fatura de março', 'Fatura de abril']).toContain(chosen)

    await page.keyboard.press('Enter')
    await expect(list).toBeHidden()
    await expect(editor.locator('.mention')).toHaveText(`@${chosen}`)
    const md = await savedWith(id, '(task:')
    expect(md).toContain(`@[${chosen}](task:${chosen === 'Fatura de março' ? march : april})`)
  })

  test('[UI-605] grupo com mais de 5 mostra "Mais N resultados", que abre o grupo inteiro; clique insere', async () => {
    const { page } = pamis
    for (let n = 1; n <= 7; n++) await createTask(pamis, `Etiqueta lote ${n}`)
    const id = await createTask(pamis, 'Imprimir etiquetas')
    const editor = await openNotes(id)

    await page.keyboard.type('@lote')
    const tasks = mentionList().getByRole('group', { name: 'Tarefas' })
    await expect(tasks.getByRole('option', { name: /Etiqueta lote/ })).toHaveCount(5)
    const more = tasks.getByRole('option', { name: 'Mais 2 resultados' })
    await expect(more).toBeVisible()

    await page.keyboard.press('ArrowUp')
    await expect(more).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(tasks.getByRole('option', { name: /Etiqueta lote/ })).toHaveCount(7)
    await expect(more).toBeHidden()

    const last = tasks.getByRole('option').last()
    const label = (await last.locator('.ct-mention-title').textContent()) ?? ''
    await last.click()
    await expect(mentionList()).toBeHidden()
    await expect(editor.locator('.mention')).toHaveText(`@${label}`)
  })

  test('busca sem resultado avisa; depois de um espaço o menu some e não volta no mesmo @', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Pesquisar fornecedores')
    await openNotes(id)

    await page.keyboard.type('Falar com @Xyzzy')
    await expect(page.getByText('Nada encontrado para “Xyzzy”')).toBeVisible()
    await page.keyboard.type(' amanhã')
    await expect(page.getByText(/Nada encontrado/)).toBeHidden()
    await expect(mentionList()).toBeHidden()

    const md = await savedWith(id, 'amanhã')
    expect(md).toContain('Falar com @Xyzzy amanhã')
  })

  test('clicar no chip grava o que foi digitado e abre a tarefa, o projeto ou a página', async () => {
    const { page } = pamis
    const target = await createTask(pamis, 'Contrato do fornecedor')
    await pamis.mcp('manage_structure', { entity: 'project', action: 'create', name: 'Compras' })
    const project = projectId('Compras')
    const notebook = await pamis.mcp('manage_notebooks', {
      entity: 'notebook',
      action: 'create',
      name: 'Reuniões'
    })
    const section = await pamis.mcp('manage_notebooks', {
      entity: 'section',
      action: 'create',
      notebook_id: notebook.created,
      name: 'Kickoff'
    })
    const page_ = await pamis.mcp('create_page', {
      section_id: section.created,
      title: 'Ata de kickoff'
    })
    const id = await createTask(pamis, 'Índice de referências')
    await pamis.mcp('write_notes', {
      task_id: id,
      markdown: `Ver @[Contrato do fornecedor](task:${target}), @[Compras](project:${project}) e @[Ata de kickoff](page:${page_.page_id})`
    })

    const editor = await openNotes(id)
    await page.keyboard.type(' revisado')
    await editor.locator('.mention', { hasText: 'Contrato do fornecedor' }).click()
    await expect(page).toHaveURL(new RegExp(`#/task/${target}$`))
    expect(await notesOf(id)).toContain('revisado')

    await pamis.goto(`/task/${id}`, 'Tarefa')
    await editor.locator('.mention', { hasText: 'Compras' }).click()
    await expect(page).toHaveURL(new RegExp(`#/project/${project}$`))

    await pamis.goto(`/task/${id}`, 'Tarefa')
    await editor.locator('.mention', { hasText: 'Ata de kickoff' }).click()
    // a tela consome o ?page= ao abrir a página, então o estado final é a página aberta
    await expect(page.getByRole('textbox', { name: 'Título da página' })).toHaveValue(
      'Ata de kickoff'
    )
    await expect(page).toHaveURL(/#\/notebooks$/)
  })
})

test.describe('modo foco', () => {
  const overlay = (name: string): Locator =>
    pamis.page.getByRole('dialog', { name: `Modo foco: ${name}` })

  test('[UI-401] com o menu @ aberto, Esc fecha só o menu; o Esc seguinte, com o cursor nas notas, sai do modo foco', async () => {
    const { page } = pamis
    await createTask(pamis, 'Relatório trimestral')
    const id = await createTask(pamis, 'Rascunho para a diretoria')
    await pamis.goto(`/task/${id}`, 'Tarefa')

    await page.getByRole('button', { name: 'Modo foco' }).click()
    const focus = overlay('Rascunho para a diretoria')
    await expect(focus).toBeFocused()
    await focus.getByRole('textbox', { name: 'Notas' }).click()
    await page.keyboard.type('@Relatório')
    await expect(mentionList()).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(mentionList()).toBeHidden()
    await expect(focus).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(focus).toBeHidden()
    const md = await savedWith(id, '@Relatório')
    expect(md).not.toContain('(task:')
  })

  test('[UI-402] Tab fica preso na camada, o texto não se perde e, ao sair, o foco volta ao botão Modo foco', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Escrever proposta')
    await pamis.goto(`/task/${id}`, 'Tarefa')
    await page.getByRole('button', { name: 'Modo foco' }).click()
    const focus = overlay('Escrever proposta')
    await expect(focus).toBeFocused()

    for (let i = 0; i < 14; i++) {
      await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab')
      expect(await focus.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    }

    await focus.getByRole('textbox', { name: 'Notas' }).click()
    await page.keyboard.type('Escopo fechado com o cliente')
    await focus.getByText('Desenho', { exact: true }).click()
    await expect(focus.getByRole('radio', { name: /Retângulo/ })).toBeVisible()
    await focus.getByText('Notas', { exact: true }).click()
    await expect(focus.getByRole('textbox', { name: 'Notas' })).toContainText('Escopo fechado')

    await focus.getByRole('button', { name: 'Sair do modo foco' }).click()
    await expect(focus).toBeHidden()
    await expect(page.getByRole('button', { name: 'Modo foco' })).toBeFocused()
    await expect(page.getByRole('textbox', { name: 'Notas' })).toContainText(
      'Escopo fechado com o cliente'
    )
    await savedWith(id, 'Escopo fechado com o cliente')
  })

  test('trocar de tarefa sai do modo foco e volta para a aba Notas', async () => {
    const { page } = pamis
    const first = await createTask(pamis, 'Mapa do fluxo de caixa')
    const second = await createTask(pamis, 'Orçamento do trimestre')
    await pamis.goto(`/task/${first}`, 'Tarefa')
    await page.getByRole('button', { name: 'Modo foco' }).click()
    const focus = overlay('Mapa do fluxo de caixa')
    await focus.getByText('Desenho', { exact: true }).click()
    await expect(focus.getByRole('radio', { name: /Retângulo/ })).toBeVisible()

    await pamis.goto(`/task/${second}`)
    await expect(page.getByRole('dialog', { name: /^Modo foco/ })).toBeHidden()
    await expect(page.getByRole('tab', { name: 'Notas' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('textbox', { name: 'Notas' })).toBeVisible()
  })
})

test.describe('página da tarefa', () => {
  test('tarefa que não existe mostra o aviso e Voltar leva às Tarefas', async () => {
    const { page } = pamis
    await pamis.goto('/task/987654')
    await expect(page.getByText('Tarefa não encontrada')).toBeVisible()
    await page.getByRole('button', { name: 'Voltar para Tarefas' }).click()
    await expect(page).toHaveURL(/#\/$/)
  })

  test('o texto salvo continua no editor quando a largura move a área de trabalho para as abas', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Pauta da retrospectiva')
    await pamis.mcp('write_notes', { task_id: id, markdown: 'Pontos fortes' })
    await openNotes(id)
    await page.keyboard.type(' e pontos a melhorar')
    await savedWith(id, 'pontos a melhorar')

    try {
      await pamis.setSize(700, 900)
      await expect(page.getByRole('tab', { name: 'Tempo' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Painel' })).toBeHidden()
      const editor = page.getByRole('textbox', { name: 'Notas' })
      await expect(editor).toContainText('Pontos fortes e pontos a melhorar')

      await page.getByRole('tab', { name: 'Relações' }).click()
      await expect(editor).toBeHidden()
      await page.getByRole('tab', { name: 'Notas' }).click()
      await expect(editor).toContainText('Pontos fortes e pontos a melhorar')
    } finally {
      await pamis.setSize(1440, 900)
    }
    await expect(page.getByRole('textbox', { name: 'Notas' })).toContainText(
      'Pontos fortes e pontos a melhorar'
    )
  })

  test('o botão Painel esconde e mostra o inspetor ao lado e, em largura média, abre a gaveta', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Revisar contrato de aluguel')
    await pamis.goto(`/task/${id}`, 'Tarefa')
    const toggle = page.getByRole('button', { name: 'Painel' })
    const timeTab = page.getByRole('tab', { name: 'Tempo' })

    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(timeTab).toBeVisible()
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(timeTab).toBeHidden()
    await toggle.click()
    await expect(timeTab).toBeVisible()

    try {
      await pamis.setSize(1000, 900)
      await expect(timeTab).toBeHidden()
      await toggle.click()
      const drawer = page.locator('.ant-drawer').filter({ hasText: 'Revisar contrato de aluguel' })
      await expect(drawer.getByRole('tab', { name: 'Tempo' })).toBeVisible()
    } finally {
      await page.keyboard.press('Escape')
      await pamis.setSize(1440, 900)
    }
  })

  test('Salvar em arquivo local grava o .md escolhido e o reescreve a cada save da nota', async () => {
    const { page } = pamis
    const file = join(pamis.dir, 'proposta-comercial.md')
    await pamis.app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never
    }, file)
    const id = await createTask(pamis, 'Proposta comercial')
    await pamis.mcp('write_notes', { task_id: id, markdown: 'Valor: R$ 12 mil' })
    await openNotes(id)

    await page.getByRole('button', { name: 'Salvar em arquivo local' }).click()
    await expect(page.getByText('Nota salva localmente')).toBeVisible()
    expect(readFileSync(file, 'utf8')).toContain('Valor: R$ 12 mil')
    expect(pamis.sql('SELECT local_export_path FROM tasks WHERE id = ?', id)).toEqual([
      { local_export_path: file }
    ])

    await page.getByRole('textbox', { name: 'Notas' }).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(' à vista')
    await until(
      'o arquivo reexportado',
      async () => existsSync(file) && readFileSync(file, 'utf8').includes('à vista')
    )
  })

  test('Salvar e sincronizar sem o Notion configurado grava a nota e mostra o erro', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Checklist de viagem')
    await openNotes(id)
    await page.keyboard.type('Passaporte')

    await page.getByRole('button', { name: 'Salvar e sincronizar com o Notion' }).click()
    await expect(page.locator('.ant-message-error')).toBeVisible()
    await expect(page.getByText('Notas sincronizadas com o Notion')).toBeHidden()
    expect(await notesOf(id)).toContain('Passaporte')
  })
})

test.describe('formatação nas notas', () => {
  const slashMenu = (): Locator => pamis.page.locator('[data-suggestion-popup]')

  test('/ lista os 11 comandos, filtra pelo texto e Enter aplica o escolhido', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Roteiro da apresentação')
    const editor = await openNotes(id)

    await page.keyboard.type('/')
    await expect(slashMenu().getByRole('button')).toHaveCount(11)
    await page.keyboard.type('títu')
    await expect(slashMenu().getByRole('button')).toHaveText(['Título 1', 'Título 2', 'Título 3'])
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(slashMenu()).toHaveCount(0)
    await page.keyboard.type('Abertura')
    await expect(editor.locator('h2')).toHaveText('Abertura')

    await page.keyboard.press('Enter')
    await page.keyboard.type('/xyz')
    await expect(slashMenu().getByText('Nenhum comando')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(slashMenu()).toHaveCount(0)

    const md = await savedWith(id, 'Abertura')
    expect(md).toContain('## Abertura')
  })

  test('tabela: inserir pelo /, adicionar linha e excluir pelo menu do botão direito', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Comparar orçamentos')
    const editor = await openNotes(id)

    await page.keyboard.type('/tabela')
    await page.keyboard.press('Enter')
    await expect(editor.locator('table tr')).toHaveCount(3)
    await page.keyboard.type('Fornecedor')

    await editor.locator('table td').first().click({ button: 'right' })
    await page.getByRole('button', { name: 'Adicionar linha depois' }).click()
    await expect(editor.locator('table tr')).toHaveCount(4)
    await savedWith(id, '| Fornecedor')

    await editor.locator('table td').first().click({ button: 'right' })
    await page.getByRole('button', { name: 'Excluir tabela' }).click()
    await expect(editor.locator('table')).toHaveCount(0)

    await editor.locator('p').last().click({ button: 'right' })
    await page.getByRole('button', { name: 'Inserir tabela' }).click()
    await expect(editor.locator('table tr')).toHaveCount(3)
    await until('a nota com a tabela nova, sem o texto da antiga', async () => {
      const md = await notesOf(id)
      return md.includes('|') && !md.includes('Fornecedor')
    })
  })

  test('[UI-604] selecionar texto mostra a barra flutuante; Negrito marca e grava a seleção', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Aviso aos clientes')
    await pamis.mcp('write_notes', { task_id: id, markdown: 'Prazo final amanhã' })
    await pamis.goto(`/task/${id}`, 'Tarefa')
    await page.getByRole('textbox', { name: 'Notas' }).getByText('Prazo final amanhã').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    const bold = page.getByRole('button', { name: 'Negrito' })
    await expect(bold).toHaveAttribute('aria-pressed', 'false')
    await bold.click()
    await expect(bold).toHaveAttribute('aria-pressed', 'true')
    expect(await savedWith(id, '**')).toContain('**Prazo final amanhã**')
  })
})
