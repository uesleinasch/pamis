import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeServer, type FakeServer, type Recorded, type Reply } from './fakeHttp'
import { e2eApp, type Json } from './harness'

const events = new Map<string, Json>()
const inFlight = new Map<string, number>()
let maxInFlight = 0
let down = false
let google: FakeServer

const taskOfRequest = (req: Recorded): string | null =>
  /taskId%3D(\d+)|taskId=(\d+)/.exec(req.path)?.slice(1).find(Boolean) ??
  /\/events\/tick(\d+)/.exec(req.path)?.[1] ??
  req.body?.extendedProperties?.private?.taskId ??
  null

async function handleGoogle(req: Recorded): Promise<Reply> {
  const path = req.path.split('?')[0]
  if (path === '/token')
    return { body: { access_token: 'tok', expires_in: 3600, token_type: 'Bearer' } }
  if (path === '/calendar/v3/calendars/cal-e2e')
    return { body: { id: 'cal-e2e', summary: 'Pamis' } }

  if (down && path.startsWith('/calendar/v3/calendars/cal-e2e/events')) {
    return { status: 503, body: { error: { message: 'fora do ar' } } }
  }
  const task = taskOfRequest(req)
  if (task) {
    inFlight.set(task, (inFlight.get(task) ?? 0) + 1)
    maxInFlight = Math.max(maxInFlight, inFlight.get(task)!)
    await new Promise((done) => setTimeout(done, 80))
    inFlight.set(task, inFlight.get(task)! - 1)
  }
  if (path === '/calendar/v3/calendars/cal-e2e/events' && req.method === 'GET') {
    const items = [...events.values()].filter((e) => e.extendedProperties?.private?.taskId === task)
    return { body: { items } }
  }
  if (path === '/calendar/v3/calendars/cal-e2e/events' && req.method === 'POST') {
    events.set(req.body!.id, { ...req.body })
    return { body: req.body }
  }
  const one = /^\/calendar\/v3\/calendars\/cal-e2e\/events\/([^/]+)$/.exec(path)
  if (one && req.method === 'PUT') {
    events.set(decodeURIComponent(one[1]), { ...req.body })
    return { body: req.body }
  }
  if (one && req.method === 'DELETE') {
    const current = events.get(decodeURIComponent(one[1]))
    if (current) current.status = 'cancelled'
    return { status: 204 }
  }
  return { status: 404, body: { error: { message: `rota falsa: ${req.method} ${path}` } } }
}

beforeAll(async () => {
  google = await fakeServer(handleGoogle)
})
afterAll(() => google.close())

const app = e2eApp({
  env: () => ({ PAMIS_E2E_GOOGLE_URL: google.url }),
  files: {
    'gcal-config.json': {
      mode: 'custom',
      clientId: 'cliente-e2e',
      clientSecret: 'segredo-e2e',
      refreshToken: 'refresh-e2e',
      tokenEncrypted: false,
      scopes: ['https://www.googleapis.com/auth/calendar.app.created'],
      calendarId: 'cal-e2e',
      calendarNamed: 'cal-e2e'
    }
  }
})
const { mcp, call } = app

const live = (task: number): Json[] =>
  [...events.values()].filter(
    (e) => e.extendedProperties?.private?.taskId === String(task) && e.status !== 'cancelled'
  )

describe('Integrações: Google Calendar (servidor falso)', () => {
  it('E2E-INT-07 eventos determinísticos, fila por task e exclusão', async () => {
    const t = (
      await mcp('create_task', {
        name: 'Dentista',
        scheduled_date: '2026-12-15',
        scheduled_time: '14:00',
        scheduled_end_time: '15:00',
        due_date: '2026-12-16'
      })
    ).created as number
    await mcp('integrations', { action: 'gcal_sync', task_id: t, enabled: true })
    for (let i = 1; i <= 10; i++) {
      const start = 14 * 60 + 10 * i
      const hhmm = (m: number): string =>
        `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      await mcp('update_task', {
        id: t,
        scheduled_time: hhmm(start),
        scheduled_end_time: hhmm(start + 60)
      })
    }
    await google.idle(1_500)

    expect(maxInFlight).toBe(1)
    expect(
      live(t)
        .map((e) => e.id)
        .sort()
    ).toEqual([`tick${t}d`, `tick${t}s`])
    const scheduled = events.get(`tick${t}s`)!
    expect(scheduled.start.dateTime).toContain('T15:40')
    expect(scheduled.end.dateTime).toContain('T16:40')
    expect(events.get(`tick${t}d`)!.start.date).toBe('2026-12-16')
    expect(live(t).every((e) => e.description === `Pamis #${t}`)).toBe(true)

    await mcp('work_session', { action: 'start', task_id: t })
    await mcp('work_session', { action: 'finish', task_id: t, summary: 'consulta feita' })
    await google.idle(1_500)
    expect(live(t).every((e) => String(e.summary).startsWith('✓ '))).toBe(true)

    await mcp('integrations', { action: 'gcal_sync', task_id: t, enabled: false })
    await google.idle(1_500)
    expect(live(t)).toEqual([])

    await mcp('integrations', { action: 'gcal_sync', task_id: t, enabled: true })
    await google.idle(1_500)
    expect(live(t)).toHaveLength(2)
    const token = (await call('delete_tasks', { ids: [t] })).body.confirm_token
    await mcp('delete_tasks', { ids: [t], confirm_token: token })
    await google.idle(1_500)
    expect(live(t)).toEqual([])
  })

  it('[APP-09] E2E-INT-08 exclusão com o Google fora do ar fica pendente e apaga os eventos depois', async () => {
    const t = (await mcp('create_task', { name: 'Reunião de condomínio', due_date: '2026-12-20' }))
      .created as number
    await mcp('integrations', { action: 'gcal_sync', task_id: t, enabled: true })
    await google.idle(1_500)
    expect(live(t)).toHaveLength(1)

    down = true
    const token = (await call('delete_tasks', { ids: [t] })).body.confirm_token
    await mcp('delete_tasks', { ids: [t], confirm_token: token })
    await google.idle(3_000)
    expect(live(t)).toHaveLength(1)

    down = false
    const other = (await mcp('create_task', { name: 'Pagar boleto', due_date: '2026-12-21' }))
      .created as number
    await mcp('integrations', { action: 'gcal_sync', task_id: other, enabled: true })
    await mcp('update_task', { id: other, name: 'Pagar o boleto' })
    await google.idle(3_000)
    expect(live(t)).toEqual([])
    expect(live(other)).toHaveLength(1)
  })
})
