import { Brain, File, FolderKanban, ListTodo, NotebookText, type LucideIcon } from 'lucide-react'
import type { GraphLink } from '@shared/graphView'
import type { KindCount, ScreenEdge, ScreenNode } from './graphModel'

export const NODE_META: Record<
  ScreenNode['kind'],
  { label: string; one: string; icon: LucideIcon }
> = {
  tarefa: { label: 'Tarefas', one: 'Tarefa', icon: ListTodo },
  fato: { label: 'Fatos', one: 'Fato', icon: Brain },
  pagina: { label: 'Páginas', one: 'Página', icon: NotebookText },
  arquivo: { label: 'Arquivos', one: 'Arquivo', icon: File },
  projeto: { label: 'Projetos', one: 'Projeto', icon: FolderKanban }
}

export interface LinkMeta {
  label: string
  out: string
  in: string
  arrow?: boolean
  width?: number
  dash?: string
}

export const LINK_META: Record<GraphLink, LinkMeta> = {
  pai: { label: 'Tarefa pai', out: 'Subtarefa de', in: 'Subtarefas' },
  dep: { label: 'Dependência', out: 'Espera por', in: 'Libera', arrow: true, width: 2.25 },
  cita: { label: 'Citação', out: 'Cita', in: 'Citada por', arrow: true, dash: '7 5' },
  pr: {
    label: 'Mesma branch ou PR',
    out: 'Mesma branch ou PR',
    in: 'Mesma branch ou PR',
    dash: '12 4 2 4'
  },
  arquivo: { label: 'Arquivo', out: 'Mexeu no arquivo', in: 'Quem mexeu', dash: '4 3' },
  fato: { label: 'Fato', out: 'Ligado a', in: 'Fatos ligados', dash: '.5 5', width: 2.5 }
}

export const linkText = (edge: ScreenEdge, side: 'out' | 'in' = 'out'): string =>
  edge.kind === 'projeto' ? 'Ligado a' : LINK_META[edge.kind][side]

export const shortName = (node: ScreenNode): string =>
  node.kind === 'arquivo' ? (node.name.split('/').pop() ?? node.name) : node.name

export const fullName = (node: ScreenNode): string =>
  node.kind === 'tarefa' ? `#${node.ref} ${node.name}` : node.name

const CUT_TEXT: Record<KindCount['kind'], (cut: KindCount) => string> = {
  tarefa: ({ shown, total }) => `as ${shown} tarefas mexidas por último, de ${total}`,
  fato: ({ shown, total }) => `os ${shown} fatos mudados por último, de ${total}`,
  pagina: ({ shown, total }) => `as ${shown} páginas mudadas por último, de ${total}`,
  arquivo: ({ shown, total }) => `os ${shown} arquivos com mais ligações, de ${total}`
}

export function cutText(cut: KindCount[]): string {
  const parts = cut.map((item) => CUT_TEXT[item.kind](item))
  const last = parts.pop()
  return `Mostrando ${parts.length > 0 ? `${parts.join(', ')}, e ` : ''}${last}.`
}
