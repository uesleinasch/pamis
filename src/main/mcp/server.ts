import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { McpCaller } from './auth'
import type { ConfirmStore } from './confirmGuard'
import { MCP_INSTRUCTIONS, STEP_INSTRUCTIONS } from './instructions'
import { registerPrompts } from './prompts'
import { ok } from './reply'
import { guardStepTools, hideStepTools } from './stepPolicy'
import { registerAppTools } from './tools/app'
import { registerBriefingTools } from './tools/briefing'
import { registerDrawingTools } from './tools/drawing'
import { registerFeedTools } from './tools/feed'
import { registerFindingTools } from './tools/findings'
import { registerGraphTools } from './tools/graph'
import { registerHistoryTools } from './tools/history'
import { registerIntegrationTools } from './tools/integrations'
import { registerMilestoneTools } from './tools/milestones'
import { registerSequenceTools } from './tools/sequence'
import { registerNotebookTools } from './tools/notebooks'
import { registerProjectMemoryTools } from './tools/projectMemory'
import { registerNotesTools } from './tools/notes'
import { registerPermissionTools } from './tools/permission'
import { registerPlanningTools } from './tools/planning'
import { registerPackageTools } from './tools/packages'
import { registerProjectDeliveryTools } from './tools/projectDelivery'
import { registerTeamQueueTools } from './tools/teamQueue'
import { registerSearchTools } from './tools/search'
import { registerStructureTools } from './tools/structure'
import { registerTaskTools } from './tools/tasks'
import { registerTeamTools } from './tools/teams'
import { registerTimerTools } from './tools/timer'
import { registerWorkSessionTools } from './tools/workSession'
import { registerWorkflowCatalogTools } from './tools/workflowCatalog'
import { registerWorkflowTools } from './tools/workflows'
import { refuseUnknownParams } from './unknownParams'

export function createMcpServer(
  bulkThreshold: number,
  confirmStore: ConfirmStore,
  caller: McpCaller,
  client?: string,
  listMaxChars?: number
): McpServer {
  const server = new McpServer(
    { name: 'pamis', version: '1.0.0' },
    { instructions: caller.kind === 'step' ? STEP_INSTRUCTIONS : MCP_INSTRUCTIONS }
  )
  const ctx = { confirmStore, bulkThreshold, caller, client, listMaxChars }
  refuseUnknownParams(server)
  if (caller.kind === 'step') {
    guardStepTools(server, !!caller.iterative)
    hideStepTools(server)
  }

  server.registerTool(
    'server_info',
    {
      title: 'Informações do servidor',
      description: 'Confirma que a Pamis está aberta e respondendo.'
    },
    async () => ok({ app: 'Pamis', status: 'ok' })
  )

  registerTaskTools(server, ctx)
  registerStructureTools(server, ctx)
  registerMilestoneTools(server, ctx)
  registerSequenceTools(server)
  registerTimerTools(server, ctx)
  registerNotesTools(server, ctx)
  registerHistoryTools(server)
  registerFindingTools(server)
  registerGraphTools(server)
  registerWorkSessionTools(server)
  registerDrawingTools(server, ctx)
  registerNotebookTools(server, ctx)
  registerProjectMemoryTools(server)
  registerPlanningTools(server, ctx)
  registerIntegrationTools(server, ctx)
  registerAppTools(server, ctx)
  registerFeedTools(server, ctx)
  registerBriefingTools(server)
  registerSearchTools(server)
  registerWorkflowTools(server, ctx)
  registerWorkflowCatalogTools(server, ctx)
  registerProjectDeliveryTools(server, ctx)
  registerTeamQueueTools(server, ctx)
  registerPackageTools(server, ctx)
  registerTeamTools(server, ctx)
  registerPermissionTools(server, ctx)
  registerPrompts(server)

  return server
}
