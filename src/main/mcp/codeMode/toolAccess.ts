import type { ScriptApi } from './sandbox'
import { ToolCallError } from './bridge'

export type ToolAccess = 'read' | 'write' | { readActions: readonly string[] }

export const TOOL_ACCESS: Record<string, ToolAccess> = {
  server_info: 'read',
  search_tasks: 'read',
  get_task: 'read',
  create_task: 'write',
  update_task: 'write',
  bulk_update_tasks: 'write',
  delete_tasks: 'write',
  organize_overview: 'read',
  task_dependencies: 'write',
  task_history: { readActions: ['read'] },
  task_findings: { readActions: ['list', 'get'] },
  task_graph: 'read',
  work_session: { readActions: ['status'] },
  search: 'read',
  list_structure: 'read',
  manage_structure: 'write',
  project_milestones: { readActions: ['list'] },
  task_sequence: { readActions: ['get'] },
  timer: { readActions: ['status'] },
  time_report: 'read',
  time_entries: 'write',
  read_notes: 'read',
  write_notes: 'write',
  read_drawing: 'read',
  drawing_guide: 'read',
  write_drawing: 'write',
  list_notebooks: 'read',
  search_pages: 'read',
  read_page: 'read',
  create_page: 'write',
  write_page: 'write',
  delete_page: 'write',
  manage_notebooks: 'write',
  project_memory: { readActions: ['search', 'get'] },
  agenda: 'read',
  plan_day: 'write',
  weekly_review: { readActions: ['status', 'list', 'past_week'] },
  briefing: 'read',
  integrations: { readActions: ['jira_transitions'] },
  notify: 'write',
  open_in_app: 'write',
  feed: { readActions: ['list', 'counts', 'get', 'wait'] },
  run_workflow: 'write',
  workflow_runs: { readActions: ['list', 'get', 'log', 'telemetry'] },
  team_queue: { readActions: ['list'] },
  workflow_packages: { readActions: ['preview', 'open'] },
  project_delivery: { readActions: ['preview', 'get', 'list'] },
  list_workflows: 'read',
  workflow_guide: 'read',
  parallel_guide: 'read',
  task_capsule: 'read',
  manage_agents: { readActions: ['get'] },
  // action=get com entity=entry grava a lista de entrada.
  manage_teams: 'write',
  write_workflow: 'write'
}

export function isReadCall(tool: string, args: unknown): boolean {
  const access = TOOL_ACCESS[tool]
  if (access === 'read') return true
  if (access === undefined || access === 'write') return false
  const action = (args as { action?: unknown } | null | undefined)?.action
  return typeof action === 'string' && access.readActions.includes(action)
}

export function accessLabel(tool: string): string {
  const access = TOOL_ACCESS[tool]
  if (access === 'read') return 'leitura'
  if (access === undefined || access === 'write') return 'escrita'
  return `leitura com action ${access.readActions.join(', ')}; escrita no resto`
}

export function readOnlyApi(api: ScriptApi): ScriptApi {
  return Object.fromEntries(
    Object.entries(api).map(([tool, call]) => [
      tool,
      async (args: unknown) => {
        if (!isReadCall(tool, args)) {
          throw new ToolCallError(
            'forbidden',
            `${tool} grava dados e o execute só lê: rode esta chamada pelo execute_write, que pede aprovação ao usuário.`
          )
        }
        return call(args)
      }
    ])
  )
}
