import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import * as database from '../../database'
import * as effects from '../effects'
import { createConfirmStore } from '../confirmGuard'
import type { ToolContext } from '../toolContext'
import { registerNotesTools } from './notes'

vi.mock('../../database', () => ({
  getTask: vi.fn(),
  updateTaskNotes: vi.fn(),
  listProjects: () => [{ id: 7, name: 'Sync' }],
  listContexts: () => [],
  notebookDb: () => ({})
}))
vi.mock('../../notebookQueries', () => ({ getPage: () => null }))
vi.mock('../effects', () => ({ afterTaskWrite: vi.fn(), recordOperation: vi.fn() }))

type Handler = (args: Record<string, unknown>) => Promise<CallToolResult>

function tools(): Map<string, Handler> {
  const registered = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _def: unknown, handler: Handler) => registered.set(name, handler)
  } as unknown as McpServer
  registerNotesTools(server, {
    confirmStore: createConfirmStore(),
    bulkThreshold: 5,
    caller: { kind: 'user' }
  } as ToolContext)
  return registered
}

const body = (result: CallToolResult): Record<string, unknown> => {
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

const text = (t: string): Record<string, unknown> => ({ type: 'text', text: t })
const heading = (t: string): Record<string, unknown> => ({
  type: 'heading',
  attrs: { level: 2 },
  content: [text(t)]
})
const paragraph = (t: string): Record<string, unknown> => ({
  type: 'paragraph',
  content: [text(t)]
})
const doc = (...content: Record<string, unknown>[]): string =>
  JSON.stringify({ type: 'doc', content })

const sprint = doc(
  heading('Pauta'),
  paragraph('Revisar backlog'),
  heading('Decisões'),
  paragraph('A definir.')
)
const legacy = JSON.stringify({ blocks: [{ type: 'paragraph', data: { text: 'Ata antiga' } }] })

function withNotes(notes: string | null): void {
  vi.mocked(database.getTask).mockReturnValue({ id: 1, notes } as ReturnType<
    typeof database.getTask
  >)
}

const written = (): { content: Record<string, unknown>[] } =>
  JSON.parse(vi.mocked(database.updateTaskNotes).mock.calls.at(-1)?.[1] as string)

beforeEach(() => vi.clearAllMocks())

describe('read_notes', () => {
  it('task inexistente devolve not_found', async () => {
    vi.mocked(database.getTask).mockReturnValue(undefined as never)
    const result = await tools().get('read_notes')!({ task_id: 99 })
    expect(result.isError).toBe(true)
    expect(body(result)).toMatchObject({ code: 'not_found' })
  })

  it('nota legada do Editor.js não é convertida e manda abrir no app', async () => {
    withNotes(legacy)
    const result = body(await tools().get('read_notes')!({ task_id: 1 }))
    expect(result).toMatchObject({ markdown: null, format: 'editorjs_legacy' })
    expect(String(result.message)).toMatch(/Abra a task no app/)
  })

  it('nota em formato desconhecido avisa em vez de inventar Markdown', async () => {
    withNotes('texto solto')
    expect(body(await tools().get('read_notes')!({ task_id: 1 }))).toMatchObject({
      markdown: null,
      format: 'unknown'
    })
  })

  it('com heading devolve só a seção pedida, e título inexistente lista os que há', async () => {
    withNotes(sprint)
    const section = body(await tools().get('read_notes')!({ task_id: 1, heading: 'Decisões' }))
    expect(section.markdown).toContain('A definir.')
    expect(section.markdown).not.toContain('Revisar backlog')

    const missing = await tools().get('read_notes')!({ task_id: 1, heading: 'Riscos' })
    expect(missing.isError).toBe(true)
    expect(body(missing)).toMatchObject({
      code: 'not_found',
      headings: [
        expect.objectContaining({ text: 'Pauta' }),
        expect.objectContaining({ text: 'Decisões' })
      ]
    })
  })

  it('menção a projeto existente sai como link @[Nome](project:id)', async () => {
    withNotes(
      doc({
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { id: 7, label: 'Sync', entityType: 'project' } },
          text(' revisar')
        ]
      })
    )
    const result = body(await tools().get('read_notes')!({ task_id: 1 }))
    expect(result.markdown).toContain('@[Sync](project:7)')
  })
})

describe('write_notes', () => {
  it('append soma ao fim da nota e registra a operação no histórico', async () => {
    withNotes(sprint)
    const result = body(
      await tools().get('write_notes')!({ task_id: 1, markdown: 'Fechar com o time.' })
    )
    expect(result).toEqual({ task_id: 1, mode: 'append', blocks: 5 })
    expect(written().content.at(-1)).toEqual(paragraph('Fechar com o time.'))
    expect(effects.recordOperation).toHaveBeenCalledWith(1, 'Notas: acréscimo de 1 bloco')
    expect(effects.afterTaskWrite).toHaveBeenCalledWith(1)
  })

  it('replace sobre nota com conteúdo pede confirmação e só grava com o token', async () => {
    withNotes(sprint)
    const write = tools().get('write_notes')!
    const first = await write({ task_id: 1, markdown: 'Nova pauta', mode: 'replace' })
    expect(first.isError).toBe(true)
    const preview = body(first)
    expect(preview).toMatchObject({ code: 'needs_confirmation' })
    expect(preview.current_markdown).toContain('Revisar backlog')
    expect(database.updateTaskNotes).not.toHaveBeenCalled()

    const second = await write({
      task_id: 1,
      markdown: 'Nova pauta',
      mode: 'replace',
      confirm_token: preview.confirm_token
    })
    expect(body(second)).toEqual({ task_id: 1, mode: 'replace', blocks: 1 })
    expect(written().content).toEqual([paragraph('Nova pauta')])
    expect(effects.recordOperation).toHaveBeenCalledWith(1, 'Notas substituídas')
  })

  it('token emitido para outro texto não confirma a troca', async () => {
    withNotes(sprint)
    const write = tools().get('write_notes')!
    const preview = body(await write({ task_id: 1, markdown: 'A', mode: 'replace' }))
    const result = await write({
      task_id: 1,
      markdown: 'B',
      mode: 'replace',
      confirm_token: preview.confirm_token
    })
    expect(result.isError).toBe(true)
    expect(body(result)).toMatchObject({ code: 'invalid_token' })
    expect(database.updateTaskNotes).not.toHaveBeenCalled()
  })

  it('replace sobre nota vazia grava direto, sem confirmação', async () => {
    withNotes(null)
    const result = await tools().get('write_notes')!({
      task_id: 1,
      markdown: '# Plano',
      mode: 'replace'
    })
    expect(result.isError).toBeUndefined()
    expect(written().content[0]).toMatchObject({ type: 'heading', attrs: { level: 1 } })
  })

  it('append sobre nota legada apaga o conteúdo antigo: pede confirmação e avisa do formato', async () => {
    withNotes(legacy)
    const result = await tools().get('write_notes')!({ task_id: 1, markdown: 'Nova linha' })
    expect(body(result)).toMatchObject({ code: 'needs_confirmation', current_markdown: null })
    expect(String(body(result).message)).toMatch(/formato legado \(Editor\.js\)/)
    expect(database.updateTaskNotes).not.toHaveBeenCalled()
  })

  it('mode=section troca só o conteúdo sob o título e devolve o que saiu', async () => {
    withNotes(sprint)
    const result = body(
      await tools().get('write_notes')!({
        task_id: 1,
        mode: 'section',
        heading: 'Decisões',
        markdown: 'Adiar a migração.'
      })
    )
    expect(result).toMatchObject({ mode: 'section', heading: 'Decisões', blocks: 4 })
    expect(result.previous_markdown).toContain('A definir.')
    expect(written().content).toEqual([
      heading('Pauta'),
      paragraph('Revisar backlog'),
      heading('Decisões'),
      paragraph('Adiar a migração.')
    ])
    expect(effects.recordOperation).toHaveBeenCalledWith(1, 'Notas: seção substituída')
  })

  it('mode=section exige heading, recusa nota sem títulos e título repetido', async () => {
    const write = tools().get('write_notes')!
    withNotes(sprint)
    expect(body(await write({ task_id: 1, mode: 'section', markdown: 'x' }))).toMatchObject({
      code: 'validation'
    })

    withNotes(legacy)
    expect(
      body(await write({ task_id: 1, mode: 'section', heading: 'Pauta', markdown: 'x' }))
    ).toMatchObject({ code: 'app_state' })

    withNotes(doc(heading('Pauta'), paragraph('a'), heading('Pauta'), paragraph('b')))
    const twice = body(
      await write({ task_id: 1, mode: 'section', heading: 'Pauta', markdown: 'x' })
    )
    expect(twice).toMatchObject({ code: 'ambiguous' })
    expect(twice.message).toMatch(/Mais de um título "Pauta"/)
    expect(database.updateTaskNotes).not.toHaveBeenCalled()
  })

  it('menção a id inexistente vira texto em vez de chip quebrado', async () => {
    withNotes(null)
    await tools().get('write_notes')!({ task_id: 1, markdown: 'Ver @[Fantasma](project:404)' })
    const inline = written().content[0].content as Record<string, unknown>[]
    expect(inline.some((n) => n.type === 'mention')).toBe(false)
    expect(JSON.stringify(inline)).toContain('Fantasma')
  })
})
