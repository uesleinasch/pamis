import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { box, drawingWindowReady, e2eApp, type Json } from './harness'

const app = e2eApp()
const { mcp, call, query, restart, userData } = app

const create = async (name: string): Promise<number> =>
  (await mcp('create_task', { name })).created as number
const notes = async (taskId: number): Promise<string> =>
  JSON.stringify(await mcp('read_notes', { task_id: taskId }))
const drawingPng = (taskId: number): string => join(userData, 'drawings', `${taskId}.png`)
const isPng = (file: string): boolean =>
  existsSync(file) && readFileSync(file).subarray(0, 4).toString('hex') === '89504e47'

async function readDrawing(args: Json): Promise<{ image: string | null; text: string }> {
  const result = await app.classic('tools/call', { name: 'read_drawing', arguments: args })
  const content = result.content as Json[]
  return {
    image: content.find((c) => c.type === 'image')?.data ?? null,
    text: content.find((c) => c.type === 'text')?.text ?? ''
  }
}

let scratch = 0
async function windowReady(): Promise<void> {
  scratch ||= await create('Rascunho do e2e de desenho')
  await drawingWindowReady(call, scratch)
}

describe('Notas e desenho concorrentes', () => {
  beforeEach(windowReady)

  it('E2E-NOT-01 modos de escrita do MCP com a task fechada na tela', async () => {
    const t = await create('Decidir stack do app mobile')
    await mcp('write_notes', {
      task_id: t,
      markdown: '## Contexto\nApp offline-first.\n\n## Decisão\nA definir.',
      mode: 'append'
    })
    await mcp('write_notes', {
      task_id: t,
      mode: 'section',
      heading: 'Decisão',
      markdown: 'React Native com SQLite (op-sqlite).'
    })
    const after = await notes(t)
    expect(after).toContain('App offline-first.')
    expect(after).toContain('React Native com SQLite (op-sqlite).')
    expect(after).not.toContain('A definir.')

    const replace = await call('write_notes', {
      task_id: t,
      mode: 'replace',
      markdown: 'apagar tudo'
    })
    expect(replace.body.code).toBe('needs_confirmation')
    expect(await notes(t)).toBe(after)

    await restart('SIGKILL')
    expect(await notes(t)).toBe(after)
    const { results } = await mcp('search', { query: 'op-sqlite' })
    expect((results as Json[]).some((r) => r.kind === 'task' && r.id === t)).toBe(true)
  })

  it('E2E-NOT-03 write_drawing com a janela na bandeja grava JSON e PNG juntos', async () => {
    const t = await create('Desenhar arquitetura do sync')
    const began = Date.now()
    await mcp('write_drawing', {
      task_id: t,
      elements: [
        box('app', 0, 'App'),
        box('notion', 320, 'Notion'),
        { type: 'arrow', x: 160, y: 35, start: { id: 'app' }, end: { id: 'notion' } }
      ]
    })
    expect(Date.now() - began).toBeLessThan(20_000)

    await restart('SIGKILL')
    const png = drawingPng(t)
    expect(isPng(png)).toBe(true)
    expect(statSync(png).size).toBeGreaterThan(1024)
    const [row] = query('SELECT drawing FROM tasks WHERE id = ?', [t])
    expect(row.drawing).toContain('App')
    expect(row.drawing).toContain('Notion')
    const read = await readDrawing({ task_id: t })
    expect(read.image).toBeTruthy()
    expect(read.text).toContain('App')
    expect(read.text).toContain('Notion')
  })

  it('[CORE-01] E2E-NOT-04 dois agentes desenhando na mesma task ao mesmo tempo', async () => {
    const t = await create('Desenhar fila de sincronização')
    await mcp('write_drawing', { task_id: t, elements: [box('app', 0, 'App')] })
    await Promise.all([
      mcp('write_drawing', { task_id: t, mode: 'append', elements: [box('fila', 0, 'Fila')] }),
      mcp('write_drawing', { task_id: t, mode: 'append', elements: [box('google', 0, 'Google')] })
    ])
    const lastAnswer = Date.now()
    const { text } = await readDrawing({ task_id: t })
    for (const label of ['App', 'Fila', 'Google']) expect(text).toContain(label)
    expect(statSync(drawingPng(t)).mtimeMs).toBeGreaterThanOrEqual(lastAnswer - 2_000)
  })

  it('E2E-NOT-07 dez escritas append em paralelo não perdem nada', async () => {
    const t = await create('Retrospectiva do trimestre')
    const points = Array.from({ length: 10 }, (_, i) => `Ponto ${i + 1}: item ${i + 1} da retro.`)
    await Promise.all(
      points.map((markdown) => mcp('write_notes', { task_id: t, markdown, mode: 'append' }))
    )
    const { markdown } = await mcp('read_notes', { task_id: t })
    for (const point of points) expect((markdown as string).split(point).length - 1).toBe(1)
    expect(
      query("SELECT COUNT(*) AS n FROM task_history WHERE task_id = ? AND kind = 'operation'", [
        t
      ])[0].n
    ).toBe(10)
  })

  it('E2E-NOT-08 página de caderno: notas, desenho e exclusão sem lixo', async () => {
    const notebook = await mcp('manage_notebooks', {
      entity: 'notebook',
      action: 'create',
      name: 'Estudos'
    })
    const section = await mcp('manage_notebooks', {
      entity: 'section',
      action: 'create',
      notebook_id: notebook.created,
      name: 'Rust'
    })
    const parent = await mcp('create_page', {
      section_id: section.created,
      title: 'Ownership',
      markdown: '## Regras\nCada valor tem um dono.'
    })
    const child = await mcp('create_page', {
      section_id: section.created,
      title: 'Borrow checker',
      parent_page_id: parent.page_id
    })
    const pages = [parent.page_id as number, child.page_id as number]
    for (const page of pages) {
      await mcp('write_drawing', { page_id: page, elements: [box('n', 0, `Página ${page}`)] })
    }
    const pngs = pages.map((id) => join(userData, 'drawings', 'pages', `${id}.png`))
    expect(pngs.map(isPng)).toEqual([true, true])
    expect(JSON.stringify(await mcp('search_pages', { query: 'Ownership' }))).toContain('Ownership')

    const ask = await call('delete_page', { page_id: parent.page_id })
    expect(ask.body.code).toBe('needs_confirmation')
    expect(pngs.map(isPng)).toEqual([true, true])
    await mcp('delete_page', { page_id: parent.page_id, confirm_token: ask.body.confirm_token })

    const listed = JSON.stringify(await mcp('list_notebooks', { notebook_id: notebook.created }))
    expect(listed).not.toContain('Ownership')
    expect(listed).not.toContain('Borrow checker')
    expect(pngs.map(existsSync)).toEqual([false, false])
    expect(JSON.stringify(await mcp('search_pages', { query: 'Ownership' }))).not.toContain(
      'Cada valor'
    )
  })

  it('[CORE-08] E2E-NOT-09 apagar task apaga o PNG do desenho', async () => {
    const t = await create('Print do extrato bancário')
    await mcp('write_drawing', { task_id: t, elements: [box('extrato', 0, 'Extrato')] })
    expect(isPng(drawingPng(t))).toBe(true)
    const ask = await call('delete_tasks', { ids: [t] })
    await mcp('delete_tasks', { ids: [t], confirm_token: ask.body.confirm_token })
    expect(existsSync(drawingPng(t))).toBe(false)
  })
})
