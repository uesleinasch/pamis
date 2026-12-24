import { JiraApiError } from './jiraApi'

export const MIN_WORKLOG_SECONDS = 60

export interface WorklogCandidate {
  id: number
  start_time: string
  end_time: string | null
  duration_seconds: number | null
  jira_worklog_id: string | null
}

export function pendingWorklogEntries(
  entries: WorklogCandidate[],
  since: string | null
): WorklogCandidate[] {
  if (!since) return []
  const sinceMs = Date.parse(since)
  return entries.filter(
    (entry) =>
      entry.end_time !== null &&
      entry.jira_worklog_id === null &&
      (entry.duration_seconds ?? 0) >= MIN_WORKLOG_SECONDS &&
      Date.parse(entry.end_time) >= sinceMs
  )
}

const pad = (value: number, size = 2): string => String(Math.abs(value)).padStart(size, '0')

export function formatJiraDateTime(date: Date): string {
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `.${pad(date.getMilliseconds(), 3)}${sign}${pad(Math.trunc(offset / 60))}${pad(offset % 60)}`
  )
}

export function worklogFor(entry: WorklogCandidate): {
  started: string
  timeSpentSeconds: number
} {
  const seconds = entry.duration_seconds ?? 0
  const end = entry.end_time ? Date.parse(entry.end_time) : Date.parse(entry.start_time)
  const startMs = Math.min(Date.parse(entry.start_time), end - seconds * 1000)
  return {
    started: formatJiraDateTime(new Date(startMs)),
    timeSpentSeconds: Math.round(seconds / 60) * 60
  }
}

export interface WorklogRef {
  issueKey: string
  worklogId: string
}

const refId = (ref: WorklogRef): string => `${ref.issueKey}/${ref.worklogId}`

const retryable = (error: unknown): boolean =>
  !(error instanceof JiraApiError) ||
  error.status >= 500 ||
  error.status === 401 ||
  error.status === 429

export interface WorklogDeleteResult {
  failed: WorklogRef[]
  errors: unknown[]
}

export async function deleteWorklogs(
  refs: WorklogRef[],
  remove: (ref: WorklogRef) => Promise<void>
): Promise<WorklogDeleteResult> {
  const result: WorklogDeleteResult = { failed: [], errors: [] }
  for (const ref of refs) {
    try {
      await remove(ref)
    } catch (error) {
      if (retryable(error)) result.failed.push(ref)
      result.errors.push(error)
    }
  }
  return result
}

export function addWorklogRefs(current: WorklogRef[], added: WorklogRef[]): WorklogRef[] {
  const next = [...current]
  const seen = new Set(current.map(refId))
  for (const ref of added) {
    if (seen.has(refId(ref))) continue
    seen.add(refId(ref))
    next.push(ref)
  }
  return next
}

export function settleWorklogRefs(
  current: WorklogRef[],
  attempted: WorklogRef[],
  failed: WorklogRef[]
): WorklogRef[] {
  const done = new Set(attempted.map(refId))
  for (const ref of failed) done.delete(refId(ref))
  return current.filter((ref) => !done.has(refId(ref)))
}
