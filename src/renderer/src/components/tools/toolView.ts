import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bot,
  Network,
  Puzzle,
  Shapes,
  SquareTerminal,
  Unplug,
  type LucideIcon
} from 'lucide-react'
import { LEGACY_MCP_NAMES, MCP_NAME } from '@shared/mcpNames'
import type { ToolKind, ToolPriority, ToolSource } from '@shared/recommendedTools'
import type { ClaudeTool } from '@shared/types'
import { normalizeSearch } from '@renderer/components/shell/paletteCommands'

export const TOOL_KIND_VIEW: Record<ToolKind, { label: string; many: string; icon: LucideIcon }> = {
  skill: { label: 'Skill', many: 'Skills', icon: Puzzle },
  agent: { label: 'Agente', many: 'Agentes', icon: Bot },
  plugin: { label: 'Plugin', many: 'Plugins', icon: Unplug },
  mcp: { label: 'Servidor MCP', many: 'Servidores MCP', icon: Network },
  command: { label: 'Comando', many: 'Comandos', icon: SquareTerminal },
  mod: { label: 'Mod', many: 'Mods', icon: Shapes }
}

export const TOOL_PRIORITY_VIEW: Record<ToolPriority, { label: string; icon: LucideIcon }> = {
  alta: { label: 'Alta', icon: ArrowUp },
  media: { label: 'Média', icon: ArrowRight },
  baixa: { label: 'Baixa', icon: ArrowDown }
}

export const TOOL_SOURCE_LABEL: Record<ToolSource, string> = {
  pamis: 'Da Pamis, sempre incluída',
  global: 'Global do projeto',
  project: 'Projeto',
  parent: 'Tarefa pai',
  own: 'Esta tarefa'
}

export const TOOL_ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export type PamisMcpGap = 'missing' | 'legacy' | null

/** `tools` null é descoberta que ainda não respondeu ou falhou: não se afirma nada. */
export function pamisMcpGap(tools: ClaudeTool[] | null): PamisMcpGap {
  const has = (name: string): boolean => !!tools?.some(({ id }) => id === `mcp:${name}`)
  if (!tools || has(MCP_NAME)) return null
  return LEGACY_MCP_NAMES.some(has) ? 'legacy' : 'missing'
}

export function toolOrigin({ source, plugin, project }: ClaudeTool): string {
  if (source === 'plugin') return `Plugin ${plugin}`
  if (source === 'projeto') return project ? `Projeto ${project}` : 'Projeto'
  return 'Usuário'
}

export function searchTools(
  tools: ClaudeTool[],
  kind: ToolKind | 'todos',
  query: string
): ClaudeTool[] {
  const text = normalizeSearch(query)
  return tools.filter(
    (tool) =>
      (kind === 'todos' || tool.kind === kind) &&
      normalizeSearch(`${tool.name} ${tool.description} ${toolOrigin(tool)}`).includes(text)
  )
}
