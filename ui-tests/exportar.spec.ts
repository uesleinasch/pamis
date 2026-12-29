import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { NotesOwner } from '../src/shared/types'
import { setupPamis } from './app'
import { createTask, drawingPng, rawTool, rect, type PreloadApi } from './mcp-extra'

const pamis = setupPamis()

async function stubSaveDialog(file: string): Promise<void> {
  await pamis.app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never
  }, file)
}

/** Grava a imagem como o editor faz ao colar e deixa as notas com um parágrafo e a imagem. */
async function notesWithImage(owner: NotesOwner, text: string, png: Buffer): Promise<string> {
  const assetId = await pamis.page.evaluate(
    async ([owner, text, bytes]) => {
      const api = (window as unknown as { api: PreloadApi }).api
      const asset = await api.saveNoteImage(
        owner,
        new Uint8Array(bytes),
        'grafico.png',
        'image/png'
      )
      const doc = JSON.stringify({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text }] },
          { type: 'image', attrs: { src: asset.src, assetId: asset.assetId, alt: 'gráfico' } }
        ]
      })
      if (owner.kind === 'task') await api.updateTaskNotes(owner.id, doc)
      else await api.savePageNotes(owner.id, doc)
      return asset.assetId
    },
    [owner, text, [...png]] as const
  )
  return pamis.sql('SELECT filename FROM note_assets WHERE asset_id = ?', assetId)[0]
    .filename as string
}

const pagePng = (pageId: number): string =>
  join(pamis.userData, 'drawings', 'pages', `${pageId}.png`)

async function newPage(section: number, title: string, parent?: number): Promise<number> {
  return (
    await pamis.mcp('create_page', {
      section_id: section,
      title,
      ...(parent && { parent_page_id: parent })
    })
  ).page_id as number
}

test('exportar a tarefa: frontmatter, imagem e desenho em assets; o MCP reexporta no mesmo arquivo', async () => {
  const { page } = pamis
  await pamis.mcp('manage_structure', { entity: 'project', action: 'create', name: 'Mudança' })
  await pamis.mcp('manage_structure', { entity: 'context', action: 'create', name: 'casa' })
  const id = await createTask(pamis, 'Orçar "frete" da mudança', {
    project: 'Mudança',
    contexts: ['casa'],
    due_date: '2027-03-10'
  })
  const loose = await rawTool(pamis, 'integrations', { action: 'export_task', task_id: id })
  expect(loose.body.code).toBe('app_state')

  await pamis.mcp('write_drawing', { task_id: id, elements: [rect('Caminhão')] })
  const image = await notesWithImage(
    { kind: 'task', id },
    'Três orçamentos.',
    readFileSync(drawingPng(pamis, id))
  )
  const dir = join(pamis.dir, 'export-tarefa')
  const file = join(dir, 'frete.md')
  await stubSaveDialog(file)
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await page.getByRole('button', { name: 'Salvar em arquivo local' }).click()
  await expect(page.getByText('Nota salva localmente')).toBeVisible()

  const md = readFileSync(file, 'utf8')
  expect(md.split('\n---\n')[0].split('\n')).toEqual(
    expect.arrayContaining([
      '---',
      'titulo: "Orçar \\"frete\\" da mudança"',
      'projeto: "Mudança"',
      'contextos: ["casa"]',
      'prazo: "2027-03-10"',
      'tempo_total_min: 0'
    ])
  )
  expect(md).toContain('# Orçar "frete" da mudança')
  expect(md).toContain('Três orçamentos.')
  expect(md).toContain(`![gráfico](assets/${image})`)
  expect(md).toContain(`## Desenho\n\n![Desenho](assets/desenho-${id}.png)`)
  expect(readFileSync(join(dir, 'assets', image))).toEqual(readFileSync(drawingPng(pamis, id)))
  expect(readFileSync(join(dir, 'assets', `desenho-${id}.png`))).toEqual(
    readFileSync(drawingPng(pamis, id))
  )
  const scene = JSON.parse(readFileSync(join(dir, 'assets', `desenho-${id}.excalidraw`), 'utf8'))
  expect(JSON.stringify(scene)).toContain('Caminhão')

  await pamis.mcp('write_notes', { task_id: id, markdown: 'Fechado com a segunda.' })
  const again = await pamis.mcp('integrations', { action: 'export_task', task_id: id })
  expect(again.exported).toBe(file)
  const updated = readFileSync(file, 'utf8')
  expect(updated).toContain('Fechado com a segunda.')
  expect(updated).toContain(`![gráfico](assets/${image})`)
})

test('exportar a página: frontmatter com caderno e seção, desenho ao lado do arquivo', async () => {
  const { page } = pamis
  const notebook = (
    await pamis.mcp('manage_notebooks', { entity: 'notebook', action: 'create', name: 'Viagens' })
  ).created as number
  const section = (
    await pamis.mcp('manage_notebooks', {
      entity: 'section',
      action: 'create',
      notebook_id: notebook,
      name: 'Japão'
    })
  ).created as number
  const id = (
    await pamis.mcp('create_page', {
      section_id: section,
      title: 'Roteiro',
      markdown: 'Quioto em abril.'
    })
  ).page_id as number
  await pamis.mcp('write_drawing', { page_id: id, elements: [rect('Tóquio')] })
  const file = join(pamis.dir, 'export-pagina', 'roteiro.md')
  await stubSaveDialog(file)

  await pamis.goto(`/notebooks?page=${id}`)
  await page.getByRole('button', { name: 'Exportar a página em Markdown' }).click()
  await expect(page.getByText(`Página exportada em ${file}`)).toBeVisible()

  const md = readFileSync(file, 'utf8')
  expect(md).toMatch(/^---\ntitulo: "Roteiro"\ncaderno: "Viagens"\nsecao: "Japão"\n/)
  expect(md).toContain('Quioto em abril.')
  expect(md).toContain(`![Desenho](assets/desenho-pagina-${id}.png)`)
  const assets = join(pamis.dir, 'export-pagina', 'assets')
  expect(readFileSync(join(assets, `desenho-pagina-${id}.png`))).toEqual(readFileSync(pagePng(id)))
  expect(readFileSync(join(assets, `desenho-pagina-${id}.excalidraw`), 'utf8')).toContain('Tóquio')
})

test('exportar o caderno: pasta por seção, subpágina na pasta da mãe, nome repetido com (2) e imagens num assets só', async () => {
  const { page } = pamis
  const notebook = (
    await pamis.mcp('manage_notebooks', { entity: 'notebook', action: 'create', name: 'Receitas' })
  ).created as number
  const sectionOf = async (name: string): Promise<number> =>
    (
      await pamis.mcp('manage_notebooks', {
        entity: 'section',
        action: 'create',
        notebook_id: notebook,
        name
      })
    ).created as number
  const doces = await sectionOf('Doces')
  const salgados = await sectionOf('Salgados')
  const bolo = await newPage(doces, 'Bolo')
  await newPage(doces, 'Bolo')
  await newPage(doces, 'Cobertura', bolo)
  const torta = await newPage(salgados, 'Torta')
  await pamis.mcp('write_drawing', { page_id: torta, elements: [rect('Massa')] })
  const image = await notesWithImage(
    { kind: 'page', id: bolo },
    'Forno a 180 graus.',
    readFileSync(pagePng(torta))
  )
  const dest = join(pamis.dir, 'export-caderno')
  await pamis.stubOpenDialog([dest])

  await pamis.goto('/notebooks')
  await page.getByRole('button', { name: 'Ações de Receitas' }).first().click()
  await page.getByRole('menuitem', { name: 'Exportar em Markdown…' }).click()
  const root = join(dest, 'Receitas')
  await expect(page.getByText(`4 páginas exportadas em ${root}`)).toBeVisible()

  const boloMd = readFileSync(join(root, 'Doces', 'Bolo.md'), 'utf8')
  expect(boloMd).toContain('secao: "Doces"')
  expect(boloMd).toContain(`![gráfico](../assets/${image})`)
  expect(existsSync(join(root, 'Doces', 'Bolo (2).md'))).toBe(true)
  expect(readFileSync(join(root, 'Doces', 'Bolo', 'Cobertura.md'), 'utf8')).toContain(
    'titulo: "Cobertura"'
  )
  expect(readFileSync(join(root, 'Salgados', 'Torta.md'), 'utf8')).toContain(
    `![Desenho](../assets/desenho-pagina-${torta}.png)`
  )
  expect(existsSync(join(root, 'assets', image))).toBe(true)
  expect(existsSync(join(root, 'assets', `desenho-pagina-${torta}.excalidraw`))).toBe(true)
})
