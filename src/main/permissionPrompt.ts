import type { FeedItem } from '@shared/types'

export const PERMISSION_TOOL = 'ask_permission'

export type ToolInput = Record<string, unknown>

export type PermissionDecision =
  | { behavior: 'allow'; updatedInput: ToolInput }
  | { behavior: 'deny'; message: string }

const INPUT_TEXT_LIMIT = 1000
const READABLE_FIELDS = ['command', 'url', 'query', 'file_path', 'notebook_path', 'path', 'pattern']

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

export function permissionRule(tool: string, input: ToolInput): string | null {
  if (tool === 'Bash') {
    const command = nonEmpty(input.command)
    // `*` numa regra Bash do Claude Code é curinga: a regra deixaria de ser exata.
    if (command?.includes('*')) return null
    return command ? `Bash(${command})` : tool
  }
  if (tool === 'WebFetch') {
    try {
      return `WebFetch(domain:${new URL(String(input.url)).hostname})`
    } catch {
      return tool
    }
  }
  return tool
}

export function permissionInputText(input: ToolInput): string {
  const field = READABLE_FIELDS.map((key) => nonEmpty(input[key])).find(Boolean)
  const text = field ?? JSON.stringify(input)
  return text.length > INPUT_TEXT_LIMIT ? `${text.slice(0, INPUT_TEXT_LIMIT)}…` : text
}

export const isPermissionGranted = (answer: string | null): boolean =>
  answer === 'permitir' || answer === 'sempre'

export function permissionDecision(item: FeedItem | null, input: ToolInput): PermissionDecision {
  if (item?.ask_state === 'respondida' && isPermissionGranted(item.answer)) {
    return { behavior: 'allow', updatedInput: input }
  }
  if (item?.ask_state === 'respondida') {
    return {
      behavior: 'deny',
      message:
        'O usuário negou esta ferramenta. Siga sem ela ou diga no resultado o que ficou faltando.'
    }
  }
  if (item?.ask_state === 'expirada') {
    return {
      behavior: 'deny',
      message: `O pedido expirou sem resposta${item.expired_reason ? `: ${item.expired_reason}` : '.'}`
    }
  }
  return { behavior: 'deny', message: 'O pedido de permissão ficou sem resposta.' }
}

/** Prompt do passo retomado por --resume quando o processo morreu com o pedido aberto. */
export function permissionReplyPrompt(
  item: Pick<FeedItem, 'answer' | 'permission_tool' | 'permission_input'>
): string {
  const granted = isPermissionGranted(item.answer)
  return [
    'Você pediu permissão para usar uma ferramenta e o processo parou antes de a resposta chegar.',
    `Ferramenta: ${item.permission_tool ?? '?'}`,
    ...(item.permission_input ? [`Entrada: ${item.permission_input}`] : []),
    granted
      ? 'O usuário permitiu: repita a ação e continue o trabalho.'
      : 'O usuário negou: não use essa ferramenta; continue sem ela ou diga no resultado o que ficou faltando.'
  ].join('\n')
}
