import type { DrawingRenderPayload, DrawingRenderResult } from '@shared/drawingRender'
import type { MentionGroup, MentionType } from '@shared/mentions'
import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { GraphView } from '@shared/graphView'
import type {
  MemoryAcceptOptions,
  MemoryDraft,
  MemoryEdit,
  MemoryFactView,
  MemorySaveOptions,
  MemorySaveResult,
  MemorySuggestionView
} from '@shared/memory'
import type {
  GitDiffRequest,
  GitDiffResult,
  GitOpResult,
  GitStatusResult,
  RepoNeighbor
} from '@shared/gitTypes'
import type {
  FileReadResult,
  FilesCountResult,
  FilesCreateRequest,
  FilesCreateResult,
  FilesListResult,
  FilesOpResult,
  FilesRenameRequest,
  FilesWriteRequest,
  FilesWriteResult
} from '@shared/filesTypes'
import type {
  ExportedPackage,
  ExportPreview,
  ImportInput,
  ImportPreview,
  ImportResult,
  PackageResult,
  PackageTarget
} from '@shared/packageTypes'
import type {
  DriveEventTarget,
  DriveNotebookResult,
  DriveTarget,
  DriveTargetStatus,
  FeedCounts,
  FeedItem,
  FeedListFilters,
  GcalStatus,
  GoogleClientMode,
  GooglePermission,
  TerminalBuffer,
  TerminalCreateResult,
  TerminalOwner,
  TerminalSession,
  TerminalTabCustomization,
  JiraBoardSummary,
  JiraCredentialsInput,
  JiraFieldInput,
  JiraImportResult,
  JiraChildrenResult,
  JiraIssueFields,
  JiraOptionsInput,
  JiraStatus,
  JiraTransitionOption,
  JiraUser,
  Task,
  TimeEntry,
  TimeEntrySpan,
  CreateTaskInput,
  UpdateTaskInput,
  TaskStatus,
  Tag,
  Project,
  CreateProjectInput,
  UpdateProjectInput,
  ProjectStatus,
  Context,
  WeeklyReview,
  ReviewHealthIndicators,
  ReviewCounterKey,
  ReviewPastWeek,
  PeriodStats,
  StatsPeriod,
  ReviewStepKey,
  ReviewStepStatus,
  TaskDependency,
  Area,
  CreateAreaInput,
  UpdateAreaInput,
  Goal,
  CreateGoalInput,
  UpdateGoalInput,
  TimeBlock,
  CreateTimeBlockInput,
  UpdateTimeBlockInput,
  UnscheduledTaskFilters,
  TaskListFilters,
  TaskListItem,
  TagWithUsage,
  ContextWithUsage,
  UpdateTagInput,
  McpMigrationResult,
  CodeModePermission,
  McpStatus,
  HandyStatus,
  HandyUpdateInfo,
  BackupSnapshot,
  BackupStatus,
  NotesOwner,
  Notebook,
  NotebookSection,
  NotebookPage,
  NotebookPageSummary,
  CreateNotebookInput,
  UpdateNotebookInput,
  CreateSectionInput,
  UpdateSectionInput,
  CreatePageInput,
  MovePageInput,
  PageLocation,
  PageSearchResult,
  FloatTimerData,
  TaskHistoryView,
  ProjectMilestone,
  CreateMilestoneInput,
  UpdateMilestoneInput,
  Agent,
  AgentSkill,
  AgentUsage,
  CreateAgentInput,
  UpdateAgentInput,
  CreateAgentSkillInput,
  UpdateAgentSkillInput,
  Workflow,
  CreateWorkflowInput,
  UpdateWorkflowInput,
  WorkflowRun,
  WorkflowMemberMap,
  WorkflowMergeInput,
  WorkflowMergePreview,
  WorkflowSharePlan,
  TeamWorkflowProblem,
  WorkflowRunInput,
  ProjectDelivery,
  ProjectDeliveryFilters,
  ProjectDeliveryPreview,
  ProjectDeliveryResumeAction,
  ProjectDeliveryTarget,
  ResumeProjectDeliveryOptions,
  StartProjectDeliveryInput,
  WorkflowRunSummary,
  WorkflowRunTimes,
  WorkflowRunFilters,
  WorkflowRunDetail,
  WorkflowRunEvent,
  WorkflowEditorContext,
  Team,
  TeamMember,
  TeamOrgMemberInput,
  TeamOrgSaved,
  TeamEntryWorkflow,
  TeamEntryWorkflowInput,
  TeamQueueCount,
  TeamQueueRun,
  TaskDirChange,
  TaskDirPatch,
  TaskTeamState,
  TeamSummary,
  WorkflowUsage,
  CreateTeamInput,
  UpdateTeamInput,
  ClaudeStatus,
  ClaudeDiscovery,
  ClaudeTool
} from '../shared/types'
import type { ResumeAction } from '../main/workflowEngine'
import type { ThemePreference } from '../shared/themePreference'
import type { WorkflowPrefs, WorkflowPrefsPatch } from '../shared/workflowPrefs'
import type { AppPrefsStatus } from '../shared/appPrefs'
import type { TaskStatusCounts } from '../shared/taskStatusCounts'
import type { RendererErrorReport } from '../shared/rendererError'

// Custom APIs for renderer
const api = {
  // Window controls
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: (): Promise<void> => ipcRenderer.invoke('window:maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),

  // Cadernos
  listNotebooks: (): Promise<Notebook[]> => ipcRenderer.invoke('notebook:list'),
  createNotebook: (input: CreateNotebookInput): Promise<Notebook> =>
    ipcRenderer.invoke('notebook:create', input),
  updateNotebook: (id: number, input: UpdateNotebookInput): Promise<void> =>
    ipcRenderer.invoke('notebook:update', id, input),
  deleteNotebook: (id: number): Promise<void> => ipcRenderer.invoke('notebook:delete', id),
  reorderNotebooks: (ids: number[]): Promise<void> => ipcRenderer.invoke('notebook:reorder', ids),
  listSections: (notebookId: number): Promise<NotebookSection[]> =>
    ipcRenderer.invoke('section:list', notebookId),
  createSection: (input: CreateSectionInput): Promise<NotebookSection> =>
    ipcRenderer.invoke('section:create', input),
  updateSection: (id: number, input: UpdateSectionInput): Promise<void> =>
    ipcRenderer.invoke('section:update', id, input),
  deleteSection: (id: number): Promise<void> => ipcRenderer.invoke('section:delete', id),
  reorderSections: (notebookId: number, ids: number[]): Promise<void> =>
    ipcRenderer.invoke('section:reorder', notebookId, ids),
  listPages: (sectionId: number): Promise<NotebookPageSummary[]> =>
    ipcRenderer.invoke('page:list', sectionId),
  getPage: (id: number): Promise<NotebookPage | null> => ipcRenderer.invoke('page:get', id),
  createPage: (input: CreatePageInput): Promise<NotebookPage> =>
    ipcRenderer.invoke('page:create', input),
  updatePageTitle: (id: number, title: string): Promise<void> =>
    ipcRenderer.invoke('page:updateTitle', id, title),
  deletePage: (id: number): Promise<void> => ipcRenderer.invoke('page:delete', id),
  movePage: (id: number, input: MovePageInput): Promise<void> =>
    ipcRenderer.invoke('page:move', id, input),
  savePageNotes: (id: number, notes: string | null): Promise<void> =>
    ipcRenderer.invoke('page:saveNotes', id, notes),
  savePageDrawing: (
    id: number,
    drawing: string | null,
    preview: Uint8Array | null
  ): Promise<void> => ipcRenderer.invoke('page:saveDrawing', id, drawing, preview),
  searchPages: (query: string): Promise<PageSearchResult[]> =>
    ipcRenderer.invoke('page:search', query),
  locatePage: (id: number): Promise<PageLocation | null> => ipcRenderer.invoke('page:locate', id),
  exportPageLocal: (id: number): Promise<string | null> =>
    ipcRenderer.invoke('page:exportLocal', id),
  exportNotebookLocal: (id: number): Promise<{ dir: string; pages: number } | null> =>
    ipcRenderer.invoke('notebook:exportLocal', id),
  syncNotebookPageToNotion: (id: number): Promise<void> =>
    ipcRenderer.invoke('notion:syncNotebookPage', id),
  syncNotebookToNotion: (id: number): Promise<void> =>
    ipcRenderer.invoke('notion:syncNotebook', id),
  onNotebooksRefresh: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('notebooks:refresh', handler)
    return () => ipcRenderer.removeListener('notebooks:refresh', handler)
  },

  // Workflows
  listAgents: (): Promise<Agent[]> => ipcRenderer.invoke('agent:list'),
  getAgent: (id: number): Promise<Agent> => ipcRenderer.invoke('agent:get', id),
  createAgent: (input: CreateAgentInput): Promise<Agent> =>
    ipcRenderer.invoke('agent:create', input),
  updateAgent: (id: number, input: UpdateAgentInput): Promise<Agent> =>
    ipcRenderer.invoke('agent:update', id, input),
  listAgentUsage: (): Promise<AgentUsage[]> => ipcRenderer.invoke('agent:usage'),
  deleteAgent: (id: number): Promise<void> => ipcRenderer.invoke('agent:delete', id),
  listSkills: (): Promise<AgentSkill[]> => ipcRenderer.invoke('skill:list'),
  getSkill: (id: number): Promise<AgentSkill> => ipcRenderer.invoke('skill:get', id),
  createSkill: (input: CreateAgentSkillInput): Promise<AgentSkill> =>
    ipcRenderer.invoke('skill:create', input),
  updateSkill: (id: number, input: UpdateAgentSkillInput): Promise<AgentSkill> =>
    ipcRenderer.invoke('skill:update', id, input),
  deleteSkill: (id: number): Promise<void> => ipcRenderer.invoke('skill:delete', id),
  listTeams: (): Promise<TeamSummary[]> => ipcRenderer.invoke('team:list'),
  getTeam: (id: number): Promise<Team> => ipcRenderer.invoke('team:get', id),
  createTeam: (input: CreateTeamInput): Promise<Team> => ipcRenderer.invoke('team:create', input),
  updateTeam: (id: number, input: UpdateTeamInput): Promise<Team> =>
    ipcRenderer.invoke('team:update', id, input),
  deleteTeam: (id: number): Promise<void> => ipcRenderer.invoke('team:delete', id),
  listMembers: (teamId: number): Promise<TeamMember[]> => ipcRenderer.invoke('member:list', teamId),
  saveTeamOrg: (teamId: number, members: TeamOrgMemberInput[]): Promise<TeamOrgSaved> =>
    ipcRenderer.invoke('member:saveOrg', teamId, members),
  memberUsage: (id: number): Promise<WorkflowUsage[]> => ipcRenderer.invoke('member:usage', id),
  listTeamEntry: (teamId: number): Promise<TeamEntryWorkflow[]> =>
    ipcRenderer.invoke('teamEntry:list', teamId),
  setTeamEntry: (teamId: number, entries: TeamEntryWorkflowInput[]): Promise<TeamEntryWorkflow[]> =>
    ipcRenderer.invoke('teamEntry:set', teamId, entries),
  teamIntakePreview: (teamId: number): Promise<TeamEntryWorkflow[]> =>
    ipcRenderer.invoke('team:intakePreview', teamId),
  teamQueue: (teamId: number): Promise<TeamQueueRun[]> => ipcRenderer.invoke('team:queue', teamId),
  teamQueueCounts: (): Promise<TeamQueueCount[]> => ipcRenderer.invoke('team:queueCounts'),
  cancelTeamQueue: (teamId: number, taskId?: number): Promise<number> =>
    ipcRenderer.invoke('team:cancelQueue', teamId, taskId),
  taskTeamState: (taskId: number): Promise<TaskTeamState | null> =>
    ipcRenderer.invoke('team:taskState', taskId),
  taskDirChanges: (taskId: number, patch: TaskDirPatch): Promise<TaskDirChange[]> =>
    ipcRenderer.invoke('task:dirChanges', taskId, patch),
  resendToTeam: (taskId: number): Promise<TaskTeamState> =>
    ipcRenderer.invoke('team:resend', taskId),
  listWorkflows: (): Promise<Workflow[]> => ipcRenderer.invoke('workflow:list'),
  getWorkflow: (id: number): Promise<Workflow> => ipcRenderer.invoke('workflow:get', id),
  getWorkflowEditorContext: (): Promise<WorkflowEditorContext> =>
    ipcRenderer.invoke('workflow:editorContext'),
  pickWorkflowDirectory: (current: string | null): Promise<string | null> =>
    ipcRenderer.invoke('workflow:pickDirectory', current),
  createWorkflow: (input: CreateWorkflowInput): Promise<Workflow> =>
    ipcRenderer.invoke('workflow:create', input),
  updateWorkflow: (id: number, input: UpdateWorkflowInput): Promise<Workflow> =>
    ipcRenderer.invoke('workflow:update', id, input),
  deleteWorkflow: (id: number): Promise<void> => ipcRenderer.invoke('workflow:delete', id),
  duplicateAgent: (id: number): Promise<Agent> => ipcRenderer.invoke('agent:duplicate', id),
  duplicateWorkflow: (id: number): Promise<Workflow> =>
    ipcRenderer.invoke('workflow:duplicate', id),
  suggestWorkflowMembers: (id: number, teamId: number): Promise<WorkflowSharePlan> =>
    ipcRenderer.invoke('workflow:suggestMemberMap', id, teamId),
  linkWorkflowTeam: (
    id: number,
    teamId: number,
    map: WorkflowMemberMap,
    confirmed?: boolean
  ): Promise<Workflow> => ipcRenderer.invoke('workflow:linkTeam', id, teamId, map, confirmed),
  unlinkWorkflowTeam: (id: number, teamId: number): Promise<Workflow> =>
    ipcRenderer.invoke('workflow:unlinkTeam', id, teamId),
  previewWorkflowMerge: (input: WorkflowMergeInput): Promise<WorkflowMergePreview> =>
    ipcRenderer.invoke('workflow:mergePreview', input),
  mergeWorkflow: (input: WorkflowMergeInput): Promise<Workflow> =>
    ipcRenderer.invoke('workflow:merge', input),
  teamWorkflowProblems: (teamId: number): Promise<TeamWorkflowProblem[]> =>
    ipcRenderer.invoke('team:workflowProblems', teamId),
  runWorkflow: (input: WorkflowRunInput): Promise<WorkflowRun> =>
    ipcRenderer.invoke('workflow:run', input),
  listWorkflowRuns: (filters?: WorkflowRunFilters): Promise<WorkflowRunSummary[]> =>
    ipcRenderer.invoke('workflowRun:list', filters),
  getWorkflowRun: (id: number): Promise<WorkflowRunDetail> =>
    ipcRenderer.invoke('workflowRun:get', id),
  getWorkflowRunLog: (runId: number, stepId: number): Promise<string | null> =>
    ipcRenderer.invoke('workflowRun:log', runId, stepId),
  getWorkflowRunTimes: (runId: number): Promise<WorkflowRunTimes> =>
    ipcRenderer.invoke('workflowRun:times', runId),
  cancelWorkflowRun: (id: number): Promise<void> => ipcRenderer.invoke('workflowRun:cancel', id),
  setWorkflowRunAutoMode: (id: number, on: boolean): Promise<void> =>
    ipcRenderer.invoke('workflowRun:setAutoMode', id, on),
  resumeWorkflowRunLoop: (id: number, action: ResumeAction): Promise<void> =>
    ipcRenderer.invoke('workflowRun:resumeLoop', id, action),
  retryWorkflowRunStep: (id: number): Promise<void> =>
    ipcRenderer.invoke('workflowRun:retryStep', id),
  previewProjectDelivery: (
    projectId: number,
    target: ProjectDeliveryTarget
  ): Promise<ProjectDeliveryPreview> =>
    ipcRenderer.invoke('projectDelivery:preview', projectId, target),
  startProjectDelivery: (input: StartProjectDeliveryInput): Promise<ProjectDelivery> =>
    ipcRenderer.invoke('projectDelivery:start', input),
  getProjectDelivery: (projectId: number): Promise<ProjectDelivery | null> =>
    ipcRenderer.invoke('projectDelivery:get', projectId),
  listProjectDeliveries: (filters?: ProjectDeliveryFilters): Promise<ProjectDelivery[]> =>
    ipcRenderer.invoke('projectDelivery:list', filters),
  pauseProjectDelivery: (id: number): Promise<ProjectDelivery> =>
    ipcRenderer.invoke('projectDelivery:pause', id),
  resumeProjectDelivery: (
    id: number,
    action: ProjectDeliveryResumeAction,
    options?: ResumeProjectDeliveryOptions
  ): Promise<ProjectDelivery> => ipcRenderer.invoke('projectDelivery:resume', id, action, options),
  stopProjectDelivery: (id: number): Promise<ProjectDelivery> =>
    ipcRenderer.invoke('projectDelivery:stop', id),
  getClaudeStatus: (): Promise<ClaudeStatus> => ipcRenderer.invoke('claude:status'),
  pickClaudeBinary: (): Promise<ClaudeStatus | null> => ipcRenderer.invoke('claude:pickBinary'),
  discoverClaude: (): Promise<ClaudeDiscovery> => ipcRenderer.invoke('claude:discover'),
  discoverClaudeTools: (projectId: number | null): Promise<ClaudeTool[]> =>
    ipcRenderer.invoke('claude:discoverTools', projectId),
  readClaudeItem: (path: string): Promise<string> => ipcRenderer.invoke('claude:readItem', path),
  showClaudeItem: (path: string): Promise<void> => ipcRenderer.invoke('claude:showItem', path),
  previewPackage: (target: PackageTarget): Promise<PackageResult<ExportPreview>> =>
    ipcRenderer.invoke('package:preview', target),
  exportPackage: (target: PackageTarget): Promise<PackageResult<ExportedPackage | null>> =>
    ipcRenderer.invoke('package:export', target),
  openPackage: (): Promise<PackageResult<ImportPreview | null>> =>
    ipcRenderer.invoke('package:open'),
  importPackage: (input: ImportInput): Promise<PackageResult<ImportResult>> =>
    ipcRenderer.invoke('package:import', input),
  onWorkflowsRefresh: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('workflows:refresh', handler)
    return () => ipcRenderer.removeListener('workflows:refresh', handler)
  },
  onWorkflowRunEvent: (callback: (event: WorkflowRunEvent) => void): (() => void) => {
    const handler = (_: unknown, event: WorkflowRunEvent): void => callback(event)
    ipcRenderer.on('workflow:runEvent', handler)
    return () => ipcRenderer.removeListener('workflow:runEvent', handler)
  },

  // Task CRUD
  createTask: (data: CreateTaskInput): Promise<Task> => ipcRenderer.invoke('task:create', data),
  listTasks: (filters?: TaskListFilters): Promise<Task[]> =>
    ipcRenderer.invoke('task:list', filters),
  countTasks: (filters?: TaskListFilters): Promise<number> =>
    ipcRenderer.invoke('task:count', filters),
  getTaskStatusCounts: (filters?: TaskListFilters): Promise<TaskStatusCounts> =>
    ipcRenderer.invoke('task:statusCounts', filters),
  listActiveTasksLight: (): Promise<TaskListItem[]> => ipcRenderer.invoke('task:listActiveLight'),
  listRunningTasks: (): Promise<Task[]> => ipcRenderer.invoke('task:listRunning'),
  getTask: (id: number): Promise<Task | undefined> => ipcRenderer.invoke('task:get', id),
  updateTask: (
    id: number,
    data: UpdateTaskInput,
    options?: { confirmDir?: boolean }
  ): Promise<void> => ipcRenderer.invoke('task:update', id, data, options),
  updateTaskNotes: (id: number, notes: string | null): Promise<void> =>
    ipcRenderer.invoke('task:updateNotes', id, notes),
  saveDrawing: (id: number, drawing: string | null, preview: Uint8Array | null): Promise<void> =>
    ipcRenderer.invoke('drawing:save', id, drawing, preview),
  searchMentions: (query: string, type?: MentionType): Promise<MentionGroup[]> =>
    ipcRenderer.invoke('notes:searchMentions', query, type),
  saveNoteImage: (
    owner: NotesOwner,
    bytes: Uint8Array,
    filename: string,
    mime: string
  ): Promise<{ assetId: string; src: string }> =>
    ipcRenderer.invoke('notes:saveImage', owner, bytes, filename, mime),
  exportNotesLocalChoose: (taskId: number): Promise<string | null> =>
    ipcRenderer.invoke('notes:exportLocalChoose', taskId),
  exportNotesLocal: (taskId: number): Promise<boolean> =>
    ipcRenderer.invoke('notes:exportLocal', taskId),
  syncTaskNotes: (id: number): Promise<void> => ipcRenderer.invoke('notion:syncTaskNotes', id),
  deleteTask: (id: number): Promise<void> => ipcRenderer.invoke('task:delete', id),
  bulkDeleteTasks: (ids: number[]): Promise<void> => ipcRenderer.invoke('task:bulkDelete', ids),
  countArchivedBefore: (cutoff: string): Promise<number> =>
    ipcRenderer.invoke('task:countArchivedBefore', cutoff),
  deleteArchivedBefore: (cutoff: string): Promise<number> =>
    ipcRenderer.invoke('task:deleteArchivedBefore', cutoff),
  countTaskActiveRuns: (target: number[] | string): Promise<number> =>
    ipcRenderer.invoke('task:countActiveRuns', target),
  bulkUpdateStatus: (ids: number[], status: TaskStatus): Promise<void> =>
    ipcRenderer.invoke('task:bulkUpdateStatus', ids, status),
  bulkMoveToProject: (
    ids: number[],
    projectId: number | null,
    options?: { confirmDir?: boolean }
  ): Promise<void> => ipcRenderer.invoke('task:bulkMoveToProject', ids, projectId, options),

  // Archive
  archiveTask: (id: number): Promise<void> => ipcRenderer.invoke('task:archive', id),
  unarchiveTask: (id: number): Promise<void> => ipcRenderer.invoke('task:unarchive', id),
  taskTotals: (filters?: TaskListFilters): Promise<{ count: number; seconds: number }> =>
    ipcRenderer.invoke('task:totals', filters),
  restoreArchived: (entries: { id: number; archived_at: string | null }[]): Promise<void> =>
    ipcRenderer.invoke('task:restoreArchived', entries),
  bulkSetArchived: (ids: number[], archived: boolean): Promise<void> =>
    ipcRenderer.invoke('task:bulkSetArchived', ids, archived),

  // Timer
  startTask: (id: number): Promise<void> => ipcRenderer.invoke('task:start', id),
  stopTask: (id: number): Promise<void> => ipcRenderer.invoke('task:stop', id),
  resetTask: (id: number): Promise<void> => ipcRenderer.invoke('task:reset', id),
  addManualTime: (id: number, seconds: number): Promise<void> =>
    ipcRenderer.invoke('task:addManualTime', id, seconds),
  setTotalTime: (id: number, seconds: number): Promise<void> =>
    ipcRenderer.invoke('task:setTotalTime', id, seconds),

  // Status
  updateStatus: (id: number, status: TaskStatus): Promise<void> =>
    ipcRenderer.invoke('task:updateStatus', id, status),

  // Time Entries
  getTimeEntries: (taskId: number): Promise<TimeEntry[]> =>
    ipcRenderer.invoke('task:getTimeEntries', taskId),
  getTaskHistory: (taskId: number, includeSubtasks: boolean): Promise<TaskHistoryView> =>
    ipcRenderer.invoke('task:history', taskId, includeSubtasks),
  addTaskHistory: (taskId: number, doc: string): Promise<number> =>
    ipcRenderer.invoke('task:addHistory', taskId, doc),
  updateTimeEntry: (id: number, startIso: string, endIso: string): Promise<void> =>
    ipcRenderer.invoke('timeEntry:update', id, startIso, endIso),
  deleteTimeEntry: (id: number): Promise<void> => ipcRenderer.invoke('timeEntry:delete', id),
  listTimeEntriesRange: (fromIso: string, toIso: string): Promise<TimeEntrySpan[]> =>
    ipcRenderer.invoke('timeEntry:listRange', fromIso, toIso),
  getActiveTimeEntry: (taskId: number): Promise<TimeEntry | undefined> =>
    ipcRenderer.invoke('task:getActiveTimeEntry', taskId),

  showNotification: (title: string, body: string, taskId?: number): void => {
    ipcRenderer.invoke('notification:show', title, body, taskId)
  },

  listFeed: (filters?: FeedListFilters): Promise<FeedItem[]> =>
    ipcRenderer.invoke('feed:list', filters),
  getFeedItem: (id: number): Promise<FeedItem | null> => ipcRenderer.invoke('feed:get', id),
  getFeedCounts: (): Promise<FeedCounts> => ipcRenderer.invoke('feed:counts'),
  markFeedRead: (ids: number[] | 'all', read: boolean): Promise<number> =>
    ipcRenderer.invoke('feed:markRead', ids, read),
  deleteFeedItems: (ids: number[]): Promise<number> => ipcRenderer.invoke('feed:delete', ids),
  answerFeed: (id: number, answer: string, rules?: string[]): Promise<FeedItem> =>
    ipcRenderer.invoke('feed:answer', id, answer, rules),
  onFeedRefresh: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('feed:refresh', handler)
    return () => ipcRenderer.removeListener('feed:refresh', handler)
  },

  loadGraph: (): Promise<GraphView> => ipcRenderer.invoke('graph:load'),
  listMemory: (): Promise<MemoryFactView[]> => ipcRenderer.invoke('memory:list'),
  createMemory: (draft: MemoryDraft, options?: MemorySaveOptions): Promise<MemorySaveResult> =>
    ipcRenderer.invoke('memory:create', draft, options),
  updateMemory: (id: number, edit: MemoryEdit): Promise<void> =>
    ipcRenderer.invoke('memory:update', id, edit),
  pinMemory: (id: number, pinned: boolean): Promise<void> =>
    ipcRenderer.invoke('memory:pin', id, pinned),
  keepMemory: (id: number): Promise<void> => ipcRenderer.invoke('memory:keep', id),
  confirmMemory: (id: number): Promise<void> => ipcRenderer.invoke('memory:confirm', id),
  deleteMemory: (id: number): Promise<void> => ipcRenderer.invoke('memory:delete', id),
  listMemorySuggestions: (): Promise<MemorySuggestionView[]> =>
    ipcRenderer.invoke('memory:suggestions'),
  countMemorySuggestions: (): Promise<number> => ipcRenderer.invoke('memory:countSuggestions'),
  acceptMemorySuggestion: (id: number, options?: MemoryAcceptOptions): Promise<MemorySaveResult> =>
    ipcRenderer.invoke('memory:accept', id, options),
  refuseMemorySuggestion: (id: number): Promise<void> => ipcRenderer.invoke('memory:refuse', id),

  gitStatus: (taskId: number): Promise<GitStatusResult> => ipcRenderer.invoke('git:status', taskId),
  gitNeighbors: (taskId: number): Promise<RepoNeighbor[]> =>
    ipcRenderer.invoke('git:neighbors', taskId),
  gitDiff: (taskId: number, request: GitDiffRequest): Promise<GitDiffResult> =>
    ipcRenderer.invoke('git:diff', taskId, request),
  gitStage: (taskId: number, paths: string[] | null): Promise<GitOpResult> =>
    ipcRenderer.invoke('git:stage', taskId, paths),
  gitUnstage: (taskId: number, paths: string[] | null): Promise<GitOpResult> =>
    ipcRenderer.invoke('git:unstage', taskId, paths),
  gitCommit: (taskId: number, message: string): Promise<GitOpResult> =>
    ipcRenderer.invoke('git:commit', taskId, message),
  gitPush: (taskId: number): Promise<GitOpResult> => ipcRenderer.invoke('git:push', taskId),
  gitPublish: (taskId: number): Promise<GitOpResult> => ipcRenderer.invoke('git:publish', taskId),
  gitFetch: (taskId: number, opts?: { auto?: boolean }): Promise<GitOpResult> =>
    ipcRenderer.invoke('git:fetch', taskId, opts),
  gitPull: (taskId: number): Promise<GitOpResult> => ipcRenderer.invoke('git:pull', taskId),

  filesList: (taskId: number, path: string): Promise<FilesListResult> =>
    ipcRenderer.invoke('files:list', taskId, path),
  filesRead: (taskId: number, path: string): Promise<FileReadResult> =>
    ipcRenderer.invoke('files:read', taskId, path),
  filesWrite: (taskId: number, request: FilesWriteRequest): Promise<FilesWriteResult> =>
    ipcRenderer.invoke('files:write', taskId, request),
  filesCreate: (taskId: number, request: FilesCreateRequest): Promise<FilesCreateResult> =>
    ipcRenderer.invoke('files:create', taskId, request),
  filesRename: (taskId: number, request: FilesRenameRequest): Promise<FilesCreateResult> =>
    ipcRenderer.invoke('files:rename', taskId, request),
  filesCount: (taskId: number, path: string): Promise<FilesCountResult> =>
    ipcRenderer.invoke('files:count', taskId, path),
  filesDelete: (taskId: number, path: string): Promise<FilesOpResult> =>
    ipcRenderer.invoke('files:delete', taskId, path),
  filesShow: (taskId: number, path: string): Promise<FilesOpResult> =>
    ipcRenderer.invoke('files:show', taskId, path),

  // Float window controls
  updateFloatTimer: (timers: FloatTimerData[]): Promise<void> =>
    ipcRenderer.invoke('float:updateTimer', timers),
  clearFloatTimer: (): Promise<void> => ipcRenderer.invoke('float:clearTimer'),
  restoreFromFloat: (): Promise<void> => ipcRenderer.invoke('float:restore'),
  stopFromFloat: (taskId: number): Promise<void> => ipcRenderer.invoke('float:stopTimer', taskId),
  stopAllFromFloat: (): Promise<void> => ipcRenderer.invoke('float:stopAll'),
  openTaskFromFloat: (taskId: number): Promise<void> =>
    ipcRenderer.invoke('float:openTask', taskId),

  // Float window events
  onFloatUpdate: (callback: (timers: FloatTimerData[]) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, timers: FloatTimerData[]): void => {
      callback(timers)
    }
    ipcRenderer.on('float:update', handler)
    return () => ipcRenderer.removeListener('float:update', handler)
  },

  onFloatClear: (callback: () => void): (() => void) => {
    const handler = (): void => {
      callback()
    }
    ipcRenderer.on('float:clear', handler)
    return () => ipcRenderer.removeListener('float:clear', handler)
  },

  onTimerStopped: (callback: (taskId: number) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, taskId: number): void => {
      callback(taskId)
    }
    ipcRenderer.on('timer:stopped', handler)
    return () => ipcRenderer.removeListener('timer:stopped', handler)
  },

  // Tasks refresh event (from quick capture)
  onTasksRefresh: (callback: () => void): (() => void) => {
    const handler = (): void => {
      callback()
    }
    ipcRenderer.on('tasks:refresh', handler)
    return () => ipcRenderer.removeListener('tasks:refresh', handler)
  },

  // Statistics
  // FASE 4.2: Advanced stats
  getPeriodStats: (period: StatsPeriod): Promise<PeriodStats> =>
    ipcRenderer.invoke('stats:period', period),
  generateWeeklyPDF: (range?: { start: string; end: string }): Promise<boolean> =>
    ipcRenderer.invoke('report:weeklyPDF', range),

  // Tags
  createTag: (name: string, color?: string): Promise<Tag> =>
    ipcRenderer.invoke('tag:create', name, color),
  listTags: (): Promise<Tag[]> => ipcRenderer.invoke('tag:list'),
  listTagsWithUsage: (): Promise<TagWithUsage[]> => ipcRenderer.invoke('tag:listWithUsage'),
  updateTag: (id: number, data: UpdateTagInput): Promise<void> =>
    ipcRenderer.invoke('tag:update', id, data),
  mergeTags: (sourceId: number, targetId: number): Promise<number> =>
    ipcRenderer.invoke('tag:merge', sourceId, targetId),
  getOrCreateTag: (name: string): Promise<Tag> => ipcRenderer.invoke('tag:getOrCreate', name),
  deleteTag: (id: number): Promise<void> => ipcRenderer.invoke('tag:delete', id),
  getTaskTags: (taskId: number): Promise<Tag[]> => ipcRenderer.invoke('tag:getTaskTags', taskId),
  setTaskTags: (taskId: number, tagIds: number[]): Promise<void> =>
    ipcRenderer.invoke('tag:setTaskTags', taskId, tagIds),

  // ===================== PROJECTS =====================
  createProject: (data: CreateProjectInput): Promise<Project> =>
    ipcRenderer.invoke('project:create', data),
  getProject: (id: number): Promise<Project | undefined> => ipcRenderer.invoke('project:get', id),
  listProjects: (status?: ProjectStatus): Promise<Project[]> =>
    ipcRenderer.invoke('project:list', status),
  updateProject: (id: number, data: UpdateProjectInput): Promise<void> =>
    ipcRenderer.invoke('project:update', id, data),
  deleteProject: (id: number): Promise<void> => ipcRenderer.invoke('project:delete', id),
  listMilestones: (projectId: number): Promise<ProjectMilestone[]> =>
    ipcRenderer.invoke('milestone:list', projectId),
  createMilestone: (input: CreateMilestoneInput): Promise<ProjectMilestone> =>
    ipcRenderer.invoke('milestone:create', input),
  updateMilestone: (id: number, patch: UpdateMilestoneInput): Promise<ProjectMilestone> =>
    ipcRenderer.invoke('milestone:update', id, patch),
  setMilestoneDone: (id: number, done: boolean): Promise<ProjectMilestone> =>
    ipcRenderer.invoke('milestone:setDone', id, done),
  deleteMilestone: (id: number): Promise<void> => ipcRenderer.invoke('milestone:delete', id),
  getProjectTasks: (projectId: number): Promise<Task[]> =>
    ipcRenderer.invoke('project:getTasks', projectId),

  // ===================== CONTEXTS =====================
  createContext: (name: string, icon?: string, color?: string): Promise<Context> =>
    ipcRenderer.invoke('context:create', name, icon, color),
  listContexts: (): Promise<Context[]> => ipcRenderer.invoke('context:list'),
  listContextsWithUsage: (): Promise<ContextWithUsage[]> =>
    ipcRenderer.invoke('context:listWithUsage'),
  mergeContexts: (sourceId: number, targetId: number): Promise<number> =>
    ipcRenderer.invoke('context:merge', sourceId, targetId),
  updateContext: (
    id: number,
    data: { name?: string; icon?: string; color?: string }
  ): Promise<void> => ipcRenderer.invoke('context:update', id, data),
  deleteContext: (id: number): Promise<void> => ipcRenderer.invoke('context:delete', id),
  getTaskContexts: (taskId: number): Promise<Context[]> =>
    ipcRenderer.invoke('context:getTaskContexts', taskId),
  setTaskContexts: (taskId: number, contextIds: number[]): Promise<void> =>
    ipcRenderer.invoke('context:setTaskContexts', taskId, contextIds),

  // ===================== WEEKLY REVIEWS =====================
  createWeeklyReview: (): Promise<WeeklyReview> => ipcRenderer.invoke('review:create'),
  getWeeklyReview: (id: number): Promise<WeeklyReview | undefined> =>
    ipcRenderer.invoke('review:get', id),
  listWeeklyReviews: (): Promise<WeeklyReview[]> => ipcRenderer.invoke('review:list'),
  getLastWeeklyReview: (): Promise<WeeklyReview | undefined> =>
    ipcRenderer.invoke('review:getLast'),
  updateWeeklyReviewNotes: (id: number, notes: string): Promise<void> =>
    ipcRenderer.invoke('review:updateNotes', id, notes),
  setWeeklyReviewStep: (
    id: number,
    key: ReviewStepKey,
    status: ReviewStepStatus | null
  ): Promise<WeeklyReview> => ipcRenderer.invoke('review:setStep', id, key, status),
  setWeeklyReviewCurrentStep: (id: number, key: ReviewStepKey): Promise<WeeklyReview> =>
    ipcRenderer.invoke('review:setCurrentStep', id, key),
  discardWeeklyReview: (id: number): Promise<void> => ipcRenderer.invoke('review:discard', id),
  bumpWeeklyReviewCounter: (
    id: number,
    key: ReviewCounterKey,
    taskId?: number
  ): Promise<WeeklyReview> => ipcRenderer.invoke('review:bumpCounter', id, key, taskId),
  completeWeeklyReview: (id: number, notes?: string): Promise<WeeklyReview> =>
    ipcRenderer.invoke('review:complete', id, notes),
  getReviewPastWeek: (): Promise<ReviewPastWeek> => ipcRenderer.invoke('review:pastWeek'),
  getReviewHealthIndicators: (): Promise<ReviewHealthIndicators> =>
    ipcRenderer.invoke('review:healthIndicators'),

  // ===================== FASE 2: Subtarefas =====================
  listSubtasks: (parentId: number): Promise<Task[]> => ipcRenderer.invoke('subtask:list', parentId),
  reorderSubtasks: (parentId: number, taskIds: number[]): Promise<void> =>
    ipcRenderer.invoke('subtask:reorder', parentId, taskIds),
  setProjectSequence: (projectId: number, taskIds: number[]): Promise<void> =>
    ipcRenderer.invoke('project:setSequence', projectId, taskIds),
  createSubtask: (data: { name: string; parent_task_id: number }): Promise<Task> =>
    ipcRenderer.invoke('subtask:create', data),

  // ===================== FASE 2: Dependências =====================
  getDependencies: (taskId: number): Promise<TaskDependency[]> =>
    ipcRenderer.invoke('dependency:get', taskId),
  addDependency: (taskId: number, dependsOnId: number): Promise<void> =>
    ipcRenderer.invoke('dependency:add', taskId, dependsOnId),
  removeDependency: (taskId: number, dependsOnId: number): Promise<void> =>
    ipcRenderer.invoke('dependency:remove', taskId, dependsOnId),

  // ===================== FASE 2: Agendamento =====================
  getTasksForDate: (date: string): Promise<Task[]> =>
    ipcRenderer.invoke('schedule:getForDate', date),
  scheduleTaskForDate: (taskId: number, date: string | null): Promise<void> =>
    ipcRenderer.invoke('task:scheduleForDate', taskId, date),

  // ===================== FASE 2: Eventos push =====================
  onTaskUnblocked: (callback: (taskId: number, taskName: string) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, taskId: number, taskName: string): void => {
      callback(taskId, taskName)
    }
    ipcRenderer.on('task:unblocked', handler)
    return () => ipcRenderer.removeListener('task:unblocked', handler)
  },

  // ===================== QUICK CAPTURE =====================
  openQuickCapture: (): Promise<void> => ipcRenderer.invoke('quickCapture:open'),
  quickCapture: (name: string): Promise<Task> => ipcRenderer.invoke('quickCapture:capture', name),
  closeQuickCapture: (): Promise<void> => ipcRenderer.invoke('quickCapture:close'),

  // Notion Integration
  notionGetConfig: (): Promise<NotionConfig | null> => ipcRenderer.invoke('notion:getConfig'),
  notionSaveConfig: (config: NotionConfig): Promise<void> =>
    ipcRenderer.invoke('notion:saveConfig', config),
  notionClearConfig: (): Promise<void> => ipcRenderer.invoke('notion:clearConfig'),
  notionTestConnection: (): Promise<{ success: boolean; message: string }> =>
    ipcRenderer.invoke('notion:testConnection'),
  notionSyncTask: (taskId: number): Promise<string> =>
    ipcRenderer.invoke('notion:syncTask', taskId),
  notionSyncAllTasks: (): Promise<{ success: number; failed: number }> =>
    ipcRenderer.invoke('notion:syncAllTasks'),
  notionCreateDatabase: (): Promise<string> => ipcRenderer.invoke('notion:createDatabase'),

  // Jira
  jiraGetStatus: (): Promise<JiraStatus> => ipcRenderer.invoke('jira:getStatus'),
  jiraSaveCredentials: (input: JiraCredentialsInput): Promise<JiraStatus> =>
    ipcRenderer.invoke('jira:saveCredentials', input),
  jiraTest: (): Promise<JiraUser> => ipcRenderer.invoke('jira:test'),
  jiraListBoards: (): Promise<JiraBoardSummary[]> => ipcRenderer.invoke('jira:listBoards'),
  jiraSaveBoards: (boardIds: number[]): Promise<JiraStatus> =>
    ipcRenderer.invoke('jira:saveBoards', boardIds),
  jiraSaveMapping: (mapping: Record<string, TaskStatus>): Promise<JiraStatus> =>
    ipcRenderer.invoke('jira:saveMapping', mapping),
  jiraSaveOptions: (input: JiraOptionsInput): Promise<JiraStatus> =>
    ipcRenderer.invoke('jira:saveOptions', input),
  jiraDisconnect: (): Promise<JiraStatus> => ipcRenderer.invoke('jira:disconnect'),
  jiraImportNow: (): Promise<JiraImportResult | null> => ipcRenderer.invoke('jira:importNow'),
  jiraListTransitions: (taskId: number): Promise<JiraTransitionOption[]> =>
    ipcRenderer.invoke('jira:listTransitions', taskId),
  jiraTransition: (taskId: number, transitionId: string): Promise<void> =>
    ipcRenderer.invoke('jira:transition', taskId, transitionId),
  jiraGetFields: (taskId: number): Promise<JiraIssueFields> =>
    ipcRenderer.invoke('jira:getFields', taskId),
  jiraGetChildren: (taskId: number): Promise<JiraChildrenResult> =>
    ipcRenderer.invoke('jira:getChildren', taskId),
  jiraUpdateField: (
    taskId: number,
    fieldId: string,
    value: JiraFieldInput
  ): Promise<JiraIssueFields> => ipcRenderer.invoke('jira:updateField', taskId, fieldId, value),
  jiraSearchUsers: (taskId: number, fieldId: string, query: string): Promise<JiraUser[]> =>
    ipcRenderer.invoke('jira:searchUsers', taskId, fieldId, query),
  onJiraSync: (
    callback: (status: 'syncing' | 'success' | 'error', detail?: string) => void
  ): (() => void) => {
    const start = (_: unknown, detail?: string): void => callback('syncing', detail)
    const success = (_: unknown, detail?: string): void => callback('success', detail)
    const error = (_: unknown, detail?: string): void => callback('error', detail)
    ipcRenderer.on('jira:syncStart', start)
    ipcRenderer.on('jira:syncSuccess', success)
    ipcRenderer.on('jira:syncError', error)
    return () => {
      ipcRenderer.removeListener('jira:syncStart', start)
      ipcRenderer.removeListener('jira:syncSuccess', success)
      ipcRenderer.removeListener('jira:syncError', error)
    }
  },

  // Google Calendar
  gcalGetStatus: (): Promise<GcalStatus> => ipcRenderer.invoke('gcal:getStatus'),
  gcalSaveCredentials: (clientId: string, clientSecret: string): Promise<GcalStatus> =>
    ipcRenderer.invoke('gcal:saveCredentials', clientId, clientSecret),
  gcalConnect: (permission?: GooglePermission, mode?: GoogleClientMode): Promise<GcalStatus> =>
    ipcRenderer.invoke('gcal:connect', permission, mode),
  gcalDisconnect: (): Promise<GcalStatus> => ipcRenderer.invoke('gcal:disconnect'),
  driveStatus: (target: DriveTarget): Promise<DriveTargetStatus> =>
    ipcRenderer.invoke('drive:status', target),
  driveSend: (target: DriveTarget): Promise<DriveTargetStatus> =>
    ipcRenderer.invoke('drive:send', target),
  driveUnlink: (target: DriveTarget): Promise<DriveTargetStatus> =>
    ipcRenderer.invoke('drive:unlink', target),
  driveSendNotebook: (notebookId: number): Promise<DriveNotebookResult> =>
    ipcRenderer.invoke('drive:sendNotebook', notebookId),
  driveRootUrl: (): Promise<string> => ipcRenderer.invoke('drive:rootUrl'),
  onDriveStatus: (
    callback: (target: DriveEventTarget, status: DriveTargetStatus | null) => void
  ): (() => void) => {
    const handler = (
      _: Electron.IpcRendererEvent,
      target: DriveEventTarget,
      status: DriveTargetStatus | null
    ): void => callback(target, status)
    ipcRenderer.on('drive:status', handler)
    return () => ipcRenderer.removeListener('drive:status', handler)
  },
  gcalSetAutoSync: (enabled: boolean): Promise<GcalStatus> =>
    ipcRenderer.invoke('gcal:setAutoSync', enabled),
  gcalSetTaskSync: (taskId: number, enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('gcal:setTaskSync', taskId, enabled),
  gcalSyncTask: (taskId: number): Promise<void> => ipcRenderer.invoke('gcal:syncTask', taskId),
  gcalSyncAll: (): Promise<{ success: number; failed: number }> =>
    ipcRenderer.invoke('gcal:syncAll'),
  onGcalSync: (
    callback: (status: 'syncing' | 'success' | 'error', detail?: string) => void
  ): (() => void) => {
    const start = (_: unknown, detail?: string): void => callback('syncing', detail)
    const success = (_: unknown, detail?: string): void => callback('success', detail)
    const error = (_: unknown, detail?: string): void => callback('error', detail)
    ipcRenderer.on('gcal:syncStart', start)
    ipcRenderer.on('gcal:syncSuccess', success)
    ipcRenderer.on('gcal:syncError', error)
    return () => {
      ipcRenderer.removeListener('gcal:syncStart', start)
      ipcRenderer.removeListener('gcal:syncSuccess', success)
      ipcRenderer.removeListener('gcal:syncError', error)
    }
  },

  // ===================== FASE 4.3: Blocos de Tempo =====================
  createTimeBlock: (data: CreateTimeBlockInput): Promise<TimeBlock> =>
    ipcRenderer.invoke('timeBlock:create', data),
  getTimeBlocksForDate: (date: string): Promise<TimeBlock[]> =>
    ipcRenderer.invoke('timeBlock:getForDate', date),
  getTimeBlocksForWeek: (startDate: string): Promise<TimeBlock[]> =>
    ipcRenderer.invoke('timeBlock:getForWeek', startDate),
  updateTimeBlock: (id: number, data: UpdateTimeBlockInput): Promise<TimeBlock> =>
    ipcRenderer.invoke('timeBlock:update', id, data),
  getTimeBlocksForRange: (from: string, to: string): Promise<TimeBlock[]> =>
    ipcRenderer.invoke('timeBlock:getForRange', from, to),
  getCalendarTasks: (from: string, to: string): Promise<Task[]> =>
    ipcRenderer.invoke('schedule:getRange', from, to),
  getUnscheduledTasks: (
    from: string,
    to: string,
    filters?: UnscheduledTaskFilters
  ): Promise<Task[]> => ipcRenderer.invoke('schedule:listUnscheduled', from, to, filters),
  deleteTimeBlock: (id: number): Promise<TimeBlock | null> =>
    ipcRenderer.invoke('timeBlock:delete', id),

  // ===================== FASE 4: Áreas de Foco =====================
  createArea: (data: CreateAreaInput): Promise<Area> => ipcRenderer.invoke('area:create', data),
  getArea: (id: number): Promise<Area | undefined> => ipcRenderer.invoke('area:get', id),
  listAreas: (): Promise<Area[]> => ipcRenderer.invoke('area:list'),
  updateArea: (id: number, data: UpdateAreaInput): Promise<void> =>
    ipcRenderer.invoke('area:update', id, data),
  deleteArea: (id: number): Promise<void> => ipcRenderer.invoke('area:delete', id),

  // ===================== FASE 4: Objetivos (Goals) =====================
  createGoal: (data: CreateGoalInput): Promise<Goal> => ipcRenderer.invoke('goal:create', data),
  getGoal: (id: number): Promise<Goal | undefined> => ipcRenderer.invoke('goal:get', id),
  listGoals: (areaId?: number): Promise<Goal[]> => ipcRenderer.invoke('goal:list', areaId),
  updateGoal: (id: number, data: UpdateGoalInput): Promise<void> =>
    ipcRenderer.invoke('goal:update', id, data),
  deleteGoal: (id: number): Promise<void> => ipcRenderer.invoke('goal:delete', id),

  onNotionSync: (
    callback: (status: 'syncing' | 'success' | 'error', detail?: string) => void
  ): (() => void) => {
    const start = (_: unknown, detail?: string): void => callback('syncing', detail)
    const success = (_: unknown, detail?: string): void => callback('success', detail)
    const error = (_: unknown, detail?: string): void => callback('error', detail)
    ipcRenderer.on('notion:syncStart', start)
    ipcRenderer.on('notion:syncSuccess', success)
    ipcRenderer.on('notion:syncError', error)
    return () => {
      ipcRenderer.removeListener('notion:syncStart', start)
      ipcRenderer.removeListener('notion:syncSuccess', success)
      ipcRenderer.removeListener('notion:syncError', error)
    }
  },

  // ===================== INICIALIZAÇÃO =====================
  appGetVersion: (): Promise<string> => ipcRenderer.invoke('app:getVersion'),
  appGetAutostart: (): Promise<boolean> => ipcRenderer.invoke('app:getAutostart'),
  appOpenExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:openExternal', url),
  appSetAutostart: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('app:setAutostart', enabled),
  appSetThemeSource: (preference: ThemePreference): Promise<void> =>
    ipcRenderer.invoke('app:setThemeSource', preference),
  getWorkflowPrefs: (): Promise<WorkflowPrefs> => ipcRenderer.invoke('prefs:getWorkflow'),
  setWorkflowPrefs: (patch: WorkflowPrefsPatch): Promise<WorkflowPrefs> =>
    ipcRenderer.invoke('prefs:setWorkflow', patch),
  getAppPrefs: (): Promise<AppPrefsStatus> => ipcRenderer.invoke('prefs:getApp'),
  setCaptureShortcut: (accelerator: string): Promise<AppPrefsStatus> =>
    ipcRenderer.invoke('prefs:setCaptureShortcut', accelerator),
  setAutoBackup: (enabled: boolean): Promise<AppPrefsStatus> =>
    ipcRenderer.invoke('prefs:setAutoBackup', enabled),
  onBackupChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('backup:changed', handler)
    return () => ipcRenderer.removeListener('backup:changed', handler)
  },
  onWorkflowPrefsChanged: (callback: (prefs: WorkflowPrefs) => void): (() => void) => {
    const handler = (_: unknown, prefs: WorkflowPrefs): void => callback(prefs)
    ipcRenderer.on('prefs:workflowChanged', handler)
    return () => ipcRenderer.removeListener('prefs:workflowChanged', handler)
  },
  appLogRendererError: (report: RendererErrorReport): Promise<void> =>
    ipcRenderer.invoke('app:logRendererError', report),
  onDrawingRenderRequest: (
    callback: (requestId: string, payload: DrawingRenderPayload) => void
  ): (() => void) => {
    const listener = (
      _: Electron.IpcRendererEvent,
      requestId: string,
      payload: DrawingRenderPayload
    ): void => callback(requestId, payload)
    ipcRenderer.on('drawing:renderRequest', listener)
    return () => ipcRenderer.removeListener('drawing:renderRequest', listener)
  },
  sendDrawingRenderResult: (requestId: string, result: DrawingRenderResult): Promise<void> =>
    ipcRenderer.invoke('drawing:renderResult', requestId, result),
  onRendererRecovered: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('app:rendererRecovered', listener)
    return () => ipcRenderer.removeListener('app:rendererRecovered', listener)
  },
  onFlushBeforeQuit: (flush: () => Promise<void>): (() => void) => {
    const listener = (): void => {
      void flush().finally(() => ipcRenderer.send('app:flushedBeforeQuit'))
    }
    ipcRenderer.on('app:flushBeforeQuit', listener)
    return () => ipcRenderer.removeListener('app:flushBeforeQuit', listener)
  },
  onNavigate: (callback: (path: string) => void): (() => void) => {
    const listener = (_: Electron.IpcRendererEvent, path: string): void => callback(path)
    ipcRenderer.on('app:navigate', listener)
    return () => ipcRenderer.removeListener('app:navigate', listener)
  },

  // ===================== BACKUP =====================
  backupGetStatus: (): Promise<BackupStatus> => ipcRenderer.invoke('backup:getStatus'),
  backupChooseFolder: (): Promise<BackupStatus | null> => ipcRenderer.invoke('backup:chooseFolder'),
  backupCreate: (): Promise<BackupSnapshot> => ipcRenderer.invoke('backup:create'),
  backupChooseSnapshot: (): Promise<string | null> => ipcRenderer.invoke('backup:chooseSnapshot'),
  backupInspect: (dir: string): Promise<BackupSnapshot> =>
    ipcRenderer.invoke('backup:inspect', dir),
  backupRestore: (dir: string): Promise<void> => ipcRenderer.invoke('backup:restore', dir),

  // ===================== MCP SERVER =====================
  mcpGetStatus: (): Promise<McpStatus> => ipcRenderer.invoke('mcp:getStatus'),
  mcpSetEnabled: (enabled: boolean): Promise<McpStatus> =>
    ipcRenderer.invoke('mcp:setEnabled', enabled),
  mcpSetCodeMode: (codeMode: boolean): Promise<McpStatus> =>
    ipcRenderer.invoke('mcp:setCodeMode', codeMode),
  mcpSetCodeModePermission: (permission: CodeModePermission): Promise<McpStatus> =>
    ipcRenderer.invoke('mcp:setCodeModePermission', permission),
  mcpSetContextHooks: (on: boolean): Promise<McpStatus | null> =>
    ipcRenderer.invoke('mcp:setContextHooks', on),
  mcpRegenerateToken: (): Promise<McpStatus> => ipcRenderer.invoke('mcp:regenerateToken'),
  mcpLegacyRegistration: (): Promise<string[]> => ipcRenderer.invoke('mcp:legacyRegistration'),
  mcpMigrateRegistration: (): Promise<McpMigrationResult> =>
    ipcRenderer.invoke('mcp:migrateRegistration'),
  handyGetStatus: (): Promise<HandyStatus> => ipcRenderer.invoke('handy:getStatus'),
  handyCheckUpdate: (): Promise<HandyUpdateInfo> => ipcRenderer.invoke('handy:checkUpdate'),
  handyInstall: (): Promise<HandyStatus> => ipcRenderer.invoke('handy:install'),
  handySetEnabled: (enabled: boolean): Promise<HandyStatus> =>
    ipcRenderer.invoke('handy:setEnabled', enabled),
  handySetShortcut: (accelerator: string): Promise<HandyStatus> =>
    ipcRenderer.invoke('handy:setShortcut', accelerator),
  handyOpen: (): Promise<HandyStatus> => ipcRenderer.invoke('handy:open'),
  onHandyStatus: (callback: (status: HandyStatus) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, status: HandyStatus): void => callback(status)
    ipcRenderer.on('handy:status', handler)
    return () => ipcRenderer.removeListener('handy:status', handler)
  },

  terminalCreate: (
    owner: TerminalOwner,
    options: { shell?: string | null; cols?: number; rows?: number }
  ): Promise<TerminalCreateResult> => ipcRenderer.invoke('terminal:create', owner, options),
  terminalWrite: (id: string, data: string): Promise<void> =>
    ipcRenderer.invoke('terminal:write', id, data),
  terminalResize: (id: string, cols: number, rows: number): Promise<void> =>
    ipcRenderer.invoke('terminal:resize', id, cols, rows),
  terminalDispose: (id: string): Promise<void> => ipcRenderer.invoke('terminal:dispose', id),
  terminalList: (): Promise<TerminalSession[]> => ipcRenderer.invoke('terminal:list'),
  terminalCustomize: (
    id: string,
    patch: TerminalTabCustomization
  ): Promise<TerminalSession | null> => ipcRenderer.invoke('terminal:customize', id, patch),
  terminalGetBuffer: (id: string): Promise<TerminalBuffer | null> =>
    ipcRenderer.invoke('terminal:getBuffer', id),
  terminalOpenDirectory: (id: string): Promise<string> =>
    ipcRenderer.invoke('terminal:openDirectory', id),
  terminalPickDirectory: (taskId: number): Promise<string | null> =>
    ipcRenderer.invoke('terminal:pickDirectory', taskId),
  terminalPickProjectDirectory: (projectId: number): Promise<string | null> =>
    ipcRenderer.invoke('terminal:pickProjectDirectory', projectId),
  terminalSetTaskWorkspace: (
    taskId: number,
    workspace: { working_dir?: string | null; start_command?: string | null },
    options?: { confirmDir?: boolean }
  ): Promise<void> => ipcRenderer.invoke('terminal:setTaskWorkspace', taskId, workspace, options),
  onTerminalData: (callback: (id: string, chunk: string, seq: number) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, chunk: string, seq: number): void =>
      callback(id, chunk, seq)
    ipcRenderer.on('terminal:data', handler)
    return () => ipcRenderer.removeListener('terminal:data', handler)
  },
  onTerminalExit: (callback: (id: string, exitCode: number) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, exitCode: number): void =>
      callback(id, exitCode)
    ipcRenderer.on('terminal:exit', handler)
    return () => ipcRenderer.removeListener('terminal:exit', handler)
  },
  onTerminalRemoved: (callback: (id: string) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string): void => callback(id)
    ipcRenderer.on('terminal:removed', handler)
    return () => ipcRenderer.removeListener('terminal:removed', handler)
  }
}

interface NotionConfig {
  apiKey: string
  pageId: string
  databaseId?: string
  autoSync: boolean
  lastSync?: string
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
