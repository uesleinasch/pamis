import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { at, e2eApp, edge, isAlive, timeInvariantViolations, until, type Json } from './harness'

const app = e2eApp()
const { mcp, query, stop, start, restart, userData } = app
const dbFile = join(userData, 'ticktask.db')

const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const localDay = (offset = 0): string => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const schema = (): Json[] =>
  query(
    "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
  )

describe('Ciclo do app', () => {
  it('E2E-APP-02 instância única: a segunda sai e a primeira continua dona do banco e da porta', async () => {
    const t = await create('Sessão em andamento')
    await mcp('work_session', { action: 'start', task_id: t })
    const [entry] = query('SELECT id FROM time_entries WHERE task_id = ? AND end_time IS NULL', [t])
    const pid = app.pid()

    for (const args of [['--hidden'], [], ['--quick-capture']]) {
      const began = Date.now()
      expect(await app.secondInstance(args), args.join(' ')).toBe(0)
      expect(Date.now() - began, args.join(' ')).toBeLessThan(5_000)
      expect(await mcp('server_info', {})).toMatchObject({ status: 'ok' })
    }
    expect(app.pid()).toBe(pid)
    expect(isAlive(pid)).toBe(true)
    expect(
      query('SELECT id FROM time_entries WHERE task_id = ? AND end_time IS NULL', [t])
    ).toEqual([entry])
    expect(query('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
    await mcp('work_session', { action: 'pause', task_id: t, summary: 'fim do teste' })
  })

  it('E2E-APP-03 Sair mata o passo de workflow em andamento e fecha o banco limpo', async () => {
    const { workflow } = await mcp('write_workflow', {
      name: 'E2E dormir',
      graph: {
        nodes: [
          { id: 'inicio', type: 'inicio', position: at(0) },
          { id: 'dorme', type: 'instrucao', position: at(280), prompt: 'DORMIR' },
          { id: 'fim', type: 'fim', position: at(560) }
        ],
        edges: [edge('inicio', 'dorme'), edge('dorme', 'fim')]
      }
    })
    const { run_id: runId } = await mcp('run_workflow', { workflow_id: workflow.id })
    const step = await until('o passo DORMIR rodar', async () =>
      app.calls().find((c) => c.run === runId && c.prompt.includes('DORMIR'))
    )
    expect(isAlive(step.pid)).toBe(true)

    const began = Date.now()
    await stop('SIGTERM')
    expect(Date.now() - began).toBeLessThan(5_000)
    await until('o Claude falso morrer', async () => !isAlive(step.pid))

    await start()
    expect(query('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
    const run = await app.getRun(runId)
    expect(['falhou', 'cancelada']).toContain(run.status)
    const repeated = query(
      'SELECT title, COUNT(*) AS n FROM feed_items WHERE run_id = ? GROUP BY title HAVING n > 1',
      [runId]
    )
    expect(repeated).toEqual([])
  })

  describe('E2E-APP-04 crash no meio de uma rajada de escritas: o confirmado está lá', () => {
    for (const signal of ['SIGKILL', 'SIGTERM'] as const) {
      it(signal, async () => {
        const confirmed: number[] = []
        let stopped = false
        const burst = (async () => {
          for (let n = 1; n <= 200 && !stopped; n++) {
            try {
              confirmed.push(
                await create(`Item importado ${signal} ${n}`, {
                  tags: ['importacao'],
                  subtasks: [{ name: 'conferir' }]
                })
              )
            } catch {
              return
            }
          }
        })()
        await sleep(300)
        await stop(signal)
        stopped = true
        await burst
        const began = Date.now()
        await start()
        expect(Date.now() - began).toBeLessThan(15_000)

        expect(query('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
        expect(query('PRAGMA foreign_key_check')).toEqual([])
        expect(confirmed.length).toBeGreaterThan(0)
        const like = `Item importado ${signal} %`
        const parents = query('SELECT id FROM tasks WHERE name LIKE ? AND parent_task_id IS NULL', [
          like
        ]).map((r) => r.id as number)
        expect(parents).toEqual(expect.arrayContaining(confirmed))
        expect(
          query(
            `SELECT p.id FROM tasks p WHERE p.id IN (${parents})
               AND (NOT EXISTS (SELECT 1 FROM tasks s WHERE s.parent_task_id = p.id AND s.name = 'conferir')
                 OR NOT EXISTS (SELECT 1 FROM task_tags tt JOIN tags g ON g.id = tt.tag_id
                                WHERE tt.task_id = p.id AND g.name = 'importacao'))`
          )
        ).toEqual([])
        const children = query(
          'SELECT id FROM tasks WHERE parent_task_id IN (' + parents + ')'
        ).map((r) => r.id as number)
        expect(timeInvariantViolations(query, [...parents, ...children])).toEqual([])
      })
    }
  })

  it('E2E-APP-07 aviso de prazo não repete ao reabrir o app', async () => {
    const today = await create('Entregar declaração do MEI', { due_date: localDay() })
    const tomorrow = await create('Pagar boleto do condomínio', { due_date: localDay(1) })
    const perTask = (): Json[] =>
      query(
        `SELECT task_id, COUNT(*) AS n FROM feed_items WHERE origin = 'prazo' AND task_id IN (${today}, ${tomorrow}) GROUP BY task_id ORDER BY task_id`
      )
    // O aviso do dia só sai a partir das 9h (dueNotifications.ts); o CI roda em UTC.
    const expected = (): Json[] => [
      ...(new Date().getHours() >= 9 ? [{ task_id: today, n: 1 }] : []),
      { task_id: tomorrow, n: 1 }
    ]
    for (let i = 0; i < 3; i++) await restart()
    expect(perTask()).toEqual(expected())

    const [item] = query("SELECT id FROM feed_items WHERE origin = 'prazo' AND task_id = ?", [
      tomorrow
    ])
    await mcp('feed', { action: 'mark', ids: [item.id] })
    await restart()
    expect(perTask()).toEqual(expected())
  })

  it('E2E-APP-08 abertura repetida não muda o schema', async () => {
    const first = schema()
    await restart()
    await restart()
    expect(schema()).toEqual(first)
    const triggers = first.filter((r) => r.type === 'trigger').map((r) => r.name)
    expect(triggers).toContain('tasks_milestone_follows_project')
    expect(
      first.filter((r) => r.type === 'trigger' && /task_status_events/.test(r.sql)).length
    ).toBeGreaterThanOrEqual(2)
    expect(
      first.filter((r) => r.type === 'trigger' && /status_changed_at/.test(r.sql)).length
    ).toBeGreaterThanOrEqual(2)
    expect(query('PRAGMA foreign_key_check')).toEqual([])
  })

  // Sem tela no harness (H5): o teste só vê a saída com código ≠ 0. Se a correção optar por uma
  // janela de erro com "Restaurar backup", ele precisa do Playwright.
  it('[CORE-03] [APP-06] E2E-APP-01 banco inválido na abertura: avisa e sai, nunca processo zumbi', async () => {
    const tasks = query('SELECT COUNT(*) AS n FROM tasks')[0].n
    await stop()
    const saved = join(app.dir, 'banco-original.db')
    copyFileSync(dbFile, saved)
    for (const extra of ['-wal', '-shm']) rmSync(`${dbFile}${extra}`, { force: true })
    writeFileSync(dbFile, randomBytes(64 * 1024))

    const attempts = [app.spawnRaw(), null]
    try {
      for (let i = 0; i < attempts.length; i++) {
        const raw = attempts[i] ?? app.spawnRaw()
        attempts[i] = raw
        const code = await Promise.race([raw.exited, sleep(15_000).then(() => 'vivo' as const)])
        expect(code, `tentativa ${i + 1}: ${raw.log().slice(-500)}`).not.toBe('vivo')
        expect(code).not.toBe(0)
        expect(raw.log()).toMatch(/banco|database|ticktask\.db/i)
      }
    } finally {
      for (const raw of attempts) raw?.kill()
      await Promise.all(attempts.map((raw) => raw?.exited))
      copyFileSync(saved, dbFile)
      expect(existsSync(dbFile)).toBe(true)
      await start()
    }
    expect(query('SELECT COUNT(*) AS n FROM tasks')[0].n).toBe(tasks)
  }, 90_000)
})
