import { existsSync, readFileSync, statSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { setupPamis, until } from './app'
import {
  confirmed,
  createTask,
  drawingElements,
  drawingPng,
  noteAssetFiles,
  rawTool,
  rect,
  type PreloadApi
} from './mcp-extra'

const pamis = setupPamis()
const AGENT_TEXT = 'Adiar a migração do banco para a sprint 49.'

const notesOf = async (taskId: number): Promise<string> =>
  (await pamis.mcp('read_notes', { task_id: taskId })).markdown as string

async function openTask(taskId: number, visibleText: string): Promise<void> {
  await pamis.goto(`/task/${taskId}`, 'Tarefa')
  await expect(pamis.page.getByText(visibleText, { exact: true })).toBeVisible()
}

async function sprintTask(name: string): Promise<number> {
  const id = await createTask(pamis, name)
  await pamis.mcp('write_notes', {
    task_id: id,
    markdown: '## Pauta\n- Revisar backlog\n\n## Decisões\nA definir.'
  })
  return id
}

test('E2E-NOT-02 [APP-01] [CORE-01] sem edição pendente, o editor mostra o que o agente gravou e a tecla seguinte não o apaga', async () => {
  const { page } = pamis
  const id = await sprintTask('Planejar sprint 48')
  await openTask(id, 'Revisar backlog')

  await pamis.mcp('write_notes', {
    task_id: id,
    mode: 'section',
    heading: 'Decisões',
    markdown: AGENT_TEXT
  })
  await expect.soft(page.getByText(AGENT_TEXT)).toBeVisible()

  await page.getByText('Revisar backlog', { exact: true }).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' ok')
  const saved = await until('a nota com a tecla do usuário', async () => {
    const md = await notesOf(id)
    return md.includes('ok') && md
  })
  expect(saved).toContain(AGENT_TEXT)
})

test('E2E-NOT-02 [APP-01] [CORE-01] com edição pendente, a escrita do agente não é sobrescrita e a tela pergunta o que fazer', async () => {
  const { page } = pamis
  const id = await sprintTask('Planejar sprint 49')
  await openTask(id, 'Revisar backlog')

  // Segura o save do editor: a edição local fica pendente quando o agente grava.
  await pamis.failIpc('task:updateNotes')
  try {
    await page.getByText('Revisar backlog', { exact: true }).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(' rascunho')
    await pamis.mcp('write_notes', {
      task_id: id,
      mode: 'section',
      heading: 'Decisões',
      markdown: AGENT_TEXT
    })
    await expect(page.getByText(/mudou fora daqui/i)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Recarregar' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Manter as minhas' })).toBeVisible()
  } finally {
    await pamis.restoreIpc('task:updateNotes')
  }
  expect(await notesOf(id)).toContain(AGENT_TEXT)
  await page.getByRole('button', { name: 'Recarregar' }).click()
})

async function openDrawing(taskId: number): Promise<{ x: number; y: number }> {
  const { page } = pamis
  await pamis.goto(`/task/${taskId}`, 'Tarefa')
  await page.getByRole('tab', { name: 'Desenho' }).click()
  const tool = page.getByRole('radio', { name: /Retângulo/ })
  await expect(tool).toBeVisible()
  const box = await tool.boundingBox()
  if (!box) throw new Error('ferramenta Retângulo sem posição')
  return { x: box.x, y: box.y + 260 }
}

test('E2E-NOT-05 [CORE-01] aba Desenho aberta: o traço do usuário não apaga o que o agente desenhou', async () => {
  const { page } = pamis
  const id = await createTask(pamis, 'Desenhar arquitetura do sync')
  await pamis.mcp('write_drawing', { task_id: id, elements: [rect('App')] })
  const origin = await openDrawing(id)

  await pamis.mcp('write_drawing', { task_id: id, elements: [rect('Cache', 320, 0)] })
  const agentIds = new Set(drawingElements(pamis, id).map((e) => e.id as string))
  expect(drawingElements(pamis, id).some((e) => e.text === 'Cache')).toBe(true)

  await page.mouse.click(origin.x, origin.y + 200)
  await page.keyboard.press('r')
  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down()
  await page.mouse.move(origin.x + 140, origin.y + 80, { steps: 8 })
  await page.mouse.up()

  const final = await until('o traço do usuário salvo', async () => {
    const elements = drawingElements(pamis, id)
    return elements.some((e) => !agentIds.has(e.id as string)) && elements
  })
  expect(final.map((e) => e.text).filter(Boolean)).toEqual(expect.arrayContaining(['App', 'Cache']))
})

test('E2E-NOT-06 [CORE-15] esvaziar o desenho pela tela apaga o PNG', async () => {
  const { page } = pamis
  const id = await createTask(pamis, 'Rascunho de tela')
  await pamis.mcp('write_drawing', { task_id: id, elements: [rect('Login')] })
  expect(existsSync(drawingPng(pamis, id))).toBe(true)
  const origin = await openDrawing(id)

  await page.mouse.click(origin.x, origin.y + 200)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await until('o desenho vazio salvo', async () => drawingElements(pamis, id).length === 0)

  expect(existsSync(drawingPng(pamis, id))).toBe(false)
  expect((await rawTool(pamis, 'read_drawing', { task_id: id })).image).toBe(false)
})

test('E2E-NOT-06 [CORE-15] save atrasado do desenho não recria o PNG de task apagada', async () => {
  const id = await createTask(pamis, 'Task que vai sumir')
  await pamis.mcp('write_drawing', { task_id: id, elements: [rect('Velho')] })
  const png = [...readFileSync(drawingPng(pamis, id))]
  const [{ drawing }] = pamis.sql('SELECT drawing FROM tasks WHERE id = ?', id)
  await confirmed(pamis, 'delete_tasks', { ids: [id] })
  // O PNG que sobra da exclusão é o CORE-08; aqui só importa que o save atrasado não o escreva.
  const leftover = (): number | null =>
    existsSync(drawingPng(pamis, id)) ? statSync(drawingPng(pamis, id)).mtimeMs : null
  const afterDelete = leftover()

  await pamis.page
    .evaluate(
      ([taskId, json, bytes]) =>
        (window as unknown as { api: PreloadApi }).api.saveDrawing(
          taskId as number,
          json as string,
          new Uint8Array(bytes as number[])
        ),
      [id, drawing, png] as const
    )
    .catch(() => undefined)
  expect(leftover()).toBe(afterDelete)
})

test('E2E-NOT-09 [CORE-08] apagar a task apaga a imagem colada nas notas e o PNG do desenho', async () => {
  const id = await createTask(pamis, 'Print do extrato bancário')
  await pamis.mcp('write_drawing', { task_id: id, elements: [rect('Extrato')] })
  const png = [...readFileSync(drawingPng(pamis, id))]
  const before = new Set(noteAssetFiles(pamis))
  const asset = await pamis.page.evaluate(
    ([taskId, bytes]) =>
      (window as unknown as { api: PreloadApi }).api.saveNoteImage(
        { kind: 'task', id: taskId as number },
        new Uint8Array(bytes as number[]),
        'extrato.png',
        'image/png'
      ),
    [id, png] as const
  )
  const added = noteAssetFiles(pamis).filter((f) => !before.has(f))
  expect(added.length).toBeGreaterThan(0)

  await confirmed(pamis, 'delete_tasks', { ids: [id] })

  expect(pamis.sql('SELECT id FROM note_assets WHERE asset_id = ?', asset.assetId)).toEqual([])
  expect(noteAssetFiles(pamis).filter((f) => added.includes(f))).toEqual([])
  expect(existsSync(drawingPng(pamis, id))).toBe(false)
})

test('[APP-07] nota digitada logo antes de sair do app é gravada', async () => {
  const { page } = pamis
  const id = await sprintTask('Fechar o dia')
  await openTask(id, 'Revisar backlog')
  await page.getByText('Revisar backlog', { exact: true }).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' antes de sair')
  await pamis.stop()
  const [{ notes_text: text }] = pamis.sql('SELECT notes_text FROM tasks WHERE id = ?', id)
  await pamis.start()
  expect(text).toContain('antes de sair')
})
