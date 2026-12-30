import {
  parseRecommendedTools,
  resolveRecommendedTools,
  type RecommendedTool,
  type RecommendedToolsOwner,
  type ResolvedTool
} from '@shared/recommendedTools'

/** O que gravar em `recommended_tools`; null volta a herdar. */
export type ToolList = RecommendedTool[] | null

export const ownList = (owner: RecommendedToolsOwner): ToolList => {
  const own = parseRecommendedTools(owner.recommended_tools)
  return own.length ? own : null
}

export const editableTools = (owner: RecommendedToolsOwner): ResolvedTool[] =>
  resolveRecommendedTools(owner).filter((tool) => !tool.locked)

export const inheritedTools = (owner: RecommendedToolsOwner): ResolvedTool[] =>
  editableTools({ ...owner, recommended_tools: null })

const startingList = (owner: RecommendedToolsOwner): RecommendedTool[] =>
  ownList(owner) ??
  inheritedTools(owner).map(({ id, priority, enabled }) => ({
    id,
    priority,
    ...(!enabled && { off: true })
  }))

export const patchTool = (
  list: RecommendedTool[],
  id: string,
  patch: Partial<RecommendedTool>
): RecommendedTool[] => list.map((tool) => (tool.id === id ? { ...tool, ...patch } : tool))

export const appendTools = (list: ToolList, added: RecommendedTool[]): RecommendedTool[] => {
  const kept = list ?? []
  return [...kept, ...added.filter(({ id }) => !kept.some((tool) => tool.id === id))]
}

export const patchTaskTool = (
  owner: RecommendedToolsOwner,
  id: string,
  patch: Partial<RecommendedTool>
): RecommendedTool[] => patchTool(startingList(owner), id, patch)

export function removeTaskTool(owner: RecommendedToolsOwner, id: string): ToolList {
  const last = editableTools(owner).every((tool) => tool.id === id)
  if (last) return ownList(owner) ? null : patchTaskTool(owner, id, { off: true })
  return startingList(owner).filter((tool) => tool.id !== id)
}
