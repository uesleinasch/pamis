import type { TerminalTabIcon } from './terminalTab'
import type { RecommendedTool, ToolKind } from './recommendedTools'
import type { WorkModePatch } from './workMode'
import type { StepTime } from './stepTime'

// ===================== STATUS & CATEGORY =====================

export type TaskStatus =
  | 'inbox'
  | 'aguardando'
  | 'proximas'
  | 'executando'
  | 'finalizada'
  | 'someday'
export type TaskCategory = 'urgente' | 'prioridade' | 'normal' | 'time_leak'
export type ProjectStatus = 'active' | 'someday' | 'done' | 'archived'
export type EnergyLevel = 'alto' | 'medio' | 'baixo'

// ===================== TASK HISTORY =====================

export type TaskHistoryEntryKind = 'checkpoint' | 'operation' | 'note'
export type TaskHistoryKind = TaskHistoryEntryKind | 'status'
export type TaskHistoryOrigin = 'app' | 'mcp'

export interface HistoryFile {
  path: string
  why?: string
  /** Hash de blob do git do conteúdo no momento da gravação. */
  version?: string
}

export interface TaskHistoryItem {
  id: number
  task_id: number
  task_name: string
  kind: TaskHistoryKind
  origin: TaskHistoryOrigin | null
  summary: string | null
  done: string | null
  remaining: string | null
  from_status: TaskStatus | null
  to_status: TaskStatus | null
  created_at: string
  session_id?: string | null
  body?: string | null
  files?: HistoryFile[]
  decisions?: string[]
  corrections?: string[]
}

export interface TaskHistoryView {
  entries: TaskHistoryItem[]
  lastCheckpoint: TaskHistoryItem | null
}

export interface AddTaskHistoryInput {
  task_id: number
  summary: string
  kind?: TaskHistoryEntryKind
  done?: string | null
  remaining?: string | null
  session_id?: string | null
  body?: string | null
  files?: HistoryFile[]
  decisions?: string[]
  corrections?: string[]
}

// ===================== TAG =====================

export interface Tag {
  id: number
  name: string
  color: string
  created_at: string
}

export interface TagWithUsage extends Tag {
  task_count: number
  open_count: number
}

export interface UpdateTagInput {
  name?: string
  color?: string
}

// ===================== CONTEXT =====================

export interface Context {
  id: number
  name: string
  icon: string
  color: string
  created_at: string
}

export interface ContextWithUsage extends Context {
  task_count: number
  open_count: number
}

// ===================== PROJECT =====================

export interface Project {
  id: number
  name: string
  description?: string
  outcome?: string
  status: ProjectStatus
  color: string
  due_date?: string
  area_id?: number
  area_name?: string
  goal_id?: number | null
  goal_name?: string | null
  created_at: string
  updated_at: string
  task_count?: number
  completed_task_count?: number
  open_task_count?: number
  total_seconds?: number
  next_action?: string
  next_action_id?: number
  last_activity_at?: string
  next_task_id?: number | null
  working_dir?: string | null
  work_mode?: string | null
  recommended_tools?: string | null
}

export type MilestoneKind = 'inicio' | 'desenvolvimento' | 'fim'

export interface ProjectMilestone {
  id: number
  project_id: number
  name: string
  kind: MilestoneKind
  due_date: string | null
  description: string | null
  done_at: string | null
  created_at: string
  updated_at: string
  task_count: number
  done_task_count: number
}

export interface CreateMilestoneInput {
  project_id: number
  name: string
  kind: MilestoneKind
  due_date?: string | null
  description?: string | null
}

export interface UpdateMilestoneInput {
  name?: string
  kind?: MilestoneKind
  due_date?: string | null
  description?: string | null
}

export interface CreateProjectInput {
  name: string
  description?: string
  outcome?: string
  status?: ProjectStatus
  color?: string
  due_date?: string
  area_id?: number
  goal_id?: number
  working_dir?: string | null
}

export interface UpdateProjectInput {
  name?: string
  description?: string
  outcome?: string
  status?: ProjectStatus
  color?: string
  due_date?: string | null
  area_id?: number | null
  goal_id?: number | null
  working_dir?: string | null
  work_mode?: WorkModePatch | null
  recommended_tools?: RecommendedTool[] | null
  next_task_id?: number | null
}

// ===================== AREA (GTD Horizonte 2) =====================

export interface Area {
  id: number
  name: string
  description?: string
  icon: string
  created_at: string
  project_count?: number
}

export interface CreateAreaInput {
  name: string
  description?: string
  icon?: string
}

export interface UpdateAreaInput {
  name?: string
  description?: string
  icon?: string
}

// ===================== GOAL (GTD Horizontes 3-5) =====================

export type GoalHorizon = 3 | 4 | 5

export interface Goal {
  id: number
  name: string
  description?: string
  horizon: GoalHorizon
  area_id?: number
  area_name?: string
  project_count?: number
  done_at?: string | null
  created_at: string
  updated_at: string
}

export interface CreateGoalInput {
  name: string
  description?: string
  horizon: GoalHorizon
  area_id?: number
}

export interface UpdateGoalInput {
  name?: string
  description?: string
  horizon?: GoalHorizon
  area_id?: number | null
  done?: boolean
}

// ===================== RECURRENCE =====================

export interface RecurrenceRule {
  type: 'daily' | 'weekly' | 'monthly'
  dayOfWeek?: number // 0–6 for weekly (0 = Sunday)
  dayOfMonth?: number // 1–31 for monthly
}

// ===================== TASK DEPENDENCY =====================

export interface TaskDependency {
  task_id: number
  depends_on_task_id: number
  depends_on_task_name?: string
}

export interface FloatTimerData {
  taskId: number
  taskName: string
  category: TaskCategory
  seconds: number
}

// ===================== TASK =====================

export interface Task {
  id: number
  name: string
  description?: string
  total_seconds: number
  time_limit_seconds?: number
  status: TaskStatus
  category: TaskCategory
  is_running: boolean
  is_archived: boolean
  archived_at?: string | null
  status_changed_at?: string | null
  notes_changed_at?: string | null
  project_id?: number
  milestone_id?: number | null
  milestone_name?: string | null
  project_name?: string
  project_color?: string
  created_at: string
  updated_at: string
  tags?: Tag[]
  contexts?: Context[]
  // FASE 2 fields
  scheduled_date?: string // DATE string 'YYYY-MM-DD'
  due_date?: string // DATETIME string
  recurrence_rule?: string // JSON string of RecurrenceRule
  parent_task_id?: number // subtask relationship
  recurrence_source_id?: number // id of the task that spawned this recurrence instance
  day_order?: number // ordering within TodayPage
  sequence?: number | null
  subtask_count?: number // computed
  completed_subtask_count?: number // computed
  is_blocked?: boolean // computed from dependencies
  blocked_by?: number[]
  // FASE 4.2: Energy Tracking
  energy_level?: EnergyLevel
  // FASE 5: Notas ricas (JSON serializado — ProseMirror/Tiptap; legado Editor.js)
  notes?: string
  // Tiptap: caminho do arquivo de exportação local (Markdown)
  local_export_path?: string
  // Desenho da task (JSON serializado do Excalidraw); o PNG derivado vive em userData/drawings
  drawing?: string
  gcal_sync?: boolean
  scheduled_time?: string | null
  scheduled_end_time?: string | null
  due_time?: string | null
  external_url?: string | null
  waiting_for?: string | null
  working_dir?: string | null
  project_working_dir?: string | null
  work_mode?: string | null
  parent_work_mode?: string | null
  project_work_mode?: string | null
  recommended_tools?: string | null
  parent_recommended_tools?: string | null
  project_recommended_tools?: string | null
  start_command?: string | null
  git_branch?: string | null
  worktree_dir?: string | null
  pr_url?: string | null
  jira_key?: string | null
  jira_status?: string | null
  jira_space?: string | null
  jira_issue_type?: string | null
  jira_issue_kind?: JiraIssueKind | null
  jira_parent_key?: string | null
  jira_parent_summary?: string | null
  team_id?: number | null
  workflow_id?: number | null
  team_badge?: TaskTeamBadge | null
}

export type JiraIssueKind = 'epic' | 'story' | 'task' | 'bug' | 'subtask'

export interface JiraChildIssue {
  key: string
  summary: string
  statusName: string | null
  issueType: string | null
  issueKind: JiraIssueKind | null
  url: string
  taskId: number | null
}

export interface JiraChildrenResult {
  children: JiraChildIssue[]
  remoteError: string | null
}

export interface CreateTaskInput {
  name: string
  description?: string
  time_limit_seconds?: number
  category?: TaskCategory
  tagIds?: number[]
  tagNames?: string[]
  project_id?: number
  contextIds?: number[]
  // FASE 2 fields
  scheduled_date?: string
  due_date?: string
  recurrence_rule?: string
  parent_task_id?: number
  recurrence_source_id?: number
  // FASE 4.2
  energy_level?: EnergyLevel
  gcal_sync?: boolean
  scheduled_time?: string | null
  scheduled_end_time?: string | null
  due_time?: string | null
  external_url?: string | null
  waiting_for?: string | null
  team_id?: number | null
  workflow_id?: number | null
}

export interface UpdateTaskInput {
  name?: string
  description?: string
  time_limit_seconds?: number
  status?: TaskStatus
  category?: TaskCategory
  tagIds?: number[]
  tagNames?: string[]
  project_id?: number | null
  parent_task_id?: number | null
  contextIds?: number[]
  // FASE 2 fields
  scheduled_date?: string | null
  due_date?: string | null
  recurrence_rule?: string | null
  day_order?: number | null
  // FASE 4.2
  energy_level?: EnergyLevel | null
  gcal_sync?: boolean
  scheduled_time?: string | null
  scheduled_end_time?: string | null
  due_time?: string | null
  external_url?: string | null
  waiting_for?: string | null
  work_mode?: WorkModePatch | null
  recommended_tools?: RecommendedTool[] | null
  milestone_id?: number | null
  team_id?: number | null
  workflow_id?: number | null
}

export type GoogleClientMode = 'builtin' | 'custom'
export type GooglePermission = 'calendar' | 'drive'
export type GooglePermissions = Record<GooglePermission, boolean>

export interface DriveTarget {
  kind: 'task' | 'page'
  id: number
}

export type DriveEventTarget = DriveTarget | { kind: 'notebook'; id: number }

export type DriveSyncState = 'idle' | 'sending' | 'linked' | 'error'

export interface DriveTargetStatus {
  state: DriveSyncState
  linked: boolean
  path: string | null
  url: string | null
  error: string | null
}

export interface DriveNotebookResult {
  pages: number
  path: string
  url: string
}

export interface GcalStatus {
  clientId: string
  hasClientSecret: boolean
  connected: boolean
  autoSync: boolean
  mode: GoogleClientMode
  builtinAvailable: boolean
  email?: string
  permissions: GooglePermissions
}

export interface JiraBoardSummary {
  id: number
  name: string
  spaceKey?: string | null
  spaceName?: string | null
}

export interface JiraTransitionOption {
  id: string
  name: string
  category: 'new' | 'indeterminate' | 'done'
}

export interface JiraUser {
  accountId: string
  displayName: string
}

export interface JiraFieldOption {
  id: string
  label: string
}

export type JiraFieldView =
  | { kind: 'string' | 'text'; value: string | null }
  | { kind: 'number'; value: number | null }
  | { kind: 'date' | 'datetime'; value: string | null }
  | { kind: 'select'; value: string | null; options: JiraFieldOption[] }
  | { kind: 'multiselect'; value: string[]; options: JiraFieldOption[] }
  | { kind: 'labels'; value: string[] }
  | { kind: 'user'; value: JiraUser | null }
  | { kind: 'sprint'; value: number | null; options: JiraFieldOption[] }
  | { kind: 'readonly'; value: string }

export type JiraField = JiraFieldView & {
  id: string
  name: string
  required: boolean
}

export type JiraFieldInput = string | number | string[] | null

export interface JiraIssueFields {
  key: string
  url: string
  statusName: string
  fields: JiraField[]
  me: JiraUser | null
}

export interface JiraSpace {
  key: string
  name: string
}

export interface JiraKnownStatus {
  name: string
  category: 'new' | 'indeterminate' | 'done'
}

export interface JiraCredentialsInput {
  site: string
  email: string
  apiToken: string
}

export interface JiraOptionsInput {
  syncToNotion?: boolean
  autoImportMinutes?: number
  projectId?: number | null
  spaceProjects?: Record<string, number>
  syncWorklogs?: boolean
  jqlQueries?: string[]
}

export interface JiraImportResult {
  created: number
  updated: number
  unchanged: number
  taskIds: number[]
}

export interface JiraStatus {
  site: string
  email: string
  hasToken: boolean
  connected: boolean
  boardIds: number[]
  boards: JiraBoardSummary[]
  jqlQueries: string[]
  knownStatuses: JiraKnownStatus[]
  knownSpaces: JiraSpace[]
  spaceProjects: Record<string, number>
  statusMapping: Record<string, TaskStatus>
  syncToNotion: boolean
  autoImportMinutes: number
  projectId: number | null
  lastImportAt: string | null
  syncWorklogs: boolean
}

export interface BackupCounts {
  tasks: number | null
  projects: number | null
  timeEntries: number | null
}

export interface BackupSnapshot {
  name: string
  path: string
  createdAt: string
  sizeBytes: number
  counts: BackupCounts
  /** false: snapshot sem MANIFEST.txt, os arquivos não puderam ser conferidos. */
  verified?: boolean
}

export interface BackupStatus {
  folder: string | null
  snapshots: BackupSnapshot[]
}

export interface TimeEntry {
  id: number
  task_id: number
  start_time: string
  end_time: string | null
  duration_seconds: number | null
}

export interface TimeEntrySpan extends TimeEntry {
  task_name: string
  task_category: TaskCategory
  project_color: string | null
}

// ===================== TASK LIST FILTERS =====================

export type TaskSort =
  | 'updated'
  | 'due_date'
  | 'archived'
  | 'name'
  | 'total_time'
  | 'status_changed'
  | 'sequence'

export interface TaskListFilters {
  archived?: boolean
  status?: TaskStatus | 'all'
  category?: TaskCategory | 'all'
  projectId?: number | 'none' | null
  teamId?: number | 'none' | null
  tagId?: number | null
  contextId?: number | null
  search?: string
  blockedOnly?: boolean
  dueBefore?: string
  dueAfter?: string
  archivedBefore?: string
  archivedAfter?: string
  overdueAt?: { date: string; time: string }
  energy?: EnergyLevel
  excludeStatus?: TaskStatus[]
  staleDays?: number
  sort?: TaskSort
  limit?: number
  offset?: number
}

export type TaskListItem = Pick<Task, 'id' | 'name' | 'status' | 'category' | 'project_id'>

// ===================== WEEKLY REVIEW =====================

export type ReviewStepKey =
  | 'collect'
  | 'inbox'
  | 'mind'
  | 'next'
  | 'past'
  | 'upcoming'
  | 'waiting'
  | 'projects'
  | 'someday'
  | 'creative'

export type ReviewStepStatus = 'done' | 'skipped'

export type ReviewSteps = Partial<Record<ReviewStepKey, ReviewStepStatus>>

export type ReviewCounterKey = 'collected' | 'processed' | 'nextSet' | 'chased' | 'cleaned'

export type ReviewCounters = Record<ReviewCounterKey, number>

export interface WeeklyReview {
  id: number
  started_at: string
  completed_at?: string
  inbox_cleared: boolean
  notes?: string
  steps: ReviewSteps
  current_step: ReviewStepKey | null
  step_total: number
  counters: ReviewCounters
  captured: number[]
  start_health: ReviewHealthIndicators | null
}

export interface ReviewPastItem {
  kind: 'work' | 'event'
  task_id: number
  name: string
  seconds: number
  done: boolean
  time?: string
}

export interface ReviewPastDay {
  day: string
  items: ReviewPastItem[]
}

export interface ReviewPastWeek {
  from: string
  to: string
  days: ReviewPastDay[]
}

export interface ReviewHealthIndicators {
  inboxCount: number
  oldestInboxDays: number | null
  projectsWithoutNextAction: number
  stalledProjects: number
  staleWaitingTasks: number
  staleNextTasks: number
  overdueTasks: number
  somedayCount: number
  daysSinceLastReview: number | null
  inboxProcessedWeek: number
  inboxProcessedRate: number | null
}

// ===================== STATS POR PERÍODO (dashboard) =====================

export interface StatsPeriod {
  start: string
  end: string
  projectId: number | null
}

export type StatsGranularity = 'day' | 'week' | 'month'

export interface StatsBucket {
  key: string
  seconds: number
  current: boolean
}

export interface StatsComparison {
  value: number
  previous: number
}

export interface StatsTimeRow {
  id: number | null
  name: string
  color: string | null
  seconds: number
}

export interface StatsTaskRow {
  taskId: number
  name: string
  projectName: string | null
  projectColor: string | null
  seconds: number
}

export interface StatsCategoryRow {
  category: TaskCategory
  seconds: number
  taskCount: number
}

export interface StatsEnergyRow {
  energy: EnergyLevel
  seconds: number
  taskCount: number
  avgSeconds: number
}

export interface StatsHourCell {
  weekday: number
  hour: number
  seconds: number
}

export interface PeriodStats {
  period: StatsPeriod
  previous: { start: string; end: string }
  granularity: StatsGranularity
  focusSeconds: StatsComparison
  workdayAvgSeconds: number
  buckets: StatsBucket[]
  completedTasks: StatsComparison
  sessions: StatsComparison
  avgSessionSeconds: StatsComparison
  byProject: StatsTimeRow[]
  byArea: StatsTimeRow[]
  byContext: StatsTimeRow[]
  topTasks: StatsTaskRow[]
  byCategory: StatsCategoryRow[]
  byEnergy: StatsEnergyRow[]
  hourly: StatsHourCell[]
  daily: { date: string; seconds: number }[]
}

// ===================== TIME BLOCK (GTD Time Blocking) =====================

export interface TimeBlock {
  id: number
  task_id: number
  task_name?: string
  task_category?: TaskCategory
  task_status?: TaskStatus
  task_running?: number
  task_gcal_sync?: number
  task_total_seconds?: number
  project_name?: string | null
  project_color?: string | null
  date: string // 'YYYY-MM-DD'
  start_time: string // 'HH:MM'
  end_time: string // 'HH:MM'
  created_at: string
}

export interface CreateTimeBlockInput {
  task_id: number
  date: string
  start_time: string
  end_time: string
}

export interface UnscheduledTaskFilters {
  search?: string
  projectId?: number | null
  limit?: number
}

export interface UpdateTimeBlockInput {
  task_id?: number
  date?: string
  start_time?: string
  end_time?: string
}

// ===================== FASE 4.2: DASHBOARD AVANÇADO =====================

export interface GtdMetrics {
  inboxCompletionRate: number
  avgProcessingTimeSeconds: number
  staleProjects: Array<{ id: number; name: string; daysSinceActivity: number }>
  staleWaitingTasks: Array<{ id: number; name: string; daysSinceUpdate: number }>
  taskFlowCounts: Record<string, number>
}

export const ENERGY_LABELS: Record<EnergyLevel, string> = {
  alto: 'Alta',
  medio: 'Média',
  baixo: 'Baixa'
}

// ===================== LABELS & COLORS =====================

export const STATUS_LABELS: Record<TaskStatus, string> = {
  inbox: 'Inbox',
  aguardando: 'Aguardando',
  proximas: 'Próximas',
  executando: 'Executando',
  finalizada: 'Finalizada',
  someday: 'Someday'
}

export const CATEGORY_LABELS: Record<TaskCategory, string> = {
  urgente: 'Urgente',
  prioridade: 'Prioridade',
  normal: 'Normal',
  time_leak: 'Time leak'
}

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: 'Ativo',
  someday: 'Someday',
  done: 'Concluído',
  archived: 'Arquivado'
}

// ===================== MCP SERVER =====================

export interface HandyStatus {
  supported: boolean
  installed: boolean
  version: string | null
  enabled: boolean
  running: boolean
  shortcut: string
  shortcutActive: boolean
  installing: 'download' | 'extract' | null
  progress: number | null
  error: string | null
}

export interface HandyUpdateInfo {
  latest: string
  current: string | null
  available: boolean
}

export interface McpStatus {
  enabled: boolean
  running: boolean
  port: number
  token: string
  command: string
  codeMode: boolean
  codeModePermission: CodeModePermission
  /** Lido do settings.json do Claude Code: os hooks desta instalação estão lá. */
  contextHooks: boolean
}

export type CodeModePermission = 'perguntar' | 'automatico'

export type McpMigrationResult = { ok: true } | { ok: false; error: string }

// ===================== DEFAULT CONTEXTS =====================

export const DEFAULT_CONTEXTS = [
  { name: '@computador', icon: '💻', color: '#3b82f6' },
  { name: '@telefone', icon: '📱', color: '#8b5cf6' },
  { name: '@reunião', icon: '👥', color: '#f97316' },
  { name: '@email', icon: '📧', color: '#ef4444' },
  { name: '@leitura', icon: '📖', color: '#22c55e' },
  { name: '@compras', icon: '🛒', color: '#eab308' },
  { name: '@casa', icon: '🏠', color: '#14b8a6' },
  { name: '@escritório', icon: '🏢', color: '#6366f1' }
]

export interface TerminalOwner {
  kind: 'task' | 'project'
  id: number
}

export interface TerminalSession {
  id: string
  owner: TerminalOwner
  ownerName: string
  cwd: string
  shell: string
  title: string | null
  color: string | null
  icon: TerminalTabIcon | null
  busy: boolean
  exitCode: number | null
}

export interface TerminalTabCustomization {
  title?: string | null
  color?: string | null
  icon?: string | null
}

export interface TerminalBuffer {
  data: string
  seq: number
}

export type TerminalCreateResult =
  | { ok: true; session: TerminalSession; shellFallback: boolean }
  | { ok: false; error: string; reason: 'not-found' | 'no-dir' | 'bad-dir' | 'pty-unavailable' }

// ===================== CADERNOS =====================

export interface NotesOwner {
  kind: 'task' | 'page'
  id: number
}

export interface Notebook {
  id: number
  name: string
  color: string
  position: number
  notion_page_id: string | null
  created_at: string
  updated_at: string
}

export interface NotebookSection {
  id: number
  notebook_id: number
  name: string
  color: string
  position: number
  notion_page_id: string | null
  created_at: string
  updated_at: string
}

export interface NotebookPageSummary {
  id: number
  section_id: number
  parent_page_id: number | null
  title: string
  position: number
  notion_page_id: string | null
  created_at: string
  updated_at: string
}

export interface NotebookPage extends NotebookPageSummary {
  notes: string | null
  drawing: string | null
}

export interface CreateNotebookInput {
  name: string
  color?: string
}

export interface UpdateNotebookInput {
  name?: string
  color?: string
}

export interface CreateSectionInput {
  notebook_id: number
  name: string
  color?: string
}

export interface UpdateSectionInput {
  name?: string
  color?: string
}

export interface CreatePageInput {
  section_id: number
  parent_page_id?: number | null
  title?: string
}

export interface PageSearchResult {
  id: number
  title: string
  section_id: number
  section_name: string
  notebook_id: number
  notebook_name: string
  notebook_color: string
  snippet: string
  updated_at: string
}

export interface PageLocation {
  page_id: number
  section_id: number
  notebook_id: number
}

export interface MovePageInput {
  section_id: number
  parent_page_id: number | null
  index: number
}

// ===================== WORKFLOW (grafo) =====================

export type WorkflowNodeType =
  | 'inicio'
  | 'membro'
  | 'agente'
  | 'instrucao'
  | 'condicao'
  | 'pergunta'
  | 'comando'
  | 'fim'

export type WorkflowSessionChoice = 'padrao' | 'continuar' | 'nova' | 'bifurcar'

export type WorkflowSessionMode = 'unica' | 'nova'

export type WorkflowMemberSessionMode = 'nova' | 'continuar'

export type WorkflowConditionRule = 'deu_certo' | 'falhou' | 'contem' | 'regex'

export type WorkflowCondition =
  | { type: 'regra'; rule: WorkflowConditionRule | null; value?: string; field?: string }
  | { type: 'ia'; criterion: string }

export type WorkflowEndResult = 'ok' | 'falhou'

export type WorkflowBranch = 'sim' | 'nao'

export type WorkflowAskKind = 'confirmar' | 'texto'

export type WorkflowEffort = 'baixo' | 'medio' | 'alto'

export type WorkflowOutputFieldType = 'texto' | 'numero' | 'booleano' | 'lista'

export interface WorkflowOutputField {
  name: string
  type: WorkflowOutputFieldType
}

export interface WorkflowNodeOutput {
  kind: 'texto' | 'json'
  fields?: WorkflowOutputField[]
}

export interface WorkflowNode {
  id: string
  type: WorkflowNodeType
  position: { x: number; y: number }
  title?: string
  prompt?: string
  model?: string | null
  session?: WorkflowSessionChoice
  member_id?: number | null
  agent_id?: number | null
  skill_ids?: number[]
  can_delegate?: boolean
  condition?: WorkflowCondition
  result?: WorkflowEndResult
  ask?: WorkflowAskKind
  deadline_minutes?: number | null
  max_turns?: number | null
  command?: string
  timeout_minutes?: number
  output_var?: string
  effort?: WorkflowEffort | null
  output?: WorkflowNodeOutput | null
}

export interface WorkflowEdge {
  id: string
  source: string
  target: string
  output?: WorkflowBranch
  max_loops?: number
}

export interface WorkflowGraph {
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
}

// ===================== AGENTES, SKILLS, WORKFLOWS E RUNS =====================

export type AgentSource = 'local' | 'claude'

export interface Agent {
  id: number
  team_id: number | null
  name: string
  description: string
  instructions: string
  model: string | null
  allowed_tools: string[]
  source: AgentSource
  external_name: string | null
  skill_ids: number[]
  created_at: string
  updated_at: string
}

export interface CreateAgentInput {
  name: string
  team_id?: number | null
  description?: string
  instructions?: string
  model?: string | null
  allowed_tools?: string[]
  source?: AgentSource
  external_name?: string | null
  skill_ids?: number[]
}

export type UpdateAgentInput = Partial<CreateAgentInput>

export interface AgentSkill {
  id: number
  team_id: number | null
  name: string
  description: string
  body: string
  source: AgentSource
  external_name: string | null
  created_at: string
  updated_at: string
}

export interface CreateAgentSkillInput {
  name: string
  team_id?: number | null
  description?: string
  body?: string
  source?: AgentSource
  external_name?: string | null
}

export type UpdateAgentSkillInput = Partial<CreateAgentSkillInput>

export type WorkflowSchedule =
  | { type: 'diario'; time: string }
  | { type: 'semanal'; days: number[]; time: string }
  | { type: 'intervalo'; minutes: number }

export interface WorkflowToolOrigin {
  run_id: number
  feed_item_id: number
  at: string
}

export interface WorkflowAllowedTool {
  rule: string
  origin?: WorkflowToolOrigin
}

export interface Workflow {
  id: number
  team_id: number | null
  project_id: number | null
  name: string
  description: string
  graph: WorkflowGraph
  default_model: string | null
  session_mode: WorkflowSessionMode
  working_dir: string | null
  permission_mode: string | null
  step_timeout_seconds: number
  step_budget_usd: number | null
  schedule: WorkflowSchedule | null
  schedule_enabled: boolean
  last_scheduled_at: string | null
  by_task: boolean
  lean_steps: boolean
  helper_agents: boolean
  step_toolset: boolean
  short_output: boolean
  member_session_mode: WorkflowMemberSessionMode
  allowed_tools: WorkflowAllowedTool[]
  /** Times além do dono que usam o workflow. */
  shared_with: WorkflowShare[]
  created_at: string
  updated_at: string
}

/** Id do membro do time dono → id do membro do outro time. */
export type WorkflowMemberMap = Record<string, number>

export interface WorkflowShare {
  team_id: number
  team_name: string
  member_map: WorkflowMemberMap
  /** O que impede o time de rodar o workflow; null se está pronto. */
  problem: string | null
  /** O que muda para o time sem impedir: pasta e skills do dono. */
  notice: string | null
}

/** Vínculo ainda não gravado; `risks` pede confirmação. */
export interface WorkflowSharePlan extends WorkflowShare {
  risks: string[]
}

export interface WorkflowMergeInput {
  duplicate_id: number
  kept_id: number
  /** Sem mapa, vale a sugestão. */
  member_map?: WorkflowMemberMap
  confirmed?: boolean
}

export interface WorkflowMergePreview {
  duplicate: { id: number; name: string }
  kept: { id: number; name: string }
  /** null quando o time da duplicata já é o dono do mantido ou ela não tem time. */
  share: WorkflowSharePlan | null
  refusal: string | null
  runs: number
  tasks: number
  members: number
  entries: number
  feed_items: number
  deliveries: number
  allowed_tools: string[]
  notices: string[]
}

/** Workflow que um membro ou a entrada do time usa e o time não consegue rodar. */
export interface TeamWorkflowProblem {
  workflow_id: number
  workflow_name: string
  problem: string
}

export interface CreateWorkflowInput {
  name: string
  team_id?: number | null
  project_id?: number | null
  description?: string
  graph?: WorkflowGraph
  default_model?: string | null
  session_mode?: WorkflowSessionMode
  working_dir?: string | null
  permission_mode?: string | null
  step_timeout_seconds?: number
  step_budget_usd?: number | null
  schedule?: WorkflowSchedule | null
  schedule_enabled?: boolean
  by_task?: boolean
  lean_steps?: boolean
  helper_agents?: boolean
  step_toolset?: boolean
  short_output?: boolean
  member_session_mode?: WorkflowMemberSessionMode
  allowed_tools?: WorkflowAllowedTool[]
}

export type UpdateWorkflowInput = Partial<CreateWorkflowInput> & {
  last_scheduled_at?: string | null
}

export type WorkflowRunStatus =
  | 'fila'
  | 'rodando'
  | 'pausada'
  | 'aguardando'
  | 'ok'
  | 'falhou'
  | 'cancelada'

export type WorkflowRunOrigin = 'manual' | 'agenda' | 'task' | 'time' | 'mcp' | 'membro'

export type TeamIntakeMode = 'cadeia' | 'isolado'

export interface TaskDirPatch {
  working_dir?: string | null
  project_id?: number | null
}

export interface TaskDirChange {
  run_id: number
  workflow: string
  team: string | null
  from: string
  to: string
}

export interface WorkflowRunSummary {
  id: number
  workflow_id: number
  workflow_name: string
  origin: WorkflowRunOrigin
  task_id: number | null
  team_id: number | null
  intake_id: number | null
  intake_position: number | null
  intake_mode: TeamIntakeMode | null
  parent_step_id: number | null
  input: string | null
  output: string | null
  status: WorkflowRunStatus
  pause_reason: string | null
  created_at: string
  started_at: string | null
  ended_at: string | null
  error: string | null
  cost_usd: number
  working_dir: string | null
  delivery_id: number | null
}

export interface TeamSnapshotMember extends Omit<TeamMember, 'support_agents'> {
  agent_name: string | null
  agent_instructions: string | null
  support_agents: (MemberSupportAgent & { agent_name: string | null })[]
}

export interface TeamSnapshot {
  members: TeamSnapshotMember[]
}

export interface WorkflowRun extends WorkflowRunSummary {
  graph_snapshot: WorkflowGraph
  team_snapshot: TeamSnapshot | null
}

export interface CreateWorkflowRunInput {
  workflow_id: number
  origin: WorkflowRunOrigin
  task_id?: number | null
  team_id?: number | null
  intake_id?: number | null
  intake_position?: number | null
  intake_mode?: TeamIntakeMode | null
  parent_step_id?: number | null
  input?: string | null
  delivery_id?: number | null
  auto_mode?: boolean
}

export interface UpdateWorkflowRunInput {
  status?: WorkflowRunStatus
  input?: string | null
  pause_reason?: string | null
  output?: string | null
  error?: string | null
  cost_usd?: number
  working_dir?: string
}

export interface WorkflowRunFilters {
  workflow_id?: number
  team_id?: number
  task_id?: number
  intake_id?: number
  parent_run_id?: number
  ids?: number[]
  status?: WorkflowRunStatus[]
  limit?: number
  offset?: number
}

export type WorkflowStepStatus =
  | 'rodando'
  | 'aguardando'
  | 'ok'
  | 'falhou'
  | 'cancelada'
  | 'recusada'

export type WorkflowStepNodeType = WorkflowNodeType | 'delegacao'

export type WorkflowStepSessionMode = 'nova' | 'continuar' | 'bifurcar'

export type WorkflowStepStopReason = 'turns'

export interface WorkflowRunStep {
  id: number
  run_id: number
  node_id: string | null
  node_type: WorkflowStepNodeType
  member_id: number | null
  parent_step_id: number | null
  delegated_by_member_id: number | null
  depth: number
  instruction: string | null
  iteration: number
  status: WorkflowStepStatus
  model: string | null
  claude_session_id: string | null
  session_mode: WorkflowStepSessionMode | null
  output: string | null
  error: string | null
  cost_usd: number
  /** Telemetria do log do passo, regravada ao fim de cada lançamento; null antes do primeiro. */
  input_tokens: number | null
  output_tokens: number | null
  cache_read_tokens: number | null
  cache_creation_tokens: number | null
  num_turns: number | null
  tool_calls: Record<string, number> | null
  bash_seconds: number | null
  other_tool_seconds: number | null
  actual_model: string | null
  first_turn_tokens: number | null
  toolset_calls: number | null
  /** Código de saída do nó Comando; null nos outros passos e no comando interrompido. */
  exit_code: number | null
  /** Limite de turnos com que o passo foi lançado; null sem limite. */
  max_turns: number | null
  stop_reason: WorkflowStepStopReason | null
  started_at: string
  ended_at: string | null
}

export interface CreateWorkflowRunStepInput {
  run_id: number
  node_id?: string | null
  node_type: WorkflowStepNodeType
  member_id?: number | null
  parent_step_id?: number | null
  delegated_by_member_id?: number | null
  depth?: number
  instruction?: string | null
  iteration?: number
  model?: string | null
  claude_session_id?: string | null
  session_mode?: WorkflowStepSessionMode | null
  max_turns?: number | null
}

export interface UpdateWorkflowRunStepInput {
  status?: WorkflowStepStatus
  claude_session_id?: string | null
  output?: string | null
  error?: string | null
  cost_usd?: number
  exit_code?: number | null
  stop_reason?: WorkflowStepStopReason | null
}

/** Evento `workflow:runEvent`: a run ou um passo dela mudou; `text` é o texto novo do passo. */
export interface WorkflowRunEvent {
  run_id: number
  status: WorkflowRunStatus
  step_id?: number
  text?: string
}

export type WorkflowPermissionMode = 'restrito' | 'total'

export interface WorkflowRunInput {
  workflow_id: number
  /** Sem time, roda com o dono do workflow. */
  team_id?: number | null
  task_id?: number | null
  input?: string | null
}

/** Tempo de cada passo (milissegundos), pelo id do passo; sem log, o passo não aparece. */
export type WorkflowRunTimes = Record<number, StepTime>

export interface WorkflowRunStepNode extends WorkflowRunStep {
  children: WorkflowRunStepNode[]
}

/** Projeto da entrega que criou a execução; null fora de uma entrega de projeto. */
export type RunDeliveryProject = { id: number; name: string } | null

export interface WorkflowRunDetail extends WorkflowRun {
  delivery_project: RunDeliveryProject
  steps: WorkflowRunStepNode[]
  parent_run_id: number | null
  sub_runs: WorkflowRunSummary[]
  auto_mode: boolean
}

export type ClaudeItemSource = 'usuario' | 'projeto' | 'plugin'

/** Agente ou skill já instalado no Claude Code; `name` é o que vai em `--agent` ou no prompt. */
export interface ClaudeItem {
  name: string
  description: string
  model: string | null
  source: ClaudeItemSource
  plugin: string | null
  project: string | null
  path: string
}

export interface ClaudeDiscovery {
  agents: ClaudeItem[]
  skills: ClaudeItem[]
}

/** Ferramenta do Claude Code que se pode recomendar; `id` é `tipo:nome`. */
export interface ClaudeTool {
  id: string
  kind: ToolKind
  name: string
  description: string
  source: ClaudeItemSource
  plugin: string | null
  project: string | null
}

export interface ClaudeStatus {
  binary: string | null
  version: string | null
  logged_in: boolean
  login_expires_at: string | null
  mcp_running: boolean
  mcp_address: string | null
  error: string | null
}

export interface WorkflowUsage {
  workflow_id: number
  workflow_name: string
  node_id: string
}

// ===================== TIMES =====================

export interface Team {
  id: number
  name: string
  color: string | null
  working_dir: string | null
  default_model: string | null
  permission_mode: string | null
  max_delegation_depth: number
  max_delegations_per_run: number
  run_budget_usd: number
  /** Turnos do Claude Code em cada passo de membro e delegação; null é sem limite. */
  max_step_turns: number | null
  created_at: string
  updated_at: string
}

export interface CreateTeamInput {
  name: string
  color?: string | null
  working_dir?: string | null
  default_model?: string | null
  permission_mode?: string | null
  max_delegation_depth?: number
  max_delegations_per_run?: number
  run_budget_usd?: number
  max_step_turns?: number | null
}

export type UpdateTeamInput = Partial<CreateTeamInput>

export interface TeamMember {
  id: number
  team_id: number
  role: string
  responsibility: string
  agent_id: number | null
  reports_to_member_id: number | null
  can_delegate: boolean
  iterative: boolean
  pos_x: number
  pos_y: number
  workflow_ids: number[]
  support_agents: MemberSupportAgent[]
  created_at: string
  updated_at: string
}

export interface MemberSupportAgent {
  agent_id: number
  when_to_use: string
}

export interface TeamSummary extends Team {
  member_count: number
  leader_role: string | null
  leader_agent: string | null
  other_leaders: string[]
  task_count: number
  entry: Pick<TeamEntryWorkflow, 'workflow_id' | 'workflow_name' | 'mode' | 'enabled'>[]
  running_runs: number
  paused_runs: number
  running_task_id: number | null
  cost_7d: number
}

export interface WorkflowEditorContext {
  teams: Team[]
  members: TeamMember[]
}

export interface CreateTeamMemberInput {
  team_id: number
  role: string
  responsibility?: string
  agent_id?: number | null
  reports_to_member_id?: number | null
  can_delegate?: boolean
  iterative?: boolean
  pos_x?: number
  pos_y?: number
  workflow_ids?: number[]
  support_agents?: MemberSupportAgent[]
}

export type UpdateTeamMemberInput = Partial<Omit<CreateTeamMemberInput, 'team_id'>>

/** O organograma inteiro de um time. Id negativo é membro novo. */
export type TeamOrgMemberInput = Omit<TeamMember, 'team_id' | 'created_at' | 'updated_at'>

/** Pares [id enviado, id gravado] dos membros novos. */
export type TeamOrgSaved = [number, number][]

export interface TeamEntryWorkflow {
  id: number
  team_id: number
  workflow_id: number
  workflow_name: string
  position: number
  mode: TeamIntakeMode
  enabled: boolean
}

export interface TeamEntryWorkflowInput {
  workflow_id: number
  mode?: TeamIntakeMode
  enabled?: boolean
}

export interface TeamQueueRun extends WorkflowRunSummary {
  task_name: string | null
  delivery_project: RunDeliveryProject
  /** Membro do passo mais fundo rodando agora (inclui o subordinado numa delegação). */
  current_member_id: number | null
  current_delegated_by_member_id: number | null
  current_depth: number | null
}

export interface TeamQueueCount {
  team_id: number
  team_name: string
  working_tasks: number
  waiting_tasks: number
}

export interface TaskTeamState {
  team_id: number
  team_name: string
  team_color: string | null
  /** Runs do recebimento mais recente da tarefa, na ordem da fila. */
  intake: TeamQueueRun[]
}

export interface TaskTeamBadge {
  name: string
  color: string | null
  intake: (Pick<WorkflowRunSummary, 'status' | 'intake_position' | 'workflow_name'> & {
    member_role?: string | null
  })[]
}

export interface AgentMemberUsage {
  member_id: number
  role: string
  team_id: number
  team_name: string
  support: boolean
  when_to_use: string
}

export interface AgentUsage {
  agent_id: number
  workflows: { workflow_id: number; workflow_name: string }[]
  members: AgentMemberUsage[]
}

export type FeedOrigin = 'workflow' | 'time' | 'prazo' | 'integracao' | 'mcp' | 'sistema'
export type FeedKind = 'informativo' | 'confirmar' | 'texto' | 'permissao'
export type FeedTone = 'aviso' | 'erro'
export type FeedAskState = 'aguardando' | 'respondida' | 'expirada'
export type FeedState = 'nao_lido' | 'lido' | FeedAskState

export interface FeedItem {
  id: number
  origin: FeedOrigin
  sub_origin: string | null
  kind: FeedKind
  tone: FeedTone | null
  title: string
  body: string
  state: FeedState
  ask_state: FeedAskState | null
  answer: string | null
  expires_at: string | null
  expired_reason: string | null
  permission_tool: string | null
  permission_input: string | null
  permission_rule: string | null
  task_id: number | null
  task_name: string | null
  workflow_id: number | null
  workflow_name: string | null
  run_id: number | null
  step_id: number | null
  node_id: string | null
  step_label: string | null
  team_id: number | null
  team_name: string | null
  team_color: string | null
  member_id: number | null
  member_role: string | null
  member_iterative: boolean
  route: string | null
  created_at: string
  read_at: string | null
  answered_at: string | null
}

export interface PublishFeedInput {
  origin: FeedOrigin
  title: string
  body?: string | null
  sub_origin?: string | null
  kind?: FeedKind
  tone?: FeedTone | null
  expires_at?: string | null
  permission_tool?: string | null
  permission_input?: string | null
  permission_rule?: string | null
  task_id?: number | null
  workflow_id?: number | null
  run_id?: number | null
  step_id?: number | null
  node_id?: string | null
  step_label?: string | null
  team_id?: number | null
  member_id?: number | null
  route?: string | null
  dedupe_key?: string | null
}

export interface FeedListFilters {
  origin?: FeedOrigin
  state?: FeedState
  unread?: boolean
  run_id?: number
  run_ids?: number[]
  search?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface FeedCounts {
  total: number
  unread: number
  pending: number
}

export type ProjectDeliveryTarget = { kind: 'team' | 'workflow'; id: number }
export type ProjectDeliveryStatus = 'ativa' | 'aguardando' | 'pausada' | 'concluida' | 'encerrada'
export type ProjectDeliveryTaskResult = 'andando' | 'ok' | 'falhou' | 'cancelada' | 'pulada'
export type ProjectDeliveryPauseKind = 'usuario' | 'falha' | 'teto' | 'limite' | 'pasta' | 'projeto'
export type ProjectDeliveryResumeAction = 'continuar' | 'repetir' | 'pular'

export interface StartProjectDeliveryInput {
  project_id: number
  target: ProjectDeliveryTarget
  plan_first: boolean
  budget_usd: number | null
  confirmed_dirs: string[]
}

export interface ResumeProjectDeliveryOptions {
  budget_usd?: number | null
  confirmed_dirs?: string[]
}

export interface ProjectDeliveryPreview {
  refusal: string | null
  tasks: { id: number; name: string }[]
  waiting: { id: number; name: string; reason: 'bloqueada' | 'aguardando' | 'executando' }[]
  skipped: {
    id: number
    name: string
    reason: 'someday' | 'recorrente' | 'outro_time' | 'ja_entregue'
  }[]
  workflows: { id: number; name: string }[]
  full_access_dirs: string[]
}

export interface ProjectDeliveryTask {
  task_id: number | null
  task_name: string
  run_id: number | null
  result: ProjectDeliveryTaskResult
}

export interface ProjectDelivery {
  id: number
  project_id: number
  project_name: string
  target: ProjectDeliveryTarget & { name: string }
  status: ProjectDeliveryStatus
  pause_kind: ProjectDeliveryPauseKind | null
  reason: string | null
  pending_dirs: string[]
  budget_usd: number | null
  cost_usd: number
  remaining: number
  tasks: ProjectDeliveryTask[]
  created_at: string
  ended_at: string | null
}

export interface ProjectDeliveryFilters {
  team_id?: number
  workflow_id?: number
  open?: boolean
  limit?: number
  offset?: number
}
