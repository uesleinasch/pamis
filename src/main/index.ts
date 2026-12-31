import { closeIpc } from './ipcGate'
import { isIsoDate } from '@shared/archiveAge'
import {
  app,
  shell,
  BrowserWindow,
  clipboard,
  ipcMain,
  screen,
  globalShortcut,
  dialog,
  nativeTheme,
  protocol,
  session,
  type IpcMainInvokeEvent
} from 'electron'
import { copyFileSync, existsSync } from 'fs'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/512.png?asset'
import {
  HIDDEN_FLAG,
  QUICK_CAPTURE_FLAG,
  secondInstanceAction,
  shouldStartHidden,
  wantsQuickCapture
} from './launchArgs'
import { launcherPath } from './launcherPath'
import { execFile } from 'child_process'
import { homedir } from 'os'
import {
  isGnomeKeybindingCurrent,
  readGnomeKeybinding,
  shellQuote,
  writeGnomeKeybinding,
  renameGnomeKeybindings,
  type GnomeKeybinding,
  type GsettingsRun
} from './gnomeKeybinding'
import { createTray, destroyTray } from './tray'
import {
  checkHandyUpdate,
  getHandyStatus,
  handyShortcut,
  initHandy,
  installHandy,
  openHandy,
  setHandyEnabled,
  setHandyShortcut,
  shutdownHandy
} from './handy'
import { isAutostartEnabled, setAutostartEnabled } from './autostart'
import { initWorkflowRunner, resolveClaudeBinary, shutdownWorkflowRunner } from './workflowRunner'
import {
  findLegacyRegistrations,
  migrateRegistration,
  registrationArgs,
  registrationCommand,
  type ClaudeRunner
} from './mcpRegistration'
import { isSafeHttpUrl } from '@shared/externalUrl'
import {
  MENTION_EXPANDED_LIMIT,
  MENTION_MAX_QUERY,
  MENTION_TYPES,
  type MentionType
} from '@shared/mentions'
import { isThemePreference } from '@shared/themePreference'
import type { RendererErrorReport } from '@shared/rendererError'
import { guardRenderer } from './rendererGuard'
import { parseIpcArgs } from './ipcSchemas'
import {
  initDatabase,
  closeDatabase,
  createTask,
  listTasks,
  countTasks,
  countTasksByStatus,
  listActiveTasksLight,
  listRunningTasks,
  listTasksForSync,
  getTask,
  updateTask,
  updateTaskNotes,
  searchMentions,
  setTaskLocalExportPath,
  deleteTasks,
  getDescendantTaskIds,
  repairTaskTreeData,
  dependencyRefusal,
  archiveTask,
  listTaskIds,
  restoreArchived,
  taskTotals,
  unarchiveTask,
  setTasksArchived,
  updateTaskStatus,
  moveTasksToProject,
  startTask,
  stopTask,
  getTimeEntries,
  getActiveTimeEntry,
  resetTaskTimer,
  addManualTimeEntry,
  setTaskTotalTime,
  updateTimeEntry,
  deleteTimeEntry,
  listTimeEntriesRange,
  getPeriodStats,
  // Tags
  createTag,
  listTags,
  listTagsWithUsage,
  listTaskIdsWithTag,
  listTaskIdsWithContext,
  updateTag,
  mergeTags,
  getOrCreateTag,
  deleteTag,
  getTaskTags,
  setTaskTags,
  // Projects
  createProject,
  getGraphView,
  getProject,
  listProjects,
  updateProject,
  listWorkModesInUse,
  onWorkModeChange,
  deleteProject,
  listTaskIdsInProject,
  getProjectTasks,
  // Contexts
  createContext,
  listContexts,
  listContextsWithUsage,
  mergeContexts,
  updateContext,
  deleteContext,
  getTaskContexts,
  setTaskContexts,
  // Weekly Reviews
  createWeeklyReview,
  getWeeklyReview,
  listWeeklyReviews,
  getLastWeeklyReview,
  updateWeeklyReviewNotes,
  setWeeklyReviewStep,
  setWeeklyReviewCurrentStep,
  discardWeeklyReview,
  bumpWeeklyReviewCounter,
  completeWeeklyReview,
  getReviewPastWeek,
  getReviewHealthIndicators,
  // FASE 4.3: Blocos de Tempo
  createTimeBlock,
  getTimeBlocksForDate,
  getTimeBlocksForWeek,
  getTimeBlocksForRange,
  listCalendarTasks,
  listUnscheduledTasks,
  updateTimeBlock,
  deleteTimeBlock,
  // FASE 4: Horizontes GTD
  createArea,
  getArea,
  listAreas,
  updateArea,
  deleteArea,
  createGoal,
  getGoal,
  listGoals,
  updateGoal,
  deleteGoal,
  // FASE 2
  getSubtasks,
  addTaskHistory,
  getTaskHistory,
  getTaskLastCheckpoint,
  getTaskDependencies,
  getTaskDependents,
  addTaskDependency,
  removeTaskDependency,
  getTasksForDate,
  createNextRecurrence,
  getTasksDueForNotification,
  getTimeBlock,
  filterGcalSyncedIds,
  getNextOccurrences,
  atomically,
  afterCommit,
  getWorkflowPrefs,
  setWorkflowPrefs,
  getAppPrefs,
  setAppPrefs,
  listProjectMilestones,
  createProjectMilestone,
  updateProjectMilestone,
  setProjectMilestoneDone,
  deleteProjectMilestone,
  setTaskSequence
} from './database'
import { mergeTimeBlock, timeBlockError } from './calendarQueries'
import {
  connectGcal,
  disconnectGcal,
  getGcalStatus,
  isGcalAutoSyncOn,
  isGcalConnected,
  queueGcalDeletes,
  retryGcalDeletes,
  saveGcalCredentials,
  setGcalAutoSync,
  syncAllToGoogle,
  syncTaskToGoogle
} from './googleCalendar'
import {
  driveRootUrl,
  flushDrivePushes,
  getDriveStatus,
  onDriveStatus,
  scheduleDriveTaskPush,
  sendNotebookToDrive,
  sendToDrive,
  unlinkTaskFromDrive
} from './googleDrive'
import {
  disconnectJira,
  getJiraIssueFields,
  getJiraStatus,
  importJiraIssues,
  jiraNotionFilter,
  listJiraBoards,
  listJiraTransitions,
  onJiraBackgroundError,
  scheduleJiraDescriptionPush,
  scheduleJiraWorklogPush,
  getJiraChildren,
  captureJiraWorklogs,
  deleteJiraWorklogs,
  syncEditedTimeEntry,
  syncDeletedTimeEntry,
  searchJiraUsers,
  startJiraScheduler,
  stopJiraScheduler,
  saveJiraBoards,
  saveJiraCredentials,
  saveJiraMapping,
  saveJiraOptions,
  testJiraConnection,
  transitionJiraIssue,
  updateJiraIssueField,
  flushJiraDescriptionPushes
} from './jira'
import { flushNotebookSync } from './notebookService'
import { drainSyncs, trackSync } from './syncDrain'
import { bootNotices, runGuarded } from './bootGuard'
import { recoverFromDatabaseFailure } from './databaseFailure'
import type {
  DriveTarget,
  JiraCredentialsInput,
  JiraFieldInput,
  JiraImportResult,
  JiraOptionsInput,
  NotesOwner,
  ReviewCounterKey,
  ReviewStepKey,
  ReviewStepStatus,
  StatsPeriod
} from '@shared/types'
import type { StatusMapping } from './jiraPlan'
import {
  // Notion
  getNotionConfig,
  saveNotionSettings,
  clearNotionConfig,
  testNotionConnection,
  syncTaskToNotion,
  syncTaskNotesToNotion,
  syncAllTasks,
  findOrCreateDatabase,
  deleteTaskFromNotion,
  type NotionConfig
} from './notion'
import {
  saveNoteImage,
  registerAssetProtocol,
  ASSET_SCHEME,
  purgeDeletedNoteAssets
} from './notesAssets'
import { deleteTasksWithEffects as runTaskDeletion } from './taskDeletion'
import { deleteDrawingPreview, saveOwnerDrawing } from './drawingAssets'
import { exportTaskToLocal } from './localExport'
import {
  chooseBackupFolder,
  chooseSnapshotFolder,
  createBackup,
  discardRestoreStaging,
  getBackupStatus,
  inspectSnapshot,
  isBackupRunning,
  lockBackups,
  restoreSnapshot,
  runAutoBackupIfDue,
  stageSnapshot,
  unlockBackups
} from './backup'
import { pickDueNotifications } from './dueNotifications'
import { AUTO_BACKUP_KEEP } from '@shared/appPrefs'
import {
  publishFeed,
  showSystemNotification,
  startFeedRetention,
  stopFeedRetention,
  tellFeed,
  tellSyncError
} from './feedService'
import { startTimerGuard, stopTimerGuard } from './timerGuard'
import { registerFeedIpc } from './feedIpc'
import { registerGitIpc } from './gitIpc'
import { registerFilesIpc } from './filesIpc'
import { autoBackupFailedFeedInput } from './feedQueries'
import { localDateString } from '../shared/dueState'
import {
  ACCELERATOR_RULE,
  DEFAULT_CAPTURE_SHORTCUT,
  isValidAccelerator
} from '../shared/accelerator'
import type { AppPrefsStatus } from '../shared/appPrefs'
import { readMcpConfig, writeMcpConfig } from './mcp/store'
import { isMcpRunning, setCodeModePermission, startMcpServer, stopMcpServer } from './mcp/transport'
import { mcpStartSettled } from './mcp/startGate'
import { generateToken } from './mcp/config'
import { afterTaskWrite, registerWriteEffects } from './mcp/effects'
import { syncModelAgents } from './modelAgents'
import {
  InvalidClaudeSettings,
  areContextHooksOn,
  claudeSettingsFile,
  repairContextHooks,
  setContextHooks,
  type HookInstall
} from './contextHooks'
import { bridgeCommand } from './mcp/hook'
import { subtaskMoves, subtasksCreatedSummary } from './mcp/operationSummary'
import { createDrawingRenderBridge, waitFor, WINDOW_READY_WAIT_MS } from './drawingRenderBridge'
import { TASK_HISTORY_MAX_LIMIT } from './taskHistoryQueries'
import { historyNoteFromDoc } from './historyNote'
import type {
  MemoryAcceptOptions,
  MemoryDraft,
  MemoryEdit,
  MemorySaveOptions
} from '@shared/memory'
import type { HandyStatus, TaskHistoryView } from '@shared/types'
import type { DrawingRenderResult } from '@shared/drawingRender'
import {
  applyStatusChange as applyTaskStatusChange,
  startTaskTimer as startTaskTimerRule,
  type StatusChangeDeps
} from './taskStatusService'
import {
  disposeTerminalsForProjects,
  disposeTerminalsForTasks,
  killAllTerminals,
  registerTerminalIpc
} from './terminal'
import * as memory from './memoryService'
import { suggestFromTask } from './memorySuggestionService'
import { registerNotebookIpc } from './notebookIpc'
import { registerWorkflowIpc } from './workflowIpc'
import { initProjectDeliveries, stopDeliveriesOfProject } from './projectDeliveryService'
import { registerPackageIpc } from './packageIpc'
import {
  assertTaskDirConfirmed,
  assignTaskToTeam,
  cancelRunsOfTasks,
  countRunsOfTasks,
  getTeam as getWorkflowTeam,
  startWorkflowScheduler,
  stopWorkflowScheduler
} from './workflowService'
import { resolveUserDataOverride } from './devUserData'
import type {
  CreateTaskInput,
  UpdateTaskInput,
  TaskStatus,
  TaskListFilters,
  UpdateTagInput,
  CreateProjectInput,
  CreateMilestoneInput,
  UpdateMilestoneInput,
  UpdateProjectInput,
  ProjectStatus,
  CodeModePermission,
  McpStatus,
  CreateTimeBlockInput,
  UpdateTimeBlockInput,
  UnscheduledTaskFilters,
  FloatTimerData
} from '../shared/types'

// Protocolo custom para servir imagens locais das notas ao renderer.
// Precisa ser registrado como privilegiado ANTES do app 'ready'.
protocol.registerSchemesAsPrivileged([
  {
    scheme: ASSET_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
])

// Precisa vir antes da trava de instância única, que é por pasta de dados, e de qualquer leitura
// de app.getPath('userData').
app.setPath(
  'userData',
  resolveUserDataOverride({
    isPackaged: app.isPackaged,
    env: process.env,
    appData: app.getPath('appData'),
    exists: existsSync
  })
)

// Uma segunda instância abriria o mesmo SQLite e disputaria a porta do MCP. Sair aqui, antes
// de qualquer inicialização, é o que mantém a instância viva como dona única desses recursos.
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null
let floatWindow: BrowserWindow | null = null
let quickCaptureWindow: BrowserWindow | null = null
let currentTimers: FloatTimerData[] = []
let isQuitting = false
let startHidden = shouldStartHidden(process.argv) || wantsQuickCapture(process.argv)

// Dimensões da janela flutuante (lista com altura dinâmica)
const FLOAT_WIDTH = 300
const FLOAT_ROW_HEIGHT = 44
const FLOAT_FOOTER_HEIGHT = 44
const FLOAT_BORDERS = 2
const FLOAT_MAX_ROWS = 5

function floatHeightFor(count: number): number {
  const rows = Math.min(Math.max(count, 1), FLOAT_MAX_ROWS)
  return rows * FLOAT_ROW_HEIGHT + FLOAT_FOOTER_HEIGHT + FLOAT_BORDERS
}

let captureShortcut = DEFAULT_CAPTURE_SHORTCUT

function normalizeTaskIds(ids: number[]): number[] {
  const unique = new Set<number>()
  for (const id of ids) {
    if (Number.isInteger(id) && id > 0) {
      unique.add(id)
    }
  }
  return [...unique]
}

// Helper para sincronização automática com Notion
async function autoSyncToNotion(taskId: number): Promise<void> {
  const config = getNotionConfig()
  if (config?.autoSync && config.databaseId) {
    try {
      const task = getTask(taskId)
      if (task && jiraNotionFilter()(task)) {
        mainWindow?.webContents.send('notion:syncStart', task.name)
        await syncTaskToNotion(task)
        console.log('Tarefa sincronizada automaticamente:', task.name)
        mainWindow?.webContents.send('notion:syncSuccess', task.name)
      }
    } catch (error) {
      console.error('Erro na sincronização automática:', error)
      const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'
      mainWindow?.webContents.send('notion:syncError', errorMessage)
      tellSyncError('Notion', errorMessage)
    }
  }
}

let jiraImporting = false

async function runJiraImport(): Promise<JiraImportResult | null> {
  if (jiraImporting) return null
  jiraImporting = true
  mainWindow?.webContents.send('jira:syncStart')
  try {
    const result = await importJiraIssues()
    for (const taskId of result.taskIds) {
      autoSyncToGoogle(taskId)
      await autoSyncToNotion(taskId)
    }
    mainWindow?.webContents.send('tasks:refresh')
    mainWindow?.webContents.send('jira:syncSuccess')
    return result
  } catch (error) {
    console.error('[jira] erro na importação:', error)
    const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'
    mainWindow?.webContents.send('jira:syncError', errorMessage)
    tellSyncError('Jira', errorMessage)
    throw error
  } finally {
    jiraImporting = false
  }
}

async function runGoogleSync(taskId: number): Promise<void> {
  const label = getTask(taskId)?.name ?? `Tarefa #${taskId}`
  mainWindow?.webContents.send('gcal:syncStart', label)
  try {
    await syncTaskToGoogle(taskId)
    mainWindow?.webContents.send('gcal:syncSuccess', label)
  } catch (error) {
    console.error('[gcal] erro na sincronização:', error)
    const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'
    mainWindow?.webContents.send('gcal:syncError', errorMessage)
    tellSyncError('Google', errorMessage)
    throw error
  }
}

// Recebe só ids já filtrados por gcal_sync: depois de uma exclusão a task não existe mais para
// consultar, e o sync com a task ausente é justamente o que apaga os eventos dela. Exclusões vão
// mesmo com o auto-sync desligado — nenhum "Ressincronizar" alcança uma task que não existe mais.
function pushToGoogle(taskIds: number[]): void {
  if (taskIds.length === 0 || !isGcalConnected()) return
  void retryGcalDeletes()
  const autoSync = isGcalAutoSyncOn()
  for (const id of taskIds) {
    if (autoSync || !getTask(id)) runGoogleSync(id).catch(() => undefined)
  }
}

function autoSyncToGoogle(...taskIds: number[]): void {
  pushToGoogle(filterGcalSyncedIds(taskIds))
}

function autoSyncTask(taskId: number): Promise<void> {
  autoSyncToGoogle(taskId)
  scheduleJiraDescriptionPush(taskId)
  scheduleJiraWorklogPush(taskId)
  scheduleDriveTaskPush(taskId)
  return trackSync(autoSyncToNotion(taskId))
}

onDriveStatus((target, status) => mainWindow?.webContents.send('drive:status', target, status))

onJiraBackgroundError((error) => {
  console.error('[jira] erro na sincronização em segundo plano:', error)
  const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'
  mainWindow?.webContents.send('jira:syncError', errorMessage)
  tellSyncError('Jira', errorMessage)
})

async function afterJiraIssueChange(taskId: number): Promise<void> {
  mainWindow?.webContents.send('tasks:refresh')
  await autoSyncTask(taskId)
}

function withSubtasks(taskIds: number[]): number[] {
  return [...new Set([...taskIds, ...taskIds.flatMap((id) => getDescendantTaskIds(id))])]
}

// Vai mesmo com o auto-sync desligado: depois da exclusão nenhuma sincronização alcança a página.
function archiveInNotion(taskIds: number[]): void {
  if (!getNotionConfig()?.databaseId) return
  for (const id of taskIds) {
    deleteTaskFromNotion(id).catch((error) => {
      console.error(`Erro ao arquivar a tarefa ${id} no Notion:`, error)
      tellSyncError('Notion', error instanceof Error ? error.message : 'Erro desconhecido')
    })
  }
}

function deleteTasksWithEffects(taskIds: number[]): Promise<number[]> {
  return runTaskDeletion(taskIds, {
    withSubtasks,
    calendarIds: filterGcalSyncedIds,
    cancelRuns: cancelRunsOfTasks,
    disposeTerminals: disposeTerminalsForTasks,
    archiveInNotion,
    runningTimers: (ids) =>
      listRunningTasks()
        .map((task) => task.id)
        .filter((id) => ids.includes(id)),
    deleteRows: deleteTasks,
    notifyDeleted: (stoppedTimers) => {
      for (const id of stoppedTimers) sendToMain('timer:stopped', id)
      sendToMain('tasks:refresh')
    },
    removeFiles: async (ids) => {
      await Promise.all(ids.map((id) => deleteDrawingPreview({ kind: 'task', id })))
      await purgeDeletedNoteAssets()
    },
    deleteFromGoogle: (ids) => {
      pushToGoogle(ids)
      queueGcalDeletes(ids)
    }
  })
}

function deleteProjectWithEffects(id: number): void {
  const taskIds = listTaskIdsInProject(id)
  stopDeliveriesOfProject(id)
  deleteProject(id)
  disposeTerminalsForProjects([id])
  sendToMain('tasks:refresh')
  autoSyncToGoogle(...taskIds)
  void resyncTasksInNotion(taskIds)
}

// Renomear, mesclar ou excluir uma tag muda o multi_select das tarefas no Notion, que só é
// reescrito quando a tarefa inteira é sincronizada de novo.
async function resyncTasksInNotion(taskIds: number[]): Promise<void> {
  if (taskIds.length === 0) return
  const config = getNotionConfig()
  if (!config?.autoSync || !config.databaseId) return

  const label = `${taskIds.length} ${taskIds.length === 1 ? 'tarefa' : 'tarefas'}`
  mainWindow?.webContents.send('notion:syncStart', label)
  try {
    const allowed = jiraNotionFilter()
    for (const id of taskIds) {
      const task = getTask(id)
      if (task && allowed(task)) {
        await syncTaskToNotion(task)
      }
    }
    mainWindow?.webContents.send('notion:syncSuccess', label)
  } catch (error) {
    console.error('Erro ao ressincronizar tarefas após mudança de tag:', error)
    const message = error instanceof Error ? error.message : 'Erro desconhecido'
    mainWindow?.webContents.send('notion:syncError', message)
    tellSyncError('Notion', message)
  }
}

// ===================== FLOAT WINDOW =====================

function createFloatWindow(): void {
  if (floatWindow) {
    floatWindow.show()
    return
  }

  const display = screen.getPrimaryDisplay()
  const { width } = display.workAreaSize

  floatWindow = new BrowserWindow({
    width: FLOAT_WIDTH,
    height: floatHeightFor(currentTimers.length),
    x: width - FLOAT_WIDTH - 20,
    y: 20,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  guardRenderer(floatWindow, 'float')

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    floatWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#/float`)
  } else {
    floatWindow.loadFile(join(__dirname, '../renderer/index.html'), { hash: '/float' })
  }

  floatWindow.on('closed', () => {
    floatWindow = null
  })
}

function showFloatWindow(): void {
  if (!floatWindow) {
    createFloatWindow()
  }
  if (!floatWindow || floatWindow.isVisible()) return

  const pushState = (): void => {
    if (!floatWindow || floatWindow.isDestroyed()) return
    floatWindow.setSize(FLOAT_WIDTH, floatHeightFor(currentTimers.length))
    if (currentTimers.length > 0) {
      floatWindow.webContents.send('float:update', currentTimers)
    } else {
      floatWindow.webContents.send('float:clear')
    }
  }

  if (floatWindow.webContents.isLoading()) {
    floatWindow.webContents.once('did-finish-load', () => {
      floatWindow?.show()
      pushState()
    })
  } else {
    floatWindow.show()
    pushState()
  }
}

function hideFloatWindow(): void {
  if (floatWindow) {
    floatWindow.hide()
  }
}

function clearFloatWindowState(): void {
  currentTimers = []
  if (floatWindow && !floatWindow.isDestroyed()) {
    floatWindow.destroy()
    floatWindow = null
  }
}

function updateFloatWindow(timers: FloatTimerData[]): void {
  currentTimers = timers
  const mainHidden = !mainWindow?.isVisible() || mainWindow.isMinimized()
  if (timers.length > 0 && mainHidden && !floatWindow?.isVisible()) showFloatWindow()
  if (floatWindow && !floatWindow.isDestroyed() && floatWindow.isVisible()) {
    // Redimensionar a cada tick repinta a janela transparente sem necessidade.
    const [, currentHeight] = floatWindow.getSize()
    const nextHeight = floatHeightFor(timers.length)
    if (currentHeight !== nextHeight) {
      floatWindow.setSize(FLOAT_WIDTH, nextHeight)
    }
    floatWindow.webContents.send('float:update', timers)
  }
}

// ===================== QUICK CAPTURE WINDOW =====================

function createQuickCaptureWindow(): void {
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
    quickCaptureWindow.focus()
    return
  }

  const display = screen.getPrimaryDisplay()
  const { width, height } = display.workAreaSize

  quickCaptureWindow = new BrowserWindow({
    width: 400,
    height: 140,
    x: Math.round(width / 2 - 200),
    y: Math.round(height / 3),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  guardRenderer(quickCaptureWindow, 'captura')

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    quickCaptureWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#/quick-capture`)
  } else {
    quickCaptureWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      hash: '/quick-capture'
    })
  }

  quickCaptureWindow.once('ready-to-show', () => {
    quickCaptureWindow?.show()
  })

  quickCaptureWindow.on('blur', () => {
    if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
      quickCaptureWindow.close()
    }
  })

  quickCaptureWindow.on('closed', () => {
    quickCaptureWindow = null
    session.defaultSession.flushStorageData()
  })
}

function tryRegisterCapture(accelerator: string): boolean {
  try {
    return globalShortcut.register(accelerator, () => {
      createQuickCaptureWindow()
    })
  } catch (error) {
    console.error('Erro ao registrar atalho global:', error)
    return false
  }
}

function usesGnomeKeybinding(): boolean {
  return (
    process.platform === 'linux' &&
    process.env.XDG_SESSION_TYPE === 'wayland' &&
    /gnome/i.test(process.env.XDG_CURRENT_DESKTOP ?? '')
  )
}

const runGsettings: GsettingsRun = (args) =>
  new Promise((resolve, reject) => {
    execFile('gsettings', args, { timeout: 5000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message))
      else resolve(stdout)
    })
  })

function quickCaptureCommand(): string {
  const parts = app.isPackaged
    ? [shellQuote(launcherPath())]
    : [
        'env',
        'ELECTRON_DISABLE_SANDBOX=1',
        shellQuote(process.execPath),
        shellQuote(app.getAppPath())
      ]
  return [...parts, QUICK_CAPTURE_FLAG].join(' ')
}

function registerGlobalShortcut(): void {
  captureShortcut = getAppPrefs().captureShortcut
  if (usesGnomeKeybinding()) {
    renameGnomeKeybindings(runGsettings).catch((error) => {
      console.error('[atalho] não foi possível renomear os atalhos do GNOME:', error)
    })
    return
  }
  if (!tryRegisterCapture(captureShortcut)) {
    console.error(`Atalho da captura recusado pelo sistema: ${captureShortcut}`)
  }
}

async function appPrefsStatus(): Promise<AppPrefsStatus> {
  const prefs = getAppPrefs()
  if (!usesGnomeKeybinding()) {
    return { ...prefs, captureShortcutActive: globalShortcut.isRegistered(captureShortcut) }
  }
  let current: GnomeKeybinding | null = null
  try {
    current = await readGnomeKeybinding(runGsettings)
  } catch (error) {
    console.error('[atalho] não foi possível ler os atalhos do GNOME:', error)
  }
  return {
    ...prefs,
    captureShortcutActive: isGnomeKeybindingCurrent(
      current,
      prefs.captureShortcut,
      quickCaptureCommand()
    )
  }
}

async function changeCaptureShortcut(accelerator: unknown): Promise<AppPrefsStatus> {
  if (!isValidAccelerator(accelerator)) {
    throw new Error(`Atalho inválido. ${ACCELERATOR_RULE}`)
  }
  if (accelerator === handyShortcut()) throw new Error('Esse atalho já liga o ditado.')
  if (usesGnomeKeybinding()) {
    try {
      await writeGnomeKeybinding(runGsettings, accelerator, quickCaptureCommand())
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`Não foi possível definir o atalho no sistema: ${detail}`, { cause: error })
    }
  } else if (accelerator !== captureShortcut) {
    const previous = captureShortcut
    if (globalShortcut.isRegistered(previous)) globalShortcut.unregister(previous)
    if (!tryRegisterCapture(accelerator)) {
      tryRegisterCapture(previous)
      throw new Error('O sistema recusou esse atalho. Ele pode estar em uso por outro programa.')
    }
  } else if (!globalShortcut.isRegistered(accelerator) && !tryRegisterCapture(accelerator)) {
    throw new Error('O sistema recusou esse atalho. Ele pode estar em uso por outro programa.')
  }
  captureShortcut = accelerator
  setAppPrefs({ captureShortcut: accelerator })
  return appPrefsStatus()
}

// ===================== MAIN WINDOW =====================

function revealMainWindow(route?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    startHidden = false
    createWindow(route)
    return
  }

  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  hideFloatWindow()
}

function navigateMainWindow(route: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    revealMainWindow(route)
    return
  }
  revealMainWindow()
  mainWindow.webContents.send('app:navigate', route)
}

function deliverDictation(text: string): void {
  const target = BrowserWindow.getFocusedWindow()
  if (target && !target.isDestroyed() && target !== floatWindow) {
    target.webContents.insertText(text)
    return
  }
  clipboard.writeText(text)
  try {
    showSystemNotification('Ditado copiado', 'Cole com Ctrl+V onde quiser.')
  } catch (error) {
    console.error('[handy] aviso do ditado:', error)
  }
}

function sendHandyStatus(status: HandyStatus): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('handy:status', status)
  }
}

// Em AppImage o process.execPath aponta para o volume temporário montado, que some quando este
// processo sai; APPIMAGE guarda o caminho real do arquivo distribuído.
function relaunchApp(): void {
  const args = process.argv.slice(1).filter((arg) => arg !== HIDDEN_FLAG)
  app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args } : { args })
  app.exit(0)
}

function quitApp(): void {
  isQuitting = true
  app.quit()
}

function createWindow(route?: string): void {
  mainWindow = new BrowserWindow({
    width: 1024,
    height: 700,
    minWidth: 400,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    title: 'Pamis',
    icon: icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // O float e os avisos de time leak vêm do timer desta janela, que roda escondida na bandeja.
      backgroundThrottling: false
    }
  })
  guardRenderer(mainWindow, 'principal')

  mainWindow.on('ready-to-show', () => {
    if (startHidden) {
      startHidden = false
      return
    }
    mainWindow?.show()
  })

  mainWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    mainWindow?.hide()
    // hide() não emite 'minimize', então o float precisa ser acionado aqui — é justamente
    // ao esconder a janela com um timer rodando que ele importa.
    if (currentTimers.length > 0) {
      showFloatWindow()
    }
  })

  mainWindow.on('minimize', () => {
    if (currentTimers.length > 0) {
      showFloatWindow()
    }
  })

  mainWindow.on('restore', () => {
    hideFloatWindow()
  })

  mainWindow.on('show', () => {
    hideFloatWindow()
  })

  mainWindow.on('focus', () => {
    hideFloatWindow()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isSafeHttpUrl(details.url)) void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    const url = process.env['ELECTRON_RENDERER_URL']
    mainWindow.loadURL(route ? `${url}#${route}` : url)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'), route ? { hash: route } : {})
  }
}

// ===================== MCP SERVER =====================

const BRIDGE_FILE = 'mcp-bridge.js'

// A ponte é registrada no cliente MCP por caminho absoluto, então ele precisa sobreviver a
// atualizações do app e, no AppImage, ao volume temporário onde a instalação vive. Copiar para
// o userData a cada boot resolve o script; o executável registrado vem de launcherPath.
function ensureBridgeScript(): string {
  const target = join(app.getPath('userData'), BRIDGE_FILE)
  try {
    copyFileSync(join(__dirname, BRIDGE_FILE), target)
  } catch (error) {
    console.error('[mcp] falha ao publicar a ponte stdio:', error)
  }
  return target
}

const contextHooks = (): [string, HookInstall] => [
  claudeSettingsFile(homedir()),
  { bridge: join(app.getPath('userData'), BRIDGE_FILE), command: `${bridgeCommand()} hook` }
]

function buildMcpStatus(): McpStatus {
  const config = readMcpConfig()
  const bridge = join(app.getPath('userData'), BRIDGE_FILE)
  return {
    enabled: config.enabled,
    running: isMcpRunning(),
    port: config.port,
    token: config.token,
    command: registrationCommand(launcherPath(), bridge),
    codeMode: config.codeMode,
    codeModePermission: config.codeModePermission,
    contextHooks: areContextHooksOn(...contextHooks())
  }
}

async function claudeRunner(): Promise<ClaudeRunner | null> {
  const binary = await resolveClaudeBinary()
  if (!binary) return null
  return (args) =>
    new Promise((resolve) => {
      execFile(binary, args, { timeout: 30_000, cwd: homedir() }, (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        resolve({ code, output: `${stdout}\n${stderr}` })
      })
    })
}

// ===================== IPC HANDLERS =====================

const drawingRenderBridge = createDrawingRenderBridge(async (requestId, payload) => {
  const win = await waitFor(
    () =>
      mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()
        ? mainWindow
        : null,
    WINDOW_READY_WAIT_MS
  )
  if (!win) return false
  win.webContents.send('drawing:renderRequest', requestId, payload)
  return true
})

const statusChangeDeps: StatusChangeDeps = {
  getTask,
  getSubtasks,
  updateTaskStatus,
  stopTimer: (id) => {
    stopTask(id)
    afterCommit(() => sendToMain('timer:stopped', id))
  },
  createNextRecurrence,
  getNextOccurrences,
  deleteTasks: (ids) =>
    afterCommit(() => {
      deleteTasksWithEffects(ids).catch((error) =>
        console.error('Erro ao apagar a próxima recorrência:', error)
      )
    }),
  getTaskDependents,
  syncCalendar: (ids) => afterCommit(() => autoSyncToGoogle(...ids)),
  autoSync: (id) =>
    afterCommit(() => {
      autoSyncTask(id)
    }),
  notifyUnblocked: (id, name) =>
    afterCommit(() => {
      sendToMain('task:unblocked', id, name)
      tellFeed({
        origin: 'sistema',
        title: `Tarefa desbloqueada: #${id} ${name}`,
        body: 'Não depende mais de nenhuma tarefa aberta.',
        task_id: id
      })
    }),
  suggestMemory: (id, closed) => afterCommit(() => suggestFromTask(id, closed))
}

function sendToMain(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args)
}

function applyStatusChange(id: number, status: TaskStatus): void {
  atomically(() => applyTaskStatusChange(statusChangeDeps, id, status))
}

function startTaskTimer(id: number): boolean {
  return atomically(() =>
    startTaskTimerRule(
      {
        ...statusChangeDeps,
        hasOpenEntry: (taskId) => Boolean(getActiveTimeEntry(taskId)),
        startTimer: startTask
      },
      id
    )
  )
}

async function setGcalSync(taskId: number, enabled: boolean): Promise<void> {
  updateTask(taskId, { gcal_sync: enabled })
  await runGoogleSync(taskId)
}

async function syncTaskToNotionNow(taskId: number): Promise<unknown> {
  const task = getTask(taskId)
  if (!task) throw new Error('Tarefa não encontrada')
  return syncTaskToNotion(task)
}

async function transitionJira(taskId: number, transitionId: string): Promise<void> {
  await transitionJiraIssue(taskId, transitionId)
  await afterJiraIssueChange(taskId)
}

async function exportTaskLocal(taskId: number): Promise<boolean> {
  const task = getTask(taskId)
  if (!task || !task.local_export_path) return false
  await exportTaskToLocal(task, task.local_export_path)
  return true
}

function resetTaskTime(id: number): void {
  const worklogs = captureJiraWorklogs(id)
  resetTaskTimer(id)
  deleteJiraWorklogs(worklogs)
  autoSyncTask(id)
}

function editTimeEntry(id: number, startIso: string, endIso: string): number {
  const { taskId, worklogId } = updateTimeEntry(id, startIso, endIso)
  syncEditedTimeEntry(taskId, id, worklogId)
  autoSyncTask(taskId)
  return taskId
}

function removeTimeEntry(id: number): number {
  const { taskId, worklogId } = deleteTimeEntry(id)
  syncDeletedTimeEntry(taskId, worklogId)
  autoSyncTask(taskId)
  return taskId
}

type IpcListener = (event: IpcMainInvokeEvent, ...args: never[]) => unknown

function handle(channel: string, listener: IpcListener): void {
  ipcMain.handle(channel, (event, ...args) =>
    listener(event, ...(parseIpcArgs(channel, args) as never[]))
  )
}

function setupIpcHandlers(): void {
  registerTerminalIpc(() => mainWindow)
  registerNotebookIpc(() => mainWindow)
  registerWorkflowIpc()
  registerPackageIpc()
  // Window controls
  handle('window:minimize', () => mainWindow?.minimize())
  handle('window:maximize', () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow?.maximize()
    }
  })
  handle('window:close', () => mainWindow?.close())

  // Task CRUD
  handle('task:create', (_, { team_id, ...data }: CreateTaskInput) => {
    if (team_id != null) getWorkflowTeam(team_id)
    const task = atomically(() => {
      const created = createTask(data)
      if (team_id != null) assignTaskToTeam(created.id, team_id, 'app')
      return created
    })
    autoSyncTask(task.id)
    mainWindow?.webContents.send('tasks:refresh')
    return getTask(task.id) ?? task
  })
  handle('task:list', (_, filters?: TaskListFilters) => listTasks(filters))
  handle('task:count', (_, filters?: TaskListFilters) => countTasks(filters))
  handle('task:statusCounts', (_, filters?: TaskListFilters) => countTasksByStatus(filters))
  handle('task:listActiveLight', () => listActiveTasksLight())
  handle('task:listRunning', () => listRunningTasks())
  handle('task:get', (_, id: number) => getTask(id))
  handle(
    'task:update',
    (
      _,
      id: number,
      { status, team_id, ...data }: UpdateTaskInput,
      options?: { confirmDir?: boolean }
    ) => {
      if (data.project_id !== undefined) {
        assertTaskDirConfirmed(id, { project_id: data.project_id }, options?.confirmDir)
      }
      const previous = data.parent_task_id === undefined ? undefined : getTask(id)
      atomically(() => {
        if (team_id !== undefined) assignTaskToTeam(id, team_id, 'app')
        if (status !== undefined) applyStatusChange(id, status)
        updateTask(id, data)
        if (previous) {
          for (const move of subtaskMoves(previous, data.parent_task_id)) {
            addTaskHistory({ ...move, kind: 'operation' }, 'app')
          }
        }
      })
      if (previous) sendToMain('tasks:refresh')
      autoSyncTask(id)
    }
  )
  handle('task:updateNotes', (_, id: number, notes: string | null) => {
    updateTaskNotes(id, notes)
    scheduleJiraDescriptionPush(id)
    scheduleDriveTaskPush(id)
  })
  handle(
    'drawing:save',
    async (_, taskId: number, drawing: string | null, preview: Uint8Array | null) => {
      await saveOwnerDrawing({ kind: 'task', id: taskId }, { drawing, preview })
      scheduleDriveTaskPush(taskId)
    }
  )
  handle('drawing:renderResult', (_, requestId: string, result: DrawingRenderResult) =>
    drawingRenderBridge.resolve(requestId, result)
  )
  handle('notes:searchMentions', (_, query: unknown, type: unknown) => {
    const text = typeof query === 'string' ? query.slice(0, MENTION_MAX_QUERY) : ''
    return MENTION_TYPES.includes(type as MentionType)
      ? searchMentions(text, { type: type as MentionType, limit: MENTION_EXPANDED_LIMIT })
      : searchMentions(text)
  })
  handle(
    'notes:saveImage',
    (_, owner: NotesOwner, bytes: Uint8Array, filename: string, mime: string) =>
      saveNoteImage(owner, bytes, filename, mime)
  )
  // Escolhe (via diálogo) o arquivo de exportação local, persiste o caminho e exporta.
  handle('notes:exportLocalChoose', async (_, taskId: number) => {
    const task = getTask(taskId)
    if (!task) return null
    const safeName = (task.name || 'task').replace(/[^\w\-. ]+/g, '_').trim() || 'task'
    const result = await dialog.showSaveDialog({
      title: 'Salvar nota localmente',
      defaultPath: task.local_export_path || `${safeName}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (result.canceled || !result.filePath) return null
    setTaskLocalExportPath(taskId, result.filePath)
    await exportTaskToLocal({ ...task, local_export_path: result.filePath }, result.filePath)
    return result.filePath
  })
  // Reexporta silenciosamente se a task já tem um caminho local configurado.
  handle('notes:exportLocal', (_, taskId: number) => exportTaskLocal(taskId))
  handle('task:delete', async (_, id: number) => {
    await deleteTasksWithEffects(normalizeTaskIds([id]))
  })
  handle('task:bulkDelete', async (_, ids: number[]) => {
    await deleteTasksWithEffects(normalizeTaskIds(ids))
  })
  handle('task:countArchivedBefore', (_, cutoff: string) =>
    isIsoDate(cutoff) ? countTasks({ archived: true, archivedBefore: cutoff }) : 0
  )
  handle('task:countActiveRuns', (_, target: number[] | string) => {
    if (typeof target !== 'string') return countRunsOfTasks(withSubtasks(normalizeTaskIds(target)))
    if (!isIsoDate(target)) return 0
    return countRunsOfTasks(withSubtasks(listTaskIds({ archived: true, archivedBefore: target })))
  })
  handle('task:deleteArchivedBefore', async (_, cutoff: string) => {
    if (!isIsoDate(cutoff)) throw new Error('Data de corte inválida.')
    const taskIds = listTaskIds({ archived: true, archivedBefore: cutoff })
    await deleteTasksWithEffects(taskIds)
    return taskIds.length
  })
  handle('task:bulkUpdateStatus', (_, ids: number[], status: TaskStatus) => {
    const refused: string[] = []
    for (const id of normalizeTaskIds(ids)) {
      try {
        applyStatusChange(id, status)
      } catch (error) {
        refused.push(`#${id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (refused.length > 0) {
      throw new Error(`Não foi possível mudar ${refused.length} tarefa(s). ${refused.join('; ')}`)
    }
  })
  handle(
    'task:bulkMoveToProject',
    (_, ids: number[], projectId: number | null, options?: { confirmDir?: boolean }) => {
      const taskIds = normalizeTaskIds(ids)
      if (taskIds.length === 0) return

      for (const id of taskIds)
        assertTaskDirConfirmed(id, { project_id: projectId }, options?.confirmDir)
      moveTasksToProject(taskIds, projectId)
      for (const id of taskIds) {
        autoSyncTask(id)
      }
    }
  )

  // Archive
  handle('task:archive', (_, id: number) => {
    archiveTask(id)
    mainWindow?.webContents.send('tasks:refresh')
    autoSyncTask(id)
  })
  handle('task:unarchive', (_, id: number) => {
    unarchiveTask(id)
    autoSyncTask(id)
  })
  handle('task:totals', (_, filters: TaskListFilters) => taskTotals(filters ?? {}))
  handle('task:restoreArchived', (_, entries: { id: number; archived_at: string | null }[]) => {
    const valid = (Array.isArray(entries) ? entries : []).filter(
      (entry) => Number.isInteger(entry?.id) && entry.id > 0
    )
    restoreArchived(
      valid.map((entry) => ({
        id: entry.id,
        archived_at: typeof entry.archived_at === 'string' ? entry.archived_at : null
      }))
    )
    for (const entry of valid) autoSyncTask(entry.id)
  })
  handle('task:bulkSetArchived', (_, ids: number[], archived: boolean) => {
    const taskIds = normalizeTaskIds(ids)
    if (taskIds.length === 0) return

    setTasksArchived(taskIds, archived === true)
    mainWindow?.webContents.send('tasks:refresh')
    for (const id of taskIds) {
      autoSyncTask(id)
    }
  })

  // Timer
  handle('task:start', (_, id: number) => {
    startTaskTimer(id)
  })
  handle('task:stop', (_, id: number) => {
    const result = stopTask(id)
    autoSyncTask(id)
    return result
  })
  handle('task:reset', (_, id: number) => resetTaskTime(id))
  handle('task:addManualTime', (_, id: number, seconds: number) => {
    addManualTimeEntry(id, seconds)
    autoSyncTask(id)
  })
  handle('task:setTotalTime', (_, id: number, seconds: number) => {
    setTaskTotalTime(id, seconds)
    autoSyncTask(id)
  })

  // Status
  handle('task:updateStatus', (_, id: number, status: TaskStatus) => applyStatusChange(id, status))

  // Time Entries
  handle('task:getTimeEntries', (_, taskId: number) => getTimeEntries(taskId))
  handle(
    'task:history',
    (_, taskId: number, includeSubtasks: boolean): TaskHistoryView => ({
      entries: getTaskHistory({
        taskId,
        includeSubtasks,
        limit: TASK_HISTORY_MAX_LIMIT,
        withBody: true
      }),
      lastCheckpoint: getTaskLastCheckpoint(taskId)
    })
  )
  handle('task:addHistory', (_, taskId: number, doc: string) =>
    addTaskHistory(
      { task_id: taskId, kind: 'note', ...historyNoteFromDoc(String(doc ?? '')) },
      'app'
    )
  )
  handle('timeEntry:update', (_, id: number, startIso: string, endIso: string) => {
    editTimeEntry(id, startIso, endIso)
  })
  handle('timeEntry:listRange', (_, fromIso: string, toIso: string) =>
    listTimeEntriesRange(fromIso, toIso)
  )
  handle('timeEntry:delete', (_, id: number) => {
    removeTimeEntry(id)
  })
  handle('task:getActiveTimeEntry', (_, taskId: number) => getActiveTimeEntry(taskId))

  // Notifications
  handle('notification:show', (_, title: string, body: string, taskId?: number) => {
    tellFeed({ origin: 'sistema', title, body, task_id: taskId ?? null })
  })

  // Float window controls
  handle('float:updateTimer', (_, timers: FloatTimerData[]) => {
    updateFloatWindow(timers)
  })
  handle('float:clearTimer', () => {
    clearFloatWindowState()
    hideFloatWindow()
  })
  handle('float:restore', () => revealMainWindow())
  handle('float:stopTimer', async (_, taskId: number) => {
    const result = await stopTask(taskId)
    autoSyncTask(taskId)
    mainWindow?.webContents.send('timer:stopped', taskId)
    return result
  })
  handle('float:openTask', (_, taskId: number) => {
    if (!Number.isInteger(taskId) || taskId <= 0) return
    navigateMainWindow(`/task/${taskId}`)
  })
  handle('float:stopAll', async () => {
    const ids = currentTimers.map((t) => t.taskId)
    for (const id of ids) {
      await stopTask(id)
      autoSyncTask(id)
      mainWindow?.webContents.send('timer:stopped', id)
    }
  })

  // Statistics
  handle('stats:period', (_, period: StatsPeriod) =>
    getPeriodStats({
      start: String(period?.start ?? ''),
      end: String(period?.end ?? ''),
      projectId: Number.isInteger(period?.projectId) ? Number(period.projectId) : null
    })
  )
  handle('report:weeklyPDF', async (_, range?: { start?: unknown; end?: unknown }) => {
    if (!mainWindow) return false
    const day = (value: unknown): string | null =>
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
    const start = day(range?.start)
    const end = day(range?.end)
    const { filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath:
        start && end
          ? `pamis-dashboard-${start}_${end}.pdf`
          : `pamis-relatorio-${new Date().toISOString().split('T')[0]}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (!filePath) return false
    const data = await mainWindow.webContents.printToPDF({
      printBackground: true,
      landscape: true
    })
    const { writeFile } = await import('fs/promises')
    await writeFile(filePath, data)
    shell.openPath(filePath)
    return true
  })

  // Tags
  handle('tag:create', (_, name: string, color?: string) => createTag(name, color))
  handle('tag:list', () => listTags())
  handle('tag:getOrCreate', (_, name: string) => getOrCreateTag(name))
  handle('tag:listWithUsage', () => listTagsWithUsage())
  handle('tag:update', (_, id: number, data: UpdateTagInput) => {
    updateTag(id, data)
    resyncTasksInNotion(listTaskIdsWithTag(id))
  })
  handle('tag:merge', (_, sourceId: number, targetId: number) => {
    const affected = mergeTags(sourceId, targetId)
    resyncTasksInNotion(affected)
    return affected.length
  })
  handle('tag:delete', (_, id: number) => {
    const affected = listTaskIdsWithTag(id)
    deleteTag(id)
    resyncTasksInNotion(affected)
  })
  handle('tag:getTaskTags', (_, taskId: number) => getTaskTags(taskId))
  handle('tag:setTaskTags', (_, taskId: number, tagIds: number[]) => {
    setTaskTags(taskId, tagIds)
    autoSyncTask(taskId)
  })

  // ===================== PROJECTS =====================
  handle('project:create', (_, data: CreateProjectInput) => createProject(data))
  handle('project:get', (_, id: number) => getProject(id))
  handle('project:list', (_, status?: ProjectStatus) => listProjects(status))
  handle('project:update', (_, id: number, data: UpdateProjectInput) => updateProject(id, data))
  handle('project:delete', (_, id: number) => deleteProjectWithEffects(id))
  handle('project:getTasks', (_, projectId: number) => getProjectTasks(projectId))

  handle('graph:load', () => getGraphView())

  handle('memory:list', () => memory.listMemory())
  handle('memory:create', (_, draft: MemoryDraft, options?: MemorySaveOptions) =>
    memory.createMemory(draft, options)
  )
  handle('memory:update', (_, id: number, edit: MemoryEdit) => memory.editMemory(id, edit))
  handle('memory:pin', (_, id: number, pinned: boolean) => memory.pinMemory(id, pinned))
  handle('memory:keep', (_, id: number) => memory.keepMemory(id))
  handle('memory:confirm', (_, id: number) => memory.confirmMemory(id))
  handle('memory:delete', (_, id: number) => memory.removeMemory(id))
  handle('memory:suggestions', () => memory.listMemorySuggestions())
  handle('memory:countSuggestions', () => memory.countMemorySuggestions())
  handle('memory:accept', (_, id: number, options?: MemoryAcceptOptions) =>
    memory.acceptMemorySuggestion(id, options)
  )
  handle('memory:refuse', (_, id: number) => memory.refuseMemorySuggestion(id))

  handle('project:setSequence', (_, projectId: number, taskIds: number[]) => {
    setTaskSequence({ kind: 'project', id: projectId }, taskIds)
    sendToMain('tasks:refresh')
  })

  const afterMilestoneChange = <T>(result: T): T => {
    mainWindow?.webContents.send('tasks:refresh')
    return result
  }
  handle('milestone:list', (_, projectId: number) => listProjectMilestones(projectId))
  handle('milestone:create', (_, input: CreateMilestoneInput) =>
    afterMilestoneChange(createProjectMilestone(input))
  )
  handle('milestone:update', (_, id: number, patch: UpdateMilestoneInput) =>
    afterMilestoneChange(updateProjectMilestone(id, patch))
  )
  handle('milestone:setDone', (_, id: number, done: boolean) =>
    afterMilestoneChange(setProjectMilestoneDone(id, done))
  )
  handle('milestone:delete', (_, id: number) => {
    afterMilestoneChange(deleteProjectMilestone(id))
  })

  // ===================== CONTEXTS =====================
  handle('context:create', (_, name: string, icon?: string, color?: string) =>
    createContext(name, icon, color)
  )
  handle('context:list', () => listContexts())
  handle('context:listWithUsage', () => listContextsWithUsage())
  handle('context:merge', (_, sourceId: number, targetId: number) => {
    const affected = mergeContexts(sourceId, targetId)
    resyncTasksInNotion(affected)
    return affected.length
  })
  handle(
    'context:update',
    (_, id: number, data: { name?: string; icon?: string; color?: string }) => {
      updateContext(id, data)
      if (data.name !== undefined) resyncTasksInNotion(listTaskIdsWithContext(id))
    }
  )
  handle('context:delete', (_, id: number) => {
    const affected = listTaskIdsWithContext(id)
    deleteContext(id)
    resyncTasksInNotion(affected)
  })
  handle('context:getTaskContexts', (_, taskId: number) => getTaskContexts(taskId))
  handle('context:setTaskContexts', (_, taskId: number, contextIds: number[]) => {
    setTaskContexts(taskId, contextIds)
    autoSyncTask(taskId)
  })

  // ===================== WEEKLY REVIEWS =====================
  handle('review:create', () => createWeeklyReview())
  handle('review:get', (_, id: number) => getWeeklyReview(id))
  handle('review:list', () => listWeeklyReviews())
  handle('review:getLast', () => getLastWeeklyReview())
  handle('review:updateNotes', (_, id: number, notes: string) => updateWeeklyReviewNotes(id, notes))
  handle('review:setStep', (_, id: number, key: ReviewStepKey, status: ReviewStepStatus | null) =>
    setWeeklyReviewStep(id, key, status)
  )
  handle('review:setCurrentStep', (_, id: number, key: ReviewStepKey) =>
    setWeeklyReviewCurrentStep(id, key)
  )
  handle('review:discard', (_, id: number) => discardWeeklyReview(id))
  handle('review:bumpCounter', (_, id: number, key: ReviewCounterKey, taskId?: number) =>
    bumpWeeklyReviewCounter(id, key, taskId)
  )
  handle('review:complete', (_, id: number, notes?: string) => completeWeeklyReview(id, notes))
  handle('review:pastWeek', () => getReviewPastWeek())
  handle('review:healthIndicators', () => getReviewHealthIndicators())

  // ===================== QUICK CAPTURE =====================
  handle('quickCapture:open', () => {
    createQuickCaptureWindow()
  })
  handle('quickCapture:capture', (_, name: string) => {
    const task = createTask({ name })
    autoSyncTask(task.id)
    mainWindow?.webContents.send('tasks:refresh')
    tellFeed({
      origin: 'sistema',
      sub_origin: 'Captura rápida',
      title: `Capturado no Inbox: ${task.name}`,
      body: 'Criada pela captura rápida, sem projeto nem contexto.',
      task_id: task.id
    })
    return task
  })
  handle('quickCapture:close', () => {
    if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
      quickCaptureWindow.close()
    }
  })

  // Notion Integration
  handle('notion:getConfig', () => getNotionConfig())
  handle('notion:saveConfig', (_, config: NotionConfig) => saveNotionSettings(config))
  handle('notion:clearConfig', () => clearNotionConfig())
  handle('notion:testConnection', () => testNotionConnection())
  handle('notion:syncTask', (_, taskId: number) => syncTaskToNotionNow(taskId))
  handle('notion:syncTaskNotes', async (_, taskId: number) => {
    const task = getTask(taskId)
    if (!task) throw new Error('Tarefa não encontrada')
    mainWindow?.webContents.send('notion:syncStart', task.name)
    try {
      await syncTaskNotesToNotion(task)
      mainWindow?.webContents.send('notion:syncSuccess', task.name)
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'
      mainWindow?.webContents.send('notion:syncError', errorMessage)
      tellSyncError('Notion', errorMessage)
      throw error
    }
  })
  handle('notion:syncAllTasks', async () => {
    const tasks = listTasksForSync().filter(jiraNotionFilter())
    return syncAllTasks(tasks)
  })
  handle('notion:createDatabase', () => findOrCreateDatabase())

  // ===================== FASE 2: Subtarefas =====================
  handle('subtask:list', (_, parentId: number) => getSubtasks(parentId))
  handle('subtask:reorder', (_, parentId: number, taskIds: number[]) => {
    setTaskSequence({ kind: 'task', id: parentId }, taskIds)
    sendToMain('tasks:refresh')
  })
  handle('subtask:create', async (_, data: { name: string; parent_task_id: number }) => {
    const task = createTask({ name: data.name, parent_task_id: data.parent_task_id })
    addTaskHistory(
      {
        task_id: data.parent_task_id,
        summary: subtasksCreatedSummary([task]),
        kind: 'operation'
      },
      'app'
    )
    sendToMain('tasks:refresh')
    // Sincroniza a pai primeiro (garante a página no Notion) e depois a subtarefa,
    // para que a relação "Tarefa Pai" encontre a página da pai.
    await autoSyncTask(data.parent_task_id)
    autoSyncTask(task.id)
    return task
  })

  // ===================== FASE 2: Dependências =====================
  handle('dependency:get', (_, taskId: number) => getTaskDependencies(taskId))
  handle('dependency:add', (_, taskId: number, dependsOnId: number) => {
    const refusal = dependencyRefusal(taskId, dependsOnId)
    if (refusal) throw new Error(refusal)
    addTaskDependency(taskId, dependsOnId)
    afterTaskWrite(taskId)
  })
  handle('dependency:remove', (_, taskId: number, dependsOnId: number) => {
    removeTaskDependency(taskId, dependsOnId)
    afterTaskWrite(taskId)
  })

  // ===================== FASE 2: Agendamento =====================
  handle('schedule:getForDate', (_, date: string) => getTasksForDate(date))
  handle('task:scheduleForDate', (_, taskId: number, date: string | null) => {
    updateTask(taskId, { scheduled_date: date })
    autoSyncTask(taskId)
  })

  // ===================== FASE 4.3: Blocos de Tempo =====================
  handle('timeBlock:create', (_, data: CreateTimeBlockInput) => {
    const error = timeBlockError(data)
    if (error) throw new Error(error)
    const block = createTimeBlock(data)
    autoSyncToGoogle(block.task_id)
    return block
  })
  handle('timeBlock:getForDate', (_, date: string) => getTimeBlocksForDate(date))
  handle('timeBlock:getForWeek', (_, startDate: string) => getTimeBlocksForWeek(startDate))
  handle('timeBlock:update', (_, id: number, data: UpdateTimeBlockInput) => {
    const before = getTimeBlock(id)
    if (!before) throw new Error('Bloco não encontrado.')
    const error = timeBlockError(mergeTimeBlock(before, data))
    if (error) throw new Error(error)
    updateTimeBlock(id, data)
    autoSyncToGoogle(before.task_id, data.task_id ?? before.task_id)
    return before
  })
  handle('timeBlock:getForRange', (_, from: string, to: string) => getTimeBlocksForRange(from, to))
  handle('schedule:getRange', (_, from: string, to: string) => listCalendarTasks(from, to))
  handle(
    'schedule:listUnscheduled',
    (_, from: string, to: string, filters?: UnscheduledTaskFilters) =>
      listUnscheduledTasks(from, to, filters)
  )
  handle('timeBlock:delete', (_, id: number) => {
    const before = getTimeBlock(id)
    deleteTimeBlock(id)
    if (before) autoSyncToGoogle(before.task_id)
    return before ?? null
  })

  // Jira
  handle('jira:getStatus', () => getJiraStatus())
  handle('jira:importNow', () => runJiraImport())
  handle('jira:saveCredentials', (_, input: JiraCredentialsInput) => saveJiraCredentials(input))
  handle('jira:test', () => testJiraConnection())
  handle('jira:listBoards', () => listJiraBoards())
  handle('jira:saveBoards', (_, boardIds: number[]) => saveJiraBoards(boardIds))
  handle('jira:saveMapping', (_, mapping: StatusMapping) => saveJiraMapping(mapping))
  handle('jira:saveOptions', (_, input: JiraOptionsInput) => saveJiraOptions(input))
  handle('jira:disconnect', () => disconnectJira())
  handle('jira:listTransitions', (_, taskId: number) => listJiraTransitions(taskId))
  handle('jira:transition', (_, taskId: number, transitionId: string) =>
    transitionJira(taskId, transitionId)
  )
  handle('jira:getFields', (_, taskId: number) => getJiraIssueFields(taskId))
  handle('jira:getChildren', (_, taskId: number) => getJiraChildren(taskId))
  handle('jira:updateField', async (_, taskId: number, fieldId: string, value: JiraFieldInput) => {
    const fields = await updateJiraIssueField(taskId, fieldId, value)
    await afterJiraIssueChange(taskId)
    return fields
  })
  handle('jira:searchUsers', (_, taskId: number, fieldId: string, query: string) =>
    searchJiraUsers(taskId, fieldId, query)
  )

  // Google Calendar
  handle('gcal:getStatus', () => getGcalStatus())
  handle('gcal:saveCredentials', (_, clientId: string, clientSecret: string) =>
    saveGcalCredentials(clientId, clientSecret)
  )
  handle('gcal:connect', (_, permission?: unknown, mode?: unknown) =>
    connectGcal(
      permission === 'drive' ? 'drive' : 'calendar',
      mode === 'builtin' || mode === 'custom' ? mode : undefined
    )
  )
  handle('gcal:disconnect', () => disconnectGcal())
  handle('drive:status', (_, target: DriveTarget) => getDriveStatus(target))
  handle('drive:send', (_, target: DriveTarget) => sendToDrive(target, { interactive: true }))
  handle('drive:unlink', (_, target: DriveTarget) => unlinkTaskFromDrive(target.id))
  handle('drive:sendNotebook', (_, notebookId: number) =>
    sendNotebookToDrive(notebookId, { interactive: true })
  )
  handle('drive:rootUrl', () => driveRootUrl())
  handle('gcal:setAutoSync', (_, enabled: boolean) => setGcalAutoSync(enabled))
  handle('gcal:setTaskSync', (_, taskId: number, enabled: boolean) => setGcalSync(taskId, enabled))
  handle('gcal:syncTask', (_, taskId: number) => runGoogleSync(taskId))
  handle('gcal:syncAll', async () => {
    mainWindow?.webContents.send('gcal:syncStart')
    try {
      const result = await syncAllToGoogle()
      mainWindow?.webContents.send('gcal:syncSuccess')
      return result
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'
      mainWindow?.webContents.send('gcal:syncError', errorMessage)
      tellSyncError('Google', errorMessage)
      throw error
    }
  })

  // ===================== FASE 4: Áreas de Foco =====================
  handle('area:create', (_, data) => createArea(data))
  handle('area:get', (_, id: number) => getArea(id))
  handle('area:list', () => listAreas())
  handle('area:update', (_, id: number, data) => updateArea(id, data))
  handle('area:delete', (_, id: number) => deleteArea(id))

  // ===================== FASE 4: Objetivos (Goals) =====================
  handle('goal:create', (_, data) => createGoal(data))
  handle('goal:get', (_, id: number) => getGoal(id))
  handle('goal:list', (_, areaId?: number) => listGoals(areaId))
  handle('goal:update', (_, id: number, data) => updateGoal(id, data))
  handle('goal:delete', (_, id: number) => deleteGoal(id))

  // ===================== INICIALIZAÇÃO =====================
  handle('app:getVersion', () => app.getVersion())
  handle('app:getAutostart', () => isAutostartEnabled())
  handle('app:openExternal', (_, url: string) => {
    if (!isSafeHttpUrl(url)) throw new Error('URL inválida')
    return shell.openExternal(url)
  })
  handle('app:setAutostart', (_, enabled: boolean) => setAutostartEnabled(enabled))
  handle('app:logRendererError', (event, report: RendererErrorReport) => {
    const where = report.region ? ` em "${report.region}"` : ''
    console.error(
      `[renderer] erro ${report.kind === 'caught' ? 'capturado' : 'não capturado'}${where}: ${report.message}`,
      report.stack ?? '',
      report.componentStack ?? '',
      `(janela ${event.sender.id})`
    )
  })
  handle('app:setThemeSource', (_, preference: unknown) => {
    if (!isThemePreference(preference)) throw new Error('Tema inválido')
    nativeTheme.themeSource = preference
  })

  handle('prefs:getWorkflow', () => getWorkflowPrefs())
  handle('prefs:setWorkflow', (_, patch: unknown) => {
    const prefs = setWorkflowPrefs(patch)
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('prefs:workflowChanged', prefs)
    }
    return prefs
  })

  handle('prefs:getApp', () => appPrefsStatus())
  handle('prefs:setCaptureShortcut', (_, accelerator: unknown) =>
    changeCaptureShortcut(accelerator)
  )
  handle('prefs:setAutoBackup', (_, enabled: unknown) => {
    if (typeof enabled !== 'boolean') throw new Error('Valor inválido')
    setAppPrefs({ autoBackup: enabled })
    if (enabled) void checkAutoBackup()
    return appPrefsStatus()
  })

  handle('backup:getStatus', () => getBackupStatus())
  handle('backup:chooseFolder', () => chooseBackupFolder(mainWindow))
  handle('backup:create', () => createBackup())
  handle('backup:chooseSnapshot', () => chooseSnapshotFolder(mainWindow))
  handle('backup:inspect', (_, dir: string) => inspectSnapshot(dir))
  handle('backup:restore', async (_, dir: string) => {
    if (isBackupRunning()) throw new Error('Um backup está em andamento. Espere terminar.')
    lockBackups()
    let staging: string
    try {
      staging = await stageSnapshot(dir)
    } catch (error) {
      unlockBackups()
      throw error
    }
    await shutDown()
    try {
      await restoreSnapshot(staging)
    } catch (error) {
      await discardRestoreStaging().catch(() => undefined)
      const message = error instanceof Error ? error.message : String(error)
      dialog.showErrorBox('Falha ao restaurar o backup', `${message} A Pamis vai reiniciar.`)
    }
    relaunchApp()
  })

  // ===================== MCP SERVER =====================
  handle('mcp:getStatus', () => buildMcpStatus())
  handle('mcp:setEnabled', async (_, enabled: boolean) => {
    const config = writeMcpConfig({ enabled })
    if (enabled) {
      await startMcpServer(config).catch((error) => {
        console.error('[mcp] falha ao iniciar:', error)
      })
    } else {
      await stopMcpServer()
    }
    return buildMcpStatus()
  })
  handle('mcp:setCodeMode', (_, codeMode: boolean) => {
    writeMcpConfig({ codeMode: codeMode === true })
    return buildMcpStatus()
  })
  handle('mcp:setCodeModePermission', (_, permission: CodeModePermission) => {
    setCodeModePermission(writeMcpConfig({ codeModePermission: permission }).codeModePermission)
    return buildMcpStatus()
  })
  handle('mcp:setContextHooks', (_, on: boolean) => {
    try {
      setContextHooks(...contextHooks(), on)
    } catch (error) {
      if (error instanceof InvalidClaudeSettings) return null
      throw error
    }
    return buildMcpStatus()
  })
  handle('mcp:regenerateToken', async () => {
    const config = writeMcpConfig({ token: generateToken() })
    if (config.enabled) {
      await stopMcpServer()
      await startMcpServer(config).catch((error) => {
        console.error('[mcp] falha ao reiniciar após regenerar token:', error)
      })
    }
    return buildMcpStatus()
  })
  handle('mcp:legacyRegistration', async () => {
    const run = await claudeRunner()
    return run ? findLegacyRegistrations(run) : []
  })
  handle('mcp:migrateRegistration', async () => {
    const run = await claudeRunner()
    if (!run) return { ok: false, error: 'Claude Code não encontrado.' }
    const bridge = join(app.getPath('userData'), BRIDGE_FILE)
    return migrateRegistration(run, registrationArgs(launcherPath(), bridge))
  })

  // ===================== HANDY (DITADO) =====================
  handle('handy:getStatus', () => getHandyStatus())
  handle('handy:checkUpdate', () => checkHandyUpdate())
  handle('handy:install', () => installHandy())
  handle('handy:setEnabled', (_, enabled: boolean) => setHandyEnabled(enabled === true))
  handle('handy:setShortcut', (_, accelerator: unknown) => setHandyShortcut(accelerator))
  handle('handy:open', () => openHandy())
}

// ===================== APP LIFECYCLE =====================

// ===================== NOTIFICATION SCHEDULER =====================

const notifiedToday = new Set<string>() // 'taskId-type' keys to avoid spam
let notificationInterval: NodeJS.Timeout | null = null
let autoBackupInterval: NodeJS.Timeout | null = null
let autoBackupFirstCheck: NodeJS.Timeout | null = null

const AUTO_BACKUP_CHECK_MS = 60 * 60 * 1000
const AUTO_BACKUP_FIRST_CHECK_MS = 2 * 60 * 1000

async function checkAutoBackup(): Promise<void> {
  try {
    const snapshot = await runAutoBackupIfDue()
    if (!snapshot) return
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('backup:changed')
    tellFeed({
      origin: 'sistema',
      sub_origin: 'Backup',
      title: 'Backup automático criado',
      body: `${snapshot.name} · ${(snapshot.sizeBytes / 1024 / 1024).toFixed(1)} MB. Ficam os ${AUTO_BACKUP_KEEP} automáticos mais recentes; os manuais nunca são apagados.`,
      route: '/settings?section=backup'
    })
  } catch (error) {
    console.error('[backup] backup automático falhou:', error)
    tellFeed(autoBackupFailedFeedInput(error instanceof Error ? error.message : String(error)))
  }
}

function startAutoBackupScheduler(): void {
  autoBackupFirstCheck = setTimeout(() => void checkAutoBackup(), AUTO_BACKUP_FIRST_CHECK_MS)
  autoBackupInterval = setInterval(() => void checkAutoBackup(), AUTO_BACKUP_CHECK_MS)
}

function stopAutoBackupScheduler(): void {
  if (autoBackupFirstCheck) clearTimeout(autoBackupFirstCheck)
  if (autoBackupInterval) clearInterval(autoBackupInterval)
  autoBackupFirstCheck = null
  autoBackupInterval = null
}

function checkDueDateNotifications(): void {
  const now = new Date()
  const dayKey = `day-${localDateString(now)}`
  if (!notifiedToday.has(dayKey)) {
    notifiedToday.clear()
    notifiedToday.add(dayKey)
  }

  for (const notification of pickDueNotifications(
    getTasksDueForNotification(),
    now,
    notifiedToday,
    getWorkflowPrefs().dueNotices
  )) {
    notifiedToday.add(notification.key)
    tellFeed({
      origin: 'prazo',
      title: notification.title,
      body: notification.body,
      task_id: notification.taskId,
      dedupe_key: `prazo:${localDateString(now)}:${notification.key}`
    })
  }
}

function startNotificationScheduler(): void {
  const check = (): void => void runGuarded([['avisos de prazo', checkDueDateNotifications]])
  notificationInterval = setInterval(check, 60 * 1000)
  checkDueDateNotifications()
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return

  let migrationProblems: string[]
  try {
    migrationProblems = initDatabase()
  } catch (error) {
    await recoverFromDatabaseFailure(error, {
      background: shouldStartHidden(process.argv),
      relaunch: relaunchApp
    })
    return
  }

  registerWriteEffects({
    getMainWindow: () => mainWindow,
    autoSync: (id) => autoSyncTask(id),
    changeStatus: (id, status) => applyStatusChange(id, status),
    startTimer: startTaskTimer,
    renderDrawing: (payload) => drawingRenderBridge.request(payload),
    resetTaskTime,
    editTimeEntry,
    removeTimeEntry,
    integrations: {
      setGcalSync,
      syncNotion: syncTaskToNotionNow,
      jiraImport: () => runJiraImport(),
      jiraTransitions: (taskId) => listJiraTransitions(taskId),
      jiraTransition: transitionJira,
      createBackup: () => createBackup(),
      exportTask: exportTaskLocal,
      sendToDrive: (target) => sendToDrive(target, { interactive: false }),
      sendNotebookToDrive: (id) => sendNotebookToDrive(id, { interactive: false })
    },
    syncTagChange: (ids) => resyncTasksInNotion(ids),
    syncCalendar: (ids) => pushToGoogle(ids),
    deleteTasks: deleteTasksWithEffects,
    deleteProject: deleteProjectWithEffects,
    publishFeed,
    navigate: navigateMainWindow,
    recordHistory: (taskId, summary) => {
      addTaskHistory({ task_id: taskId, summary, kind: 'operation' }, 'mcp')
    }
  })

  // Nenhuma falha do MCP pode impedir createWindow(): esta promise não tem .catch.
  let mcpSettled = Promise.resolve()
  try {
    ensureBridgeScript()
    const mcpConfig = readMcpConfig()
    mcpSettled = mcpStartSettled(
      mcpConfig.enabled,
      () => {
        // Relida a cada tentativa: desligar ou regenerar o token em Configurações vale na hora.
        const current = readMcpConfig()
        return current.enabled ? startMcpServer(current) : Promise.resolve()
      },
      (error) => {
        console.error('[mcp] falha ao iniciar na porta', mcpConfig.port, error)
        tellFeed({
          origin: 'mcp',
          tone: 'erro',
          title: 'Servidor MCP não subiu',
          body: `A porta ${mcpConfig.port} está em uso ou indisponível (outra Pamis aberta, como a de desenvolvimento, ou outro programa). Feche o que usa a porta e ligue o servidor de novo em Configurações → Servidor MCP.`,
          route: '/settings?section=mcp'
        })
      }
    )
  } catch (error) {
    console.error('[mcp] falha ao inicializar na abertura do app:', error)
  }

  const bootFailures = runGuarded([
    [
      'reparo das subtarefas',
      () => {
        for (const notice of repairTaskTreeData()) tellFeed(notice)
      }
    ],
    ['imagens das notas', registerAssetProtocol],
    [
      'limpeza das imagens apagadas',
      () => {
        void purgeDeletedNoteAssets().catch((error) =>
          console.error('[notas] limpeza de imagens:', error)
        )
      }
    ],
    ['exclusões pendentes no Google', () => void retryGcalDeletes()],
    [
      'agentes por modelo',
      () => {
        // O dev com a pasta padrão apagaria os agentes que o app instalado está usando.
        if (!app.isPackaged && !process.env.TICKTASK_USER_DATA) return
        const sync = (): void => {
          try {
            syncModelAgents(listWorkModesInUse(), homedir())
          } catch (error) {
            console.error('[modo de trabalho] agentes por modelo:', error)
          }
        }
        onWorkModeChange(sync)
        sync()
      }
    ],
    ['contexto automático', () => repairContextHooks(...contextHooks())],
    ['canais da janela', setupIpcHandlers],
    ['importação da memória', memory.importOldMemory],
    ['Feed', registerFeedIpc],
    ['Git', registerGitIpc],
    ['Arquivos', registerFilesIpc],
    ['avisos de prazo', startNotificationScheduler],
    ['backup automático', startAutoBackupScheduler],
    ['entregas de projeto', initProjectDeliveries],
    ['workflows', () => initWorkflowRunner(mcpSettled)],
    ['agenda de workflows', startWorkflowScheduler],
    ['limpeza do Feed', startFeedRetention],
    [
      'guarda do timer',
      () =>
        startTimerGuard({
          changeStatus: applyStatusChange,
          afterCut: (ids) => {
            mainWindow?.webContents.send('tasks:refresh')
            for (const id of ids) void autoSyncTask(id)
          }
        })
    ],
    [
      'importação do Jira',
      () =>
        startJiraScheduler(() => {
          runJiraImport().catch(() => undefined)
        })
    ]
  ])

  electronApp.setAppUserModelId('com.ticktask.app')
  try {
    app.setName('TickTask App')
  } catch {
    // setName isn't available on all platforms/versions
  }

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()
  bootFailures.push(
    ...runGuarded([
      [
        'início automático',
        () => {
          if (app.isPackaged && isAutostartEnabled()) setAutostartEnabled(true)
        }
      ],
      [
        'bandeja',
        () =>
          createTray({
            showMainWindow: revealMainWindow,
            openQuickCapture: createQuickCaptureWindow,
            quit: quitApp
          })
      ],
      ['atalho da captura rápida', registerGlobalShortcut],
      [
        'ditado',
        () =>
          initHandy({
            usesGnomeKeybinding,
            runGsettings,
            deliver: deliverDictation,
            onStatus: sendHandyStatus,
            reservedShortcuts: () => [captureShortcut]
          })
      ]
    ])
  )
  for (const notice of bootNotices(bootFailures, migrationProblems)) tellFeed(notice)

  if (wantsQuickCapture(process.argv)) createQuickCaptureWindow()

  app.on('second-instance', (_, argv) => {
    const action = secondInstanceAction(argv)
    if (action === 'capture') createQuickCaptureWindow()
    else if (action === 'reveal') revealMainWindow()
  })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// O app vive na bandeja: fechar a janela principal não encerra o processo, senão o servidor
// MCP cairia junto. A saída acontece pelo menu do tray (quitApp).
app.on('window-all-closed', () => {})

const QUIT_SYNC_WAIT_MS = 5_000
const QUIT_RENDERER_FLUSH_MS = 2_000
let quitting = false

const SHUTDOWN_WAIT_MS = 3_000

// Sem destruir a janela: o clique que pediu a restauração ainda espera a resposta dela.
function blankWindows(): Promise<void> {
  const blanked = BrowserWindow.getAllWindows().map((win) => {
    win.hide()
    return win.webContents.loadURL('about:blank').catch(() => undefined)
  })
  return new Promise((done) => {
    const timer = setTimeout(done, SHUTDOWN_WAIT_MS)
    void Promise.all(blanked).then(() => {
      clearTimeout(timer)
      done()
    })
  })
}

// O banco fecha por último: antes saem as janelas (IPC), o MCP, os processos dos passos e os timers.
async function shutDown(): Promise<void> {
  isQuitting = true
  globalShortcut.unregisterAll()
  destroyTray()
  killAllTerminals()
  shutdownHandy()
  stopJiraScheduler()
  stopFeedRetention()
  if (notificationInterval) clearInterval(notificationInterval)
  stopAutoBackupScheduler()
  stopWorkflowScheduler()
  await Promise.all([shutdownWorkflowRunner(), stopMcpServer(), blankWindows()])
  stopTimerGuard()
  closeIpc()
  closeDatabase()
}

function flushRendererSaves(): Promise<void> {
  const win = mainWindow
  if (!win || win.isDestroyed() || win.webContents.isCrashed() || win.webContents.isLoading()) {
    return Promise.resolve()
  }
  return new Promise((done) => {
    const finish = (): void => {
      clearTimeout(timer)
      ipcMain.removeListener('app:flushedBeforeQuit', finish)
      done()
    }
    const timer = setTimeout(finish, QUIT_RENDERER_FLUSH_MS)
    ipcMain.on('app:flushedBeforeQuit', finish)
    win.webContents.send('app:flushBeforeQuit')
  })
}

// Sair grava as notas pendentes da janela e espera os envios em andamento (com teto). Um quit cancelado e pedido de novo não chega ao
// will-quit (visto com SIGTERM), por isso a saída termina em app.exit.
app.on('before-quit', (event) => {
  isQuitting = true
  event.preventDefault()
  if (quitting) return
  quitting = true
  void flushRendererSaves()
    .then(() => {
      flushJiraDescriptionPushes()
      flushNotebookSync()
      flushDrivePushes()
      return drainSyncs(QUIT_SYNC_WAIT_MS)
    })
    .then((drained) => {
      if (!drained) console.error('[quit] sincronizações ainda em andamento ao sair')
      return shutDown()
    })
    .catch((error) => console.error('[quit] falha ao encerrar:', error))
    .then(() => app.exit(0))
})
