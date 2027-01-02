import { z } from 'zod'
import { MEMORY_KINDS } from '@shared/memory'
import { MAX_RECOMMENDED_TOOLS, TOOL_ID, TOOL_PRIORITIES } from '@shared/recommendedTools'
import { MAX_SUBAGENTS, WORK_METHODS } from '@shared/workMode'

const id = z.number().int().positive()
const ids = z.array(id).max(10_000)
const text = z.string().max(1_000_000)
const short = z.string().max(2_000)
const name = z.string().trim().min(1).max(2_000)
const day = z.string().max(40)
const flag = z.boolean()
const seconds = z.number().finite().nonnegative()
const none = z.tuple([])
const opt = <T extends z.ZodType>(schema: T): z.ZodOptional<z.ZodNullable<T>> => schema.nullish()
const loose = z.looseObject
const any = z.unknown().optional()

const status = z.enum(['inbox', 'aguardando', 'proximas', 'executando', 'finalizada', 'someday'])
const category = z.enum(['urgente', 'prioridade', 'normal', 'time_leak'])
const energy = z.enum(['alto', 'medio', 'baixo'])
const projectStatus = z.enum(['active', 'someday', 'done', 'archived'])
const milestoneKind = z.enum(['inicio', 'desenvolvimento', 'fim'])
const horizon = z.union([z.literal(3), z.literal(4), z.literal(5)])
const driveTarget = z.object({ kind: z.enum(['task', 'page']), id })
const reviewStep = z.enum([
  'collect',
  'inbox',
  'mind',
  'next',
  'past',
  'upcoming',
  'waiting',
  'projects',
  'someday',
  'creative'
])
const reviewCounter = z.enum(['collected', 'processed', 'nextSet', 'chased', 'cleaned'])
const bytes = z.instanceof(Uint8Array)
const confirmDir = opt(loose({ confirmDir: opt(flag) }))

const workMode = z
  .strictObject({
    subagents: flag,
    max_subagents: z.number().int().min(1).max(MAX_SUBAGENTS),
    portal: flag,
    parallel: flag,
    method: z.enum(WORK_METHODS),
    plan_model: z.string().trim().min(1).max(100),
    model: z.string().trim().min(1).max(100)
  })
  .partial()

const recommendedTools = z
  .array(
    z.strictObject({
      id: z.string().regex(TOOL_ID),
      priority: z.enum(TOOL_PRIORITIES),
      global: z.boolean().optional(),
      off: z.boolean().optional()
    })
  )
  .max(MAX_RECOMMENDED_TOOLS)

const taskFields = {
  description: opt(text),
  time_limit_seconds: opt(seconds),
  category: opt(category),
  tagIds: opt(ids),
  tagNames: opt(z.array(name).max(500)),
  contextIds: opt(ids),
  scheduled_date: opt(day),
  due_date: opt(day),
  recurrence_rule: opt(short),
  energy_level: opt(energy),
  gcal_sync: opt(flag),
  scheduled_time: opt(day),
  scheduled_end_time: opt(day),
  due_time: opt(day),
  external_url: opt(short),
  waiting_for: opt(short),
  team_id: opt(id),
  workflow_id: opt(id)
}

const createTask = loose({
  ...taskFields,
  name,
  project_id: opt(id),
  parent_task_id: opt(id),
  recurrence_source_id: opt(id)
})

const updateTask = loose({
  ...taskFields,
  name: name.optional(),
  status: status.optional(),
  project_id: opt(id),
  parent_task_id: id.nullable().optional(),
  day_order: opt(z.number().finite()),
  milestone_id: opt(id),
  work_mode: opt(workMode),
  recommended_tools: opt(recommendedTools)
})

const listFilters = opt(
  loose({
    archived: opt(flag),
    status: opt(z.union([status, z.literal('all')])),
    category: opt(z.union([category, z.literal('all')])),
    projectId: opt(z.union([id, z.literal('none')])),
    teamId: opt(z.union([id, z.literal('none')])),
    tagId: opt(id),
    contextId: opt(id),
    search: opt(short),
    blockedOnly: opt(flag),
    excludeStatus: opt(z.array(status)),
    energy: opt(energy),
    staleDays: opt(z.number().int().nonnegative()),
    sort: opt(short),
    limit: opt(z.number().int().nonnegative()),
    offset: opt(z.number().int().nonnegative())
  })
)

const projectFields = {
  description: opt(text),
  outcome: opt(text),
  status: opt(projectStatus),
  color: opt(short),
  due_date: opt(day),
  area_id: opt(id),
  goal_id: opt(id),
  working_dir: opt(short)
}

const memoryDraft = z.strictObject({
  text: short,
  words: z.array(short).max(100).optional(),
  kind: z.enum(MEMORY_KINDS).optional(),
  project_id: id.nullable(),
  folder: short.optional(),
  files: z.array(z.string().trim().min(1).max(300)).max(100).optional(),
  pinned: flag.optional()
})
const memorySave = { replaces: id.optional(), distinct: flag.optional() }

const milestoneFields = { due_date: opt(day), description: opt(text) }
const timeBlock = { task_id: id, date: day, start_time: day, end_time: day }

export const IPC_ARGS: Record<string, z.ZodTuple> = {
  'window:minimize': none,
  'window:maximize': none,
  'window:close': none,

  'task:create': z.tuple([createTask]),
  'task:list': z.tuple([listFilters]),
  'task:count': z.tuple([listFilters]),
  'task:statusCounts': z.tuple([listFilters]),
  'task:listActiveLight': none,
  'task:listRunning': none,
  'task:get': z.tuple([id]),
  'task:update': z.tuple([id, updateTask, confirmDir]),
  'task:updateNotes': z.tuple([id, z.string().nullable()]),
  'drawing:save': z.tuple([id, z.string().nullable(), bytes.nullable()]),
  'drawing:renderResult': z.tuple([short, loose({ ok: flag })]),
  'notes:searchMentions': z.tuple([any, any]),
  'notes:saveImage': z.tuple([loose({ kind: z.enum(['task', 'page']), id }), bytes, short, short]),
  'notes:exportLocalChoose': z.tuple([id]),
  'notes:exportLocal': z.tuple([id]),
  'task:delete': z.tuple([id]),
  'task:bulkDelete': z.tuple([ids]),
  'task:countArchivedBefore': z.tuple([day]),
  'task:countActiveRuns': z.tuple([z.union([ids, day])]),
  'task:deleteArchivedBefore': z.tuple([day]),
  'task:bulkUpdateStatus': z.tuple([ids, status]),
  'task:bulkMoveToProject': z.tuple([ids, id.nullable(), confirmDir]),
  'task:archive': z.tuple([id]),
  'task:unarchive': z.tuple([id]),
  'task:totals': z.tuple([listFilters]),
  'task:restoreArchived': z.tuple([z.array(loose({ id, archived_at: day.nullable() }))]),
  'task:bulkSetArchived': z.tuple([ids, flag]),
  'task:start': z.tuple([id]),
  'task:stop': z.tuple([id]),
  'task:reset': z.tuple([id]),
  'task:addManualTime': z.tuple([id, seconds.positive()]),
  'task:setTotalTime': z.tuple([id, seconds]),
  'task:updateStatus': z.tuple([id, status]),
  'task:getTimeEntries': z.tuple([id]),
  'task:history': z.tuple([id, opt(flag)]),
  'task:addHistory': z.tuple([id, text]),
  'timeEntry:update': z.tuple([id, day, day]),
  'timeEntry:listRange': z.tuple([day, day]),
  'timeEntry:delete': z.tuple([id]),
  'task:getActiveTimeEntry': z.tuple([id]),

  'notification:show': z.tuple([short, text, opt(id)]),
  'float:updateTimer': z.tuple([z.array(loose({ taskId: id, taskName: short, seconds })).max(100)]),
  'float:clearTimer': none,
  'float:restore': none,
  'float:stopTimer': z.tuple([id]),
  'float:openTask': z.tuple([id]),
  'float:stopAll': none,
  'stats:period': z.tuple([loose({ start: day, end: day, projectId: opt(id) })]),
  'report:weeklyPDF': z.tuple([opt(loose({ start: z.unknown(), end: z.unknown() }))]),

  'tag:create': z.tuple([name, opt(short)]),
  'tag:list': none,
  'tag:getOrCreate': z.tuple([name]),
  'tag:listWithUsage': none,
  'tag:update': z.tuple([id, loose({ name: name.optional(), color: opt(short) })]),
  'tag:merge': z.tuple([id, id]),
  'tag:delete': z.tuple([id]),
  'tag:getTaskTags': z.tuple([id]),
  'tag:setTaskTags': z.tuple([id, ids]),

  'project:create': z.tuple([loose({ ...projectFields, name })]),
  'project:get': z.tuple([id]),
  'project:list': z.tuple([opt(projectStatus)]),
  'project:update': z.tuple([
    id,
    loose({
      ...projectFields,
      name: name.optional(),
      next_task_id: opt(id),
      work_mode: opt(workMode),
      recommended_tools: opt(recommendedTools)
    })
  ]),
  'project:delete': z.tuple([id]),
  'project:getTasks': z.tuple([id]),

  'graph:load': none,

  'memory:list': none,
  'memory:create': z.tuple([memoryDraft, opt(z.strictObject(memorySave))]),
  'memory:update': z.tuple([id, memoryDraft.partial().extend({ why: short.optional() })]),
  'memory:pin': z.tuple([id, flag]),
  'memory:keep': z.tuple([id]),
  'memory:confirm': z.tuple([id]),
  'memory:delete': z.tuple([id]),
  'memory:suggestions': none,
  'memory:countSuggestions': none,
  'memory:accept': z.tuple([
    id,
    opt(z.strictObject({ ...memorySave, edit: memoryDraft.partial().optional() }))
  ]),
  'memory:refuse': z.tuple([id]),

  'project:setSequence': z.tuple([id, ids]),
  'milestone:list': z.tuple([id]),
  'milestone:create': z.tuple([
    loose({ ...milestoneFields, project_id: id, name, kind: milestoneKind })
  ]),
  'milestone:update': z.tuple([
    id,
    loose({ ...milestoneFields, name: name.optional(), kind: milestoneKind.optional() })
  ]),
  'milestone:setDone': z.tuple([id, flag]),
  'milestone:delete': z.tuple([id]),

  'context:create': z.tuple([name, opt(short), opt(short)]),
  'context:list': none,
  'context:listWithUsage': none,
  'context:merge': z.tuple([id, id]),
  'context:update': z.tuple([
    id,
    loose({ name: name.optional(), icon: opt(short), color: opt(short) })
  ]),
  'context:delete': z.tuple([id]),
  'context:getTaskContexts': z.tuple([id]),
  'context:setTaskContexts': z.tuple([id, ids]),

  'review:create': none,
  'review:get': z.tuple([id]),
  'review:list': none,
  'review:getLast': none,
  'review:updateNotes': z.tuple([id, text]),
  'review:setStep': z.tuple([id, reviewStep, z.enum(['done', 'skipped']).nullable()]),
  'review:setCurrentStep': z.tuple([id, reviewStep]),
  'review:discard': z.tuple([id]),
  'review:bumpCounter': z.tuple([id, reviewCounter, opt(id)]),
  'review:complete': z.tuple([id, opt(text)]),
  'review:pastWeek': none,
  'review:healthIndicators': none,

  'quickCapture:open': none,
  'quickCapture:capture': z.tuple([name]),
  'quickCapture:close': none,

  'notion:getConfig': none,
  'notion:saveConfig': z.tuple([
    loose({
      apiKey: short,
      autoSync: flag,
      pageId: opt(short),
      databaseId: opt(short),
      lastSync: opt(short),
      notebooksRootPageId: opt(short)
    })
  ]),
  'notion:clearConfig': none,
  'notion:testConnection': none,
  'notion:syncTask': z.tuple([id]),
  'notion:syncTaskNotes': z.tuple([id]),
  'notion:syncAllTasks': none,
  'notion:createDatabase': none,

  'subtask:list': z.tuple([id]),
  'subtask:reorder': z.tuple([id, ids]),
  'subtask:create': z.tuple([loose({ name, parent_task_id: id })]),
  'dependency:get': z.tuple([id]),
  'dependency:add': z.tuple([id, id]),
  'dependency:remove': z.tuple([id, id]),

  'schedule:getForDate': z.tuple([day]),
  'task:scheduleForDate': z.tuple([id, day.nullable()]),
  'timeBlock:create': z.tuple([loose(timeBlock)]),
  'timeBlock:getForDate': z.tuple([day]),
  'timeBlock:getForWeek': z.tuple([day]),
  'timeBlock:update': z.tuple([id, loose(timeBlock).partial()]),
  'timeBlock:getForRange': z.tuple([day, day]),
  'schedule:getRange': z.tuple([day, day]),
  'schedule:listUnscheduled': z.tuple([
    day,
    day,
    opt(loose({ search: opt(short), projectId: opt(id), limit: opt(z.number().int().positive()) }))
  ]),
  'timeBlock:delete': z.tuple([id]),

  'jira:getStatus': none,
  'jira:importNow': none,
  'jira:saveCredentials': z.tuple([loose({ site: short, email: short, apiToken: short })]),
  'jira:test': none,
  'jira:listBoards': none,
  'jira:saveBoards': z.tuple([ids]),
  'jira:saveMapping': z.tuple([z.record(z.string(), status)]),
  'jira:saveOptions': z.tuple([
    loose({
      syncToNotion: opt(flag),
      autoImportMinutes: opt(z.number().int().nonnegative()),
      projectId: opt(id),
      spaceProjects: opt(z.record(z.string(), id)),
      syncWorklogs: opt(flag),
      jqlQueries: opt(z.array(short).max(100))
    })
  ]),
  'jira:disconnect': none,
  'jira:listTransitions': z.tuple([id]),
  'jira:transition': z.tuple([id, short]),
  'jira:getFields': z.tuple([id]),
  'jira:getChildren': z.tuple([id]),
  'jira:updateField': z.tuple([
    id,
    short,
    z.union([z.string().max(100_000), z.number().finite(), z.array(short), z.null()])
  ]),
  'jira:searchUsers': z.tuple([id, short, short]),

  'gcal:getStatus': none,
  'gcal:saveCredentials': z.tuple([short, short]),
  'gcal:connect': z.tuple([any, any]),
  'gcal:disconnect': none,
  'gcal:setAutoSync': z.tuple([flag]),
  'gcal:setTaskSync': z.tuple([id, flag]),
  'gcal:syncTask': z.tuple([id]),
  'gcal:syncAll': none,
  'drive:status': z.tuple([driveTarget]),
  'drive:send': z.tuple([driveTarget]),
  'drive:unlink': z.tuple([z.object({ kind: z.literal('task'), id })]),
  'drive:sendNotebook': z.tuple([id]),
  'drive:rootUrl': none,

  'area:create': z.tuple([loose({ name, description: opt(text), icon: opt(short) })]),
  'area:get': z.tuple([id]),
  'area:list': none,
  'area:update': z.tuple([
    id,
    loose({ name: name.optional(), description: opt(text), icon: opt(short) })
  ]),
  'area:delete': z.tuple([id]),
  'goal:create': z.tuple([loose({ name, description: opt(text), horizon, area_id: opt(id) })]),
  'goal:get': z.tuple([id]),
  'goal:list': z.tuple([opt(id)]),
  'goal:update': z.tuple([
    id,
    loose({
      name: name.optional(),
      description: opt(text),
      horizon: horizon.optional(),
      area_id: opt(id),
      done: opt(flag)
    })
  ]),
  'goal:delete': z.tuple([id]),

  'app:getVersion': none,
  'app:getAutostart': none,
  'app:openExternal': z.tuple([short]),
  'app:setAutostart': z.tuple([flag]),
  'app:logRendererError': z.tuple([
    loose({ kind: z.enum(['caught', 'uncaught']), message: z.string().max(20_000) })
  ]),
  'app:setThemeSource': z.tuple([any]),
  'prefs:getWorkflow': none,
  'prefs:setWorkflow': z.tuple([any]),
  'prefs:getApp': none,
  'prefs:setCaptureShortcut': z.tuple([any]),
  'prefs:setAutoBackup': z.tuple([any]),

  'backup:getStatus': none,
  'backup:chooseFolder': none,
  'backup:create': none,
  'backup:chooseSnapshot': none,
  'backup:inspect': z.tuple([short]),
  'backup:restore': z.tuple([short]),

  'mcp:getStatus': none,
  'mcp:setEnabled': z.tuple([flag]),
  'mcp:setCodeMode': z.tuple([flag]),
  'mcp:setCodeModePermission': z.tuple([z.enum(['perguntar', 'automatico'])]),
  'mcp:setContextHooks': z.tuple([flag]),
  'mcp:regenerateToken': none,
  'mcp:legacyRegistration': none,
  'mcp:migrateRegistration': none,

  'handy:getStatus': none,
  'handy:checkUpdate': none,
  'handy:install': none,
  'handy:setEnabled': z.tuple([flag]),
  'handy:setShortcut': z.tuple([any]),
  'handy:open': none
}

export function parseIpcArgs(channel: string, args: unknown[]): unknown[] {
  const schema = IPC_ARGS[channel]
  if (!schema) throw new Error(`Canal sem validação: ${channel}`)
  const result = schema.safeParse(args)
  if (!result.success) {
    throw new Error(`Dados inválidos em ${channel}: ${z.prettifyError(result.error)}`)
  }
  return args
}
