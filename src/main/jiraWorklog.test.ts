import { describe, expect, it } from 'vitest'
import { JiraApiError } from './jiraApi'
import {
  addWorklogRefs,
  deleteWorklogs,
  settleWorklogRefs,
  formatJiraDateTime,
  pendingWorklogEntries,
  worklogFor,
  type WorklogCandidate
} from './jiraWorklog'

const entry = (over: Partial<WorklogCandidate> = {}): WorklogCandidate => ({
  id: 1,
  start_time: '2026-11-13T10:00:00.000Z',
  end_time: '2026-11-13T10:30:00.000Z',
  duration_seconds: 1800,
  jira_worklog_id: null,
  ...over
})

describe('pendingWorklogEntries', () => {
  it('não envia nada com a sincronização desligada', () => {
    expect(pendingWorklogEntries([entry()], null)).toEqual([])
  })

  it('envia só sessões encerradas, sem worklog, com 1 min ou mais e depois de ligar', () => {
    const since = '2026-11-13T09:00:00.000Z'
    const entries = [
      entry({ id: 1 }),
      entry({ id: 2, end_time: null, duration_seconds: null }),
      entry({ id: 3, jira_worklog_id: '77' }),
      entry({ id: 4, duration_seconds: 59 }),
      entry({ id: 5, end_time: '2026-11-13T08:00:00.000Z' })
    ]
    expect(pendingWorklogEntries(entries, since).map((e) => e.id)).toEqual([1])
  })
})

describe('worklogFor', () => {
  it('usa o início da sessão e arredonda para minutos', () => {
    const log = worklogFor(entry({ duration_seconds: 1789 }))
    expect(log.timeSpentSeconds).toBe(1800)
    expect(log.started).toBe(formatJiraDateTime(new Date('2026-11-13T10:00:00.000Z')))
  })

  it('tempo manual (início = fim) começa antes do fim pela duração', () => {
    const log = worklogFor(
      entry({
        start_time: '2026-11-13T12:00:00.000Z',
        end_time: '2026-11-13T12:00:00.000Z',
        duration_seconds: 600
      })
    )
    expect(log.started).toBe(formatJiraDateTime(new Date('2026-11-13T11:50:00.000Z')))
    expect(log.timeSpentSeconds).toBe(600)
  })
})

describe('formatJiraDateTime', () => {
  it('segue o formato aceito pelo Jira, com fuso numérico', () => {
    expect(formatJiraDateTime(new Date())).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{4}$/
    )
  })
})

describe('deleteWorklogs', () => {
  const refs = ['9001', '9002', '9003'].map((worklogId) => ({ issueKey: 'ABC-1', worklogId }))

  it('erro num id não interrompe os outros', async () => {
    const called: string[] = []
    const result = await deleteWorklogs(refs, async (ref) => {
      called.push(ref.worklogId)
      if (ref.worklogId === '9001') throw new JiraApiError(503, 'fora do ar')
    })
    expect(called).toEqual(['9001', '9002', '9003'])
    expect(result.failed).toEqual([refs[0]])
  })

  it('falha de rede e 5xx ficam pendentes; os demais seguem', async () => {
    const result = await deleteWorklogs(refs, async (ref) => {
      if (ref.worklogId === '9001') throw new TypeError('fetch failed')
      if (ref.worklogId === '9002') throw new JiraApiError(503, 'fora do ar')
    })
    expect(result.failed.map((r) => r.worklogId)).toEqual(['9001', '9002'])
    expect(result.errors).toHaveLength(2)
  })

  it('recusa permanente (403) é relatada e não volta para a fila', async () => {
    const result = await deleteWorklogs(refs.slice(0, 1), async () => {
      throw new JiraApiError(403, 'sem permissão')
    })
    expect(result.failed).toEqual([])
    expect(result.errors).toHaveLength(1)
  })

  it('401 e 429 tentam de novo', async () => {
    for (const status of [401, 429]) {
      const result = await deleteWorklogs(refs.slice(0, 1), async () => {
        throw new JiraApiError(status, 'depois')
      })
      expect(result.failed).toHaveLength(1)
    }
  })
})

describe('fila de exclusões de worklog', () => {
  const ref = (worklogId: string): { issueKey: string; worklogId: string } => ({
    issueKey: 'ABC-1',
    worklogId
  })

  it('addWorklogRefs não repete', () => {
    expect(addWorklogRefs([ref('1')], [ref('1'), ref('2'), ref('2')])).toEqual([ref('1'), ref('2')])
  })

  it('settleWorklogRefs tira os tentados que deram certo e guarda falhas e novos', () => {
    const current = [ref('1'), ref('2'), ref('3')]
    expect(settleWorklogRefs(current, [ref('1'), ref('2')], [ref('2')])).toEqual([
      ref('2'),
      ref('3')
    ])
  })
})
