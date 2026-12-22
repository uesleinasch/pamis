import type { TaskStatus } from './types'

export type MentionType = 'task' | 'page' | 'project' | 'context'

export const MENTION_TYPES: MentionType[] = ['task', 'page', 'project', 'context']
export const MENTION_GROUP_LIMIT = 5
export const MENTION_EXPANDED_LIMIT = 50
export const MENTION_MAX_QUERY = 60

export interface MentionItem {
  id: number
  label: string
  type: MentionType
  origin: string | null
  color: string | null
  status: TaskStatus | null
  icon: string | null
}

export interface MentionGroup {
  type: MentionType
  total: number
  items: MentionItem[]
}

export function mentionText(label: string): string {
  return label.startsWith('@') ? label : `@${label}`
}
