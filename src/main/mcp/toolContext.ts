import type { McpCaller } from './auth'
import type { ConfirmStore } from './confirmGuard'

export interface ToolContext {
  confirmStore: ConfirmStore
  bulkThreshold: number
  caller: McpCaller
  client?: string
  listMaxChars?: number
}
