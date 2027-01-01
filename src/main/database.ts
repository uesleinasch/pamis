import Database from 'better-sqlite3'
import { app } from 'electron'
import { homedir } from 'node:os'
import path from 'path'
import { mergeTaskTimes, normalizeTaskTimes, type TaskTimeFields } from '@shared/taskTime'
import { normalizeWaitingFor } from '@shared/waitingFor'
import type { SequenceOwner } from '@shared/sequence'
import type {
  AddTaskHistoryInput,
  PublishFeedInput,
  TaskHistoryItem,
  TaskHistoryOrigin,
  Task,
  TimeEntry,
  TimeEntrySpan,
  CreateTaskInput,
  UpdateTaskInput,
  TaskStatus,
  JiraIssueKind,
  Project,
  CreateProjectInput,
  UpdateProjectInput,
  ProjectStatus,
  WeeklyReview,
  ReviewCounterKey,
  ReviewPastWeek,
  PeriodStats,
  StatsPeriod,
  ReviewStepKey,
  ReviewStepStatus,
  ReviewHealthIndicators,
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
  GtdMetrics,
  TaskListFilters,
  UpdateTagInput,
  NotesOwner,
  ProjectMilestone,
  CreateMilestoneInput,
  UpdateMilestoneInput
} from '@shared/types'
import { DEFAULT_CONTEXTS } from '@shared/types'
import { nextOccurrenceInput } from './recurrence'
import { createAtomicWriter } from './atomicWrite'
import { assertWorkingDir } from './protectedPaths'
import { toStatusCounts, type TaskStatusCounts } from '@shared/taskStatusCounts'
import type { MentionGroup, MentionType } from '@shared/mentions'
import { searchMentions as searchMentionsIn } from './mentionQueries'
import {
  buildTaskCountQuery,
  buildTaskIdsQuery,
  buildTaskTotalsQuery,
  buildTaskListQuery,
  buildTaskStatusCountQuery
} from './taskQuery'
import type { LocalJiraChild } from './jiraPlan'
import type { NextOccurrence } from './taskStatusService'
import {
  listTagsWithUsage as listTagsWithUsageQuery,
  listTaskIdsWithTag as listTaskIdsWithTagQuery,
  mergeTags as mergeTagsQuery,
  updateTag as updateTagQuery,
  type SqliteLike,
  type TagUsageRow
} from './tagQueries'
import {
  assertContextNameFree,
  listContextsWithUsage as listContextsWithUsageQuery,
  listTaskIdsWithContext as listTaskIdsWithContextQuery,
  mergeContexts as mergeContextsQuery,
  type ContextUsageRow
} from './contextQueries'
import { neighborTasks } from './citationQueries'
import { ensureMemoryFactSchema } from './memoryFactQueries'
import { ensureNotebookSchema } from './notebookQueries'
import { ensureDriveSchema } from './driveFileQueries'
import { ensureWorkflowSchema } from './workflowQueries'
import { taskTeamBadges } from './teamIntake'
import { ensureTeamSchema } from './teamQueries'
import { ensureProjectDeliverySchema } from './projectDeliveryEngine'
import { ensureFeedSchema } from './feedQueries'
import {
  ensurePrefsSchema,
  readAppPrefs,
  readWorkflowPrefs,
  writeAppPrefs,
  writeWorkflowPrefs
} from './workflowPrefsStore'
import type { AppPrefs } from '@shared/appPrefs'
import type { WorkflowPrefs } from '@shared/workflowPrefs'
import type { GraphView } from '@shared/graphView'
import { loadGraphView } from './graphView'
import { getProjectQuery, listProjectsQuery } from './projectQueries'
import { ensureStatusChangedAt, healthIndicatorsQuery } from './healthQueries'
import { notesPlainText } from './notesPlainText'
import {
  ensureTaskNotesText,
  searchAll,
  type SearchOptions,
  type SearchResult
} from './searchQueries'
import {
  addFinding,
  addFindingCheck,
  ensureFindingSchema,
  getFindingById,
  listFileFindings,
  listFindings,
  type NewFinding,
  type NewFindingCheck
} from './findingQueries'
import type { Finding } from './findingRules'
import { ensureProjectMemorySchema } from './projectMemoryQueries'
import { loadTaskGraph, type TaskGraph } from './taskGraphQueries'
import {
  addTaskHistoryEntry,
  ensureNotesChangedAt,
  ensureTaskHistorySchema,
  getLastCheckpoint,
  getLastSession,
  lastCheckpointsFor,
  listSessionOpenings,
  listSessionTasks,
  listTaskHistory,
  type LastSession,
  type SessionOpening,
  type SessionTask,
  type TaskHistoryQuery
} from './taskHistoryQueries'
import { periodStatsQuery } from './statsQueries'
import {
  backfillInheritedFields,
  inheritFromParent,
  setContextsWithSubtasks,
  moveSubtasksBeforeParent
} from './parentInheritance'
import {
  deleteTaskTrees,
  descendantTaskIds,
  newSubtaskRefusal,
  parentChangeRefusal,
  repairTaskTree,
  taskDependencyRefusal
} from './taskTreeQueries'
import { clearTrashedAssets, ensureNoteAssetTrash, listTrashedAssets } from './noteAssetTrash'
import {
  createMilestone,
  deleteMilestone,
  ensureMilestoneSchema,
  getMilestone,
  listMilestones,
  milestoneTaskIds,
  setMilestoneDone,
  setTaskMilestone,
  updateMilestone
} from './milestoneQueries'
import { ensureRecommendedToolsSchema } from './recommendedToolsSchema'
import { ensureWorkModeSchema } from './workModeSchema'
import { serializeRecommendedTools } from '@shared/recommendedTools'
import { parseWorkMode, serializeWorkMode, type WorkModePatch } from '@shared/workMode'
import {
  SUBTASK_ORDER,
  ensureSequenceSchema,
  placeInSequence,
  sequenceIds,
  setSequence
} from './sequenceQueries'
import {
  bumpReviewCounter,
  completeReview,
  createReview,
  discardReview,
  ensureReviewSchema,
  getReview,
  lastReview,
  listReviews,
  reviewPastWeek,
  setReviewCurrentStep,
  setReviewStep,
  updateReviewNotes
} from './reviewQueries'
import {
  TIME_BLOCK_SELECT,
  calendarTasksQuery,
  listTimeBlocksInRange,
  unscheduledTasksQuery,
  type UnscheduledFilters
} from './calendarQueries'
import {
  addManualEntry,
  deleteTimeEntry as deleteTimeEntryQuery,
  listTimeEntriesInRange,
  resetTaskEntries,
  setTaskTotal as setTaskTotalQuery,
  stopTaskEntry,
  updateTimeEntry as updateTimeEntryQuery,
  type TimeEntryChange
} from './timeEntryQueries'
import {
  cutOpenSessions,
  ensureTimerSchema,
  recordHeartbeat,
  type CutSession
} from './timerSessions'
import { runMigration, stampSchemaVersion } from './schemaMigration'

let db: Database.Database

export const { atomically, afterCommit } = createAtomicWriter((fn) => db.transaction(fn)())

export function initDatabase(): string[] {
  // Resolvido aqui, não em escopo de módulo: app.getPath não pode ser chamado antes de o app estar pronto, e este módulo é importado por caminhos que rodam cedo demais para isso.
  const dbPath = path.join(app.getPath('userData'), 'ticktask.db')
  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  const problems: string[] = []
  const alter = (sql: string): boolean => runMigration(tagDb(), sql, problems)

  // Criar tabela tasks
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      total_seconds INTEGER DEFAULT 0,
      time_limit_seconds INTEGER,
      status TEXT DEFAULT 'inbox' CHECK(status IN ('inbox', 'aguardando', 'proximas', 'executando', 'finalizada', 'someday')),
      category TEXT DEFAULT 'normal' CHECK(category IN ('urgente', 'prioridade', 'normal', 'time_leak')),
      is_running INTEGER DEFAULT 0,
      is_archived INTEGER DEFAULT 0,
      project_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    )
  `)

  // Migração: adicionar coluna category se não existir
  alter(
    `ALTER TABLE tasks ADD COLUMN category TEXT DEFAULT 'normal' CHECK(category IN ('urgente', 'prioridade', 'normal', 'time_leak'))`
  )

  // Migração: adicionar coluna project_id se não existir
  alter(
    `ALTER TABLE tasks ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL`
  )

  // Migração: atualizar CHECK constraint de status para incluir 'someday'
  // SQLite não suporta ALTER CHECK — é necessário recriar a tabela
  migrateTasksTableForSomedayStatus()

  // Criar tabela time_entries
  db.exec(`
    CREATE TABLE IF NOT EXISTS time_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      start_time DATETIME NOT NULL,
      end_time DATETIME,
      duration_seconds INTEGER,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )
  `)

  // Índice para acelerar a busca de sessões em andamento (múltiplos timers)
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_time_entries_task_active
    ON time_entries(task_id, end_time)
  `)

  // Criar tabela tags
  db.exec(`
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      color TEXT DEFAULT '#6366f1',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  // Criar tabela de relacionamento task_tags
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_tags (
      task_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (task_id, tag_id),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    )
  `)

  // ===================== FASE 1: Novas tabelas =====================

  // Criar tabela projects
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      outcome TEXT,
      status TEXT DEFAULT 'active' CHECK(status IN ('active', 'someday', 'done', 'archived')),
      color TEXT DEFAULT '#6366f1',
      due_date DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  // Criar tabela contexts
  db.exec(`
    CREATE TABLE IF NOT EXISTS contexts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      icon TEXT DEFAULT '📋',
      color TEXT DEFAULT '#6366f1',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  // Criar tabela de relacionamento task_contexts
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_contexts (
      task_id INTEGER NOT NULL,
      context_id INTEGER NOT NULL,
      PRIMARY KEY (task_id, context_id),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (context_id) REFERENCES contexts(id) ON DELETE CASCADE
    )
  `)

  // Criar tabela weekly_reviews
  db.exec(`
    CREATE TABLE IF NOT EXISTS weekly_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      inbox_cleared INTEGER DEFAULT 0,
      notes TEXT,
      checklist_state TEXT DEFAULT '{}'
    )
  `)

  // Seed: inserir contextos padrão se a tabela estiver vazia
  const contextCount = db.prepare('SELECT COUNT(*) as count FROM contexts').get() as {
    count: number
  }
  if (contextCount.count === 0) {
    const insertCtx = db.prepare(
      'INSERT OR IGNORE INTO contexts (name, icon, color) VALUES (?, ?, ?)'
    )
    for (const ctx of DEFAULT_CONTEXTS) {
      insertCtx.run(ctx.name, ctx.icon, ctx.color)
    }
  }

  // ===================== FASE 2: Migrações adicionais =====================

  alter('ALTER TABLE tasks ADD COLUMN scheduled_date DATE')
  alter('ALTER TABLE tasks ADD COLUMN due_date DATETIME')
  alter('ALTER TABLE tasks ADD COLUMN recurrence_rule TEXT')
  alter('ALTER TABLE tasks ADD COLUMN drawing TEXT')
  alter('ALTER TABLE tasks ADD COLUMN parent_task_id INTEGER')
  alter('ALTER TABLE tasks ADD COLUMN recurrence_source_id INTEGER')
  alter('ALTER TABLE tasks ADD COLUMN day_order INTEGER')

  db.exec(`
    CREATE TABLE IF NOT EXISTS task_dependencies (
      task_id INTEGER NOT NULL,
      depends_on_task_id INTEGER NOT NULL,
      PRIMARY KEY (task_id, depends_on_task_id),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (depends_on_task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )
  `)

  // ===================== FASE 4: Horizontes GTD =====================

  db.exec(`
    CREATE TABLE IF NOT EXISTS areas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      icon TEXT DEFAULT '🎯',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      horizon INTEGER NOT NULL CHECK(horizon IN (3, 4, 5)),
      area_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE SET NULL
    )
  `)

  // Migração: adicionar area_id à tabela projects
  alter('ALTER TABLE projects ADD COLUMN area_id INTEGER REFERENCES areas(id) ON DELETE SET NULL')

  // Migração: adicionar color à tabela projects
  alter("ALTER TABLE projects ADD COLUMN color TEXT DEFAULT '#6366f1'")

  alter('ALTER TABLE projects ADD COLUMN working_dir TEXT')

  alter('ALTER TABLE projects ADD COLUMN goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL')

  alter('ALTER TABLE goals ADD COLUMN done_at TEXT')

  alter(
    'ALTER TABLE projects ADD COLUMN next_task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL'
  )

  // ===================== FASE 4.2: Energy Tracking =====================
  alter(
    "ALTER TABLE tasks ADD COLUMN energy_level TEXT CHECK(energy_level IN ('alto', 'medio', 'baixo'))"
  )

  // ===================== FASE 5: Notas ricas (Editor.js) =====================
  alter('ALTER TABLE tasks ADD COLUMN notes TEXT')

  // Tiptap: caminho do arquivo de exportação local (Markdown) por task
  alter('ALTER TABLE tasks ADD COLUMN local_export_path TEXT')

  alter('ALTER TABLE tasks ADD COLUMN gcal_sync INTEGER NOT NULL DEFAULT 0')

  for (const column of [
    'scheduled_time',
    'scheduled_end_time',
    'due_time',
    'external_url',
    'jira_key',
    'jira_status',
    'jira_desc_hash',
    'jira_notes_hash',
    'jira_space',
    'jira_issue_type',
    'jira_issue_kind',
    'jira_parent_key',
    'jira_parent_summary',
    'working_dir',
    'start_command',
    'waiting_for',
    'git_branch',
    'pr_url',
    'worktree_dir'
  ]) {
    alter(`ALTER TABLE tasks ADD COLUMN ${column} TEXT`)
  }

  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_jira_key ON tasks(jira_key)')

  if (alter('ALTER TABLE tasks ADD COLUMN archived_at DATETIME')) {
    db.exec('UPDATE tasks SET archived_at = updated_at WHERE is_archived = 1')
  }

  alter('ALTER TABLE time_entries ADD COLUMN jira_worklog_id TEXT')

  // ===================== FASE 4.3: Blocos de Tempo =====================

  db.exec(`
    CREATE TABLE IF NOT EXISTS time_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      date DATE NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )
  `)

  // ===================== Tiptap: imagens das notas =====================
  db.exec(`
    CREATE TABLE IF NOT EXISTS note_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      asset_id TEXT NOT NULL UNIQUE,
      filename TEXT,
      mime TEXT,
      content_hash TEXT,
      notion_file_upload_id TEXT,
      notion_uploaded_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )
  `)

  ensureNotebookSchema(tagDb())
  ensureStatusChangedAt(tagDb())
  ensureTaskHistorySchema(tagDb())
  ensureFindingSchema(tagDb())
  ensureTaskNotesText(tagDb())
  ensureNotesChangedAt(tagDb())
  ensureReviewSchema(tagDb())
  ensurePrefsSchema(tagDb())
  ensureProjectMemorySchema(tagDb(), problems)
  ensureMemoryFactSchema(tagDb())
  ensureMilestoneSchema(tagDb())
  ensureWorkModeSchema(tagDb(), problems)
  ensureRecommendedToolsSchema(tagDb(), problems)
  ensureDriveSchema(tagDb())
  ensureSequenceSchema(tagDb())
  ensureWorkflowSchema(tagDb())
  ensureTeamSchema(tagDb())
  ensureProjectDeliverySchema(tagDb())
  ensureFeedSchema(tagDb())
  ensureTimerSchema(tagDb())
  ensureNoteAssetTrash(tagDb())

  backfillInheritedFields(tagDb())
  const versionProblem = stampSchemaVersion(tagDb())
  if (versionProblem) problems.push(versionProblem)
  return problems
}

// ===================== MIGRAÇÃO: someday status =====================

/**
 * SQLite não permite alterar CHECK constraints com ALTER TABLE.
 * Esta migração verifica se o constraint antigo ainda existe e,
 * se sim, recria a tabela tasks com o novo constraint que inclui 'someday'.
 */
function migrateTasksTableForSomedayStatus(): void {
  // Decidir pelo schema, não por um INSERT de teste: num banco novo o INSERT falha por outro motivo
  // (a FK de tasks aponta para projects, que ainda não foi criada) e disparava a migração à toa.
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tasks'")
    .get() as { sql: string } | undefined
  if (!row || row.sql.includes("'someday'")) return
  console.log('[Migration] Recriando tabela tasks para incluir status "someday"...')

  // PRAGMA foreign_keys é ignorado dentro de uma transação — precisa ser trocado fora dela.
  db.pragma('foreign_keys = OFF')
  const migration = db.transaction(() => {
    // 1. Criar tabela temporária com o novo schema
    db.exec(`
      CREATE TABLE tasks_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        total_seconds INTEGER DEFAULT 0,
        time_limit_seconds INTEGER,
        status TEXT DEFAULT 'inbox' CHECK(status IN ('inbox', 'aguardando', 'proximas', 'executando', 'finalizada', 'someday')),
        category TEXT DEFAULT 'normal' CHECK(category IN ('urgente', 'prioridade', 'normal', 'time_leak')),
        is_running INTEGER DEFAULT 0,
        is_archived INTEGER DEFAULT 0,
        project_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
      )
    `)

    // 2. Copiar todos os dados. Usar COALESCE para colunas que podem não existir na tabela antiga.
    //    Verificar quais colunas existem na tabela original
    const columns = db.prepare("PRAGMA table_info('tasks')").all() as { name: string }[]
    const columnNames = columns.map((c) => c.name)

    const hasProjectId = columnNames.includes('project_id')
    const hasCategory = columnNames.includes('category')

    const selectCols = [
      'id',
      'name',
      'description',
      'total_seconds',
      'time_limit_seconds',
      'status',
      hasCategory ? 'category' : "'normal' as category",
      'is_running',
      'is_archived',
      hasProjectId ? 'project_id' : 'NULL as project_id',
      'created_at',
      'updated_at'
    ].join(', ')

    db.exec(`
      INSERT INTO tasks_new (id, name, description, total_seconds, time_limit_seconds, status, category, is_running, is_archived, project_id, created_at, updated_at)
      SELECT ${selectCols} FROM tasks
    `)

    // 3. Dropar tabela antiga e renomear
    db.exec('DROP TABLE tasks')
    db.exec('ALTER TABLE tasks_new RENAME TO tasks')
  })

  try {
    migration()
  } finally {
    db.pragma('foreign_keys = ON')
  }
  console.log('[Migration] Tabela tasks migrada com sucesso.')
}

// ===================== TAGS =====================

export interface TagRow {
  id: number
  name: string
  color: string
  created_at: string
}

const TAG_COLORS = [
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#0ea5e9',
  '#3b82f6'
]

function getRandomTagColor(): string {
  return TAG_COLORS[Math.floor(Math.random() * TAG_COLORS.length)]
}

export function createTag(name: string, color?: string): TagRow {
  const stmt = db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)')
  const result = stmt.run(name.trim(), color || getRandomTagColor())
  return getTag(result.lastInsertRowid as number)!
}

export function getTag(id: number): TagRow | undefined {
  const stmt = db.prepare('SELECT * FROM tags WHERE id = ?')
  return stmt.get(id) as TagRow | undefined
}

export function getTagByName(name: string): TagRow | undefined {
  const stmt = db.prepare('SELECT * FROM tags WHERE name = ?')
  return stmt.get(name.trim()) as TagRow | undefined
}

export function listTags(): TagRow[] {
  const stmt = db.prepare('SELECT * FROM tags ORDER BY name ASC')
  return stmt.all() as TagRow[]
}

// tagQueries declara só a fatia da API que usa, para poder rodar sob node:sqlite nos testes.
// Os tipos genéricos por statement do better-sqlite3 não casam estruturalmente com ela.
function tagDb(): SqliteLike {
  return db as unknown as SqliteLike
}

export function getWorkflowPrefs(): WorkflowPrefs {
  return readWorkflowPrefs(tagDb())
}

export function setWorkflowPrefs(patch: unknown): WorkflowPrefs {
  return writeWorkflowPrefs(tagDb(), patch)
}

export function getAppPrefs(): AppPrefs {
  return readAppPrefs(tagDb())
}

export function setAppPrefs(patch: Partial<AppPrefs>): AppPrefs {
  return writeAppPrefs(tagDb(), patch)
}

export function notebookDb(): SqliteLike {
  return tagDb()
}

export function workflowDb(): SqliteLike {
  return tagDb()
}

export function feedDb(): SqliteLike {
  return tagDb()
}

export const cutOpenTimerSessions = (nowMs: number): CutSession[] => cutOpenSessions(tagDb(), nowMs)

export const recordTimerHeartbeat = (nowMs: number): CutSession[] => recordHeartbeat(tagDb(), nowMs)

export function listProjectMilestones(projectId: number): ProjectMilestone[] {
  return listMilestones(tagDb(), projectId)
}

export function getProjectMilestone(id: number): ProjectMilestone | null {
  return getMilestone(tagDb(), id)
}

export function createProjectMilestone(input: CreateMilestoneInput): ProjectMilestone {
  return createMilestone(tagDb(), input)
}

export function updateProjectMilestone(id: number, patch: UpdateMilestoneInput): ProjectMilestone {
  return updateMilestone(tagDb(), id, patch)
}

export function setProjectMilestoneDone(id: number, done: boolean): ProjectMilestone {
  return setMilestoneDone(tagDb(), id, done)
}

export function setTaskSequence(owner: SequenceOwner, ids: number[]): void {
  setSequence(tagDb(), owner, ids)
}

export function placeTaskInSequence(taskId: number, position: number | null): SequenceOwner {
  return placeInSequence(tagDb(), taskId, position)
}

export function deleteProjectMilestone(id: number): number[] {
  const taskIds = milestoneTaskIds(tagDb(), id)
  deleteMilestone(tagDb(), id)
  return taskIds
}

export function addTaskHistory(input: AddTaskHistoryInput, origin: TaskHistoryOrigin): number {
  return addTaskHistoryEntry(tagDb(), input, origin)
}

export function getTaskHistory(query: TaskHistoryQuery): TaskHistoryItem[] {
  return listTaskHistory(tagDb(), query)
}

export function getTaskFindings(rootId: number): Finding[] {
  return listFindings(tagDb(), rootId)
}

export function getFinding(id: number): Finding | undefined {
  return getFindingById(tagDb(), id)
}

export function getFileFindings(path: string): Finding[] {
  return listFileFindings(tagDb(), path)
}

export function getTaskGraph(options: { include?: number[]; archived?: boolean }): TaskGraph {
  return loadTaskGraph(tagDb(), { ...options, home: homedir() })
}

export function getNeighborTasks(own: number[], among: number[]): number[] {
  return neighborTasks(tagDb(), own, among)
}

export function getGraphView(): GraphView {
  return loadGraphView(tagDb(), homedir())
}

export function saveFinding(input: NewFinding): { id: number; created: boolean } {
  return addFinding(tagDb(), input)
}

export function saveFindingCheck(input: NewFindingCheck): void {
  addFindingCheck(tagDb(), input)
}

export function searchEverything(query: string, options?: SearchOptions): SearchResult[] {
  return searchAll(tagDb(), query, options)
}

export function getTaskLastSession(taskId: number, includeSubtasks = false): LastSession | null {
  return getLastSession(tagDb(), taskId, includeSubtasks)
}

export function getSessionOpenings(taskId: number, sessionId: string): SessionOpening[] {
  return listSessionOpenings(tagDb(), taskId, sessionId)
}

export function getSessionTasks(sessionId: string): SessionTask[] {
  return listSessionTasks(tagDb(), sessionId)
}

export function getLastCheckpointsFor(taskIds: number[]): Map<number, TaskHistoryItem> {
  return lastCheckpointsFor(tagDb(), taskIds)
}

export function getTaskLastCheckpoint(
  taskId: number,
  includeSubtasks = false,
  having?: 'files' | 'decisions' | 'corrections'
): TaskHistoryItem | null {
  return getLastCheckpoint(tagDb(), taskId, includeSubtasks, having)
}

export function updateTag(id: number, data: UpdateTagInput): void {
  updateTagQuery(tagDb(), id, data)
}

export function listTagsWithUsage(): TagUsageRow[] {
  return listTagsWithUsageQuery(tagDb())
}

export function listTaskIdsWithTag(tagId: number): number[] {
  return listTaskIdsWithTagQuery(tagDb(), tagId)
}

export function mergeTags(sourceId: number, targetId: number): number[] {
  return mergeTagsQuery(tagDb(), sourceId, targetId)
}

export function deleteTag(id: number): void {
  const stmt = db.prepare('DELETE FROM tags WHERE id = ?')
  stmt.run(id)
}

export function getOrCreateTag(name: string): TagRow {
  const existing = getTagByName(name)
  if (existing) return existing
  return createTag(name)
}

export function setTaskTags(taskId: number, tagIds: number[]): void {
  const transaction = db.transaction(() => {
    const deleteStmt = db.prepare('DELETE FROM task_tags WHERE task_id = ?')
    deleteStmt.run(taskId)

    if (tagIds.length > 0) {
      const insertStmt = db.prepare('INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)')
      for (const tagId of tagIds) {
        insertStmt.run(taskId, tagId)
      }
    }
  })
  transaction()
}

export function getTaskTags(taskId: number): TagRow[] {
  const stmt = db.prepare(`
    SELECT t.* FROM tags t
    INNER JOIN task_tags tt ON t.id = tt.tag_id
    WHERE tt.task_id = ?
    ORDER BY t.name ASC
  `)
  return stmt.all(taskId) as TagRow[]
}

// ===================== CONTEXTS =====================

export interface ContextRow {
  id: number
  name: string
  icon: string
  color: string
  created_at: string
}

export function createContext(name: string, icon?: string, color?: string): ContextRow {
  assertContextNameFree(tagDb(), name)
  const stmt = db.prepare('INSERT INTO contexts (name, icon, color) VALUES (?, ?, ?)')
  const result = stmt.run(name.trim(), icon || '📋', color || '#6366f1')
  return getContext(result.lastInsertRowid as number)!
}

export function getContext(id: number): ContextRow | undefined {
  const stmt = db.prepare('SELECT * FROM contexts WHERE id = ?')
  return stmt.get(id) as ContextRow | undefined
}

export function listContexts(): ContextRow[] {
  const stmt = db.prepare('SELECT * FROM contexts ORDER BY name ASC')
  return stmt.all() as ContextRow[]
}

export function updateContext(
  id: number,
  data: { name?: string; icon?: string; color?: string }
): void {
  const updates: string[] = []
  const values: unknown[] = []

  if (data.name !== undefined) {
    assertContextNameFree(tagDb(), data.name, id)
    updates.push('name = ?')
    values.push(data.name.trim())
  }
  if (data.icon !== undefined) {
    updates.push('icon = ?')
    values.push(data.icon)
  }
  if (data.color !== undefined) {
    updates.push('color = ?')
    values.push(data.color)
  }

  if (updates.length > 0) {
    values.push(id)
    const stmt = db.prepare(`UPDATE contexts SET ${updates.join(', ')} WHERE id = ?`)
    stmt.run(...values)
  }
}

export function listContextsWithUsage(): ContextUsageRow[] {
  return listContextsWithUsageQuery(tagDb())
}

export function listTaskIdsWithContext(contextId: number): number[] {
  return listTaskIdsWithContextQuery(tagDb(), contextId)
}

export function mergeContexts(sourceId: number, targetId: number): number[] {
  return mergeContextsQuery(tagDb(), sourceId, targetId)
}

export function deleteContext(id: number): void {
  const stmt = db.prepare('DELETE FROM contexts WHERE id = ?')
  stmt.run(id)
}

export function setTaskContexts(taskId: number, contextIds: number[]): void {
  db.transaction(() => setContextsWithSubtasks(tagDb(), taskId, contextIds))()
}

export function getTaskContexts(taskId: number): ContextRow[] {
  const stmt = db.prepare(`
    SELECT c.* FROM contexts c
    INNER JOIN task_contexts tc ON c.id = tc.context_id
    WHERE tc.task_id = ?
    ORDER BY c.name ASC
  `)
  return stmt.all(taskId) as ContextRow[]
}

// ===================== PROJECTS =====================

export function createProject(data: CreateProjectInput): Project {
  assertWorkingDir(data.working_dir)
  const stmt = db.prepare(`
    INSERT INTO projects (name, description, outcome, status, color, due_date, area_id, goal_id, working_dir)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const result = stmt.run(
    data.name,
    data.description || null,
    data.outcome || null,
    data.status || 'active',
    data.color || '#6366f1',
    data.due_date || null,
    data.area_id || null,
    data.goal_id || null,
    data.working_dir || null
  )
  return getProject(result.lastInsertRowid as number)!
}

export function getProject(id: number): Project | undefined {
  return getProjectQuery(tagDb(), id)
}

export function listProjects(status?: ProjectStatus): Project[] {
  return listProjectsQuery(tagDb(), status)
}

export function updateProject(id: number, data: UpdateProjectInput): void {
  const updates: string[] = []
  const values: unknown[] = []

  if (data.name !== undefined) {
    updates.push('name = ?')
    values.push(data.name)
  }
  if (data.description !== undefined) {
    updates.push('description = ?')
    values.push(data.description)
  }
  if (data.outcome !== undefined) {
    updates.push('outcome = ?')
    values.push(data.outcome)
  }
  if (data.status !== undefined) {
    updates.push('status = ?')
    values.push(data.status)
  }
  if (data.color !== undefined) {
    updates.push('color = ?')
    values.push(data.color)
  }
  if (data.due_date !== undefined) {
    updates.push('due_date = ?')
    values.push(data.due_date)
  }
  if (data.area_id !== undefined) {
    updates.push('area_id = ?')
    values.push(data.area_id)
  }
  if (data.goal_id !== undefined) {
    updates.push('goal_id = ?')
    values.push(data.goal_id)
  }
  if (data.working_dir !== undefined) {
    assertWorkingDir(data.working_dir, getProject(id)?.working_dir)
    updates.push('working_dir = ?')
    values.push(data.working_dir || null)
  }
  if (data.next_task_id !== undefined) {
    updates.push('next_task_id = ?')
    values.push(data.next_task_id)
  }
  if (data.work_mode !== undefined) {
    updates.push('work_mode = ?')
    values.push(serializeWorkMode(data.work_mode))
  }
  if (data.recommended_tools !== undefined) {
    updates.push('recommended_tools = ?')
    values.push(serializeRecommendedTools(data.recommended_tools, 'project'))
  }

  if (updates.length > 0) {
    updates.push('updated_at = CURRENT_TIMESTAMP')
    values.push(id)
    const stmt = db.prepare(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`)
    stmt.run(...values)
  }
  if (data.work_mode !== undefined) afterCommit(() => workModeListener?.())
}

export function listWorkModesInUse(): WorkModePatch[] {
  const rows = db
    .prepare(
      `SELECT work_mode FROM projects WHERE work_mode IS NOT NULL AND status != 'archived'
       UNION
       SELECT work_mode FROM tasks WHERE work_mode IS NOT NULL AND is_archived = 0`
    )
    .all() as { work_mode: string }[]
  return rows.map((row) => parseWorkMode(row.work_mode))
}

let workModeListener: (() => void) | null = null

export function onWorkModeChange(listener: () => void): void {
  workModeListener = listener
}

export function deleteProject(id: number): void {
  const stmt = db.prepare('DELETE FROM projects WHERE id = ?')
  stmt.run(id)
}

export function listTaskIdsInProject(projectId: number): number[] {
  const rows = db.prepare('SELECT id FROM tasks WHERE project_id = ?').all(projectId)
  return (rows as { id: number }[]).map((row) => row.id)
}

export function getProjectTasks(projectId: number): Task[] {
  const stmt = db.prepare(`
    SELECT ${TASK_LIST_COLUMNS}
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.project_id = ?
    ORDER BY t.updated_at DESC
  `)
  const rows = stmt.all(projectId) as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

// ===================== TASKS =====================

export function createTask(data: CreateTaskInput): Task {
  if (data.parent_task_id) {
    const refusal = newSubtaskRefusal(tagDb(), data.parent_task_id)
    if (refusal) throw new Error(refusal)
  }
  const times = normalizeTaskTimes(data)
  const transaction = db.transaction(() => {
    const stmt = db.prepare(`
      INSERT INTO tasks (name, description, time_limit_seconds, category, project_id,
                         scheduled_date, due_date, recurrence_rule, parent_task_id, recurrence_source_id,
                         energy_level, gcal_sync, scheduled_time, scheduled_end_time, due_time, external_url,
                         waiting_for, workflow_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const result = stmt.run(
      data.name,
      data.description || null,
      data.time_limit_seconds || null,
      data.category || 'normal',
      data.project_id || null,
      data.scheduled_date || null,
      data.due_date || null,
      data.recurrence_rule || null,
      data.parent_task_id || null,
      data.recurrence_source_id || null,
      data.energy_level || null,
      data.gcal_sync ? 1 : 0,
      times.scheduled_time,
      times.scheduled_end_time,
      times.due_time,
      data.external_url || null,
      normalizeWaitingFor(data.waiting_for),
      data.workflow_id ?? null
    )
    const taskId = result.lastInsertRowid as number

    // Processar tags
    const tagIds: number[] = []
    if (data.tagIds && data.tagIds.length > 0) {
      tagIds.push(...data.tagIds)
    }
    if (data.tagNames && data.tagNames.length > 0) {
      for (const name of data.tagNames) {
        const tag = getOrCreateTag(name)
        if (!tagIds.includes(tag.id)) {
          tagIds.push(tag.id)
        }
      }
    }
    if (tagIds.length > 0) {
      setTaskTags(taskId, tagIds)
    }

    // Processar contextos
    if (data.contextIds && data.contextIds.length > 0) {
      setTaskContexts(taskId, data.contextIds)
    }

    if (data.parent_task_id) {
      inheritFromParent(tagDb(), taskId, {
        project: data.project_id === undefined,
        contexts: data.contextIds === undefined
      })
    }

    return taskId
  })

  const taskId = transaction()
  return getTask(taskId)!
}

export function taskParentRefusal(id: number, parentId: number | null): string | null {
  return parentChangeRefusal(tagDb(), id, parentId)
}

export function createTaskWithSubtasks(
  parent: CreateTaskInput,
  children: CreateTaskInput[]
): { parent: Task; subtasks: Task[] } {
  return db.transaction(() => {
    const created = createTask(parent)
    const subtasks = children.map((child) => createTask({ ...child, parent_task_id: created.id }))
    return { parent: getTask(created.id)!, subtasks }
  })()
}

// Projeção das listagens: sem `notes` (JSON do Tiptap) e com `description` truncada — a lista
// exibe no máximo duas linhas dela. Quem precisa do conteúdo integral usa getTask.
const TASK_LIST_COLUMNS = `
  t.id, t.name, SUBSTR(t.description, 1, 240) AS description, t.total_seconds,
  t.time_limit_seconds, t.status, t.category, t.is_running, t.is_archived,
  t.project_id, t.created_at, t.updated_at, t.scheduled_date, t.due_date,
  t.recurrence_rule, t.parent_task_id, t.recurrence_source_id, t.day_order, t.sequence,
  t.energy_level, t.scheduled_time, t.scheduled_end_time, t.due_time,
  t.external_url, t.jira_key, t.jira_status, t.jira_space, t.jira_issue_type, t.jira_issue_kind,
  t.jira_parent_key, t.jira_parent_summary, t.waiting_for, t.archived_at, t.status_changed_at,
  t.notes_changed_at,
  t.git_branch, t.pr_url, t.worktree_dir, t.milestone_id, t.team_id, t.work_mode,
  p.name as project_name, p.color as project_color
`

function enrichTasks(rows: (Task & { project_name?: string })[]): Task[] {
  if (rows.length === 0) return []

  const ids = rows.map((row) => row.id)
  const placeholders = ids.map(() => '?').join(', ')

  const tagsByTask = new Map<number, TagRow[]>()
  const tagRows = db
    .prepare(
      `
    SELECT tt.task_id as owner_task_id, tg.*
    FROM tags tg
    INNER JOIN task_tags tt ON tg.id = tt.tag_id
    WHERE tt.task_id IN (${placeholders})
    ORDER BY tg.name ASC
  `
    )
    .all(...ids) as (TagRow & { owner_task_id: number })[]
  for (const { owner_task_id, ...tag } of tagRows) {
    const list = tagsByTask.get(owner_task_id)
    if (list) list.push(tag)
    else tagsByTask.set(owner_task_id, [tag])
  }

  const contextsByTask = new Map<number, ContextRow[]>()
  const contextRows = db
    .prepare(
      `
    SELECT tc.task_id as owner_task_id, c.*
    FROM contexts c
    INNER JOIN task_contexts tc ON c.id = tc.context_id
    WHERE tc.task_id IN (${placeholders})
    ORDER BY c.name ASC
  `
    )
    .all(...ids) as (ContextRow & { owner_task_id: number })[]
  for (const { owner_task_id, ...context } of contextRows) {
    const list = contextsByTask.get(owner_task_id)
    if (list) list.push(context)
    else contextsByTask.set(owner_task_id, [context])
  }

  const subtaskStats = new Map<number, { total: number; completed: number }>()
  const statRows = db
    .prepare(
      `
    SELECT
      parent_task_id as owner_task_id,
      COUNT(*) as total,
      SUM(CASE WHEN status = 'finalizada' THEN 1 ELSE 0 END) as completed
    FROM tasks
    WHERE parent_task_id IN (${placeholders}) AND is_archived = 0
    GROUP BY parent_task_id
  `
    )
    .all(...ids) as { owner_task_id: number; total: number; completed: number }[]
  for (const stat of statRows) {
    subtaskStats.set(stat.owner_task_id, { total: stat.total, completed: stat.completed })
  }

  const blockedBy = new Map<number, number[]>()
  const blockerRows = db
    .prepare(
      `
    SELECT d.task_id as owner_task_id, d.depends_on_task_id as blocker_id
    FROM task_dependencies d
    JOIN tasks dep ON dep.id = d.depends_on_task_id
    WHERE d.task_id IN (${placeholders}) AND dep.status != 'finalizada'
    ORDER BY d.depends_on_task_id ASC
  `
    )
    .all(...ids) as { owner_task_id: number; blocker_id: number }[]
  for (const { owner_task_id, blocker_id } of blockerRows) {
    const list = blockedBy.get(owner_task_id)
    if (list) list.push(blocker_id)
    else blockedBy.set(owner_task_id, [blocker_id])
  }

  const teamBadges = taskTeamBadges(
    workflowDb(),
    rows.filter((row) => row.team_id != null).map((row) => row.id)
  )

  return rows.map((row) => {
    const stats = subtaskStats.get(row.id)
    return {
      ...row,
      category: row.category || 'normal',
      is_running: Boolean(row.is_running),
      is_archived: Boolean(row.is_archived),
      tags: tagsByTask.get(row.id) ?? [],
      contexts: contextsByTask.get(row.id) ?? [],
      subtask_count: stats?.total ?? 0,
      completed_subtask_count: stats?.completed ?? 0,
      is_blocked: blockedBy.has(row.id),
      blocked_by: blockedBy.get(row.id) ?? [],
      team_badge: teamBadges.get(row.id) ?? null
    }
  })
}

function enrichTask(row: Task & { project_name?: string }): Task {
  return enrichTasks([row])[0]
}

export function listTasks(filters: TaskListFilters = {}): Task[] {
  const { sql, params } = buildTaskListQuery(TASK_LIST_COLUMNS, filters)
  const rows = db.prepare(sql).all(...params) as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

// O sync do Notion serializa description e notes integrais (notion.ts:490, 635) — por isso não
// pode usar a projeção enxuta de TASK_LIST_COLUMNS.
export function listTasksForSync(): Task[] {
  const stmt = db.prepare(`
    SELECT t.*, p.name as project_name, p.color as project_color
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.is_archived = 0 AND t.parent_task_id IS NULL
    ORDER BY t.updated_at DESC
  `)
  const rows = stmt.all() as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

export function countTasks(filters: TaskListFilters = {}): number {
  const { sql, params } = buildTaskCountQuery(filters)
  const row = db.prepare(sql).get(...params) as { total: number }
  return row.total
}

export function taskTotals(filters: TaskListFilters): { count: number; seconds: number } {
  const { sql, params } = buildTaskTotalsQuery(filters)
  return db.prepare(sql).get(...params) as { count: number; seconds: number }
}

export function restoreArchived(entries: { id: number; archived_at: string | null }[]): void {
  const stmt = db.prepare(
    `UPDATE tasks SET is_archived = 1, archived_at = COALESCE(?, CURRENT_TIMESTAMP),
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?`
  )
  db.transaction(() => {
    for (const entry of entries) stmt.run(entry.archived_at, entry.id)
  })()
}

export function listTaskIds(filters: TaskListFilters): number[] {
  const { sql, params } = buildTaskIdsQuery(filters)
  return (db.prepare(sql).all(...params) as { id: number }[]).map((row) => row.id)
}

export function countTasksByStatus(filters: TaskListFilters = {}): TaskStatusCounts {
  const { sql, params } = buildTaskStatusCountQuery(filters)
  const rows = db.prepare(sql).all(...params) as { status: TaskStatus; total: number }[]
  return toStatusCounts(rows)
}

export function listRunningTasks(): Task[] {
  const stmt = db.prepare(`
    SELECT ${TASK_LIST_COLUMNS}
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.is_running = 1
    ORDER BY t.updated_at DESC
  `)
  const rows = stmt.all() as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

export function listTasksInProgress(): Task[] {
  const rows = db
    .prepare(
      `
    SELECT ${TASK_LIST_COLUMNS}
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.status = 'executando' AND t.is_archived = 0
    ORDER BY t.updated_at DESC
  `
    )
    .all() as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

export function listActiveTasksLight(): Pick<
  Task,
  'id' | 'name' | 'status' | 'category' | 'project_id'
>[] {
  const stmt = db.prepare(`
    SELECT t.id, t.name, t.status, t.category, t.project_id
    FROM tasks t
    WHERE t.is_archived = 0 AND t.status != 'finalizada'
    ORDER BY t.updated_at DESC
  `)
  return stmt.all() as Pick<Task, 'id' | 'name' | 'status' | 'category' | 'project_id'>[]
}

export function getTask(id: number): Task | undefined {
  const stmt = db.prepare(`
    SELECT t.*, p.name as project_name, p.color as project_color,
      p.working_dir as project_working_dir,
      (SELECT owner.work_mode FROM projects owner WHERE owner.id = COALESCE(t.project_id,
        (SELECT parent.project_id FROM tasks parent WHERE parent.id = t.parent_task_id))
      ) as project_work_mode,
      (SELECT parent.work_mode FROM tasks parent WHERE parent.id = t.parent_task_id) as parent_work_mode,
      (SELECT owner.recommended_tools FROM projects owner WHERE owner.id = COALESCE(t.project_id,
        (SELECT parent.project_id FROM tasks parent WHERE parent.id = t.parent_task_id))
      ) as project_recommended_tools,
      (SELECT parent.recommended_tools FROM tasks parent WHERE parent.id = t.parent_task_id
      ) as parent_recommended_tools,
      (SELECT m.name FROM project_milestones m WHERE m.id = t.milestone_id) as milestone_name
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.id = ?
  `)
  const row = stmt.get(id) as (Task & { project_name?: string }) | undefined
  if (row) return enrichTask(row)
  return undefined
}

export function updateTask(id: number, data: UpdateTaskInput): void {
  const transaction = db.transaction(() => {
    const updates: string[] = []
    const values: unknown[] = []

    if (data.name !== undefined) {
      updates.push('name = ?')
      values.push(data.name)
    }
    if (data.description !== undefined) {
      updates.push('description = ?')
      values.push(data.description)
    }
    if (data.time_limit_seconds !== undefined) {
      updates.push('time_limit_seconds = ?')
      values.push(data.time_limit_seconds)
    }
    if (data.status !== undefined) {
      updates.push('status = ?')
      values.push(data.status)
    }
    if (data.category !== undefined) {
      updates.push('category = ?')
      values.push(data.category)
    }
    if (data.project_id !== undefined) {
      moveSubtasksBeforeParent(tagDb(), id, data.project_id)
      updates.push('project_id = ?')
      values.push(data.project_id)
    }
    const previousParent = data.parent_task_id ? getTask(id)?.parent_task_id : undefined
    if (data.parent_task_id !== undefined) {
      const refusal = parentChangeRefusal(tagDb(), id, data.parent_task_id)
      if (refusal) throw new Error(refusal)
      updates.push('parent_task_id = ?')
      values.push(data.parent_task_id)
    }
    if (data.scheduled_date !== undefined) {
      updates.push('scheduled_date = ?')
      values.push(data.scheduled_date)
    }
    if (data.due_date !== undefined) {
      updates.push('due_date = ?')
      values.push(data.due_date)
    }
    if (data.recurrence_rule !== undefined) {
      updates.push('recurrence_rule = ?')
      values.push(data.recurrence_rule)
    }
    if (data.day_order !== undefined) {
      updates.push('day_order = ?')
      values.push(data.day_order)
    }
    if (data.energy_level !== undefined) {
      updates.push('energy_level = ?')
      values.push(data.energy_level)
    }
    if (data.gcal_sync !== undefined) {
      updates.push('gcal_sync = ?')
      values.push(data.gcal_sync ? 1 : 0)
    }
    if (data.external_url !== undefined) {
      updates.push('external_url = ?')
      values.push(data.external_url || null)
    }
    if (data.waiting_for !== undefined) {
      updates.push('waiting_for = ?')
      values.push(normalizeWaitingFor(data.waiting_for))
    }
    if (data.workflow_id !== undefined) {
      updates.push('workflow_id = ?')
      values.push(data.workflow_id)
    }
    if (data.work_mode !== undefined) {
      updates.push('work_mode = ?')
      values.push(serializeWorkMode(data.work_mode))
    }
    if (data.recommended_tools !== undefined) {
      updates.push('recommended_tools = ?')
      values.push(serializeRecommendedTools(data.recommended_tools, 'task'))
    }
    const touchesTime = (
      ['scheduled_date', 'scheduled_time', 'scheduled_end_time', 'due_date', 'due_time'] as const
    ).some((key) => data[key] !== undefined)
    if (touchesTime) {
      const current = db
        .prepare(
          'SELECT scheduled_date, scheduled_time, scheduled_end_time, due_date, due_time FROM tasks WHERE id = ?'
        )
        .get(id) as TaskTimeFields | undefined
      const merged = mergeTaskTimes(current ?? {}, data)
      const times = normalizeTaskTimes(merged)
      updates.push('scheduled_time = ?', 'scheduled_end_time = ?', 'due_time = ?')
      values.push(times.scheduled_time, times.scheduled_end_time, times.due_time)
    }

    if (updates.length > 0) {
      updates.push('updated_at = CURRENT_TIMESTAMP')
      values.push(id)
      const stmt = db.prepare(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ?`)
      stmt.run(...values)
    }

    if (data.milestone_id !== undefined) setTaskMilestone(tagDb(), id, data.milestone_id)

    if (data.parent_task_id) {
      const owner = { kind: 'task', id: data.parent_task_id } as const
      const order = sequenceIds(tagDb(), owner)
      if (order.includes(id) && previousParent !== data.parent_task_id) {
        setSequence(tagDb(), owner, [...order.filter((taskId) => taskId !== id), id])
      }
    }

    // Processar tags
    if (data.tagIds !== undefined || data.tagNames !== undefined) {
      const tagIds: number[] = []
      if (data.tagIds && data.tagIds.length > 0) {
        tagIds.push(...data.tagIds)
      }
      if (data.tagNames && data.tagNames.length > 0) {
        for (const name of data.tagNames) {
          const tag = getOrCreateTag(name)
          if (!tagIds.includes(tag.id)) {
            tagIds.push(tag.id)
          }
        }
      }
      setTaskTags(id, tagIds)
    }

    // Processar contextos
    if (data.contextIds !== undefined) {
      setTaskContexts(id, data.contextIds)
    }

    if (data.parent_task_id && previousParent !== data.parent_task_id) {
      inheritFromParent(tagDb(), id, {
        project: data.project_id === undefined,
        contexts: data.contextIds === undefined
      })
    }
  })

  transaction()
  if (data.work_mode !== undefined) afterCommit(() => workModeListener?.())
}

export function updateTaskNotes(id: number, notes: string | null): void {
  const stmt = db.prepare(
    'UPDATE tasks SET notes = ?, notes_text = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  )
  stmt.run(notes, notesPlainText(notes), id)
}

export function setTaskGitLink(
  id: number,
  link: { git_branch?: string | null; pr_url?: string | null; worktree_dir?: string | null }
): void {
  if (link.git_branch !== undefined) {
    db.prepare('UPDATE tasks SET git_branch = ? WHERE id = ?').run(link.git_branch || null, id)
  }
  if (link.pr_url !== undefined) {
    db.prepare('UPDATE tasks SET pr_url = ? WHERE id = ?').run(link.pr_url || null, id)
  }
  if (link.worktree_dir !== undefined) {
    db.prepare('UPDATE tasks SET worktree_dir = ? WHERE id = ?').run(link.worktree_dir || null, id)
  }
}

export function getTaskDrawing(id: number): string | null | undefined {
  const row = db.prepare('SELECT drawing FROM tasks WHERE id = ?').get(id) as
    | { drawing: string | null }
    | undefined
  return row ? row.drawing : undefined
}

export function updateTaskDrawing(id: number, drawing: string | null): void {
  const stmt = db.prepare(
    'UPDATE tasks SET drawing = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  )
  stmt.run(drawing, id)
}

export function setTaskWorkspace(
  id: number,
  workspace: { working_dir?: string | null; start_command?: string | null }
): void {
  if (workspace.working_dir !== undefined) {
    const current = db.prepare('SELECT working_dir FROM tasks WHERE id = ?').get(id) as
      | { working_dir: string | null }
      | undefined
    assertWorkingDir(workspace.working_dir, current?.working_dir)
    db.prepare('UPDATE tasks SET working_dir = ? WHERE id = ?').run(
      workspace.working_dir || null,
      id
    )
  }
  if (workspace.start_command !== undefined) {
    db.prepare('UPDATE tasks SET start_command = ? WHERE id = ?').run(
      workspace.start_command || null,
      id
    )
  }
}

export function setTaskLocalExportPath(id: number, filePath: string | null): void {
  db.prepare('UPDATE tasks SET local_export_path = ? WHERE id = ?').run(filePath, id)
}

export function searchMentions(
  query: string,
  only?: { type: MentionType; limit: number }
): MentionGroup[] {
  return searchMentionsIn(tagDb(), query, only)
}

export interface NoteAsset {
  id: number
  task_id: number | null
  page_id: number | null
  asset_id: string
  filename: string
  mime: string
  content_hash: string
  notion_file_upload_id: string | null
  notion_uploaded_at: number | null
}

export function createNoteAsset(a: {
  owner: NotesOwner
  assetId: string
  filename: string
  mime: string
  contentHash: string
  createdAt: number
}): void {
  db.prepare(
    `INSERT INTO note_assets (task_id, page_id, asset_id, filename, mime, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    a.owner.kind === 'task' ? a.owner.id : null,
    a.owner.kind === 'page' ? a.owner.id : null,
    a.assetId,
    a.filename,
    a.mime,
    a.contentHash,
    a.createdAt
  )
}

export function getNoteAsset(assetId: string): NoteAsset | undefined {
  return db.prepare('SELECT * FROM note_assets WHERE asset_id = ?').get(assetId) as
    | NoteAsset
    | undefined
}

export function setNoteAssetUpload(
  assetId: string,
  fileUploadId: string,
  uploadedAt: number
): void {
  db.prepare(
    'UPDATE note_assets SET notion_file_upload_id = ?, notion_uploaded_at = ? WHERE asset_id = ?'
  ).run(fileUploadId, uploadedAt, assetId)
}

export function getDescendantTaskIds(parentId: number): number[] {
  return descendantTaskIds(tagDb(), [parentId])
}

export function repairTaskTreeData(): PublishFeedInput[] {
  return repairTaskTree(tagDb())
}

export function deleteTask(id: number): void {
  deleteTaskTrees(tagDb(), [id])
}

export function deleteTasks(ids: number[]): void {
  deleteTaskTrees(tagDb(), ids)
}

export const listTrashedNoteAssets = (): string[] => listTrashedAssets(tagDb())

export function clearTrashedNoteAssets(filenames: string[]): void {
  clearTrashedAssets(tagDb(), filenames)
}

export function archiveTask(id: number): void {
  stopTask(id)
  const stmt = db.prepare(
    'UPDATE tasks SET is_archived = 1, archived_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  )
  stmt.run(id)
}

export function unarchiveTask(id: number): void {
  const stmt = db.prepare(
    'UPDATE tasks SET is_archived = 0, archived_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  )
  stmt.run(id)
}

export function setTasksArchived(ids: number[], archived: boolean): void {
  if (ids.length === 0) return

  const transaction = db.transaction((taskIds: number[], value: number) => {
    if (value === 1) taskIds.forEach((id) => stopTask(id))
    const stmt = db.prepare(
      `UPDATE tasks SET is_archived = ?,
        archived_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`
    )
    for (const id of taskIds) {
      stmt.run(value, value, id)
    }
  })

  transaction(ids, archived ? 1 : 0)
}

export interface JiraHierarchyColumns {
  jira_issue_type: string | null
  jira_issue_kind: JiraIssueKind | null
  jira_parent_key: string | null
  jira_parent_summary: string | null
}

export interface JiraLinkedTask extends JiraHierarchyColumns {
  id: number
  name: string
  due_date: string | null
  external_url: string | null
  jira_key: string
  jira_status: string | null
  jira_space: string | null
  project_id: number | null
}

export function listJiraLinkedTasks(): JiraLinkedTask[] {
  return db
    .prepare(
      `SELECT id, name, due_date, external_url, jira_key, jira_status, jira_space, project_id,
              jira_issue_type, jira_issue_kind, jira_parent_key, jira_parent_summary
       FROM tasks WHERE jira_key IS NOT NULL`
    )
    .all() as JiraLinkedTask[]
}

const JIRA_HIERARCHY_COLUMNS = [
  'jira_issue_type',
  'jira_issue_kind',
  'jira_parent_key',
  'jira_parent_summary'
] as const

function setJiraHierarchy(id: number, values: Partial<JiraHierarchyColumns>): void {
  const columns = JIRA_HIERARCHY_COLUMNS.filter((column) => values[column] !== undefined)
  if (columns.length === 0) return
  db.prepare(`UPDATE tasks SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(
    ...columns.map((column) => values[column] ?? null),
    id
  )
}

export function createJiraLinkedTask(
  data: CreateTaskInput,
  link: {
    jiraKey: string
    jiraStatus: string
    jiraSpace: string | null
    status: TaskStatus
    hierarchy: JiraHierarchyColumns
  }
): number {
  return db.transaction(() => {
    const task = createTask(data)
    db.prepare(
      'UPDATE tasks SET jira_key = ?, jira_status = ?, jira_space = ?, status = ? WHERE id = ?'
    ).run(link.jiraKey, link.jiraStatus, link.jiraSpace, link.status, task.id)
    setJiraHierarchy(task.id, link.hierarchy)
    return task.id
  })()
}

export function updateJiraLinkedTask(
  id: number,
  patch: UpdateTaskInput &
    Partial<JiraHierarchyColumns> & { jira_status?: string; jira_space?: string | null }
): void {
  const {
    jira_status,
    jira_space,
    jira_issue_type,
    jira_issue_kind,
    jira_parent_key,
    jira_parent_summary,
    ...fields
  } = patch
  db.transaction(() => {
    if (Object.keys(fields).length > 0) updateTask(id, fields)
    if (jira_status !== undefined) setTaskJiraStatus(id, jira_status)
    if (jira_space !== undefined) {
      db.prepare('UPDATE tasks SET jira_space = ? WHERE id = ?').run(jira_space, id)
    }
    setJiraHierarchy(id, { jira_issue_type, jira_issue_kind, jira_parent_key, jira_parent_summary })
  })()
}

export function listJiraChildTasks(parentKey: string): LocalJiraChild[] {
  return db
    .prepare(
      `SELECT id, name, jira_key, jira_status, jira_issue_type, jira_issue_kind
       FROM tasks WHERE jira_parent_key = ? AND jira_key IS NOT NULL`
    )
    .all(parentKey) as LocalJiraChild[]
}

export interface JiraWorklogEntry {
  id: number
  start_time: string
  end_time: string | null
  duration_seconds: number | null
  jira_worklog_id: string | null
}

export function listJiraWorklogEntries(taskId: number): JiraWorklogEntry[] {
  return db
    .prepare(
      `SELECT id, start_time, end_time, duration_seconds, jira_worklog_id
       FROM time_entries WHERE task_id = ? ORDER BY id`
    )
    .all(taskId) as JiraWorklogEntry[]
}

export function setTimeEntryWorklogId(entryId: number, worklogId: string | null): void {
  db.prepare('UPDATE time_entries SET jira_worklog_id = ? WHERE id = ?').run(worklogId, entryId)
}

export function setTaskJiraStatus(id: number, jiraStatus: string): void {
  db.prepare('UPDATE tasks SET jira_status = ? WHERE id = ?').run(jiraStatus, id)
}

export interface JiraDescriptionState {
  id: number
  jira_key: string | null
  notes: string | null
  jira_desc_hash: string | null
  jira_notes_hash: string | null
}

export function getJiraDescriptionState(id: number): JiraDescriptionState | undefined {
  return db
    .prepare('SELECT id, jira_key, notes, jira_desc_hash, jira_notes_hash FROM tasks WHERE id = ?')
    .get(id) as JiraDescriptionState | undefined
}

export function saveJiraDescriptionSync(
  id: number,
  sync: { descHash: string; notesHash: string; notes?: string | null }
): void {
  db.transaction(() => {
    if (sync.notes !== undefined) updateTaskNotes(id, sync.notes)
    db.prepare('UPDATE tasks SET jira_desc_hash = ?, jira_notes_hash = ? WHERE id = ?').run(
      sync.descHash,
      sync.notesHash,
      id
    )
  })()
}

export function updateTaskStatus(id: number, status: TaskStatus): void {
  const stmt = db.prepare(
    'UPDATE tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  )
  stmt.run(status, id)
}

export function moveTasksToProject(ids: number[], projectId: number | null): void {
  if (ids.length === 0) return

  const transaction = db.transaction((taskIds: number[], nextProjectId: number | null) => {
    const stmt = db.prepare(
      'UPDATE tasks SET project_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    )
    for (const id of taskIds) {
      moveSubtasksBeforeParent(tagDb(), id, nextProjectId)
      stmt.run(nextProjectId, id)
    }
  })

  transaction(ids, projectId)
}

export function startTask(id: number): void {
  const transaction = db.transaction(() => {
    const updateStmt = db.prepare(`
      UPDATE tasks
      SET is_running = 1, status = 'executando', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `)
    updateStmt.run(id)

    const now = new Date().toISOString()
    const insertStmt = db.prepare(`
      INSERT INTO time_entries (task_id, start_time)
      VALUES (?, ?)
    `)
    insertStmt.run(id, now)
  })

  transaction()
}

export function stopTask(id: number): void {
  stopTaskEntry(tagDb(), id, new Date().toISOString())
}

export function getTimeEntries(taskId: number): TimeEntry[] {
  const stmt = db.prepare(`
    SELECT * FROM time_entries
    WHERE task_id = ?
    ORDER BY start_time DESC
  `)
  return stmt.all(taskId) as TimeEntry[]
}

export function getActiveTimeEntry(taskId: number): TimeEntry | undefined {
  const stmt = db.prepare(`
    SELECT * FROM time_entries
    WHERE task_id = ? AND end_time IS NULL
    ORDER BY id DESC LIMIT 1
  `)
  return stmt.get(taskId) as TimeEntry | undefined
}

export function resetTaskTimer(id: number): void {
  resetTaskEntries(tagDb(), id)
}

export function addManualTimeEntry(taskId: number, seconds: number): void {
  addManualEntry(tagDb(), taskId, seconds, new Date().toISOString())
}

export function updateTimeEntry(id: number, startIso: string, endIso: string): TimeEntryChange {
  return updateTimeEntryQuery(tagDb(), id, startIso, endIso)
}

export function deleteTimeEntry(id: number): TimeEntryChange {
  return deleteTimeEntryQuery(tagDb(), id)
}

export function listTimeEntriesRange(fromIso: string, toIso: string): TimeEntrySpan[] {
  return listTimeEntriesInRange(tagDb(), fromIso, toIso, new Date().toISOString())
}

export function setTaskTotalTime(taskId: number, totalSeconds: number): void {
  setTaskTotalQuery(tagDb(), taskId, totalSeconds, new Date().toISOString())
}

// ===================== WEEKLY REVIEWS =====================

export function createWeeklyReview(): WeeklyReview {
  return createReview(tagDb(), new Date())
}

export function getWeeklyReview(id: number): WeeklyReview | undefined {
  return getReview(tagDb(), id)
}

export function listWeeklyReviews(): WeeklyReview[] {
  return listReviews(tagDb())
}

export function getLastWeeklyReview(): WeeklyReview | undefined {
  return lastReview(tagDb())
}

export function updateWeeklyReviewNotes(id: number, notes: string): void {
  updateReviewNotes(tagDb(), id, notes)
}

export function setWeeklyReviewStep(
  id: number,
  key: ReviewStepKey,
  status: ReviewStepStatus | null
): WeeklyReview {
  return setReviewStep(tagDb(), id, key, status)
}

export function setWeeklyReviewCurrentStep(id: number, key: ReviewStepKey): WeeklyReview {
  return setReviewCurrentStep(tagDb(), id, key)
}

export function discardWeeklyReview(id: number): void {
  discardReview(tagDb(), id)
}

export function bumpWeeklyReviewCounter(
  id: number,
  key: ReviewCounterKey,
  taskId?: number
): WeeklyReview {
  return bumpReviewCounter(tagDb(), id, key, taskId)
}

export function completeWeeklyReview(id: number, notes?: string): WeeklyReview {
  return completeReview(tagDb(), id, new Date(), notes)
}

export function getPeriodStats(period: StatsPeriod): PeriodStats {
  return periodStatsQuery(tagDb(), period, new Date())
}

export function getReviewPastWeek(): ReviewPastWeek {
  return reviewPastWeek(tagDb(), new Date())
}

export function getReviewHealthIndicators(): ReviewHealthIndicators {
  return healthIndicatorsQuery(tagDb(), new Date())
}

// ===================== ESTATÍSTICAS =====================

export interface DailyStats {
  date: string
  dayOfWeek: number
  totalSeconds: number
}

export interface TaskTimeStats {
  taskId: number
  taskName: string
  totalSeconds: number
}

export function getWeeklyStats(): DailyStats[] {
  const stmt = db.prepare(`
    SELECT
      date(start_time) as date,
      strftime('%w', start_time) as dayOfWeek,
      SUM(COALESCE(duration_seconds, 0)) as totalSeconds
    FROM time_entries
    WHERE start_time >= date('now', '-30 days')
      AND end_time IS NOT NULL
    GROUP BY date(start_time)
    ORDER BY date(start_time)
  `)
  return stmt.all() as DailyStats[]
}

export function getTaskTimeStats(): TaskTimeStats[] {
  const stmt = db.prepare(`
    SELECT
      t.id as taskId,
      t.name as taskName,
      t.total_seconds as totalSeconds
    FROM tasks t
    WHERE t.total_seconds > 0
    ORDER BY t.total_seconds DESC
    LIMIT 10
  `)
  return stmt.all() as TaskTimeStats[]
}

export interface GeneralStats {
  totalTasks: number
  completedTasks: number
  totalTimeSeconds: number
  totalSessions: number
  avgSessionSeconds: number
}

export function getGeneralStats(): GeneralStats {
  const tasksStmt = db.prepare(`
    SELECT
      COUNT(*) as totalTasks,
      SUM(CASE WHEN status = 'finalizada' THEN 1 ELSE 0 END) as completedTasks,
      SUM(total_seconds) as totalTimeSeconds
    FROM tasks
  `)
  const tasksResult = tasksStmt.get() as {
    totalTasks: number
    completedTasks: number
    totalTimeSeconds: number
  }

  const sessionsStmt = db.prepare(`
    SELECT
      COUNT(*) as totalSessions,
      AVG(duration_seconds) as avgSessionSeconds
    FROM time_entries
    WHERE end_time IS NOT NULL
  `)
  const sessionsResult = sessionsStmt.get() as { totalSessions: number; avgSessionSeconds: number }

  return {
    totalTasks: tasksResult.totalTasks || 0,
    completedTasks: tasksResult.completedTasks || 0,
    totalTimeSeconds: tasksResult.totalTimeSeconds || 0,
    totalSessions: sessionsResult.totalSessions || 0,
    avgSessionSeconds: Math.round(sessionsResult.avgSessionSeconds || 0)
  }
}

// ===================== FASE 4.2: MÉTRICAS GTD AVANÇADAS =====================

export function getGtdMetrics(): GtdMetrics {
  // Taxa de conclusão do inbox (tarefas criadas esta semana que saíram do inbox)
  const inboxRow = db
    .prepare(
      `
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status != 'inbox' THEN 1 ELSE 0 END) as processed
    FROM tasks
    WHERE created_at >= datetime('now', '-7 days')
    AND is_archived = 0
    AND parent_task_id IS NULL
  `
    )
    .get() as { total: number; processed: number }

  const inboxCompletionRate =
    inboxRow.total > 0 ? Math.round((inboxRow.processed / inboxRow.total) * 100) : 100

  // Tempo médio de processamento (criação até finalização)
  const avgRow = db
    .prepare(
      `
    SELECT AVG((julianday(updated_at) - julianday(created_at)) * 86400) as avgSeconds
    FROM tasks
    WHERE status = 'finalizada'
    AND is_archived = 0
    AND updated_at >= datetime('now', '-30 days')
  `
    )
    .get() as { avgSeconds: number | null }

  const avgProcessingTimeSeconds = Math.round(avgRow.avgSeconds || 0)

  // Projetos sem atividade há mais de 7 dias
  const staleProjectRows = db
    .prepare(
      `
    SELECT p.id, p.name,
      CAST(julianday('now') - julianday(
        COALESCE(MAX(t.updated_at), p.created_at)
      ) AS INTEGER) as daysSinceActivity
    FROM projects p
    LEFT JOIN tasks t ON t.project_id = p.id AND t.is_archived = 0
    WHERE p.status = 'active'
    GROUP BY p.id
    HAVING daysSinceActivity > 7
    ORDER BY daysSinceActivity DESC
    LIMIT 5
  `
    )
    .all() as Array<{ id: number; name: string; daysSinceActivity: number }>

  // Tarefas em aguardando há mais de 14 dias
  const staleWaitingRows = db
    .prepare(
      `
    SELECT id, name,
      CAST(julianday('now') - julianday(updated_at) AS INTEGER) as daysSinceUpdate
    FROM tasks
    WHERE status = 'aguardando'
    AND is_archived = 0
    AND updated_at <= datetime('now', '-14 days')
    ORDER BY updated_at ASC
    LIMIT 5
  `
    )
    .all() as Array<{ id: number; name: string; daysSinceUpdate: number }>

  // Fluxo de tarefas por status
  const flowRows = db
    .prepare(
      `
    SELECT status, COUNT(*) as count
    FROM tasks
    WHERE is_archived = 0 AND parent_task_id IS NULL
    GROUP BY status
  `
    )
    .all() as Array<{ status: string; count: number }>

  const taskFlowCounts: Record<string, number> = {}
  for (const row of flowRows) {
    taskFlowCounts[row.status] = row.count
  }

  return {
    inboxCompletionRate,
    avgProcessingTimeSeconds,
    staleProjects: staleProjectRows,
    staleWaitingTasks: staleWaitingRows,
    taskFlowCounts
  }
}

// ===================== FASE 2: SUBTAREFAS =====================

export function getSubtasks(parentId: number): Task[] {
  const rows = db
    .prepare(
      `
    SELECT ${TASK_LIST_COLUMNS}
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.parent_task_id = ? AND t.is_archived = 0
    ORDER BY ${SUBTASK_ORDER}
  `
    )
    .all(parentId) as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

export function listOpenTasksWithWorkingDir(): Task[] {
  const rows = db
    .prepare(
      `
    SELECT ${TASK_LIST_COLUMNS}, t.working_dir, p.working_dir AS project_working_dir
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.status != 'finalizada' AND t.is_archived = 0
      AND (t.working_dir IS NOT NULL OR p.working_dir IS NOT NULL OR t.worktree_dir IS NOT NULL)
    ORDER BY t.updated_at DESC
  `
    )
    .all() as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

// ===================== FASE 2: DEPENDÊNCIAS =====================

export function getTaskDependencies(taskId: number): TaskDependency[] {
  const stmt = db.prepare(`
    SELECT d.task_id, d.depends_on_task_id, t.name as depends_on_task_name
    FROM task_dependencies d
    JOIN tasks t ON t.id = d.depends_on_task_id
    WHERE d.task_id = ?
  `)
  return stmt.all(taskId) as TaskDependency[]
}

export function getTaskDependents(taskId: number): number[] {
  const stmt = db.prepare(`
    SELECT task_id FROM task_dependencies WHERE depends_on_task_id = ?
  `)
  return (stmt.all(taskId) as { task_id: number }[]).map((r) => r.task_id)
}

export function dependencyRefusal(taskId: number, dependsOnId: number): string | null {
  return taskDependencyRefusal(tagDb(), taskId, dependsOnId)
}

export function addTaskDependency(taskId: number, dependsOnId: number): void {
  db.prepare(
    'INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_task_id) VALUES (?, ?)'
  ).run(taskId, dependsOnId)
}

export function removeTaskDependency(taskId: number, dependsOnId: number): void {
  db.prepare('DELETE FROM task_dependencies WHERE task_id = ? AND depends_on_task_id = ?').run(
    taskId,
    dependsOnId
  )
}

// ===================== FASE 2: AGENDAMENTO =====================

export function getTasksForDate(date: string): Task[] {
  const stmt = db.prepare(`
    SELECT ${TASK_LIST_COLUMNS}
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.scheduled_date = ? AND t.is_archived = 0 AND t.parent_task_id IS NULL
    ORDER BY t.scheduled_time IS NULL, t.scheduled_time,
      COALESCE(substr(t.due_date, 1, 10) = ? AND t.due_time IS NOT NULL, 0) DESC,
      CASE WHEN substr(t.due_date, 1, 10) = ? THEN t.due_time END,
      COALESCE(t.day_order, 999999), t.created_at ASC
  `)
  const rows = stmt.all(date, date, date) as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

export function getWeeklySchedule(startDate: string): { date: string; tasks: Task[] }[] {
  const result: { date: string; tasks: Task[] }[] = []

  for (let i = 0; i < 7; i++) {
    const d = new Date(startDate + 'T12:00:00Z')
    d.setUTCDate(d.getUTCDate() + i)
    const dateStr = d.toISOString().slice(0, 10)
    result.push({ date: dateStr, tasks: getTasksForDate(dateStr) })
  }

  return result
}

export function updateDayOrder(taskId: number, order: number): void {
  db.prepare('UPDATE tasks SET day_order = ? WHERE id = ?').run(order, taskId)
}

// ===================== FASE 2: RECORRÊNCIA =====================

export function createNextRecurrence(sourceTaskId: number): Task | null {
  const source = getTask(sourceTaskId)
  if (!source) return null
  if (db.prepare('SELECT 1 FROM tasks WHERE recurrence_source_id = ?').get(sourceTaskId)) {
    return null
  }
  const input = nextOccurrenceInput(source, new Date())
  if (!input) return null

  return db.transaction(() => {
    const next = createTask({
      ...input,
      tagIds: getTaskTags(sourceTaskId).map((t) => t.id),
      contextIds: getTaskContexts(sourceTaskId).map((c) => c.id)
    })
    // Copia o valor já aceito na origem: assertWorkingDir recusaria pasta gravada antes da trava.
    db.prepare(
      'UPDATE tasks SET working_dir = ?, start_command = ?, work_mode = ?, recommended_tools = ? WHERE id = ?'
    ).run(
      source.working_dir ?? null,
      source.start_command ?? null,
      source.work_mode ?? null,
      source.recommended_tools ?? null,
      next.id
    )
    return getTask(next.id)!
  })()
}

export function getNextOccurrences(sourceTaskId: number): NextOccurrence[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.status, t.total_seconds, t.notes_text,
              t.drawing IS NOT NULL AS has_drawing,
              (SELECT COUNT(*) FROM time_entries WHERE task_id = t.id) AS time_entries,
              (SELECT COUNT(*) FROM tasks c WHERE c.parent_task_id = t.id) AS subtasks,
              (SELECT COUNT(*) FROM task_history WHERE task_id = t.id) AS history,
              (SELECT COUNT(*) FROM note_assets WHERE task_id = t.id) AS note_assets,
              (SELECT COUNT(*) FROM task_dependencies
                WHERE task_id = t.id OR depends_on_task_id = t.id) AS dependencies
         FROM tasks t
        WHERE t.recurrence_source_id = ? AND t.status != 'finalizada'`
    )
    .all(sourceTaskId) as (Omit<NextOccurrence, 'has_drawing'> & { has_drawing: number })[]
  return rows.map((row) => ({ ...row, has_drawing: Boolean(row.has_drawing) }))
}

// ===================== FASE 2: PRAZO / NOTIFICAÇÕES =====================

export function getTasksDueForNotification(): Task[] {
  const stmt = db.prepare(`
    SELECT ${TASK_LIST_COLUMNS}
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE t.due_date IS NOT NULL
      AND t.status != 'finalizada'
      AND t.is_archived = 0
      AND t.parent_task_id IS NULL
  `)
  const rows = stmt.all() as (Task & { project_name?: string })[]
  return enrichTasks(rows)
}

export function closeDatabase(): void {
  if (db) {
    db.close()
  }
}

export async function backupDatabase(destination: string): Promise<void> {
  await db.backup(destination)
}

// ===================== FASE 4: ÁREAS DE FOCO =====================

export function createArea(data: CreateAreaInput): Area {
  const stmt = db.prepare('INSERT INTO areas (name, description, icon) VALUES (?, ?, ?)')
  const result = stmt.run(data.name.trim(), data.description || null, data.icon || '🎯')
  return getArea(result.lastInsertRowid as number)!
}

export function getArea(id: number): Area | undefined {
  const stmt = db.prepare(`
    SELECT a.*, COUNT(p.id) as project_count
    FROM areas a
    LEFT JOIN projects p ON p.area_id = a.id
    WHERE a.id = ?
    GROUP BY a.id
  `)
  return stmt.get(id) as Area | undefined
}

export function listAreas(): Area[] {
  const stmt = db.prepare(`
    SELECT a.*, COUNT(p.id) as project_count
    FROM areas a
    LEFT JOIN projects p ON p.area_id = a.id
    GROUP BY a.id
    ORDER BY a.name ASC
  `)
  return stmt.all() as Area[]
}

export function updateArea(id: number, data: UpdateAreaInput): void {
  const updates: string[] = []
  const values: unknown[] = []

  if (data.name !== undefined) {
    updates.push('name = ?')
    values.push(data.name.trim())
  }
  if (data.description !== undefined) {
    updates.push('description = ?')
    values.push(data.description || null)
  }
  if (data.icon !== undefined) {
    updates.push('icon = ?')
    values.push(data.icon)
  }

  if (updates.length === 0) return
  values.push(id)
  db.prepare(`UPDATE areas SET ${updates.join(', ')} WHERE id = ?`).run(...values)
}

export function deleteArea(id: number): void {
  db.prepare('DELETE FROM areas WHERE id = ?').run(id)
}

// ===================== FASE 4: OBJETIVOS (GOALS) =====================

const GOAL_PROJECT_COUNT = `(
  SELECT COUNT(*) FROM projects p WHERE p.goal_id = g.id AND p.status <> 'archived'
) as project_count`

export function createGoal(data: CreateGoalInput): Goal {
  const stmt = db.prepare(
    'INSERT INTO goals (name, description, horizon, area_id) VALUES (?, ?, ?, ?)'
  )
  const result = stmt.run(
    data.name.trim(),
    data.description || null,
    data.horizon,
    data.area_id || null
  )
  return getGoal(result.lastInsertRowid as number)!
}

export function getGoal(id: number): Goal | undefined {
  const stmt = db.prepare(`
    SELECT g.*, a.name as area_name, ${GOAL_PROJECT_COUNT}
    FROM goals g
    LEFT JOIN areas a ON a.id = g.area_id
    WHERE g.id = ?
  `)
  return stmt.get(id) as Goal | undefined
}

export function listGoals(areaId?: number): Goal[] {
  if (areaId !== undefined) {
    const stmt = db.prepare(`
      SELECT g.*, a.name as area_name, ${GOAL_PROJECT_COUNT}
      FROM goals g
      LEFT JOIN areas a ON a.id = g.area_id
      WHERE g.area_id = ?
      ORDER BY g.horizon ASC, g.name ASC
    `)
    return stmt.all(areaId) as Goal[]
  }
  const stmt = db.prepare(`
    SELECT g.*, a.name as area_name, ${GOAL_PROJECT_COUNT}
    FROM goals g
    LEFT JOIN areas a ON a.id = g.area_id
    ORDER BY g.horizon ASC, g.name ASC
  `)
  return stmt.all() as Goal[]
}

export function updateGoal(id: number, data: UpdateGoalInput): void {
  const updates: string[] = ['updated_at = CURRENT_TIMESTAMP']
  const values: unknown[] = []

  if (data.name !== undefined) {
    updates.push('name = ?')
    values.push(data.name.trim())
  }
  if (data.description !== undefined) {
    updates.push('description = ?')
    values.push(data.description || null)
  }
  if (data.horizon !== undefined) {
    updates.push('horizon = ?')
    values.push(data.horizon)
  }
  if (data.area_id !== undefined) {
    updates.push('area_id = ?')
    values.push(data.area_id)
  }
  if (data.done !== undefined) {
    updates.push(
      data.done
        ? "done_at = COALESCE(done_at, strftime('%Y-%m-%d %H:%M:%S', 'now'))"
        : 'done_at = NULL'
    )
  }

  values.push(id)
  db.prepare(`UPDATE goals SET ${updates.join(', ')} WHERE id = ?`).run(...values)
}

export function deleteGoal(id: number): void {
  db.prepare('DELETE FROM goals WHERE id = ?').run(id)
}

// ===================== FASE 4.3: BLOCOS DE TEMPO =====================

export function createTimeBlock(data: CreateTimeBlockInput): TimeBlock {
  const stmt = db.prepare(
    'INSERT INTO time_blocks (task_id, date, start_time, end_time) VALUES (?, ?, ?, ?)'
  )
  const result = stmt.run(data.task_id, data.date, data.start_time, data.end_time)
  return getTimeBlock(result.lastInsertRowid as number)!
}

export function getTimeBlock(id: number): TimeBlock | undefined {
  const stmt = db.prepare(`
    ${TIME_BLOCK_SELECT}
    WHERE tb.id = ?
  `)
  return stmt.get(id) as TimeBlock | undefined
}

export function getTimeBlocksForDate(date: string): TimeBlock[] {
  const stmt = db.prepare(`
    ${TIME_BLOCK_SELECT}
    WHERE tb.date = ?
    ORDER BY tb.start_time ASC
  `)
  return stmt.all(date) as TimeBlock[]
}

export function getTimeBlocksForWeek(startDate: string): TimeBlock[] {
  const end = new Date(startDate + 'T12:00:00Z')
  end.setUTCDate(end.getUTCDate() + 6)
  const endDate = end.toISOString().slice(0, 10)

  const stmt = db.prepare(`
    ${TIME_BLOCK_SELECT}
    WHERE tb.date >= ? AND tb.date <= ?
    ORDER BY tb.date ASC, tb.start_time ASC
  `)
  return stmt.all(startDate, endDate) as TimeBlock[]
}

export function getTimeBlocksForRange(from: string, to: string): TimeBlock[] {
  return listTimeBlocksInRange(tagDb(), from, to)
}

export function listCalendarTasks(from: string, to: string): Task[] {
  const { sql, params } = calendarTasksQuery(TASK_LIST_COLUMNS, from, to)
  return enrichTasks(db.prepare(sql).all(...params) as (Task & { project_name?: string })[])
}

export function listUnscheduledTasks(
  from: string,
  to: string,
  filters?: UnscheduledFilters
): Task[] {
  const { sql, params } = unscheduledTasksQuery(TASK_LIST_COLUMNS, from, to, filters)
  return enrichTasks(db.prepare(sql).all(...params) as (Task & { project_name?: string })[])
}

export function getTimeBlocksForMonth(yearMonth: string): TimeBlock[] {
  // yearMonth: 'YYYY-MM'
  const stmt = db.prepare(`
    ${TIME_BLOCK_SELECT}
    WHERE strftime('%Y-%m', tb.date) = ?
    ORDER BY tb.date ASC, tb.start_time ASC
  `)
  return stmt.all(yearMonth) as TimeBlock[]
}

export function updateTimeBlock(id: number, data: UpdateTimeBlockInput): void {
  const updates: string[] = []
  const values: unknown[] = []

  if (data.task_id !== undefined) {
    updates.push('task_id = ?')
    values.push(data.task_id)
  }
  if (data.date !== undefined) {
    updates.push('date = ?')
    values.push(data.date)
  }
  if (data.start_time !== undefined) {
    updates.push('start_time = ?')
    values.push(data.start_time)
  }
  if (data.end_time !== undefined) {
    updates.push('end_time = ?')
    values.push(data.end_time)
  }

  if (updates.length === 0) return
  values.push(id)
  db.prepare(`UPDATE time_blocks SET ${updates.join(', ')} WHERE id = ?`).run(...values)
}

export function deleteTimeBlock(id: number): void {
  db.prepare('DELETE FROM time_blocks WHERE id = ?').run(id)
}

export function getTimeBlocksForTask(taskId: number): TimeBlock[] {
  return db
    .prepare('SELECT * FROM time_blocks WHERE task_id = ? ORDER BY date, start_time')
    .all(taskId) as TimeBlock[]
}

export function filterGcalSyncedIds(ids: number[]): number[] {
  if (ids.length === 0) return []
  const placeholders = ids.map(() => '?').join(', ')
  const rows = db
    .prepare(`SELECT id FROM tasks WHERE gcal_sync = 1 AND id IN (${placeholders})`)
    .all(...ids) as { id: number }[]
  return rows.map((row) => row.id)
}

export function listGcalSyncedTaskIds(): number[] {
  const rows = db.prepare('SELECT id FROM tasks WHERE gcal_sync = 1').all() as { id: number }[]
  return rows.map((row) => row.id)
}

export function countTimeBlocksForTask(taskId: number): number {
  const stmt = db.prepare('SELECT COUNT(*) as count FROM time_blocks WHERE task_id = ?')
  return (stmt.get(taskId) as { count: number }).count
}
