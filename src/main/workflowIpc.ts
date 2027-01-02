import { homedir } from 'node:os'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { TaskDirPatch } from '@shared/types'
import * as pd from './projectDeliveryService'
import * as ws from './workflowService'

export function registerWorkflowIpc(): void {
  ipcMain.handle('agent:list', () => ws.listAgents())
  ipcMain.handle('agent:get', (_, id: unknown) => ws.getAgent(id))
  ipcMain.handle('agent:create', (_, input: unknown) => ws.createAgent(input))
  ipcMain.handle('agent:duplicate', (_, id: unknown) => ws.duplicateAgent(id))
  ipcMain.handle('agent:update', (_, id: unknown, input: unknown) => ws.updateAgent(id, input))
  ipcMain.handle('agent:usage', () => ws.listAgentUsage())
  ipcMain.handle('agent:delete', (_, id: unknown) => ws.deleteAgent(id))

  ipcMain.handle('skill:list', () => ws.listSkills())
  ipcMain.handle('skill:get', (_, id: unknown) => ws.getSkill(id))
  ipcMain.handle('skill:create', (_, input: unknown) => ws.createSkill(input))
  ipcMain.handle('skill:update', (_, id: unknown, input: unknown) => ws.updateSkill(id, input))
  ipcMain.handle('skill:delete', (_, id: unknown) => ws.deleteSkill(id))

  ipcMain.handle('team:list', () => ws.listTeams())
  ipcMain.handle('team:get', (_, id: unknown) => ws.getTeam(id))
  ipcMain.handle('team:create', (_, input: unknown) => ws.createTeam(input))
  ipcMain.handle('team:update', (_, id: unknown, input: unknown) => ws.updateTeam(id, input))
  ipcMain.handle('team:delete', (_, id: unknown) => ws.deleteTeam(id))
  ipcMain.handle('member:list', (_, teamId: unknown) => ws.listMembers(teamId))
  ipcMain.handle('member:saveOrg', (_, teamId: unknown, members: unknown) =>
    ws.saveTeamOrg(teamId, members)
  )
  ipcMain.handle('member:usage', (_, id: unknown) => ws.memberUsage(id))
  ipcMain.handle('teamEntry:list', (_, teamId: unknown) => ws.listEntryWorkflows(teamId))
  ipcMain.handle('teamEntry:set', (_, teamId: unknown, entries: unknown) =>
    ws.setEntryWorkflows(teamId, entries)
  )
  ipcMain.handle('team:workflowProblems', (_, teamId: unknown) => ws.teamWorkflowProblems(teamId))
  ipcMain.handle('team:intakePreview', (_, teamId: unknown) => ws.intakePreview(teamId))
  ipcMain.handle('team:queue', (_, teamId: unknown) => ws.teamQueue(teamId))
  ipcMain.handle('team:queueCounts', () => ws.teamQueueCounts())
  ipcMain.handle('team:cancelQueue', (_, teamId: unknown, taskId?: unknown) =>
    ws.cancelTeamQueue(teamId, taskId)
  )
  ipcMain.handle('team:taskState', (_, taskId: unknown) => ws.taskTeamState(taskId))
  ipcMain.handle('task:dirChanges', (_, taskId: number, patch: TaskDirPatch) =>
    ws.taskDirChanges(taskId, patch)
  )
  ipcMain.handle('team:resend', (_, taskId: unknown) => ws.resendToTeam(taskId, 'app'))

  ipcMain.handle('workflow:list', () => ws.listWorkflows())
  ipcMain.handle('workflow:get', (_, id: unknown) => ws.getWorkflow(id))
  ipcMain.handle('workflow:editorContext', () => ws.workflowEditorContext())
  ipcMain.handle('workflow:pickDirectory', async (event, current: unknown) => {
    const options: Electron.OpenDialogOptions = {
      title: 'Pasta de trabalho',
      defaultPath: typeof current === 'string' && current ? current : undefined,
      properties: ['openDirectory']
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('workflow:create', (_, input: unknown) => ws.createWorkflow(input))
  ipcMain.handle('workflow:update', (_, id: unknown, input: unknown) =>
    ws.updateWorkflow(id, input)
  )
  ipcMain.handle('workflow:delete', (_, id: unknown) => ws.deleteWorkflow(id))
  ipcMain.handle('workflow:duplicate', (_, id: unknown) => ws.duplicateWorkflow(id))
  ipcMain.handle('workflow:suggestMemberMap', (_, id: unknown, teamId: unknown) =>
    ws.suggestWorkflowMembers(id, teamId)
  )
  ipcMain.handle(
    'workflow:linkTeam',
    (_, id: unknown, teamId: unknown, map: unknown, confirmed?: unknown) =>
      ws.linkWorkflowTeam(id, teamId, map, confirmed)
  )
  ipcMain.handle('workflow:unlinkTeam', (_, id: unknown, teamId: unknown) =>
    ws.unlinkWorkflowTeam(id, teamId)
  )
  ipcMain.handle('workflow:mergePreview', (_, input: unknown) => ws.previewWorkflowMerge(input))
  ipcMain.handle('workflow:merge', (_, input: unknown) => ws.mergeWorkflow(input))
  ipcMain.handle('workflow:run', (_, input: unknown) => {
    const taskId = (input as { task_id?: unknown } | null)?.task_id
    return ws.runWorkflow(input, taskId == null ? 'manual' : 'task', 'app')
  })

  ipcMain.handle('workflowRun:list', (_, filters: unknown) => ws.listRuns(filters ?? {}))
  ipcMain.handle('workflowRun:get', (_, id: unknown) => ws.getRunDetail(id))
  ipcMain.handle('workflowRun:log', (_, runId: unknown, stepId: unknown) =>
    ws.readStepLog(runId, stepId)
  )
  ipcMain.handle('workflowRun:times', (_, runId: unknown) => ws.getRunTimes(runId))
  ipcMain.handle('workflowRun:cancel', (_, id: unknown) => ws.cancelWorkflowRun(id))
  ipcMain.handle('workflowRun:setAutoMode', (_, id: unknown, on: unknown) =>
    ws.setRunAutoMode(id, on)
  )
  ipcMain.handle('workflowRun:resumeLoop', (_, id: unknown, action: unknown) =>
    ws.resumeWorkflowRun(id, action)
  )
  ipcMain.handle('workflowRun:retryStep', (_, id: unknown) => ws.retryStoppedStep(id))

  ipcMain.handle('projectDelivery:preview', (_, projectId: unknown, target: unknown) =>
    pd.previewProjectDelivery(projectId, target)
  )
  ipcMain.handle('projectDelivery:start', (_, input: unknown) => pd.startProjectDelivery(input))
  ipcMain.handle('projectDelivery:get', (_, projectId: unknown) => pd.getProjectDelivery(projectId))
  ipcMain.handle('projectDelivery:list', (_, filters: unknown) =>
    pd.listProjectDeliveries(filters ?? {})
  )
  ipcMain.handle('projectDelivery:pause', (_, id: unknown) => pd.pauseProjectDelivery(id))
  ipcMain.handle('projectDelivery:resume', (_, id: unknown, action: unknown, options: unknown) =>
    pd.resumeProjectDelivery(id, action, options)
  )
  ipcMain.handle('projectDelivery:stop', (_, id: unknown) => pd.stopProjectDelivery(id))

  ipcMain.handle('claude:status', () => ws.claudeStatus())
  ipcMain.handle('claude:pickBinary', async (event) => {
    const options: Electron.OpenDialogOptions = {
      title: 'Procurar o binário do Claude Code',
      defaultPath: homedir(),
      properties: ['openFile', 'showHiddenFiles']
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : result.filePaths[0]
    return path ? ws.chooseClaudeBinary(path) : null
  })
  ipcMain.handle('claude:discover', () => ws.discoverClaudeItems())
  ipcMain.handle('claude:discoverTools', (_, projectId: unknown) => ws.discoverTools(projectId))
  ipcMain.handle('claude:readItem', (_, path: unknown) => ws.readClaudeItem(path))
  ipcMain.handle('claude:showItem', (_, path: unknown) =>
    shell.showItemInFolder(ws.claudeItemFile(path))
  )
}
