import type { ProjectStatus, TaskStatus } from './types'

export const GRAPH_NODE_KINDS = ['tarefa', 'fato', 'pagina', 'arquivo'] as const
export type GraphNodeKind = (typeof GRAPH_NODE_KINDS)[number]

export const GRAPH_LINKS = ['pai', 'dep', 'cita', 'pr', 'arquivo', 'fato'] as const
export type GraphLink = (typeof GRAPH_LINKS)[number]

export interface GraphViewNode {
  id: string
  kind: GraphNodeKind
  /** Id da tarefa, do fato ou da página; `null` em arquivo. */
  ref: number | null
  name: string
  /** `null` fica na moldura Fora de um projeto. */
  project_id: number | null
  updated_at: string
  status?: TaskStatus
  /** Caderno e seção da página. */
  place?: string
  /** Fato de projeto apagado: não vale para nenhum. */
  orphan?: boolean
}

export interface GraphViewEdge {
  id: string
  from: string
  to: string
  kind: GraphLink
  /** Tamanho do grupo de branch ou PR, quando ele se liga por uma tarefa só. */
  group?: number
}

export interface GraphViewProject {
  id: number
  name: string
  color: string | null
  status: ProjectStatus
}

export interface GraphView {
  nodes: GraphViewNode[]
  edges: GraphViewEdge[]
  projects: GraphViewProject[]
}
