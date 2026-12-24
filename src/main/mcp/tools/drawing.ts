import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { DRAWING_SKELETON_LIMIT, DRAWING_SKELETON_TYPES } from '@shared/drawingRender'
import type { NotesOwner } from '@shared/types'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { getTask } from '../../database'
import { readDrawingPreview, readOwnerDrawing, saveOwnerDrawing } from '../../drawingAssets'
import { afterPageContentChange } from '../../notebookService'
import { DRAWING_GUIDE } from '../drawingGuide'
import { afterTaskWrite, recordOperation, renderDrawing } from '../effects'
import { drawingWrittenSummary } from '../operationSummary'
import { fail, ok, okImage } from '../reply'
import type { ToolContext } from '../toolContext'

const WRITE_ATTEMPTS = 5

const SKELETON = z
  .object({ type: z.enum(DRAWING_SKELETON_TYPES) })
  .passthrough()
  .describe('Elemento simplificado do Excalidraw; formato em drawing_guide.')

interface DrawingElement {
  type?: string
  text?: string
}

export function describeElements(raw: string | null | undefined): {
  count: number
  kinds: Record<string, number>
  texts: string[]
} {
  const empty = { count: 0, kinds: {}, texts: [] }
  if (!raw) return empty

  try {
    const parsed = JSON.parse(raw) as { elements?: DrawingElement[] }
    const elements = Array.isArray(parsed.elements) ? parsed.elements : []
    const kinds: Record<string, number> = {}
    const texts: string[] = []
    for (const el of elements) {
      const kind = el.type ?? 'desconhecido'
      kinds[kind] = (kinds[kind] ?? 0) + 1
      if (typeof el.text === 'string' && el.text.trim().length > 0) texts.push(el.text.trim())
    }
    return { count: elements.length, kinds, texts }
  } catch {
    return empty
  }
}

export function registerDrawingTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'read_drawing',
    {
      title: 'Ver o desenho de uma task',
      description:
        'Devolve o desenho (Excalidraw) de uma task como imagem PNG, junto com um resumo dos elementos.',
      inputSchema: { task_id: z.number().int().positive() }
    },
    async ({ task_id }) => {
      const task = getTask(task_id)
      if (!task) return fail('not_found', `Task ${task_id} não existe.`)

      const summary = describeElements(task.drawing)
      if (summary.count === 0) {
        return ok({ task_id, has_drawing: false, message: 'Esta task não tem desenho.' })
      }

      const png = await readDrawingPreview({ kind: 'task', id: task_id })
      if (!png) {
        return ok({
          task_id,
          has_drawing: true,
          image: null,
          ...summary,
          message:
            'O desenho existe, mas a imagem ainda não foi gerada. Abra a aba Desenho da task no app para gerá-la.'
        })
      }

      return okImage(png.toString('base64'), 'image/png', {
        task_id,
        has_drawing: true,
        elements: summary.count,
        kinds: summary.kinds,
        texts: summary.texts
      })
    }
  )

  server.registerTool(
    'drawing_guide',
    {
      title: 'Guia de desenho',
      description:
        'Devolve o guia de como montar os elementos de write_drawing (formas, texto, setas, cores, exemplo). Leia antes do primeiro desenho da sessão.'
    },
    async () => ok({ guide: DRAWING_GUIDE })
  )

  server.registerTool(
    'write_drawing',
    {
      title: 'Desenhar numa task ou página',
      description:
        'Cria ou altera o desenho (Excalidraw) de uma task (task_id) ou de uma página de caderno (page_id) a partir de elementos simplificados; o formato está em drawing_guide. mode=append (padrão) acrescenta ao desenho atual; mode=replace troca tudo e, sobre um desenho existente, exige confirm_token. A imagem é gerada pela janela do app, que precisa estar aberta (pode estar minimizada ou na bandeja). Confira o resultado com read_drawing ou read_page.',
      inputSchema: {
        task_id: z.number().int().positive().optional(),
        page_id: z.number().int().positive().optional(),
        elements: z.array(SKELETON).min(1).max(DRAWING_SKELETON_LIMIT),
        mode: z.enum(['append', 'replace']).optional(),
        confirm_token: z.string().optional()
      }
    },
    async ({ task_id, page_id, elements, mode, confirm_token }) => {
      if ((task_id === undefined) === (page_id === undefined)) {
        return fail('validation', 'Informe task_id ou page_id, só um dos dois.')
      }

      const owner: NotesOwner =
        task_id !== undefined ? { kind: 'task', id: task_id } : { kind: 'page', id: page_id! }
      const missing = (): CallToolResult =>
        owner.kind === 'task'
          ? fail('not_found', `Task ${owner.id} não existe.`)
          : fail('not_found', `Página ${owner.id} não existe.`)
      let current = readOwnerDrawing(owner)
      if (current === undefined) return missing()

      const effectiveMode = mode ?? 'append'
      const existing = describeElements(current)
      if (effectiveMode === 'replace' && existing.count > 0) {
        const operation = { kind: 'replace_drawing', payload: { owner, elements } }
        if (!confirm_token) {
          return fail(
            'needs_confirmation',
            `Substituir apaga o desenho atual (${existing.count} elementos). Mostre ao usuário o que será perdido antes de confirmar.`,
            { confirm_token: ctx.confirmStore.issue(operation), current: existing }
          )
        }
        const consumed = ctx.confirmStore.consume(confirm_token, operation)
        if (!consumed.ok) return fail(consumed.code, consumed.message)
      }

      let elementCount: number
      for (let attempt = 1; ; attempt++) {
        const rendered = await renderDrawing({
          skeleton: elements,
          base: effectiveMode === 'append' ? current : null
        })
        if (!rendered.ok)
          return fail('app_state', `Não foi possível gerar o desenho: ${rendered.error}`)

        const result = await saveOwnerDrawing(owner, {
          drawing: rendered.drawing,
          preview: rendered.preview,
          expected: current
        })
        if (result === 'missing') return missing()
        if (result === 'saved') {
          elementCount = rendered.elements
          break
        }
        if (attempt === WRITE_ATTEMPTS)
          return fail(
            'app_state',
            'O desenho mudou enquanto era gerado, várias vezes seguidas. Tente de novo.'
          )
        current = readOwnerDrawing(owner)
        if (current === undefined) return missing()
      }

      if (owner.kind === 'task') {
        recordOperation(owner.id, drawingWrittenSummary(effectiveMode, elements.length))
        afterTaskWrite(owner.id)
      } else {
        afterPageContentChange(owner.id)
      }

      return ok({ ...owner, mode: effectiveMode, elements: elementCount })
    }
  )
}
