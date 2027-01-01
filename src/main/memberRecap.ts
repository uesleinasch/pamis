import type { WorkflowMemberSessionMode, WorkflowNode } from '@shared/types'

export const MEMBER_RECAP_CHARS = 4000
export const MEMBER_RECAP_MAX_STEPS = 3

export interface DeliveredStep {
  id: number
  output: string
}

/** Nó Membro no padrão começa sessão nova e recebe o resumo, salvo com o workflow em continuar; a escolha do nó fica como está. */
export function takesMemberRecap(
  node: WorkflowNode,
  memberMode?: WorkflowMemberSessionMode
): boolean {
  return (
    node.type === 'membro' && (node.session ?? 'padrao') === 'padrao' && memberMode !== 'continuar'
  )
}

/** Fica com o fim do texto, onde está o relatório final do passo. */
export function keepEnd(text: string, max = MEMBER_RECAP_CHARS): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) return trimmed
  let end = trimmed.slice(trimmed.length - max)
  if (/^[\uDC00-\uDFFF]/.test(end)) end = end.slice(1)
  return `[… começo cortado]\n${end}`
}

export function memberRecap(steps: DeliveredStep[]): string | null {
  const recent = steps.filter((s) => s.output.trim()).slice(-MEMBER_RECAP_MAX_STEPS)
  if (recent.length === 0) return null
  return [
    '## O que você já entregou nesta execução',
    'Esta é uma sessão nova. Seus passos anteriores nesta execução terminaram com estas saídas:',
    ...recent.map((s) => `### Passo ${s.id}\n${keepEnd(s.output)}`),
    '## Pedido de agora'
  ].join('\n\n')
}

export function withMemberRecap(prompt: string, steps: DeliveredStep[]): string {
  const recap = memberRecap(steps)
  return recap ? `${recap}\n\n${prompt}` : prompt
}
