import { ElectronAPI } from '@electron-toolkit/preload'
import type { DrawingRenderPayload, DrawingRenderResult } from '@shared/drawingRender'
import type { MentionGroup, MentionType } from '@shared/mentions'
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

interface NotionConfig {
  apiKey: string
  pageId?: string
  databaseId?: string
  autoSync: boolean
  lastSync?: string
}

interface API {
  // Window controls
  minimizeWindow: () => Promise<void>
  maximizeWindow: () => Promise<void>
  closeWindow: () => Promise<void>

  // Cadernos
  listNotebooks: () => Promise<Notebook[]>
  createNotebook: (input: CreateNotebookInput) => Promise<Notebook>
  updateNotebook: (id: number, input: UpdateNotebookInput) => Promise<void>
  deleteNotebook: (id: number) => Promise<void>
  reorderNotebooks: (ids: number[]) => Promise<void>
  listSections: (notebookId: number) => Promise<NotebookSection[]>
  createSection: (input: CreateSectionInput) => Promise<NotebookSection>
  updateSection: (id: number, input: UpdateSectionInput) => Promise<void>
  deleteSection: (id: number) => Promise<void>
  reorderSections: (notebookId: number, ids: number[]) => Promise<void>
  listPages: (sectionId: number) => Promise<NotebookPageSummary[]>
  getPage: (id: number) => Promise<NotebookPage | null>
  createPage: (input: CreatePageInput) => Promise<NotebookPage>
  updatePageTitle: (id: number, title: string) => Promise<void>
  deletePage: (id: number) => Promise<void>
  movePage: (id: number, input: MovePageInput) => Promise<void>
  savePageNotes: (id: number, notes: string | null) => Promise<void>
  savePageDrawing: (id: number, drawing: string | null, preview: Uint8Array | null) => Promise<void>
  searchPages: (query: string) => Promise<PageSearchResult[]>
  locatePage: (id: number) => Promise<PageLocation | null>
  exportPageLocal: (id: number) => Promise<string | null>
  exportNotebookLocal: (id: number) => Promise<{ dir: string; pages: number } | null>
  syncNotebookPageToNotion: (id: number) => Promise<void>
  syncNotebookToNotion: (id: number) => Promise<void>
  onNotebooksRefresh: (callback: () => void) => () => void

  // Workflows
  listAgents: () => Promise<Agent[]>
  getAgent: (id: number) => Promise<Agent>
  createAgent: (input: CreateAgentInput) => Promise<Agent>
  updateAgent: (id: number, input: UpdateAgentInput) => Promise<Agent>
  listAgentUsage: () => Promise<AgentUsage[]>
  deleteAgent: (id: number) => Promise<void>
  listSkills: () => Promise<AgentSkill[]>
  getSkill: (id: number) => Promise<AgentSkill>
  createSkill: (input: CreateAgentSkillInput) => Promise<AgentSkill>
  updateSkill: (id: number, input: UpdateAgentSkillInput) => Promise<AgentSkill>
  deleteSkill: (id: number) => Promise<void>
  listTeams: () => Promise<TeamSummary[]>
  getTeam: (id: number) => Promise<Team>
  createTeam: (input: CreateTeamInput) => Promise<Team>
  updateTeam: (id: number, input: UpdateTeamInput) => Promise<Team>
  deleteTeam: (id: number) => Promise<void>
  listMembers: (teamId: number) => Promise<TeamMember[]>
  saveTeamOrg: (teamId: number, members: TeamOrgMemberInput[]) => Promise<TeamOrgSaved>
  memberUsage: (id: number) => Promise<WorkflowUsage[]>
  listTeamEntry: (teamId: number) => Promise<TeamEntryWorkflow[]>
  setTeamEntry: (teamId: number, entries: TeamEntryWorkflowInput[]) => Promise<TeamEntryWorkflow[]>
  teamIntakePreview: (teamId: number) => Promise<TeamEntryWorkflow[]>
  teamQueue: (teamId: number) => Promise<TeamQueueRun[]>
  teamQueueCounts: () => Promise<TeamQueueCount[]>
  cancelTeamQueue: (teamId: number, taskId?: number) => Promise<number>
  taskTeamState: (taskId: number) => Promise<TaskTeamState | null>
  taskDirChanges: (taskId: number, patch: TaskDirPatch) => Promise<TaskDirChange[]>
  resendToTeam: (taskId: number) => Promise<TaskTeamState>
  listWorkflows: () => Promise<Workflow[]>
  getWorkflow: (id: number) => Promise<Workflow>
  getWorkflowEditorContext: () => Promise<WorkflowEditorContext>
  pickWorkflowDirectory: (current: string | null) => Promise<string | null>
  createWorkflow: (input: CreateWorkflowInput) => Promise<Workflow>
  updateWorkflow: (id: number, input: UpdateWorkflowInput) => Promise<Workflow>
  deleteWorkflow: (id: number) => Promise<void>
  duplicateAgent: (id: number) => Promise<Agent>
  duplicateWorkflow: (id: number) => Promise<Workflow>
  suggestWorkflowMembers: (id: number, teamId: number) => Promise<WorkflowSharePlan>
  linkWorkflowTeam: (
    id: number,
    teamId: number,
    map: WorkflowMemberMap,
    confirmed?: boolean
  ) => Promise<Workflow>
  unlinkWorkflowTeam: (id: number, teamId: number) => Promise<Workflow>
  previewWorkflowMerge: (input: WorkflowMergeInput) => Promise<WorkflowMergePreview>
  mergeWorkflow: (input: WorkflowMergeInput) => Promise<Workflow>
  teamWorkflowProblems: (teamId: number) => Promise<TeamWorkflowProblem[]>
  runWorkflow: (input: WorkflowRunInput) => Promise<WorkflowRun>
  listWorkflowRuns: (filters?: WorkflowRunFilters) => Promise<WorkflowRunSummary[]>
  getWorkflowRun: (id: number) => Promise<WorkflowRunDetail>
  getWorkflowRunLog: (runId: number, stepId: number) => Promise<string | null>
  getWorkflowRunTimes: (runId: number) => Promise<WorkflowRunTimes>
  cancelWorkflowRun: (id: number) => Promise<void>
  setWorkflowRunAutoMode: (id: number, on: boolean) => Promise<void>
  resumeWorkflowRunLoop: (id: number, action: ResumeAction) => Promise<void>
  retryWorkflowRunStep: (id: number) => Promise<void>
  previewProjectDelivery: (
    projectId: number,
    target: ProjectDeliveryTarget
  ) => Promise<ProjectDeliveryPreview>
  startProjectDelivery: (input: StartProjectDeliveryInput) => Promise<ProjectDelivery>
  /** A entrega mais recente do projeto, aberta ou não. */
  getProjectDelivery: (projectId: number) => Promise<ProjectDelivery | null>
  listProjectDeliveries: (filters?: ProjectDeliveryFilters) => Promise<ProjectDelivery[]>
  pauseProjectDelivery: (id: number) => Promise<ProjectDelivery>
  resumeProjectDelivery: (
    id: number,
    action: ProjectDeliveryResumeAction,
    options?: ResumeProjectDeliveryOptions
  ) => Promise<ProjectDelivery>
  stopProjectDelivery: (id: number) => Promise<ProjectDelivery>
  getClaudeStatus: () => Promise<ClaudeStatus>
  pickClaudeBinary: () => Promise<ClaudeStatus | null>
  discoverClaude: () => Promise<ClaudeDiscovery>
  /** Ferramentas do usuário, do projeto (pelo id) e dos plugins ligados. */
  discoverClaudeTools: (projectId: number | null) => Promise<ClaudeTool[]>
  readClaudeItem: (path: string) => Promise<string>
  showClaudeItem: (path: string) => Promise<void>
  previewPackage: (target: PackageTarget) => Promise<PackageResult<ExportPreview>>
  exportPackage: (target: PackageTarget) => Promise<PackageResult<ExportedPackage | null>>
  openPackage: () => Promise<PackageResult<ImportPreview | null>>
  importPackage: (input: ImportInput) => Promise<PackageResult<ImportResult>>
  onWorkflowsRefresh: (callback: () => void) => () => void
  onWorkflowRunEvent: (callback: (event: WorkflowRunEvent) => void) => () => void

  // Task CRUD
  createTask: (data: CreateTaskInput) => Promise<Task>
  listTasks: (filters?: TaskListFilters) => Promise<Task[]>
  countTasks: (filters?: TaskListFilters) => Promise<number>
  getTaskStatusCounts: (filters?: TaskListFilters) => Promise<TaskStatusCounts>
  listActiveTasksLight: () => Promise<TaskListItem[]>
  listRunningTasks: () => Promise<Task[]>
  getTask: (id: number) => Promise<Task | undefined>
  updateTask: (
    id: number,
    data: UpdateTaskInput,
    options?: { confirmDir?: boolean }
  ) => Promise<void>
  updateTaskNotes: (id: number, notes: string | null) => Promise<void>
  saveDrawing: (id: number, drawing: string | null, preview: Uint8Array | null) => Promise<void>
  searchMentions: (query: string, type?: MentionType) => Promise<MentionGroup[]>
  saveNoteImage: (
    owner: NotesOwner,
    bytes: Uint8Array,
    filename: string,
    mime: string
  ) => Promise<{ assetId: string; src: string }>
  exportNotesLocalChoose: (taskId: number) => Promise<string | null>
  exportNotesLocal: (taskId: number) => Promise<boolean>
  syncTaskNotes: (id: number) => Promise<void>
  deleteTask: (id: number) => Promise<void>
  bulkDeleteTasks: (ids: number[]) => Promise<void>
  countArchivedBefore: (cutoff: string) => Promise<number>
  deleteArchivedBefore: (cutoff: string) => Promise<number>
  countTaskActiveRuns: (target: number[] | string) => Promise<number>
  bulkUpdateStatus: (ids: number[], status: TaskStatus) => Promise<void>
  bulkMoveToProject: (
    ids: number[],
    projectId: number | null,
    options?: { confirmDir?: boolean }
  ) => Promise<void>
  archiveTask: (id: number) => Promise<void>
  unarchiveTask: (id: number) => Promise<void>
  taskTotals: (filters?: TaskListFilters) => Promise<{ count: number; seconds: number }>
  restoreArchived: (entries: { id: number; archived_at: string | null }[]) => Promise<void>
  bulkSetArchived: (ids: number[], archived: boolean) => Promise<void>
  startTask: (id: number) => Promise<void>
  stopTask: (id: number) => Promise<void>
  resetTask: (id: number) => Promise<void>
  addManualTime: (id: number, seconds: number) => Promise<void>
  setTotalTime: (id: number, seconds: number) => Promise<void>
  updateStatus: (id: number, status: TaskStatus) => Promise<void>
  getTimeEntries: (taskId: number) => Promise<TimeEntry[]>
  getTaskHistory: (taskId: number, includeSubtasks: boolean) => Promise<TaskHistoryView>
  addTaskHistory: (taskId: number, doc: string) => Promise<number>
  updateTimeEntry: (id: number, startIso: string, endIso: string) => Promise<void>
  deleteTimeEntry: (id: number) => Promise<void>
  listTimeEntriesRange: (fromIso: string, toIso: string) => Promise<TimeEntrySpan[]>
  getActiveTimeEntry: (taskId: number) => Promise<TimeEntry | undefined>
  showNotification: (title: string, body: string, taskId?: number) => void
  listFeed: (filters?: FeedListFilters) => Promise<FeedItem[]>
  getFeedItem: (id: number) => Promise<FeedItem | null>
  getFeedCounts: () => Promise<FeedCounts>
  markFeedRead: (ids: number[] | 'all', read: boolean) => Promise<number>
  deleteFeedItems: (ids: number[]) => Promise<number>
  answerFeed: (id: number, answer: string, rules?: string[]) => Promise<FeedItem>
  onFeedRefresh: (callback: () => void) => () => void
  loadGraph: () => Promise<GraphView>
  listMemory: () => Promise<MemoryFactView[]>
  createMemory: (draft: MemoryDraft, options?: MemorySaveOptions) => Promise<MemorySaveResult>
  updateMemory: (id: number, edit: MemoryEdit) => Promise<void>
  pinMemory: (id: number, pinned: boolean) => Promise<void>
  keepMemory: (id: number) => Promise<void>
  confirmMemory: (id: number) => Promise<void>
  deleteMemory: (id: number) => Promise<void>
  listMemorySuggestions: () => Promise<MemorySuggestionView[]>
  countMemorySuggestions: () => Promise<number>
  acceptMemorySuggestion: (id: number, options?: MemoryAcceptOptions) => Promise<MemorySaveResult>
  refuseMemorySuggestion: (id: number) => Promise<void>

  gitStatus: (taskId: number) => Promise<GitStatusResult>
  gitNeighbors: (taskId: number) => Promise<RepoNeighbor[]>
  gitDiff: (taskId: number, request: GitDiffRequest) => Promise<GitDiffResult>
  gitStage: (taskId: number, paths: string[] | null) => Promise<GitOpResult>
  gitUnstage: (taskId: number, paths: string[] | null) => Promise<GitOpResult>
  gitCommit: (taskId: number, message: string) => Promise<GitOpResult>
  gitPush: (taskId: number) => Promise<GitOpResult>
  gitPublish: (taskId: number) => Promise<GitOpResult>
  gitFetch: (taskId: number, opts?: { auto?: boolean }) => Promise<GitOpResult>
  gitPull: (taskId: number) => Promise<GitOpResult>
  filesList: (taskId: number, path: string) => Promise<FilesListResult>
  filesRead: (taskId: number, path: string) => Promise<FileReadResult>
  filesWrite: (taskId: number, request: FilesWriteRequest) => Promise<FilesWriteResult>
  filesCreate: (taskId: number, request: FilesCreateRequest) => Promise<FilesCreateResult>
  filesRename: (taskId: number, request: FilesRenameRequest) => Promise<FilesCreateResult>
  filesCount: (taskId: number, path: string) => Promise<FilesCountResult>
  filesDelete: (taskId: number, path: string) => Promise<FilesOpResult>
  filesShow: (taskId: number, path: string) => Promise<FilesOpResult>

  // Float window controls
  updateFloatTimer: (timers: FloatTimerData[]) => Promise<void>
  clearFloatTimer: () => Promise<void>
  restoreFromFloat: () => Promise<void>
  stopFromFloat: (taskId: number) => Promise<void>
  stopAllFromFloat: () => Promise<void>
  openTaskFromFloat: (taskId: number) => Promise<void>
  onFloatUpdate: (callback: (timers: FloatTimerData[]) => void) => () => void
  onFloatClear: (callback: () => void) => () => void
  onTimerStopped: (callback: (taskId: number) => void) => () => void

  // Tasks refresh event
  onTasksRefresh: (callback: () => void) => () => void

  // Statistics
  // FASE 4.2: Advanced stats
  getPeriodStats: (period: StatsPeriod) => Promise<PeriodStats>
  generateWeeklyPDF: (range?: { start: string; end: string }) => Promise<boolean>

  // Tags
  createTag: (name: string, color?: string) => Promise<Tag>
  listTags: () => Promise<Tag[]>
  listTagsWithUsage: () => Promise<TagWithUsage[]>
  updateTag: (id: number, data: UpdateTagInput) => Promise<void>
  mergeTags: (sourceId: number, targetId: number) => Promise<number>
  getOrCreateTag: (name: string) => Promise<Tag>
  deleteTag: (id: number) => Promise<void>
  getTaskTags: (taskId: number) => Promise<Tag[]>
  setTaskTags: (taskId: number, tagIds: number[]) => Promise<void>

  // Projects
  createProject: (data: CreateProjectInput) => Promise<Project>
  getProject: (id: number) => Promise<Project | undefined>
  listProjects: (status?: ProjectStatus) => Promise<Project[]>
  updateProject: (id: number, data: UpdateProjectInput) => Promise<void>
  deleteProject: (id: number) => Promise<void>
  listMilestones: (projectId: number) => Promise<ProjectMilestone[]>
  createMilestone: (input: CreateMilestoneInput) => Promise<ProjectMilestone>
  updateMilestone: (id: number, patch: UpdateMilestoneInput) => Promise<ProjectMilestone>
  setMilestoneDone: (id: number, done: boolean) => Promise<ProjectMilestone>
  deleteMilestone: (id: number) => Promise<void>
  getProjectTasks: (projectId: number) => Promise<Task[]>

  // Contexts
  createContext: (name: string, icon?: string, color?: string) => Promise<Context>
  listContexts: () => Promise<Context[]>
  listContextsWithUsage: () => Promise<ContextWithUsage[]>
  mergeContexts: (sourceId: number, targetId: number) => Promise<number>
  updateContext: (
    id: number,
    data: { name?: string; icon?: string; color?: string }
  ) => Promise<void>
  deleteContext: (id: number) => Promise<void>
  getTaskContexts: (taskId: number) => Promise<Context[]>
  setTaskContexts: (taskId: number, contextIds: number[]) => Promise<void>

  // Weekly Reviews
  createWeeklyReview: () => Promise<WeeklyReview>
  getWeeklyReview: (id: number) => Promise<WeeklyReview | undefined>
  listWeeklyReviews: () => Promise<WeeklyReview[]>
  getLastWeeklyReview: () => Promise<WeeklyReview | undefined>
  updateWeeklyReviewNotes: (id: number, notes: string) => Promise<void>
  setWeeklyReviewStep: (
    id: number,
    key: ReviewStepKey,
    status: ReviewStepStatus | null
  ) => Promise<WeeklyReview>
  setWeeklyReviewCurrentStep: (id: number, key: ReviewStepKey) => Promise<WeeklyReview>
  discardWeeklyReview: (id: number) => Promise<void>
  bumpWeeklyReviewCounter: (
    id: number,
    key: ReviewCounterKey,
    taskId?: number
  ) => Promise<WeeklyReview>
  completeWeeklyReview: (id: number, notes?: string) => Promise<WeeklyReview>
  getReviewPastWeek: () => Promise<ReviewPastWeek>
  getReviewHealthIndicators: () => Promise<ReviewHealthIndicators>

  // FASE 2: Subtarefas
  listSubtasks: (parentId: number) => Promise<Task[]>
  reorderSubtasks: (parentId: number, taskIds: number[]) => Promise<void>
  setProjectSequence: (projectId: number, taskIds: number[]) => Promise<void>
  createSubtask: (data: { name: string; parent_task_id: number }) => Promise<Task>

  // FASE 2: Dependências
  getDependencies: (taskId: number) => Promise<TaskDependency[]>
  addDependency: (taskId: number, dependsOnId: number) => Promise<void>
  removeDependency: (taskId: number, dependsOnId: number) => Promise<void>

  // FASE 2: Agendamento
  getTasksForDate: (date: string) => Promise<Task[]>
  scheduleTaskForDate: (taskId: number, date: string | null) => Promise<void>

  // FASE 2: Eventos push
  onTaskUnblocked: (callback: (taskId: number, taskName: string) => void) => () => void

  // Quick Capture
  openQuickCapture: () => Promise<void>
  quickCapture: (name: string) => Promise<Task>
  closeQuickCapture: () => Promise<void>

  // Notion Integration
  notionGetConfig: () => Promise<NotionConfig | null>
  notionSaveConfig: (config: NotionConfig) => Promise<void>
  notionClearConfig: () => Promise<void>
  notionTestConnection: () => Promise<{ success: boolean; message: string }>
  notionSyncTask: (taskId: number) => Promise<string>
  notionSyncAllTasks: () => Promise<{ success: number; failed: number }>
  notionCreateDatabase: () => Promise<string>

  // Google Calendar
  jiraGetStatus: () => Promise<JiraStatus>
  jiraSaveCredentials: (input: JiraCredentialsInput) => Promise<JiraStatus>
  jiraTest: () => Promise<JiraUser>
  jiraListBoards: () => Promise<JiraBoardSummary[]>
  jiraSaveBoards: (boardIds: number[]) => Promise<JiraStatus>
  jiraSaveMapping: (mapping: Record<string, TaskStatus>) => Promise<JiraStatus>
  jiraSaveOptions: (input: JiraOptionsInput) => Promise<JiraStatus>
  jiraDisconnect: () => Promise<JiraStatus>
  jiraImportNow: () => Promise<JiraImportResult | null>
  jiraListTransitions: (taskId: number) => Promise<JiraTransitionOption[]>
  jiraTransition: (taskId: number, transitionId: string) => Promise<void>
  jiraGetFields: (taskId: number) => Promise<JiraIssueFields>
  jiraGetChildren: (taskId: number) => Promise<JiraChildrenResult>
  jiraUpdateField: (
    taskId: number,
    fieldId: string,
    value: JiraFieldInput
  ) => Promise<JiraIssueFields>
  jiraSearchUsers: (taskId: number, fieldId: string, query: string) => Promise<JiraUser[]>
  onJiraSync: (
    callback: (status: 'syncing' | 'success' | 'error', detail?: string) => void
  ) => () => void
  onNotionSync: (
    callback: (status: 'syncing' | 'success' | 'error', detail?: string) => void
  ) => () => void
  gcalGetStatus: () => Promise<GcalStatus>
  gcalSaveCredentials: (clientId: string, clientSecret: string) => Promise<GcalStatus>
  gcalConnect: (permission?: GooglePermission, mode?: GoogleClientMode) => Promise<GcalStatus>
  gcalDisconnect: () => Promise<GcalStatus>
  driveStatus: (target: DriveTarget) => Promise<DriveTargetStatus>
  driveSend: (target: DriveTarget) => Promise<DriveTargetStatus>
  driveUnlink: (target: DriveTarget) => Promise<DriveTargetStatus>
  driveSendNotebook: (notebookId: number) => Promise<DriveNotebookResult>
  driveRootUrl: () => Promise<string>
  onDriveStatus: (
    callback: (target: DriveEventTarget, status: DriveTargetStatus | null) => void
  ) => () => void
  gcalSetAutoSync: (enabled: boolean) => Promise<GcalStatus>
  gcalSetTaskSync: (taskId: number, enabled: boolean) => Promise<void>
  gcalSyncTask: (taskId: number) => Promise<void>
  gcalSyncAll: () => Promise<{ success: number; failed: number }>
  onGcalSync: (
    callback: (status: 'syncing' | 'success' | 'error', detail?: string) => void
  ) => () => void

  // FASE 4.3: Blocos de Tempo
  createTimeBlock: (data: CreateTimeBlockInput) => Promise<TimeBlock>
  getTimeBlocksForDate: (date: string) => Promise<TimeBlock[]>
  getTimeBlocksForWeek: (startDate: string) => Promise<TimeBlock[]>
  updateTimeBlock: (id: number, data: UpdateTimeBlockInput) => Promise<TimeBlock>
  getTimeBlocksForRange: (from: string, to: string) => Promise<TimeBlock[]>
  getCalendarTasks: (from: string, to: string) => Promise<Task[]>
  getUnscheduledTasks: (
    from: string,
    to: string,
    filters?: UnscheduledTaskFilters
  ) => Promise<Task[]>
  deleteTimeBlock: (id: number) => Promise<TimeBlock | null>

  // FASE 4: Áreas de Foco
  createArea: (data: CreateAreaInput) => Promise<Area>
  getArea: (id: number) => Promise<Area | undefined>
  listAreas: () => Promise<Area[]>
  updateArea: (id: number, data: UpdateAreaInput) => Promise<void>
  deleteArea: (id: number) => Promise<void>

  // FASE 4: Objetivos (Goals)
  createGoal: (data: CreateGoalInput) => Promise<Goal>
  getGoal: (id: number) => Promise<Goal | undefined>
  listGoals: (areaId?: number) => Promise<Goal[]>
  updateGoal: (id: number, data: UpdateGoalInput) => Promise<void>
  deleteGoal: (id: number) => Promise<void>

  // Inicialização
  appGetVersion: () => Promise<string>
  appGetAutostart: () => Promise<boolean>
  appOpenExternal: (url: string) => Promise<void>
  appSetAutostart: (enabled: boolean) => Promise<boolean>
  appSetThemeSource: (preference: ThemePreference) => Promise<void>
  getWorkflowPrefs: () => Promise<WorkflowPrefs>
  setWorkflowPrefs: (patch: WorkflowPrefsPatch) => Promise<WorkflowPrefs>
  onWorkflowPrefsChanged: (callback: (prefs: WorkflowPrefs) => void) => () => void
  getAppPrefs: () => Promise<AppPrefsStatus>
  setCaptureShortcut: (accelerator: string) => Promise<AppPrefsStatus>
  setAutoBackup: (enabled: boolean) => Promise<AppPrefsStatus>
  onBackupChanged: (callback: () => void) => () => void
  appLogRendererError: (report: RendererErrorReport) => Promise<void>
  onDrawingRenderRequest: (
    callback: (requestId: string, payload: DrawingRenderPayload) => void
  ) => () => void
  sendDrawingRenderResult: (requestId: string, result: DrawingRenderResult) => Promise<void>
  onRendererRecovered: (callback: () => void) => () => void
  onFlushBeforeQuit: (flush: () => Promise<void>) => () => void
  onNavigate: (callback: (path: string) => void) => () => void

  // Backup
  backupGetStatus: () => Promise<BackupStatus>
  backupChooseFolder: () => Promise<BackupStatus | null>
  backupCreate: () => Promise<BackupSnapshot>
  backupChooseSnapshot: () => Promise<string | null>
  backupInspect: (dir: string) => Promise<BackupSnapshot>
  backupRestore: (dir: string) => Promise<void>

  // MCP Server
  mcpGetStatus: () => Promise<McpStatus>
  mcpSetEnabled: (enabled: boolean) => Promise<McpStatus>
  mcpSetCodeMode: (codeMode: boolean) => Promise<McpStatus>
  mcpSetCodeModePermission: (permission: CodeModePermission) => Promise<McpStatus>
  /** `null`: o settings.json do Claude Code está inválido e nada foi gravado. */
  mcpSetContextHooks: (on: boolean) => Promise<McpStatus | null>
  mcpRegenerateToken: () => Promise<McpStatus>
  mcpLegacyRegistration: () => Promise<string[]>
  mcpMigrateRegistration: () => Promise<McpMigrationResult>
  handyGetStatus: () => Promise<HandyStatus>
  handyCheckUpdate: () => Promise<HandyUpdateInfo>
  handyInstall: () => Promise<HandyStatus>
  handySetEnabled: (enabled: boolean) => Promise<HandyStatus>
  handySetShortcut: (accelerator: string) => Promise<HandyStatus>
  handyOpen: () => Promise<HandyStatus>
  onHandyStatus: (callback: (status: HandyStatus) => void) => () => void

  // Terminal embutido
  terminalCreate: (
    owner: TerminalOwner,
    options: { shell?: string | null; cols?: number; rows?: number }
  ) => Promise<TerminalCreateResult>
  terminalWrite: (id: string, data: string) => Promise<void>
  terminalResize: (id: string, cols: number, rows: number) => Promise<void>
  terminalDispose: (id: string) => Promise<void>
  terminalList: () => Promise<TerminalSession[]>
  terminalCustomize: (
    id: string,
    patch: TerminalTabCustomization
  ) => Promise<TerminalSession | null>
  terminalGetBuffer: (id: string) => Promise<TerminalBuffer | null>
  terminalOpenDirectory: (id: string) => Promise<string>
  terminalPickDirectory: (taskId: number) => Promise<string | null>
  terminalPickProjectDirectory: (projectId: number) => Promise<string | null>
  terminalSetTaskWorkspace: (
    taskId: number,
    workspace: { working_dir?: string | null; start_command?: string | null },
    options?: { confirmDir?: boolean }
  ) => Promise<void>
  onTerminalData: (callback: (id: string, chunk: string, seq: number) => void) => () => void
  onTerminalExit: (callback: (id: string, exitCode: number) => void) => () => void
  onTerminalRemoved: (callback: (id: string) => void) => () => void
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: API
  }
}
